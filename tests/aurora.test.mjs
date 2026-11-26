import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTime, rowsOf, parseKpForecast, parseKpNow, parseOvation, sampleOvation, auroraInView, parseRtsw,
  parseOutlook, latestGeomagAlert, kpForHorizon, chanceFromKp, kpAt,
} from '../js/aurora.js';

test('SWPC time tags are read as UTC in both styles', () => {
  assert.equal(parseTime('2026-11-26 12:00:00.000').toISOString(), '2026-11-26T12:00:00.000Z');
  assert.equal(parseTime('2026-11-26T12:00:00').toISOString(), '2026-11-26T12:00:00.000Z');
  assert.equal(parseTime('2026-11-26T12:00:00Z').toISOString(), '2026-11-26T12:00:00.000Z');
  assert.equal(parseTime('nonsense'), null);
});

test('Kp forecast parses the pre-2026 array layout and the 2026 key/value layout', () => {
  const legacy = [['time_tag', 'kp', 'observed', 'noaa_scale'], ['2026-03-01 00:00:00', '2.33', 'observed', null], ['2026-03-01 03:00:00', '5.00', 'predicted', 'G1']];
  const modern = [{ time_tag: '2026-04-01T00:00:00', kp: 2.33, observed: 'observed', noaa_scale: null }, { time_tag: '2026-04-01T03:00:00', kp: 5, observed: 'predicted', noaa_scale: 'G1' }];
  for (const json of [legacy, modern]) {
    const rows = parseKpForecast(json);
    assert.equal(rows.length, 2);
    assert.equal(rows[1].kp, 5);
    assert.equal(rows[1].kind, 'predicted');
    assert.equal(kpAt(rows, new Date(rows[1].start.valueOf() + 3600000)).kp, 5);
  }
  assert.equal(rowsOf([{ Kp: 3 }])[0].kp, 3, 'keys are case-insensitive');
});

test('1-minute Kp picks the newest estimate', () => {
  const k = parseKpNow([{ time_tag: '2026-11-26T10:00:00', kp_index: 2, estimated_kp: 2.33 }, { time_tag: '2026-11-26T10:01:00', kp_index: 3, estimated_kp: 3.67 }]);
  assert.equal(k.kp, 3.67);
});

test('OVATION grid sampling and aurora-in-view', () => {
  const coords = [];
  for (let lon = 0; lon < 360; lon++) for (let lat = -90; lat <= 90; lat++) coords.push([lon, lat, lat === 70 ? 60 : 0]);
  const { grid } = parseOvation({ 'Observation Time': '2026-11-26T10:00:00Z', 'Forecast Time': '2026-11-26T10:35:00Z', coordinates: coords });
  assert.equal(sampleOvation(grid, 70, -150), 60);
  assert.ok(Math.abs(sampleOvation(grid, 69.5, 10) - 30) < 1e-6);
  const near = auroraInView(grid, 68, -150); // 2 degrees south of the band
  assert.ok(near.view > 55 && near.here === 0, JSON.stringify(near));
  assert.ok(near.bearing < 1 || near.bearing > 359, 'aurora is due north');
  const far = auroraInView(grid, 60, -150); // 10 degrees away: out of sight
  assert.equal(Math.round(far.view), 0);
});

test('solar wind uses the active spacecraft and the newest minute', () => {
  const rows = [
    { time_tag: '2026-11-26T10:02:00', active: false, source: 'ACE', bz_gsm: 9 },
    { time_tag: '2026-11-26T10:01:00', active: true, source: 'SOLAR-1', bz_gsm: -7.5 },
    { time_tag: '2026-11-26T10:00:00', active: true, source: 'SOLAR-1', bz_gsm: -6 },
  ];
  const r = parseRtsw(rows, 'bz_gsm');
  assert.equal(r.latest.value, -7.5);
  assert.equal(r.latest.source, 'SOLAR-1');
  assert.equal(r.history.length, 2);
});

test('27-day outlook and alerts', () => {
  const txt = ':Issued: 2026 Nov 23 0215 UTC\n#   UTC      Radio Flux   Planetary   Largest\n2026 Nov 23     120          10          3\n2026 Nov 24     118          22          5\n';
  const o = parseOutlook(txt);
  assert.equal(o.days.length, 2);
  assert.equal(o.days[1].kp, 5);
  assert.equal(o.issued.toISOString(), '2026-11-23T02:15:00.000Z');
  const alert = latestGeomagAlert([{ product_id: 'A20F', issue_datetime: '2026-11-26 09:00:00.000', message: 'Space Weather Message Code: WATA20\r\n\r\nWATCH: Geomagnetic Storm Category G1 Predicted\r\n' }], new Date('2026-11-26T12:00:00Z'));
  assert.equal(alert.kind, 'Watch');
  assert.match(alert.text, /G1/);
});

test('Kp thresholds behave sensibly', () => {
  assert.equal(kpForHorizon(70), 0);
  assert.ok(Math.abs(kpForHorizon(53.4) - 5.05) < 0.05);
  assert.ok(chanceFromKp(7, 53.4) > chanceFromKp(4, 53.4));
  assert.ok(chanceFromKp(2, 53.4) < 5);
});
