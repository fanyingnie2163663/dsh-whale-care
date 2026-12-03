import test from 'node:test'
import nodeAssert from 'node:assert/strict'
import { makeChecker } from './harness.js'

// 离线单测：内置 MET Norway 兜底源（lib/metno.js）。
// 网络全部用假 fetch：不联网、不碰真实 api.met.no；每个用例前清缓存，避免互相污染。
// timeseries 用相对 now 的时间戳构造（每小时一项，覆盖今天 + 明天 + 后天），避免跨日腐化。
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// rememberGeocode 会写 $DSH_HOME/whale-weather/geocode-cache.json：指到临时目录，别碰真实偏好
const home = mkdtempSync(path.join(os.tmpdir(), 'whale-metno-'));
process.env.DSH_HOME = home;

const { metnoSymbolZh, fetchMetno, clearMetnoCache } = await import('../lib/metno.js');

const realFetch = globalThis.fetch;
const calls = [];
const okJson = (body) => ({ ok: true, status: 200, json: async () => body });

// 每小时一项，数值全部相同 → now / 日聚合的期望值不随运行时刻漂移。
function makeTimeseries() {
  const now = Date.now();
  const rows = [];
  for (let i = -2; i <= 70; i += 1) {
    rows.push({
      time: new Date(now + i * 3600 * 1000).toISOString(),
      data: {
        instant: {
          details: { air_temperature: 21.4, apparent_air_temperature: 20.6, relative_humidity: 63, wind_speed: 5 },
        },
        next_1_hours: { summary: { symbol_code: 'clearsky_day' }, details: { precipitation_amount: 0.2 } },
        next_6_hours: { summary: { symbol_code: 'clearsky_day' }, details: { precipitation_amount: 1.2 } },
      },
    });
  }
  return rows;
}

function stubFetch({ timeseries = makeTimeseries(), status = 200 } = {}) {
  calls.length = 0;
  globalThis.fetch = async (url) => {
    const text = String(url);
    calls.push(text);
    if (text.includes('geocoding-api')) {
      return okJson({ results: [{ latitude: 31.86, longitude: 117.28, name: '合肥', country: '中国' }] });
    }
    if (text.includes('air-quality')) return okJson({ current: { european_aqi: 42, pm2_5: 12 } });
    if (text.includes('api.met.no')) {
      if (status !== 200) return { ok: false, status, json: async () => ({}) };
      return okJson({ properties: { timeseries } });
    }
    throw new Error('不该请求这个地址：' + text);
  };
}

const { ok: assert, total } = makeChecker()

