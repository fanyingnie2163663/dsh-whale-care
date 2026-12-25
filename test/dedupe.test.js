import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = mkdtempSync(path.join(os.tmpdir(), 'whale-dedupe-'));
process.env.DSH_HOME = home;
mkdirSync(path.join(home, 'whale-weather'), { recursive: true });
delete process.env.DSH_WEATHER_PROVIDER;
delete process.env.DSH_WEATHER_FALLBACK;
delete process.env.DSH_WEATHER_PROVIDER_MODULE;
delete process.env.DSH_WEATHER_TIMEOUT_MS;
delete process.env.DSH_WEATHER_TOTAL_TIMEOUT_MS;

const { fetchWeather, registerProvider, listProviders } = await import('../lib/providers.js');
const cfgPath = path.join(home, 'whale-weather', 'config.json');
const writeCfg = (cfg) => writeFileSync(cfgPath, JSON.stringify(cfg), { mode: 0o600 });
const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

test('fetchWeather in-flight 去重、失败清理与结果隔离', async () => {
  assert(listProviders().includes('wttr') && listProviders().includes('metno') && listProviders().includes('openmeteo') && listProviders().includes('custom'), '内置源列表契约不变');

  // 1) 同一城市并发两次只触发一次底层 provider；结束后第三次重新触发
  let okCalls = 0;
  let releaseOk;
  const okGate = new Promise((resolve) => { releaseOk = resolve; });
  registerProvider('dedupe-ok', async (city) => {
    okCalls += 1;
    await okGate;
    return {
      place: city,
      now: { temp: 20, desc: '晴' },
      days: [{ label: '今天', min: 10, max: 20, desc: '晴', hours: { h9: 18 }, rainHours: [{ hour: 15, prob: 20 }] }],
      air: { aqi: 40, dailyAqi: { '2026-12-26': 40 } },
    };
  });
  writeCfg({ provider: 'dedupe-ok', fallback: [] });

  const p1 = fetchWeather('去重城');
  const p2 = fetchWeather('去重城');
  await tick();
  assert.equal(okCalls, 1, '并发两次只调用底层 provider 一次');
  releaseOk();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(okCalls, 1, '共享 Promise 完成后仍只有一次底层调用');
  assert.equal(r1.provider, 'dedupe-ok');
  assert.equal(r2.place, '去重城');

  // 返回深克隆：调用方改嵌套对象（hours / rainHours / dailyAqi）不影响别人
  r1.now.temp = -99;
  r1.days.push({ label: '篡改' });
  r1.air.aqi = 999;
  r1.air.dailyAqi['2026-12-26'] = 999;
  r1.days[0].hours.h9 = -99;
  r1.days[0].rainHours[0].prob = -1;
  assert.equal(r2.now.temp, 20, 'now 对象隔离');
  assert.equal(r2.days.length, 1, 'days 数组隔离');
  assert.equal(r2.air.aqi, 40, 'air 对象隔离');
  assert.equal(r2.air.dailyAqi['2026-12-26'], 40, 'air.dailyAqi 深层隔离');
  assert.equal(r2.days[0].hours.h9, 18, 'days.hours 深层隔离');
  assert.equal(r2.days[0].rainHours[0].prob, 20, 'days.rainHours 深层隔离');

  const r3 = await fetchWeather('去重城');
  assert.equal(okCalls, 2, '请求结束后 Map 已清理，第三次重新触发底层 provider');
  assert.equal(r3.now.temp, 20);

  // 2) 失败不残留脏缓存：并发失败共享一次，之后重试会重新调用
  let failCalls = 0;
  let releaseFail;
  const failGate = new Promise((resolve) => { releaseFail = resolve; });
  registerProvider('dedupe-fail', async () => {
    failCalls += 1;
    await failGate;
    throw new Error('底层故障');
  });
  writeCfg({ provider: 'dedupe-fail', fallback: [] });
  const f1 = fetchWeather('失败城');
  const f2 = fetchWeather('失败城');
  await tick();
  assert.equal(failCalls, 1, '并发失败共享同一次底层调用');
  releaseFail();
  const failed = await Promise.allSettled([f1, f2]);
  assert(failed.every((x) => x.status === 'rejected'), '两个调用方都收到失败');
  assert(/所有天气源都失败了/.test(failed[0].reason.message), '失败文案保持契约');
  assert.equal(failCalls, 2, '单次 fetchWeather 内重试一次后仍失败（底层共 2 次）');

  const f3 = await fetchWeather('失败城').then(() => 'ok', () => 'rejected');
  assert.equal(f3, 'rejected', '失败后再次调用仍正常返回失败');
  assert.equal(failCalls, 4, '失败结束已清理 Map：第三次重新触发（含重试 2 次）');

  // 3) 外部 signal 取消只影响本调用方，不误杀共享请求
  let sigCalls = 0;
  let releaseSig;
  const sigGate = new Promise((resolve) => { releaseSig = resolve; });
  registerProvider('dedupe-sig', async (city) => {
    sigCalls += 1;
    await sigGate;
    return { place: city, now: { temp: 18, desc: '多云' }, days: [] };
  });
  writeCfg({ provider: 'dedupe-sig', fallback: [] });
  const ac = new AbortController();
  const pAbort = fetchWeather('信号城', { signal: ac.signal });
  const pKeep = fetchWeather('信号城');
  await tick();
  assert.equal(sigCalls, 1, '带 signal 与不带 signal 的并发请求复用同一次拉取');
  ac.abort(new Error('调用方自己取消'));
  await assert.rejects(pAbort, /调用方自己取消/);
  assert.equal(sigCalls, 1, '单个调用方取消不会重发底层请求');
  releaseSig();
  const kept = await pKeep;
  assert.equal(kept.place, '信号城', '其他并发调用方不受误杀，正常拿到结果');

  // 4) 预先已 abort 的 signal 直接拒绝且不触发底层
  let preCalls = 0;
  registerProvider('dedupe-pre', async (city) => {
    preCalls += 1;
    return { place: city, now: { temp: 1, desc: '晴' }, days: [] };
  });
  writeCfg({ provider: 'dedupe-pre', fallback: [] });
  const pre = new AbortController();
  pre.abort(new Error('已经取消'));
  await assert.rejects(fetchWeather('预取消城', { signal: pre.signal }), /已经取消/);
  assert.equal(preCalls, 0, '已 abort 的请求不触发底层 provider');

  // 5) 不同 days / 坐标 / provider 链不会错误合并
  let keyCalls = 0;
  registerProvider('dedupe-key', async (city, opts) => {
    keyCalls += 1;
    return { place: city, now: { temp: 10, desc: '晴' }, days: [{ days: opts?.days ?? 0 }] };
  });
  writeCfg({ provider: 'dedupe-key', fallback: [] });
  const [ka, kb] = await Promise.all([
    fetchWeather('键城', { days: 1 }),
    fetchWeather('键城', { days: 2 }),
    fetchWeather('键城', { days: 1, lat: 31.8, lon: 117.2 }),
  ]);
  assert.equal(keyCalls, 3, 'days / lat-lon 不同时查询键不同，各自调用');
  assert.equal(ka.days[0].days, 1);
  assert.equal(kb.days[0].days, 2);

  // 6) 超时预算、城市原值空白与同名 provider 重注册不会误合并
  let verCalls = 0;
  let releaseVer1;
  const ver1Gate = new Promise((resolve) => { releaseVer1 = resolve; });
  registerProvider('dedupe-ver', async (city) => {
    verCalls += 1;
    await ver1Gate;
    return { place: city, now: { temp: 11, desc: '晴' }, days: [] };
  });
  writeCfg({ provider: 'dedupe-ver', fallback: [] });
  const pv1 = fetchWeather('版本城');
  await tick();
  registerProvider('dedupe-ver', async (city) => {
    verCalls += 1;
    return { place: city, now: { temp: 22, desc: '阴' }, days: [] };
  });
  const pv2 = await fetchWeather('版本城');
  releaseVer1();
  const pv1Res = await pv1;
  assert.equal(verCalls, 2, '同名 provider 重注册后不误用旧实现的 in-flight Promise');
  assert.equal(pv1Res.now.temp, 11);
  assert.equal(pv2.now.temp, 22);

  let spaceCalls = 0;
  registerProvider('dedupe-space', async (city) => {
    spaceCalls += 1;
    return { place: city, now: { temp: 15, desc: '晴' }, days: [] };
  });
  writeCfg({ provider: 'dedupe-space', fallback: [] });
  const [sp1, sp2] = await Promise.all([fetchWeather(' 空白城 '), fetchWeather('空白城')]);
  assert.equal(spaceCalls, 2, '原始 city 含空白时不跨入参错误合并');
  assert.equal(sp1.place, ' 空白城 ');
  assert.equal(sp2.place, '空白城');

  rmSync(home, { recursive: true, force: true });
  delete process.env.DSH_HOME;
});
