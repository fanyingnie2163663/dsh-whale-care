// care_brief：今天值得说的 1–3 件 + 依据。被动回答用，不主动推送。
import { defineTool } from '@deepseek-ai/dsh-tools';
import { fetchWeather } from '../providers.js';
import { loadReminders, remindersForDay } from '../reminders.js';
import { collectWeatherSignals } from '../engine/sensors/weather.js';
import { collectCalendarSignals } from '../engine/sensors/calendar.js';
import { judge } from '../engine/judge.js';
import { renderBrief } from '../engine/voice.js';
import { TEXT_OUT, resolvePlaceWithProfile } from './shared.js';

export function register(ctx) {
  ctx.tools.register(defineTool({
    name: 'care_brief',
    description: '生成今天的简短关心重点（最多 3 条高影响信号，节日/节气计入其中，另附当日提醒），已按出行方式、怕冷和带伞偏好调整措辞。适合快速问候、晨间简报或在对话中顺带提醒一嘴，不倾倒完整预报；若档案还缺关键偏好，可结合当下提醒顺口轻问 1 项并记入 weather_profile。需要完整穿衣与时段天气播报时用 weather_care。',
    parameters: {
      city: { type: 'string', description: '城市；不传则用 profile 里的默认城市' },
      days: { type: 'integer', description: '预报天数 1~3，默认 2' },
    },
    output: TEXT_OUT,
    host: 'independent',
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { city, lat, lon, profile } = await resolvePlaceWithProfile(args?.city);
      const days = Math.min(3, Math.max(1, Math.floor(Number(args?.days) || 2)));
      const [data, reminders] = await Promise.all([
        fetchWeather(city, { days, lat, lon, signal: exec?.signal }),
        loadReminders(),
      ]);
      const signals = [...collectWeatherSignals(data, profile), ...collectCalendarSignals({ now: new Date() })];
      const { chosen } = judge(signals, { limit: 3 });
      const extras = remindersForDay(reminders).map((r) => ({ time: r.time, label: r.label }));
      const text = renderBrief({ signals: chosen, profile, extras });
      return { text: text || '今天没什么特别的，按平常来就好。' };
    },
  }));
}
