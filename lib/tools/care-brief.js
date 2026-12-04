// care_brief：今天值得说的 1–3 件 + 依据。被动回答用，不主动推送。
import { defineTool } from '@deepseek-ai/dsh-tools';
import { fetchWeather } from '../providers.js';
import { effectiveProfile } from '../profile.js';
import { loadReminders, remindersForDay } from '../reminders.js';
import { collectWeatherSignals } from '../engine/sensors/weather.js';
import { collectCalendarSignals } from '../engine/sensors/calendar.js';
import { judge } from '../engine/judge.js';
import { renderBrief } from '../engine/voice.js';
import { TEXT_OUT, resolvePlace } from './shared.js';

export function register(ctx) {
  ctx.tools.register(defineTool({
    name: 'care_brief',
    description: '生成今天的短版关心（最多三条）：只保留天气中对用户最有影响的事，并附上当天到点的提醒，输出可直接发送的一段话。适合晨间简报或聊天里简短一提；需要完整的关心版天气播报时使用 weather_care。',
    parameters: {
      city: { type: 'string', description: '城市；不传则用 profile 里的默认城市' },
      days: { type: 'integer', description: '预报天数 1~3，默认 2' },
    },
    output: TEXT_OUT,
    isConcurrencySafe: () => true,
    async execute(args) {
      const { city, lat, lon } = await resolvePlace(args?.city);
      const days = Math.min(3, Math.max(1, Math.floor(Number(args?.days) || 2)));
      const [data, profile, reminders] = await Promise.all([
        fetchWeather(city, { days, lat, lon }),
        effectiveProfile(),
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
