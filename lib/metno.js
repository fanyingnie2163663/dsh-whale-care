// MET Norway Locationforecast 2.0：内置的第三天气源 / 默认第二顺位兜底。
// 为什么是它：wttr.in 偶发短时 HTTP 500；Open-Meteo 的预报域（api.open-meteo.com）
// 在部分网络（中国大陆）TCP 通但 TLS 握手超时，而 MET Norway 全球可达、免 Key，
// 数据为 CC BY 4.0。它接在 wttr 后面，别再把天气卡赌在两个可能同时挂的源上。
//
// 分工与取舍：
//   · 城市名 → 坐标：复用 openmeteo.js 的 geocoding（geocoding-api 域对国内可达）；
//   · 天气：api.met.no locationforecast/2.0/complete；
//   · 空气质量：复用 openmeteo.js 的 air-quality（air-quality-api 域可达）。
// MET Norway 不提供降雨概率、能见度和实际 UV：rain 一律 null、rainHours 一律 []、
// visibility / uv 一律 null，让上层自动降级，不编造数字。
// 缓存：MET Norway 要求缓存响应；这里按四舍五入后的经纬度做内存缓存，TTL 15 分钟。

import { numOrNull, timeoutSignal } from './weather.js';
import { coordsOf, rememberGeocode } from './geo.js';
import { clampDays, fetchAirQuality, geocodeCity } from './openmeteo.js';

const UA = 'dsh-whale-care/0.9.1 (+https://github.com/fanyingnie2163663/dsh-whale-care)';
const CACHE_TTL_MS = 15 * 60 * 1000;
const GEOCODE_TIMEOUT_MS = 6000;
const MAX_FORECAST_DAYS = 7;

const round1 = (value) => {
  const n = numOrNull(value);
  return n === null ? null : Math.round(n * 10) / 10;
};

// MET Norway 的 symbol_code 带 _day / _night / _polartwilight 后缀，先剥掉再查表；
// 表里没有的组合（比如 xxxandthunder）再走关键词兜底。
const METNO_ZH = {
  clearsky: '晴',
  fair: '晴间多云',
  partlycloudy: '多云',
  cloudy: '阴',
  fog: '雾',
  lightrain: '小雨',
  rain: '中雨',
  heavyrain: '大雨',
  lightrainshowers: '小阵雨',
  rainshowers: '阵雨',
  heavyrainshowers: '大阵雨',
  lightrainandthunder: '雷阵雨',
  rainandthunder: '雷阵雨',
  heavyrainandthunder: '强雷阵雨',
  lightsleet: '小雨夹雪',
  sleet: '雨夹雪',
  heavysleet: '大雨夹雪',
  lightsnow: '小雪',
  snow: '雪',
  heavysnow: '大雪',
  lightsnowshowers: '小阵雪',
  snowshowers: '阵雪',
  heavysnowshowers: '大阵雪',
  lightsnowandthunder: '雷雪',
  snowandthunder: '雷雪',
  heavysnowandthunder: '强雷雪',
};

/**
 * MET Norway symbol_code → 中文描述（用词与 weather.js 的 WEATHER_ZH 一致）。
 * 兜底顺序从最具体到最泛，保证「雨 / 雪 / 晴 / 雾」这类关键字能被 card.js 的正则识别。
 * @param {string} code
 */
export function metnoSymbolZh(code) {
  const raw = String(code ?? '').trim().toLowerCase();
  if (!raw) return '未知';
  const base = raw.replace(/_(day|night|polartwilight)$/, '');
  if (METNO_ZH[base]) return METNO_ZH[base];
  if (/thunder/.test(base) && /snow/.test(base)) return '雷雪';
  if (/thunder/.test(base) && /sleet/.test(base)) return '雷雨夹雪';
  if (/thunder/.test(base)) return '雷雨';
  if (/heavyrainshowers/.test(base)) return '大阵雨';
  if (/lightrainshowers/.test(base)) return '小阵雨';
  if (/rainshowers/.test(base)) return '阵雨';
  if (/heavysleet/.test(base)) return '大雨夹雪';
  if (/lightsleet/.test(base)) return '小雨夹雪';
  if (/sleet/.test(base)) return '雨夹雪';
  if (/heavyrain/.test(base)) return '大雨';
  if (/lightrain/.test(base)) return '小雨';
  if (/rain/.test(base)) return '中雨';
  if (/heavysnowshowers/.test(base)) return '大阵雪';
  if (/lightsnowshowers/.test(base)) return '小阵雪';
  if (/snowshowers/.test(base)) return '阵雪';
  if (/heavysnow/.test(base)) return '大雪';
  if (/lightsnow/.test(base)) return '小雪';
  if (/snow/.test(base)) return '雪';
  if (/fog/.test(base)) return '雾';
  if (/partlycloudy/.test(base)) return '多云';
  if (/clearsky/.test(base)) return '晴';
  if (/fair/.test(base)) return '晴间多云';
  if (/cloudy/.test(base)) return '阴';
  return '未知';
}

