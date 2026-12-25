// 用户偏好档案：让"关心"能落到具体的人，而不是对所有人说同样的话。
// 存储位置：$DSH_HOME/whale-weather/profile.json（默认 ~/.dsh/whale-weather/profile.json）。

import path from 'node:path';
import os from 'node:os';
import { readJson, withFileLock, writeJson } from './store.js';
import { cleanImpressionText, loadUserContext, hintsFromContext, mergeHints } from './user-context.js';
import { coordsOf, formatCoords } from './geo.js';

const FIELDS = {
  city: 'string',          // 默认城市
  lat: 'number',           // 纬度（十进制度，-90~90）；和 lon 成对才生效
  lon: 'number',           // 经度（十进制度，-180~180）
  travelCity: 'string',    // 出差/临时所在城市（配合 travelUntil）
  travelUntil: 'string',   // 临时城市用到哪天（YYYY-MM-DD，含当天）
  nickname: 'string',      // 希望被怎么称呼
  coldSensitive: 'boolean',// 怕冷：降温阈值更敏感
  heatSensitive: 'boolean',// 怕热：高温提醒更早
  commute: 'string',       // walk | bike | transit | drive | none
  hasUmbrella: 'boolean',  // 有没有随身伞
  notes: 'string',         // 自由备注，如「有鼻炎」「带娃」
  dailyCare: 'boolean',    // 每天早晨主动关心的开关（默认开）
  careTime: 'string',      // 每天几点发关心（HH:MM）；不设 = 跟着作息自适应
  updatedAt: 'number'
};

export function profilePath() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(home, 'whale-weather', 'profile.json');
}

const pad2 = (n) => String(n).padStart(2, '0');

/** 本地日期 'YYYY-MM-DD'。 */
export function dateKey(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** 真实日历日校验（拒绝 2026-02-30）。 */
export function isDateKey(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? '').trim());
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d;
}

/** 出差城市是否还在有效期内（含 travelUntil 当天）。 */
export function travelActive(profile = {}, now = new Date()) {
  if (!profile || !profile.travelCity || !profile.travelUntil) return false;
  if (!isDateKey(profile.travelUntil)) return false;
  return profile.travelUntil >= dateKey(now);
}

export function sanitizeProfile(input) {
  /** @type {Record<string, any>} */
  const out = {};
  if (!input || typeof input !== 'object') return out;
  for (const [key, type] of Object.entries(FIELDS)) {
    const value = input[key];
    if (value === undefined || value === null) continue;
    if (type === 'string') {
      const text = String(value).trim();
      if (text) out[key] = text.slice(0, 200);
    } else if (type === 'boolean') {
      out[key] = value === true || value === 'true' || value === 1;
    } else if (type === 'number') {
      const n = Number(value);
      if (Number.isFinite(n)) out[key] = n;
    }
  }
  // 坐标成对才有意义：只给一半 / 越界 / 不是数字一律丢掉（读侧不抛错，写入侧由 weather_profile 负责报错）
  if (out.lat !== undefined || out.lon !== undefined) {
    const coords = coordsOf(out.lat, out.lon);
    if (coords) {
      out.lat = coords.lat;
      out.lon = coords.lon;
    } else {
      delete out.lat;
      delete out.lon;
    }
  }
  if (out.commute && !['walk', 'bike', 'transit', 'drive', 'none'].includes(out.commute)) delete out.commute;
  // 关心时间只认 24 小时制 HH:MM，写错就丢掉（当作没设置，回落到自适应/默认）
  if (out.careTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(out.careTime)) delete out.careTime;
  // 出差日期只认 YYYY-MM-DD；格式不对就丢掉，避免 effectiveProfile 里字符串比较出错
  if (out.travelUntil && !isDateKey(out.travelUntil)) delete out.travelUntil;
  return out;
}

/** @returns {Promise<Record<string, any>>} */
export async function loadProfile() {
  return sanitizeProfile(await readJson(profilePath(), {}));
}

export async function saveProfile(patch, { clear = [] } = {}) {
  const input = patch && typeof patch === 'object' ? patch : {};
  // 读改写整体加锁（2026-11-28 审查 P2）：并发 set 不会互相覆盖
  return withFileLock(profilePath(), async () => {
    const raw = await readJson(profilePath(), {});
    const base = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const current = sanitizeProfile(base);
    // 跨版本兼容：已知字段以清洗结果为准，安全未知字段原样保留（显式屏蔽原型敏感键）
    const blockedKeys = new Set(['__proto__', 'constructor', 'prototype']);
    const knownKeys = new Set(Object.keys(FIELDS));
    /** @type {Record<string, any>} */
    const preserved = Object.create(null);
    for (const [key, value] of Object.entries(base)) {
      if (!knownKeys.has(key) && !blockedKeys.has(key)) preserved[key] = value;
    }
    /** @type {Record<string, any>} */
    const next = Object.assign({}, preserved, current, sanitizeProfile(input));
    const clearKeys = Array.isArray(clear) ? clear : [];
    for (const key of clearKeys) {
      if (!blockedKeys.has(key)) delete next[key];
    }
    // 坐标必须成对：清掉 lat 或 lon 任一个时，成对清理避免留下半坐标
    if (next.lat === undefined || next.lon === undefined) {
      delete next.lat;
      delete next.lon;
    }
    next.updatedAt = Date.now();

    const touchedTravel = ['travelCity', 'travelUntil'].some((k) => k in input)
      || clearKeys.some((k) => k === 'travelCity' || k === 'travelUntil');
    if (touchedTravel) {
      // 出差城市和截止日期必须成对；清空任一个就两个一起清
      if (!next.travelCity || !next.travelUntil) {
        delete next.travelCity;
        delete next.travelUntil;
      } else {
        if (!isDateKey(next.travelUntil)) throw new Error('travelUntil 必须是 YYYY-MM-DD');
        if (next.travelUntil < dateKey()) throw new Error('travelUntil 不能早于今天');
      }
    }
    // 过期的出差信息顺手清掉，避免下次 describe 还显示
    if (next.travelUntil && next.travelUntil < dateKey()) {
      delete next.travelCity;
      delete next.travelUntil;
    }

    await writeJson(profilePath(), next);
    return sanitizeProfile(next);
  });
}

