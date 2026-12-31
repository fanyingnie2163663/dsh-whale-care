// DSH 0.4 适配回归：工具 host 声明、包清单/locale 元数据、semver 覆盖矩阵、取消信号透传。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

const home = mkdtempSync(path.join(os.tmpdir(), 'whale-compat-'));
process.env.DSH_HOME = home;
mkdirSync(path.join(home, 'whale-weather'), { recursive: true });
delete process.env.DSH_WEATHER_PROVIDER;
delete process.env.DSH_WEATHER_FALLBACK;
delete process.env.DSH_WEATHER_PROVIDER_MODULE;
const cfgPath = path.join(home, 'whale-weather', 'config.json');
const writeCfg = (value) => writeFileSync(cfgPath, JSON.stringify(value), { mode: 0o600 });

after(() => {
  try { rmSync(home, { recursive: true, force: true }); } catch {}
  delete process.env.DSH_HOME;
});

const { apply } = await import('../lib/index.js');

function registerTools() {
  const registered = [];
  apply({ tools: { register: (tool) => registered.push(tool) } });
  return new Map(registered.map((tool) => [tool.name, tool]));
}

// 最小 semver 比较/区间判定（覆盖本包使用的 >= / < 区间与预发布标识，避免引入新依赖）。
function parseVersion(value) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(value).trim());
  if (!match) throw new Error('无效版本号：' + value);
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}
function compareVersion(a, b) {
  const va = typeof a === 'string' ? parseVersion(a) : a;
  const vb = typeof b === 'string' ? parseVersion(b) : b;
  for (const key of ['major', 'minor', 'patch']) {
    if (va[key] !== vb[key]) return va[key] < vb[key] ? -1 : 1;
  }
  const pa = va.prerelease;
  const pb = vb.prerelease;
  if (!pa.length && !pb.length) return 0;
  if (!pa.length) return 1;
  if (!pb.length) return -1;
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i];
    const y = pb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) {
      const dx = Number(x);
      const dy = Number(y);
      if (dx !== dy) return dx < dy ? -1 : 1;
    } else if (nx !== ny) {
      return nx ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}
function satisfies(version, range) {
  return String(range).split('||').some((clause) => {
    const parts = clause.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return false;
    return parts.every((part) => {
      const match = /^(>=|<=|>|<|=)?(.+)$/.exec(part);
      const op = match[1] || '=';
      const cmp = compareVersion(version, match[2]);
      if (op === '>=') return cmp >= 0;
      if (op === '<=') return cmp <= 0;
      if (op === '>') return cmp > 0;
      if (op === '<') return cmp < 0;
      return cmp === 0;
    });
  });
}

test('9 个注册工具全部声明 host: independent', () => {
  const tools = registerTools();
  assert.equal(tools.size, 9);
  for (const [name, tool] of tools) {
    assert.equal(tool.host, 'independent', name + ' 必须声明 host: independent');
  }
});

test('package.json 清单、locale 元数据与发布白名单完整', () => {
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(pkg.dependencies, undefined);
  assert.deepEqual(pkg.devDependencies, {
    '@types/node': '^24.0.0',
    oxlint: '^1.93.0',
    typescript: '^5.9.3',
  });
  assert.equal(pkg.icon, './assets/icon.svg');
  assert.ok(existsSync(path.join(repoRoot, pkg.icon)), 'icon 文件必须存在');
  assert.equal(pkg.exports['./icon'], './assets/icon.svg');
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json');
  assert.ok(pkg.files.includes('locale/*.json'));
  assert.ok(pkg.files.includes('assets/icon.svg'));
  assert.ok(pkg.files.includes('README.md') && pkg.files.includes('README.en.md'));
  assert.equal(pkg.files.some((file) => /screenshot/i.test(file)), false, '不得打包 README 截图');
  assert.equal(pkg.dsh.kind, 'plugin');
  assert.deepEqual(pkg.dsh.capabilities, ['fs:read', 'fs:write', 'network:egress']);
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh.manifestVersion, 1);

  const expected = [
    ['en', 'README.en.md'],
    ['zh', 'README.md'],
  ];
  for (const [lang, detail] of expected) {
    const file = path.join(repoRoot, 'locale', lang + '.json');
    assert.ok(existsSync(file), '缺少 locale/' + lang + '.json');
    const dict = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(typeof dict.meta?.title, 'string');
    assert.ok(dict.meta.title.trim().length > 0, lang + ' meta.title 非空');
    assert.equal(typeof dict.meta?.description, 'string');
    assert.ok(dict.meta.description.trim().length > 0, lang + ' meta.description 非空');
    assert.equal(dict.meta.detail, detail);
    assert.ok(existsSync(path.join(repoRoot, detail)), lang + ' meta.detail 目标存在');
    assert.ok(pkg.files.includes(detail), lang + ' meta.detail 目标在发布白名单内');
  }
});

