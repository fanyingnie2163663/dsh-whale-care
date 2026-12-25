import test from 'node:test'
import nodeAssert from 'node:assert/strict'
import { makeChecker } from './harness.js'

// 离线单测：关心话术的措辞、数字口径和穿衣建议。
//
// 起因：04:58 的每日关心发成了「合肥今天19到24，早晚差十度」。
// 19→24 只有 5 度，10 度是「全天最低 14 → 最高 24」的口径；
// 旧文案把两个口径塞进一句「早上 19°C，下午 24°C，...，一天差 10°C」，读起来就是算错了。
// 现在改成「区间 + 温差 + 穿衣建议」，这个单测锁住口径，也锁住温度带。
import { buildCareBrief, outfitFor } from '../lib/care.js';
import { alertTopicsForCare } from '../lib/tools/care.js';
import { evaluateAlerts } from '../lib/alerts.js';

const { ok: assert, total } = makeChecker()

test('care', async () => {
const data = {
  place: '合肥',
  now: { temp: 16, feels: 14, desc: '霾', humidity: 56, uv: 2 },
  air: { aqi: 77, pm25: 82 },
  days: [
    { label: '今天', date: '10-31', min: 14, max: 24, desc: '多云', rain: 18, wind: 22, precip: 0, hours: { h9: 19, h15: 24, h21: 20 } },
    { label: '明天', date: '11-01', min: 12, max: 20, desc: '小雨', rain: 81, wind: 26, precip: 3, hours: { h9: 13, h15: 20, h21: 16 } },
  ],
};

const brief = buildCareBrief(data, { city: '合肥', nickname: '老爹' }, { now: new Date(2026, 9, 31, 7, 30) });

console.log('\n—— 话术 ——\n' + brief + '\n');

assert(brief.startsWith('老爹，'), '称呼「老爹」出现在开头');
assert(brief.includes('（体感 14°C）'), '开场带体感温度');
assert(brief.includes('湿度 56%'), '开场带空气湿度');
assert(brief.includes('今天 14~24°C'), '温度给区间且带单位（今天 14~24°C）');
assert(brief.includes('温差 10°C'), '温差用 min/max 算（14→24 = 10°C）');
assert(!brief.includes('一天差'), '不再出现「一天差 10°C」这种和分时段数字打架的说法');
assert(!/\d+到\d+/.test(brief), '没有「19到24」这种没有单位、看不出是温度的写法');
assert(brief.includes('白天穿短袖或薄长袖'), '白天按最高温 24°C 给穿衣建议');
assert(brief.includes('早晚加件夹克或毛衣'), '早晚按最低温 14°C 给穿衣建议');

// 收尾不能替人安排行程：只有工作日确定出门（profile.commute）才提路上/出门
const closingOfText = (text) => text.split('\n\n').pop() ?? '';
assert(!/路上|出门/.test(closingOfText(brief)), '没设置出行方式 → 收尾不替人安排出门');
const walker = buildCareBrief(data, { nickname: '老爹', commute: 'walk' }, { now: new Date(2026, 10, 3, 7, 30) });
assert(/路上|出门|一路/.test(closingOfText(walker)), '工作日设置了出行方式（步行）→ 早上收尾带出出门/路况关怀');
const homebody = buildCareBrief(data, { nickname: '老爹', commute: 'none' }, { now: new Date(2026, 9, 31, 7, 30) });
assert(!/路上|出门/.test(closingOfText(homebody)), 'commute=none（基本不出门）收尾不说路上/出门');

// 穿衣温度带：越冷越厚，怕冷的人整体下调一档
assert(outfitFor(30).day.includes('短袖'), '30°C → 短袖');
assert(outfitFor(22).day.includes('长袖'), '22°C → 长袖');
assert(outfitFor(18).day.includes('薄外套'), '18°C → 薄外套');
assert(outfitFor(13).day.includes('夹克'), '13°C → 夹克');
assert(outfitFor(9).day.includes('厚外套'), '9°C → 厚外套');
assert(outfitFor(5).day.includes('棉服'), '5°C → 棉服');
assert(outfitFor(-3).day.includes('羽绒'), '-3°C → 羽绒服');
assert(outfitFor(20, { coldSensitive: true }).day === outfitFor(18).day, '怕冷：20°C 按 18°C 穿');
assert(outfitFor(20, { heatSensitive: true }).day === outfitFor(22).day, '怕热：20°C 按 22°C 穿');

// 温差小的平静日子不该硬凑温差提示，也别乱加衣服
const calm = buildCareBrief(
  {
    place: '合肥',
    now: { temp: 20, feels: 20, desc: '晴', humidity: 50, uv: 3 },
    air: { aqi: 30, pm25: 10 },
    days: [{ label: '今天', date: '10-31', min: 18, max: 22, desc: '晴', rain: 0, wind: 8, precip: 0, hours: { h9: 19, h15: 22, h21: 20 } }],
  },
  { nickname: '老爹' },
  { now: new Date(2026, 9, 31, 9, 0) },
);
assert(!calm.includes('温差'), '温差 4°C 的平静日子不提温差');
assert(calm.includes('白天穿长袖衬衫或薄卫衣'), '22°C 平静日子的穿衣建议正常');

// 口罩建议按欧洲 AQI 分档：普通人 >60 才劝，敏感人群 41 就劝
const mkData = (aqi) => ({
  place: '合肥',
  now: { temp: 20, feels: 20, desc: '晴', humidity: 50, uv: 2 },
  air: { aqi, pm25: 30 },
  days: [{ label: '今天', date: '10-31', min: 16, max: 22, desc: '晴', rain: 0, wind: 10, precip: 0, hours: {} }],
});
const at = { now: new Date(2026, 9, 31, 9, 0) };
assert(!buildCareBrief(mkData(50), { nickname: '老爹' }, at).includes('口罩'), 'AQI 50（中等）：普通人不劝戴口罩');
assert(buildCareBrief(mkData(50), { nickname: '老爹', notes: '有鼻炎' }, at).includes('口罩'), 'AQI 50：鼻子敏感的人会提醒戴口罩');
assert(buildCareBrief(mkData(70), { nickname: '老爹' }, at).includes('出门戴口罩'), 'AQI 70（较差）：普通人提醒戴口罩');

// 湿度：太低要提醒干，太高要提醒闷
const mkHumid = (humidity) => ({
  place: '合肥',
  now: { temp: 20, feels: 20, desc: '晴', humidity, uv: 2 },
  air: null,
  days: [{ label: '今天', date: '10-31', min: 16, max: 22, desc: '晴', rain: 0, wind: 10, precip: 0, hours: {} }],
});
assert(buildCareBrief(mkHumid(20), { nickname: '老爹' }, at).includes('湿度只有 20%'), '湿度 20% 提醒干燥');
assert(buildCareBrief(mkHumid(92), { nickname: '老爹' }, at).includes('有点闷'), '湿度 92% 提醒闷');
assert(buildCareBrief(mkHumid(55), { nickname: '老爹' }, at).includes('湿度 55%'), '湿度适中时只播报不额外提醒');

// 文案去重：晚上不要把明天的温度区间说两遍
const eveningData = {
  place: '合肥',
  now: { temp: 16, feels: 14, desc: '霾', humidity: 56, uv: 2 },
  air: { aqi: 30, pm25: 10 },
  days: [
    { label: '今天', date: '10-31', min: 14, max: 24, desc: '多云', rain: 18, wind: 22, precip: 0, hours: {} },
    { label: '明天', date: '11-01', min: 12, max: 20, desc: '小雨', rain: 81, wind: 26, precip: 5, hours: {} },
  ],
};
const evening = buildCareBrief(eveningData, { nickname: '老爹' }, { now: new Date(2026, 9, 31, 21, 0) });
assert((evening.match(/明天 12~20°C/g) ?? []).length === 1, '晚上只报一次明天的温度区间');
assert(evening.includes('明天出门戴口罩') || !evening.includes('口罩'), '晚上不说「现在出门戴口罩」');

// 已经提醒过带伞，就不再追问「伞在包里吗」
const rainy = buildCareBrief(
  { ...eveningData, now: { ...eveningData.now, desc: '小雨' }, days: [{ ...eveningData.days[0], desc: '小雨', rain: 85 }, eveningData.days[1]] },
  { nickname: '老爹' },
  { now: new Date(2026, 9, 31, 7, 30) },
);
assert(!rainy.includes('伞在包里吗'), '带伞提醒与追问不重复');

// ── 0.6.0：逐小时降雨 / 节日节气 / 今日提醒 ─────────────────────────
const hourlyData = {
  place: '合肥',
  now: { temp: 20, feels: 20, desc: '多云', humidity: 55, uv: 2 },
  air: null,
  days: [
    {
      label: '今天', date: '11-01', min: 16, max: 24, desc: '多云', rain: 20, wind: 10, precip: 0,
      hours: { h9: 19, h15: 24, h21: 20 },
      rainHours: [{ hour: 9, prob: 10 }, { hour: 15, prob: 65 }, { hour: 16, prob: 40 }],
    },
  ],
};
const hourlyBrief = buildCareBrief(hourlyData, { nickname: '老爹' }, { now: new Date(2026, 10, 1, 9, 0) });
assert(hourlyBrief.includes('15 点前后降雨概率 65%'), '全天 20% 但 15 点有 65% 峰值 → 单独提醒');
assert(hourlyBrief.includes('带把伞'), '逐小时峰值命中 → 提醒带伞');

const stormData = {
  ...hourlyData,
  days: [{ ...hourlyData.days[0], desc: '小雨', rain: 80, rainHours: [{ hour: 16, prob: 90 }] }],
};
const stormBrief = buildCareBrief(stormData, { nickname: '老爹' }, { now: new Date(2026, 10, 1, 9, 0) });
assert(stormBrief.includes('16 点前后概率最高 90%'), '全天有雨时，把峰值时段补进同一句');

const lidong = buildCareBrief(hourlyData, { nickname: '老爹' }, { now: new Date(2026, 10, 7, 9, 0) });
assert(lidong.includes('今天是立冬，正式入冬，早晚注意保暖。'), '11-07 自动带出立冬及节气贴士');
const spring = buildCareBrief(hourlyData, { nickname: '老爹' }, { now: new Date(2026, 1, 17, 9, 0) });
assert(spring.includes('今天是春节'), '2026-02-17 自动带出春节');
const noFest = buildCareBrief(hourlyData, { nickname: '老爹' }, { now: new Date(2026, 10, 7, 9, 0), festival: false });
assert(!noFest.includes('立冬'), 'festival=false 可以关掉节日句');

// ── 0.9.2：风级 / 下雪 / 升温 / 大雾 / 开车与公交话术 ──────────────────
const snowDrive = buildCareBrief(
  { place: '合肥', now: { temp: 1, desc: '小雪', humidity: 70, wind: 32 }, days: [{ label: '今天', min: -1, max: 3, desc: '小雪', rain: 70, wind: 32 }, { label: '明天', min: -2, max: 11, desc: '晴', rain: 0, wind: 10 }] },
  { nickname: '阿宁', commute: 'drive' },
  { now: new Date(2026, 10, 3, 8, 0), festival: false },
);
assert(snowDrive.includes('今天有雪') && snowDrive.includes('防滑鞋') && snowDrive.includes('提前留出车距') && !snowDrive.includes('雪天路滑'), '雪天 + 开车提醒防滑与车距且不重复说雪天路滑');
assert(snowDrive.includes('5 级（32km/h）') && snowDrive.includes('扶稳方向盘'), '大风带蒲福风级与开车横风提示');

const snowBike = buildCareBrief(
  { place: '合肥', now: { temp: 0, desc: '小雪', humidity: 70 }, days: [{ label: '今天', min: -2, max: 2, desc: '小雪', rain: 70, wind: 10 }] },
  { nickname: '阿宁', commute: 'bike' },
  { now: new Date(2026, 10, 3, 8, 0), festival: false },
);
assert(snowBike.includes('穿防滑鞋') && snowBike.includes('公交地铁') && !snowBike.includes('打滑'), '雪天 + 骑车合并提示且不重复打滑');

const snowTransit = buildCareBrief(
  { place: '合肥', now: { temp: 0, desc: '小雪', humidity: 70 }, days: [{ label: '今天', min: -2, max: 2, desc: '小雪', rain: 70, wind: 10 }] },
  { nickname: '阿宁', commute: 'transit' },
  { now: new Date(2026, 10, 3, 8, 0), festival: false },
);
assert(snowTransit.includes('等车注意保暖') && !snowTransit.includes('保暖防滑'), '雪天 + 公交不重复保暖防滑');

const warmUp = buildCareBrief(
  { place: '合肥', now: { temp: 10, desc: '晴', humidity: 50 }, days: [{ label: '今天', min: 6, max: 12, desc: '晴', rain: 0, wind: 8 }, { label: '明天', min: 10, max: 19, desc: '晴', rain: 0, wind: 8 }] },
  { nickname: '阿宁' },
  { now: new Date(2026, 10, 3, 20, 0), festival: false },
);
assert(warmUp.includes('比今天暖 7°C'), '显著升温时给出穿轻便些提醒');

const fogDrive = buildCareBrief(
  { place: '合肥', now: { temp: 12, desc: '大雾', humidity: 90, visibility: 0.6 }, days: [{ label: '今天', min: 9, max: 16, desc: '雾', rain: 10, wind: 6 }] },
  { nickname: '阿宁', commute: 'drive' },
  { now: new Date(2026, 10, 3, 8, 0), festival: false },
);
assert(fogDrive.includes('能见度约 0.6km') && fogDrive.includes('开雾灯') && (fogDrive.match(/能见度/g) ?? []).length === 1 && !fogDrive.includes('能见度不高'), '低能见度/大雾 + 开车提醒开雾灯且能见度只说一次');

const thinFogDrive = buildCareBrief(
  { place: '合肥', now: { temp: 12, desc: '薄雾', humidity: 90, visibility: 10 }, days: [{ label: '今天', min: 9, max: 16, desc: '薄雾', rain: 10, wind: 6 }] },
  { nickname: '阿宁', commute: 'drive' },
  { now: new Date(2026, 10, 3, 8, 0), festival: false },
);
assert(thinFogDrive.includes('今天有雾') && thinFogDrive.includes('开雾灯') && !thinFogDrive.includes('能见度') && !thinFogDrive.includes('10km'), '薄雾 10km 不输出能见度约 10km');

const suppressedFog = buildCareBrief(
  { place: '合肥', now: { temp: 12, desc: '大雾', humidity: 90, visibility: 0.6 }, days: [{ label: '今天', min: 9, max: 16, desc: '雾', rain: 10, wind: 6 }] },
  { nickname: '阿宁', commute: 'drive' },
  { now: new Date(2026, 10, 3, 8, 0), festival: false, suppressTopics: ['fog'] },
);
assert(!suppressedFog.includes('能见度约 0.6km') && !suppressedFog.includes('开雾灯'), 'suppressTopics 抑制大雾正文重复');

const alertMix = {
  now: { temp: 12, visibility: 0.6 },
  air: { aqi: 80 },
  days: [
    { label: '今天', min: 10, max: 20, desc: '晴', rain: 10, wind: 10, precip: 0 },
    { label: '明天', min: 2, max: 10, desc: '暴雨', rain: 90, wind: 10, precip: 30 },
  ],
};
const mixTopics = alertTopicsForCare(evaluateAlerts(alertMix), alertMix);
assert(mixTopics.has('fog') && mixTopics.has('aqi') && mixTopics.has('temp-drop') && !mixTopics.has('rain'), 'alertTopicsForCare 命中 fog/aqi/temp-drop，不误抑制明天的暴雨');

const todayStorm = {
  now: { temp: 22 },
  air: null,
  days: [{ label: '今天', min: 18, max: 25, desc: '暴雨', rain: 95, wind: 10, precip: 30 }],
};
const stormTopics = alertTopicsForCare(evaluateAlerts(todayStorm), todayStorm);
assert(stormTopics.has('rain') && stormTopics.has('rain-peak'), '当日暴雨预警抑制正文 rain 与 rain-peak');

const rainTransit = buildCareBrief(
  { place: '合肥', now: { temp: 18, desc: '小雨', humidity: 85 }, days: [{ label: '今天', min: 15, max: 20, desc: '小雨', rain: 85, wind: 12 }] },
  { nickname: '阿宁', commute: 'transit' },
  { now: new Date(2026, 10, 3, 8, 0), festival: false },
);
assert(rainTransit.includes('等车打伞注意别湿鞋'), '公交地铁雨天提醒早点出门别湿鞋');

const withReminders = buildCareBrief(hourlyData, { nickname: '老爹' }, {
  now: new Date(2026, 10, 1, 9, 0),
  reminders: [{ time: '08:00', label: '吃药' }, { time: '21:00', label: '喝水' }],
});
assert(withReminders.includes('今天要记得：08:00 吃药；21:00 喝水'), '今日提醒接进每日关心');
const manyReminders = buildCareBrief(hourlyData, { nickname: '老爹' }, {
  now: new Date(2026, 10, 1, 9, 0),
  reminders: ['a', 'b', 'c', 'd'],
});
assert(manyReminders.includes('等 4 条'), '超过 3 条提醒时用「等 N 条」收口');

// ── 文本结构、时间顺序与语境一致性 ──────────────────────────────────────
const screenshotCase = buildCareBrief(
  {
    place: '合肥',
    now: { temp: 20, feels: 16, desc: '晴', humidity: 80 },
    air: { aqi: 45 },
    days: [
      { label: '今天', min: 16, max: 25, desc: '晴', rain: 47, wind: 30 },
      { label: '明天', min: 10, max: 16, desc: '多云', rain: 10, wind: 12 },
    ],
  },
  { nickname: '老爹' },
  { now: new Date(2026, 10, 3, 8, 30), reminders: [{ time: '09:00', label: '吃药' }], festival: false },
);
const blocks = screenshotCase.split('\n\n');
assert(blocks.length === 5 && blocks[1].includes('· 今天') && blocks[3].includes('今天要记得'), '结构按 开场 / 今天 / 明天 / 提醒 / 收尾 五段分开');
assert(screenshotCase.indexOf('今天可能下雨（47%）') < screenshotCase.indexOf('明天会降温'), '白天按时间先后：先说今天雨风，再说明天降温');
assert(screenshotCase.includes('今天可能下雨（47%）') && !screenshotCase.includes('今天有雨（47%）'), '实况晴且概率 <60% 时用「可能下雨」，不与「晴」冲突');
assert(screenshotCase.includes('出门注意防风') && !screenshotCase.includes('围巾'), '16~25°C 暖天大风不说「围巾戴上」');

const coldWind = buildCareBrief(
  {
    place: '合肥',
    now: { temp: 11, desc: '阴', humidity: 60 },
    days: [{ label: '今天', min: 9, max: 15, desc: '阴', rain: 10, wind: 32 }],
  },
  { nickname: '阿宁' },
  { now: new Date(2026, 10, 3, 8, 30), festival: false },
);
assert(coldWind.includes('围巾戴上'), '低温（9°C）大风正常提醒围巾');

const freezingWind = buildCareBrief(
  {
    place: '合肥',
    now: { temp: 2, desc: '晴', humidity: 50 },
    days: [{ label: '今天', min: 0, max: 6, desc: '晴', rain: 0, wind: 30 }],
  },
  { nickname: '阿宁' },
  { now: new Date(2026, 10, 3, 8, 30), festival: false },
);
assert((freezingWind.match(/围巾/g) ?? []).length === 1 && freezingWind.includes('出门注意防风'), '极寒穿衣已提围巾时，大风不重复说围巾');

const tomorrowWindOnly = buildCareBrief(
  {
    place: '合肥',
    now: { temp: 16, desc: '晴', humidity: 50 },
    days: [
      { label: '今天', min: 12, max: 20, desc: '晴', rain: 0, wind: 10 },
      { label: '明天', min: 10, max: 18, desc: '多云', rain: 0, wind: 35 },
    ],
  },
  { nickname: '阿宁' },
  { now: new Date(2026, 10, 3, 9, 0), festival: false },
);
assert(tomorrowWindOnly.includes('明天风有 5 级') && tomorrowWindOnly.indexOf('白天穿') < tomorrowWindOnly.indexOf('明天风有 5 级'), '白天今天无风而明天大风时，归属到明天段落');

const eveningFusedDrop = buildCareBrief(
  {
    place: '合肥',
    now: { temp: 9, desc: '多云', humidity: 55 },
    days: [
      { label: '今天', min: 6, max: 12, desc: '多云', rain: 5, wind: 14 },
      { label: '明天', min: 0, max: 6, desc: '晴', rain: 0, wind: 10 },
    ],
  },
  { nickname: '阿宁' },
  { now: new Date(2026, 10, 3, 21, 0), festival: false },
);
assert(eveningFusedDrop.includes('明天 0~6°C，比今天低 6°C') && !eveningFusedDrop.includes('明天最高只有') && !eveningFusedDrop.includes('别只穿一件'), '晚上明日降温并入明日区间行，不重复说最高温和别只穿一件');

// ── 口语化动态收尾（结合天气、星期、日期轮换）────────────────────────────
const niceWeather = {
  place: '合肥',
  now: { temp: 20, desc: '晴', humidity: 50 },
  air: { aqi: 30 },
  days: [{ label: '今天', min: 15, max: 23, desc: '晴', rain: 0, wind: 10 }],
};
const tueNice = buildCareBrief(niceWeather, { nickname: '老爹' }, { now: new Date(2026, 10, 3, 9, 0), festival: false });
const wedNice = buildCareBrief(niceWeather, { nickname: '老爹' }, { now: new Date(2026, 10, 4, 9, 0), festival: false });
const tueNiceRepeat = buildCareBrief(niceWeather, { nickname: '老爹' }, { now: new Date(2026, 10, 3, 9, 0), festival: false });
assert(tueNice === tueNiceRepeat && closingOfText(tueNice) !== closingOfText(wedNice), '收尾按日期确定性轮换：同天一致，相邻两天不同');
assert(/天挺好|天气难得舒服|阳光挺好/.test(closingOfText(tueNice)), '晴好天气收尾自然呼应好天气');

const satNice = buildCareBrief(niceWeather, { nickname: '老爹' }, { now: new Date(2026, 10, 7, 9, 0), festival: false });
assert(closingOfText(satNice).includes('周末'), '周末收尾带出周末语气');

const lateNight = buildCareBrief(niceWeather, { nickname: '老爹' }, { now: new Date(2026, 10, 3, 23, 30), festival: false });
assert(/睡|歇/.test(closingOfText(lateNight)), '深夜收尾自然劝睡');

const noRoboticTail = [brief, walker, tueNice, wedNice, satNice, lateNight, eveningFusedDrop].every(
  (t) => !/早饭记得吃，今天也别太赶|到了跟我说一声|早点休息，别熬太晚/.test(t),
);
assert(noRoboticTail, '不再使用旧版机械模板收尾');

// ── Track C 回归：预警抑制不误判晴天 / 局部有雨不判确定 / 单日低温不说「明天变凉」 ──
const redWindSuppressed = buildCareBrief(
  { place: '合肥', now: { temp: 20, desc: '多云', wind: 76 }, days: [{ label: '今天', min: 15, max: 23, desc: '多云', rain: 0, wind: 76 }] },
  { nickname: '阿宁', commute: 'bike' },
  { now: new Date(2026, 10, 3, 9, 0), festival: false, suppressTopics: ['wind'] },
);
assert(!/晒晒太阳|天气难得舒服|天挺好/.test(closingOfText(redWindSuppressed)), '大风红警被抑制后，收尾绝不误判为好天气');

const localRain = buildCareBrief(
  { place: '合肥', now: { temp: 18, desc: '多云', humidity: 65 }, days: [{ label: '今天', min: 14, max: 22, desc: '局部有雨', rain: 10, wind: 10 }] },
  { nickname: '阿宁' },
  { now: new Date(2026, 10, 3, 9, 0), festival: false },
);
assert(localRain.includes('可能下雨') && !localRain.includes('今天有雨（10%）'), '「局部有雨」低概率渲染为「可能下雨」而非确定有雨');

const singleDayColdNight = buildCareBrief(
  { place: '合肥', now: { temp: 5, desc: '晴', humidity: 50 }, days: [{ label: '今天', min: 3, max: 8, desc: '晴', rain: 0, wind: 8 }] },
  { nickname: '阿宁' },
  { now: new Date(2026, 10, 3, 20, 0), festival: false },
);
assert(!/明早会冷|明天变凉|天冷下来/.test(closingOfText(singleDayColdNight)), '仅有单日低温且无明日降温数据时，晚间收尾不编造「明天变凉」');

const singleDayColdNight2 = buildCareBrief(
  { place: '合肥', now: { temp: 5, desc: '晴', humidity: 50 }, days: [{ label: '今天', min: 3, max: 8, desc: '晴', rain: 0, wind: 8 }] },
  { nickname: '阿宁' },
  { now: new Date(2026, 10, 4, 20, 0), festival: false },
);
assert(!/明早会冷|明天变凉|天冷下来/.test(closingOfText(singleDayColdNight2)), '相邻日期种子下同样不编造明日降温');

  nodeAssert.equal(total(), 68, '断言总数 68')
})