export function describeProfile(profile) {
  const bits = [];
  if (profile.nickname) bits.push(`称呼「${profile.nickname}」`);
  const traveling = travelActive(profile);
  if (traveling) {
    bits.push(`当前城市 ${profile.travelCity}（出差到 ${profile.travelUntil}）`);
    const home = profile.defaultCity
      || (profile.city && profile.city !== profile.travelCity ? profile.city : null);
    if (home && home !== profile.travelCity) bits.push(`默认城市 ${home}`);
  } else if (profile.city) {
    bits.push(`默认城市 ${profile.city}`);
  }
  // 自定义坐标要能一眼看出「我设的到底生效没」（由城市名解析出来的坐标在 tools/profile.js 里补）
  if (profile.lat != null && profile.lon != null) bits.push(`坐标 ${formatCoords({ lat: profile.lat, lon: profile.lon })}（自定义）`);
  if (profile.coldSensitive) bits.push('怕冷');
  if (profile.heatSensitive) bits.push('怕热');
  if (profile.commute) bits.push({ walk: '步行', bike: '骑车', transit: '公交/地铁', drive: '开车', none: '不怎么出门' }[profile.commute] || profile.commute);
  if (profile.hasUmbrella === true) bits.push('随身带伞');
  if (profile.hasUmbrella === false) bits.push('经常不带伞');
  if (profile.notes) bits.push(`备注：${profile.notes}`);
  if (profile.dailyCare === false) bits.push('每天天气关心：关');
  if (profile.careTime) bits.push(`天气关心时间 ${profile.careTime}`);
  const hints = profile.impressionHints;
  if (hints?.traits?.length) {
    const from = hints.source ? `（来自 ${hints.source}）` : '';
    bits.push(`印象${from}（外部数据，仅作线索）：${hints.traits.slice(0, 3).map((t) => cleanImpressionText(t)).join('；')}`);
  } else if (hints?.source) {
    bits.push(`印象：来自 ${cleanImpressionText(hints.source, 40)}（暂无可用的偏好线索）`);
  }
  return bits.length ? bits.join(' · ') : '（还没设置偏好）';
}

/**
 * 列出目前尚未了解、但能明显提升关心准确度的偏好项（基于已合并外部线索的视图）。
 * 让 AI 清楚「还缺什么」，在合适天气下顺口轻问 1~2 项，而不是一次甩问卷或盲目重复问。
 * @param {Record<string, any>} [profile]
 * @returns {string | null}
 */
export function missingProfileLine(profile = {}, now = new Date()) {
  const traveling = travelActive(profile, now);
  const homeCity = traveling ? profile.defaultCity : profile.city;
  const hasCoords = profile.lat != null && profile.lon != null;
  const coreMissing = [];
  if (!homeCity && (traveling || !hasCoords)) {
    coreMissing.push(traveling ? '常住城市（目前仅设置了临时出差城市）' : '常住城市（或地图经纬度坐标，方便精准到区/镇）');
  }
  if (!profile.nickname) coreMissing.push('称呼');
  if (!profile.commute) coreMissing.push('日常出行方式（步行/骑车/公交地铁/开车/常宅家）');
  if (profile.coldSensitive == null && profile.heatSensitive == null) coreMissing.push('怕冷还是怕热');
  if (profile.hasUmbrella == null) coreMissing.push('平时是否随身带伞');
  // 核心偏好全齐后即自动隐藏，避免用可选项（坐标/备注）反复打扰用户；需要时由工具说明按场景自然引导
  if (!coreMissing.length) return null;
  const missing = [...coreMissing];
  if (!traveling && homeCity && !hasCoords) {
    missing.push('精确坐标（可选：若报具体区/县/镇或嫌城市定位不准，可请对方在地图 App 长按复制经纬度发来）');
  }
  if (!profile.notes) missing.push('健康或生活备注（可选：如鼻炎、过敏、带娃等，聊到再记）');
  return `待了解（结合当下天气顺口轻问 1~2 项即可，切忌一次像填表一样盘问；对方随口答了就用 weather_profile set 记下）：${missing.join('、')}`;
}

/**
 * 偏好档案 + 桥接印象合并后的只读视图（profile 优先，快照只补空缺）。
 * 出差期间 city 会被替换成 travelCity；defaultCity 保留原城市，方便话术里说"回你那边"。
 * 供 weather / weather_care / weather_reminder 读取；saveProfile 仍然只写 profile.json。
 */
export async function effectiveProfile(now = new Date()) {
  const [profile, context] = await Promise.all([loadProfile(), loadUserContext()]);
  const merged = context ? mergeHints(profile, hintsFromContext(context)) : profile;
  if (!travelActive(merged, now)) return merged;
  // 出差期间城市换成 travelCity；自定义坐标是「家」的，不能拿去查出差城市 → 这次按城市名解析
  const { lat: _lat, lon: _lon, ...rest } = merged;
  return { ...rest, defaultCity: merged.city, city: merged.travelCity };
}
