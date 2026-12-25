// 说话层：把判断层选中的信号，说成一段像人的话。
// 只做措辞，不做判断：说什么、谁排前面由 sensors/ 与 judge/ 决定。
// 没有信号就返回空串——绝不无话找话。

import { aqiLabel, windLevel } from '../weather.js';
import { festivalLine, festivalOf } from '../festivals.js';

const COMMUTE_TEXT = { walk: '步行', bike: '骑车', transit: '公交地铁', drive: '开车', none: '基本不出门' };

/** 出行方式的中文说法。 */
export function commuteText(commute) {
  return COMMUTE_TEXT[commute] || commute;
}

// 穿衣建议：按温度带给一句话。参考天气预报里的"穿衣指数"——
// 白天按最高温挑衣服，早晚按最低温提醒加一件；怕冷的人整体下调 2°C，怕热的上调 2°C。
const OUTFIT_BANDS = [
  { min: 28, day: '短袖短裤', night: '晚上也不凉，短袖就行' },
  { min: 24, day: '短袖或薄长袖', night: '晚上备件薄外套' },
  { min: 20, day: '长袖衬衫或薄卫衣', night: '早晚加件薄外套' },
  { min: 16, day: '薄外套配长袖', night: '早晚套件外套或风衣' },
  { min: 12, day: '夹克或风衣', night: '早晚加件夹克或毛衣' },
  { min: 8, day: '厚外套加毛衣', night: '早晚换厚外套' },
  { min: 4, day: '棉服或薄羽绒', night: '早晚棉服，围巾戴上' },
  { min: -Infinity, day: '羽绒服', night: '早晚羽绒服，围巾手套都别省' },
];

/** 按温度（和怕冷怕热偏好）取穿衣建议；白天用最高温、早晚用最低温。 */
export function outfitFor(temp, profile = {}) {
  const t = Number(temp);
  if (!Number.isFinite(t)) return { day: '外套', night: '出门前再看一眼温度' };
  const adjusted = t - (profile.coldSensitive === true ? 2 : 0) + (profile.heatSensitive === true ? 2 : 0);
  for (const band of OUTFIT_BANDS) {
    if (adjusted >= band.min) return band;
  }
  return OUTFIT_BANDS[OUTFIT_BANDS.length - 1];
}

function nameOf(profile = {}) {
  const nickname = typeof profile.nickname === 'string' ? profile.nickname.trim() : '';
  return nickname ? nickname + '，' : '';
}

function greetingOf(hour) {
  if (hour < 5) return '这么晚还没睡';
  if (hour < 11) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  if (hour < 23) return '晚上好';
  return '夜深了';
}

const hourText = (h) => `${Math.max(0, Math.min(23, Math.round(h)))} 点`;

function validDateOf(now) {
  return now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
}

function daySeed(now) {
  const d = validDateOf(now);
  return d.getFullYear() * 372 + (d.getMonth() + 1) * 31 + d.getDate();
}

function pickLine(list, seed) {
  return list[Math.abs(seed) % list.length];
}

/**
 * 结合时段、星期、天气与出行习惯的口语化收尾；按日期确定性轮换，不随机抖动。
 * @param {{frame?: any, profile?: any, signals?: any[], allSignals?: any[]|null, now?: Date}} [input]
 */
