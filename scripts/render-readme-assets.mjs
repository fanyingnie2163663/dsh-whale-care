// 生成 README 素材图：B 对比图 / C 天气卡 / D 提醒时间轴。三张都从代码渲染，没有一张是历史静态图。
// 用法：node scripts/render-readme-assets.mjs
//
// 规格来自 notes/design/2026-11-18-readme-visual.md §4 与 notes/design/2026-11-18-texture-v2.md §4：
//   · §4.2 一套框：四角填 #F6F8FB（不透明）、圆角视觉 12px（720 坐标 24 / 1440 文件像素 48 / B 文件 24）、
//     内侧 1px rgba(21,42,59,0.12) 描边、无阴影；
//   · 质感 A 把框升级为「外描边 + 4 层阶梯投影」：投影 dy 6/9/12/15、透明度 7/5/3/2%、色 #152A3B，
//     纯属性圆角矩形叠加（§8#4「阶梯投影 = 纯属性」），**不开任何 filter**。
//     投影要落在卡片外面，所以画布四周留白 PAD=24，三张图同一处理。
//   · §14.3 收口改「一行一层」：框内白描边整条删（它 13.75× 于卡顶白，永远盖住卡自己的收口）。
//     第 0 行框外描边 / 第 1 行卡顶亮线 / 第 978 行卡底暗线 / 第 979 行框外描边 —— 外深内亮才是一道真棱。
//   · §4.3 图 C 是 lib/card.js 的真实渲染；图 D 是时间轴版（1px 轴 / 8px 节点 / 28px 时间 / 32px 正文 / 行距 48）；
//     图 B 左栏 = 冻结快照的原始字段，右栏 = lib/care.js 在 2026-11-03 20:00 + 冻结偏好下的逐字输出；
//   · §4.4 数据冻结：合肥 · 2026-11-03 · 阿宁 · 怕冷 / 骑车 / 有鼻炎。
// 文案底线：图里每句话都能指回 lib/ 里的代码或真实模板，脚本不写话术。
// 渲染：headless Chrome 截图（C、D 用 2x；B 用 1x 保持 1280 内容宽），中间文件只写系统临时目录。

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

import { CARD_SIZE, buildWeatherCardSvg } from '../lib/card.js';
import { buildWeeklyCardSvg } from '../lib/card-week.js';
import { buildWeeklyReview } from '../lib/weekly.js';
import { buildCareBrief } from '../lib/care.js';
import { evaluateWeatherReminder, sanitizeReminder } from '../lib/reminders.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'assets');

const W = CARD_SIZE.width;
const H = CARD_SIZE.height;

// 图 D 的画布（720×392，@2x 导出 1440×784）。
const D_W = 720;
const D_H = 392;

// 图 B 的原始画面（1280×720，1x 导出，README 里按 640 显示）。
const B_W = 1280;
const B_H = 720;

// 一套框（质感 A）
const FRAME_RADIUS = 24;        // 720 坐标；导出后会变成 48 文件像素，正好是「视觉 12px」
const PAD = 24;                 // 画布四周留白，给投影落下来（@2x 等于 48 文件像素）
const CORNER = '#F6F8FB';       // 圆角外侧填充，不透明
const STROKE_COLOR = '#152a3b';
const OUTER_STROKE_OPACITY = '0.14';
// 4 层阶梯投影：越远的层越淡，叠出「放在纸上」的落影（§4，纯属性）
const SHADOW = [
  { dy: 6, opacity: 0.07 },
  { dy: 9, opacity: 0.05 },
  { dy: 12, opacity: 0.03 },
  { dy: 15, opacity: 0.02 },
];

// 与 lib/card.js 的字体栈同义（Windows 上先落到微软雅黑，服务器上仍会落到 Noto）。
const FONT = 'Segoe UI, Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif';

// 图 D 的配色：BRIEF §4.2 指定的深色底与两级墨色（不另起一套蓝）。
const D = {
  bgTop: '#091520',
  bgBottom: '#12283A',
  ink: '#EDF4F9',
  ink2: '#A9BCCA',
  cool: '#6FD3F2',
  rule: '#22384A',
};

