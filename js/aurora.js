// Live data sources, parsers and the viewing-chance model.
// Parsers accept both the pre-2026 SWPC JSON layout (array of arrays with a
// header row) and the key/value layout SWPC switched to on 2026-03-31.

import { angularDistance, bearingTo, toMagnetic, magneticLocalTime } from './astro.js';

const SWPC = 'https://services.swpc.noaa.gov';
export const URLS = {
  ovation: `${SWPC}/json/ovation_aurora_latest.json`,
  kpNow: `${SWPC}/json/planetary_k_index_1m.json`,
  kpForecast: `${SWPC}/products/noaa-planetary-k-index-forecast.json`,
  mag: `${SWPC}/json/rtsw/rtsw_mag_1m.json`,
  wind: `${SWPC}/json/rtsw/rtsw_wind_1m.json`,
  outlook: `${SWPC}/text/27-day-outlook.txt`,
  alerts: `${SWPC}/products/alerts.json`,
  land: 'https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/land-110m.json',
};

export async function getJSON(url, { timeout = 20000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return url.endsWith('.txt') ? await res.text() : await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// ---------- generic helpers ----------

/** SWPC time tags have no zone and mean UTC: "2026-11-26 12:00:00.000" or "2026-11-26T12:00:00". */
export function parseTime(tag) {
  if (tag == null) return null;
  let s = String(tag).trim().replace(' ', 'T');
  if (!/[zZ]|[+-]\d\d:?\d\d$/.test(s)) s += 'Z';
  const d = new Date(s);
  return Number.isNaN(d.valueOf()) ? null : d;
}

/** Turn either SWPC layout into an array of plain objects with lower-case keys. */
export function rowsOf(json) {
  if (!Array.isArray(json) || json.length === 0) return [];
  if (Array.isArray(json[0])) {
    const head = json[0].map((k) => String(k).toLowerCase());
    return json.slice(1).map((r) => Object.fromEntries(head.map((k, i) => [k, r[i]])));
  }
  return json
    .filter((r) => r && typeof r === 'object')
    .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.toLowerCase(), v])));
}

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

// ---------- Kp ----------

export function parseKpForecast(json) {
  return rowsOf(json)
    .map((r) => ({
      start: parseTime(r.time_tag),
      kp: num(r.kp),
      kind: String(r.observed ?? 'predicted').toLowerCase(),
      scale: r.noaa_scale || null,
    }))
    .filter((r) => r.start && r.kp !== null)
    .sort((a, b) => a.start - b.start);
}

export function parseKpNow(json) {
  const rows = rowsOf(json)
    .map((r) => ({ time: parseTime(r.time_tag), kp: num(r.estimated_kp ?? r.kp_index ?? r.kp) }))
    .filter((r) => r.time && r.kp !== null)
    .sort((a, b) => a.time - b.time);
  return rows.at(-1) ?? null;
}

/** Forecast Kp for the 3-hour block containing time t. */
export function kpAt(blocks, t) {
  const v = t.valueOf();
  for (const b of blocks) if (v >= b.start.valueOf() && v < b.start.valueOf() + 3 * 3600000) return b;
  return null;
}

// ---------- OVATION ----------

/** 360 x 181 grid of aurora probability (0-100), lon 0..359, lat -90..90. */
export function parseOvation(json) {
  const grid = new Float32Array(360 * 181);
  for (const c of json?.coordinates ?? []) {
    const lon = ((Math.round(c[0]) % 360) + 360) % 360;
    const lat = Math.round(c[1]);
    if (lat < -90 || lat > 90) continue;
    grid[lon * 181 + (lat + 90)] = c[2];
  }
  return {
    grid,
    observed: parseTime(json?.['Observation Time']),
    forecast: parseTime(json?.['Forecast Time']),
  };
}

export function cell(grid, lon, lat) {
  if (lat < -90 || lat > 90) return 0;
  const lo = ((Math.round(lon) % 360) + 360) % 360;
  return grid[lo * 181 + (Math.round(lat) + 90)];
}

