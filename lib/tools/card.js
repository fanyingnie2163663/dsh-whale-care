// weather_card：生成 SVG 天气卡片（period=day 单日卡 / period=week 每周回顾卡）
import { defineTool } from '@deepseek-ai/dsh-tools';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fetchWeather } from '../providers.js';
import { TEXT_OUT, resolvePlaceWithProfile, cardDir } from './shared.js';

function abortReason(signal) {
  return signal?.reason instanceof Error ? signal.reason : new Error('取数已取消');
}

/** 外部取消与单次超时合并：宿主取消优先；没传外部信号时退回纯超时。 */
function requestSignal(outer, ms) {
  const timeout = AbortSignal.timeout(ms);
  return outer ? AbortSignal.any([outer, timeout]) : timeout;
}

async function writeCard(prefix, svg) {
  const dir = cardDir();
  await mkdir(dir, { recursive: true });
  // 时间戳 + 随机后缀：并发两次出卡不会撞同一个文件名
  const stem = `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const file = path.join(dir, `${stem}.svg`);
  await writeFile(file, svg, 'utf8');
  // 只留最近 50 张，别让 cards/ 无限长（审查 P3）
  const { pruneCardDir } = await import('../card.js');
  await pruneCardDir(dir);
  return file;
}

// 周卡的一句话摘要：只说数据里真有的（不自造结论）
function weeklySummary(review) {
  const bits = [`第 ${review.week.number} 周 · ${review.week.label}`];
  const hottest = review.weather.extremes.hottest;
  if (hottest) bits.push(`最暖 ${hottest.weekday} ${Math.round(hottest.value)}°`);
  const coldest = review.weather.extremes.coldest;
  if (coldest) bits.push(`最低 ${coldest.weekday} ${Math.round(coldest.value)}°`);
  if (review.mood.recordedDays) bits.push(`情绪记录 ${review.mood.recordedDays} 天`);
  if (review.usage?.tokens != null) bits.push(`本周 ${review.usage.tokens} tokens`);
  return bits.join(' · ');
}

export function register(ctx) {
  ctx.tools.register(defineTool({
    name: 'weather_card',
    description: '生成 720×980 SVG 卡片并返回本地路径。period=day（默认）是单日天气卡，period=week 是每周回顾卡（7 天温度、情绪、剩余提醒和本周 token 用量），支持 theme=dark（默认深色）或 light（浅色哑光纸）。用户说“天气卡片/天气图”用 day，“周卡/每周回顾/这周总结”用 week。在 QQ 上请调用 qq_send_image 转图发送并配一句简短说明；在桌面端可直接简述摘要与图片路径。',
    parameters: {
      city: { type: 'string', description: '城市；不传则用 profile 里的默认城市（出差期间自动用出差城市）' },
      period: {
        type: 'string',
        enum: ['day', 'week'],
        description: "卡的类型：'day' 单日卡（默认）；'week' 每周回顾卡（7 天天气 + 本周情绪 + 剩余提醒 + 本周 token 用量）",
      },
      theme: {
        type: 'string',
        enum: ['dark', 'light'],
        description: "配色主题：'dark' 深色（默认）；'light' 浅色哑光纸",
      },
    },
    output: TEXT_OUT,
    host: 'independent',
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { city, lat, lon, profile } = await resolvePlaceWithProfile(args?.city);
      const signal = exec?.signal;
      const now = new Date();
      const period = args?.period === 'week' ? 'week' : 'day';
      const theme = args?.theme === 'light' ? 'light' : 'dark';

      if (period === 'week') {
        // 周卡只按需加载周卡所需模块；取不到的部分各自降级，不影响整张卡
        const [weekCardMod, weeklyMod, usageMod, moodMod, remMod, dataInit] = await Promise.all([
          import('../card-week.js'),
          import('../weekly.js'),
          import('../usage.js'),
          import('../mood.js'),
          import('../reminders.js'),
          fetchWeather(city, { days: 7, lat, lon, signal }),
        ]);
        const [moods, reminders, usage] = await Promise.all([
          moodMod.loadMoods(),
          remMod.loadReminders(),
          usageMod.loadWeeklyUsage({ now }),
        ]);
        let data = dataInit;
        // 默认源是 wttr，它只有 3 天，画不出温度带：周卡这一条路上依次再试 open-meteo 与 metno
        // （不改全局 provider 默认链；仍拿不到 4 天以上就按 §8.4 退化成区间条）。
        if (!Array.isArray(data?.days) || data.days.length < 4) {
          if (signal?.aborted) throw abortReason(signal);
          try {
            const { fetchOpenMeteo } = await import('../openmeteo.js');
            const detailed = await fetchOpenMeteo(city, { days: 7, lat, lon, signal: requestSignal(signal, 20000) });
            if (Array.isArray(detailed?.days) && detailed.days.length > (data?.days?.length ?? 0)) data = detailed;
          } catch {
            if (signal?.aborted) throw abortReason(signal);
            // open-meteo 不可达时继续尝试 metno
          }
        }
        if ((!Array.isArray(data?.days) || data.days.length < 4) && data?.provider !== 'metno') {
          if (signal?.aborted) throw abortReason(signal);
          try {
            const { fetchMetno } = await import('../metno.js');
            const fallback = await fetchMetno(city, { days: 7, lat, lon, signal: requestSignal(signal, 15000) });
            if (Array.isArray(fallback?.days) && fallback.days.length > (data?.days?.length ?? 0)) data = fallback;
          } catch {
            if (signal?.aborted) throw abortReason(signal);
            // 都拿不到 4 天以上就用手上这份（3 天 → 区间条）
          }
        }
        const review = weeklyMod.buildWeeklyReview({ data, moods, profile, usage, now });
        const svg = weekCardMod.buildWeeklyCardSvg(review, profile, { now, reminders, theme });
        const file = await writeCard('week-card', svg);
        return { text: `每周回顾卡已生成：${file}\n${weeklySummary(review)}` };
      }

      // 单日卡：只加载单日卡所需模块
      const [cardMod, careMod, remMod, data] = await Promise.all([
        import('../card.js'),
        import('../care.js'),
        import('../reminders.js'),
        fetchWeather(city, { lat, lon, signal }),
      ]);
      const reminders = await remMod.loadReminders();
      const svg = cardMod.buildWeatherCardSvg(data, profile, { now, theme });
      const file = await writeCard('weather', svg);
      const brief = careMod.buildCareBrief(data, profile, { reminders: remMod.remindersForDay(reminders) });
      return { text: `天气卡片已生成：${file}\n\n${brief}` };
    },
  }));
}