// ── 冻结快照（BRIEF §4.4） ─────────────────────────────────────────────
// 合肥 · 2026-11-03 · 阿宁 · 怕冷 / 骑车 / 有鼻炎。
// 数字取自仓库里已发布的对比图 assets/screenshot-compare.png（96% / 体感 12.9°C / 湿度 78% /
// AQI 83 / 今天 13.2~19°C / 明天降雨 100%），三张图才对得上；该图没展示的字段（风力、明日区间、UV）
// 取的是不改变任何一句建议文案的值。
const SAMPLE_NOW = new Date(2026, 10, 3, 20, 0); // 本地 20:00：任何时区都落在 2026-11-03 晚时段（图 C 要晚版）
const SAMPLE_DATA = {
  place: '合肥',
  now: { temp: 13.8, feels: 12.9, desc: '多云', humidity: 78, uv: 2, wind: 18 },
  air: { aqi: 83, pm25: 62 },
  days: [
    { label: '今天', date: '11-03', min: 13.2, max: 19, desc: '多云', rain: 96, wind: 18, precip: 0, hours: {} },
    { label: '明天', date: '11-04', min: 9, max: 15, desc: '阴', rain: 100, wind: 24, precip: 2, hours: {} },
  ],
};
const SAMPLE_PROFILE = { city: '合肥', nickname: '阿宁', coldSensitive: true, commute: 'bike', notes: '有鼻炎' };

// 品牌名：与 lib/card.js 的 BRAND 一致（图 C 由 card.js 自己渲染，图 D 的页脚用它）。
const BRAND = '小鲸鱼关心';
const BRAND_ASCII = 'dsh-whale-care';

const pad2 = (value) => String(value).padStart(2, '0');
const SAMPLE_DAY = SAMPLE_NOW.getFullYear() + '-' + pad2(SAMPLE_NOW.getMonth() + 1) + '-' + pad2(SAMPLE_NOW.getDate());

const esc = (value) => String(value == null ? '' : value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const unescapeXml = (value) => String(value)
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'")
  .replace(/&amp;/g, '&');

// ── 一套框（质感 A） ───────────────────────────────────────────────────

const textNode = (x, y, value, attrs) => '<text x="' + x + '" y="' + y + '" ' + attrs + '>' + esc(value) + '</text>';

/**
 * 统一外框：画布四周留 PAD、四角 #F6F8FB、圆角 24、4 层阶梯投影、内外双描边、顶弧再加一道高光。
 * 只画在画布内侧，不用任何 filter。
 * @param {{ width: number, height: number, defs?: string, body: string }} job
 */
function frameSvg({ width, height, defs, body }) {
  const canvasW = width + PAD * 2;
  const canvasH = height + PAD * 2;
  const shadows = SHADOW.map((layer) => '  <rect x="' + PAD + '" y="' + (PAD + layer.dy) + '" width="' + width
    + '" height="' + height + '" rx="' + FRAME_RADIUS + '" fill="' + STROKE_COLOR + '" opacity="' + layer.opacity + '"/>');
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + canvasW + '" height="' + canvasH + '" viewBox="0 0 ' + canvasW + ' ' + canvasH + '" font-family="' + FONT + '">',
    '  <defs><clipPath id="readmeFrame"><rect x="' + PAD + '" y="' + PAD + '" width="' + width + '" height="' + height + '" rx="' + FRAME_RADIUS + '"/></clipPath>' + (defs || '') + '</defs>',
    '  <rect width="' + canvasW + '" height="' + canvasH + '" fill="' + CORNER + '"/>',
    ...shadows,
    '  <g clip-path="url(#readmeFrame)"><g transform="translate(' + PAD + ' ' + PAD + ')">',
    body,
    '  </g></g>',
    // 外描边：1px 深线，画在卡的轮廓之外一行 —— 与卡自己的收口组成「深线 + 亮线」这道棱。
    // 注意：不能压到卡的最外一行上 —— 14% 的深线落在深色卡身上 Δ≈1.6/255，等于隐身（实测）。
    '  <rect x="' + (PAD - 0.5) + '" y="' + (PAD - 0.5) + '" width="' + (width + 1) + '" height="' + (height + 1)
      + '" rx="' + (FRAME_RADIUS + 0.5) + '" fill="none" stroke="' + STROKE_COLOR + '" stroke-opacity="' + OUTER_STROKE_OPACITY + '" stroke-width="1"/>',
    '</svg>',
  ].join('\n');
}

// ── 图 C：lib/card.js 真实渲染 + 一套框 ────────────────────────────────

function weatherCardJob() {
  const raw = buildWeatherCardSvg(SAMPLE_DATA, SAMPLE_PROFILE, { now: SAMPLE_NOW });

  // card.js 已经用 BRIEF §3 的字体栈（含 Microsoft YaHei），本机与服务器都能落字，不用再换。
  const svg = raw;

  const defsMatch = svg.match(/<defs>([\s\S]*?)<\/defs>/);
  assert(defsMatch, 'card.js 输出的 <defs> 没找到，卡片结构变了');
  const bodyStart = svg.indexOf('</defs>') + '</defs>'.length;
  const body = svg.slice(bodyStart, svg.lastIndexOf('</svg>'));
  assert(!/undefined|NaN/.test(body), '天气卡出现了 undefined / NaN');
  assert(!/feGaussianBlur|feTurbulence|filter=/.test(body), '天气卡里出现了 filter，质感 A 只许纯属性');

  return {
    name: 'weather-card',
    png: 'screenshot-card.png',
    svg: frameSvg({ width: W, height: H, defs: defsMatch[1], body }),
    width: W + PAD * 2,
    height: H + PAD * 2,
    scale: 2,
    note: 'buildWeatherCardSvg() 真实渲染（质感 A）',
  };
}