function closingOf({ frame = {}, profile = {}, signals = [], allSignals = null, now = new Date() } = {}) {
  const validNow = validDateOf(now);
  const seed = daySeed(validNow);
  const hour = frame?.hour ?? validNow.getHours();
  const dow = validNow.getDay();
  const isWeekend = dow === 0 || dow === 6;
  const isFriday = dow === 5;
  const commute = profile?.commute || '';
  const goesOut = commute !== '' && commute !== 'none';

  // 基于未抑制前的完整信号（或退回已选信号）判断天气风险，避免被预警吸收后误判「好天气」
  const list = Array.isArray(allSignals) ? allSignals : (Array.isArray(signals) ? signals : []);
  const topics = new Set(list.map((s) => s?.topic).filter(Boolean));
  const hasWeather = frame?.cur?.temp != null || Boolean(frame?.hasRange);
  const curDesc = String(frame?.cur?.desc ?? frame?.today?.desc ?? '');
  const hasSnow = list.some((s) => s?.topic === 'rain' && s?.params?.snow) || /雪/.test(curDesc);
  const hasRain = !hasSnow && (topics.has('rain') || topics.has('rain-peak') || (frame?.today?.rain != null && frame.today.rain >= 40) || /雨/.test(curDesc));
  const hasBadAir = topics.has('aqi') || (frame?.air?.aqi != null && frame.air.aqi >= 61);
  const hasHeat = topics.has('heat') || (frame?.today?.max != null && frame.today.max >= 32);
  const hasTomorrowDrop = topics.has('temp-drop') && Boolean(frame?.tomorrow);
  const hasColdNow = !hasTomorrowDrop && (topics.has('cold') || (frame?.hoursDay?.min != null && frame.hoursDay.min <= 6));
  const hasWind = topics.has('wind')
    || (frame?.cur?.wind != null && frame.cur.wind >= 30)
    || (frame?.today?.wind != null && frame.today.wind >= 30);
  const hasFog = topics.has('fog')
    || (frame?.cur?.visibility != null && frame.cur.visibility > 0 && frame.cur.visibility <= 2)
    || /雾/.test(curDesc);
  const isNiceDay = hasWeather && !hasRain && !hasSnow && !hasBadAir && !hasHeat && !hasFog && !hasWind
    && /晴|多云/.test(curDesc)
    && (frame?.today?.max == null || (frame.today.max >= 15 && frame.today.max <= 27));

  if (hour < 5) {
    return pickLine(['快躺下吧，这会儿别刷了。', '别硬撑了，赶紧睡吧。', '这点了还不睡，先闭眼眯会儿。'], seed);
  }
  if (hour >= 23) {
    return pickLine(['不早了，早点歇着。', '该睡啦，有啥明天再说。', '快去睡吧，别刷太晚。'], seed);
  }
  if (hour >= 18) {
    if (hasWeather && hasTomorrowDrop) {
      return pickLine(['明早会冷不少，今晚被子盖严实点。', '明天变凉了，今晚趁早钻被窝。', '天冷下来了，今晚泡个热水脚再睡。'], seed);
    }
    if (hasWeather && hasColdNow) {
      return pickLine(['今晚挺冷的，被子盖严实点。', '夜里凉，今晚趁早钻被窝。', '天挺冷的，今晚泡个热水脚再睡。'], seed);
    }
    if (isFriday) {
      return pickLine(['熬完这周了，今晚好好放松下。', '周五晚上，吃点好的犒劳下自己。', '终于到周末了，今晚松快点。'], seed);
    }
    if (isWeekend) {
      return pickLine(['周末晚上别赶，慢慢歇着。', '今晚踏实歇会儿，养足精神。', '周末晚上就图个松快，早点歇。'], seed);
    }
    return pickLine(['忙活一天了，今晚松快点。', '晚上别太累着，该歇就歇。', '歇会儿吧，剩下的明天再说。'], seed);
  }

  // 白天时段（5 <= hour < 18）：先照看确定要出门的通勤场景，再看周末与当天天气
  if (goesOut) {
    if (hasSnow) {
      return pickLine(
        commute === 'bike' || commute === 'drive'
          ? ['早几分钟出门，省得路上赶。', '不差那几分钟，稳稳当当到就行。', '带齐东西再出门，别落下了。']
          : ['雪天路滑，出门慢点。', '早几分钟出门，省得路上赶。', '路面滑，路上留神脚下。'],
        seed,
      );
    }
    if (hasRain) {
      return pickLine(
        commute === 'bike' || commute === 'drive'
          ? ['早几分钟出门，省得路上赶。', '带齐东西再出门，别落下了。', '不差那几分钟，稳稳当当到就行。']
          : ['雨天路滑，出门慢点。', '早几分钟出门，省得路上赶。', '外头下雨，出门慢点不着急。'],
        seed,
      );
    }
    if (hasFog || hasWind) {
      return pickLine(['外头天气折腾，路上慢点。', '出门留神点，路上不着急。', '路上慢点，稳着来就行。'], seed);
    }
    if (!isWeekend && hour < 11) {
      return pickLine(['出门别落东西，路上慢点。', '收拾利索再出门，慢点走。', '不着急，一路顺顺当当的。'], seed);
    }
  }

  if (isWeekend) {
    if (hasWeather && (hasRain || hasSnow || hasWind || hasFog || hasBadAir)) {
      return pickLine(['周末外头天气折腾，能窝家里就歇着吧。', '周末别赶，在家松快待着挺好。', '外头不太利索，周末就踏实宅着吧。'], seed);
    }
    if (isNiceDay) {
      return pickLine(['周末天不错，有空出去晒晒太阳。', '难得周末好天气，出去溜达溜达挺舒服。', '周末天挺好，别光闷屋里，出去透透气。'], seed);
    }
    return pickLine(['周末别赶，好好歇着。', '周末松快点，想干嘛干嘛。', '难得周末，睡够吃好再说。'], seed);
  }

  if (hasWeather) {
    if (hasHeat) {
      return pickLine(['这天太晒了，能待屋里就别往外跑。', '天热耗神，少晒着点，悠着来。', '热天容易犯困，有空眯一会儿。'], seed);
    }
    if (hasBadAir) {
      return pickLine(['外头空气一般，没事少在外面晃。', '今天空气差点意思，待屋里更舒服。', '外头灰蒙蒙的，没事就少出去转。'], seed);
    }
    if (hasRain || hasSnow || hasWind || hasFog) {
      return pickLine(['外头天气折腾，没事就少往外跑。', '今天天气不太利索，不急的事慢慢来。', '外头不算消停，待屋里挺好。'], seed);
    }
    if (isNiceDay) {
      return pickLine(['天挺好，有空出去走走。', '今天天气难得舒服，出去透透气不错。', '外头阳光挺好，顺路晒晒太阳。'], seed);
    }
    if (hasTomorrowDrop) {
      return pickLine(['天转凉了，先垫口热乎的再忙。', '这两天变凉，穿暖和点省得着凉。', '天冷容易犯懒，慢慢来不着急。'], seed);
    }
    if (hasColdNow) {
      return pickLine(['天挺冷的，先垫口热乎的再忙。', '外头冷，穿暖和点省得着凉。', '天冷容易犯懒，慢慢来不着急。'], seed);
    }
  }

  if (isFriday) {
    return pickLine(['熬过今天就是周末了，稳住。', '周五了，撑完今天好好歇。', '今天周五，忙完这茬就能松口气了。'], seed);
  }
  if (hour < 11) {
    return pickLine(['先垫口热乎的，今天慢慢来。', '醒醒神，今天顺顺当当的。', '先吃口早饭再忙，不着急。'], seed);
  }
  if (hour < 14) {
    return pickLine(['到饭点了，先去吃口热的。', '歇歇手，午饭别凑合。', '吃完午饭有空眯十来分钟。'], seed);
  }
  return pickLine(['下午容易犯困，起来晃两步。', '歇口气，剩下这点活儿不急。', '快撑到傍晚了，别太拼。'], seed);
}

