// Sun, moon and geomagnetic geometry. Pure functions, no DOM, so they can be
// unit-tested in Node (see tests/astro.test.mjs).
//
// Sun and moon positions follow the low-precision formulas popularised by
// SunCalc (accurate to a fraction of a degree, plenty for "is it dark?").
// New/full moon times use Meeus, Astronomical Algorithms ch. 49 (minutes).
// Magnetic coordinates use the IGRF-14 centred dipole (valid 2025-2030).

const PI = Math.PI;
const RAD = PI / 180;
const DEG = 180 / PI;
const DAY_MS = 86400000;
const J1970 = 2440588;
const J2000 = 2451545;
const OBLIQUITY = RAD * 23.4397;
const DELTA_T_DAYS = 69 / 86400; // TT - UT in 2026, about 69 s

export const toJulian = (date) => date.valueOf() / DAY_MS - 0.5 + J1970;
const toDays = (date) => toJulian(date) - J2000;
const jdToDate = (jd) => new Date((jd - 2440587.5) * DAY_MS);

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const wrap180 = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;

function rightAscension(l, b) {
  return Math.atan2(Math.sin(l) * Math.cos(OBLIQUITY) - Math.tan(b) * Math.sin(OBLIQUITY), Math.cos(l));
}
function declination(l, b) {
  return Math.asin(Math.sin(b) * Math.cos(OBLIQUITY) + Math.cos(b) * Math.sin(OBLIQUITY) * Math.sin(l));
}
function siderealTime(d, lw) {
  return RAD * (280.16 + 360.9856235 * d) - lw;
}
function altitudeOf(H, phi, dec) {
  return Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
}
function azimuthOf(H, phi, dec) {
  // measured from south, positive westward; converted to a compass bearing by callers
  return Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
}
const toBearing = (az) => (((az * DEG + 180) % 360) + 360) % 360;

function sunCoords(d) {
  const M = RAD * (357.5291 + 0.98560028 * d);
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + C + RAD * 102.9372 + PI;
  return { dec: declination(L, 0), ra: rightAscension(L, 0) };
}

/** Sun altitude and compass azimuth (degrees) for a place and time. */
export function sunPosition(date, lat, lon) {
  const d = toDays(date);
  const c = sunCoords(d);
  const H = siderealTime(d, -lon * RAD) - c.ra;
  return { altitude: altitudeOf(H, lat * RAD, c.dec) * DEG, azimuth: toBearing(azimuthOf(H, lat * RAD, c.dec)) };
}

/** Geographic point where the sun is directly overhead. */
export function subsolarPoint(date) {
  const d = toDays(date);
  const c = sunCoords(d);
  const theta = RAD * (280.16 + 360.9856235 * d);
  return { lat: c.dec * DEG, lon: wrap180((c.ra - theta) * DEG) };
}

function moonCoords(d) {
  const L = RAD * (218.316 + 13.176396 * d);
  const M = RAD * (134.963 + 13.064993 * d);
  const F = RAD * (93.272 + 13.22935 * d);
  const l = L + RAD * 6.289 * Math.sin(M);
  const b = RAD * 5.128 * Math.sin(F);
  return { ra: rightAscension(l, b), dec: declination(l, b), dist: 385001 - 20905 * Math.cos(M) };
}

/** Moon altitude and compass azimuth (degrees). */
export function moonPosition(date, lat, lon) {
  const d = toDays(date);
  const c = moonCoords(d);
  const H = siderealTime(d, -lon * RAD) - c.ra;
  let h = altitudeOf(H, lat * RAD, c.dec);
  const hr = Math.max(h, 0);
  h += 0.0002967 / Math.tan(hr + 0.00312536 / (hr + 0.08901179)); // refraction
  return { altitude: h * DEG, azimuth: toBearing(azimuthOf(H, lat * RAD, c.dec)) };
}