// ── 图 E：每周回顾卡（lib/card-week.js 真实渲染） ──────────────────────
// 冻结样本与图 C 同一套口径：合肥 · 2026-11-18（周三）21:00 · 阿宁。
// 周卡要看的是「一个 ISO 周、两段方向」：温度往右（今天→周日）、情绪往左（周一→今天）。
const WEEK_SAMPLE_NOW = new Date(2026, 10, 18, 21, 0);
const WEEK_SAMPLE_DATA = {
  place: '合肥',
  air: { aqi: 53, pm25: 37.4 },
  days: [
    { label: '11-18', date: '11-18', min: 6, max: 13, desc: '多云', rain: 36, wind: 12, precip: 0, hours: {} },
    { label: '11-19', date: '11-19', min: 3, max: 12, desc: '多云', rain: 9, wind: 12, precip: 0, hours: {} },
    { label: '11-20', date: '11-20', min: 4, max: 14, desc: '小雨', rain: 55, wind: 12, precip: 2, hours: {} },
    { label: '11-21', date: '11-21', min: 3.1, max: 15.8, desc: '晴', rain: 0, wind: 10, precip: 0, hours: {} },
    { label: '11-22', date: '11-22', min: 4.6, max: 14.9, desc: '阴', rain: 4, wind: 10, precip: 0, hours: {} },
    { label: '11-23', date: '11-23', min: 8.3, max: 14.8, desc: '小雨', rain: 33, wind: 9, precip: 0, hours: {} },
    { label: '11-24', date: '11-24', min: 1.3, max: 12.3, desc: '阴', rain: 17, wind: 9, precip: 0, hours: {} },
  ],
};
const WEEK_SAMPLE_MOODS = [
  { date: '2026-11-16', score: 3, at: Date.parse('2026-11-16T21:00:00'), note: '' },
  { date: '2026-11-17', score: 2, at: Date.parse('2026-11-17T14:00:00'), note: '' },
  { date: '2026-11-17', score: 4, at: Date.parse('2026-11-17T22:00:00'), note: '' },
  { date: '2026-11-18', score: 2, at: Date.parse('2026-11-18T20:00:00'), note: '' },
];
const WEEK_SAMPLE_REMINDERS = [
  { id: 'readme-pill', label: '吃降压药', time: '08:00', intent: 'text', enabled: true, createdAt: Date.parse('2026-11-17T09:00:00') },
  { id: 'readme-checkup', label: '体检', time: '08:30', intent: 'text', date: '2026-11-20', enabled: true, createdAt: Date.parse('2026-11-01T09:00:00') },
];
const WEEK_SAMPLE_USAGE = { tokens: 1234567, cost: 12.5, turns: 42, from: '2026-11-16', to: '2026-11-18', source: 'readme-sample' };

function weeklyCardJob() {
  const review = buildWeeklyReview({
    data: WEEK_SAMPLE_DATA,
    moods: WEEK_SAMPLE_MOODS,
    reminders: WEEK_SAMPLE_REMINDERS,
    usage: WEEK_SAMPLE_USAGE,
    profile: SAMPLE_PROFILE,
    now: WEEK_SAMPLE_NOW,
  });
  const raw = buildWeeklyCardSvg(review, SAMPLE_PROFILE, { now: WEEK_SAMPLE_NOW, reminders: WEEK_SAMPLE_REMINDERS });
  const defsMatch = raw.match(/<defs>([\s\S]*?)<\/defs>/);
  assert(defsMatch, '周卡输出的 <defs> 没找到，卡片结构变了');
  const body = raw.slice(raw.indexOf('</defs>') + '</defs>'.length, raw.lastIndexOf('</svg>'));
  assert(!/undefined|NaN/.test(body), '周卡出现了 undefined / NaN');
  assert(!/feGaussianBlur|feTurbulence|filter=/.test(body), '周卡里出现了 filter，质感 A 只许纯属性');
  assert(body.includes('第 47 周') && body.includes('本周 Token'), '周卡冻结样本缺周号或 token 格');
  return {
    name: 'weekly-card',
    png: 'screenshot-week.png',
    svg: frameSvg({ width: W, height: H, defs: defsMatch[1], body }),
    width: W + PAD * 2,
    height: H + PAD * 2,
    scale: 2,
    note: 'buildWeeklyCardSvg() 真实渲染（ISO 周 + 双窗 + token 用量）',
  };
}