function sentenceOf(signal) {
  const text = typeof signal?.text === 'string' ? signal.text.trim() : '';
  const hint = typeof signal?.hint === 'string' ? signal.hint.trim() : '';
  if (!text) return '';
  return hint ? text + '，' + hint : text;
}

/**
 * 短版：care_brief 用。把信号说成一句，提醒跟在后面。
 * @param {{signals?: Array, profile?: object, extras?: Array<{time?:string,label?:string}>, now?: Date}} [input]
 * @returns {string} 一段可以直接发给用户的话；没有可说的返回 ''
 */
export function renderBrief({ signals = [], profile = {}, extras = [], now = new Date() } = {}) {
  void now;
  const said = (Array.isArray(signals) ? signals : []).map(sentenceOf).filter(Boolean);
  const extra = (Array.isArray(extras) ? extras : [])
    .filter((e) => e && e.label)
    .map((e) => (e.time ? e.time + ' ' : '') + e.label);
  const body = said.join('；');
  const tail = extra.length ? '另外：' + extra.join('；') : '';
  const parts = [body, tail].filter(Boolean);
  if (!parts.length) return '';
  return nameOf(profile) + parts.join('。') + '。';
}

// ── 全量：weather_care 用（原 care.js 的整段关心）──────────────────────
// 结构句（开场 / 温度区间 + 穿衣 / 节日 / 提醒 / 明日预告 / 收尾）由上下文直接说，
// 提醒类的短句由 judge 选出的信号按 topic 渲染，按「当下 → 今天 → 明天 → 提醒 → 收尾」分段。

