import {
  sunPosition, moonPosition, moonIllumination, moonPhaseName, upcomingMoonPhases, sunCrossings,
  magneticMidnights, compassWord, elevationAngle,
} from './astro.js';
import {
  URLS, getJSON, parseKpForecast, parseKpNow, parseOvation, auroraInView, parseRtsw, parseOutlook,
  latestGeomagAlert, kpAt, kpForHorizon, kpForOverhead, hourScore, magneticContext, darknessFactor, clearFactor,
} from './aurora.js';
import { PolarMap, decodeLand } from './map.js';

// ---------- places ----------

const SPOTS = [
  { name: 'Fairbanks', region: 'Alaska', lat: 64.84, lon: -147.72, tz: 'America/Anchorage' },
  { name: 'Yellowknife', region: 'Canada', lat: 62.45, lon: -114.37, tz: 'America/Edmonton' },
  { name: 'Churchill', region: 'Canada', lat: 58.77, lon: -94.17, tz: 'America/Winnipeg' },
  { name: 'Reykjavík', region: 'Iceland', lat: 64.15, lon: -21.94, tz: 'Atlantic/Reykjavik' },
  { name: 'Tromsø', region: 'Norway', lat: 69.65, lon: 18.96, tz: 'Europe/Oslo' },
  { name: 'Abisko', region: 'Sweden', lat: 68.35, lon: 18.83, tz: 'Europe/Stockholm' },
  { name: 'Kiruna', region: 'Sweden', lat: 67.86, lon: 20.23, tz: 'Europe/Stockholm' },
  { name: 'Rovaniemi', region: 'Finland', lat: 66.5, lon: 25.73, tz: 'Europe/Helsinki' },
  { name: 'Ilulissat', region: 'Greenland', lat: 69.22, lon: -51.1, tz: 'America/Nuuk' },
  { name: 'Longyearbyen', region: 'Svalbard', lat: 78.22, lon: 15.65, tz: 'Arctic/Longyearbyen' },
  { name: 'Queenstown', region: 'New Zealand', lat: -45.03, lon: 168.66, tz: 'Pacific/Auckland' },
  { name: 'Hobart', region: 'Tasmania', lat: -42.88, lon: 147.33, tz: 'Australia/Hobart' },
];

const store = {
  get(k, fallback) { try { const v = localStorage.getItem(`aurora.${k}`); return v ? JSON.parse(v) : fallback; } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(`aurora.${k}`, JSON.stringify(v)); } catch { /* private mode */ } },
};

const localTz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } })();
const usesImperial = /^en-(US|LR)|^my-MM/.test(navigator.language || '');

const state = {
  place: store.get('place', null),
  units: store.get('units', usesImperial ? 'imperial' : 'metric'),
  mode: store.get('mode', 'night'),
  ovation: null, kpNow: null, forecast: [], bz: null, speed: null, density: null, outlook: null, alert: null,
  weather: null, spotWeather: null,
  errors: {}, loading: { space: true, weather: true }, spaceAt: 0, weatherAt: 0, locating: false,
};

// ---------- formatting ----------

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tz = () => state.weather?.tz || state.place?.tz || localTz;
function fmt(date, opts, zone = tz()) {
  try { return new Intl.DateTimeFormat(undefined, { timeZone: zone, ...opts }).format(date); } catch { return new Intl.DateTimeFormat(undefined, opts).format(date); }
}
const timeStr = (d, z) => fmt(d, { hour: 'numeric', minute: '2-digit' }, z);
const hourStr = (d) => fmt(d, { hour: 'numeric' });
const dayStr = (d) => fmt(d, { weekday: 'long' });
const dateStr = (d) => fmt(d, { month: 'short', day: 'numeric' }, 'UTC');
const kpStr = (kp) => (kp == null ? '–' : kp.toFixed(1).replace(/\.0$/, ''));
const pct = (v) => `${Math.round(v)}%`;
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};
const minus = (s) => String(s).replace(/^-/, '−');
const tempStr = (c) => (c == null ? '' : `${minus(Math.round(c))}°${state.units === 'imperial' ? 'F' : 'C'}`);
const needStr = (need) => kpStr(Math.ceil(need * 3) / 3);
const coordStr = (lat, lon) => `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;
const gScale = (kp) => (kp >= 9 ? 'G5' : kp >= 8 ? 'G4' : kp >= 7 ? 'G3' : kp >= 6 ? 'G2' : kp >= 5 ? 'G1' : null);
const poleward = () => (state.place.lat >= 0 ? 'north' : 'south');

function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.hidden = true; }, 6000);
}

// ---------- data loading ----------

async function loadSpace() {
  state.loading.space = true;
  const jobs = {
    ovation: getJSON(URLS.ovation).then(parseOvation),
    kpNow: getJSON(URLS.kpNow).then(parseKpNow),
    forecast: getJSON(URLS.kpForecast).then(parseKpForecast),
    mag: getJSON(URLS.mag),
    wind: getJSON(URLS.wind),
    outlook: getJSON(URLS.outlook).then(parseOutlook),
    alert: getJSON(URLS.alerts).then((j) => latestGeomagAlert(j)),
  };
  const keys = Object.keys(jobs);
  const results = await Promise.allSettled(Object.values(jobs));
  results.forEach((r, i) => {
    const k = keys[i];
    if (r.status === 'rejected') { state.errors[k] = r.reason?.message || 'unavailable'; return; }
    delete state.errors[k];
    if (k === 'mag') state.bz = parseRtsw(r.value, 'bz_gsm');
    else if (k === 'wind') { state.speed = parseRtsw(r.value, 'proton_speed'); state.density = parseRtsw(r.value, 'proton_density'); }
    else state[k] = r.value;
  });
  state.loading.space = false;
  state.spaceAt = Date.now();
  render();
}

async function loadWeather() {
  const p = state.place;
  state.loading.weather = true;
  const imperial = state.units === 'imperial';
  const q = new URLSearchParams({
    latitude: p.lat.toFixed(3), longitude: p.lon.toFixed(3),
    hourly: 'cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high',
    current: 'cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high,temperature_2m,apparent_temperature,wind_speed_10m',
    forecast_days: '4', timezone: 'auto', timeformat: 'unixtime',
    temperature_unit: imperial ? 'fahrenheit' : 'celsius', wind_speed_unit: imperial ? 'mph' : 'kmh',
  });
  try {
    const j = await getJSON(`https://api.open-meteo.com/v1/forecast?${q}`);
    if (p !== state.place) return;
    const h = j.hourly;
    state.weather = {
      tz: j.timezone,
      current: {
        cloud: j.current?.cloud_cover, low: j.current?.cloud_cover_low, mid: j.current?.cloud_cover_mid, high: j.current?.cloud_cover_high,
        temp: j.current?.temperature_2m, feels: j.current?.apparent_temperature, wind: j.current?.wind_speed_10m,
      },
      hourly: h.time.map((t, i) => ({ t: t * 1000, cloud: h.cloud_cover[i], low: h.cloud_cover_low[i], mid: h.cloud_cover_mid[i], high: h.cloud_cover_high[i] })),
      windUnit: imperial ? 'mph' : 'km/h',
    };
    if (!state.place.tz && j.timezone) { state.place.tz = j.timezone; store.set('place', state.place); }
    delete state.errors.weather;
  } catch (e) {
    if (p === state.place) state.errors.weather = e.message;
  }
  state.loading.weather = false;
  state.weatherAt = Date.now();
  render();
}