// ── 图 D：提醒时间轴（BRIEF §4.3） ─────────────────────────────────────

function reminderTimelineJob() {
  const umbrella = sanitizeReminder({
    id: 'readme-umbrella',
    label: '记得带伞',
    time: '07:00',
    intent: 'weather',
    weather: { type: 'rain', threshold: 40 },
  });
  const medicine = sanitizeReminder({ id: 'readme-medicine', label: '吃降压药', time: '08:00', intent: 'text' });

  // 到点那一刻用最新预报评估：这是 lib/reminders.js 的模板输出，不是手写文案。
  const hit = evaluateWeatherReminder(umbrella, SAMPLE_DATA);
  assert(hit.matched && hit.line, '天气类提醒没有命中，冻结快照变了');

  const rows = [
    { time: umbrella.time, text: hit.line, tag: '天气触发', accent: D.cool, tagBg: '#163547' },
    { time: medicine.time, text: medicine.label, tag: '每日定时', accent: '#FFB877', tagBg: '#2C2926' },
  ];

  const TIME_SIZE = 28;
  const BODY_SIZE = 30;
  const AXIS_X = 54;
  const TEXT_X = 86;
  const TIME_BASELINES = [146, 256];
  const BODY_GAP = 46;
  const NODE_R = 5;
  const FOOTER_BASELINE = 360;

  const nodes = [];
  rows.forEach((row, index) => {
    const timeY = TIME_BASELINES[index];
    const bodyY = timeY + BODY_GAP;
    const nodeY = timeY - 10;
    nodes.push('<circle cx="' + AXIS_X + '" cy="' + nodeY + '" r="' + NODE_R + '" fill="' + row.accent + '"/>');
    nodes.push(textNode(TEXT_X, timeY, row.time, 'font-size="' + TIME_SIZE + '" font-weight="600" fill="' + D.ink2 + '" letter-spacing="1"'));
    // 小型类型徽章：区分天气条件触发与每日固定提醒
    const tagX = TEXT_X + 94;
    nodes.push('<rect x="' + tagX + '" y="' + (timeY - 24) + '" width="88" height="28" rx="14" fill="' + row.tagBg + '"/>');
    nodes.push(textNode(tagX + 44, timeY - 5, row.tag, 'font-size="15" font-weight="600" fill="' + row.accent + '" text-anchor="middle"'));
    nodes.push(textNode(TEXT_X, bodyY, row.text, 'font-size="' + BODY_SIZE + '" fill="' + D.ink + '"'));
  });

  const axisTop = TIME_BASELINES[0] - 10;
  const axisBottom = TIME_BASELINES[TIME_BASELINES.length - 1] - 10;

  const body = [
    '    <rect width="' + D_W + '" height="' + D_H + '" fill="url(#dayBg)"/>',
    '    ' + textNode(48, 62, '今日提醒', 'font-size="24" font-weight="600" fill="' + D.ink + '"'),
    '    ' + textNode(D_W - 48, 62, '11 月 3 日 · 周二', 'font-size="20" fill="' + D.ink2 + '" text-anchor="end"'),
    '    <line x1="48" y1="86" x2="' + (D_W - 48) + '" y2="86" stroke="' + D.rule + '" stroke-width="1"/>',
    '    <line x1="' + AXIS_X + '" y1="' + axisTop + '" x2="' + AXIS_X + '" y2="' + axisBottom + '" stroke="' + D.rule + '" stroke-width="2"/>',
    ...nodes.map((node) => '    ' + node),
    '    ' + textNode(48, FOOTER_BASELINE, BRAND + ' · 示例数据 · ' + SAMPLE_DATA.place + ' · ' + SAMPLE_DAY, 'font-size="16" fill="' + D.ink2 + '"'),
    '    <line x1="0" y1="0.5" x2="' + D_W + '" y2="0.5" stroke="#FFFFFF" stroke-opacity="0.04" stroke-width="1"/>',
    '    <line x1="0" y1="' + (D_H - 0.5) + '" x2="' + D_W + '" y2="' + (D_H - 0.5) + '" stroke="#04121C" stroke-width="1"/>',
  ].join('\n');

  const defs = [
    '<linearGradient id="dayBg" x1="0" y1="0" x2="0" y2="1">',
    '  <stop offset="0" stop-color="' + D.bgTop + '"/>',
    '  <stop offset="1" stop-color="' + D.bgBottom + '"/>',
    '</linearGradient>',
  ].join('');

  return {
    name: 'reminder',
    png: 'screenshot-reminder.png',
    svg: frameSvg({ width: D_W, height: D_H, defs, body }),
    width: D_W + PAD * 2,
    height: D_H + PAD * 2,
    scale: 2,
    note: 'reminders.js 模板：evaluateWeatherReminder + 提醒内容（质感 A 框）',
  };
}