// 宿主本地时区（按天分组、按当地小时取 12 点附近和 6/9/12/15/18/21 点温度）
function hostTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

const TZ = hostTimeZone();
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' });

function dayKeyOf(date) {
  const parts = dayFmt.formatToParts(date);
  const get = (type) => (parts.find((p) => p.type === type) || {}).value || '';
  return get('year') + '-' + get('month') + '-' + get('day');
}

function hourOf(date) {
  const n = Number(hourFmt.format(date));
  return Number.isFinite(n) ? n : 0;
}

// 归一化结果的内存缓存：key 用四舍五入后的经纬度（~1km），15 分钟过期。
const cache = new Map();

/** 清空内存缓存（测试用；运行期不需要手动调用）。 */
export function clearMetnoCache() {
  cache.clear();
}

function cacheKeyOf(lat, lon) {
  return Math.round(lat * 100) / 100 + ',' + Math.round(lon * 100) / 100;
}

/** 拉 MET Norway timeseries；非 2xx / 空预报都抛中文错误。 */
async function fetchTimeseries(lat, lon, signal) {
  const url = 'https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=' + lat.toFixed(4) + '&lon=' + lon.toFixed(4);
  const res = await fetch(url, {
    headers: { 'user-agent': UA, accept: 'application/json' },
    signal: timeoutSignal(10000, signal),
  });
  if (!res.ok) throw new Error('MET Norway 天气服务 HTTP ' + res.status);
  const json = await res.json();
  const timeseries = json?.properties?.timeseries;
  if (!Array.isArray(timeseries) || !timeseries.length) throw new Error('MET Norway 没有返回预报数据');
  return timeseries;
}

function detailsOf(row) {
  return row?.data?.instant?.details ?? {};
}

function symbolOfRow(row) {
  const data = row?.data ?? {};
  const one = data.next_1_hours?.summary?.symbol_code;
  const six = data.next_6_hours?.summary?.symbol_code;
  return metnoSymbolZh(one ?? six);
}

/** 把 timeseries 归一化成 provider 契约里的 now / days（最多 7 天）。 */
function normalize(timeseries) {
  const nowMs = Date.now();

  // now：取时间最接近此刻的一项（不用固定下标，timeseries 起点不保证）
  let current = null;
  let currentDiff = Infinity;
  for (const row of timeseries) {
    const at = Date.parse(row?.time);
    if (!Number.isFinite(at)) continue;
    const diff = Math.abs(at - nowMs);
    if (diff < currentDiff) {
      currentDiff = diff;
      current = row;
    }
  }
  if (!current) throw new Error('MET Norway 返回数据不完整（没有可用的时间点）');
  const cur = detailsOf(current);

  // 按宿主本地时区把 timeseries 按天分组
  const groups = new Map();
  for (const row of timeseries) {
    const at = new Date(row?.time);
    if (Number.isNaN(at.getTime())) continue;
    const key = dayKeyOf(at);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ at, data: row?.data ?? {} });
  }

  const labels = ['今天', '明天', '后天'];
  const days = [];
  // 从「今天」开始最多 7 天；哪天完全没有数据就跳过（label 按与今天的真实天数差取）
  for (let offset = 0; offset <= MAX_FORECAST_DAYS && days.length < MAX_FORECAST_DAYS; offset += 1) {
    const key = dayKeyOf(new Date(nowMs + offset * 86400000));
    const rows = groups.get(key);
    if (!rows || !rows.length) continue;

    const temps = rows
      .map((r) => numOrNull(r.data?.instant?.details?.air_temperature))
      .filter((v) => v !== null);
    if (!temps.length) continue;

    // 12 点附近的 symbol 代表白天天气
    let midday = rows[0];
    let middayDiff = Infinity;
    for (const row of rows) {
      const diff = Math.abs(hourOf(row.at) - 12);
      if (diff < middayDiff) {
        middayDiff = diff;
        midday = row;
      }
    }

    let precip = 0;
    let windMax = null;
    for (const row of rows) {
      // 有逐 1 小时的降水量就用它，没有才退到 6 小时量（和 MET Norway 的字段一致）
      const amountOne = numOrNull(row.data?.next_1_hours?.details?.precipitation_amount);
      const amountSix = numOrNull(row.data?.next_6_hours?.details?.precipitation_amount);
      if (amountOne !== null) precip += amountOne;
      else if (amountSix !== null) precip += amountSix;

      const windSpeed = numOrNull(row.data?.instant?.details?.wind_speed);
      if (windSpeed !== null && (windMax === null || windSpeed > windMax)) windMax = windSpeed;
    }

    const hours = {};
    for (const target of [6, 9, 12, 15, 18, 21]) {
      let best = null;
      let bestDiff = 25;
      for (const row of rows) {
        const diff = Math.abs(hourOf(row.at) - target);
        const circular = Math.min(diff, 24 - diff);
        if (circular < bestDiff) {
          bestDiff = circular;
          best = row;
        }
      }
      hours['h' + target] = best ? round1(best.data?.instant?.details?.air_temperature) : null;
    }

    days.push({
      label: labels[offset] ?? key.slice(5),
      date: key.slice(5),
      min: round1(Math.min(...temps)),
      max: round1(Math.max(...temps)),
      desc: symbolOfRow(midday),
      // MET Norway 不提供降雨概率：rain 置 null、rainHours 空数组，让上层少说一句而不是编数字
      rain: null,
      wind: windMax === null ? null : Math.round(windMax * 3.6),
      precip: Math.round(precip * 10) / 10,
      hours,
      rainHours: [],
    });
  }

  if (!days.length) throw new Error('MET Norway 预报里没有可用日期');

  const nowWind = numOrNull(cur.wind_speed);
  return {
    now: {
      temp: round1(cur.air_temperature),
      feels: round1(cur.apparent_air_temperature),
      desc: symbolOfRow(current),
      humidity: numOrNull(cur.relative_humidity),
      wind: nowWind === null ? null : Math.round(nowWind * 3.6),
      // MET Norway 不给能见度 / 实际 UV：置 null 让上层降级，不编造
      visibility: null,
      uv: null,
    },
    days,
    fetchedAt: nowMs,
    provider: 'metno',
  };
}

