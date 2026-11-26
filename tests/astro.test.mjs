// Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sunPosition, subsolarPoint, moonIllumination, upcomingMoonPhases, toMagnetic,
  magneticMidnights, sunCrossings, angularDistance, bearingTo, elevationAngle,
} from '../js/astro.js';

const minutesApart = (a, b) => Math.abs(a - b) / 60000;

test('new and full moons match published 2026 eclipse dates', () => {
  const phases = upcomingMoonPhases(new Date('2026-01-25T00:00:00Z'), 30);
  const find = (type, iso) => phases.find((p) => p.type === type && minutesApart(p.date, new Date(iso)) < 24 * 60);
  const cases = [
    ['new', '2026-02-17T12:01:00Z', 30], // annular solar eclipse
    ['full', '2026-03-03T11:38:00Z', 30], // total lunar eclipse
    ['new', '2026-08-12T17:37:00Z', 30], // total solar eclipse
    ['full', '2026-08-28T04:18:00Z', 30], // partial lunar eclipse
    ['new', '2026-12-09T00:52:00Z', 60],
  ];
  for (const [type, iso, tol] of cases) {
    const p = find(type, iso);
    assert.ok(p, `missing ${type} moon near ${iso}`);
    assert.ok(minutesApart(p.date, new Date(iso)) < tol, `${type} moon ${p.date.toISOString()} vs ${iso}`);
  }
});

test('moon illumination is ~0 at new moon and ~1 at full moon', () => {
  assert.ok(moonIllumination(new Date('2026-08-12T17:37:00Z')).fraction < 0.01);
  assert.ok(moonIllumination(new Date('2026-03-03T11:38:00Z')).fraction > 0.99);
});

test('sun barely clears the horizon in Fairbanks at the December solstice', () => {
  let max = -90;
  for (let h = 18; h <= 26; h += 0.05) {
    const t = new Date(Date.UTC(2026, 11, 21) + h * 3600000);
    max = Math.max(max, sunPosition(t, 64.84, -147.72).altitude);
  }
  assert.ok(Math.abs(max - 1.7) < 0.4, `max altitude ${max}`);
});

test('subsolar point at the June solstice', () => {
  const p = subsolarPoint(new Date('2026-06-21T12:00:00Z'));
  assert.ok(Math.abs(p.lat - 23.44) < 0.1, `lat ${p.lat}`);
  assert.ok(Math.abs(p.lon) < 1.5, `lon ${p.lon}`);
});

test('Fairbanks sunset on the solstice is mid-afternoon local time', () => {
  const xs = sunCrossings(new Date('2026-12-21T18:00:00Z'), 64.84, -147.72, -0.833, 12);
  const set = xs.find((x) => !x.rising);
  assert.ok(set, 'no sunset found');
  const localHours = (set.date.getUTCHours() + set.date.getUTCMinutes() / 60 - 9 + 24) % 24;
  assert.ok(localHours > 14.3 && localHours < 15.0, `sunset ${set.date.toISOString()}`);
});

test('geomagnetic latitudes are in the expected range', () => {
  const d = new Date('2026-12-01T00:00:00Z');
  const cases = [
    ['Fairbanks', 64.84, -147.72, 63, 66.5],
    ['Tromsø', 69.65, 18.96, 65.5, 68.5],
    ['Minneapolis', 44.98, -93.27, 52.5, 55],
    ['London', 51.51, -0.13, 52.5, 55],
    ['Reykjavík', 64.15, -21.94, 68, 71],
  ];
  for (const [name, lat, lon, lo, hi] of cases) {
    const { mlat } = toMagnetic(lat, lon, d);
    assert.ok(mlat > lo && mlat < hi, `${name} mlat ${mlat.toFixed(2)}`);
  }
  assert.ok(toMagnetic(-45.03, 168.66, d).mlat < -48, 'Queenstown should be far south magnetically');
});

test('magnetic midnight falls in the late evening for Scandinavia and after midnight for Alaska', () => {
  const tromso = magneticMidnights(new Date('2026-12-01T12:00:00Z'), 69.65, 18.96, 24)[0];
  const tUT = tromso.getUTCHours() + tromso.getUTCMinutes() / 60;
  assert.ok(tUT > 20 && tUT < 23.5, `Tromsø magnetic midnight ${tromso.toISOString()}`);
  const fbx = magneticMidnights(new Date('2026-12-01T00:00:00Z'), 64.84, -147.72, 24)[0];
  const fUT = fbx.getUTCHours() + fbx.getUTCMinutes() / 60;
  assert.ok(fUT > 9 && fUT < 12.5, `Fairbanks magnetic midnight ${fbx.toISOString()}`);
});

test('distance, bearing and elevation helpers', () => {
  assert.ok(Math.abs(angularDistance(60, 10, 61, 10) - 1) < 1e-6);
  assert.ok(Math.abs(bearingTo(60, 10, 70, 10)) < 1e-6);
  assert.ok(Math.abs(bearingTo(60, 10, 60, 11) - 89.57) < 0.1);
  assert.ok(elevationAngle(0, 110) > 89);
  const e = elevationAngle(600, 110);
  assert.ok(e > 4 && e < 8, `elevation ${e}`);
});