// ── 图 B：对比图（左 = 冻结快照的原始字段 / 右 = care.js 的逐字输出） ────

// 配色取 BRIEF §4.2：深底 #091520→#12283A、ink #EDF4F9 / ink2 #A9BCCA、surface #152A3B、rule #22384A；
// 右栏白卡用浅色主题的暖纸 #F6F1E8 + 深墨 #152230（同一套色，不另起）。
const B = {
  bgTop: '#091520',
  bgBottom: '#12283A',
  ink: '#EDF4F9',
  ink2: '#A9BCCA',
  surface: '#152A3B',
  rule: '#22384A',
  paper: '#F6F1E8',
  paperInk: '#152230',
  paperInk2: '#6B5F4E',
};
const CARE_MAX_EM = 26;     // 右栏一行最多多少「全角当量」（21px × 26 = 546px）
const CARE_SIZE = 21;
const CARE_LEADING = 29;

// 与 lib/card.js 同一套字宽估计（CJK/全角 1em、数字 0.56、拉丁 0.55）——折行和图里的一行一一对应。
const careCharW = (ch) => {
  const code = ch.codePointAt(0);
  if (code >= 0x2e80 && code <= 0xa4cf) return 1;
  if (code >= 0x3000 && code <= 0x303f) return 1;
  if (code >= 0xff00 && code <= 0xff60) return 1;
  if (code === 0x20) return 0.28;
  if (code >= 0x30 && code <= 0x39) return 0.56;
  if (code >= 0x21 && code <= 0x7e) return 0.55;
  return 0.6;
};

/** 把单行文本折成行：优先断在标点后，绝不把「12.9°C」「78%」这类数字+单位劈开。 */
function wrapCareParagraph(text, maxEm) {
  const chars = [...text];
  const weights = chars.map(careCharW);

  // 预先标记全角括号内部位置，避免把「（体感 12.9°C）」「（96%）」劈成两半
  const insideParens = Array.from({ length: chars.length }, () => false);
  let parenDepth = 0;
  for (let i = 0; i < chars.length; i += 1) {
    if (chars[i] === '（') parenDepth += 1;
    else if (chars[i] === '）') parenDepth = Math.max(0, parenDepth - 1);
    else if (parenDepth > 0) insideParens[i] = true;
  }

  // 能不能在第 i 个字之前断行
  const canBreak = (i) => {
    const prev = chars[i - 1];
    const next = chars[i];
    const isNum = (c) => (c >= '0' && c <= '9') || c === '.';
    if (insideParens[i] && insideParens[i - 1]) return false;
    if (prev === '（' || next === '）') return false;
    if (prev === ' ' || next === ' ') return false;
    if (prev === '°' || next === '°' || next === '%') return false;
    if (isNum(prev) && isNum(next)) return false;
    if (prev === '~' || next === '~') return false;
    if ('（「‘《'.includes(prev)) return false;
    if ('）」’。，！？、；：'.includes(next)) return false;
    return true;
  };
  // 「软断点」= 句末/分句标点之后
  const isSoft = (i) => i > 0 && '。！？，、；：'.includes(chars[i - 1]);

  const lines = [];
  let start = 0;
  while (start < chars.length) {
    let end = start;
    let width = 0;
    let soft = -1;
    let sentenceEnd = -1;
    while (end < chars.length && width + weights[end] <= maxEm) {
      width += weights[end];
      end += 1;
      if (end < chars.length && isSoft(end)) {
        soft = end;
        if ('。！？'.includes(chars[end - 1])) sentenceEnd = end;
      }
    }
    if (end >= chars.length) {
      lines.push(chars.slice(start).join(''));
      break;
    }
    let cut = -1;
    if (soft > start && soft - start >= (end - start) * 0.55) cut = soft;
    else if (sentenceEnd > start && sentenceEnd - start >= (end - start) * 0.3) cut = sentenceEnd;
    if (cut === -1) {
      for (let k = end; k > start; k -= 1) {
        if (canBreak(k) && k - start >= (end - start) * 0.5) {
          cut = k;
          break;
        }
      }
    }
    if (cut === -1) {
      // 兜底：往前找不到，就往后找第一个能断的地方（最多溢出两个字）
      let k = end;
      while (k < chars.length && !canBreak(k)) k += 1;
      cut = k;
    }
    lines.push(chars.slice(start, cut).join(''));
    start = cut;
  }
  return lines;
}

/** 按原文换行分段，逐段折行并保留空行作段落间距。 */
function wrapCare(text, maxEm) {
  const lines = [];
  for (const rawLine of String(text ?? '').split('\n')) {
    if (rawLine === '') lines.push('');
    else lines.push(...wrapCareParagraph(rawLine, maxEm));
  }
  return lines;
}

