// weather_care：关心版，一段直接能发给用户的话
import { defineTool } from '@deepseek-ai/dsh-tools';
import { fetchWeather } from '../providers.js';
import { buildCareBrief } from '../care.js';
import { evaluateAlerts, formatAlert } from '../alerts.js';
import { effectiveProfile } from '../profile.js';
import { loadReminders, remindersForDay } from '../reminders.js';
import { TEXT_OUT, resolvePlace } from './shared.js';

export function register(ctx) {
  ctx.tools.register(defineTool({
    name: 'weather_care',
    description: '把天气说成适合这个人的关心：结合称呼、冷暖敏感度、出行方式、伞和健康备注，按当前时段挑选降温、降雨、大风、高温、空气质量和温差等重点，生成可直接发送的一段话。用户问“今天天气”“要带伞吗”“该穿什么”，或需要主动关心时使用；只要客观数据用 weather，只要短版用 care_brief。',
    parameters: {
      city: { type: 'string', description: '城市；不传则用 profile 里的默认城市' },
      days: { type: 'integer', description: '预报天数 1~3，默认 3' },
    },
    output: TEXT_OUT,
    isConcurrencySafe: () => true,
    async execute(args) {
      const { city, lat, lon } = await resolvePlace(args?.city);
      const days = Math.min(3, Math.max(1, Math.floor(Number(args?.days) || 3)));
      const [data, profile, reminders] = await Promise.all([
        fetchWeather(city, { days, lat, lon }),
        effectiveProfile(),
        loadReminders(),
      ]);
      const alerts = evaluateAlerts(data);
      const prefix = alerts.length ? `${alerts.slice(0, 2).map(formatAlert).join('\n')}\n` : '';
      const todayReminders = remindersForDay(reminders);
      return { text: prefix + buildCareBrief(data, profile, { reminders: todayReminders }) };
    },
  }));
}
