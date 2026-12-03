// 天气源自愈：probe / set / reset 的离线单测（stub fetch，不联网）。
// 覆盖：探活、非法 order、配置损坏隔离、未知键保留、env 覆盖警告、单源有界、custom 三态、reset、自救文案。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = mkdtempSync(path.join(os.tmpdir(), 'whale-selfheal-'));
process.env.DSH_HOME = home;
mkdirSync(path.join(home, 'whale-weather'), { recursive: true });
delete process.env.DSH_WEATHER_PROVIDER;
delete process.env.DSH_WEATHER_FALLBACK;
delete process.env.DSH_WEATHER_PROVIDER_MODULE;

const cfgPath = path.join(home, 'whale-weather', 'config.json');
const writeCfg = (value) => writeFileSync(cfgPath, typeof value === 'string' ? value : JSON.stringify(value), { mode: 0o600 });
const readCfg = () => JSON.parse(readFileSync(cfgPath, 'utf8'));

const metnoFixture = () => {
  const rows = [];
  const start = Date.now() - 3 * 3600 * 1000;
  for (let i = 0; i < 96; i += 3) {
    rows.push({
      time: new Date(start + i * 3600 * 1000).toISOString(),
      data: {
        instant: { details: { air_temperature: 20 + (i % 5), relative_humidity: 50, wind_speed: 3 } },
        next_1_hours: { summary: { symbol_code: 'clearsky_day' }, details: { precipitation_amount: 0 } },
      },
    });
  }
  return { properties: { timeseries: rows } };
};

const originalFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes('wttr.in')) return new Response('boom', { status: 500 });
  if (u.includes('api.met.no')) return new Response(JSON.stringify(metnoFixture()), { status: 200 });
  if (u.includes('air-quality-api.open-meteo.com')) {
    return new Response(JSON.stringify({ current: { european_aqi: 30, pm2_5: 10 } }), { status: 200 });
  }
  if (u.includes('geocoding-api.open-meteo.com')) {
    return new Response(JSON.stringify({ results: [{ latitude: 31.86, longitude: 117.28, name: '合肥', country: '中国' }] }), { status: 200 });
  }
  return new Response('down', { status: 500 });
};

const { probeProviders, setProviderChain, resetProviderChain, fetchWeather } = await import('../lib/providers.js');
const { register: registerSourceTool } = await import('../lib/tools/source.js');
let sourceTool = null;
registerSourceTool({ tools: { register: (tool) => { sourceTool = tool; } } });

after(() => {
  globalThis.fetch = originalFetch;
  try { rmSync(home, { recursive: true, force: true }); } catch {}
  delete process.env.DSH_HOME;
});

