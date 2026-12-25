// 工具之间共用的东西：输出形状、城市解析、卡片目录。
import path from 'node:path';
import os from 'node:os';
import { effectiveProfile } from '../profile.js';

/**
 * @type {{
 *   schema: { type: 'object', additionalProperties: true, properties: { text: { type: 'string', required: true } } },
 *   render: (args: any, value: { text: string }) => any[],
 * }}
 */
const TEXT_OUT = {
  schema: { type: 'object', additionalProperties: true, properties: { text: { type: 'string', required: true } } },
  render: (_args, v) => [{ type: 'text', text: v.text }],
};

const NO_CITY_MESSAGE = '还没设置默认城市：先调用 weather_profile(action="get") 查看是否已有外部线索；若确实没有，请自然询问用户所在城市（若需精确到区/县/镇，可顺口教对方在地图 App 长按复制经纬度发来并用 patch.location 保存），或直接在参数里传城市名';

/** 从已加载的 profile 解析地点（同步、不读盘）。 */
function placeFromProfile(profile) {
  if (profile.lat != null && profile.lon != null) {
    return { city: String(profile.city ?? '').trim() || '这里', lat: profile.lat, lon: profile.lon };
  }
  if (profile.city) return { city: profile.city, lat: null, lon: null };
  throw Object.assign(new Error(NO_CITY_MESSAGE), { code: 'NO_CITY' });
}

/**
 * 解析「这次要查哪儿」：城市 + 可选坐标。
 * 坐标只在**没显式给城市名**时生效 —— 用户临时问「上海」就按上海查，
 * 不能拿 profile 里自己家的坐标去查上海（那是另一种撒谎）。
 * @returns {Promise<{ city: string, lat: number|null, lon: number|null }>}
 */
async function resolvePlace(city) {
  const explicit = city && String(city).trim();
  if (explicit) return { city: explicit, lat: null, lon: null };
  return placeFromProfile(await effectiveProfile());
}

/**
 * 同 resolvePlace，但同时把本次读到的 profile 透传出去：
 * - 未显式传城市名：只调用一次 effectiveProfile()（不再让调用方重复读 profile.json + user-context.json）；
 * - 显式传城市名：withProfile=true（默认）读取一次 profile；withProfile=false 时完全不读盘。
 * @param {string} [city]
 * @param {{ withProfile?: boolean }} [options]
 * @returns {Promise<{ city: string, lat: number|null, lon: number|null, profile: Record<string, any> | null }>}
 */
async function resolvePlaceWithProfile(city, { withProfile = true } = {}) {
  const explicit = city && String(city).trim();
  if (explicit) {
    if (!withProfile) return { city: explicit, lat: null, lon: null, profile: null };
    const profile = await effectiveProfile();
    return { city: explicit, lat: null, lon: null, profile };
  }
  const profile = await effectiveProfile();
  return { ...placeFromProfile(profile), profile };
}

/** 兼容旧名字（只返回城市名）。 */
async function resolveCity(city) {
  return (await resolvePlace(city)).city;
}

function cardDir() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(home, 'whale-weather', 'cards');
}

export { TEXT_OUT, resolveCity, resolvePlace, resolvePlaceWithProfile, cardDir };
