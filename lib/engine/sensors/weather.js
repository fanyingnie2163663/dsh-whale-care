// 天气传感器：把一份 fetchWeather 的结果折成若干条「信号」。
// 信号只描述事实与影响，不负责措辞——说什么、怎么说归 voice/。
//
// Signal = { topic, weight, confidence, text, hint }
//   weight     0–100，这件事今天对这个人的影响有多大
//   confidence 0–1，数据有多可靠（预报比实况低一点）

import { windLevel } from '../../weather.js';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const dayOf = (data, i) => (Array.isArray(data?.days) ? data.days[i] : null);

function rainSignal(today, profile) {
  const desc = String(today?.desc ?? '');
  const snowy = /雪/.test(desc);
  const rain = num(today?.rain);
  if (!snowy && (rain === null || rain < 40)) return null;
  if (snowy) {
    const probText = rain !== null ? `（降水概率 ${rain}%）` : '';
    const hint = profile?.commute === 'bike' ? '路面易滑，能改公交更好'
      : profile?.commute === 'drive' ? '雪天路滑，开车慢点'
        : '路面易滑，穿防滑鞋';
    return {
      topic: 'rain',
      weight: clamp(rain !== null ? 55 + rain * 0.3 : 78, 0, 95),
      confidence: 0.8,
      text: `今天${desc}${probText}`,
      hint,
    };
  }
  let hint = '带伞';
  if (profile?.hasUmbrella === false) hint = '记得塞把伞进包里';
  else if (profile?.commute === 'bike') hint = '带伞，骑车路滑慢点';
  else if (profile?.commute === 'drive') hint = '雨天开车慢点';
  else if (profile?.commute === 'walk') hint = '带伞，留神积水';
  return {
    topic: 'rain',
    weight: clamp(55 + rain * 0.3, 0, 95),
    confidence: 0.8,
    text: `今天降雨概率 ${rain}%`,
    hint,
  };
}

function dropSignal(today, tomorrow, profile) {
  const a = num(today?.max);
  const b = num(tomorrow?.max);
  if (a === null || b === null) return null;
  const drop = a - b;
  const limit = profile?.coldSensitive === true ? 3 : 4;
  if (drop < limit) return null;
  return {
    topic: 'temp-drop',
    weight: clamp(50 + drop * 2, 0, 90),
    confidence: 0.75,
    text: `明天最高 ${b}°C，比今天低 ${Math.round(drop)}°C`,
    hint: profile?.coldSensitive === true ? '你怕冷，明天多添一件' : '加件外套',
  };
}

function swingSignal(today) {
  const min = num(today?.min);
  const max = num(today?.max);
  if (min === null || max === null) return null;
  const swing = max - min;
  if (swing < 10) return null;
  return {
    topic: 'swing',
    weight: clamp(35 + swing, 0, 80),
    confidence: 0.7,
    text: `今天 ${min}~${max}°C，早晚温差 ${Math.round(swing)}°C`,
    hint: '早晚加一件',
  };
}

function windSignal(today, profile) {
  const wind = num(today?.wind);
  if (wind === null || wind < 30) return null;
  const rounded = Math.round(wind);
  const wl = windLevel(rounded);
  const minTemp = num(today?.min);
  const coldLimit = profile?.coldSensitive === true ? 14 : 12;
  const isCold = minTemp !== null && minTemp <= coldLimit;
  const hint = profile?.commute === 'bike' ? '风大，逆风骑车别硬撑'
    : profile?.commute === 'drive' ? '风大，注意横风'
      : (isCold ? '风大，围巾戴上' : '风大，出门注意防风');
  return {
    topic: 'wind',
    weight: clamp(30 + wind * 0.6, 0, 80),
    confidence: 0.7,
    text: wl ? `今天 ${wl.label}风（${rounded}km/h）` : `今天风力 ${rounded} km/h`,
    hint,
  };
}

function fogSignal(data, today, profile) {
  const vis = num(data?.now?.visibility);
  const lowVis = vis !== null && vis > 0 && vis <= 2;
  const desc = String(data?.now?.desc ?? today?.desc ?? '');
  if (!lowVis && !/雾/.test(desc)) return null;
  return {
    topic: 'fog',
    weight: 72,
    confidence: 0.8,
    text: lowVis ? `能见度约 ${vis}km` : '今天有雾',
    hint: profile?.commute === 'drive' ? '开车开雾灯、慢点开' : '出门留意路况',
  };
}

function airSignal(data, profile) {
  const aqi = num(data?.air?.aqi);
  if (aqi === null) return null;
  const sensitive = Boolean(profile?.notes && /鼻|咽|哮喘|过敏/.test(profile.notes));
  if (aqi < (sensitive ? 41 : 61)) return null;
  return {
    topic: 'aqi',
    weight: clamp(55 + (aqi - 40) * 0.5, 55, 95),
    confidence: 0.85,
    text: `空气质量指数 ${aqi}`,
    hint: aqi >= 81 ? '空气很差，尽量少在户外待，出门戴口罩' : (sensitive ? '你鼻子敏感，出门戴口罩' : '出门戴口罩'),
  };
}

function heatSignal(today, profile) {
  const max = num(today?.max);
  if (max === null) return null;
  const limit = profile?.heatSensitive === true ? 30 : 33;
  if (max < limit) return null;
  return {
    topic: 'heat',
    weight: clamp(45 + (max - limit) * 3, 0, 85),
    confidence: 0.8,
    text: `今天最高 ${max}°C`,
    hint: '多喝水，别在正午晒着',
  };
}

function coldSignal(today, profile) {
  const min = num(today?.min);
  if (min === null) return null;
  const limit = profile?.coldSensitive === true ? 6 : 2;
  if (min > limit) return null;
  return {
    topic: 'cold',
    weight: clamp(50 + (limit - min) * 4, 0, 90),
    confidence: 0.8,
    text: `今天最低 ${min}°C`,
    hint: '羽绒服可以拿出来了',
  };
}

function drySignal(data) {
  const humidity = num(data?.now?.humidity);
  if (humidity === null || humidity > 30) return null;
  return {
    topic: 'dry',
    weight: 30,
    confidence: 0.6,
    text: `湿度只有 ${humidity}%`,
    hint: '多喝水，注意静电',
  };
}

/** 把天气数据折成信号；没有数据的项直接跳过，不编。 */
export function collectWeatherSignals(data = {}, profile = {}, { now = new Date() } = {}) {
  void now;
  const today = dayOf(data, 0);
  const tomorrow = dayOf(data, 1);
  return [
    rainSignal(today, profile),
    dropSignal(today, tomorrow, profile),
    coldSignal(today, profile),
    heatSignal(today, profile),
    airSignal(data, profile),
    fogSignal(data, today, profile),
    swingSignal(today),
    windSignal(today, profile),
    drySignal(data),
  ].filter(Boolean);
}