/** Bilinear sample of the OVATION grid. */
export function sampleOvation(grid, lat, lon) {
  const x = ((lon % 360) + 360) % 360;
  const x0 = Math.floor(x), fx = x - x0, x1 = (x0 + 1) % 360;
  const y = Math.max(-90, Math.min(90, lat));
  const y0 = Math.floor(y), fy = y - y0, y1 = Math.min(90, y0 + 1);
  const g = (lo, la) => grid[lo * 181 + (la + 90)];
  return (g(x0, y0) * (1 - fx) + g(x1, y0) * fx) * (1 - fy) + (g(x0, y1) * (1 - fx) + g(x1, y1) * fx) * fy;
}

/**
 * How much aurora is within sight of a place. Aurora glows 100-300 km up, so
 * it can be seen low on the horizon from several hundred km away. Each nearby
 * cell is weighted by distance: full weight within ~220 km, fading to zero
 * by ~830 km (where it sits only a few degrees above the horizon).
 */
export function auroraInView(grid, lat, lon) {
  const here = sampleOvation(grid, lat, lon);
  let best = { score: here, lat, lon, dist: 0, raw: here };
  const R = 7.5;
  const la0 = Math.round(lat), lo0 = Math.round(lon);
  for (let dLat = -8; dLat <= 8; dLat++) {
    const la = la0 + dLat;
    if (la < -90 || la > 90) continue;
    const span = Math.min(180, Math.ceil(8 / Math.max(Math.cos((la * Math.PI) / 180), 0.06)));
    for (let dLon = -span; dLon <= span; dLon++) {
      const lo = lo0 + dLon;
      const v = cell(grid, lo, la);
      if (v < 1) continue;
      const d = angularDistance(lat, lon, la, lo);
      if (d > R) continue;
      const w = d <= 2 ? 1 : 1 - (d - 2) / (R - 2);
      if (v * w > best.score) best = { score: v * w, lat: la, lon: lo, dist: d, raw: v };
    }
  }
  return {
    here,
    view: best.score,
    peak: best.raw,
    bearing: best.dist > 0.5 ? bearingTo(lat, lon, best.lat, best.lon) : null,
    distKm: best.dist * 111.2,
  };
}

// ---------- solar wind ----------

/** Latest reading and recent history from the active L1 spacecraft (SOLAR-1, ACE backup). */
export function parseRtsw(json, field, minutes = 180) {
  const rows = rowsOf(json)
    .map((r) => ({
      time: parseTime(r.time_tag),
      value: num(r[field]),
      source: r.source ?? null,
      active: r.active === undefined ? null : r.active === true || r.active === 'true' || r.active === 1,
    }))
    .filter((r) => r.time && r.value !== null);
  const hasFlag = rows.some((r) => r.active !== null);
  const use = hasFlag && rows.some((r) => r.active) ? rows.filter((r) => r.active) : rows;
  use.sort((a, b) => a.time - b.time);
  const latest = use.at(-1);
  if (!latest) return null;
  const cutoff = latest.time.valueOf() - minutes * 60000;
  // de-duplicate by minute (several spacecraft can report the same minute)
  const byMinute = new Map();
  for (const r of use) if (r.time.valueOf() >= cutoff) byMinute.set(Math.floor(r.time.valueOf() / 60000), r);
  return { latest, history: [...byMinute.values()] };
}

// ---------- 27-day outlook & alerts ----------

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

export function parseOutlook(text) {
  const out = [];
  let issued = null;
  for (const line of String(text).split(/\r?\n/)) {
    const iss = line.match(/:Issued:\s*(\d{4})\s+(\w{3})\s+(\d{1,2})\s+(\d{2})(\d{2})/);
    if (iss) issued = new Date(Date.UTC(+iss[1], MONTHS[iss[2].toLowerCase()], +iss[3], +iss[4], +iss[5]));
    const m = line.match(/^\s*(\d{4})\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d+)\s+(\d+)\s+(\d+)\s*$/);
    if (m && MONTHS[m[2].toLowerCase()] !== undefined) {
      out.push({ date: new Date(Date.UTC(+m[1], MONTHS[m[2].toLowerCase()], +m[3])), flux: +m[4], ap: +m[5], kp: +m[6] });
    }
  }
  return { issued, days: out };
}

