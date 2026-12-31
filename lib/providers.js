// 天气源（provider）抽象层：上层只认 fetchWeather(city, opts) 返回的固定形状，
// 具体从哪拿数据可以换——内置 wttr、MET Norway 与 open-meteo，也支持第三方自定义模块。
//
// 契约（任何 provider 都必须满足）：
//   async function fetchWeather(city: string, opts?: { days?: 1..7, lat?: number, lon?: number }) => {
//     place: string,
//     now: { temp, feels, desc, humidity, wind, visibility, uv },   // 数字单位：°C / % / km/h / km
//     air: { aqi, pm25, dailyAqi? } | null,                        // dailyAqi 可选：按天最大 AQI
//     days: [{ label, date, min, max, desc, rain, wind, precip,
//              hours: { h9, h12, h15, h18, h21 } }],              // rain=概率% wind=km/h precip=mm
//     // days 最多 7 天，给不了就少给（wttr 固定 3 天，open-meteo / MET Norway 到 7），上层按 length 降级
//     // lat/lon 成对时按坐标定位（区级/点位级只能靠它）：open-meteo 跳过地理编码，wttr 用坐标写法；
//     // 非成对 / 越界一律忽略，退回城市名。place 仍用城市名显示，不反查地名。
//     fetchedAt: number
//   }
//
// 选择顺序：
//   1. 环境变量 DSH_WEATHER_PROVIDER（wttr | metno | openmeteo | custom）
//   2. $DSH_HOME/whale-weather/config.json 的 provider
//   3. 默认 wttr
// 失败时按 fallback 列表依次重试（默认 wttr → metno → openmeteo）：
//   wttr.in 偶发短时 HTTP 500；api.open-meteo.com 的预报域在部分网络（如中国大陆）不可达，
//   但 geocoding / air-quality 子域可达；MET Norway 全球可达、免 Key，作为第二顺位兜底。

import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { readJson, writeJson, withFileLock } from './store.js';

// 内置源按需动态 import：只用默认 wttr 时不会把 metno / openmeteo 常驻进内存。
const builtinLoaders = {
  wttr: async () => (await import('./weather.js')).fetchWttr,
  metno: async () => (await import('./metno.js')).fetchMetno,
  openmeteo: async () => (await import('./openmeteo.js')).fetchOpenMeteo,
};
const builtinCache = new Map();

async function loadBuiltin(name) {
  if (builtinCache.has(name)) return builtinCache.get(name);
  const fn = await builtinLoaders[name]();
  if (typeof fn !== 'function') throw new Error(`内置天气源 ${name} 缺少 fetch 函数`);
  builtinCache.set(name, fn);
  return fn;
}

const customProviders = new Map();
const customProviderIds = new WeakMap();
let customProviderSeq = 0;
let loadedCustomModule = null;

function providerFnId(fn) {
  let id = customProviderIds.get(fn);
  if (!id) {
    customProviderSeq += 1;
    id = customProviderSeq;
    customProviderIds.set(fn, id);
  }
  return id;
}

export function registerProvider(name, fn) {
  if (typeof fn !== 'function') throw new Error('provider 必须是 async function');
  providerFnId(fn);
  customProviders.set(String(name), fn);
}

export function listProviders() {
  return [...new Set([...Object.keys(builtinLoaders), ...customProviders.keys(), 'custom'])];
}

export function providersConfigPath() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(home, 'whale-weather', 'config.json');
}

/** 自定义天气模块允许存放的目录（插件数据目录内）。 */
export function providersModuleDir() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(home, 'whale-weather', 'providers');
}

/**
 * 读取生效天气源配置。
 * @param {any} [rawFile] 调用方已读到的 config.json 内容（避免同一次工具执行重复读盘）；不传则自行读取。
 */
