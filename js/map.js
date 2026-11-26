// Polar sky map: the auroral oval from NOAA's OVATION model, day/night
// shading, coastlines, and the ring of sky you can see from your spot.
// Azimuthal equidistant projection centred on the pole of your hemisphere,
// rotated so your meridian points down: up on the map is toward the pole.

import { subsolarPoint, geomagneticPole, destinationPoint } from './astro.js';
import { sampleOvation } from './aurora.js';

const RAD = Math.PI / 180;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const PALETTES = {
  night: {
    skyIn: '#1a2b57', skyOut: '#0c1633', day: [150, 178, 235], land: 'rgba(170,190,235,0.13)',
    coast: 'rgba(185,205,245,0.42)', grid: 'rgba(185,205,245,0.13)', text: 'rgba(222,232,250,0.78)',
    ink: '#eef3fc', surface: '#0c1633', lo: [24, 196, 128], hi: [214, 255, 232], ring: 'rgba(238,243,252,0.7)',
  },
  red: {
    skyIn: '#2a0705', skyOut: '#120201', day: [150, 40, 30], land: 'rgba(200,60,45,0.12)',
    coast: 'rgba(230,80,60,0.38)', grid: 'rgba(230,80,60,0.13)', text: 'rgba(255,110,90,0.75)',
    ink: '#ff8a78', surface: '#120201', lo: [130, 16, 10], hi: [255, 140, 120], ring: 'rgba(255,120,100,0.7)',
  },
};

export function decodeLand(topo) {
  const [sx, sy] = topo.transform.scale;
  const [tx, ty] = topo.transform.translate;
  const arcs = topo.arcs.map((arc) => {
    let x = 0, y = 0;
    return arc.map(([dx, dy]) => { x += dx; y += dy; return [x * sx + tx, y * sy + ty]; });
  });
  const ring = (idx) => {
    const pts = [];
    idx.forEach((i, n) => {
      const a = i >= 0 ? arcs[i] : arcs[~i].slice().reverse();
      pts.push(...(n ? a.slice(1) : a));
    });
    return pts;
  };
  const obj = topo.objects.land;
  const geoms = obj.type === 'GeometryCollection' ? obj.geometries : [obj];
  const rings = [];
  for (const g of geoms) {
    if (g.type === 'Polygon') g.arcs.forEach((r) => rings.push(ring(r)));
    if (g.type === 'MultiPolygon') g.arcs.forEach((p) => p.forEach((r) => rings.push(ring(r))));
  }
  return rings;
}

