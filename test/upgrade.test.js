import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = mkdtempSync(path.join(os.tmpdir(), 'whale-upgrade-'));
process.env.DSH_HOME = home;
const dataDir = path.join(home, 'whale-weather');
mkdirSync(dataDir, { recursive: true });
const today = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();

// 预置 0.8 / 0.9 形态旧文件（含未知字段）
writeFileSync(path.join(dataDir, 'profile.json'), JSON.stringify({
  city: '合肥',
  nickname: '阿宁',
  coldSensitive: true,
  commute: 'walk',
  dailyCare: false,
  careTime: '07:30',
  updatedAt: 1700000000000,
  unknownProfileKey: { keep: true },
  __legacyFormat: '0.8.2',
}, null, 2));
writeFileSync(path.join(dataDir, 'reminders.json'), JSON.stringify({
  items: [
    {
      id: 'legacy-text', label: '吃降压药', time: '08:00', intent: 'text', days: null,
      date: null, yearly: null, target: null, enabled: true, lastFiredDate: null,
      createdAt: 1700000000000, updatedAt: 1700000000000, legacyExtra: 'keep-me',
    },
    {
      id: 'legacy-weather', label: '带伞', time: '07:00', intent: 'weather', days: null,
      date: null, yearly: null, target: null, enabled: true, lastFiredDate: null,
      weather: { type: 'rain', threshold: 40 }, createdAt: 1700000000000, updatedAt: 1700000000000,
    },
  ],
}, null, 2));
writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({
  provider: 'metno',
  fallback: ['openmeteo'],
  customModule: '',
  legacyUnknownConfigKey: 'keep-config',
  schemaVersion: '0.9.3',
}, null, 2));
writeFileSync(path.join(dataDir, 'alerts-fired.json'), JSON.stringify({
  'rain-今天-黄': today,
  'wind-昨天-橙': '2020-01-01',
}, null, 2));
writeFileSync(path.join(dataDir, 'mood.json'), JSON.stringify({
  entries: [
    { id: 'm-old', at: Date.now() - 3600000, date: today, score: 4, note: '旧版记录', legacyMoodExtra: 'x' },
  ],
}, null, 2));
// 旧版可能残留的别名文件：存在也不应影响运行
writeFileSync(path.join(dataDir, 'alerts-state.json'), JSON.stringify({ legacy: true }));
writeFileSync(path.join(dataDir, 'moods.json'), JSON.stringify({ entries: [] }));

const P = await import('../lib/profile.js');
const R = await import('../lib/reminders.js');
const A = await import('../lib/alerts.js');
const M = await import('../lib/mood.js');
const Prov = await import('../lib/providers.js');

