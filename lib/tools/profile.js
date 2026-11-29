// weather_profile：用户偏好档案的读写
import { defineTool } from '@deepseek-ai/dsh-tools';
import { effectiveProfile, loadProfile, saveProfile, describeProfile, dateKey } from '../profile.js';
import { coordsOf, parseLatLon, formatCoords, cachedCoords } from '../geo.js';
import { TEXT_OUT } from './shared.js';

const blank = (value) => value === undefined || value === null || String(value).trim() === '';

/**
 * 「当前生效的坐标」那一行：让人一眼看出「我设的生效没」「系统自己解析出来的是哪」。
 * 自定义坐标已经在 describeProfile 主行里了，这里只补「由城市名解析」和「还没固定」。
 */
async function coordLine(profile) {
  if (profile.lat != null && profile.lon != null) return null;
  const cached = await cachedCoords(profile.city);
  if (cached) return `坐标 ${formatCoords(cached)}（由城市名解析：${profile.city}）`;
  if (profile.city) return `坐标：未固定，按城市名「${profile.city}」解析（区级精度要用 lat/lon）`;
  return '坐标：未设置';
}

export function register(ctx) {
    ctx.tools.register(defineTool({
      name: 'weather_profile',
      description: '读取或修改小鲸鱼的本地用户偏好：默认/出差城市、坐标、称呼、冷暖敏感度、出行方式、伞、健康备注和每日关心设置。这些偏好会影响 weather_care 与 care_brief 的措辞和提醒。首次设置前先 action=get：若返回“印象（来自 xxx）”，优先参考已有线索，避免重复询问；只在用户明确提供或认可后写入。action=get 读取，action=set 通过 patch 修改；travelCity 传空字符串可结束出差。主动发送由宿主定时器触发，插件本身不推送。',
      parameters: {
        action: { type: 'string', required: true, enum: ['get', 'set'], description: 'get 或 set' },
        patch: {
          type: 'object',
          additionalProperties: false,
          description: 'action=set 时要修改的字段：{ city, travelCity, travelUntil, nickname, coldSensitive, heatSensitive, commute(walk|bike|transit|drive|none), hasUmbrella, notes, dailyCare, careTime }',
          properties: {
            city: { type: 'string', description: '默认城市' },
            lat: { type: 'number', description: '纬度（十进制度 -90~90），必须和 lon 成对；设了坐标就按坐标定位，区级/点位精度靠它' },
            lon: { type: 'number', description: '经度（十进制度 -180~180），必须和 lat 成对' },
            location: { type: 'string', description: '一次粘贴的坐标串，如 31.8639,117.2808（国内地图 App 长按地点 → 复制坐标就是这个形态）；等价于同时给 lat 和 lon' },
            travelCity: { type: 'string', description: '出差/临时所在城市；传空字符串取消' },
            travelUntil: { type: 'string', description: '临时城市用到哪天 YYYY-MM-DD；只设 travelCity 时默认 3 天' },
            nickname: { type: 'string', description: '希望被怎么称呼' },
            coldSensitive: { type: 'boolean', description: '是否怕冷' },
            heatSensitive: { type: 'boolean', description: '是否怕热' },
            commute: { type: 'string', description: 'walk | bike | transit | drive | none' },
            hasUmbrella: { type: 'boolean', description: '是否随身带伞' },
            notes: { type: 'string', description: '健康备注，如「有鼻炎」' },
            dailyCare: { type: 'boolean', description: '每天早上主动发一条天气关心；false = 关掉（说「别每天发了」时用）' },
            careTime: { type: 'string', description: '每天发关心的时刻，24 小时制 HH:MM（如 07:45）；不设 = 跟着作息自适应' },
          },
        },
      },
      output: TEXT_OUT,
      // 读改写 profile.json：不能声明成并发安全（2026-11-28 审查 P2）
      isConcurrencySafe: () => false,
      async execute(args) {
        const action = String(args?.action ?? '').toLowerCase();
        if (action !== 'get' && action !== 'set') {
          throw new Error(`action 必须是 get 或 set（收到「${args?.action ?? ''}」）`);
        }
        if (action === 'set') {
          const raw = { ...args?.patch };
          const clear = [];

          // location 粘贴串 → lat/lon；解析不了就直说格式，别瞎猜
          if (!blank(raw.location)) {
            const parsed = parseLatLon(raw.location);
            if (!parsed) {
              throw new Error(`location 只认「纬度,经度」两个数字，比如 31.8639,117.2808（收到「${raw.location}」）`);
            }
            raw.lat = parsed.lat;
            raw.lon = parsed.lon;
          }
          delete raw.location;

          // 坐标必须成对；只给一半要报错，不能默默用一半
          const hasLat = !blank(raw.lat);
          const hasLon = !blank(raw.lon);
          if (hasLat !== hasLon) {
            throw new Error('lat 和 lon 要成对给（纬度 + 经度缺一不可）；想改坐标就两个一起给，或者用 location 粘贴「31.8639,117.2808」');
          }
          if (hasLat) {
            const coords = coordsOf(raw.lat, raw.lon);
            if (!coords) {
              throw new Error(`坐标超出范围：纬度 -90~90、经度 -180~180（收到 ${raw.lat}, ${raw.lon}）`);
            }
            raw.lat = coords.lat;
            raw.lon = coords.lon;
          } else if ('lat' in (args?.patch ?? {}) || 'lon' in (args?.patch ?? {})) {
            // 两个都给空 = 清掉坐标，回到按城市名解析
            delete raw.lat;
            delete raw.lon;
            clear.push('lat', 'lon');
          }
          for (const key of ['travelCity', 'travelUntil']) {
            const v = raw[key];
            if (v === undefined || v === null) { delete raw[key]; continue; }
            const text = String(v).trim();
            if (text === '' || ['off', 'none', '取消', '结束'].includes(text.toLowerCase())) {
              clear.push(key);
              delete raw[key];
            }
          }
          if (raw.travelCity && !raw.travelUntil) {
            const until = new Date();
            until.setDate(until.getDate() + 3);
            raw.travelUntil = dateKey(until);
          }
          if (raw.travelUntil && !raw.travelCity && !clear.includes('travelCity')) {
            const current = await loadProfile();
            if (!current.travelCity) throw new Error('设置 travelUntil 时也要给 travelCity');
          }
          const saved = await saveProfile(raw, { clear });
          const savedLine = await coordLine(saved);
          return { text: [`已更新偏好：${describeProfile(saved)}`, savedLine].filter(Boolean).join('\n') };
        }
        const profile = await effectiveProfile();
        const line = await coordLine(profile);
        return { text: [`当前偏好：${describeProfile(profile)}`, line].filter(Boolean).join('\n') };
      },
    }));
}