/**
 * 取 MET Norway 天气，结构与其他 provider 完全一致（见 providers.js 头注释）。
 * @param {string} city 城市名（有坐标时只用来显示）
 * @param {{ days?: number, lat?: number, lon?: number, signal?: AbortSignal | null }} [options]
 *   成对坐标优先；没坐标时用 Open-Meteo geocoding 解析城市名。
 */
export async function fetchMetno(city, { days = 3, lat = null, lon = null, signal = null } = {}) {
  const rawPlace = String(city ?? '').trim();
  const place = rawPlace || '这里';
  const dayCount = clampDays(days);
  const fixed = coordsOf(lat, lon);

  let geoLat;
  let geoLon;
  if (fixed) {
    // 坐标优先：不查地理编码，省一次请求，也保住区级精度
    geoLat = fixed.lat;
    geoLon = fixed.lon;
  } else {
    if (!rawPlace) throw new Error('城市不能为空（也可以用 lat/lon 直接给坐标）');
    // 城市名 → 坐标；timeoutMs 压到 6s，别把主备链的总预算耗在定位上
    const geo = await geocodeCity(rawPlace, { signal, timeoutMs: GEOCODE_TIMEOUT_MS });
    const resolved = coordsOf(geo?.latitude, geo?.longitude);
    if (!resolved) throw new Error('城市名解析失败：「' + rawPlace + '」没有返回有效坐标');
    geoLat = resolved.lat;
    geoLon = resolved.lon;
    // 记住「城市名 → 坐标」给 weather_profile 的 describe 回显用（失败不影响取数）
    rememberGeocode(rawPlace, geoLat, geoLon);
  }

  const key = cacheKeyOf(geoLat, geoLon);
  const cached = cache.get(key);
  if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
    return { ...cached.data, place, days: cached.data.days.slice(0, dayCount) };
  }

  // 天气和空气质量并行取；AQI 失败只损失空气段，不影响天气
  const [timeseries, air] = await Promise.all([
    fetchTimeseries(geoLat, geoLon, signal),
    fetchAirQuality(geoLat, geoLon, 1, signal).catch(() => null),
  ]);

  const normalized = normalize(timeseries);
  const data = {
    now: normalized.now,
    air,
    days: normalized.days,
    fetchedAt: normalized.fetchedAt,
    provider: 'metno',
  };

  // 缓存放太多城市没意义（TTL 只有 15 分钟），满了整体清一次
  if (cache.size >= 64) clearMetnoCache();
  cache.set(key, { cachedAt: Date.now(), data });

  return { ...data, place, days: data.days.slice(0, dayCount) };
}
