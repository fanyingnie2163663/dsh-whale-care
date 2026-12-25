import test from 'node:test'
import nodeAssert from 'node:assert/strict'
import { makeChecker } from './harness.js'

// 离线单测：不联网，只验证提醒的时间/去重/天气条件判断。
import path from 'node:path';
import os from 'node:os';
import process from 'node:process';

// 用系统临时目录，别在仓库里留 tmp-dsh-test/（以前会）
process.env.DSH_HOME = path.join(os.tmpdir(), `dsh-whale-care-test-${process.pid}`);
const R = await import('../lib/reminders.js');
const { addReminder, loadReminders, saveReminders, dueReminders, evaluateWeatherReminder, describeReminder, planDueReminders } = R;

const at = (h, m, day = 30) => new Date(2026, 9, day, h, m);

const { ok: assert, total } = makeChecker()

test('reminders', async () => {
await R.saveReminders([]);
const med = await addReminder({ label: '吃降压药', time: '08:00', intent: 'text' });
assert(!!med.id, '新增文本提醒');
let items = await loadReminders();
assert(dueReminders(items, at(8, 5)).length === 1, '08:05 在 2 小时补发窗口内 → 应触发');
assert(dueReminders(items, at(7, 30)).length === 0, '07:30 未到点 → 不触发');
assert(dueReminders(items, at(10, 30)).length === 0, '10:30 超出 2 小时窗口 → 不触发');
items[0].lastFiredDate = R.todayKey(at(8, 5));
await saveReminders(items);
assert(dueReminders(await loadReminders(), at(8, 6)).length === 0, '今天已发过 → 不重复触发');

const rain = await addReminder({ label: '记得带伞', time: '07:00', intent: 'weather', weather: { type: 'rain', threshold: 40 } });
const data = {
  days: [
    { rain: 78, wind: 12, max: 20, min: 10, hours: { h9: 12, h15: 20, h21: 11 } },
    { rain: 10, wind: 8, max: 13, min: 6, hours: {} },
  ],
  air: { aqi: 72 },
};
const rainEval = evaluateWeatherReminder(rain, data);
assert(rainEval.matched && rainEval.line.includes('78%'), `降雨条件命中：${rainEval.line}`);

const drop = await addReminder({ label: '加衣服', time: '21:00', intent: 'weather', weather: { type: 'tempDrop', threshold: 5 } });
const dropEval = evaluateWeatherReminder(drop, data);
assert(dropEval.matched && dropEval.line.includes('低 7°C'), `降温条件命中：${dropEval.line}`);

const swing = await addReminder({ label: '带外套', time: '07:00', intent: 'weather', weather: { type: 'swing', threshold: 10 } });
const swingEval = evaluateWeatherReminder(swing, data);
assert(swingEval.matched && swingEval.line.includes('温差 10°C'), `温差条件命中：${swingEval.line}`);

const aqi = await addReminder({ label: '戴口罩', time: '07:00', intent: 'weather', weather: { type: 'aqi', threshold: 60 } });
const aqiEval = evaluateWeatherReminder(aqi, data);
assert(aqiEval.matched && aqiEval.line.includes('72'), `空气质量命中：${aqiEval.line}`);

const notMatch = evaluateWeatherReminder({ ...rain, weather: { type: 'rain', threshold: 90 } }, data);
assert(!notMatch.matched, '阈值 90% 时不应命中');

// 今明两日都超阈值时优先提示「今天」，只有明天超阈值才提示「明天」
const bothRain = evaluateWeatherReminder(rain, { days: [{ rain: 96 }, { rain: 100 }] });
assert(bothRain.matched && bothRain.line.startsWith('今天降雨概率 96%'), '今明都超阈值时优先报今天：' + bothRain.line);
const tomorrowOnlyRain = evaluateWeatherReminder(rain, { days: [{ rain: 20 }, { rain: 80 }] });
assert(tomorrowOnlyRain.matched && tomorrowOnlyRain.line.startsWith('明天降雨概率 80%'), '只有明天超阈值时才报明天：' + tomorrowOnlyRain.line);

// 周几：非法值必须报错，不能静默存成「永不触发」
let badDays = '';
try { await addReminder({ label: 'x', time: '08:00', days: [0] }); } catch (e) { badDays = e.message; }
assert(/1~7/.test(badDays), 'days=[0] 抛错（1=周一 … 7=周日）');
let emptyDays = '';
try { await addReminder({ label: 'x', time: '08:00', days: [] }); } catch (e) { emptyDays = e.message; }
assert(/空数组/.test(emptyDays), 'days=[] 抛错（不会被静默当成每天）');
const sunday = await addReminder({ label: '周日提醒', time: '09:00', days: [7] });
assert(Array.isArray(sunday.days) && sunday.days.length === 1 && sunday.days[0] === 7, 'days=[7] 存成周日');

// 时间格式归一化
const early = await addReminder({ label: '早起', time: '7:05' });
assert(early.time === '07:05', '时间 7:05 归一化成 07:05');

// 读侧兜底：手改出来的 days=[] 不应命中（防"设了但永不响"）
assert(dueReminders([{ id: 'z', time: '09:00', enabled: true, days: [] }], at(9, 0)).length === 0, 'days=[] 不会被当成每天');

// ── 0.6.0：一次性 / 每年 ─────────────────────────────────────────────
const on = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi);
// 一次性提醒的日期必须相对「今天」动态生成，不能写死某天（跨过 2026-12-25 就会过期失败）
const futureKey = (offsetDays) => {
  const dt = new Date();
  dt.setDate(dt.getDate() + offsetDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
};
const onceDate = futureKey(30);
const [onceY, onceM, onceD] = onceDate.split('-').map(Number);
const nextDay = new Date(onceY, onceM - 1, onceD + 1);
const once = await addReminder({ label: '三十天后九点开会', time: '09:00', date: onceDate });
assert(once.date === onceDate && once.days === null, '一次性提醒存 date，不落 days');
assert(dueReminders([once], on(onceY, onceM, onceD, 9, 5)).length === 1, `${onceDate} 09:05 一次性提醒应触发`);
assert(dueReminders([once], on(nextDay.getFullYear(), nextDay.getMonth() + 1, nextDay.getDate(), 9, 5)).length === 0, '次日不再触发一次性提醒');
assert(dueReminders([once], on(onceY, onceM, onceD, 8, 0)).length === 0, `${onceDate} 08:00 未到点不触发`);
assert(describeReminder(once).includes(`${onceDate} 一次`), '一次性提醒的列表文案带日期');

const leapYearly = await addReminder({ label: '闰日纪念', time: '08:00', yearly: '02-29' });
assert(dueReminders([leapYearly], on(2028, 2, 29, 8, 1)).length === 1, '闰年 02-29 当天触发');
assert(dueReminders([leapYearly], on(2027, 2, 28, 8, 1)).length === 1, '平年按 02-28 触发');
assert(dueReminders([leapYearly], on(2027, 3, 1, 8, 1)).length === 0, '平年 03-01 不再补触发');
assert(R.remindersForDay([leapYearly], on(2027, 2, 28, 7, 0)).length === 1, '平年 02-28 进「今日预告」');

const yearly = await addReminder({ label: '妈妈生日', time: '08:00', yearly: '11-20' });
assert(dueReminders([yearly], on(2026, 11, 20, 8, 1)).length === 1, '每年 11-20 应触发');
assert(dueReminders([yearly], on(2027, 11, 20, 8, 1)).length === 1, '第二年的 11-20 也应触发');
assert(dueReminders([yearly], on(2026, 11, 21, 8, 1)).length === 0, '11-21 不触发');
assert(describeReminder(yearly).includes('每年 11-20'), '每年提醒的列表文案带 MM-DD');

// 互斥 / 非法值必须报错，不能静默降级成"每天"
let conflict = '';
try { await addReminder({ label: 'x', time: '08:00', date: onceDate, days: [1] }); } catch (e) { conflict = e.message; }
assert(/不能同时/.test(conflict), 'date + days 同时传 → 报错');
let badDate = '';
try { await addReminder({ label: 'x', time: '08:00', date: '2026-02-30' }); } catch (e) { badDate = e.message; }
assert(/真实日期/.test(badDate), '2026-02-30 不是真实日期 → 报错');
let past = '';
try { await addReminder({ label: 'x', time: '08:00', date: '2020-01-01' }); } catch (e) { past = e.message; }
assert(/已经过去/.test(past), '过去的日期 → 报错');

// 今日预告：每天 / 周几 / 一次性 / 每年都要能筛对
const dayList = [
  { id: 'd', time: '08:00', enabled: true, label: '每天' },
  { id: 'w', time: '09:00', enabled: true, days: [5], label: '周五' },
  { id: 'o', time: '10:00', enabled: true, date: '2026-12-25', label: '一次性' },
  { id: 'y', time: '11:00', enabled: true, yearly: '12-25', label: '每年' },
];
const xmas = R.remindersForDay(dayList, on(2026, 12, 25, 7, 0));
assert(xmas.length === 4, `12-25 当天 4 条提醒都应进预告（实际 ${xmas.length}）`);
const ordinary = R.remindersForDay(dayList, on(2026, 12, 24, 7, 0));
assert(ordinary.length === 1 && ordinary[0].id === 'd', '12-24 只预告每天那条');

// ── P1（2026-11-28 审查）：天气取不到时不能把提醒标记成「今天已发」──────────
// 回归：fetch 抛错 / 没设城市 → 天气提醒保持未消费，下一次 due（补发窗口内）还会返回。
await R.saveReminders([]);
const umbrella = await addReminder({ label: '带伞', time: '08:00', intent: 'weather', weather: { type: 'rain', threshold: 40 } });
const pills = await addReminder({ label: '吃药', time: '08:00', intent: 'text' });
const dueNow = dueReminders(await loadReminders(), at(8, 5));
const planNoData = planDueReminders(dueNow, { data: null });
assert(planNoData.pendingIds.includes(umbrella.id), '取不到天气：天气提醒进 pending');
assert(!planNoData.consumedIds.includes(umbrella.id), '取不到天气：天气提醒不被消费');
assert(planNoData.consumedIds.includes(pills.id), '文本提醒不受影响，照常消费');
assert(planNoData.lines.length === 1 && planNoData.lines[0].includes('吃药'), '只有文本提醒进了输出');

// 模拟工具层：只把 consumedIds 写回 lastFiredDate，再确认下一次 due 还能拿到天气提醒
const stored = await loadReminders();
const consumed = new Set(planNoData.consumedIds);
for (const it of stored) if (consumed.has(it.id)) it.lastFiredDate = R.todayKey(at(8, 5));
await saveReminders(stored);
assert(dueReminders(await loadReminders(), at(8, 6)).some((it) => it.id === umbrella.id), '未消费的天气提醒下一次 due 仍会返回');

// 取到数据后：正常命中并消费
const planHit = planDueReminders(dueNow, { data: { days: [{ rain: 78, wind: 12, max: 20, min: 10 }, { rain: 10, wind: 8, max: 13, min: 6 }], air: { aqi: 72 } } });
assert(planHit.lines.some((line) => line.includes('78%')), '取到数据后天气提醒正常命中');
assert(planHit.consumedIds.includes(umbrella.id), '成功评估后天气提醒被消费');

// ── P2（2026-11-28 审查）：并发 add 不丢更新 ─────────────────────────
await R.saveReminders([]);
const [c1, c2] = await Promise.all([
  addReminder({ label: '并发 A', time: '09:00' }),
  addReminder({ label: '并发 B', time: '09:30' }),
]);
const both = await loadReminders();
assert(both.length === 2 && both.some((it) => it.id === c1.id) && both.some((it) => it.id === c2.id), '并发两条 add 都保留');

console.log('\n提醒列表：');
for (const it of await loadReminders()) console.log(' -', describeReminder(it));

  nodeAssert.equal(total(), 43, '断言总数 43')
})