/** Newest geomagnetic watch/warning/alert headline from the last 36 hours. */
export function latestGeomagAlert(json, now = new Date()) {
  const rows = rowsOf(json)
    .map((r) => ({ time: parseTime(r.issue_datetime), message: String(r.message ?? '') }))
    .filter((r) => r.time && now - r.time < 36 * 3600000 && /geomagnetic/i.test(r.message))
    .sort((a, b) => b.time - a.time);
  for (const r of rows) {
    const line = r.message.split(/\r?\n/).map((s) => s.trim()).find((s) => /^(EXTENDED WARNING|WARNING|WATCH|ALERT|SUMMARY|CANCEL[A-Z ]*):/i.test(s));
    if (line && !/^CANCEL/i.test(line)) {
      const kind = line.split(':')[0].trim();
      const text = line.slice(line.indexOf(':') + 1).trim();
      return { time: r.time, kind: kind[0] + kind.slice(1).toLowerCase(), text };
    }
  }
  return null;
}

// ---------- viewing model ----------

/** Geomagnetic latitude where aurora shows low on the poleward horizon for a given Kp. */
export const viewLineMlat = (kp) => 64.5 - 2.2 * kp;
/** Kp needed to see aurora on the horizon / overhead from a geomagnetic latitude. */
export const kpForHorizon = (absMlat) => Math.max(0, (64.5 - absMlat) / 2.2);
export const kpForOverhead = (absMlat) => Math.max(0, (68.5 - absMlat) / 2.2);

/** Chance (0-95) that activity reaches the place, from Kp alone. */
export function chanceFromKp(kp, absMlat) {
  const margin = kp - kpForHorizon(absMlat);
  return 95 / (1 + Math.exp(-1.2 * (margin + 0.2)));
}

/** Aurora is strongest around magnetic midnight; weak in the magnetic afternoon. */
export function mltFactor(mlt) {
  const d = Math.min(Math.abs(mlt - 23.5), 24 - Math.abs(mlt - 23.5));
  return 0.55 + 0.45 * Math.cos((Math.min(d, 9) / 9) * Math.PI / 2) ** 2;
}

export function darknessFactor(sunAlt) {
  if (sunAlt <= -18) return 1;
  if (sunAlt <= -12) return 0.9;
  if (sunAlt <= -6) return 0.35;
  return 0;
}

/** Share of the sky that's clear, treating thin high cloud as half-transparent. */
export function clearFactor(w) {
  if (!w || w.cloud == null) return 0.7;
  const low = w.low ?? w.cloud, mid = w.mid ?? 0, high = w.high ?? 0;
  const blocking = Math.min(100, Math.max(low, mid, 0.5 * high, w.cloud * 0.85));
  return 1 - blocking / 100;
}

export function moonFactor(illum, moonAlt) {
  if (moonAlt <= 0) return 1;
  return 1 - 0.3 * illum * Math.min(1, moonAlt / 25);
}

/** Viewing score (0-100) for one hour of tonight's timeline. */
export function hourScore({ kp, absMlat, mlt, sunAlt, weather, illum, moonAlt, nowView }) {
  let activity = kp == null ? null : chanceFromKp(kp, absMlat) * mltFactor(mlt);
  if (nowView != null) activity = Math.max(activity ?? 0, Math.min(95, nowView * 2));
  if (activity == null) return null;
  return activity * darknessFactor(sunAlt) * clearFactor(weather) * moonFactor(illum, moonAlt);
}

export function magneticContext(lat, lon, date) {
  const { mlat } = toMagnetic(lat, lon, date);
  return { mlat, absMlat: Math.abs(mlat), mlt: magneticLocalTime(date, lat, lon) };
}