/** @param {any} frame @param {any} profile */
function greetingLine(frame, profile) {
  const { hour = 0 } = frame ?? {};
  const name = profile.nickname ? `${profile.nickname}，` : '';
  return `${name}${greetingOf(hour)}。`;
}

/** @param {any} frame */
function currentWeatherLine(frame) {
  const { place = '你那边', cur = {}, air = null, today = null, hasRange = false } = frame ?? {};
  if (cur.temp != null) {
    let line = `${place}现在 ${cur.temp}°C`;
    // 体感一直给：和实测温度差得多时，读者才知道"为什么感觉不一样"
    if (cur.feels != null && Number.isFinite(Number(cur.feels))) line += `（体感 ${cur.feels}°C）`;
    if (cur.desc) line += `，${cur.desc}`;
    if (cur.humidity != null) line += `，湿度 ${cur.humidity}%`;
    // 空气差的时候留给下面的提醒去说，开场只说好的情况，避免同一句里重复
    if (air && air.aqi != null && air.aqi <= 40) line += `，空气${aqiLabel(air.aqi)?.level ?? '不错'}`;
    return line + '。';
  }
  if (!hasRange && today && today.min != null && today.max != null) {
    // 没有实时数据且没有区间句时才在开场补报区间，避免与下面重复
    return `${place}今天 ${today.min}~${today.max}°C。`;
  }
  return '';
}

// 一天里温度不是固定的，但分时段数字（9/15/21 点）和"全天温差"是两个口径，
// 混在一句里会读成「早上 19°C，下午 24°C，一天差 10°C」——19 到 24 只有 5 度。
// 所以只给"区间 + 温差（+ 傍晚融合明日升降温）"，再接一句按温度带查出来的穿衣建议。
/** @param {any} frame @param {any} profile @param {{deltaSignal?: any, includePlace?: boolean}} [opts] */
function rangeLines(frame, profile, { deltaSignal = null, includePlace = false } = {}) {
  if (!frame.hasRange) return [];
  const { place = '你那边', hoursDay, hoursDayLabel, swing } = frame;
  const dayWear = outfitFor(hoursDay.max, profile).day;
  const nightWear = outfitFor(hoursDay.min, profile).night;
  let rangeLine = `${includePlace ? place : ''}${hoursDayLabel} ${hoursDay.min}~${hoursDay.max}°C`;
  if (swing >= 8) rangeLine += `，温差 ${Math.round(swing)}°C`;
  if (deltaSignal?.topic === 'temp-drop') {
    const p = deltaSignal.params ?? {};
    rangeLine += `，比今天低 ${Math.round(p.drop)}°C`;
    if (p.coldSensitive) rangeLine += '（你怕冷，外套和长裤都别省）';
  } else if (deltaSignal?.topic === 'temp-rise') {
    const p = deltaSignal.params ?? {};
    rangeLine += `，比今天暖 ${Math.round(p.rise)}°C`;
  }
  rangeLine += '。';
  const outfitLine = `白天穿${dayWear}，${nightWear}。`;
  return [rangeLine, outfitLine];
}