test('跨版本旧状态文件在 1.0.0 下平滑读写且不丢数据', async () => {
  // profile：读取 + 未知字段保留 + 更新不丢已有偏好
  const profile = await P.loadProfile();
  assert.equal(profile.city, '合肥');
  assert.equal(profile.nickname, '阿宁');
  assert.equal(profile.coldSensitive, true);
  const effective = await P.effectiveProfile();
  assert.equal(effective.city, '合肥');
  assert.equal(effective.dailyCare, false);

  await P.saveProfile({ nickname: '新称呼' });
  const rawProfile = JSON.parse(readFileSync(path.join(dataDir, 'profile.json'), 'utf8'));
  assert.equal(rawProfile.city, '合肥', '更新后旧偏好不丢');
  assert.equal(rawProfile.nickname, '新称呼', '新值写入');
  assert.equal(rawProfile.careTime, '07:30', '旧时间字段保留');
  assert.deepEqual(rawProfile.unknownProfileKey, { keep: true }, 'profile 未知字段保留');
  assert.equal(rawProfile.__legacyFormat, '0.8.2', 'profile 旧版本标记保留');

  // reminders：旧条目原样可读，新增提醒不破坏旧条目与未知字段
  const remindersBefore = await R.loadReminders();
  assert.equal(remindersBefore.length, 2);
  assert.equal(remindersBefore[0].legacyExtra, 'keep-me');
  const added = await R.addReminder({ label: '新提醒', time: '9:05' });
  assert.equal(added.time, '09:05');
  const remindersAfter = await R.loadReminders();
  assert.equal(remindersAfter.length, 3);
  assert.equal(remindersAfter.find((x) => x.id === 'legacy-text').legacyExtra, 'keep-me', '旧提醒未知字段保留');
  const due = R.dueReminders(remindersAfter, new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate(), 9, 10));
  assert(due.some((x) => x.label === '新提醒'), '新增提醒可被 due 识别');

  // config：读取有效 + setProviderChain 保留未知键
  const cfg = await Prov.loadProviderConfig();
  assert.equal(cfg.provider, 'metno');
  assert.deepEqual(cfg.fallback, ['openmeteo']);
  await Prov.setProviderChain(['wttr', 'metno']);
  const rawCfg = JSON.parse(readFileSync(path.join(dataDir, 'config.json'), 'utf8'));
  assert.equal(rawCfg.provider, 'wttr', '切换主源生效');
  assert.deepEqual(rawCfg.fallback, ['metno'], '切换兜底链生效');
  assert.equal(rawCfg.legacyUnknownConfigKey, 'keep-config', 'config 未知字段保留');
  assert.equal(rawCfg.schemaVersion, '0.9.3', 'config 旧版本字段保留');

  // alerts-fired：旧状态可读，新预警可标记，当天已报保留（过期的按既有契约清理）
  const fired = await A.loadFiredAlerts();
  assert.equal(fired['rain-今天-黄'], today);
  const fresh = await A.markFiredAlerts([
    { id: 'rain-今天-黄' },
    { id: 'fog-现在-黄' },
  ]);
  assert.deepEqual(fresh.map((x) => x.id), ['fog-现在-黄'], '当天已报不重复，新预警正常标记');
  const firedAfter = await A.loadFiredAlerts();
  assert.equal(firedAfter['fog-现在-黄'], today);
  assert.equal(firedAfter['rain-今天-黄'], today);
  assert.equal(firedAfter['wind-昨天-橙'], undefined, '过期日期按既有契约清理');

  // mood：旧记录可读，新增记录不丢旧数据
  const moodsBefore = await M.loadMoods();
  assert.equal(moodsBefore.length, 1);
  assert.equal(moodsBefore[0].note, '旧版记录');
  await M.addMood({ score: 5, note: '新版记录' });
  const moodsAfter = await M.loadMoods();
  assert.equal(moodsAfter.length, 2, '旧情绪记录保留');
  assert(moodsAfter.some((x) => x.id === 'm-old' && x.score === 4), '旧记录内容完整');

  // profile 安全边界：原型敏感键不污染不写回；clear 单边坐标成对清理；clear 不删 updatedAt；返回值不含未知键
  writeFileSync(path.join(dataDir, 'profile.json'), '{"city":"合肥","lat":31.8,"lon":117.2,"safeExtra":1,"__proto__":{"polluted":true},"constructor":"bad","prototype":"bad"}\n');
  const savedClean = await P.saveProfile({ nickname: '测安全' }, { clear: ['lat', 'updatedAt'] });
  assert.equal(({}).polluted, undefined, '不会触发 Object.prototype 污染');
  assert.equal(savedClean.safeExtra, undefined, 'saveProfile 返回清洗后的已知字段');
  assert.equal(savedClean.lat, undefined, 'clear lat 生效');
  assert.equal(savedClean.lon, undefined, 'clear lat 时成对清理 lon，不留孤立半坐标');
  assert.equal(typeof savedClean.updatedAt, 'number', 'clear updatedAt 不会抹除时间戳');
  const rawAfterSec = JSON.parse(readFileSync(path.join(dataDir, 'profile.json'), 'utf8'));
  assert.equal(rawAfterSec.safeExtra, 1, '磁盘保留安全未知字段');
  assert.equal(Object.prototype.hasOwnProperty.call(rawAfterSec, '__proto__'), false, '磁盘不写回 __proto__');
  assert.equal(Object.prototype.hasOwnProperty.call(rawAfterSec, 'constructor'), false, '磁盘不写回 constructor');
  assert.equal(Object.prototype.hasOwnProperty.call(rawAfterSec, 'prototype'), false, '磁盘不写回 prototype');
  assert.equal(rawAfterSec.lon, undefined, '磁盘同样无孤立半坐标');

  rmSync(home, { recursive: true, force: true });
  delete process.env.DSH_HOME;
});
