// weather：详细播报（当前 + 三天预报 + 预警 + 建议）
import { defineTool } from '@deepseek-ai/dsh-tools';
import { fetchWeather } from '../providers.js';
import { formatDetailed } from '../weather.js';
import { evaluateAlerts, formatAlert } from '../alerts.js';
import { TEXT_OUT, resolvePlace } from './shared.js';

export function register(ctx) {
  ctx.tools.register(defineTool({
    name: 'weather',
    description: '查询当前天气、空气质量（欧洲 AQI）与 1~7 天预报，附带风级、带伞/穿衣/出行建议及预报推算预警，无需 API Key。适合用户明确要看详细气温、风力、降水等客观数据时使用；日常问答或关心话术优先用 weather_care。若用户报的是具体区/县/镇查不到或觉得定位不够准，可主动引导对方从地图 App 长按复制经纬度发来并用 weather_profile(action="set", patch={ location }) 保存。回复时用自然口语总结关键结论，不必机械照念原始行或重复内部数据源标记。',
    parameters: {
      city: { type: 'string', description: '城市名，中文/拼音/英文均可；不传则用 profile 里的默认城市' },
      days: { type: 'integer', enum: [1, 2, 3, 4, 5, 6, 7], description: '预报天数 1~7，默认 3（wttr 源最多 3 天，metno / openmeteo 可到 7 天）' },
    },
    output: TEXT_OUT,
    host: 'independent',
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const { city, lat, lon } = await resolvePlace(args?.city);
      // schema 写 1~7，这里再收口一次（2026-11-28 审查 P3）
      const days = Math.min(7, Math.max(1, Math.floor(Number(args?.days) || 3)));
      const data = await fetchWeather(city, { days, lat, lon, signal: exec?.signal });
      const alerts = evaluateAlerts(data);
      const alertBlock = alerts.length ? `\n\n预警（预报推算）：\n${alerts.map(formatAlert).join('\n')}` : '';
      return { text: `${formatDetailed(data)}${alertBlock}\n\n（数据源：${data.provider || '未知'}）` };
    },
  }));
}
