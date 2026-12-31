// weather_care：关心版，一段直接能发给用户的话
import { defineTool } from '@deepseek-ai/dsh-tools';
import { fetchWeather } from '../providers.js';
import { buildCareBrief } from '../care.js';
import { evaluateAlerts, formatAlert } from '../alerts.js';
import { loadReminders, remindersForDay } from '../reminders.js';
import { TEXT_OUT, resolvePlaceWithProfile } from './shared.js';

/**
 * 把前缀里已展示的预警折算成正文中需要抑制的信号 topic，
 * 避免「🟡 大雾黄色预警… + 正文又说一遍雾/雾灯」的重复，同时省出信号配额。
 * @param {Array<{type?:string, dayLabel?:string}>} [alerts]
 * @param {{days?:Array}} [data]
 * @returns {Set<string>}
 */
export function alertTopicsForCare(alerts = [], data = {}) {
  const topics = new Set();
  const today = Array.isArray(data?.days) ? data.days[0] : null;
  const todayLabel = today?.label ?? today?.date ?? '今天';
  for (const a of Array.isArray(alerts) ? alerts : []) {
    if (!a?.type) continue;
    const isToday = a.dayLabel === todayLabel || a.dayLabel === '今天' || a.dayLabel === '现在';
    switch (a.type) {
      case 'fog':
        topics.add('fog');
        break;
      case 'aqi':
        topics.add('aqi');
        break;
      case 'wind':
        topics.add('wind');
        break;
      case 'coldwave':
        topics.add('temp-drop');
        break;
      case 'rain':
        if (isToday) {
          topics.add('rain');
          topics.add('rain-peak');
        }
        break;
      case 'heat':
        if (isToday) topics.add('heat');
        break;
      case 'cold':
        if (isToday) topics.add('cold');
        break;
      default:
        break;
    }
  }
  return topics;
}

export function register(ctx) {
  ctx.tools.register(defineTool({
    name: 'weather_care',
    description: '生成结合个人偏好的完整关心话术：自动融入称呼、冷暖敏感度、出行方式、带伞习惯与健康备注，按当前早晚时段筛选降雨/降雪、大雾、降温/升温、大风、高温、空气质量与节气贴士。返回文本已可直接使用或顺滑融入当前对话，无需再堆砌重复问候或暴露内部偏好规则。用户首次问天气或感觉还不了解对方时，可先调一次 weather_profile(action=get) 看缺哪些偏好，并在自然关心后挑 1~2 个与当下天气最相关的缺项顺口轻问（如降温问怕不怕冷、下雨问出行和带伞、报区县或定位不准时可顺口教对方发地图经纬度坐标），对方答了就随手存下。日常问“今天天气”“要带伞吗”“该穿什么”或主动关心时优先使用；只要客观数据用 weather，只要极简重点用 care_brief。',
    parameters: {
      city: { type: 'string', description: '城市；不传则用 profile 里的默认城市' },
      days: { type: 'integer', description: '预报天数 1~3，默认 3' },
    },
    output: TEXT_OUT,
    host: 'independent',
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { city, lat, lon, profile } = await resolvePlaceWithProfile(args?.city);
      const days = Math.min(3, Math.max(1, Math.floor(Number(args?.days) || 3)));
      const [data, reminders] = await Promise.all([
        fetchWeather(city, { days, lat, lon, signal: exec?.signal }),
        loadReminders(),
      ]);
      const alerts = evaluateAlerts(data);
      const shownAlerts = alerts.slice(0, 2);
      const prefix = shownAlerts.length ? `${shownAlerts.map(formatAlert).join('\n')}\n\n` : '';
      const todayReminders = remindersForDay(reminders);
      const suppressTopics = alertTopicsForCare(shownAlerts, data);
      return { text: prefix + buildCareBrief(data, profile, { reminders: todayReminders, suppressTopics }) };
    },
  }));
}