/** Illuminated fraction (0-1) and phase (0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter). */
export function moonIllumination(date) {
  const d = toDays(date);
  const s = sunCoords(d);
  const m = moonCoords(d);
  const sdist = 149598000;
  const phi = Math.acos(clamp(Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra), -1, 1));
  const inc = Math.atan2(sdist * Math.sin(phi), m.dist - sdist * Math.cos(phi));
  const angle = Math.atan2(
    Math.cos(s.dec) * Math.sin(s.ra - m.ra),
    Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra)
  );
  return { fraction: (1 + Math.cos(inc)) / 2, phase: 0.5 + (0.5 * inc * (angle < 0 ? -1 : 1)) / PI };
}

export function moonPhaseName(phase) {
  const names = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
  return names[Math.round(phase * 8) % 8];
}

// Meeus ch. 49. k is an integer for a new moon, integer + 0.5 for a full moon.
function meeusPhase(k) {
  const T = k / 1236.85;
  const T2 = T * T, T3 = T2 * T, T4 = T3 * T;
  const jde = 2451550.09766 + 29.530588861 * k + 0.00015437 * T2 - 0.00000015 * T3 + 0.00000000073 * T4;
  const E = 1 - 0.002516 * T - 0.0000074 * T2;
  const M = RAD * (2.5534 + 29.1053567 * k - 0.0000014 * T2 - 0.00000011 * T3);
  const Mp = RAD * (201.5643 + 385.81693528 * k + 0.0107582 * T2 + 0.00001238 * T3 - 0.000000058 * T4);
  const F = RAD * (160.7108 + 390.67050284 * k - 0.0016118 * T2 - 0.00000227 * T3 + 0.000000011 * T4);
  const O = RAD * (124.7746 - 1.56375588 * k + 0.0020672 * T2 + 0.00000215 * T3);
  const s = Math.sin;
  const isNew = k - Math.floor(k) < 0.25;
  const a = isNew
    ? [-0.4072, 0.17241, 0.01608, 0.01039, 0.00739, -0.00514, 0.00208]
    : [-0.40614, 0.17302, 0.01614, 0.01043, 0.00734, -0.00515, 0.00209];
  const corr =
    a[0] * s(Mp) + a[1] * E * s(M) + a[2] * s(2 * Mp) + a[3] * s(2 * F) +
    a[4] * E * s(Mp - M) + a[5] * E * s(Mp + M) + a[6] * E * E * s(2 * M) -
    0.00111 * s(Mp - 2 * F) - 0.00057 * s(Mp + 2 * F) + 0.00056 * E * s(2 * Mp + M) -
    0.00042 * s(3 * Mp) + 0.00042 * E * s(M + 2 * F) + 0.00038 * E * s(M - 2 * F) -
    0.00024 * E * s(2 * Mp - M) - 0.00017 * s(O) - 0.00007 * s(Mp + 2 * M) +
    0.00004 * s(2 * Mp - 2 * F) + 0.00004 * s(3 * M) + 0.00003 * s(Mp + M - 2 * F) +
    0.00003 * s(2 * Mp + 2 * F) - 0.00003 * s(Mp + M + 2 * F) + 0.00003 * s(Mp - M + 2 * F) -
    0.00002 * s(Mp - M - 2 * F) - 0.00002 * s(3 * Mp + M) + 0.00002 * s(4 * Mp);
  return { type: isNew ? 'new' : 'full', date: jdToDate(jde + corr - DELTA_T_DAYS) };
}

/** The next `count` new and full moons after `from`, in time order. */
export function upcomingMoonPhases(from, count = 8) {
  const year = 1970 + from.valueOf() / (365.2425 * DAY_MS);
  let k = Math.floor((year - 2000) * 12.3685) - 1;
  const out = [];
  while (out.length < count) {
    for (const kk of [k, k + 0.5]) {
      const p = meeusPhase(kk);
      if (p.date > from && out.length < count) out.push(p);
    }
    k += 1;
  }
  return out;
}

/** IGRF-14 geomagnetic (dipole) north pole, interpolated between 2025.0 and 2030.0. */
export function geomagneticPole(date) {
  const year = 1970 + date.valueOf() / (365.2425 * DAY_MS);
  const t = clamp((year - 2025) / 5, -1, 1.5);
  return { lat: 80.8 + 0.3 * t, lon: -72.8 - 0.2 * t };
}