export class PolarMap {
  constructor(canvas, { onPick, onHover } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.state = { lat: 64.84, lon: -147.72, grid: null, land: null, mode: 'night', label: '' };
    this.onPick = onPick;
    this.onHover = onHover;
    this.observer = new ResizeObserver(() => this.draw());
    this.observer.observe(canvas);
    canvas.addEventListener('click', (e) => {
      const p = this.unproject(...this.eventXY(e));
      if (p && this.onPick) this.onPick(p.lat, p.lon);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.onHover) return;
      const p = this.unproject(...this.eventXY(e));
      this.onHover(p ? { ...p, value: this.state.grid ? sampleOvation(this.state.grid, p.lat, p.lon) : null } : null);
    });
    canvas.addEventListener('pointerleave', () => this.onHover && this.onHover(null));
  }

  set(patch) {
    Object.assign(this.state, patch);
    this.draw();
  }

  eventXY(e) {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  geometry() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const R = Math.min(w, h) / 2 - 2;
    const absLat = Math.abs(this.state.lat);
    const rim = absLat >= 62 ? 50 : Math.min(50, Math.max(0, absLat - 12));
    return { w, h, cx: w / 2, cy: h / 2, R, rim, k: R / (90 - rim), hemi: this.state.lat >= 0 ? 1 : -1, lon0: this.state.lon };
  }

  project(lat, lon, g = this.geometry()) {
    const r = (90 - g.hemi * lat) * g.k;
    const d = (lon - g.lon0) * RAD;
    return [g.cx + g.hemi * r * Math.sin(d), g.cy + r * Math.cos(d)];
  }

  unproject(x, y, g = this.geometry()) {
    const dx = (x - g.cx) * g.hemi, dy = y - g.cy;
    const r = Math.hypot(dx, dy);
    if (r > g.R) return null;
    const lat = g.hemi * (90 - r / g.k);
    let lon = g.lon0 + Math.atan2(dx, dy) / RAD;
    lon = ((((lon + 180) % 360) + 360) % 360) - 180;
    return { lat, lon };
  }

  /** Paint a low-resolution field (one value per pixel) for smooth scaling. */
  field(size, g, fn) {
    const off = document.createElement('canvas');
    off.width = off.height = size;
    const c = off.getContext('2d');
    const img = c.createImageData(size, size);
    const scale = (2 * g.R) / size;
    const sub = { ...g, cx: g.R, cy: g.R };
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        const p = this.unproject((i + 0.5) * scale, (j + 0.5) * scale, sub);
        if (!p) continue;
        const rgba = fn(p.lat, p.lon);
        if (!rgba) continue;
        const o = (j * size + i) * 4;
        img.data[o] = rgba[0]; img.data[o + 1] = rgba[1]; img.data[o + 2] = rgba[2]; img.data[o + 3] = rgba[3];
      }
    }
    c.putImageData(img, 0, 0);
    return off;
  }

  draw() {
    const { canvas, ctx } = this;
    const g = this.geometry();
    if (g.R < 20) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (canvas.width !== Math.round(g.w * dpr) || canvas.height !== Math.round(g.h * dpr)) {
      canvas.width = Math.round(g.w * dpr);
      canvas.height = Math.round(g.h * dpr);
    }
    const P = PALETTES[this.state.mode] || PALETTES.night;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, g.w, g.h);

    ctx.save();
    ctx.beginPath();
    ctx.arc(g.cx, g.cy, g.R, 0, Math.PI * 2);
    ctx.clip();

    const sky = ctx.createRadialGradient(g.cx, g.cy, 0, g.cx, g.cy, g.R);
    sky.addColorStop(0, P.skyIn);
    sky.addColorStop(1, P.skyOut);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, g.w, g.h);

    // daylight wash: full on the day side, fading through twilight to nothing at -12 degrees
    const ss = subsolarPoint(new Date());
    const sd = ss.lat * RAD;
    const daylight = this.field(96, g, (lat, lon) => {
      const s = Math.sin(lat * RAD) * Math.sin(sd) + Math.cos(lat * RAD) * Math.cos(sd) * Math.cos((lon - ss.lon) * RAD);
      const alt = Math.asin(s) / RAD;
      const t = Math.max(0, Math.min(1, (alt + 12) / 12));
      return t > 0 ? [...P.day, Math.round(t * 46)] : null;
    });
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(daylight, g.cx - g.R, g.cy - g.R, 2 * g.R, 2 * g.R);

    this.drawGraticule(ctx, g, P);
    if (this.state.land) this.drawLand(ctx, g, P);

    if (this.state.grid) {
      const grid = this.state.grid;
      const aurora = this.field(200, g, (lat, lon) => {
        if (g.hemi * lat < 35) return null;
        const v = sampleOvation(grid, lat, lon);
        if (v < 1.5) return null;
        const t = Math.min(1, (v - 1.5) / 60);
        const mix = (a, b) => Math.round(a + (b - a) * t ** 1.3);
        const alpha = 0.55 * smooth(1.5, 14, v) + 0.45 * smooth(14, 45, v);
        return [mix(P.lo[0], P.hi[0]), mix(P.lo[1], P.hi[1]), mix(P.lo[2], P.hi[2]), Math.round(255 * alpha)];
      });
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const canBlur = 'filter' in ctx;
      if (canBlur) ctx.filter = `blur(${Math.max(3, g.R / 40)}px)`;
      ctx.drawImage(aurora, g.cx - g.R, g.cy - g.R, 2 * g.R, 2 * g.R);
      if (canBlur) ctx.filter = `blur(${Math.max(1, g.R / 140)}px)`;
      ctx.globalAlpha = canBlur ? 0.6 : 0.85;
      ctx.drawImage(aurora, g.cx - g.R, g.cy - g.R, 2 * g.R, 2 * g.R);
      ctx.filter = 'none';
      ctx.restore();
    }

    // magnetic pole
    const mp = geomagneticPole(new Date());
    const [px, py] = this.project(g.hemi * mp.lat, g.hemi > 0 ? mp.lon : mp.lon + 180, g);
    ctx.strokeStyle = P.text;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(px - 4, py); ctx.lineTo(px + 4, py); ctx.moveTo(px, py - 4); ctx.lineTo(px, py + 4);
    ctx.stroke();

    this.drawYou(ctx, g, P);
    ctx.restore();

    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(g.cx, g.cy, g.R, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = P.text;
    ctx.font = '500 11px Archivo, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(g.hemi > 0 ? 'North Pole' : 'South Pole', g.cx, g.cy - 7);
    ctx.beginPath();
    ctx.arc(g.cx, g.cy, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }

  drawGraticule(ctx, g, P) {
    ctx.strokeStyle = P.grid;
    ctx.lineWidth = 1;
    ctx.fillStyle = P.text;
    ctx.font = '400 10px Archivo, system-ui, sans-serif';
    ctx.textAlign = 'left';
    for (let lat = 80; lat > g.rim; lat -= 10) {
      const r = (90 - lat) * g.k;
      ctx.beginPath();
      ctx.arc(g.cx, g.cy, r, 0, Math.PI * 2);
      ctx.stroke();
      const a = -Math.PI / 4;
      if (lat - g.rim >= 6) ctx.fillText(`${lat}°`, g.cx + r * Math.cos(a) + 3, g.cy + r * Math.sin(a) - 3);
    }
    for (let lon = -180; lon < 180; lon += 30) {
      const [x0, y0] = this.project(g.hemi * 80, lon, g);
      const [x1, y1] = this.project(g.hemi * Math.max(g.rim - 1, -89), lon, g);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
  }

  drawLand(ctx, g, P) {
    ctx.beginPath();
    for (const ring of this.state.land) {
      ring.forEach(([lon, lat], i) => {
        const [x, y] = this.project(lat, lon, g);
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      });
      ctx.closePath();
    }
    ctx.fillStyle = P.land;
    ctx.fill('evenodd');
    // coastlines without the antimeridian and pole seams that split polygons
    ctx.beginPath();
    for (const ring of this.state.land) {
      for (let i = 1; i < ring.length; i++) {
        const [lo0, la0] = ring[i - 1], [lo1, la1] = ring[i];
        if ((Math.abs(lo0) > 179.9 && Math.abs(lo1) > 179.9) || (Math.abs(la0) > 89.9 && Math.abs(la1) > 89.9)) continue;
        const [x0, y0] = this.project(la0, lo0, g);
        const [x1, y1] = this.project(la1, lo1, g);
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
      }
    }
    ctx.strokeStyle = P.coast;
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  drawYou(ctx, g, P) {
    const { lat, lon, label } = this.state;
    ctx.beginPath();
    for (let b = 0; b <= 360; b += 4) {
      const q = destinationPoint(lat, lon, b, 7.5);
      const [x, y] = this.project(q.lat, q.lon, g);
      if (b) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.strokeStyle = P.ring;
    ctx.lineWidth = 1;
    ctx.stroke();

    const [x, y] = this.project(lat, lon, g);
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.fillStyle = P.surface;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fillStyle = P.ink;
    ctx.fill();

    if (label) {
      ctx.font = '600 13px Archivo, system-ui, sans-serif';
      const tw = ctx.measureText(label).width;
      const lx = Math.min(Math.max(x, g.cx - g.R + tw / 2 + 8), g.cx + g.R - tw / 2 - 8);
      const ly = y + 22 > g.cy + g.R - 6 ? y - 14 : y + 22;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = P.surface;
      ctx.strokeText(label, lx, ly);
      ctx.fillStyle = P.ink;
      ctx.fillText(label, lx, ly);
    }
  }
}