test('engines.dsh 与 peerDependencies 版本覆盖矩阵', () => {
  const ranges = [pkg.engines.dsh, pkg.peerDependencies['@deepseek-ai/dsh-tools']];
  assert.equal(ranges[0], ranges[1], 'engines.dsh 与 peer 区间保持一致');
  for (const range of ranges) {
    for (const version of ['0.1.2-rc.1', '0.3.0-rc.5', '0.3.0', '0.4.0-alpha.1', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.0', '0.4.1-alpha.1']) {
      assert.equal(satisfies(version, range), true, version + ' 应兼容');
    }
    for (const version of ['0.5.0-alpha.1', '0.5.0-rc.1', '0.5.0']) {
      assert.equal(satisfies(version, range), false, version + ' 应被拒绝');
    }
  }
});

test('probeProviders 收到已取消信号不再调用上游 provider', async () => {
  let spyCalls = 0;
  let fetchCalls = 0;
  const { registerProvider, probeProviders } = await import('../lib/providers.js');
  registerProvider('compat-spy', async (city) => {
    spyCalls += 1;
    return { place: city, now: { temp: 20, desc: '晴' }, days: [] };
  });
  writeCfg({ provider: 'compat-spy', fallback: [] });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => { fetchCalls += 1; throw new Error('不应发起网络请求'); };
  try {
    const controller = new AbortController();
    controller.abort(new Error('用户取消'));
    await assert.rejects(() => probeProviders('合肥', { signal: controller.signal }), /用户取消|取消/);
    assert.equal(spyCalls, 0, '已取消时不应调用注册的 provider');
    assert.equal(fetchCalls, 0, '已取消时不应发起网络请求');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('probeProviders 运行中取消会及时拒绝', async () => {
  const { probeProviders } = await import('../lib/providers.js');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (_url, init = {}) => new Promise((_, reject) => {
    const signal = init.signal;
    if (signal?.aborted) { reject(signal.reason ?? new Error('aborted')); return; }
    signal?.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')), { once: true });
  });
  try {
    const controller = new AbortController();
    const pending = probeProviders('运行取消城', { signal: controller.signal, timeoutMs: 5000 });
    setTimeout(() => controller.abort(new Error('运行中取消')), 20);
    const started = Date.now();
    await assert.rejects(() => pending, /运行中取消|取消/);
    assert.ok(Date.now() - started < 1500, 'probe 取消后应及时拒绝');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('weather 工具透传已取消与运行中取消的 exec.signal', async () => {
  const tools = registerTools();
  const weather = tools.get('weather');
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = () => { fetchCalls += 1; throw new Error('不应发起网络请求'); };
  try {
    // 1) 传入时已取消：立即拒绝，不触发外网请求
    const aborted = new AbortController();
    aborted.abort(new Error('用户取消'));
    await assert.rejects(() => weather.execute({ city: '合肥', days: 3 }, { signal: aborted.signal }), /用户取消|取消/);
    assert.equal(fetchCalls, 0);

    // 2) 运行中取消：挂起的上游请求不阻塞调用方，及时拒绝
    const { registerProvider } = await import('../lib/providers.js');
    registerProvider('compat-hang', () => new Promise(() => {}));
    writeCfg({ provider: 'compat-hang', fallback: [] });
    const controller = new AbortController();
    const started = Date.now();
    const pending = weather.execute({ city: '挂起城市', days: 3 }, { signal: controller.signal });
    setTimeout(() => controller.abort(new Error('运行中取消')), 20);
    await assert.rejects(() => pending, /运行中取消|取消/);
    assert.ok(Date.now() - started < 1500, 'weather 取消后应及时拒绝');
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('联网工具收到已取消 exec.signal 都及时拒绝且不发起外网请求', async () => {
  const tools = registerTools();
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = () => { fetchCalls += 1; throw new Error('不应发起网络请求'); };
  try {
    const cases = [
      ['weather_care', { city: '合肥' }],
      ['care_brief', { city: '合肥' }],
      ['weather_alert', { city: '合肥' }],
      ['weather_card', { city: '合肥', period: 'day' }],
      ['weather_source', { action: 'probe', city: '合肥' }],
    ];
    for (const [name, args] of cases) {
      const controller = new AbortController();
      controller.abort(new Error('用户取消'));
      const started = Date.now();
      await assert.rejects(() => tools.get(name).execute(args, { signal: controller.signal }), /用户取消|取消/, name + ' 应因取消拒绝');
      assert.ok(Date.now() - started < 1500, name + ' 取消后应及时拒绝');
    }
    assert.equal(fetchCalls, 0, '取消路径不应发起任何外网请求');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('weather_reminder(action=due) 收到已取消 exec.signal 时直接拒绝且不误标已发', async () => {
  const tools = registerTools();
  const { addReminder, loadReminders } = await import('../lib/reminders.js');
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const weatherItem = await addReminder({ label: '下雨带伞', time: `${hh}:${mm}`, intent: 'weather', weather: { type: 'rain', threshold: 40 } });
  const textItem = await addReminder({ label: '喝水', time: `${hh}:${mm}`, intent: 'text' });

  const controller = new AbortController();
  controller.abort(new Error('用户取消'));
  await assert.rejects(
    () => tools.get('weather_reminder').execute({ action: 'due', city: '合肥' }, { signal: controller.signal }),
    /用户取消|取消/,
  );
  const itemsAfter = await loadReminders();
  assert.equal(itemsAfter.find((x) => x.id === weatherItem.id)?.lastFiredDate, null, '取消后天气提醒不得被标为已发');
  assert.equal(itemsAfter.find((x) => x.id === textItem.id)?.lastFiredDate, null, '取消后同批次文本提醒也不得被误标已发');
});