async function loadSpotWeather() {
  const q = new URLSearchParams({
    latitude: SPOTS.map((s) => s.lat).join(','), longitude: SPOTS.map((s) => s.lon).join(','),
    current: 'cloud_cover,cloud_cover_low,cloud_cover_mid,cloud_cover_high', timezone: 'auto',
  });
  try {
    const j = await getJSON(`https://api.open-meteo.com/v1/forecast?${q}`);
    const list = Array.isArray(j) ? j : [j];
    state.spotWeather = list.map((r) => ({ cloud: r.current?.cloud_cover, low: r.current?.cloud_cover_low, mid: r.current?.cloud_cover_mid, high: r.current?.cloud_cover_high }));
  } catch { state.spotWeather = null; }
  renderSpots();
}

async function loadLand() {
  try { map.set({ land: decodeLand(await getJSON(URLS.land, { timeout: 30000 })) }); } catch { /* the map still works without coastlines */ }
}

async function reverseName(lat, lon) {
  try {
    const j = await getJSON(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&localityLanguage=en`, { timeout: 8000 });
    const town = j.city || j.locality;
    const region = j.principalSubdivision || j.countryName;
    if (town) return { name: town, region: region && region !== town ? region : j.countryName || '' };
    if (region) return { name: region, region: j.countryName && j.countryName !== region ? j.countryName : '' };
  } catch { /* offline or blocked */ }
  return null;
}

// ---------- place handling ----------

function setPlace(place, { save = true } = {}) {
  state.place = { ...place, lat: Math.round(place.lat * 100) / 100, lon: Math.round(place.lon * 100) / 100 };
  state.weather = null;
  if (save) store.set('place', state.place);
  render();
  loadWeather();
  if (!place.name || place.source === 'map' || place.source === 'gps') {
    const p = state.place;
    reverseName(p.lat, p.lon).then((n) => {
      if (!n || p !== state.place) return;
      Object.assign(state.place, n);
      store.set('place', state.place);
      renderPlace();
      map.set({ label: state.place.name });
    });
  }
}

function locate({ silent = false } = {}) {
  if (!('geolocation' in navigator)) {
    if (!silent) toast('This browser can’t share your location. Search for a place instead.');
    return;
  }
  state.locating = true;
  renderPlace();
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.locating = false;
      setPlace({ lat: pos.coords.latitude, lon: pos.coords.longitude, name: '', region: '', source: 'gps', tz: localTz });
    },
    (err) => {
      state.locating = false;
      renderPlace();
      if (!silent || err.code !== 1) {
        toast(err.code === 1
          ? 'Location access is off for this site. Turn it on in your browser settings, or search for a place.'
          : 'Couldn’t get your location. Try again, or search for a place.');
      }
    },
    { enableHighAccuracy: false, timeout: 15000, maximumAge: 10 * 60000 }
  );
}

// ---------- the model for "now" and "tonight" ----------

function weatherAt(t) {
  const hrs = state.weather?.hourly;
  if (!hrs?.length) return null;
  let best = null, bestD = Infinity;
  for (const h of hrs) { const d = Math.abs(h.t - t); if (d < bestD) { bestD = d; best = h; } }
  return bestD <= 90 * 60000 ? best : null;
}

function nowModel() {
  const { lat, lon } = state.place;
  const now = new Date();
  const sun = sunPosition(now, lat, lon);
  const moon = moonPosition(now, lat, lon);
  const illum = moonIllumination(now);
  const mag = magneticContext(lat, lon, now);
  const view = state.ovation ? auroraInView(state.ovation.grid, lat, lon) : null;
  const w = state.weather?.current ?? null;
  const cloudEff = w && w.cloud != null ? Math.round((1 - clearFactor(w)) * 100) : null;
  const crossings = sunCrossings(now, lat, lon, -12, 36);
  const darkStart = crossings.find((c) => !c.rising)?.date ?? null;
  const darkEnd = crossings.find((c) => c.rising)?.date ?? null;
  const midnight = magneticMidnights(new Date(now - 6 * 3600000), lat, lon, 30).find((d) => d > now - 3 * 3600000) ?? null;
  return { now, sun, moon, illum, mag, view, w, cloudEff, darkStart, darkEnd, midnight, needH: kpForHorizon(mag.absMlat), needO: kpForOverhead(mag.absMlat) };
}

function tonightHours(m) {
  const { lat, lon } = state.place;
  const hour = 3600000;
  let start = Math.floor(m.now / hour) * hour;
  if (m.sun.altitude > -6) {
    const dusk = sunCrossings(m.now, lat, lon, -6, 26).find((c) => !c.rising);
    if (dusk) start = Math.floor(dusk.date / hour) * hour - hour;
  }
  const dawn = sunCrossings(new Date(start + hour), lat, lon, -6, 26).find((c) => c.rising);
  let end = dawn ? Math.ceil(dawn.date / hour) * hour + hour : start + 14 * hour;
  end = Math.min(end, start + 18 * hour);
  if (end - start < 6 * hour) end = start + 6 * hour;
  const rows = [];
  for (let t = start; t < end; t += hour) {
    const mid = new Date(t + hour / 2);
    const sunAlt = sunPosition(mid, lat, lon).altitude;
    const moonAlt = moonPosition(mid, lat, lon).altitude;
    const illum = moonIllumination(mid).fraction;
    const ctx = magneticContext(lat, lon, mid);
    const block = kpAt(state.forecast, mid);
    const weather = weatherAt(mid.valueOf());
    const isNow = m.now >= t && m.now < t + hour;
    const score = hourScore({
      kp: block?.kp ?? null, absMlat: ctx.absMlat, mlt: ctx.mlt, sunAlt, weather, illum, moonAlt,
      nowView: isNow && m.view ? m.view.view : null,
    });
    rows.push({ t: new Date(t), sunAlt, moonAlt, illum, kp: block?.kp ?? null, weather, score, isNow });
  }
  return rows;
}

function bestWindow(rows) {
  const scored = rows.filter((r) => r.score != null);
  if (!scored.length) return null;
  const top = scored.reduce((a, b) => (b.score > a.score ? b : a));
  if (top.score < 6) return { top, from: null, to: null };
  // grow the window around the peak, one hour at a time toward the better neighbour, up to 4 hours
  const i = rows.indexOf(top);
  const ok = (k) => k >= 0 && k < rows.length && rows[k].score != null && rows[k].score >= top.score * 0.75;
  let a = i, b = i;
  while (b - a < 3) {
    const left = ok(a - 1) ? rows[a - 1].score : -1;
    const right = ok(b + 1) ? rows[b + 1].score : -1;
    if (left < 0 && right < 0) break;
    if (left >= right) a--; else b++;
  }
  return { top, from: rows[a].t, to: new Date(rows[b].t.valueOf() + 3600000) };
}

const scoreWord = (s) => (s >= 45 ? 'a strong chance' : s >= 22 ? 'a good chance' : s >= 8 ? 'a fair chance' : 'a slim chance');

function verdict(m, best) {
  const dir = poleward();
  const temp = m.w?.temp != null
    ? `${tempStr(m.w.temp)}${m.w.feels != null && Math.abs(m.w.feels - m.w.temp) >= 3 ? ` (feels like ${tempStr(m.w.feels)})` : ''}`
    : null;
  const moonUp = m.moon.altitude > 0 && m.illum.fraction > 0.45;
  const moonPct = Math.round(m.illum.fraction * 100);
  const article = /^(8|11$|18$)/.test(String(moonPct)) ? 'An' : 'A';
  const moonNote = moonUp ? `${article} ${moonPct}% moon is up, so faint aurora will be washed out.` : null;
  const bestText = best?.from ? `${timeStr(best.from)} to ${timeStr(best.to)}` : null;

  if (!state.ovation) {
    if (state.loading.space) return { level: 'wait', title: 'Checking the sky…', detail: 'Fetching the latest aurora forecast from NOAA.' };
    return { level: 'error', title: 'Can’t reach NOAA right now', detail: 'The aurora forecast didn’t load. Check your connection and refresh.' };
  }

  if (m.sun.altitude > -6) {
    if (m.darkStart) {
      return {
        level: 'day',
        title: `Too bright for aurora until ${timeStr(m.darkStart)}`,
        detail: [bestText ? `Tonight looks best from ${bestText}, with ${scoreWord(best.top.score)}.` : 'Tonight’s chances look slim from here.', temp ? `It’s ${temp} now.` : null].filter(Boolean).join(' '),
      };
    }
    return { level: 'day', title: 'No dark sky here right now', detail: 'The sun doesn’t get far enough below the horizon at this time of year.' };
  }

  const V = m.view.view;
  const C = m.cloudEff ?? 0;
  const twilight = m.sun.altitude > -12;
  const where = m.view.bearing == null || m.view.distKm < 150
    ? 'Look straight up and all around'
    : (() => {
        const e = Math.round(elevationAngle(m.view.distKm, 130) / 5) * 5;
        return `Look ${compassWord(m.view.bearing)}${e >= 5 ? `, about ${e}° above the horizon` : ', low on the horizon'}`;
      })();
  const cloudNote = m.cloudEff == null ? null : C < 25 ? 'Clear skies' : C < 60 ? `${pct(C)} cloud cover` : `${pct(C)} cloud cover`;
  const wx = [cloudNote, temp].filter(Boolean).join(', ');
  const tailText = [wx ? ` ${wx}.` : '', moonNote ? ` ${moonNote}` : ''].join('');
  const twiText = twilight && m.darkStart ? ` It’s fully dark by ${timeStr(m.darkStart)}.` : '';

  if (V >= 8 && C >= 70) {
    return { level: 'cloud', title: 'Aurora is close, but clouds are in the way', detail: `${pct(C)} of the sky is covered. Watch for gaps; ${where.toLowerCase()}.${twiText}` };
  }
  if (V >= 45) return { level: 'strong', title: 'Go outside now: strong aurora likely', detail: `${where}.${twiText}${tailText}` };
  if (V >= 20) return { level: 'good', title: 'Good chance of aurora right now', detail: `${where}.${twiText}${tailText}` };
  if (V >= 8) return { level: 'fair', title: `Possible, low on the ${dir}ern horizon`, detail: `${where}. A camera often picks it up before your eyes do.${twiText}${tailText}` };

  const kpNow = state.kpNow?.kp;
  const need = m.needH;
  const needText = need > 9
    ? 'Aurora reaches this far only in rare, extreme storms.'
    : need < 0.5
      ? 'The aurora is just quiet or out of sight at the moment; it often brightens within the hour here.'
      : kpNow != null && kpNow >= need
        ? `Activity is strong enough (Kp ${kpStr(kpNow)}), but the oval is out of sight on this side of Earth for now${m.midnight ? `; it swings closest around magnetic midnight, ${timeStr(m.midnight)}` : ''}.`
        : `You need about Kp ${needStr(need)} here${kpNow == null ? '.' : `; it’s Kp ${kpStr(kpNow)} now.`}`;
  const later = bestText && best.top.score >= 8 && best.top.t > m.now ? ` Better odds from ${bestText}.` : '';
  return { level: 'low', title: 'Unlikely right now', detail: `${needText}${later}${tailText}` };
}

// ---------- rendering ----------

let map;

function render() {
  if (!state.place) return;
  const m = nowModel();
  const rows = tonightHours(m);
  const best = bestWindow(rows);
  renderPlace();
  renderHero(m, best);
  renderTonight(m, rows, best);
  renderSpace(m);
  renderDays(m);
  renderMonth(m);
  renderSpots();
  renderSeason();
  renderAlert();
  renderFreshness();
}

function renderPlace() {
  const p = state.place;
  $('placeName').textContent = state.locating ? 'Finding you…' : p.name || coordStr(p.lat, p.lon);
  $('placeSub').textContent = state.locating ? '' : [p.source === 'gps' ? 'Your location' : p.region, coordStr(p.lat, p.lon)].filter(Boolean).join(', ');
  $('locateBtn').setAttribute('aria-busy', state.locating ? 'true' : 'false');
}

function renderHero(m, best) {
  const v = verdict(m, best);
  document.body.dataset.level = v.level;
  $('verdictTitle').textContent = v.title;
  $('verdictDetail').textContent = v.detail;

  const notHere = state.place.source !== 'gps';
  $('useLocation').hidden = !notHere;

  map.set({ lat: state.place.lat, lon: state.place.lon, grid: state.ovation?.grid ?? null, mode: state.mode, label: state.place.name || 'You' });

  const V = m.view ? Math.round(m.view.view) : null;
  $('figAurora').textContent = V == null ? '–' : `${V}%`;
  $('figAuroraSub').textContent = m.view
    ? m.view.here >= 1 ? `${Math.round(m.view.here)}% straight overhead` : `Peak nearby: ${Math.round(m.view.peak)}%, ${Math.round(m.view.distKm / 10) * 10} km ${poleward()}`
    : 'NOAA OVATION model';

  if (m.cloudEff == null) {
    $('figCloud').textContent = '–';
    $('figCloudSub').textContent = state.errors.weather ? 'Forecast unavailable' : 'Loading forecast';
  } else {
    $('figCloud').textContent = pct(m.cloudEff);
    const w = m.w;
    const thin = (w.high ?? 0) >= 50 && Math.max(w.low ?? 0, w.mid ?? 0) < 30;
    $('figCloudSub').textContent = thin ? 'Mostly thin high cloud' : w.wind != null ? `Wind ${Math.round(w.wind)} ${state.weather.windUnit}` : '';
  }

  const alt = m.sun.altitude;
  const sky = alt <= -18 ? 'Dark' : alt <= -12 ? 'Nearly dark' : alt <= -6 ? 'Twilight' : alt <= 0 ? 'Dusk' : 'Daylight';
  $('figSky').textContent = sky;
  $('figSkySub').textContent = alt <= -12 && m.darkEnd ? `Until ${timeStr(m.darkEnd)}` : m.darkStart ? `Dark from ${timeStr(m.darkStart)}` : alt > -12 ? 'No full darkness today' : 'Dark all day';
}

function renderFreshness() {
  const parts = [];
  if (state.ovation?.forecast) parts.push(`Aurora model for ${timeStr(state.ovation.forecast, localTz)}`);
  if (state.spaceAt) parts.push(`updated ${ago(state.spaceAt)}`);
  $('freshness').textContent = parts.join(', ') || 'Loading live data…';
  const errs = Object.keys(state.errors);
  $('dataNote').hidden = !errs.length;
  if (errs.length) {
    const names = { ovation: 'aurora model', kpNow: 'current Kp', forecast: 'Kp forecast', mag: 'solar wind field', wind: 'solar wind speed', outlook: '27-day outlook', alert: 'alerts', weather: 'cloud forecast' };
    $('dataNote').textContent = `Couldn’t load: ${errs.map((e) => names[e] || e).join(', ')}.`;
  }
}

// --- tooltips shared by all charts ---

const tip = () => $('tip');
function showTip(lines, x, y) {
  const el = tip();
  el.replaceChildren(...lines.map((l, i) => { const d = document.createElement(i ? 'div' : 'strong'); d.textContent = l; return d; }));
  el.hidden = false;
  const w = el.offsetWidth, h = el.offsetHeight;
  el.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, x - w / 2))}px`;
  el.style.top = `${Math.max(8, y - h - 12)}px`;
}
const hideTip = () => { tip().hidden = true; };

function bindChart(host, items) {
  const svg = host.querySelector('svg');
  if (!svg) return;
  const find = (e) => {
    const r = svg.getBoundingClientRect();
    const x = e.clientX - r.left;
    return items.find((it) => x >= it.x0 && x < it.x1);
  };
  const move = (e) => {
    const it = find(e);
    svg.querySelectorAll('.hot').forEach((n) => n.classList.remove('hot'));
    if (!it) return hideTip();
    svg.querySelector(`[data-i="${it.i}"]`)?.classList.add('hot');
    const r = svg.getBoundingClientRect();
    showTip(it.lines, r.left + (it.x0 + it.x1) / 2, r.top + it.y);
  };
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointerleave', () => { svg.querySelectorAll('.hot').forEach((n) => n.classList.remove('hot')); hideTip(); });
}

/** Bars + optional extras in one SVG. cols: [{value, cls, opacity}], returns geometry for tooltips. */
function barGeometry(width, n, pad = 0) {
  const slot = (width - pad) / n;
  const bw = Math.max(3, Math.min(24, slot - 2));
  return { slot, bw, x: (i) => pad + i * slot + (slot - bw) / 2 };
}

function roundTop(x, y, w, h, r = 4) {
  if (h <= 0) return '';
  r = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

function renderTonight(m, rows, best) {
  const host = $('tonightChart');
  const W = host.clientWidth || 340;
  const narrow = W < 520;
  const H = 210, top = 22, barH = 120, cloudY = top + barH + 10, cloudH = 12, darkY = cloudY + cloudH + 6, darkH = 8, labelY = darkY + darkH + 16;
  const g = barGeometry(W, rows.length);
  let s = '';
  // grid lines at 0 / 50 / 100
  for (const v of [0, 50, 100]) s += `<line class="grid" x1="0" x2="${W}" y1="${top + barH - (v / 100) * barH}" y2="${top + barH - (v / 100) * barH}"/>`;
  const items = [];
  rows.forEach((r, i) => {
    const x = g.x(i);
    const sc = r.score == null ? 0 : r.score;
    const h = Math.max(r.score == null ? 0 : 2, (sc / 100) * barH);
    const inBest = best?.from && r.t >= best.from && r.t < best.to;
    s += `<path data-i="${i}" class="bar${inBest ? ' best' : ''}" d="${roundTop(x, top + barH - h, g.bw, h)}" style="fill-opacity:${(0.35 + 0.65 * Math.min(1, sc / 60)).toFixed(2)}"/>`;
    const cloud = r.weather?.cloud;
    if (cloud != null) s += `<rect class="cloud" x="${x}" y="${cloudY}" width="${g.bw}" height="${cloudH}" rx="2" style="fill-opacity:${(0.08 + 0.72 * cloud / 100).toFixed(2)}"/>`;
    const dk = r.sunAlt <= -18 ? 0 : r.sunAlt <= -12 ? 0.12 : r.sunAlt <= -6 ? 0.3 : r.sunAlt <= 0 ? 0.5 : 0.75;
    s += `<rect class="sky" x="${i * g.slot}" y="${darkY}" width="${g.slot + 0.5}" height="${darkH}" style="fill-opacity:${dk}"/>`;
    if (r.isNow) s += `<text class="now" x="${x + g.bw / 2}" y="${top + barH - h - 8}" text-anchor="middle">now</text>`;
    const showLabel = narrow ? i % 2 === 0 : true;
    if (showLabel) s += `<text class="tick" x="${x + g.bw / 2}" y="${labelY}" text-anchor="middle">${esc(hourStr(r.t).replace(/\s?([AP])M/i, (_, a) => a.toLowerCase()))}</text>`;
    const sky = r.sunAlt <= -18 ? 'dark' : r.sunAlt <= -12 ? 'nearly dark' : r.sunAlt <= -6 ? 'twilight' : 'daylight';
    items.push({
      i, x0: i * g.slot, x1: (i + 1) * g.slot, y: top + barH - h,
      lines: [
        `${timeStr(r.t)}: ${r.score == null ? 'no forecast yet' : `viewing score ${Math.round(r.score)}`}`,
        r.kp == null ? 'Kp forecast not available' : `Kp ${kpStr(r.kp)} forecast`,
        cloud == null ? 'Cloud forecast not available' : `${Math.round(cloud)}% cloud`,
        `Sky: ${sky}`,
        r.moonAlt > 0 ? `Moon up, ${pct(r.illum * 100)} lit` : 'Moon below the horizon',
      ],
    });
  });
  host.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Hourly viewing score for tonight">${s}</svg>`;
  bindChart(host, items);

  // lede
  const lede = [];
  if (best?.from) lede.push(`Best from ${timeStr(best.from)} to ${timeStr(best.to)}, with ${scoreWord(best.top.score)}.`);
  else if (best) lede.push('Slim chances tonight from here.');
  else lede.push('Waiting for the Kp forecast.');
  if (m.darkStart || m.darkEnd) {
    const a = m.sun.altitude <= -12 ? 'now' : m.darkStart ? timeStr(m.darkStart) : null;
    if (a && m.darkEnd) lede.push(`Dark from ${a} to ${timeStr(m.darkEnd)}.`);
  }
  if (m.midnight) lede.push(`Magnetic midnight, when activity tends to peak, is around ${timeStr(m.midnight)}.`);
  const illum = m.illum.fraction;
  lede.push(`${moonPhaseName(m.illum.phase)}, ${pct(illum * 100)} lit.`);
  $('tonightLede').textContent = lede.join(' ');

  $('tonightTable').innerHTML = `<table class="stack"><thead><tr><th>Hour</th><th>Score</th><th>Kp</th><th>Cloud</th><th>Sun</th></tr></thead><tbody>${rows
    .map((r) => `<tr><td data-l="Hour">${esc(timeStr(r.t))}</td><td data-l="Score" class="num">${r.score == null ? '–' : Math.round(r.score)}</td><td data-l="Kp" class="num">${esc(kpStr(r.kp))}</td><td data-l="Cloud" class="num">${r.weather?.cloud == null ? '–' : `${Math.round(r.weather.cloud)}%`}</td><td data-l="Sun" class="num">${Math.round(r.sunAlt)}°</td></tr>`)
    .join('')}</tbody></table>`;
}

function renderSpace(m) {
  const kp = state.kpNow?.kp;
  $('kpNow').textContent = kpStr(kp);
  const g = kp != null ? gScale(kp) : null;
  $('kpNowSub').textContent = kp == null ? (state.errors.kpNow ? 'Unavailable' : 'Loading') : g ? `${g} geomagnetic storm` : kp >= 4 ? 'Active' : kp >= 3 ? 'Unsettled' : 'Quiet';
  $('kpNeed').textContent = m.needH > 9
    ? 'From here it takes an extreme storm (Kp 9) to see aurora, and even then it’s rare.'
    : m.needH < 0.5
      ? `You’re under the auroral zone: aurora can show here even when Kp is low${m.needO >= 0.5 ? `, and around Kp ${needStr(m.needO)} it’s often overhead` : ''}.`
      : `You need about Kp ${needStr(m.needH)} to see aurora on the horizon here, and Kp ${needStr(Math.min(9, m.needO))}${m.needO > 9 ? '+' : ''} to have it overhead.`;

  const bz = state.bz?.latest;
  $('bzNow').textContent = bz ? `${bz.value > 0 ? '+' : ''}${minus(bz.value.toFixed(1))}` : '–';
  $('bzSub').textContent = !bz ? (state.errors.mag ? 'Unavailable' : 'Loading')
    : bz.value <= -10 ? 'Strongly south: very favourable' : bz.value <= -3 ? 'South: favourable' : bz.value < 3 ? 'Near zero: neutral' : 'North: holds aurora back';

  const sp = state.speed?.latest;
  $('speedNow').textContent = sp ? Math.round(sp.value) : '–';
  $('speedSub').textContent = !sp ? (state.errors.wind ? 'Unavailable' : 'Loading')
    : sp.value >= 700 ? 'Very fast' : sp.value >= 500 ? 'Fast' : sp.value >= 350 ? 'Typical' : 'Slow';
  const dn = state.density?.latest;
  $('densNow').textContent = dn ? dn.value.toFixed(1) : '–';

  const src = bz?.source || sp?.source;
  const lead = sp ? Math.round(1.5e6 / sp.value / 60) : null;
  $('spaceLede').textContent = [
    src ? `Measured by ${String(src).toUpperCase().replace('SWFO-L1', 'SOLAR-1')} at the L1 point, about 1.5 million km sunward.` : 'Measured at the L1 point, about 1.5 million km sunward.',
    lead ? `At this speed, what it sees reaches Earth in about ${lead} minutes.` : '',
  ].join(' ');

  // Bz sparkline, last 3 hours
  const host = $('bzChart');
  const hist = state.bz?.history ?? [];
  const W = host.clientWidth || 300, H = 84, gut = 46;
  if (hist.length < 5) { host.innerHTML = ''; return; }
  const vals = hist.map((h) => h.value);
  const lim = Math.max(5, ...vals.map(Math.abs));
  const t0 = hist[0].time.valueOf(), t1 = hist.at(-1).time.valueOf();
  const X = (t) => gut + ((t - t0) / Math.max(1, t1 - t0)) * (W - gut - 8);
  const Y = (v) => H / 2 - (v / lim) * (H / 2 - 8);
  const path = hist.map((h, i) => `${i ? 'L' : 'M'}${X(h.time.valueOf()).toFixed(1)},${Y(h.value).toFixed(1)}`).join('');
  const last = hist.at(-1);
  host.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Bz over the last 3 hours">
    <line class="grid" x1="0" x2="${W}" y1="${Y(0)}" y2="${Y(0)}"/>
    <path class="spark" d="${path}"/>
    <circle class="spark-dot" cx="${X(last.time.valueOf())}" cy="${Y(last.value)}" r="4"/>
    <text class="tick" x="0" y="13">north</text><text class="tick" x="0" y="${Y(0) + 4}">0</text><text class="tick" x="0" y="${H - 4}">south</text></svg>`;
  bindChart(host, hist.filter((_, i) => i % 5 === 0).map((h, i, arr) => ({
    i: -1, x0: i ? (X(arr[i - 1].time.valueOf()) + X(h.time.valueOf())) / 2 : gut,
    x1: i < arr.length - 1 ? (X(h.time.valueOf()) + X(arr[i + 1].time.valueOf())) / 2 : W,
    y: Y(h.value), lines: [timeStr(h.time, localTz), `Bz ${minus(h.value.toFixed(1))} nT`],
  })));
}

function renderDays(m) {
  const host = $('daysChart');
  const blocks = state.forecast.filter((b) => b.start.valueOf() >= Date.now() - 12 * 3600000);
  if (!blocks.length) {
    host.innerHTML = `<p class="empty">${state.errors.forecast ? 'The Kp forecast didn’t load. Refresh to try again.' : 'Loading the Kp forecast…'}</p>`;
    $('daysLede').textContent = '';
    return;
  }
  const { lat, lon } = state.place;
  const need = m.needH;
  const W = host.clientWidth || 340, H = 220, padL = 22, top = 16, plotH = 150, base = top + plotH;
  const g = barGeometry(W, blocks.length, padL);
  const Y = (kp) => base - (Math.min(9, kp) / 9) * plotH;
  let s = '';
  // dark-at-your-location bands
  blocks.forEach((b, i) => {
    const alt = sunPosition(new Date(b.start.valueOf() + 5400000), lat, lon).altitude;
    if (alt <= -12) s += `<rect class="nightband" x="${padL + i * g.slot}" y="${top}" width="${g.slot + 0.5}" height="${plotH}"/>`;
  });
  for (const v of [0, 3, 6, 9]) s += `<line class="grid" x1="${padL}" x2="${W}" y1="${Y(v)}" y2="${Y(v)}"/><text class="tick" x="0" y="${Y(v) + 4}">${v}</text>`;
  const items = [];
  const now = Date.now();
  let dayLabelPrev = '';
  blocks.forEach((b, i) => {
    const x = g.x(i);
    const h = Math.max(2, base - Y(b.kp));
    const past = b.start.valueOf() + 3 * 3600000 <= now;
    const enough = b.kp >= need;
    const cls = past ? 'bar past' : enough ? 'bar enough' : 'bar under';
    s += `<path data-i="${i}" class="${cls}" d="${roundTop(x, base - h, g.bw, h)}"/>`;
    if (now >= b.start.valueOf() && now < b.start.valueOf() + 3 * 3600000) s += `<line class="nowline" x1="${x + g.bw / 2}" x2="${x + g.bw / 2}" y1="${top - 6}" y2="${base}"/>`;
    const dl = fmt(b.start, { weekday: 'short' });
    if (dl !== dayLabelPrev) {
      s += `<line class="daytick" x1="${padL + i * g.slot}" x2="${padL + i * g.slot}" y1="${base}" y2="${base + 8}"/><text class="tick" x="${padL + i * g.slot + 3}" y="${base + 20}">${esc(dl)}</text>`;
      dayLabelPrev = dl;
    }
    items.push({
      i, x0: padL + i * g.slot, x1: padL + (i + 1) * g.slot, y: base - h,
      lines: [`${fmt(b.start, { weekday: 'short', hour: 'numeric' })}–${hourStr(new Date(b.start.valueOf() + 3 * 3600000))}`,
        `Kp ${kpStr(b.kp)} ${b.kind === 'predicted' ? 'forecast' : b.kind}${gScale(b.kp) ? `, ${gScale(b.kp)} storm` : ''}`,
        enough ? 'Enough to reach you' : `Below the Kp ${needStr(need)} you need`],
    });
  });
  if (need >= 0.5 && need <= 9) {
    s += `<line class="need" x1="${padL}" x2="${W}" y1="${Y(need)}" y2="${Y(need)}"/>`;
    s += `<text class="need-label" x="${W}" y="${Y(need) - 6}" text-anchor="end">you need Kp ${esc(needStr(need))}</text>`;
  }
  host.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Kp forecast for the next three days">${s}</svg>`;
  bindChart(host, items);

  const future = blocks.filter((b) => b.start.valueOf() + 3 * 3600000 > now);
  const dark = future.filter((b) => sunPosition(new Date(b.start.valueOf() + 5400000), lat, lon).altitude <= -12);
  const peak = (dark.length ? dark : future).reduce((a, b) => (b.kp > a.kp ? b : a), future[0] || blocks.at(-1));
  const when = `${dayStr(peak.start)} ${fmt(peak.start, { hour: 'numeric' })}`;
  $('daysLede').textContent = need > 9
    ? `Peaks at Kp ${kpStr(peak.kp)} (${when}). From here it takes an extreme storm.`
    : need < 0.5
      ? `Peaks at Kp ${kpStr(peak.kp)} around ${when}. You’re under the auroral zone, so every clear, dark night is worth a look; higher Kp means brighter, more active displays.`
      : peak.kp >= need
        ? `Peaks at Kp ${kpStr(peak.kp)} around ${when}, during your dark hours: enough to reach you.`
        : `Peaks at Kp ${kpStr(peak.kp)} around ${when} during your dark hours, below the Kp ${needStr(need)} you need.`;
}

function renderMonth(m) {
  const host = $('monthChart');
  const days = state.outlook?.days ?? [];
  if (!days.length) {
    host.innerHTML = `<p class="empty">${state.errors.outlook ? 'The 27-day outlook didn’t load.' : 'Loading the 27-day outlook…'}</p>`;
    $('monthLede').textContent = '';
    return;
  }
  const need = m.needH;
  const W = host.clientWidth || 340, H = 200, padL = 22, top = 14, plotH = 120, base = top + plotH;
  const g = barGeometry(W, days.length, padL);
  const Y = (kp) => base - (Math.min(9, kp) / 9) * plotH;
  const phases = upcomingMoonPhases(new Date(days[0].date.valueOf() - 86400000), 4);
  let s = '';
  for (const v of [0, 3, 6, 9]) s += `<line class="grid" x1="${padL}" x2="${W}" y1="${Y(v)}" y2="${Y(v)}"/><text class="tick" x="0" y="${Y(v) + 4}">${v}</text>`;
  const items = [];
  days.forEach((d, i) => {
    const x = g.x(i);
    const h = Math.max(2, base - Y(d.kp));
    s += `<path data-i="${i}" class="bar ${d.kp >= need ? 'enough' : 'under'}" d="${roundTop(x, base - h, g.bw, h)}"/>`;
    const ymd = { year: 'numeric', month: '2-digit', day: '2-digit' };
    const key = fmt(d.date, ymd, 'UTC');
    const ph = phases.find((p) => fmt(p.date, ymd) === key);
    if (ph) {
      const cx = x + g.bw / 2;
      s += ph.type === 'new'
        ? `<circle class="moon-new" cx="${cx}" cy="${base + 12}" r="4.5"/><text class="tick" x="${cx}" y="${base + 30}" text-anchor="middle">new</text>`
        : `<circle class="moon-full" cx="${cx}" cy="${base + 12}" r="4.5"/><text class="tick" x="${cx}" y="${base + 30}" text-anchor="middle">full</text>`;
    }
    if (i % 7 === 0) s += `<text class="tick" x="${x + g.bw / 2}" y="${base + 48}" text-anchor="middle">${esc(dateStr(d.date))}</text>`;
    items.push({ i, x0: padL + i * g.slot, x1: padL + (i + 1) * g.slot, y: base - h, lines: [fmt(d.date, { weekday: 'short', month: 'short', day: 'numeric' }, 'UTC'), `Largest Kp ${d.kp} expected`, ph ? `${ph.type === 'new' ? 'New' : 'Full'} moon` : `Ap ${d.ap}`] });
  });
  if (need >= 0.5 && need <= 9) s += `<line class="need" x1="${padL}" x2="${W}" y1="${Y(need)}" y2="${Y(need)}"/>`;
  host.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="27-day geomagnetic outlook">${s}</svg>`;
  bindChart(host, items);

  const good = days.filter((d) => d.kp >= Math.max(need, 4));
  const nm = phases.find((p) => p.type === 'new');
  const parts = [];
  if (good.length) {
    const runs = [];
    for (const d of good) {
      const last = runs.at(-1);
      if (last && d.date - last.to <= 86400000) last.to = d.date; else runs.push({ from: d.date, to: d.date, kp: d.kp });
      runs.at(-1).kp = Math.max(runs.at(-1).kp, d.kp);
    }
    const span = (r) => {
      if (r.from.valueOf() === r.to.valueOf()) return dateStr(r.from);
      const sameMonth = r.from.getUTCMonth() === r.to.getUTCMonth();
      return `${dateStr(r.from)}–${sameMonth ? r.to.getUTCDate() : dateStr(r.to)}`;
    };
    parts.push(`Watch ${runs.slice(0, 3).map(span).join(', ')} (up to Kp ${Math.max(...good.map((d) => d.kp))}).`);
  } else parts.push(`No days reach the Kp ${needStr(need)} you need in NOAA’s outlook, but it can’t see sudden eruptions.`);
  if (nm) parts.push(`New moon ${fmt(nm.date, { month: 'short', day: 'numeric' })}: the darkest skies are the few nights around it.`);
  $('monthLede').textContent = parts.join(' ');
}

function renderSpots() {
  const host = $('spots');
  if (!host || !state.place) return;
  const now = new Date();
  const rows = SPOTS.map((p, i) => {
    const sun = sunPosition(now, p.lat, p.lon).altitude;
    const view = state.ovation ? auroraInView(state.ovation.grid, p.lat, p.lon).view : null;
    const w = state.spotWeather?.[i] ?? null;
    const score = view == null ? -1 : view * darknessFactor(sun) * clearFactor(w);
    return { p, sun, view, w, score };
  }).sort((a, b) => b.score - a.score);
  host.innerHTML = rows.map(({ p, sun, view, w, score }) => {
    const cloudPct = w?.cloud != null ? Math.round(w.cloud) : null;
    const word = view == null ? '–'
      : sun > -6 ? 'Daylight'
        : score >= 30 ? 'Strong' : score >= 14 ? 'Good' : score >= 6 ? 'Fair'
          : cloudPct != null && cloudPct >= 70 && view >= 8 ? 'Cloudy' : 'Quiet';
    const detail = [view == null ? null : `${Math.round(view)}% in view`, cloudPct == null ? null : `${cloudPct}% cloud`].filter(Boolean).join(', ');
    const meter = Math.max(0, Math.min(100, (score / 45) * 100));
    return `<li><button class="spot" data-name="${esc(p.name)}">
      <span class="spot-name">${esc(p.name)}<small>${esc(p.region)}, ${esc(timeStr(now, p.tz))}</small></span>
      <span class="spot-meter" aria-hidden="true"><i style="width:${meter.toFixed(0)}%"></i></span>
      <span class="spot-val">${esc(word)}<small>${esc(detail)}</small></span>
    </button></li>`;
  }).join('');
}

function renderSeason() {
  const host = $('moons');
  const phases = upcomingMoonPhases(new Date(), 8).filter((p) => p.type === 'new').slice(0, 4);
  host.textContent = phases.map((p) => fmt(p.date, { month: 'short', day: 'numeric', year: p.date.getUTCFullYear() !== new Date().getUTCFullYear() ? 'numeric' : undefined })).join(', ');
}

function renderAlert() {
  const a = state.alert;
  const el = $('alert');
  if (!a) { el.hidden = true; return; }
  el.hidden = false;
  $('alertText').textContent = `${a.kind}: ${a.text.replace(/\.$/, '')}.`;
  $('alertTime').textContent = `Issued ${ago(a.time)} by NOAA SWPC.`;
}

// ---------- search dialog ----------

function openSearch() {
  const dlg = $('placeDialog');
  $('searchResults').innerHTML = '';
  $('searchInput').value = '';
  renderQuickPicks();
  if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
  setTimeout(() => $('searchInput').focus(), 50);
}
function closeSearch() {
  const dlg = $('placeDialog');
  if (typeof dlg.close === 'function') dlg.close(); else dlg.removeAttribute('open');
}
function renderQuickPicks() {
  $('quickPicks').innerHTML = SPOTS.map((p) => `<button type="button" class="chip" data-name="${esc(p.name)}">${esc(p.name)}</button>`).join('');
}

let searchTimer, searchSeq = 0;
async function runSearch(q) {
  const seq = ++searchSeq;
  const out = $('searchResults');
  if (q.trim().length < 2) { out.innerHTML = ''; return; }
  out.innerHTML = '<li class="muted">Searching…</li>';
  try {
    const j = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q.trim())}&count=8&language=en&format=json`);
    if (seq !== searchSeq) return;
    const res = j.results ?? [];
    out.innerHTML = res.length
      ? res.map((r, i) => `<li><button type="button" class="result" data-i="${i}">${esc(r.name)}<small>${esc([r.admin1, r.country].filter(Boolean).join(', '))}</small></button></li>`).join('')
      : '<li class="muted">No places found. Try a nearby town.</li>';
    out.onclick = (e) => {
      const b = e.target.closest('.result');
      if (!b) return;
      const r = res[+b.dataset.i];
      setPlace({ lat: r.latitude, lon: r.longitude, name: r.name, region: [r.admin1, r.country].filter(Boolean).join(', '), tz: r.timezone, source: 'search' });
      closeSearch();
    };
  } catch {
    if (seq === searchSeq) out.innerHTML = '<li class="muted">Search isn’t reachable right now.</li>';
  }
}

// ---------- wiring ----------

function applyMode() {
  document.documentElement.dataset.mode = state.mode;
  $('redBtn').setAttribute('aria-pressed', state.mode === 'red' ? 'true' : 'false');
  document.querySelector('meta[name="theme-color"]').setAttribute('content', state.mode === 'red' ? '#120201' : '#0c1633');
  map.set({ mode: state.mode });
}

function init() {
  map = new PolarMap($('map'), {
    onPick: (lat, lon) => {
      setPlace({ lat, lon, name: '', region: '', source: 'map', tz: undefined });
      toast(`Checking ${coordStr(lat, lon)}. Use the location button to go back to where you are.`);
    },
    onHover: (p) => {
      $('mapReadout').textContent = p ? `${coordStr(p.lat, p.lon)}${p.value != null ? `: ${Math.round(p.value)}% aurora probability` : ''}` : 'Tap the map to check another spot.';
    },
  });
  applyMode();

  $('placeBtn').addEventListener('click', openSearch);
  $('locateBtn').addEventListener('click', () => locate());
  $('useLocation').addEventListener('click', () => locate());
  $('dialogLocate').addEventListener('click', () => { closeSearch(); locate(); });
  $('dialogClose').addEventListener('click', closeSearch);
  $('searchInput').addEventListener('input', (e) => { clearTimeout(searchTimer); searchTimer = setTimeout(() => runSearch(e.target.value), 300); });
  $('searchForm').addEventListener('submit', (e) => { e.preventDefault(); runSearch($('searchInput').value); });
  $('quickPicks').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    const p = SPOTS.find((s) => s.name === b.dataset.name);
    setPlace({ ...p, source: 'spot' });
    closeSearch();
  });
  $('spots').addEventListener('click', (e) => {
    const b = e.target.closest('.spot');
    if (!b) return;
    const p = SPOTS.find((s) => s.name === b.dataset.name);
    setPlace({ ...p, source: 'spot' });
    window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
  $('redBtn').addEventListener('click', () => { state.mode = state.mode === 'red' ? 'night' : 'red'; store.set('mode', state.mode); applyMode(); });
  $('unitsBtn').addEventListener('click', () => {
    state.units = state.units === 'imperial' ? 'metric' : 'imperial';
    store.set('units', state.units);
    $('unitsBtn').textContent = state.units === 'imperial' ? 'Switch to °C' : 'Switch to °F';
    loadWeather();
  });
  $('unitsBtn').textContent = state.units === 'imperial' ? 'Switch to °C' : 'Switch to °F';
  $('refreshBtn').addEventListener('click', () => { loadSpace(); loadWeather(); loadSpotWeather(); });
  document.addEventListener('scroll', hideTip, { passive: true });

  let resizeTimer, lastWidth = 0;
  const ro = new ResizeObserver((entries) => {
    const w = entries[0].contentRect.width;
    if (Math.abs(w - lastWidth) < 1) return;
    lastWidth = w;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(render, 120);
  });
  ro.observe(document.querySelector('main'));

  const saved = state.place;
  if (!saved) setPlace({ ...SPOTS[0], source: 'default' }, { save: false });
  else { render(); loadWeather(); }

  const wantsGps = !saved || saved.source === 'gps' || saved.source === 'default';
  if (wantsGps && navigator.geolocation) {
    if (navigator.permissions?.query) {
      navigator.permissions.query({ name: 'geolocation' }).then((p) => { if (p.state !== 'denied') locate({ silent: true }); }).catch(() => locate({ silent: true }));
    } else locate({ silent: true });
  }

  loadSpace();
  loadSpotWeather();
  loadLand();

  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - state.spaceAt > 5 * 60000) loadSpace();
    if (Date.now() - state.weatherAt > 30 * 60000) { loadWeather(); loadSpotWeather(); }
    render();
  }, 60000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - state.spaceAt > 5 * 60000) loadSpace();
  });
}

init();