/** Geographic -> geomagnetic (dipole) latitude and longitude in degrees. */
export function toMagnetic(lat, lon, date) {
  const p = geomagneticPole(date);
  const thp = RAD * (90 - p.lat);
  const php = RAD * p.lon;
  const la = RAD * lat, lo = RAD * lon;
  const x = Math.cos(la) * Math.cos(lo), y = Math.cos(la) * Math.sin(lo), z = Math.sin(la);
  const xm = Math.cos(thp) * Math.cos(php) * x + Math.cos(thp) * Math.sin(php) * y - Math.sin(thp) * z;
  const ym = -Math.sin(php) * x + Math.cos(php) * y;
  const zm = Math.sin(thp) * Math.cos(php) * x + Math.sin(thp) * Math.sin(php) * y + Math.cos(thp) * z;
  return { mlat: Math.asin(clamp(zm, -1, 1)) * DEG, mlon: Math.atan2(ym, xm) * DEG };
}

/** Magnetic local time in hours (0-24). Aurora is most active near magnetic midnight. */
export function magneticLocalTime(date, lat, lon) {
  const here = toMagnetic(lat, lon, date).mlon;
  const ss = subsolarPoint(date);
  const sun = toMagnetic(ss.lat, ss.lon, date).mlon;
  const mlt = 12 + (here - sun) / 15;
  return ((mlt % 24) + 24) % 24;
}

/** Times when the sun crosses `threshold` degrees between from and from + hours. */
export function sunCrossings(from, lat, lon, threshold, hours = 36, stepMin = 5) {
  const out = [];
  const step = stepMin * 60000;
  let t0 = from.valueOf();
  let a0 = sunPosition(new Date(t0), lat, lon).altitude - threshold;
  const end = t0 + hours * 3600000;
  for (let t = t0 + step; t <= end; t += step) {
    const a = sunPosition(new Date(t), lat, lon).altitude - threshold;
    if ((a0 < 0) !== (a < 0)) {
      const f = a0 / (a0 - a);
      out.push({ date: new Date(t0 + f * (t - t0)), rising: a > a0 });
    }
    t0 = t;
    a0 = a;
  }
  return out;
}

/** Times when magnetic local time passes midnight between from and from + hours. */
export function magneticMidnights(from, lat, lon, hours = 30, stepMin = 10) {
  const out = [];
  const step = stepMin * 60000;
  let prev = magneticLocalTime(from, lat, lon);
  for (let t = from.valueOf() + step; t <= from.valueOf() + hours * 3600000; t += step) {
    const m = magneticLocalTime(new Date(t), lat, lon);
    if (m < prev && prev - m > 12) {
      const f = (24 - prev) / (24 - prev + m);
      out.push(new Date(t - step + f * step));
    }
    prev = m;
  }
  return out;
}

/** Great-circle distance in degrees. */
export function angularDistance(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * RAD, p2 = lat2 * RAD;
  const dp = p2 - p1, dl = (lon2 - lon1) * RAD;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(a))) * DEG;
}

/** Initial compass bearing (degrees) from point 1 toward point 2. */
export function bearingTo(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * RAD, p2 = lat2 * RAD, dl = (lon2 - lon1) * RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * DEG) + 360) % 360;
}

/** Point reached travelling `distDeg` degrees from a start point on a bearing. */
export function destinationPoint(lat, lon, bearing, distDeg) {
  const p1 = lat * RAD, l1 = lon * RAD, b = bearing * RAD, d = distDeg * RAD;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 * DEG, lon: wrap180(l2 * DEG) };
}

/** Elevation angle (degrees) of something at altitude hKm seen from distKm away along the ground. */
export function elevationAngle(distKm, hKm) {
  const R = 6371;
  const theta = distKm / R;
  return Math.atan2(Math.cos(theta) - R / (R + hKm), Math.sin(theta)) * DEG;
}

export function compassWord(bearing) {
  const words = ['north', 'north-northeast', 'northeast', 'east-northeast', 'east', 'east-southeast', 'southeast', 'south-southeast',
    'south', 'south-southwest', 'southwest', 'west-southwest', 'west', 'west-northwest', 'northwest', 'north-northwest'];
  return words[Math.round((((bearing % 360) + 360) % 360) / 22.5) % 16];
}
