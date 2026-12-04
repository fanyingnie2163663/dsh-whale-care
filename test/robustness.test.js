import test from 'node:test'
import nodeAssert from 'node:assert/strict'
import { makeChecker } from './harness.js'

// 离线单测：残缺/异常天气数据下，各层不能抛错、不能把 undefined 拼进给用户的话。
// 下半段是 lib/weekly.js（周卡数据层）的边界断言：缺数据给 null、少于 7 天、城市超长、
// 用量来源缺失/坏 JSON/快照过期——同一类「别抛错」的问题，就放一个文件了（原因见下方注释）。
//
// 起因：拿 {} 调 buildCareBrief 和 formatDetailed 会直接抛 TypeError；
// 只缺一两个字段时会把 "undefined°C"、"undefined现在" 发出去。天气接口偶尔就是会残缺，
// 尤其是桥接直发路径，抛错会让当天那条关心直接消失。
import { buildCareBrief } from '../lib/care.js';
import { formatDetailed, numOrNull, windLevel } from '../lib/weather.js';
import { formatAlert } from '../lib/alerts.js';
import { describeReminder, evaluateWeatherReminder } from '../lib/reminders.js';
import * as W from '../lib/weekly.js';
import * as US from '../lib/usage.js';
import { clampDays, dailyAqiFromHourly } from '../lib/openmeteo.js';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const { ok: assert, total } = makeChecker()

test('robustness', async () => {
const clean = (text) => !/undefined|NaN|\[object Object\]/.test(String(text));

const full = {
  place: '合肥',
  now: { temp: 16, feels: 14, desc: '霾', humidity: 56, wind: 12, visibility: 8, uv: 2 },
  air: { aqi: 77, pm25: 82 },
  days: [
    { label: '今天', date: '10-31', min: 14, max: 24, desc: '多云', rain: 18, wind: 22 },
    { label: '明天', date: '11-01', min: 12, max: 20, desc: '小雨', rain: 81, wind: 26 },
  ],
};

// ── 空对象 / 残缺结构不抛错 ──────────────────────────────────────
let empty = '';
try { empty = buildCareBrief({}, {}); } catch (e) { assert(false, `buildCareBrief({}) 抛错：${e.message}`); }
assert(empty === '' || clean(empty), 'buildCareBrief({}) 不产生 undefined/NaN');

let noNow = '';
try {
  noNow = buildCareBrief({ days: [{ min: 14, max: 24, desc: '多云', rain: 10, wind: 8 }] }, { nickname: '老爹' });
} catch (e) { assert(false, `缺 now 抛错：${e.message}`); }
assert(clean(noNow) && noNow.includes('14~24°C'), '缺实时天气时退化成只报区间');

let noPlace = '';
try { noPlace = buildCareBrief({ now: { temp: 20, desc: '晴' }, days: [{ min: 10, max: 20 }] }, {}); }
catch (e) { assert(false, `缺 place 抛错：${e.message}`); }
assert(clean(noPlace), '缺 place 时用「你那边」兜底，不出现 undefined');

let junk = '';
try { junk = buildCareBrief({ place: 'x', now: { temp: 'abc', desc: null }, days: [{}] }, {}); }
catch (e) { assert(false, `脏数据抛错：${e.message}`); }
assert(clean(junk), '温度是字符串/描述为 null 时不产生 undefined');

// ── formatDetailed ────────────────────────────────────────────
let threw = false;
try { formatDetailed({}); } catch (e) { threw = /数据不完整/.test(e.message); }
assert(threw, 'formatDetailed({}) 抛出「数据不完整」而不是 TypeError');

const forecastOnly = formatDetailed({ place: '合肥', days: full.days });
assert(clean(forecastOnly) && forecastOnly.includes('今天'), '只有预报、没有实时数据也能播报');

const detailed = formatDetailed(full);
assert(clean(detailed) && detailed.includes('合肥 现在 16°C'), '完整数据正常播报');
assert(detailed.includes('空气质量 较差') || detailed.includes('AQI 77'), '空气质量段正常');

const partialNow = formatDetailed({ place: '合肥', now: { temp: 20 }, days: [] });
assert(clean(partialNow), '只有温度、缺体感/湿度/风也能播报');

const decimalDetailed = formatDetailed({
  place: '合肥',
  now: { temp: 16.2 },
  days: [
    { label: '今天', date: '11-03', min: 13.2, max: 23.4, desc: '多云', rain: null, wind: null },
    { label: '明天', date: '11-04', min: 9.1, max: 17.6, desc: '阴', rain: null, wind: null },
  ],
});
assert(!/\d+\.\d{4,}/.test(decimalDetailed) && decimalDetailed.includes('温差 10°C') && decimalDetailed.includes('低 6°C'), '小数温差与降温取整，不出现浮点长尾');
assert(!decimalDetailed.includes('降雨概率 ?%') && !decimalDetailed.includes('风 ?km/h'), '缺失降雨概率/风力时省略对应字段，不吐 ?');

// ── 其它格式化函数 ────────────────────────────────────────────
assert(clean(formatAlert({})), 'formatAlert({}) 不出现 undefined');
assert(clean(describeReminder({})), 'describeReminder({}) 不出现 undefined');

const badAlert = formatAlert({ level: '红', title: '大风红色预警' });
assert(badAlert.startsWith('🔴') && clean(badAlert), 'formatAlert 缺 detail/advice 时仍可读');

assert(
  windLevel(null) === null && windLevel(0)?.label === '无风' && windLevel(18)?.label === '3 级'
    && windLevel(82)?.label === '9 级' && windLevel(130)?.label === '12 级以上',
  'windLevel 蒲福风级映射边界正确',
);

const roundedWindDetailed = formatDetailed({
  place: '合肥',
  now: { temp: 20, desc: '晴', wind: 38.6 },
  days: [{ label: '今天', min: 15, max: 25, desc: '晴', wind: 49.6 }],
});
assert(
  roundedWindDetailed.includes('39km/h（6 级）') && roundedWindDetailed.includes('50km/h（7 级）'),
  'formatDetailed 风速先取整再映射蒲福风级',
);

  nodeAssert.equal(total(), 16, '断言总数 16（另有 4 条在 catch 分支里，只在失败时执行）')
})