export async function loadProviderConfig(rawFile) {
  let fileCfg = {};
  if (rawFile !== undefined) {
    fileCfg = rawFile || {};
  } else {
    try {
      fileCfg = JSON.parse(await readFile(providersConfigPath(), 'utf8')) || {};
    } catch { fileCfg = {}; }
  }
  const envChain = String(process.env.DSH_WEATHER_FALLBACK || '')
    .split(',').map((s) => s.trim()).filter(Boolean);
  return {
    provider: String(process.env.DSH_WEATHER_PROVIDER || fileCfg.provider || 'wttr').trim(),
    fallback: envChain.length
      ? envChain
      : (Array.isArray(fileCfg.fallback) ? fileCfg.fallback.map(String) : ['metno', 'openmeteo']),
    customModule: String(process.env.DSH_WEATHER_PROVIDER_MODULE || fileCfg.customModule || '').trim(),
  };
}

/**
 * 自定义天气模块只允许放在插件数据目录内（2026-11-28 审查 P2）：
 * config / 环境变量只能选「目录里的哪个模块」，不能把任意本地文件变成代码执行入口。
 */
async function resolveCustomModule(modulePath) {
  const dir = providersModuleDir();
  let realDir;
  try {
    realDir = await realpath(dir);
  } catch {
    throw new Error(`自定义天气源目录不存在：${dir}（先创建该目录，并把 .mjs 模块放进去）`);
  }
  let realFile;
  try {
    realFile = await realpath(modulePath);
  } catch {
    throw new Error(`自定义天气模块不存在：${modulePath}`);
  }
  const rel = path.relative(realDir, realFile);
  if (rel === '' || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    throw new Error(`自定义天气模块必须放在 ${dir} 内（收到 ${modulePath}）`);
  }
  return realFile;
}

async function loadCustomModule(modulePath) {
  if (!modulePath) return null;
  const resolved = await resolveCustomModule(modulePath);
  if (loadedCustomModule && loadedCustomModule.path === resolved) return loadedCustomModule.fn;
  const mod = await import(pathToFileURL(resolved).href);
  const fn = mod?.fetchWeather ?? mod?.default?.fetchWeather ?? mod?.default;
  if (typeof fn !== 'function') throw new Error(`自定义天气模块 ${resolved} 没有导出 fetchWeather`);
  loadedCustomModule = { path: resolved, fn };
  return fn;
}

async function resolveProvider(name, customFn) {
  if (name === 'custom') {
    if (!customFn) throw new Error('provider=custom 但没有配置 customModule');
    return customFn;
  }
  if (customProviders.has(name)) return customProviders.get(name);
  if (Object.prototype.hasOwnProperty.call(builtinLoaders, name)) return loadBuiltin(name);
  throw new Error(`未知的天气源「${name}」，可用：${listProviders().join(' / ')}`);
}

// 预算：单源 12s、总 45s。三级链（wttr → metno → openmeteo）各带一次重试，
// 单源超时不能太大，否则第一个源挂住就把总预算吃光、后面的兜底没机会跑。
const DEFAULT_ATTEMPT_MS = 12000;
const DEFAULT_TOTAL_MS = 45000;
const MAX_ATTEMPTS = 2;
const RETRY_MIN_REMAINING_MS = 500;

/** 预算参数可被环境变量临时调小（测试/排查用），有上下限兜底。 */
function budgetFromEnv(name, fallback) {
  const n = Number(process.env[name]);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(120000, Math.max(500, Math.floor(n)));
}

const sleep = (ms) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms);
  if (typeof timer?.unref === 'function') timer.unref();
});

/**
 * 跑一次 provider 调用：单源超时 + 外部取消都能立刻停下
 * （2026-11-28 审查 P2：主备链不能因为一个源卡住就无限等）。
 * 即便 provider 自己不理会 signal，Promise.race 也保证调用方按时返回。
 */
async function attemptWithTimeout(fn, city, opts, ms, outerSignal) {
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort(outerSignal?.reason ?? new Error('取数已取消'));
  if (outerSignal) {
    if (outerSignal.aborted) throw new Error('取数已取消');
    outerSignal.addEventListener('abort', onOuterAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(new Error('单源超时（' + ms + 'ms）')), ms);
  if (typeof timer?.unref === 'function') timer.unref();
  const aborted = new Promise((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(controller.signal.reason ?? new Error('取数超时')), { once: true });
  });
  void aborted.catch(() => {});
  try {
    return await Promise.race([fn(city, { ...opts, signal: controller.signal }), aborted]);
  } finally {
    clearTimeout(timer);
    if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
  }
}