test('source self-heal', async () => {
  // 1) probe：wttr 500、metno 可用、custom 未配置跳过，整体有界
  const started = Date.now();
  const probe = await probeProviders('合肥', { lat: 31.86, lon: 117.28, timeoutMs: 3000 });
  const elapsed = Date.now() - started;
  assert.equal(probe.chain.provider, 'wttr');
  assert.ok(Array.isArray(probe.results) && probe.results.length >= 3);
  const byName = new Map(probe.results.map((r) => [r.name, r]));
  assert.equal(byName.get('wttr').ok, false);
  assert.match(String(byName.get('wttr').error), /HTTP 500/);
  assert.equal(byName.get('metno').ok, true);
  assert.equal(typeof byName.get('metno').sample.temp, 'number');
  assert.equal(byName.get('openmeteo').ok, false);
  assert.equal(byName.get('custom').ok, false);
  assert.equal(byName.get('custom').skipped, true);
  assert.equal(byName.get('custom').configured, false);
  assert.ok(elapsed < 6000, 'probe 应在单源超时的两倍内返回，实际 ' + elapsed + 'ms');

  // 2) set 写 provider/fallback，保留 customModule 与未知键
  writeCfg({ customModule: '/x/y.mjs', keepMe: 1 });
  const set1 = await setProviderChain(['metno', 'wttr']);
  assert.equal(set1.after.provider, 'metno');
  assert.deepEqual(set1.after.fallback, ['wttr']);
  const file1 = readCfg();
  assert.equal(file1.provider, 'metno');
  assert.deepEqual(file1.fallback, ['wttr']);
  assert.equal(file1.customModule, '/x/y.mjs');
  assert.equal(file1.keepMe, 1);

  // 3) 非法 order
  await assert.rejects(() => setProviderChain(['nope']), /未知的天气源/);
  await assert.rejects(() => setProviderChain(['wttr', 'wttr']), /不能重复/);
  await assert.rejects(() => setProviderChain([]), /不能为空/);

  // 4) custom 未配置模块 → 明确报错
  writeCfg({});
  await assert.rejects(() => setProviderChain(['custom']), /customModule/);

  // 5) env 覆盖警告
  process.env.DSH_WEATHER_PROVIDER = 'wttr';
  const set2 = await setProviderChain(['metno', 'wttr']);
  assert.equal(set2.envWarnings.length, 1);
  delete process.env.DSH_WEATHER_PROVIDER;

  // 6) reset 只删 provider/fallback，保留其余键
  writeCfg({ customModule: '/x/y.mjs', keepMe: 1, provider: 'metno', fallback: ['wttr'] });
  const reset = await resetProviderChain();
  assert.equal(reset.after.provider, null);
  assert.equal(reset.after.fallback, null);
  const file2 = readCfg();
  assert.equal('provider' in file2, false);
  assert.equal('fallback' in file2, false);
  assert.equal(file2.customModule, '/x/y.mjs');
  assert.equal(file2.keepMe, 1);

  // 7) 坏 JSON 由 store 隔离后继续
  writeCfg('not-json');
  await setProviderChain(['wttr']);
  assert.equal(readCfg().provider, 'wttr');

  // 8) 所有源失败的错误带自救指引
  writeCfg({ provider: 'bogus', fallback: [] });
  await assert.rejects(() => fetchWeather('X'), /weather_source/);

  // 9) probe 时未配置 custom 是 skipped，不是失败
  writeCfg({ provider: 'wttr', fallback: ['metno'] });
  const probe2 = await probeProviders('合肥', { lat: 31.86, lon: 117.28, timeoutMs: 3000 });
  const custom2 = probe2.results.find((r) => r.name === 'custom');
  assert.equal(custom2.skipped, true);
  assert.equal(custom2.configured, false);

  // 10) 合法 JSON 但形状不对：不崩、写回普通对象
  writeCfg('[]');
  await setProviderChain(['wttr']);
  assert.equal(Array.isArray(readCfg()), false);
  assert.equal(readCfg().provider, 'wttr');
  writeCfg('null');
  await setProviderChain(['metno', 'wttr']);
  assert.equal(readCfg().provider, 'metno');

  // 11) provider=custom 但模块加载失败：early throw 也带自救指引
  writeCfg({ provider: 'custom', customModule: '/nonexistent/weather.mjs', fallback: [] });
  await assert.rejects(() => fetchWeather('X'), /weather_source/);

  // 12) 工具层：execute 默认 status、probe 文本可复制、set/reset 生效
  writeCfg({});
  const statusDefault = (await sourceTool.execute({})).text;
  assert.match(statusDefault, /当前生效链/);
  const probeText2 = (await sourceTool.execute({ action: 'probe', city: '合肥' })).text;
  assert.match(probeText2, /wttr/);
  assert.match(probeText2, /weather_source\(action="set"/);
  const setText2 = (await sourceTool.execute({ action: 'set', order: ['metno', 'wttr'] })).text;
  assert.match(setText2, /metno/);
  const statusAfter = (await sourceTool.execute({ action: 'status' })).text;
  assert.match(statusAfter, /metno/);
  await sourceTool.execute({ action: 'reset' });
  assert.equal('provider' in readCfg(), false);
});