// 今天要记得的事（提醒引擎的预告；最多列 3 条，免得一条消息变成清单）
function remindersSentence(reminders) {
  const list = Array.isArray(reminders) ? reminders.filter(Boolean) : [];
  if (!list.length) return '';
  const parts = list.slice(0, 3).map((r) => {
    if (typeof r === 'string') return r.trim();
    const label = String(r.label ?? r.text ?? '').trim();
    const time = String(r.time ?? '').trim();
    return [time, label].filter(Boolean).join(' ');
  }).filter(Boolean);
  if (!parts.length) return '';
  const more = list.length > 3 ? `等 ${list.length} 条` : '';
  return `今天要记得：${parts.join('；')}${more}。`;
}

// 晚上多给一句明天的预告（温度区间上面已经说过，这里不重复）
function tomorrowPreview(hour, tomorrow) {
  if (!(hour >= 18 && tomorrow)) return '';
  if (!tomorrow.desc && !(tomorrow.rain >= 40)) return '';
  const isSnow = /雪/.test(String(tomorrow.desc ?? ''));
  let preview = tomorrow.desc ? `明天${tomorrow.desc}` : '明天';
  if (tomorrow.rain >= 40) {
    preview += isSnow
      ? `${tomorrow.desc ? '，' : ''}降水概率 ${tomorrow.rain}%，出门留神防滑并带伞`
      : `${tomorrow.desc ? '，' : ''}降雨概率 ${tomorrow.rain}%，伞先放门口`;
  }
  return preview + '。';
}