/** 判断是否是普通对象（config 形状防御：数组 / null / 字符串都当空对象）。 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** config.json 是否真实存在（reset 用它决定要不要创建文件）。 */
async function configExists() {
  try { await stat(providersConfigPath()); return true; } catch { return false; }
}

/** env 覆盖警告：写入 config 后 env 仍然优先，必须明确告诉 agent 当前不会立即生效。 */
function envOverrideWarnings() {
  const names = [];
  if (process.env.DSH_WEATHER_PROVIDER) names.push('DSH_WEATHER_PROVIDER');
  if (process.env.DSH_WEATHER_FALLBACK) names.push('DSH_WEATHER_FALLBACK');
  if (!names.length) return [];
  return ['环境变量 ' + names.join(' / ') + ' 正在覆盖 config：写入已保存，但当前仍按环境变量取源；要让新链立即生效，先移除这些环境变量。'];
}

/** 追加进 fetchWeather 失败文案的自救说明（agent 的唯一自救入口）。 */
export const SELF_HEAL_HINT = '自救：先调用 weather_source(action="probe") 看哪个源可用，再用 weather_source(action="set", order=[可用源...]) 切换并重试；全部不可用就用宿主的安全联网搜索/抓取临时查真实天气，注明来源和「临时来源」，不要编造数字。';

/**
 * 并发探活所有可用天气源：每个源单独超时，整体有界。
 * custom 三态：未配置 → skipped；已配置但加载失败 → ok:false；加载成功才真正探测。
 * @param {string} city
 * @param {{ days?: number, lat?: number|null, lon?: number|null, timeoutMs?: number, signal?: AbortSignal }} [options]
 */
export async function probeProviders(city, { days = 1, lat = null, lon = null, timeoutMs = 8000, signal } = {}) {
  if (signal?.aborted) throw abortReason(signal);
  const cfg = await loadProviderConfig();
  let customFn = null;
  let customError = null;
  if (cfg.customModule) {
    try {
      customFn = await loadCustomModule(cfg.customModule);
    } catch (error) {
      customError = error;
    }
  }
  const names = [...new Set([...listProviders(), cfg.provider, ...(Array.isArray(cfg.fallback) ? cfg.fallback : [])].map(String).filter(Boolean))];
  const attemptMs = Math.max(500, Math.floor(Number(timeoutMs) || 8000));
  const opts = { days, lat, lon };
  const results = await Promise.all(names.map(async (name) => {
    if (signal?.aborted) throw abortReason(signal);
    if (name === 'custom' && !cfg.customModule) {
      return { name, ok: false, skipped: true, configured: false, ms: 0, error: 'customModule 未配置（跳过）' };
    }
    if (name === 'custom' && customError) {
      return { name, ok: false, configured: true, ms: 0, error: String(customError?.message ?? customError) };
    }
    let fn;
    try {
      fn = name === 'custom' ? customFn : await resolveProvider(name, customFn);
    } catch (error) {
      return { name, ok: false, ms: 0, error: String(error?.message ?? error) };
    }
    const started = Date.now();
    try {
      const data = await attemptWithTimeout(fn, city, opts, attemptMs, signal);
      if (!data || typeof data !== 'object' || (!data.now && !Array.isArray(data.days))) {
        throw new Error('返回结构不完整（缺 now / days）');
      }
      return {
        name,
        ok: true,
        ms: Date.now() - started,
        sample: {
          temp: data.now?.temp ?? null,
          desc: data.now?.desc ?? null,
          days: Array.isArray(data.days) ? data.days.length : 0,
        },
      };
    } catch (error) {
      if (signal?.aborted) throw abortReason(signal);
      return { name, ok: false, ms: Date.now() - started, error: String(error?.message ?? error) };
    }
  }));
  return {
    chain: { provider: cfg.provider, fallback: cfg.fallback },
    env: {
      provider: process.env.DSH_WEATHER_PROVIDER ? String(process.env.DSH_WEATHER_PROVIDER) : null,
      fallback: process.env.DSH_WEATHER_FALLBACK ? String(process.env.DSH_WEATHER_FALLBACK) : null,
    },
    results,
  };
}

