import test from 'node:test'
import nodeAssert from 'node:assert/strict'
import { makeChecker } from './harness.js'

// 离线单测：天气源选择与降级。
// 重点验证「残缺结构」会被当成失败，让 fallback 继续试下一个源，
// 而不是把 {} 一路传到话术层。
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = mkdtempSync(path.join(os.tmpdir(), 'whale-prov-'));
process.env.DSH_HOME = home;
mkdirSync(path.join(home, 'whale-weather', 'providers'), { recursive: true });

const cfgPath = path.join(home, 'whale-weather', 'config.json');
const writeCfg = (cfg) => writeFileSync(cfgPath, JSON.stringify(cfg), { mode: 0o600 });

const modulesDir = path.join(home, 'whale-weather', 'providers');
const goodPath = path.join(modulesDir, 'good.mjs');
writeFileSync(
  goodPath,
  "export async function fetchWeather(city) { return { place: city, now: { temp: 20, desc: '晴' }, days: [{ min: 10, max: 20, desc: '晴', rain: 0, wind: 5 }] }; }\n",
);
const badPath = path.join(modulesDir, 'bad.mjs');
writeFileSync(badPath, 'export async function fetchWeather() { return {}; }\n');

const { fetchWeather, listProviders } = await import('../lib/providers.js');

const { ok: assert, total } = makeChecker()

test('providers', async () => {
assert(listProviders().includes('wttr') && listProviders().includes('metno') && listProviders().includes('openmeteo') && listProviders().includes('custom'), '内置源与 custom 都在列表里');

// 1) 自定义源返回完整结构 → 正常返回
writeCfg({ provider: 'custom', customModule: goodPath, fallback: [] });
const ok = await fetchWeather('测试城');
assert(ok.place === '测试城' && ok.provider === 'custom', '自定义源正常返回，provider 标记为 custom');
assert(Array.isArray(ok.days) && ok.days.length === 1, '返回的 days 结构完整');

// 2) 自定义源返回 {} → 视为失败，不再往下传
writeCfg({ provider: 'custom', customModule: badPath, fallback: [] });
let msg = '';
try { await fetchWeather('X'); } catch (e) { msg = e.message; }
assert(/结构不完整/.test(msg), '空对象被判定为「返回结构不完整」');
assert(/所有天气源都失败了/.test(msg), '失败信息汇总为「所有天气源都失败了」');

// 3) 未知 provider → 按 fallback 链继续
writeCfg({ provider: 'bogus', customModule: goodPath, fallback: ['custom'] });
const fallback = await fetchWeather('Y');
assert(fallback.provider === 'custom', '未知 provider 会降级到 fallback 链里的 custom');

// 4) custom 但没配模块 → 明确报错
process.env.DSH_WEATHER_PROVIDER = 'custom';
delete process.env.DSH_WEATHER_PROVIDER_MODULE;
writeCfg({ provider: 'custom', fallback: [] });
let msg2 = '';
try { await fetchWeather('Z'); } catch (e) { msg2 = e.message; }
assert(/customModule|custom/i.test(msg2), 'provider=custom 缺模块时给出可读错误');
delete process.env.DSH_WEATHER_PROVIDER;

// 5) 自定义模块放在数据目录外 → 拒绝（配置面不能变成任意代码执行）
const outsidePath = path.join(home, 'outside.mjs');
writeFileSync(outsidePath, "export async function fetchWeather(city) { return { place: city, now: { temp: 1, desc: '晴' }, days: [] }; }\n");
writeCfg({ provider: 'custom', customModule: outsidePath, fallback: [] });
let msg3 = '';
try { await fetchWeather('W'); } catch (e) { msg3 = e.message; }
assert(/必须放在/.test(msg3), '数据目录外的自定义模块被拒绝');

// 6) 取数有总预算：provider 挂起时不会无限阻塞
process.env.DSH_WEATHER_TIMEOUT_MS = '80';
process.env.DSH_WEATHER_TOTAL_TIMEOUT_MS = '200';
const hangPath = path.join(modulesDir, 'hang.mjs');
writeFileSync(hangPath, 'export async function fetchWeather() { return new Promise(() => {}); }\n');
writeCfg({ provider: 'custom', customModule: hangPath, fallback: [] });
const started = Date.now();
let msg4 = '';
try { await fetchWeather('H'); } catch (e) { msg4 = e.message; }
const elapsed = Date.now() - started;
assert(/超时|失败/.test(msg4), '挂起的源会被超时打断并汇总失败');
assert(elapsed < 2000, '挂起源在预算内返回（实测 ' + elapsed + 'ms）');

// 7) 瞬时失败重试一次后成功
delete process.env.DSH_WEATHER_TIMEOUT_MS;
delete process.env.DSH_WEATHER_TOTAL_TIMEOUT_MS;
const retryPath = path.join(modulesDir, 'retry.mjs');
writeFileSync(
  retryPath,
  'export async function fetchWeather(city) {\n  globalThis.__whaleRetry = (globalThis.__whaleRetry || 0) + 1;\n  if (globalThis.__whaleRetry === 1) throw new Error("瞬时网络错误");\n  return { place: city, now: { temp: 20, desc: "晴" }, days: [] };\n}\n',
);
writeCfg({ provider: 'custom', customModule: retryPath, fallback: [] });
const retried = await fetchWeather('R');
assert(retried.provider === 'custom' && globalThis.__whaleRetry === 2, '瞬时失败重试一次后成功');

try { rmSync(home, { recursive: true, force: true }); } catch {}
delete process.env.DSH_HOME;

  nodeAssert.equal(total(), 11, '断言总数 11')
})