/** 一个信号说成一句话；topic 由 sensors 决定，措辞只在这里。 */
function renderSignal(signal, { outfitHasScarf = false } = {}) {
  const p = signal.params ?? {};
  switch (signal.topic) {
    case 'temp-drop': {
      const coldTip = p.coldSensitive
        ? '你怕冷，明天外套和长裤都别省'
        : (p.tomorrowMax != null && p.tomorrowMax <= 10 ? '提前把厚衣服备好' : '提前把外套备好');
      return `明天会降温，最高只有 ${p.tomorrowMax}°C（比今天低 ${Math.round(p.drop)}°C），${coldTip}。`;
    }
    case 'temp-rise':
      return `明天会回暖，最高升到 ${p.tomorrowMax}°C（比今天暖 ${Math.round(p.rise)}°C），明天可以穿轻便些。`;
    case 'cold':
      return `${p.evening ? '今晚' : '今天'}最低 ${p.min}°C，${p.evening ? '夜里凉，回去加一件' : '早晚凉，出门加一件'}。`;
    case 'swing':
      return `今天早晚温差 ${Math.round(p.swing)}°C，${p.hour < 12 ? '早上出门套件外套' : '晚上回去加件外套'}。`;
    case 'rain': {
      const dayWord = p.evening ? '今晚' : '今天';
      const prob = p.rain != null ? '（' + p.rain + '%）' : '';
      if (p.snow) {
        if (p.commute === 'bike') return `${dayWord}有雪${prob}，路面容易滑，穿防滑鞋；骑车能改公交地铁更好。`;
        if (p.commute === 'drive') return `${dayWord}有雪${prob}，路面容易滑，穿防滑鞋；开车慢点、提前留出车距。`;
        if (p.commute === 'walk') return `${dayWord}有雪${prob}，路面容易滑，穿防滑鞋；走路留神脚下结冰。`;
        if (p.commute === 'transit') return `${dayWord}有雪${prob}，路面容易滑，穿防滑鞋；早点出门，等车注意保暖。`;
        return `${dayWord}有雪${prob}，路面容易滑，出门穿防滑鞋。`;
      }
      const rainWord = p.certain === false ? '可能下雨' : '有雨';
      let text;
      if (p.hasUmbrella === false) text = `${dayWord}${rainWord}${prob}，你平时老忘带伞，记得塞包里。`;
      else if (p.hasUmbrella === true) text = `${dayWord}${rainWord}${prob}，伞带着就行。`;
      else text = `${dayWord}${rainWord}${prob}，出门带把伞。`;
      if (p.peak && p.peak.prob > (p.rain ?? 0)) {
        text += `${hourText(p.peak.hour)}前后概率最高 ${p.peak.prob}%，那个时段尽量别在外面。`;
      } else if (p.peak) {
        text += `${hourText(p.peak.hour)}前后降雨概率 ${p.peak.prob}%。`;
      }
      if (p.commute === 'bike') text += '骑车路滑，慢一点。';
      else if (p.commute === 'walk') text += '路上积水，绕着走。';
      else if (p.commute === 'drive') text += '雨天路滑视线差，开车慢点、拉大车距。';
      else if (p.commute === 'transit') text += '下雨早点出门，等车打伞注意别湿鞋。';
      return text;
    }
    case 'rain-peak':
      return `${p.evening ? '今晚' : '今天'}${hourText(p.peak.hour)}前后降雨概率 ${p.peak.prob}%，这个时段出门带把伞。`;
    case 'fog': {
      const lead = p.visibility ? `能见度约 ${p.visibility}km` : '今天有雾';
      const tip = p.commute === 'drive' ? '开车开雾灯、拉大车距'
        : p.commute === 'bike' ? '骑车开灯慢一点' : '出门留意路况';
      return `${lead}，${tip}。`;
    }
    case 'wind': {
      const speed = Math.round(p.windMax);
      const wl = windLevel(speed);
      const windText = wl ? `${wl.label}（${speed}km/h）` : `${speed}km/h`;
      const prefix = p.dayScope === 'tomorrow'
        ? '明天风有'
        : p.dayScope === 'later'
          ? `${p.dayLabel || '后天'}风有`
          : (p.evening ? '今晚风有' : '风有');
      const coldLimit = p.coldSensitive ? 14 : 12;
      const isCold = p.refTemp != null && Number.isFinite(Number(p.refTemp)) && Number(p.refTemp) <= coldLimit;
      const bodyTip = isCold && !outfitHasScarf ? '围巾戴上，别让脖子灌风' : '出门注意防风';
      let text = `${prefix} ${windText}，${bodyTip}。`;
      if (p.commute === 'bike') text += '逆风别硬撑，能推一段就推一段。';
      else if (p.commute === 'drive') text += '高架和桥面注意横风，扶稳方向盘。';
      else if (p.commute === 'transit') text += '等车找个背风的地方站。';
      return text;
    }
    case 'heat': {
      let text = `今天最高 ${p.max}°C，多喝水${p.heatSensitive ? '，你怕热，正午尽量别在外面' : '，中午尽量待阴凉处'}。`;
      if (p.commute === 'transit') text += '等车尽量站阴凉处。';
      else if (p.commute === 'bike') text += '骑车注意防晒。';
      return text;
    }
    case 'aqi': {
      const mask = p.sensitive
        ? (p.evening ? '你鼻子敏感，明天口罩戴好' : '你鼻子敏感，口罩戴好')
        : (p.evening ? '明天出门戴口罩' : '出门戴口罩');
      return `空气${aqiLabel(p.aqi)?.level ?? '较差'}（AQI ${p.aqi}），${mask}。`;
    }
    case 'uv':
      return `紫外线指数 ${p.uv}，防晒别偷懒。`;
    case 'humid-high':
      return `湿度 ${p.humidity}%，有点闷，记得通风。`;
    case 'humid-low':
      return `湿度只有 ${p.humidity}%，空气干，多喝水、抹点润唇膏。`;
    default:
      return '';
  }
}

function formatSection(headerLines = [], noteLines = []) {
  const headers = headerLines.filter(Boolean);
  const notes = noteLines.filter(Boolean);
  if (!headers.length && !notes.length) return '';
  if (headers.length) return [...headers, ...notes.map((n) => `· ${n}`)].join('\n');
  return notes.length === 1 ? notes[0] : notes.map((n) => `· ${n}`).join('\n');
}