/**
 * 切换天气源链：写 config 的 provider（order[0]）与 fallback（其余），保留未知键。
 * 校验失败抛中文错误、不写坏 config；env 覆盖时返回警告而不是静默失效。
 * @param {string[]} order
 */
export async function setProviderChain(order) {
  const names = Array.isArray(order) ? order.map((item) => String(item ?? '').trim()) : [];
  if (!names.length) throw new Error('order 不能为空：至少给一个天气源（wttr / metno / openmeteo / custom）');
  const available = [...new Set(listProviders().map(String))];
  const seen = new Set();
  for (const name of names) {
    if (!name) throw new Error('order 里不能有空名字');
    if (!available.includes(name)) throw new Error('未知的天气源「' + name + '」，可用：' + available.join(' / '));
    if (seen.has(name)) throw new Error('order 里不能重复天气源「' + name + '」');
    seen.add(name);
  }
  const effective = await loadProviderConfig();
  if (seen.has('custom') && !effective.customModule) {
    throw new Error('order 要用 custom 时，必须先配置 customModule（写进 $DSH_HOME/whale-weather/config.json 或设置 DSH_WEATHER_PROVIDER_MODULE）');
  }
  const before = { provider: effective.provider, fallback: effective.fallback };
  const file = providersConfigPath();
  let after = { provider: names[0], fallback: names.slice(1) };
  await withFileLock(file, async () => {
    const raw = await readJson(file, {});
    const next = isPlainObject(raw) ? { ...raw } : {};
    next.provider = names[0];
    next.fallback = names.slice(1);
    await writeJson(file, next);
    after = { provider: next.provider, fallback: next.fallback };
  });
  return { before, after, envWarnings: envOverrideWarnings() };
}

/** 恢复默认链：删除 config 的 provider / fallback，保留 customModule 及其它键（文件不存在时不创建空文件）。 */
export async function resetProviderChain() {
  const effective = await loadProviderConfig();
  const before = { provider: effective.provider, fallback: effective.fallback };
  const file = providersConfigPath();
  await withFileLock(file, async () => {
    const existed = await configExists();
    if (!existed) return;
    const raw = await readJson(file, {});
    if (!isPlainObject(raw)) return;
    const next = { ...raw };
    const hadKeys = Object.prototype.hasOwnProperty.call(next, 'provider') || Object.prototype.hasOwnProperty.call(next, 'fallback');
    delete next.provider;
    delete next.fallback;
    if (!hadKeys && Object.keys(next).length === 0) return;
    await writeJson(file, next);
  });
  return { before, after: { provider: null, fallback: null }, envWarnings: envOverrideWarnings() };
}

// 进程内并发去重：相同规范化查询在拉取中只触发一次底层 provider，结束（成功或失败）立即删除。
const inflightWeather = new Map();

function weatherQueryKey(city, opts, cfg, attemptMs, totalMs) {
  const userOpts = opts && typeof opts === 'object' ? opts : {};
  const days = userOpts.days === undefined || userOpts.days === null ? '' : String(userOpts.days);
  const lat = userOpts.lat === undefined || userOpts.lat === null ? '' : String(userOpts.lat);
  const lon = userOpts.lon === undefined || userOpts.lon === null ? '' : String(userOpts.lon);
  const chainList = [...new Set([cfg.provider, ...(cfg.fallback || [])].filter(Boolean))];
  const chainSig = chainList.map((name) => {
    const fn = customProviders.get(name);
    return fn ? `${name}#${providerFnId(fn)}` : name;
  }).join('>');
  return JSON.stringify([String(city ?? ''), days, lat, lon, chainSig, cfg.customModule || '', attemptMs, totalMs]);
}

function deepCloneFallback(value, seen = new WeakMap()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return seen.get(value);
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) {
    const out = [];
    seen.set(value, out);
    for (const item of value) out.push(deepCloneFallback(item, seen));
    return out;
  }
  const out = {};
  seen.set(value, out);
  for (const [k, v] of Object.entries(value)) out[k] = deepCloneFallback(v, seen);
  return out;
}

function cloneWeatherResult(data) {
  if (!data || typeof data !== 'object') return data;
  try {
    return structuredClone(data);
  } catch {
    return deepCloneFallback(data);
  }
}

