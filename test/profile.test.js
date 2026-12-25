import test from 'node:test'
import nodeAssert from 'node:assert/strict'
import { makeChecker } from './harness.js'

// 离线单测：偏好档案的字段校验（重点是每天关心开关 dailyCare 和发送时间 careTime）。
import { sanitizeProfile, describeProfile, missingProfileLine } from '../lib/profile.js';

const { ok: assert, total } = makeChecker()

test('profile', async () => {
// 开关：true / false 都要能存下来
assert(sanitizeProfile({ dailyCare: false }).dailyCare === false, 'dailyCare=false 可以存');
assert(sanitizeProfile({ dailyCare: true }).dailyCare === true, 'dailyCare=true 可以存');
assert(sanitizeProfile({ dailyCare: 'false' }).dailyCare === false, 'dailyCare 接受字符串 "false"');

// 时间：只认 24 小时制 HH:MM
assert(sanitizeProfile({ careTime: '07:45' }).careTime === '07:45', 'careTime 07:45 合法');
assert(sanitizeProfile({ careTime: '00:00' }).careTime === '00:00', 'careTime 00:00 合法');
assert(sanitizeProfile({ careTime: '7:45' }).careTime === undefined, 'careTime 7:45 不合法（补零）');
assert(sanitizeProfile({ careTime: '24:00' }).careTime === undefined, 'careTime 24:00 不合法');
assert(sanitizeProfile({ careTime: '25:10' }).careTime === undefined, 'careTime 25:10 不合法');
assert(sanitizeProfile({ careTime: '早上七点' }).careTime === undefined, 'careTime 中文不合法');

// 旧字段不受影响
const full = sanitizeProfile({ city: '合肥', nickname: '老爹', coldSensitive: true, commute: 'bike', dailyCare: false, careTime: '06:50' });
assert(full.city === '合肥' && full.nickname === '老爹' && full.coldSensitive === true && full.commute === 'bike', '其它字段照常保留');
assert(full.dailyCare === false && full.careTime === '06:50', '开关和时间一起存');

// 描述里能看到开关状态
const descOff = describeProfile({ nickname: '老爹', dailyCare: false });
assert(descOff.includes('每天天气关心：关'), '关闭时 describeProfile 有提示');
const descTime = describeProfile({ nickname: '老爹', careTime: '06:50' });
assert(descTime.includes('天气关心时间 06:50'), '设置时间时 describeProfile 有提示');
const descDefault = describeProfile({ nickname: '老爹' });
assert(!descDefault.includes('每天天气关心'), '默认（开）时不啰嗦');

// 渐进主动关心：待了解偏好提示
const emptyMissing = missingProfileLine({});
assert(typeof emptyMissing === 'string' && emptyMissing.includes('常住城市') && emptyMissing.includes('切忌一次像填表一样盘问'), '空档案给出待了解清单与克制追问提醒');
const cityOnlyMissing = missingProfileLine({ city: '合肥', nickname: '阿宁' });
assert(typeof cityOnlyMissing === 'string' && !cityOnlyMissing.includes('常住城市') && cityOnlyMissing.includes('精确坐标') && !cityOnlyMissing.includes('称呼'), '已设城市与称呼不再重复列为缺失，并提示可选精确坐标');
const coreFullMissing = missingProfileLine({
  city: '合肥', nickname: '阿宁', commute: 'bike', coldSensitive: false, hasUmbrella: true,
});
assert(coreFullMissing === null, '核心偏好全齐（含 coldSensitive=false）即自动隐藏，不用可选项反复打扰');
const travelNoHome = missingProfileLine(
  { city: '上海', travelCity: '上海', travelUntil: '2099-12-31', nickname: '阿宁' },
  new Date(2026, 11, 26),
);
assert(typeof travelNoHome === 'string' && travelNoHome.includes('常住城市') && !travelNoHome.includes('精确坐标'), '出差期间无默认城市时提示常住城市，且绝不引导设坐标以免覆盖家里坐标');
const travelWithHome = missingProfileLine(
  { city: '上海', defaultCity: '合肥', travelCity: '上海', travelUntil: '2099-12-31', nickname: '阿宁' },
  new Date(2026, 11, 26),
);
assert(typeof travelWithHome === 'string' && !travelWithHome.includes('常住城市') && !travelWithHome.includes('精确坐标'), '出差期间已有常住城市时不重复要城市、也不诱导覆盖家里坐标');

  nodeAssert.equal(total(), 19, '断言总数 19')
})