/**
 * 全量关心：按「开场实况 → 今天/今晚 → 明天 → 日程提醒 → 收尾」分段排版。
 *
 * @param {{frame?: any, profile?: any, now?: Date, reminders?: any, festival?: any, signals?: any[], allSignals?: any[]|null}} [input]
 *   frame: careFrame() 的结果（时段、今天/明天、是否已说过温差都在里面）
 *   signals: judge() 选中的信号，说哪几条由它决定
 *   allSignals: 过滤/裁剪前的全部原始信号（供收尾判别真实天气风险）
 * @returns {string} 一段分层清晰、可直接发给用户的话
 */
export function renderCareBrief({ frame = {}, profile = {}, now = new Date(), reminders = null, festival = undefined, signals = [], allSignals = null } = {}) {
  const { hour = 0, tomorrow = null, cur = {}, evening = false, hasRange = false, hoursDay = null } = frame;
  const openingLines = [greetingLine(frame, profile)];

  // 节日 / 节气：给这一天一个由头，也提醒该做的事（可被调用方关掉）
  const fest = festival === false ? null : (festival ?? festivalOf(now));
  const festText = festivalLine(fest);
  if (festText) openingLines.push(festText);

  const curLine = currentWeatherLine(frame);
  if (curLine) openingLines.push(curLine);

  const rangeNightWear = hasRange ? outfitFor(hoursDay.min, profile).night : '';
  const rangeHasScarf = /围巾/.test(rangeNightWear);
  const eveningTomorrowRange = Boolean(evening && hasRange && hoursDay === tomorrow);

  /** @type {any[]} */
  const todaySignals = [];
  /** @type {any[]} */
  const tomorrowSignals = [];
  /** @type {any} */
  let eveningDelta = null;

  for (const item of Array.isArray(signals) ? signals : []) {
    if (!item || !item.topic) continue;
    if (item.topic === 'temp-drop' || item.topic === 'temp-rise') {
      if (eveningTomorrowRange) eveningDelta = item;
      else tomorrowSignals.push(item);
    } else if (item.topic === 'wind') {
      if (item.params?.dayScope && item.params.dayScope !== 'today') tomorrowSignals.push(item);
      else todaySignals.push(item);
    } else if (item.topic === 'aqi') {
      if (evening) tomorrowSignals.push(item);
      else todaySignals.push(item);
    } else {
      todaySignals.push(item);
    }
  }

  const middleBlocks = [];
  const includePlaceInRange = cur.temp == null;

  if (eveningTomorrowRange) {
    const tonightBlock = formatSection(
      [],
      todaySignals.map((s) => renderSignal(s, { outfitHasScarf: false })),
    );
    if (tonightBlock) middleBlocks.push(tonightBlock);

    const tomorrowBlock = formatSection(
      rangeLines(frame, profile, { deltaSignal: eveningDelta, includePlace: includePlaceInRange }),
      [
        tomorrowPreview(hour, tomorrow),
        ...tomorrowSignals.map((s) => renderSignal(s, { outfitHasScarf: rangeHasScarf })),
      ],
    );
    if (tomorrowBlock) middleBlocks.push(tomorrowBlock);
  } else {
    const todayBlock = formatSection(
      rangeLines(frame, profile, { includePlace: includePlaceInRange }),
      todaySignals.map((s) => renderSignal(s, { outfitHasScarf: rangeHasScarf })),
    );
    if (todayBlock) middleBlocks.push(todayBlock);

    const tomorrowBlock = formatSection(
      [],
      [
        tomorrowPreview(hour, tomorrow),
        ...tomorrowSignals.map((s) => renderSignal(s, { outfitHasScarf: false })),
      ],
    );
    if (tomorrowBlock) middleBlocks.push(tomorrowBlock);
  }

  const rem = remindersSentence(reminders);
  if (rem) middleBlocks.push(rem);

  const closing = closingOf({ frame, profile, signals, allSignals, now });
  if (middleBlocks.length === 0 && openingLines.length === 1) {
    return `${openingLines[0]}${closing}`;
  }
  return [openingLines.join('\n'), ...middleBlocks, closing].join('\n\n');
}
