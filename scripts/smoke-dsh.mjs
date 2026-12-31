#!/usr/bin/env node
/**
 * scripts/smoke-dsh.mjs — dsh-whale-care 真实 DSH 隔离冒烟（零第三方依赖）。
 *
 * Usage:
 *   node scripts/smoke-dsh.mjs [--dsh <cliPath>] [--require-dsh] [--keep-temp] [--verbose]
 *
 * 安全约束：
 *   - DSH_HOME 永远是 mkdtemp 创建的临时目录，并与真实 ~/.dsh 硬校验不相等；
 *   - Windows .cmd 启动器解析为底层 Electron-as-node 调用，shell:false 直接 spawn；
 *   - 所有临时目录与子进程在 finally 清理（--keep-temp 除外）。
 *
 * 链路：
 *   1) 初始化一次性隔离 profile（headless，失败回退 web）；
 *   2) npm pack 当前工作区并校验打包白名单（不含 docs/ test/ smoke-dsh.mjs notes/）；
 *   3) dsh plugin --profile <p> add <tarball>（验证 manifest / engines / peerDependencies）；
 *   4) dsh --profile <p> --dump-config 校验 whale-care 生效；
 *   5) 用 profile 里真实安装的 @deepseek-ai/dsh-tools 加载已安装包，apply(mockCtx) 校验 9 工具，
 *      并离线调用 weather_profile(action="get") / weather_source(action="status")。
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PROFILE = 'iso-smoke';
const COMMAND_TIMEOUT_MS = 300000;
const EXPECTED_TOOLS = [
  'care_brief', 'weather', 'weather_alert', 'weather_card', 'weather_care',
  'weather_mood', 'weather_profile', 'weather_reminder', 'weather_source',
].sort();

class SmokeSkip extends Error {
  constructor(message, detail) {
    super(message);
    this.detail = detail;
  }
}
class SmokeFailure extends Error {
  constructor(message, detail) {
    super(message);
    this.detail = detail;
  }
}

const options = parseArgs(process.argv.slice(2));
if (options.help) {
  printHelp();
  process.exit(0);
}

const state = { results: [], tempRoot: '', dshHome: '', children: [] };

process.exitCode = await main();

async function main() {
  try {
    return await runSmoke();
  } catch (error) {
    if (error instanceof SmokeSkip) {
      log('');
      log('[smoke] SKIP: ' + error.message);
      if (typeof error.detail === 'string' && error.detail !== '') log('[smoke] detail: ' + error.detail);
      log('[smoke] 跳过原因已完整记录，未伪造任何通过结果。');
      return options.requireDsh ? 1 : 0;
    }
    if (error instanceof SmokeFailure) {
      log('');
      log('[smoke] FAIL: ' + error.message);
      if (typeof error.detail === 'string' && error.detail !== '') log('[smoke] detail: ' + error.detail);
      return 1;
    }
    throw error;
  } finally {
    cleanup();
  }
}

async function runSmoke() {
  const cliPath = options.dsh !== '' ? options.dsh : process.env.DSH_CLI || autodetectCli();
  if (!cliPath || cliPath === '') {
    throw new SmokeSkip('未找到 DSH CLI（可用 --dsh <cliPath> 或 DSH_CLI 指定）', '--require-dsh 已设置时缺少 CLI 视为失败');
  }
  const descriptor = resolveCliDescriptor(cliPath);
  log('[smoke] DSH CLI: ' + (descriptor.label || cliPath));

  state.tempRoot = mkdtempSync(join(tmpdir(), 'dsh-iso-smoke-'));
  state.dshHome = join(state.tempRoot, 'dsh-home');
  mkdirSync(state.dshHome, { recursive: true });
  const realDshHome = resolve(homedir(), '.dsh');
  if (resolve(state.dshHome).toLowerCase() === realDshHome.toLowerCase()) {
    throw new SmokeFailure('拒绝运行：临时 DSH_HOME 解析为真实 ~/.dsh');
  }
  log('[smoke] temp root: ' + state.tempRoot);
  log('[smoke] DSH_HOME : ' + state.dshHome);

  step('1/6 初始化一次性隔离 profile（--from-default-profile headless / web）');
  let initTemplate = 'headless';
  let init = await runCommand(descriptor, ['--profile', PROFILE, '--from-default-profile', initTemplate, '--dump-config'], {
    env: { DSH_HOME: state.dshHome }, cwd: state.tempRoot, timeoutMs: 180000,
  });
  if (init.code !== 0) {
    if (options.verbose) log('[smoke] headless 初始化失败，回退 web：' + tail(init.stdout + init.stderr, 600));
    initTemplate = 'web';
    init = await runCommand(descriptor, ['--profile', PROFILE, '--from-default-profile', initTemplate, '--dump-config'], {
      env: { DSH_HOME: state.dshHome }, cwd: state.tempRoot, timeoutMs: 180000,
    });
  }
  if (init.code !== 0) {
    throw new SmokeSkip('初始化隔离 profile 失败（exit ' + init.code + '）', tail(init.stdout + init.stderr, 1600));
  }
  record('一次性隔离 profile 初始化成功（' + initTemplate + '）', true);

  step('2/6 npm pack 当前工作区 tarball 并校验打包白名单');
  const repoPack = await npmPack(REPO_ROOT, state.tempRoot, 'dsh-whale-care');
  record('npm pack -> ' + repoPack.filename, true, repoPack.files.length + ' files');
  const forbidden = repoPack.files.filter((file) => (
    file.startsWith('docs/') || file.startsWith('test/') || file.startsWith('notes/') ||
    file === 'scripts/smoke-dsh.mjs' || file.endsWith('/smoke-dsh.mjs') ||
    /^assets\/screenshot-[^/]+\.png$/i.test(file)
  ));
  record('打包白名单不含 docs/ test/ notes/ scripts/smoke-dsh.mjs 与 assets/screenshot-*.png', forbidden.length === 0, forbidden.join(', '));
  if (forbidden.length) throw new SmokeFailure('tarball 包含禁止发布的文件：' + forbidden.join(', '));
  const localeFiles = ['locale/en.json', 'locale/zh.json'];
  const missingLocale = localeFiles.filter((file) => !repoPack.files.includes(file));
  record('打包包含双语元数据 locale/en.json、locale/zh.json', missingLocale.length === 0, missingLocale.length ? '缺失 ' + missingLocale.join(', ') : localeFiles.join(', '));
  if (missingLocale.length) throw new SmokeFailure('tarball 缺少 locale 元数据：' + missingLocale.join(', '));
  const required = ['package.json', 'lib/index.js', 'scripts/demo.mjs', 'cordis.patch.yml', 'assets/icon.svg', 'README.md', 'README.en.md', 'LICENSE'];
  const missing = required.filter((file) => !repoPack.files.includes(file));
  record('打包包含全部必需文件', missing.length === 0, missing.length ? '缺失 ' + missing.join(', ') : required.length + ' 项');
  if (missing.length) throw new SmokeFailure('tarball 缺少必需文件：' + missing.join(', '));

  step('3/6 dsh plugin --profile ' + PROFILE + ' add <tarball>');
  const add = await runCommand(descriptor, ['plugin', '--profile', PROFILE, 'add', repoPack.tarball], {
    env: { DSH_HOME: state.dshHome }, cwd: state.tempRoot, timeoutMs: COMMAND_TIMEOUT_MS,
  });
  if (add.code !== 0) {
    throw new SmokeFailure(
      'dsh plugin add 失败（exit ' + add.code + '）：请检查 manifest / engines / peerDependencies 或网络环境',
      tail(add.stdout + add.stderr, 2000),
    );
  }
  record('DSH 接受 ' + repoPack.filename + '（manifest / engines / peerDependencies）', true);
  const addOutput = String(add.stdout || '') + '\n' + String(add.stderr || '');
  const addOutputPlain = addOutput.replace(/\u001b\[[0-9;]*m/g, '');
  const peerWarning = /Issues with peer dependencies found/i.test(addOutputPlain);
  record('dsh plugin add 输出无 Issues with peer dependencies found 告警', !peerWarning, peerWarning ? '检测到 peer 依赖告警' : 'clean');
  if (peerWarning) throw new SmokeFailure('dsh plugin add 输出包含 peer 依赖告警', tail(addOutputPlain, 1600));

  step('4/6 dsh --profile ' + PROFILE + ' --dump-config 校验 whale-care 生效');
  const dump = await runCommand(descriptor, ['--profile', PROFILE, '--dump-config'], {
    env: { DSH_HOME: state.dshHome }, cwd: state.tempRoot, timeoutMs: 120000,
  });
  const dumpStdout = dump.stdout || '';
  const dumpOk = dump.code === 0
    && /\bwhale-care\b/.test(dumpStdout)
    && /\bdsh-whale-care\b/.test(dumpStdout);
  record('--dump-config 包含 whale-care / dsh-whale-care', dumpOk, dump.code === 0 ? short(dumpStdout, 160) : 'exit=' + dump.code + ' ' + tail(dump.stdout + '\n' + dump.stderr, 400));
  if (!dumpOk) throw new SmokeFailure('--dump-config 未体现已安装插件（exit ' + dump.code + '）', tail(dump.stdout + '\n' + dump.stderr, 1200));

  step('5/6 在隔离 profile 中加载已安装包，验证 9 工具注册与离线调用');
  const profileDir = join(state.dshHome, 'profiles', PROFILE);
  const installedDir = findInstalledPackage(profileDir);
  if (!installedDir) {
    throw new SmokeFailure('在隔离 profile 中找不到已安装的 dsh-whale-care：' + profileDir);
  }
  record('定位到隔离 profile 已安装包', true, short(installedDir, 160));

  // DSH 0.3.x 的 profile 只装第三方插件；@deepseek-ai/dsh-tools 由宿主运行时自带（app.asar）。
  // 用真实宿主的 Electron-as-node + 解析钩子映射到宿主 node_modules，确保用的是宿主实装版本。
  const hostNodeModules = resolveHostNodeModules(descriptor, cliPath);
  if (!hostNodeModules) {
    throw new SmokeFailure('找不到宿主运行时 @deepseek-ai/dsh-tools（可从 DSH CLI 安装目录推导，或设置 DSH_HOST_NODE_MODULES）');
  }
  record('定位到宿主运行时 @deepseek-ai/dsh-tools', true, short(hostNodeModules, 160));

  const runnerPath = join(state.tempRoot, 'runner.mjs');
  const entryPath = join(installedDir, 'lib', 'index.js');
  writeFileSync(runnerPath, buildRunner(entryPath, installedDir));
  const runnerDescriptor = {
    label: (descriptor.env && descriptor.env.ELECTRON_RUN_AS_NODE === '1')
      ? descriptor.command + ' (electron-as-node) runner'
      : 'node runner',
    command: (descriptor.env && descriptor.env.ELECTRON_RUN_AS_NODE === '1') ? descriptor.command : process.execPath,
    args: (descriptor.env && descriptor.env.ELECTRON_RUN_AS_NODE === '1') ? ['--expose-internals'] : [],
    env: (descriptor.env && descriptor.env.ELECTRON_RUN_AS_NODE === '1') ? { ELECTRON_RUN_AS_NODE: '1' } : {},
  };
  const run = await runCommand(
    runnerDescriptor,
    [runnerPath],
    { env: { DSH_HOME: state.dshHome, DSH_SMOKE_HOST_NODE_MODULES: hostNodeModules }, cwd: profileDir, timeoutMs: 120000 },
  );
  const combined = run.stdout + '\n' + run.stderr;
  if (run.code !== 0) {
    throw new SmokeFailure('隔离加载已安装包失败（exit ' + run.code + '）：' + tail(combined, 1800));
  }
  const markerLine = run.stdout.split(/\r?\n/).find((line) => line.startsWith('SMOKE_RESULT '));
  if (!markerLine) throw new SmokeFailure('runner 未输出结果标记：' + tail(combined, 1200));
  let payload;
  try { payload = JSON.parse(markerLine.slice('SMOKE_RESULT '.length)); } catch (error) {
    throw new SmokeFailure('runner 结果 JSON 解析失败：' + String(error) + ' / ' + short(markerLine, 300));
  }
  const names = Array.isArray(payload.toolNames) ? [...payload.toolNames].sort() : [];
  const namesOk = JSON.stringify(names) === JSON.stringify(EXPECTED_TOOLS);
  record('apply(mockCtx) 注册 9 个工具且名称一致', namesOk, names.join(','));
  if (!namesOk) throw new SmokeFailure('工具注册结果不符：' + JSON.stringify(names));
  const profileOk = typeof payload.profileText === 'string' && payload.profileText.includes('当前偏好');
  record('离线调用 weather_profile(action="get") 成功', profileOk, short(payload.profileText, 120));
  if (!profileOk) throw new SmokeFailure('weather_profile 离线调用输出异常：' + short(payload.profileText, 300));
  const sourceOk = typeof payload.sourceText === 'string' && payload.sourceText.includes('天气源状态');
  record('离线调用 weather_source(action="status") 成功', sourceOk, short(payload.sourceText, 120));
  if (!sourceOk) throw new SmokeFailure('weather_source 离线调用输出异常：' + short(payload.sourceText, 300));
  const hostVersionOk = typeof payload.toolsVersion === 'string' && /^\d+\.\d+\.\d+/.test(payload.toolsVersion);
  record('使用宿主实装 @deepseek-ai/dsh-tools 执行 apply(mockCtx)', hostVersionOk, String(payload.toolsVersion));
  if (!hostVersionOk) throw new SmokeFailure('未能获取宿主 @deepseek-ai/dsh-tools 版本：' + String(payload.toolsVersion));

  const hostModules = payload.hostModules || {};
  const capabilities = payload.capabilities || {};
  const hostCapable = (() => {
    const versionMatch = /^(\d+)\.(\d+)\.(\d+)/.exec(String(payload.toolsVersion || ''));
    if (!versionMatch) return false;
    return Number(versionMatch[1]) > 0 || Number(versionMatch[2]) >= 4;
  })();
  if (hostCapable) {
    const hostRows = Array.isArray(payload.hostModes) ? payload.hostModes : [];
    const badHosts = hostRows.filter((row) => row.host !== 'independent');
    const hostOk = hostRows.length === EXPECTED_TOOLS.length && badHosts.length === 0;
    record('9 个工具均声明 host === "independent"', hostOk, hostOk ? '9/9' : JSON.stringify(hostRows).slice(0, 300));
    if (!hostOk) throw new SmokeFailure('工具 host 声明不符：' + JSON.stringify(hostRows));
  } else {
    log('  SKIP 工具 host 声明确认（宿主 dsh-tools ' + String(payload.toolsVersion) + ' 尚未提供 ToolDefinition.host）');
  }

  if (hostModules.registryPtc) {
    if (payload.registryPtcError) throw new SmokeFailure('导入宿主 @deepseek-ai/dsh-tool-registry-ptc 失败：' + tail(String(payload.registryPtcError), 1200));
    if (!capabilities.schemaProjection) {
      log('  SKIP jsonSchemaToTs 投影校验（宿主 @deepseek-ai/dsh-tool-registry-ptc 无 jsonSchemaToTs 导出）');
    } else {
      const rows = Array.isArray(payload.schemaProjection) ? payload.schemaProjection : [];
      const badRows = rows.filter((row) => !row.paramsOk || !row.outputOk || row.error);
      const schemaOk = rows.length === EXPECTED_TOOLS.length && badRows.length === 0;
      record('jsonSchemaToTs 校验 9 个工具 parameters 与 output.schema 投影有效', schemaOk, schemaOk ? '9/9' : JSON.stringify(badRows).slice(0, 400));
      if (!schemaOk) throw new SmokeFailure('工具 schema 投影异常：' + JSON.stringify(rows));
    }
  } else {
    log('  SKIP jsonSchemaToTs 投影校验（宿主无 @deepseek-ai/dsh-tool-registry-ptc）');
  }

  if (hostModules.appBoot) {
    if (payload.appBootError) throw new SmokeFailure('导入宿主 @deepseek-ai/dsh-app-boot 失败：' + tail(String(payload.appBootError), 1200));
    if (!capabilities.compat) {
      log('  SKIP evaluatePluginCompatibility 校验（宿主 @deepseek-ai/dsh-app-boot 无该导出）');
    } else {
      const compat = payload.compat || {};
      const runtimeVersion = compat.runtime && typeof compat.runtime.version === 'string' ? compat.runtime.version : '';
      const compatOk = Boolean(compat.runtime && compat.runtime.compatible === true
        && compat.v040 && compat.v040.compatible === true
        && compat.v041alpha && compat.v041alpha.compatible === true
        && compat.v050rc && compat.v050rc.compatible === false
        && compat.v050 && compat.v050.compatible === false);
      record('evaluatePluginCompatibility 实测：当前 runtime/' + runtimeVersion + '、0.4.0、0.4.1-alpha.1 通过，0.5.0-rc.1、0.5.0 拒绝', compatOk, compatOk ? '' : JSON.stringify(compat).slice(0, 400));
      if (!compatOk) throw new SmokeFailure('evaluatePluginCompatibility 结果不符：' + JSON.stringify(compat));
    }
    if (payload.pluginMetaError) throw new SmokeFailure('readPluginMeta 实测失败：' + tail(String(payload.pluginMetaError), 1200));
    if (!capabilities.pluginMeta) {
      log('  SKIP readPluginMeta 校验（宿主 @deepseek-ai/dsh-app-boot 无该导出）');
    } else {
      const meta = payload.pluginMeta;
      const nonEmpty = (value, lang) => Boolean(value && typeof value === 'object' && typeof value[lang] === 'string' && value[lang].trim() !== '');
      const iconPrefix = 'data:image/svg+xml;base64,';
      const iconOk = Boolean(meta && typeof meta.icon === 'string' && meta.icon.startsWith(iconPrefix) && meta.icon.length > iconPrefix.length);
      const metaOk = Boolean(meta && !meta.error
        && nonEmpty(meta.title, 'en') && nonEmpty(meta.title, 'zh')
        && nonEmpty(meta.description, 'en') && nonEmpty(meta.description, 'zh')
        && iconOk);
      const metaDetail = metaOk
        ? 'title=' + meta.title.en + '/' + meta.title.zh + ', icon=' + meta.icon.length + 'b'
        : JSON.stringify(meta ? { error: meta.error, title: meta.title, description: meta.description, icon: typeof meta.icon === 'string' ? meta.icon.slice(0, 40) : meta.icon } : meta).slice(0, 400);
      record('readPluginMeta 返回无 error、en/zh title/description 与 base64 svg icon', metaOk, metaDetail);
      if (!metaOk) throw new SmokeFailure('readPluginMeta 结果异常：' + metaDetail);
    }
  } else {
    log('  SKIP app-boot 兼容预检与 readPluginMeta（宿主无 @deepseek-ai/dsh-app-boot）');
  }

  if (hostModules.pluginDetail) {
    if (payload.pluginDetailError) throw new SmokeFailure('导入宿主 @deepseek-ai/dsh-plugin-detail 失败：' + tail(String(payload.pluginDetailError), 1200));
    if (payload.documentsError) throw new SmokeFailure('readPackageDocument 实测失败：' + tail(String(payload.documentsError), 1200));
    if (!capabilities.documents) {
      log('  SKIP readPackageDocument 校验（宿主 @deepseek-ai/dsh-plugin-detail 无对应导出）');
    } else {
      const docs = payload.documents || {};
      const zhOk = Boolean(docs.zh && docs.zh.origin === 'locale' && docs.zh.path === 'README.md' && docs.zh.length > 0);
      const enOk = Boolean(docs.en && docs.en.origin === 'locale' && docs.en.path === 'README.en.md' && docs.en.length > 0);
      const docsOk = zhOk && enOk;
      record('readPackageDocument 在 zh-CN / en 下解析到 README.md / README.en.md', docsOk, docsOk ? 'zh-CN=' + docs.zh.path + ' / en=' + docs.en.path : JSON.stringify(docs).slice(0, 300));
      if (!docsOk) throw new SmokeFailure('readPackageDocument 结果异常：' + JSON.stringify(docs));
    }
  } else {
    log('  SKIP readPackageDocument 校验（宿主无 @deepseek-ai/dsh-plugin-detail）');
  }

  const cancel = payload.cancel || {};
  const cancelEntryOk = (entry) => Boolean(entry && entry.rejected === true && !/cancel timeout/i.test(String(entry.message || '')) && Number(entry.ms) < 1500);
  const cancelOk = cancelEntryOk(cancel.weather) && cancelEntryOk(cancel.sourceProbe) && cancel.fetchCalls === 0;
  record('联网工具收到已取消 exec.signal 立即拒绝且不触发外网请求', cancelOk, cancelOk ? 'weather=' + cancel.weather.ms + 'ms probe=' + cancel.sourceProbe.ms + 'ms fetch=0' : JSON.stringify(cancel).slice(0, 400));
  if (!cancelOk) throw new SmokeFailure('取消信号实测失败：' + JSON.stringify(cancel));

  step('6/6 清理临时环境');
  log('');
  log('[smoke] PASS: 隔离 DSH_HOME 端到端链路全部通过（' + state.results.filter((row) => row.ok).length + ' checks）');
  return 0;
}

function resolveHostNodeModules(descriptor, cliPath) {
  if (typeof process.env.DSH_HOST_NODE_MODULES === 'string' && process.env.DSH_HOST_NODE_MODULES !== '') {
    return process.env.DSH_HOST_NODE_MODULES;
  }
  const candidates = [];
  const entryArg = [...(descriptor.args || [])].reverse().find((arg) => typeof arg === 'string' && /\.(?:js|mjs|cjs)$/i.test(arg));
  if (entryArg) {
    const normalized = entryArg.replace(/\\/g, '/');
    const marker = '/node_modules/';
    const idx = normalized.lastIndexOf(marker);
    if (idx > 0) candidates.push(normalized.slice(0, idx + '/node_modules'.length));
  }
  if (cliPath) {
    let dir = dirname(resolve(cliPath));
    for (let depth = 0; depth < 10; depth += 1) {
      candidates.push(join(dir, 'node_modules'));
      const parent = dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  for (const candidate of candidates) {
    // app.asar 只有 Electron-as-node 能读；普通 Node 的 existsSync 会返回 false，因此对 .asar 路径直接采信并由 runner 校验。
    if (candidate.includes('.asar')) return candidate;
    try {
      if (existsSync(join(candidate, '@deepseek-ai', 'dsh-tools', 'package.json'))) return candidate;
    } catch {
      // 继续尝试下一个候选路径
    }
  }
  return '';
}

function buildRunner(entryPath, installedDir) {
  const entryUrl = JSON.stringify(pathToFileURL(entryPath).href);
  const installedDirLiteral = JSON.stringify(installedDir);
  return `// 由 scripts/smoke-dsh.mjs 生成：在隔离 profile 中加载已安装包
import { readFileSync, existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const hostRoot = process.env.DSH_SMOKE_HOST_NODE_MODULES || '';
if (!hostRoot) throw new Error('缺少 DSH_SMOKE_HOST_NODE_MODULES');
const installedDir = ${installedDirLiteral};
function pickExport(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    for (const item of value) {
      const picked = pickExport(item);
      if (picked) return picked;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    for (const key of ['default', 'import', 'node', 'require']) {
      if (key in value) {
        const picked = pickExport(value[key]);
        if (picked) return picked;
      }
    }
  }
  return null;
}
function resolveHostBare(specifier) {
  if (!specifier.startsWith('@deepseek-ai/')) return null;
  const parts = specifier.split('/');
  const pkgName = parts.slice(0, 2).join('/');
  const pkgDir = path.join(hostRoot, ...pkgName.split('/'));
  let pkg;
  try { pkg = JSON.parse(readFileSync(path.join(pkgDir, 'package.json'), 'utf8')); } catch { return null; }
  const sub = parts.slice(2).join('/');
  const key = sub ? './' + sub : '.';
  let rel = null;
  const exportsField = pkg.exports;
  if (typeof exportsField === 'string') {
    rel = key === '.' ? exportsField : null;
  } else if (exportsField && typeof exportsField === 'object') {
    if (Object.prototype.hasOwnProperty.call(exportsField, key)) rel = pickExport(exportsField[key]);
    if (!rel) {
      for (const pattern of Object.keys(exportsField)) {
        const star = pattern.indexOf('*');
        if (star === -1) continue;
        const prefix = pattern.slice(0, star);
        const suffix = pattern.slice(star + 1);
        if (!key.startsWith(prefix) || !key.endsWith(suffix)) continue;
        const matched = key.slice(prefix.length, key.length - suffix.length);
        const target = pickExport(exportsField[pattern]);
        if (target) { rel = target.replaceAll('*', matched); break; }
      }
    }
  }
  if (!rel) rel = sub || pkg.main || 'index.js';
  const candidate = path.resolve(pkgDir, rel);
  if (!existsSync(candidate)) return null;
  return pathToFileURL(candidate).href;
}
function hostPackageExists(name) {
  try { return existsSync(path.join(hostRoot, ...('@deepseek-ai/' + name).split('/'), 'package.json')); } catch { return false; }
}
registerHooks({
  resolve(specifier, context, nextResolve) {
    const mapped = resolveHostBare(specifier);
    if (mapped) return { url: mapped, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const mod = await import(${entryUrl});
const registered = [];
const ctx = { tools: { register: (tool) => registered.push(tool) } };
mod.apply(ctx);
const byName = new Map(registered.map((tool) => [tool.name, tool]));
const profileTool = byName.get('weather_profile');
const sourceTool = byName.get('weather_source');
if (!profileTool || !sourceTool) throw new Error('缺少 weather_profile / weather_source');
const profileOut = await profileTool.execute({ action: 'get' });
const sourceOut = await sourceTool.execute({ action: 'status' });
let toolsVersion = '';
try {
  toolsVersion = JSON.parse(readFileSync(path.join(hostRoot, '@deepseek-ai', 'dsh-tools', 'package.json'), 'utf8')).version;
} catch (error) {
  toolsVersion = 'unknown: ' + String(error && error.message || error);
}
const installedPkg = JSON.parse(readFileSync(path.join(installedDir, 'package.json'), 'utf8'));
const payload = {
  name: mod.name,
  inject: mod.inject,
  toolNames: registered.map((tool) => tool.name),
  profileText: profileOut && profileOut.text,
  sourceText: sourceOut && sourceOut.text,
  toolsVersion,
  hostModes: registered.map((tool) => ({ name: tool.name, host: typeof tool.host === 'string' ? tool.host : null })),
  capabilities: {},
  hostModules: {
    appBoot: hostPackageExists('dsh-app-boot'),
    pluginDetail: hostPackageExists('dsh-plugin-detail'),
    registryPtc: hostPackageExists('dsh-tool-registry-ptc'),
  },
};

// 取消信号：已取消的 exec.signal 必须立即拒绝且不触发外网请求
const originalFetch = globalThis.fetch;
let fetchCalls = 0;
globalThis.fetch = () => { fetchCalls += 1; throw new Error('smoke: unexpected network request'); };
async function runCancelled(tool, args) {
  const controller = new AbortController();
  controller.abort(new Error('smoke cancelled'));
  let timer;
  const started = Date.now();
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('cancel timeout')), 2000);
    if (typeof timer.unref === 'function') timer.unref();
  });
  try {
    await Promise.race([tool.execute(args, { signal: controller.signal }), timeout]);
    return { rejected: false, ms: Date.now() - started, message: '' };
  } catch (error) {
    return { rejected: true, ms: Date.now() - started, message: String(error && error.message || error) };
  } finally {
    clearTimeout(timer);
  }
}
try {
  const weatherCancel = await runCancelled(byName.get('weather'), { city: '合肥', days: 3 });
  const sourceCancel = await runCancelled(sourceTool, { action: 'probe', city: '合肥' });
  payload.cancel = { weather: weatherCancel, sourceProbe: sourceCancel, fetchCalls };
  payload.capabilities.cancellation = true;
} finally {
  globalThis.fetch = originalFetch;
}

// app-boot：兼容预检 + 插件元数据（0.4 专属导出；旧宿主缺导出时自动跳过）
if (payload.hostModules.appBoot) {
  try {
    const appBoot = await import('@deepseek-ai/dsh-app-boot');
    if (typeof appBoot.evaluatePluginCompatibility === 'function') {
      const runtimeVersion = typeof appBoot.getDshRuntimeVersion === 'function' ? appBoot.getDshRuntimeVersion() : null;
      const cases = {
        runtime: runtimeVersion,
        v040: '0.4.0',
        v041alpha: '0.4.1-alpha.1',
        v050rc: '0.5.0-rc.1',
        v050: '0.5.0',
      };
      const compat = {};
      for (const key of Object.keys(cases)) {
        const version = cases[key];
        if (!version) { compat[key] = { skipped: true }; continue; }
        try {
          const issue = appBoot.evaluatePluginCompatibility(installedPkg, {}, version);
          compat[key] = { version, compatible: issue === undefined, issue: issue || null };
        } catch (error) {
          compat[key] = { version, error: String(error && error.message || error) };
        }
      }
      payload.compat = compat;
      payload.capabilities.compat = true;
    }
    if (typeof appBoot.readPluginMeta === 'function') {
      try {
        const parentURL = pathToFileURL(path.join(installedDir, 'package.json')).href;
        const meta = appBoot.readPluginMeta('dsh-whale-care', parentURL);
        payload.pluginMeta = meta || null;
        payload.capabilities.pluginMeta = true;
      } catch (error) {
        payload.pluginMetaError = String(error && error.message || error);
      }
    }
  } catch (error) {
    payload.appBootError = String(error && error.stack || error);
  }
}

// plugin-detail：zh-CN / en 文档选择（0.4 专属模块）
if (payload.hostModules.pluginDetail) {
  try {
    const detail = await import('@deepseek-ai/dsh-plugin-detail');
    if (typeof detail.readPackageDocument === 'function' && typeof detail.localFiles === 'function' && typeof detail.languageChain === 'function') {
      try {
        const files = detail.localFiles(installedDir, String(installedPkg.version || '0'));
        const signal = AbortSignal.timeout(15000);
        const maxBytes = 1024 * 1024;
        const zhDoc = await detail.readPackageDocument(files, '', detail.languageChain('zh-CN'), maxBytes, signal);
        const enDoc = await detail.readPackageDocument(files, '', detail.languageChain('en'), maxBytes, signal);
        payload.documents = {
          zh: zhDoc ? { origin: zhDoc.origin, path: zhDoc.path, length: zhDoc.markdown.length } : null,
          en: enDoc ? { origin: enDoc.origin, path: enDoc.path, length: enDoc.markdown.length } : null,
        };
        payload.capabilities.documents = true;
      } catch (error) {
        payload.documentsError = String(error && error.message || error);
      }
    }
  } catch (error) {
    payload.pluginDetailError = String(error && error.stack || error);
  }
}

// registry-ptc：工具 schema 投影（0.4 专属导出）
if (payload.hostModules.registryPtc) {
  try {
    const registryPtc = await import('@deepseek-ai/dsh-tool-registry-ptc');
    if (typeof registryPtc.jsonSchemaToTs === 'function') {
      const rows = [];
      for (const tool of registered) {
        let paramsOk = false;
        let outputOk = false;
        let error = null;
        try {
          const paramsTs = registryPtc.jsonSchemaToTs(tool.parameters);
          const outputSchema = tool.output && typeof tool.output === 'object'
            ? (tool.output.schema !== undefined ? tool.output.schema : tool.output)
            : null;
          const outputTs = registryPtc.jsonSchemaToTs(outputSchema);
          paramsOk = typeof paramsTs === 'string' && paramsTs.trim() !== '' && paramsTs.trim() !== 'unknown';
          outputOk = typeof outputTs === 'string' && outputTs.trim() !== '' && outputTs.trim() !== 'unknown';
        } catch (err) {
          error = String(err && err.message || err);
        }
        rows.push({ name: tool.name, paramsOk, outputOk, error });
      }
      payload.schemaProjection = rows;
      payload.capabilities.schemaProjection = true;
    }
  } catch (error) {
    payload.registryPtcError = String(error && error.stack || error);
  }
}

process.stdout.write('SMOKE_RESULT ' + JSON.stringify(payload) + '\\n');
`;
}

function findInstalledPackage(profileDir) {
  const direct = join(profileDir, 'node_modules', 'dsh-whale-care');
  if (existsSync(join(direct, 'package.json'))) return direct;
  const candidates = [];
  const walk = (dir, depth) => {
    if (depth > 4) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const full = join(dir, entry.name);
      if (entry.name === 'dsh-whale-care' && existsSync(join(full, 'package.json'))) {
        candidates.push(full);
        continue;
      }
      if (entry.name === 'node_modules' || entry.name === '.pnpm' || entry.name.startsWith('dsh-whale-care@')) {
        walk(full, depth + 1);
      }
    }
  };
  walk(join(profileDir, 'node_modules'), 0);
  return candidates[0] || '';
}

function parseArgs(argv) {
  const parsed = { dsh: '', requireDsh: false, keepTemp: false, verbose: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--dsh') {
      parsed.dsh = typeof argv[index + 1] === 'string' ? argv[index + 1] : '';
      index += 1;
      if (parsed.dsh === '') throw new SmokeFailure('--dsh 需要一个 CLI 路径');
    } else if (arg.startsWith('--dsh=')) {
      parsed.dsh = arg.slice('--dsh='.length);
    } else if (arg === '--require-dsh') {
      parsed.requireDsh = true;
    } else if (arg === '--keep-temp') {
      parsed.keepTemp = true;
    } else if (arg === '--verbose') {
      parsed.verbose = true;
    } else if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else {
      log('[smoke] 忽略未知参数：' + arg);
    }
  }
  return parsed;
}

function printHelp() {
  log('用法：node scripts/smoke-dsh.mjs [--dsh <cliPath>] [--require-dsh] [--keep-temp] [--verbose]');
  log('');
  log('  --dsh <cliPath>  DSH CLI 路径（默认读 DSH_CLI，再自动探测 dsh.cmd/dsh.exe/dsh）');
  log('  --require-dsh    找不到 CLI 或环境不支持时以非零退出（默认干净跳过并退出 0）');
  log('  --keep-temp      保留临时 DSH_HOME 目录以便排查');
  log('  --verbose        打印每一步的更多输出');
  log('');
  log('绝不触碰真实 ~/.dsh；临时目录在结束时删除（--keep-temp 除外）。');
}

function log(message) {
  process.stdout.write(String(message) + '\n');
}

function step(title) {
  log('');
  log('[smoke] > ' + title);
}

function record(name, ok, detail) {
  state.results.push({ name, ok });
  log('  ' + (ok ? 'PASS' : 'FAIL') + ' ' + name + (typeof detail === 'string' && detail !== '' ? ' [' + detail + ']' : ''));
  return ok;
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function short(text, limit) {
  const value = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : String(text);
  return value.length > limit ? value.slice(0, limit) + '...' : value;
}

function tail(text, limit) {
  const value = typeof text === 'string' ? text : String(text);
  return value.length > limit ? '...' + value.slice(value.length - limit) : value;
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function splitPath(value) {
  return typeof value === 'string' && value !== '' ? value.split(delimiter) : [];
}

function autodetectCli() {
  const candidates = [];
  const names = process.platform === 'win32' ? ['dsh.cmd', 'dsh.exe', 'dsh.bat', 'dsh'] : ['dsh'];
  for (const dir of splitPath(process.env.PATH)) {
    if (dir === '') continue;
    for (const name of names) candidates.push(join(dir, name));
  }
  if (process.platform === 'win32') {
    if (process.env.DSH_CLI_DIR) candidates.push(join(process.env.DSH_CLI_DIR, 'dsh.cmd'));
    const bases = [
      process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Programs') : '',
      process.env.ProgramFiles ? process.env.ProgramFiles : '',
      process.env['ProgramFiles(x86)'] ? process.env['ProgramFiles(x86)'] : '',
      'C:/Program Files',
      'C:/Program Files (x86)',
    ];
    for (const base of bases) {
      if (base === '') continue;
      candidates.push(join(base, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'));
      candidates.push(join(base, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin', 'dsh.exe'));
    }
  } else {
    candidates.push('/usr/local/bin/dsh', '/opt/deepseek-harness/resources/runtime/cli/bin/dsh', join(homedir(), '.local', 'bin', 'dsh'));
  }
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) return candidate;
    } catch {
      // Ignore unreadable candidates.
    }
  }
  return '';
}

function resolveCliDescriptor(cliPath) {
  const absolute = isAbsolute(cliPath) ? cliPath : resolve(process.cwd(), cliPath);
  if (!existsSync(absolute)) throw new SmokeSkip('找不到 DSH CLI：' + absolute);
  const lower = absolute.toLowerCase();
  if (process.platform === 'win32' && (lower.endsWith('.cmd') || lower.endsWith('.bat'))) {
    const parsed = parseBatchLauncher(absolute);
    if (parsed === undefined) {
      throw new SmokeSkip('给定的 Windows 批处理启动器无法解析为 Electron node 调用（需要 shell:false 直接 spawn）', absolute);
    }
    return parsed;
  }
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return { label: 'node ' + absolute, command: process.execPath, args: [absolute], env: {} };
  }
  return { label: absolute, command: absolute, args: [], env: {} };
}

function parseBatchLauncher(batchPath) {
  let text;
  try {
    text = readFileSync(batchPath, 'utf8');
  } catch {
    return undefined;
  }
  const dir = dirname(batchPath);
  const dirPrefix = dir.endsWith(sep) ? dir : dir + sep;
  const expanded = text.replace(/%~dp0/gi, dirPrefix);
  const match = /"([^"\r\n]+\.exe)"\s+--expose-internals\s+"([^"\r\n]+\.js)"/i.exec(expanded);
  if (match === null) return undefined;
  const command = resolve(match[1]);
  const entry = resolve(match[2]);
  if (!existsSync(command)) return undefined;
  const entryReadable = existsSync(entry) || entry.includes(sep + 'app.asar' + sep);
  if (!entryReadable) return undefined;
  return {
    label: command + ' ' + entry,
    command,
    args: ['--expose-internals', entry],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  };
}

function findNpmCli() {
  const candidates = [];
  if (typeof process.env.npm_execpath === 'string' && /npm-cli\.js$/i.test(process.env.npm_execpath)) {
    candidates.push(process.env.npm_execpath);
  }
  const nodeDir = dirname(process.execPath);
  candidates.push(join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  candidates.push(join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
  for (const dir of splitPath(process.env.PATH)) {
    if (dir === '') continue;
    candidates.push(join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'));
    if (process.platform === 'win32') {
      const shim = join(dir, 'npm.cmd');
      if (existsSync(shim)) {
        const resolvedShim = resolveNpmCmdShim(shim);
        if (resolvedShim !== undefined) candidates.push(resolvedShim);
      }
    }
  }
  for (const candidate of candidates) {
    try {
      if (typeof candidate === 'string' && candidate !== '' && existsSync(candidate)) return candidate;
    } catch {
      // Ignore unreadable candidates.
    }
  }
  return undefined;
}

function resolveNpmCmdShim(shimPath) {
  let text;
  try {
    text = readFileSync(shimPath, 'utf8');
  } catch {
    return undefined;
  }
  const dir = dirname(shimPath);
  const expanded = text.replace(/%~dp0/gi, dir.endsWith(sep) ? dir : dir + sep);
  const match = /"([^"\r\n]*npm-cli\.js)"/i.exec(expanded);
  if (match === null) return undefined;
  const candidate = resolve(match[1]);
  return existsSync(candidate) ? candidate : undefined;
}

async function npmPack(cwd, destination, label) {
  const npmCli = findNpmCli();
  if (npmCli === undefined) {
    throw new SmokeSkip('找不到 npm-cli.js，无法生成 tarball（smoke 需要 npm pack）');
  }
  const result = await runCommand(
    { label: 'node ' + npmCli, command: process.execPath, args: [npmCli], env: {} },
    ['pack', '--json', '--pack-destination', destination],
    { cwd, timeoutMs: 180000 },
  );
  const combined = result.stdout + '\n' + result.stderr;
  if (result.code !== 0) {
    throw new SmokeFailure('npm pack(' + label + ') 失败（exit ' + result.code + '）', tail(combined, 1200));
  }
  const parsed = parsePackJson(result.stdout);
  if (parsed === undefined) throw new SmokeFailure('npm pack(' + label + ') 未返回可解析的 JSON', tail(result.stdout, 600));
  return { tarball: join(destination, parsed.filename), filename: parsed.filename, files: parsed.files };
}

function parsePackJson(stdout) {
  const text = typeof stdout === 'string' ? stdout.trim() : '';
  if (text === '') return undefined;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    const match = /\[[\s\S]*\]/.exec(text);
    if (match === null) return undefined;
    try {
      parsed = JSON.parse(match[0]);
    } catch {
      return undefined;
    }
  }
  const entry = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!isObject(entry) || typeof entry.filename !== 'string') return undefined;
  const files = Array.isArray(entry.files)
    ? entry.files.map((file) => (isObject(file) && typeof file.path === 'string' ? file.path : String(file)))
    : [];
  if (!files.length && typeof entry.size === 'number') files.push('(unknown)');
  return { filename: entry.filename, files };
}

function spawnChild(descriptor, extraArgs, spawnOptions) {
  const optionsValue = spawnOptions === undefined ? {} : spawnOptions;
  const args = [...descriptor.args, ...extraArgs];
  const env = { ...process.env, ...descriptor.env, ...(optionsValue.env === undefined ? {} : optionsValue.env) };
  return spawn(descriptor.command, args, {
    cwd: optionsValue.cwd === undefined ? REPO_ROOT : optionsValue.cwd,
    env,
    stdio: optionsValue.stdio === undefined ? ['ignore', 'pipe', 'pipe'] : optionsValue.stdio,
    windowsHide: true,
    detached: process.platform !== 'win32',
  });
}

function runCommand(descriptor, args, commandOptions) {
  const optionsValue = commandOptions === undefined ? {} : commandOptions;
  return new Promise((resolvePromise) => {
    let child;
    try {
      child = spawnChild(descriptor, args, {
        env: optionsValue.env,
        cwd: optionsValue.cwd,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolvePromise({ code: -1, stdout: '', stderr: String(error), timedOut: false });
      return;
    }
    state.children.push(child);
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      state.children = state.children.filter((item) => item !== child);
      if (options.verbose === true || (value.code !== 0 && options.verbose)) {
        log('[smoke] command output (' + descriptor.label + '): ' + tail(value.stdout + value.stderr, 1000));
      }
      resolvePromise(value);
    };
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => finish({ code: -1, stdout, stderr: stderr + '\n' + String(error), timedOut: false }));
    child.on('close', (code) => finish({ code: code === null ? -1 : code, stdout, stderr, timedOut: false }));
    const timeoutMs = typeof optionsValue.timeoutMs === 'number' ? optionsValue.timeoutMs : COMMAND_TIMEOUT_MS;
    timer = setTimeout(() => {
      killProcessTree(child);
      finish({ code: -1, stdout, stderr, timedOut: true });
    }, timeoutMs);
    timer.unref();
  });
}

function killProcessTree(child) {
  if (child === null || child === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } catch {
      // Best effort.
    }
    return;
  }
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    try { child.kill('SIGTERM'); } catch { /* Best effort. */ }
  }
}

async function cleanup() {
  for (const child of [...state.children]) {
    if (child.exitCode === null) killProcessTree(child);
  }
  state.children = [];
  if (state.tempRoot !== '' && !options.keepTemp) {
    try {
      rmSync(state.tempRoot, { recursive: true, force: true });
      log('[smoke] 已清理临时目录：' + state.tempRoot);
    } catch (error) {
      log('[smoke] 警告：清理临时目录失败：' + String(error));
    }
  } else if (state.tempRoot !== '') {
    log('[smoke] --keep-temp 保留临时目录：' + state.tempRoot);
  }
}