const num = (value) => (Number.isInteger(Number(value)) ? String(Number(value)) : Number(value).toFixed(1));

/** 左栏的 8 行原始字段，全部从 SAMPLE_DATA 取，不写死字符串。 */
function rawFieldRows() {
  const now = SAMPLE_DATA.now;
  const today = SAMPLE_DATA.days[0];
  const tomorrow = SAMPLE_DATA.days[1];
  return [
    ['当前温度', num(now.temp) + '°C'],
    ['体感温度', num(now.feels) + '°C'],
    ['湿度', now.humidity + '%'],
    ['空气质量', 'AQI ' + SAMPLE_DATA.air.aqi],
    ['今天区间', Math.round(today.min) + '~' + Math.round(today.max) + '°C'],
    ['降雨概率', today.rain + '%'],
    ['明天区间', Math.round(tomorrow.min) + '~' + Math.round(tomorrow.max) + '°C'],
    ['明天降雨', tomorrow.rain + '%'],
  ];
}

function profileTags(profile) {
  const tags = [];
  if (profile.coldSensitive) tags.push('怕冷');
  if (profile.heatSensitive) tags.push('怕热');
  if (profile.commute === 'bike') tags.push('骑车');
  else if (profile.commute === 'walk') tags.push('走路');
  if (profile.notes) tags.push(profile.notes);
  return tags;
}

