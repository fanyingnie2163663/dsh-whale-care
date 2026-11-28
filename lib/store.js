// 统一的 JSON 存储：原子写 + 坏文件隔离。
//
// 起因（2026-11-28 外部审查 P1）：五处存储原先都是
//   readFile → JSON.parse（catch 一律返回空）+ writeFile 直接截断目标文件。
// 一次崩溃 / 断电 / 磁盘满会留下半截 JSON；下一次读静默返回空数组或空对象，
// 随后任何一次保存都会以「空数据」为基线整份覆盖——提醒、偏好、情绪会一起消失。
//
// 现在两件事收口在这里：
//   · readJson：文件不存在 → 默认值；解析失败 → 告警 + 把坏文件改名为
//     <file>.corrupt-<时间戳> 隔离（数据还在，可人工找回），再返回默认值；
//   · writeJson：写同目录临时文件（open 'wx' 独占创建，不跟随符号链接）→ fsync → rename；
//     失败清理临时文件。写前保留一份 .bak（best-effort）。

import { copyFile, mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';

let sequence = 0;

function describeError(error) {
  return error && error.message ? String(error.message) : String(error);
}

function warn(message) {
  // 插件没有自己的日志端口，直接走宿主控制台；只告警，不打断工具调用。
  console.warn('[whale-care] ' + message);
}

/** 把坏的存储文件改名隔离；失败返回 null（调用方据此决定是否 fail-closed）。 */
async function quarantine(file) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const target = file + '.corrupt-' + stamp;
  try {
    await rename(file, target);
    return target;
  } catch {
    return null;
  }
}

/**
 * 读一个 JSON 文件。
 * @param {string} file
 * @param {*} fallback 文件不存在 / 解析失败时返回的默认值
 * @param {{ bestEffort?: boolean }} [options] bestEffort=true 时连「隔离失败」也只告警（缓存类数据用）
 */
export async function readJson(file, fallback, { bestEffort = false } = {}) {
  let raw;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return fallback;
    warn('读取 ' + file + ' 失败：' + describeError(error) + '；按默认值继续');
    return fallback;
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    const moved = await quarantine(file);
    if (moved) {
      warn(file + ' 不是合法 JSON（' + describeError(error) + '），已隔离到 ' + moved + '；按默认值继续（原数据不会再被覆盖）');
      return fallback;
    }
    if (bestEffort) {
      warn(file + ' 不是合法 JSON 且隔离失败（' + describeError(error) + '）；按默认值继续');
      return fallback;
    }
    throw new Error('存储文件损坏且无法隔离，已拒绝按空数据继续写入：' + file + '（' + describeError(error) + '）');
  }
}

/** 原子写一个 JSON 文件（临时文件 + rename）；默认把旧文件备份成 .bak。 */
export async function writeJson(file, value, { mode = 0o600, backup = true } = {}) {
  const dir = path.dirname(file);
  await mkdir(dir, { recursive: true });
  // 旧文件先留一份 .bak：把「逻辑写错」也变成可恢复的问题（best-effort，失败不影响写入）
  if (backup) await copyFile(file, file + '.bak').catch(() => {});
  const body = JSON.stringify(value, null, 2) + '\n';
  sequence += 1;
  const temp = path.join(dir, '.' + path.basename(file) + '.' + process.pid + '.' + sequence + '.tmp');
  let handle;
  try {
    handle = await open(temp, 'wx', mode);
    await handle.writeFile(body, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temp, file);
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

const fileLocks = new Map();

/**
 * 串行化同一个文件的「读 → 改 → 写」：进程内按路径排队（2026-11-28 审查 P2）。
 * 多进程/多实例仍有竞态，但插件工具都在宿主同一进程里跑，这一层足够挡住
 * 「两条 add 只留一条」这类丢更新。
 * @template T
 * @param {string} file
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
export async function withFileLock(file, task) {
  const key = path.resolve(String(file));
  const previous = fileLocks.get(key);
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((resolve) => { release = () => resolve(); });
  fileLocks.set(key, gate);
  try {
    if (previous) await previous;
    return await task();
  } finally {
    release();
    if (fileLocks.get(key) === gate) fileLocks.delete(key);
  }
}
