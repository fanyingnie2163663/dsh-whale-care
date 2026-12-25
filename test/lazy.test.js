import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const repoRoot = process.cwd();

test('card 工具与 providers 按需懒加载（静态+运行时模块图）', () => {
  const cardSrc = readFileSync(path.join(repoRoot, 'lib/tools/card.js'), 'utf8');
  for (const name of ['card', 'card-week', 'weekly', 'usage', 'openmeteo', 'metno', 'mood', 'reminders', 'care']) {
    const staticRe = new RegExp("^import[^\\n]*from '\\.\\./" + name + "\\.js';", 'm');
    assert.equal(staticRe.test(cardSrc), false, 'card.js 不应静态导入 ../' + name + '.js');
  }
  assert(cardSrc.includes("import('../card.js')"), '单日卡动态加载 ../card.js');
  assert(cardSrc.includes("import('../care.js')"), '单日卡动态加载 ../care.js');
  assert(cardSrc.includes("import('../reminders.js')"), '动态加载 ../reminders.js');
  assert(cardSrc.includes("import('../card-week.js')"), '周卡动态加载 ../card-week.js');
  assert(cardSrc.includes("import('../weekly.js')"), '周卡动态加载 ../weekly.js');
  assert(cardSrc.includes("import('../usage.js')"), '周卡动态加载 ../usage.js');
  assert(cardSrc.includes("import('../mood.js')"), '周卡动态加载 ../mood.js');
  assert(cardSrc.includes("import('../openmeteo.js')"), '周卡兜底动态加载 ../openmeteo.js');
  assert(cardSrc.includes("import('../metno.js')"), '周卡兜底动态加载 ../metno.js');

  const provSrc = readFileSync(path.join(repoRoot, 'lib/providers.js'), 'utf8');
  for (const name of ['weather', 'openmeteo', 'metno']) {
    const staticRe = new RegExp("^import[^\\n]*from '\\./" + name + "\\.js';", 'm');
    assert.equal(staticRe.test(provSrc), false, 'providers.js 不应静态导入 ./' + name + '.js');
  }
  assert(provSrc.includes("import('./weather.js')"));
  assert(provSrc.includes("import('./metno.js')"));
  assert(provSrc.includes("import('./openmeteo.js')"));
});

test('插件启动模块图不包含重型懒加载模块', () => {
  const entry = pathToFileURL(path.join(repoRoot, 'lib/index.js')).href;
  const script = `
import { registerHooks } from 'node:module';
const loaded = [];
registerHooks({
  resolve(specifier, context, nextResolve) {
    const result = nextResolve(specifier, context);
    loaded.push(result.url);
    return result;
  },
});
await import(${JSON.stringify(entry)});
process.stdout.write(JSON.stringify({ loaded }));
`;
  // 不把 node --test 的子进程 IPC 环境变量传给孙进程，避免干扰 test runner 的 IPC 流
  const childEnv = { ...process.env };
  delete childEnv.NODE_TEST_CONTEXT;
  delete childEnv.NODE_CHANNEL_FD;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: repoRoot,
    env: childEnv,
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(child.status, 0, '子进程加载 lib/index.js 成功：' + (child.stderr || ''));
  const { loaded } = JSON.parse(child.stdout);
  const heavy = loaded.filter((url) => /\/lib\/(openmeteo|metno|card|card-week|weekly|usage)\.js$/.test(url));
  assert.deepEqual(heavy, [], '启动时不应加载 openmeteo/metno/card/card-week/weekly/usage：' + JSON.stringify(heavy));
  assert(loaded.some((url) => url.endsWith('/lib/tools/card.js')), 'card 工具模块本身仍正常注册加载');
});