function compareBoardSvg(lines) {
  const panelX = 64;
  const panelY = 186;
  const panelW = 460;
  const panelH = 434;
  const bubbleX = 576;
  const bubbleY = 140;
  const bubbleW = 640;
  const bubbleH = 480;
  const body = [];

  body.push('    <rect width="' + B_W + '" height="' + B_H + '" fill="url(#compareBg)"/>');
  body.push('    ' + textNode(64, 92, '同一天气，两种说法', 'font-size="44" font-weight="600" fill="' + B.ink + '"'));
  body.push('    ' + textNode(64, 134, BRAND_ASCII + ' · ' + BRAND, 'font-size="22" fill="' + B.ink2 + '"'));

  // 左：接口原始数据
  body.push('    <rect x="' + panelX + '" y="' + panelY + '" width="' + panelW + '" height="' + panelH
    + '" rx="24" fill="' + B.surface + '" stroke="' + B.rule + '" stroke-width="1"/>');
  body.push('    ' + textNode(panelX + 32, panelY + 42, '接口原始数据', 'font-size="20" font-weight="600" fill="' + B.ink2 + '"'));
  body.push('    <line x1="' + (panelX + 32) + '" y1="' + (panelY + 60) + '" x2="' + (panelX + panelW - 32) + '" y2="' + (panelY + 60) + '" stroke="' + B.rule + '" stroke-width="1"/>');
  rawFieldRows().forEach(([label, value], index) => {
    const y = panelY + 102 + index * 40;
    body.push('    ' + textNode(panelX + 32, y, label, 'font-size="21" fill="' + B.ink2 + '"'));
    body.push('    ' + textNode(panelX + panelW - 32, y, value, 'font-size="25" font-weight="600" fill="' + B.ink + '" text-anchor="end"'));
  });

  // 转换引导箭头
  body.push('    <path d="M542 390 L558 402 L542 414" fill="none" stroke="' + D.cool + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" opacity="0.65"/>');

  // 右：它说的话（暖纸卡 + 偏好胶囊）
  body.push('    <rect x="' + bubbleX + '" y="' + bubbleY + '" width="' + bubbleW + '" height="' + bubbleH
    + '" rx="28" fill="' + B.paper + '" stroke="#E4DDD0" stroke-width="1"/>');
  body.push('    ' + textNode(bubbleX + 36, bubbleY + 46, '它说的话', 'font-size="20" font-weight="600" fill="' + B.paperInk2 + '"'));

  const tags = profileTags(SAMPLE_PROFILE);
  let tagCursor = bubbleX + bubbleW - 36;
  for (let i = tags.length - 1; i >= 0; i -= 1) {
    const tag = tags[i];
    const w = Math.max(54, tag.length * 16 + 24);
    const x = tagCursor - w;
    body.push('    <rect x="' + x + '" y="' + (bubbleY + 24) + '" width="' + w + '" height="28" rx="14" fill="#EAE2D4"/>');
    body.push('    ' + textNode(x + w / 2, bubbleY + 43, tag, 'font-size="14" font-weight="600" fill="#5D5140" text-anchor="middle"'));
    tagCursor = x - 8;
  }

  let y = bubbleY + 94;
  const blankGap = Math.round(CARE_LEADING * 0.45);
  for (const line of lines) {
    if (line === '') {
      y += blankGap;
      continue;
    }
    body.push('    ' + textNode(bubbleX + 36, y, line,
      'font-size="' + CARE_SIZE + '" fill="' + B.paperInk + '" class="care-line"'));
    y += CARE_LEADING;
  }

  // 出处：这是图的内容，不是图注
  body.push('    ' + textNode(64, 682, '真实数据与真实输出：Open-Meteo · ' + SAMPLE_DATA.place + ' · ' + SAMPLE_DAY
    + ' · 偏好档「' + tags.join('、') + '」', 'font-size="19" fill="' + B.ink2 + '"'));
  body.push('    <line x1="0" y1="0.5" x2="' + B_W + '" y2="0.5" stroke="#FFFFFF" stroke-opacity="0.04" stroke-width="1"/>');
  body.push('    <line x1="0" y1="' + (B_H - 0.5) + '" x2="' + B_W + '" y2="' + (B_H - 0.5) + '" stroke="#04121C" stroke-width="1"/>');

  const defs = '<linearGradient id="compareBg" x1="0" y1="0" x2="0" y2="1">'
    + '<stop offset="0" stop-color="' + B.bgTop + '"/><stop offset="1" stop-color="' + B.bgBottom + '"/></linearGradient>';

  return {
    defs,
    body: body.join('\n'),
  };
}

function compareJob() {
  const brief = buildCareBrief(SAMPLE_DATA, SAMPLE_PROFILE, { now: SAMPLE_NOW });
  assert(brief && typeof brief === 'string' && brief.length > 40, 'care.js 没给出可用的一段话');
  assert(!/undefined|NaN/.test(brief), '关心版输出里出现 undefined / NaN');
  const lines = wrapCare(brief, CARE_MAX_EM);
  const nonEmptyLines = lines.filter((line) => line !== '');
  assert(nonEmptyLines.length > 0 && nonEmptyLines.every((line) => line.trim() === line && line.length > 0), '折行结果有首尾空格');
  assert(nonEmptyLines.join('') === brief.replace(/\n/g, ''), '折行把字弄丢了：拼回来必须与 care.js 的逐字输出相等');

  const board = compareBoardSvg(lines);
  // 回读：把 SVG 里右栏的 text 节点解析出来，必须与非空折行一条不差（这条就是「图 B 右栏 = 生成器文字」的证据）
  const parsed = [...board.body.matchAll(/<text [^>]*class="care-line"[^>]*>([^<]*)<\/text>/g)].map((m) => unescapeXml(m[1]));
  assert(parsed.length === nonEmptyLines.length && parsed.every((line, i) => line === nonEmptyLines[i]), '对比图右栏文字与生成器文字不一致');

  const framed = frameSvg({ width: B_W, height: B_H, defs: board.defs, body: board.body });
  return {
    name: 'compare',
    png: 'screenshot-compare.png',
    svg: framed,
    width: B_W + PAD * 2,
    height: B_H + PAD * 2,
    scale: 1,
    note: 'care.js 逐字输出 + 冻结快照原始字段',
    lines,
    brief,
  };
}

// ── PNG 自检（无依赖：只解第一行第一像素，用来验证圆角外侧填色） ──────────

function pngInfo(buffer) {
  assert(buffer.length > 33 && buffer.subarray(1, 4).toString('latin1') === 'PNG', '不是 PNG');
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  const bitDepth = buffer[24];
  const colorType = buffer[25];
  let firstPixel = null;
  if (bitDepth === 8 && (colorType === 2 || colorType === 6)) {
    const idat = [];
    let offset = 8;
    while (offset + 8 <= buffer.length) {
      const length = buffer.readUInt32BE(offset);
      const type = buffer.toString('latin1', offset + 4, offset + 8);
      if (type === 'IDAT') idat.push(buffer.subarray(offset + 8, offset + 8 + length));
      offset += 12 + length;
      if (type === 'IEND') break;
    }
    if (idat.length) {
      // 第一行第一个像素：左/上邻居都是 0，任何一种 filter 解码出来的都是原始字节。
      const raw = zlib.inflateSync(Buffer.concat(idat));
      firstPixel = [raw[1], raw[2], raw[3]];
    }
  }
  return { width, height, bitDepth, colorType, firstPixel };
}

const isCornerFill = (pixel) => Array.isArray(pixel) && pixel[0] === 0xf6 && pixel[1] === 0xf8 && pixel[2] === 0xfb;
const hex = (pixel) => (pixel ? '#' + pixel.map((value) => value.toString(16).padStart(2, '0')).join('') : '--');
const MAX_BYTES = 300 * 1024;

// ── 渲染 ──────────────────────────────────────────────────────────────

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate)) || null;
}

