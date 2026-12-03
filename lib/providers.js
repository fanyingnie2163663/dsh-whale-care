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

import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { fetchWttr } from './weather.js';
import { fetchOpenMeteo } from './openmeteo.js';
import { fetchMetno } from './metno.js';

const builtins = new Map([
  ['wttr', fetchWttr],
  ['metno', fetchMetno],
  ['openmeteo', fetchOpenMeteo],
]);

const customProviders = new Map();
let loadedCustomModule = null;

export function registerProvider(name, fn) {
  if (typeof fn !== 'function') throw new Error('provider 必须是 async function');
  customProviders.set(String(name), fn);
}

export function listProviders() {
  return [...new Set([...builtins.keys(), ...customProviders.keys(), 'custom'])];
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

export async function loadProviderConfig() {
  let fileCfg = {};
  try {
    fileCfg = JSON.parse(await readFile(providersConfigPath(), 'utf8')) || {};
  } catch { fileCfg = {}; }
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

function resolveProvider(name, customFn) {
  if (name === 'custom') {
    if (!customFn) throw new Error('provider=custom 但没有配置 customModule');
    return customFn;
  }
  if (customProviders.has(name)) return customProviders.get(name);
  if (builtins.has(name)) return builtins.get(name);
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

export async function fetchWeather(city, opts = {}) {
  const cfg = await loadProviderConfig();
  let customFn = null;
  if (cfg.customModule) {
    try { customFn = await loadCustomModule(cfg.customModule); } catch (error) {
      // 自定义模块加载失败不致命：继续走内置源
      if (cfg.provider === 'custom') throw error;
    }
  }
  const chain = [...new Set([cfg.provider, ...(cfg.fallback || [])].filter(Boolean))];
  const attemptMs = budgetFromEnv('DSH_WEATHER_TIMEOUT_MS', DEFAULT_ATTEMPT_MS);
  const totalMs = budgetFromEnv('DSH_WEATHER_TOTAL_TIMEOUT_MS', DEFAULT_TOTAL_MS);
  const deadline = Date.now() + totalMs;
  const outer = new AbortController();
  const totalTimer = setTimeout(() => outer.abort(new Error('天气取数总超时（' + totalMs + 'ms）')), totalMs);
  if (typeof totalTimer.unref === 'function') totalTimer.unref();
  const errors = [];
  try {
    for (const name of chain) {
      let fn;
      try { fn = resolveProvider(name, customFn); } catch (error) { errors.push(name + ': ' + error.message); continue; }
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
  throw new Error('所有天气源都失败了（' + errors.join('；') + '）');
}