test('profile 复用路径与工具行为不回退', async () => {
  const home = mkdtempSync(path.join(os.tmpdir(), 'whale-lazy-'));
  process.env.DSH_HOME = home;
  mkdirSync(path.join(home, 'whale-weather'), { recursive: true });
  const today = new Date();
  const travelUntil = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 2);
  const dateKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  writeFileSync(path.join(home, 'whale-weather', 'profile.json'), JSON.stringify({
    city: '合肥', nickname: '阿宁', coldSensitive: true, commute: 'walk',
    travelCity: '芜湖', travelUntil: dateKey(travelUntil),
  }));
  writeFileSync(path.join(home, 'whale-weather', 'config.json'), JSON.stringify({ provider: 'lazy-stub', fallback: [] }));

  const { registerProvider } = await import('../lib/providers.js');
  registerProvider('lazy-stub', async (city) => ({
    place: city,
    now: { temp: 21, feels: 20, desc: '多云', humidity: 60, wind: 8, visibility: 10, uv: 3 },
    air: { aqi: 45, pm25: 20 },
    days: [
      { label: '今天', date: '11-17', min: 12, max: 22, desc: '多云', rain: 10, wind: 8, precip: 0, hours: { h9: 17, h12: 21, h15: 22, h18: 19, h21: 16 } },
      { label: '明天', date: '11-18', min: 10, max: 19, desc: '晴', rain: 5, wind: 6, precip: 0, hours: { h9: 14, h12: 18, h15: 19, h18: 16, h21: 13 } },
    ],
    fetchedAt: Date.now(),
  }));

  const shared = await import('../lib/tools/shared.js');
  const withProfile = await shared.resolvePlaceWithProfile();
  assert.equal(withProfile.city, '芜湖', '出差期间 resolvePlaceWithProfile 用出差城市');
  assert.equal(withProfile.lat, null, '出差城市不沿用家里坐标');
  assert.equal(withProfile.profile.nickname, '阿宁', '透传已加载 profile');
  const explicitNoProfile = await shared.resolvePlaceWithProfile('上海', { withProfile: false });
  assert.equal(explicitNoProfile.city, '上海');
  assert.equal(explicitNoProfile.profile, null, '显式城市 withProfile=false 不读 profile');
  assert.equal(await shared.resolveCity(''), '芜湖', 'resolveCity 向后兼容');
  const noCityHome = mkdtempSync(path.join(os.tmpdir(), 'whale-lazy-empty-'));
  process.env.DSH_HOME = noCityHome;
  await assert.rejects(shared.resolvePlaceWithProfile(), (err) => err.code === 'NO_CITY');

  // 源码级约束：四个工具都走 resolvePlaceWithProfile，不再重复导入 effectiveProfile
  for (const file of ['care.js', 'care-brief.js', 'card.js', 'reminder.js']) {
    const src = readFileSync(path.join(repoRoot, 'lib/tools', file), 'utf8');
    assert.equal(src.includes('effectiveProfile'), false, file + ' 不应直接调用 effectiveProfile');
    assert(src.includes('resolvePlaceWithProfile'), file + ' 应使用 resolvePlaceWithProfile');
  }

  // 工具实际执行：用含 profile 的 DSH_HOME 验证 9 工具接线与离线调用
  process.env.DSH_HOME = home;
  const { apply } = await import('../lib/index.js');
  const tools = new Map();
  apply({ tools: { register: (tool) => tools.set(tool.name, tool) } });
  assert.equal(tools.size, 9);
  const careOut = await tools.get('weather_care').execute({});
  assert(typeof careOut.text === 'string' && careOut.text.length > 10, 'weather_care 无 city 参数可执行');
  assert(careOut.text.includes('阿宁'), 'weather_care 复用 profile 称呼');
  const briefOut = await tools.get('care_brief').execute({});
  assert(typeof briefOut.text === 'string' && briefOut.text.length > 0, 'care_brief 可执行');
  const profileOut = await tools.get('weather_profile').execute({ action: 'get' });
  assert(profileOut.text.includes('合肥') && profileOut.text.includes('阿宁'), 'weather_profile 正常返回');
  const sourceOut = await tools.get('weather_source').execute({ action: 'status' });
  assert(sourceOut.text.includes('天气源状态') && sourceOut.text.includes('lazy-stub'), 'weather_source 正常返回');
  const listOut = await tools.get('weather_reminder').execute({ action: 'list' });
  assert(listOut.text.includes('还没有设置提醒'), 'weather_reminder list 正常返回');

  rmSync(home, { recursive: true, force: true });
  rmSync(noCityHome, { recursive: true, force: true });
  delete process.env.DSH_HOME;
});