function renderPng(chrome, sourceFile, pngFile, width, height, scale, { transparent = false } = {}) {
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--force-device-scale-factor=' + scale,
    '--user-data-dir=' + path.join(os.tmpdir(), 'dsh-whale-care-chrome-profile'),
    '--window-size=' + width + ',' + height,
    '--screenshot=' + pngFile,
    pathToFileURL(sourceFile).href,
  ];
  if (transparent) args.splice(5, 0, '--default-background-color=00000000');
  if (process.platform === 'linux') args.unshift('--no-sandbox');
  execFileSync(chrome, args, { stdio: 'ignore', timeout: 90000 });
}

async function renderIconPng(chrome, tmpDir) {
  const svg = await readFile(path.join(ASSETS, 'icon.svg'), 'utf8');
  const htmlFile = path.join(tmpDir, 'icon.html');
  const pngFile = path.join(ASSETS, 'icon-180.png');
  const html = '<!doctype html><html><body style="margin:0;padding:0;background:transparent;overflow:hidden;">'
    + svg.replace('width="256" height="256"', 'width="180" height="180"')
    + '</body></html>';
  await writeFile(htmlFile, html, 'utf8');
  renderPng(chrome, htmlFile, pngFile, 180, 180, 1, { transparent: true });
  const bytes = (await readFile(pngFile)).length;
  const info = pngInfo(await readFile(pngFile));
  assert(info.width === 180 && info.height === 180, 'icon-180.png 尺寸不对：' + info.width + '×' + info.height);
  return { png: 'icon-180.png', size: info.width + '×' + info.height, bytes, note: 'assets/icon.svg 渲染' };
}

async function verifyPng(file, job) {
  const bytes = (await readFile(file)).length;
  const info = pngInfo(await readFile(file));
  assert(info.width === job.width * job.scale, job.png + ' 宽度不对：' + info.width);
  assert(info.height === job.height * job.scale, job.png + ' 高度不对：' + info.height);
  assert(info.colorType === 2, job.png + ' 不是 24 位 RGB PNG（colorType=' + info.colorType + '）');
  assert(isCornerFill(info.firstPixel), job.png + ' 四角不是 ' + CORNER + '：' + hex(info.firstPixel));
  assert(bytes <= MAX_BYTES, job.png + ' 超过 300KB：' + Math.round(bytes / 1024) + 'KB');
  return { ...info, bytes };
}

async function main() {
  const chrome = findChrome();
  assert(chrome, '找不到 Chrome；用 CHROME_PATH 指定 chrome 可执行文件');

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-whale-care-assets-'));
  await mkdir(ASSETS, { recursive: true });

  const compare = compareJob();
  // 只渲指定的一张：node scripts/render-readme-assets.mjs weekly-card
  // （已发布的三张不要随手重出 —— 换台机器/换 Chrome 版本会改字节，日卡 sha 是「渲染没动」的证据）
  const only = process.argv[2];
  const jobs = [compare, weatherCardJob(), reminderTimelineJob(), weeklyCardJob()]
    .filter((job) => !only || job.name === only);
  const rows = [];
  const hashes = [];

  for (const job of jobs) {
    const svgFile = path.join(tmpDir, job.name + '.svg');
    const pngFile = path.join(ASSETS, job.png);
    await writeFile(svgFile, job.svg, 'utf8');
    renderPng(chrome, svgFile, pngFile, job.width, job.height, job.scale);
    const info = await verifyPng(pngFile, job);
    rows.push({ png: job.png, size: info.width + '×' + info.height, bytes: info.bytes, note: job.note });
    hashes.push(job.png + '  ' + (await import('node:crypto')).createHash('sha256').update(await readFile(pngFile)).digest('hex'));
  }
  if (!only || only === 'icon') {
    const iconRow = await renderIconPng(chrome, tmpDir);
    rows.push(iconRow);
  }

  // D2：关心版不入 README；天气卡统一叫 screenshot-card.png —— 清掉阶段一留下的旧文件名。
  const stale = ['screenshot-care.png', 'screenshot-weather-card.png'];
  for (const name of stale) {
    const file = path.join(ASSETS, name);
    if (existsSync(file)) {
      await rm(file);
      console.log('删除遗留文件：assets/' + name);
    }
  }

  await rm(tmpDir, { recursive: true, force: true });

  console.log('assets/ 已更新（' + chrome + '）：');
  for (const row of rows) {
    console.log('  ' + row.png.padEnd(30) + row.size.padEnd(12) + (Math.round(row.bytes / 1024) + 'KB').padEnd(7) + row.note);
  }
  console.log('sha256：');
  for (const line of hashes) console.log('  ' + line);

  // 图 B 右栏的逐字文字：README 两版的引用块必须与这段一字不差
  console.log();
  console.log('图 B 右栏逐字（README 引用块必须与它逐字相同）：');
  console.log('CARE_LINES=' + JSON.stringify(compare.lines));
}

main().catch((error) => {
  console.error(error && error.message ? error.message : error);
  process.exit(1);
});