test('metno', async () => {
  // a) symbol_code → 中文关键映射（card.js 靠「雨 / 雪 / 晴 / 雾」等关键字选图标）
  assert(metnoSymbolZh('clearsky_day') === '晴', 'clearsky_day → 晴');
  assert(metnoSymbolZh('partlycloudy_day') === '多云', 'partlycloudy_day → 多云');
  assert(metnoSymbolZh('cloudy') === '阴', 'cloudy → 阴');
  assert(metnoSymbolZh('fog') === '雾', 'fog → 雾');
  assert(metnoSymbolZh('lightrain') === '小雨', 'lightrain → 小雨');
  assert(metnoSymbolZh('heavyrain') === '大雨', 'heavyrain → 大雨');
  assert(metnoSymbolZh('rainshowers') === '阵雨', 'rainshowers → 阵雨');
  assert(metnoSymbolZh('sleet') === '雨夹雪', 'sleet → 雨夹雪');
  assert(metnoSymbolZh('snow') === '雪', 'snow → 雪');
  assert(
    /雨|雪/.test(metnoSymbolZh('lightrainshowers_night')) && /雨|雪/.test(metnoSymbolZh('snowshowers_day')),
    '带 _night / _day 后缀的阵雨、阵雪也能被雨雪正则识别',
  );

  // b) 给坐标：now / days / hours 结构完整
  clearMetnoCache();
  stubFetch();
  const data = await fetchMetno('合肥', { days: 3, lat: 31.86, lon: 117.28 });
  assert(data.provider === 'metno' && data.place === '合肥', 'provider / place 正确');
  assert(data.now.temp === 21.4 && data.now.feels === 20.6 && data.now.humidity === 63, 'now 的温度/体感/湿度来自 instant.details');
  assert(data.now.wind === 18 && data.now.desc === '晴', '风速 m/s → km/h 取整，desc 用 symbol 映射');
  assert(data.now.visibility === null && data.now.uv === null, 'MET Norway 没有能见度/UV → null（不编造）');
  assert(data.air?.aqi === 42, '空气段复用 Open-Meteo air-quality');
  assert(data.days.length === 3, 'days.length === 3（实际 ' + data.days.length + '）');
  assert(data.days.map((d) => d.label).join(',') === '今天,明天,后天', 'label 今天/明天/后天');
  assert(data.days.every((d) => d.min <= d.max && /^\d{2}-\d{2}$/.test(d.date)), 'min <= max 且 date 为 MM-DD');
  const hours = data.days[0].hours;
  assert(['h9', 'h12', 'h15', 'h18', 'h21'].every((k) => k in hours), 'hours 有 h9/h12/h15/h18/h21');
  assert(
    data.days.every((d) => d.rain === null && Array.isArray(d.rainHours) && d.rainHours.length === 0),
    'rain 一律 null、rainHours 一律空数组（MET Norway 不给降雨概率）',
  );
  assert(!calls.some((u) => u.includes('geocoding-api')), '给了坐标就不发地理编码请求');

  // c) 只给城市名：走 geocoding，place 仍是用户给的城市名
  clearMetnoCache();
  stubFetch();
  const byCity = await fetchMetno('合肥', { days: 3 });
  assert(calls.some((u) => u.includes('geocoding-api')), '没坐标时请求 geocoding-api');
  assert(
    calls.some((u) => u.includes('api.met.no') && u.includes('lat=31.8600') && u.includes('lon=117.2800')),
    '用解析出的坐标请求 MET Norway',
  );
  assert(byCity.place === '合肥', 'place 保持城市名（不用 geocoding 返回的 name）');

  // d) 失败路径：HTTP 500 / timeseries 为空 → 抛可读错误
  clearMetnoCache();
  stubFetch({ status: 500 });
  let httpMsg = '';
  try { await fetchMetno('合肥', { lat: 31.86, lon: 117.28 }); } catch (e) { httpMsg = e.message; }
  assert(/MET Norway 天气服务 HTTP 500/.test(httpMsg), 'HTTP 500 抛出可读错误（' + httpMsg + '）');

  clearMetnoCache();
  stubFetch({ timeseries: [] });
  let emptyMsg = '';
  try { await fetchMetno('合肥', { lat: 31.86, lon: 117.28 }); } catch (e) { emptyMsg = e.message; }
  assert(/没有返回预报/.test(emptyMsg), 'timeseries 为空时抛错（' + emptyMsg + '）');

  // e) 15 分钟内存缓存：同一坐标第二次调用不再发请求
  clearMetnoCache();
  stubFetch();
  const first = await fetchMetno('合肥', { days: 3, lat: 31.86, lon: 117.28 });
  const callsAfterFirst = calls.length;
  const second = await fetchMetno('合肥', { days: 3, lat: 31.86, lon: 117.28 });
  assert(callsAfterFirst === 2, '首次取数发 2 个请求（天气 + 空气），实际 ' + callsAfterFirst);
  assert(calls.length === callsAfterFirst, '第二次命中缓存，请求数不增加（' + calls.length + '）');
  assert(second.now.temp === first.now.temp && second.days.length === 3, '缓存命中的数据仍完整');

  // f) 不给城市也不给坐标 → 明确报错
  clearMetnoCache();
  let noPlaceMsg = '';
  try { await fetchMetno('', {}); } catch (e) { noPlaceMsg = e.message; }
  assert(/城市不能为空/.test(noPlaceMsg), '既没城市也没坐标时报错（' + noPlaceMsg + '）');

  globalThis.fetch = realFetch;
  try { rmSync(home, { recursive: true, force: true }); } catch {}
  delete process.env.DSH_HOME;

  nodeAssert.equal(total(), 30, '断言总数 30')
})