// ── 周卡数据层（lib/weekly.js）────────────────────────────────────────
// 为什么这份断言塞在 robustness 文件里：本机 16 核 → node --test 默认并发 15；一旦测试
// 文件到第 16 个，Node 24 的 test runner 会稳定报「Unable to deserialize cloned data」
// 并把某个文件（实测 reminders / travel）判成失败——和被测代码无关，串行跑就正常。
// 想正经修的话：package.json 的 test 脚本加 --test-concurrency=12（或用新版 node）。
const week = makeChecker()

test('weekly', async () => {
const at = (y, mo, d, h = 9) => new Date(y, mo - 1, d, h, 0)
// provider 契约里的日槽：date 是 'MM-DD'，min/max/rain 都是数字
const day = (md, max, min, extra = {}) => ({ label: md, date: md, min, max, desc: '晴', rain: 10, wind: 12, precip: 0, hours: {}, ...extra })
  // ── 正常一周：7 天全在周内（周一生成时就是这个形状）──────────────────────
  const now = at(2026, 11, 18) // 周三
  const data = {
    place: '合肥（中国）',
    air: { aqi: 53, pm25: 37.4, dailyAqi: { '2026-11-19': 40, '2026-11-20': 95 } },
    days: [
      day('11-16', 16, 5),
      day('11-17', 18, 6, { aqi: 72 }), // provider 自带 aqi 时优先用自己的
      day('11-18', 21, 9),
      day('11-19', 14, 4),
      day('11-20', 12, 3),
      day('11-21', 15, 2),
      day('11-22', 19, 8),
    ],
  }
  const r = W.buildWeeklyReview({ data, now })
  week.ok(r.week.start === '2026-11-16' && r.week.end === '2026-11-22', `周区间 周一~周日：${r.week.start} ~ ${r.week.end}`)
  week.ok(r.week.number === 47 && r.week.year === 2026, `ISO 第 47 周（实际 ${r.week.number}）`)
  week.ok(r.week.label === '11-16 ~ 11-22' && r.week.dates.length === 7, '周标签 + 7 个日期键')
  week.ok(r.weather.count === 7 && r.weather.days.length === 7, '7 天全给 7 个槽')
  week.ok(r.weather.missingDates.length === 0 && r.weather.weekDays === 7, '周内没有缺口')
  week.ok(r.weather.days[0].date === '2026-11-16' && r.weather.days[0].weekday === '周一', '首槽是周一')
  week.ok(r.weather.days[2].max === 21 && r.weather.days[2].min === 9 && r.weather.days[2].swing === 12, '周三 9~21，温差 12')
  week.ok(r.weather.days[2].desc === '晴' && r.weather.days[2].rain === 10, 'desc / rain 透传')
  week.ok(r.weather.days[1].aqi === 72, 'provider 自带 aqi 优先')
  week.ok(r.weather.days[4].aqi === 95, '没有自带 aqi 时用 air.dailyAqi 的当天最大值')
  week.ok(r.weather.extremes.hottest.value === 21 && r.weather.extremes.hottest.weekday === '周三', '最高温 21 在周三')
  week.ok(r.weather.extremes.coldest.value === 2 && r.weather.extremes.coldest.date === '2026-11-21', '最低温 2 在周六')
  week.ok(r.weather.extremes.biggestSwing.value === 13 && r.weather.extremes.biggestSwing.date === '2026-11-21', '温差最大 13 在周六')
  week.ok(r.weather.extremes.worstAir.value === 95 && r.weather.extremes.worstAir.date === '2026-11-20', '空气最差 95 在周五')
  week.ok(r.air.aqi === 53 && r.air.level === '中等' && r.air.pm25 === 37.4, '当前空气块带等级')
  week.ok(r.city === '合肥（中国）' && r.cityShort === '合肥（中国）', '短城市名不截断')

  // ── 只有 3 天预报：给 3 个槽，缺口照样算出来 ─────────────────────────────
  const short = W.buildWeeklyReview({
    data: { place: '合肥', days: [day('11-18', 21, 9), day('11-19', 14, 4), day('11-20', 12, 3)] },
    now,
  })
  week.ok(short.weather.count === 3 && short.weather.days.length === 3, '只有 3 天就只给 3 个槽')
  week.ok(short.weather.missingDates.length === 4 && short.weather.missingDates.includes('2026-11-16'), '缺的 4 天列进 missingDates')
  week.ok(short.weather.extremes.hottest.value === 21 && short.weather.extremes.coldest.value === 3, '极值只在这 3 天里算')
  week.ok(short.weather.extremes.worstAir === null, '没有 AQI 数据时最差那天是 null')
  week.ok(short.mood.slots.length === 7, '天气只有 3 天，情绪仍是 7 个日槽')

  // ── 无情绪记录 ─────────────────────────────────────────────────────────
  const empty = W.buildWeeklyReview({ data, moods: [], now })
  week.ok(empty.mood.recordedDays === 0 && empty.mood.totalEntries === 0, '没记录：记录天数/条数是 0')
  week.ok(empty.mood.average === null && empty.mood.lowest === null, '没记录：均分和最低那天给 null')
  week.ok(empty.mood.slots.length === 7 && empty.mood.slots.every((s) => s.score === null), '7 个空槽')

  // ── 一天多条：取均值（和 mood.js 的 moodTrend 同口径）────────────────────
  const moods = [
    { date: '2026-11-17', score: 2, at: new Date(2026, 10, 17, 14, 0).getTime(), note: '' },
    { date: '2026-11-17', score: 5, at: new Date(2026, 10, 17, 22, 0).getTime(), note: '加班到九点' },
    { date: '2026-11-18', score: 4, at: new Date(2026, 10, 18, 9, 0).getTime(), note: '早睡' },
  ]
  const m = W.buildWeeklyReview({ data, moods, now }).mood
  const tue = m.slots.find((s) => s.date === '2026-11-17')
  week.ok(tue.score === 3.5 && tue.count === 2, '同一天 2 分 + 5 分取均值 3.5')
  week.ok(tue.note === '加班到九点', '备注取当天最后一条有内容的')
  week.ok(m.recordedDays === 2 && m.totalEntries === 3, '记录了 2 天 / 3 条')
  week.ok(m.average === 3.7, `均分按条数加权（(3.5*2+4)/3≈3.7，实际 ${m.average}）`)
  week.ok(m.lowest.date === '2026-11-17' && m.lowest.score === 3.5, '最低那天是日均 3.5 的周二')
  week.ok(m.from === '2026-11-16' && m.to === '2026-11-18', '情绪窗口标出「本周一 ~ 今天」')
  week.ok(m.slots.find((s) => s.date === '2026-11-19').score === null, '没记的那天是 null')

  // 只有一条时均分就等于它（别出现除零变成 NaN/null）
  const one = W.buildWeeklyReview({ data, moods: [moods[2]], now }).mood
  week.ok(one.average === 4 && one.recordedDays === 1, '只记一天时均分 = 那天')

  // ── 邻窗不串味：预报伸到下周时只留本周的天（弓头实测的「最暖取到下周」就是这里）──
  const longSpan = [
    day('11-16', 16, 5), day('11-17', 18, 6), day('11-18', 13, 6), day('11-19', 12, 3),
    day('11-20', 14, 4), day('11-21', 15.8, 3.1), day('11-22', 14.9, 4.6),  // 本周日
    day('11-23', 14.8, 8.3), day('11-24', 12.3, 1.3), day('11-25', 20, 9),  // 下周：必须被丢掉
  ]
  const span = W.buildWeeklyReview({ data: { place: '合肥', days: longSpan }, now: at(2026, 11, 18) })
  week.ok(span.weather.count === 7 && span.weather.days.every((d) => d.date <= span.week.end), '本周之后的日子被丢掉（7 条）')
  week.ok(span.weather.extremes.hottest.value === 18 && span.weather.extremes.hottest.date === '2026-11-17', '最暖仍是本周的 18°，不是下周的 20°')
  // 周日生成：7 天里只有今天在本周，极值只能来自这一天
  const sundayOnly = W.buildWeeklyReview({
    data: { place: '合肥', days: [day('11-22', 14.9, 4.6), day('11-23', 14.8, 8.3), day('11-28', 16, 6)] },
    now: at(2026, 11, 22),
  })
  week.ok(sundayOnly.weather.count === 1 && sundayOnly.weather.extremes.hottest.date === '2026-11-22', '周日生成：只剩本周日 1 天，最暖不取下周的 16°')
  week.ok(sundayOnly.weather.extremes.hottest.value === 14.9, '极值给原始值 14.9（取整是渲染层的事）')

  // ── 城市名超长 ─────────────────────────────────────────────────────────
  const longCity = '内蒙古自治区呼伦贝尔市额尔古纳市恩和俄罗斯族民族乡'
  const long = W.buildWeeklyReview({ data: { ...data, place: longCity }, now })
  week.ok(long.city === longCity, 'city 保留原名')
  week.ok([...long.cityShort].length === 12 && long.cityShort.endsWith('…'), `cityShort 截到 12 字（实际 ${long.cityShort}）`)
  const fromProfile = W.buildWeeklyReview({ profile: { city: '合肥', nickname: '老爹' }, now })
  week.ok(fromProfile.city === '合肥' && fromProfile.nickname === '老爹', '没天气数据时城市/称呼从档案兜底')

  // ── 空输入：全 null，不抛错 ─────────────────────────────────────────────
  const blank = W.buildWeeklyReview()
  week.ok(blank.city === null && blank.air === null, '空输入不抛错，城市/空气给 null')
  week.ok(blank.weather.count === 0 && blank.weather.extremes.hottest === null, '没有天气：0 个槽、极值 null')
  week.ok(blank.mood.average === null && blank.mood.slots.length === 7, '没有情绪：7 个空槽')
  week.ok(blank.weather.missingDates.length === 7, '没有天气时 7 个缺口都列出来')

  // ── 天气槽的容错 ───────────────────────────────────────────────────────
  const odd = W.buildWeeklyReview({
    data: { days: [{ date: '2026-11-18', max: 20, min: 10 }, { max: 99 }, null] },
    now,
  })
  week.ok(odd.weather.count === 1 && odd.weather.days[0].date === '2026-11-18', '完整日期直接可用')
  week.ok(odd.weather.skipped === 2, '没日期的槽和坏数据跳过并计数')

  // ── 跨年周（ISO 年 / 年份靠日期反查，不猜）──────────────────────────────
  const ny = W.buildWeeklyReview({ data: { place: '合肥', days: [day('12-30', 8, -2), day('01-02', 5, -5)] }, now: at(2026, 12, 30) })
  week.ok(ny.week.start === '2026-12-28' && ny.week.end === '2027-01-03', '12-28 ~ 01-03 跨年周')
  week.ok(ny.week.number === 53 && ny.week.year === 2026, '2026 年第 53 周（ISO）')
  week.ok(ny.weather.days[1].date === '2027-01-02' && ny.weather.days[1].weekday === '周六', '跨年周的 01-02 补成 2027 年')

  // ── 天气天数钳制：1~7，默认仍是 3 ───────────────────────────────────────
  week.ok(clampDays(undefined) === 3 && clampDays(0) === 3 && clampDays('abc') === 3, '缺省/非法 → 3')
  week.ok(clampDays(1) === 1 && clampDays(7) === 7 && clampDays('7') === 7, '1 和 7 都能过')
  week.ok(clampDays(9) === 7 && clampDays(-2) === 3, '超过 7 收口到 7')
  week.ok(clampDays(2.7) === 2 && clampDays(undefined, 5) === 5, '取整 + 可指定兜底')

  // ── 逐日 AQI 聚合（hourly european_aqi → 当天最大）──────────────────────
  const daily = dailyAqiFromHourly({
    time: ['2026-11-18T00:00', '2026-11-18T09:00', '2026-11-18T15:00', '2026-11-19T00:00', '2026-11-20T00:00'],
    european_aqi: [53, 63, 41, 12, null],
  })
  week.ok(daily['2026-11-18'] === 63 && daily['2026-11-19'] === 12, '按天取最大')
  week.ok(!('2026-11-20' in daily) && Object.keys(daily).length === 2, 'null 值不当成 0')
  week.ok(Object.keys(dailyAqiFromHourly(undefined)).length === 0, '没有 hourly 就是空对象')

  // ── 本周 token 用量：契约快照优先，账本兜底 ─────────────────────────────
  const home = mkdtempSync(path.join(os.tmpdir(), 'whale-week-usage-'))
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  mkdirSync(path.join(home, 'whale-weather'), { recursive: true })
  const snapFile = path.join(home, 'whale-weather', 'usage.json')
  const ledgerFile = path.join(home, '.dshw-usage.json')
  const writeSnap = (body) => writeFileSync(snapFile, typeof body === 'string' ? body : JSON.stringify(body))
  const writeLedger = (body) => writeFileSync(ledgerFile, typeof body === 'string' ? body : JSON.stringify(body))
  const msOf = (iso) => new Date(iso).getTime()
  const hour = 3600 * 1000

  // 1) 正常：7 天内的契约快照优先，tokens 原样整数
  writeSnap({ version: 1, updatedAt: now.getTime() - hour, source: 'qq-report', week: { tokens: 1770317, cost: 12.3456, turns: 42, from: '2026-11-16', to: '2026-11-22' } })
  writeLedger({ events: [{ day: '2026-11-17', ts: msOf('2026-11-17T10:00:00'), cost: 1, tokens: 5 }] })
  const fresh = await US.loadWeeklyUsage({ now })
  week.ok(fresh.tokens === 1770317, '快照 tokens 原样整数，不四舍五入')
  week.ok(fresh.cost === 12.3456 && fresh.turns === 42, '快照的 cost / turns 透传')
  week.ok(fresh.source === 'qq-report' && fresh.from === '2026-11-16' && fresh.to === '2026-11-22', '快照带 source 和周界')
  week.ok(W.buildWeeklyReview({ data, usage: fresh, now }).usage.tokens === 1770317, '周卡数据里带用量块')

  // 2) 快照过期（>7 天）→ 回退账本，且只算本周
  writeSnap({ version: 1, updatedAt: now.getTime() - 8 * 24 * hour, source: 'qq-report', week: { tokens: 1, cost: 1, turns: 1 } })
  writeLedger({
    date: '2026-11-18',
    history: { '2026-11-16': 0.5 },
    events: [
      { day: '2026-11-16', ts: msOf('2026-11-16T10:00:00'), cost: 0.25, tokens: 100 },
      { day: '2026-11-17', ts: msOf('2026-11-17T10:00:00'), cost: 0.5, tokens: 250 },
      { day: '2026-11-09', ts: msOf('2026-11-09T10:00:00'), cost: 9, tokens: 999 },
    ],
  })
  const stale = await US.loadWeeklyUsage({ now })
  week.ok(stale.source === 'dshw-usage' && stale.from === '2026-11-16' && stale.to === '2026-11-22', '快照过期后回退账本，默认窗口 = 本周一~周日')
  week.ok(stale.tokens === 350 && stale.cost === 0.75 && stale.turns === 2, '账本按 events 求和，窗口外那条 999 不算')
  const rolling = await US.loadWeeklyUsage({ now, window: 'rolling' })
  week.ok(rolling.from === '2026-11-12' && rolling.to === '2026-11-18' && rolling.tokens === 350, 'window=rolling 切 D-6…D0，同一份账本')

  // 3) 只有 events、没有 history（且只有 ts 没有 day）→ 用 ts 推本地日期
  writeSnap('not-json')
  writeLedger({ events: [{ ts: msOf('2026-11-18T09:00:00'), cost: 0.1, tokens: 77 }] })
  const eventsOnly = await US.loadWeeklyUsage({ now })
  week.ok(eventsOnly.tokens === 77 && eventsOnly.turns === 1 && eventsOnly.cost === 0.1, '只有 events：按 ts 推日期后求和')

  // 4) 只有 history（没有 events）→ tokens / turns 给 null，花费照给
  writeLedger({ history: { '2026-11-16': 0.3, '2026-11-18': 0.2, '2026-11-01': 9 } })
  const histOnly = await US.loadWeeklyUsage({ now })
  week.ok(histOnly.tokens === null && histOnly.turns === null, '只有 history 时 tokens / turns 给 null')
  week.ok(Math.abs(histOnly.cost - 0.5) < 1e-9, `只有 history 时花费按天求和（实际 ${histOnly.cost}）`)

  // 5) 文件缺失 → null
  rmSync(snapFile, { force: true })
  rmSync(ledgerFile, { force: true })
  week.ok((await US.loadWeeklyUsage({ now })) === null, '两个来源都没有 → null')

  // 6) 坏 JSON → 当没有，不抛错
  writeSnap('{ 坏掉的')
  writeLedger(']not json[')
  week.ok((await US.loadWeeklyUsage({ now })) === null, '坏 JSON 当没有，不抛错')

  // 7) 快照字段显式 null → 不伪装成 0（但有其他非 null 字段时正常返回）
  writeSnap({ version: 1, updatedAt: now.getTime() - hour, source: 'qq-report', week: { tokens: null, cost: 3.5, turns: null } })
  const nullTokens = await US.loadUsageSnapshot({ now })
  week.ok(nullTokens && nullTokens.tokens === null && nullTokens.cost === 3.5 && nullTokens.turns === null, 'tokens/turns 为 null 时不强转成 0')

  rmSync(home, { recursive: true, force: true })
  if (prevHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = prevHome

  console.log('\n周卡：第 ' + r.week.number + ' 周 ' + r.week.label
    + ' · 7 天 · 最高 ' + r.weather.extremes.hottest.value + '°（' + r.weather.extremes.hottest.weekday + '）'
    + ' · 最低 ' + r.weather.extremes.coldest.value + '°（' + r.weather.extremes.coldest.weekday + '）'
    + ' · 温差最大 ' + r.weather.extremes.biggestSwing.value + '°（' + r.weather.extremes.biggestSwing.weekday + '）'
    + ' · 空气最差 AQI ' + r.weather.extremes.worstAir.value + '（' + r.weather.extremes.worstAir.weekday + '）')

  nodeAssert.equal(week.total(), 68, '周卡断言总数 68')
})

test('null semantics', async () => {
  const n = makeChecker()

  // numOrNull：缺数据就是 null，真实 0 保留（2026-11-28 审查 P2）
  n.ok(numOrNull(null) === null, '缺失 → null')
  n.ok(numOrNull('') === null && numOrNull('abc') === null, '空串/非数字 → null')
  n.ok(numOrNull(0) === 0 && numOrNull('0') === 0, '真实 0 保留')

  // 缺温度不再伪装成 0°C
  const brief = buildCareBrief({ place: '某地', days: [{ min: null, max: null, desc: '晴', rain: null, wind: null }] }, {})
  n.ok(!/0°C/.test(brief) && !/undefined|null|NaN/.test(brief), '缺温度不产出 0°C / undefined：' + brief)

  // 缺 min / 降雨 / 风力时给「?」，不写 0
  const text = formatDetailed({ place: '某地', now: { temp: 20 }, days: [{ min: null, max: 22, rain: null, wind: null }] })
  n.ok(text.includes('?~22°C') && !/0%|0km\/h|NaN|undefined|null/.test(text), '缺 min/降雨/风不写成 0：' + text)

  // 天气提醒：缺今天最高温时不算「降温」
  const noDrop = evaluateWeatherReminder({ label: '加衣', weather: { type: 'tempDrop', threshold: 5 } }, { days: [{ max: null, min: null }, { max: 10, min: 5 }] })
  n.ok(noDrop.matched === false, '缺今天最高温时不算降温')

  nodeAssert.equal(n.total(), 6, 'null 语义断言总数 6')
})