function abortReason(signal) {
  return signal?.reason instanceof Error ? signal.reason : new Error('取数已取消');
}

/** 外部 caller 的取消只影响它自己的等待，不中止共享中的底层请求（不互相误杀）。 */
function awaitWithSignal(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (error) => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}

export async function fetchWeather(city, opts = {}) {
  const rawOpts = /** @type {any} */ (opts);
  /** @type {AbortSignal | undefined} */
  const signal = rawOpts && typeof rawOpts === 'object' ? rawOpts.signal : undefined;
  if (signal?.aborted) throw abortReason(signal);
  const cfg = await loadProviderConfig();
  if (signal?.aborted) throw abortReason(signal);
  const attemptMs = budgetFromEnv('DSH_WEATHER_TIMEOUT_MS', DEFAULT_ATTEMPT_MS);
  const totalMs = budgetFromEnv('DSH_WEATHER_TOTAL_TIMEOUT_MS', DEFAULT_TOTAL_MS);
  const key = weatherQueryKey(city, opts, cfg, attemptMs, totalMs);
  let pending = inflightWeather.get(key);
  if (!pending) {
    pending = fetchWeatherUncached(city, opts, cfg, { attemptMs, totalMs });
    inflightWeather.set(key, pending);
    const cleanup = () => { if (inflightWeather.get(key) === pending) inflightWeather.delete(key); };
    pending.then(cleanup, cleanup);
  }
  const result = await awaitWithSignal(pending, signal);
  return cloneWeatherResult(result);
}

async function fetchWeatherUncached(city, opts, cfg, budgets = {}) {
  let customFn = null;
  if (cfg.customModule) {
    try { customFn = await loadCustomModule(cfg.customModule); } catch (error) {
      // 自定义模块加载失败不致命：继续走内置源；但如果当前主源就是 custom，这就是最终失败，文案必须带自救指引
      if (cfg.provider === 'custom') throw new Error(String(error?.message ?? error) + '。' + SELF_HEAL_HINT);
    }
  }
  const chain = [...new Set([cfg.provider, ...(cfg.fallback || [])].filter(Boolean))];
  const attemptMs = budgets.attemptMs ?? budgetFromEnv('DSH_WEATHER_TIMEOUT_MS', DEFAULT_ATTEMPT_MS);
  const totalMs = budgets.totalMs ?? budgetFromEnv('DSH_WEATHER_TOTAL_TIMEOUT_MS', DEFAULT_TOTAL_MS);
  const deadline = Date.now() + totalMs;
  const outer = new AbortController();
  const totalTimer = setTimeout(() => outer.abort(new Error('天气取数总超时（' + totalMs + 'ms）')), totalMs);
  if (typeof totalTimer.unref === 'function') totalTimer.unref();
  const errors = [];
  try {
    for (const name of chain) {
      let fn;
      try { fn = await resolveProvider(name, customFn); } catch (error) { errors.push(name + ': ' + error.message); continue; }
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) { errors.push(name + ': 总预算用完'); break; }
        try {
          const data = await attemptWithTimeout(fn, city, opts, Math.min(attemptMs, remaining), outer.signal);
          // 残缺结构也算失败：让 fallback 继续试下一个源，
          // 而不是把 {} / 半截数据一路传到话术层（那边只会降级成"没话说"）
          if (!data || typeof data !== 'object' || (!data.now && !Array.isArray(data.days))) {
            throw new Error('返回结构不完整（缺 now / days）');
          }
          return { ...data, provider: data.provider || name };
        } catch (error) {
          errors.push(name + '#' + attempt + ': ' + (error?.message ?? error));
          if (outer.signal.aborted) break;
          // 预算够才重试一次；预算紧就直接交给 fallback 链
          if (attempt < MAX_ATTEMPTS && deadline - Date.now() > RETRY_MIN_REMAINING_MS) await sleep(150 * attempt);
          else break;
        }
      }
      if (outer.signal.aborted) break;
    }
  } finally {
    clearTimeout(totalTimer);
  }
  throw new Error('所有天气源都失败了（' + errors.join('；') + '）。' + SELF_HEAL_HINT);
}
