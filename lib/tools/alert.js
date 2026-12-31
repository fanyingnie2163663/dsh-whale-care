// weather_alert：极端天气预警（本地阈值估算）
import { defineTool } from '@deepseek-ai/dsh-tools';
import { fetchWeather } from '../providers.js';
import { evaluateAlerts, formatAlert, markFiredAlerts } from '../alerts.js';
import { TEXT_OUT, resolvePlace } from './shared.js';

export function register(ctx) {
  ctx.tools.register(defineTool({
    name: 'weather_alert',
    description: '根据预报在本地估算暴雨、大风、高温、低温/寒潮、雷电、沙尘、大雾和空气污染的黄/橙/红预警。向用户转述时请明确这是“基于预报的本地估算”，非气象台官方预警，语气保持冷静且给出可执行防护建议。默认当天同类型只报一次，peek=true 仅查看且不记录。',
    parameters: {
      city: { type: 'string', description: '城市；不传则用 profile 里的默认城市' },
      peek: { type: 'boolean', description: 'true=只看不标记已报（默认 false）' },
    },
    output: TEXT_OUT,
    host: 'independent',
    // 读改写 alerts-fired.json：不能声明成并发安全（2026-11-28 审查 P2）
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const { city, lat, lon } = await resolvePlace(args?.city);
      const data = await fetchWeather(city, { lat, lon, signal: exec?.signal });
      const alerts = evaluateAlerts(data);
      if (!alerts.length) return { text: '当前没有达到预警标准的天气。' };
      if (args?.peek === true) return { text: alerts.map(formatAlert).join('\n') };
      const fresh = await markFiredAlerts(alerts);
      if (!fresh.length) return { text: '今天的预警已经报过了，没有新增。' };
      return { text: fresh.map(formatAlert).join('\n') };
    },
  }));
}
