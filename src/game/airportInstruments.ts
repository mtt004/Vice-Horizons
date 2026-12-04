import * as THREE from 'three';
import { clamp } from './geoMath';
import { getAirportFlightReadings, type AirportAircraft } from './airportFlight';

const SIZE = 512;
const GREEN = '#83f0a4';
const WHITE = '#edf1e8';
const CYAN = '#72d8ef';
const AMBER = '#ffc465';
const MAGENTA = '#ed93f4';

type Reading = ReturnType<typeof getAirportFlightReadings>;
const pad = (n: number, precision = 0) => Math.round(n).toString().padStart(precision, '0');

function paintPanel(ctx: CanvasRenderingContext2D, a: AirportAircraft, r: Reading): void {
  function text(value: string | number, x: number, y: number, size = 22, color = WHITE, align: CanvasTextAlign = 'left') {
    ctx.fillStyle = color;
    ctx.font = size + 'px monospace';
    ctx.textAlign = align;
    ctx.fillText(String(value), x, y);
  }
  function line(x: number, y: number, x2: number, y2: number, color = WHITE, width = 2) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  function rect(x: number, y: number, w: number, h: number, fill: string, stroke?: string) {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, w, h);
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, w, h);
    }
  }
  function arc(x: number, y: number, radius: number, color: string, width: number, from = 0, to = 2 * Math.PI) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(x, y, radius, from, to);
    ctx.stroke();
  }

  rect(0, 0, 3 * SIZE, SIZE, '#061017');

  // Primary flight display. The horizon moves behind the fixed aircraft symbol.
  text(a.s.id.startsWith('a') ? 'PFD   MANUAL' : 'PFD   FLT DIR', 16, 30, 22, GREEN);
  text(r.stall ? 'STALL' : r.grounded ? 'GROUND' : 'FLIGHT', 500, 30, 20, r.stall ? AMBER : GREEN, 'right');
  ctx.save();
  ctx.beginPath();
  ctx.rect(104, 54, 287, 338);
  ctx.clip();
  ctx.translate(247.5, 219);
  ctx.rotate(-r.bank * Math.PI / 180);
  const horizon = r.pitch * 5.2;
  rect(-720, -720, 1440, 720 + horizon, '#276fa7');
  rect(-720, horizon, 1440, 720 - horizon, '#855532');
  line(-720, horizon, 720, horizon, WHITE, 4);
  for (let degrees = -40; degrees <= 40; degrees += 5) {
    if (!degrees) continue;
    const y = horizon - degrees * 5.2;
    const major = degrees % 10 === 0;
    const length = major ? 65 : 28;
    line(-length, y, length, y);
    if (major) {
      text(Math.abs(degrees), -length - 9, y + 7, 18, WHITE, 'right');
      text(Math.abs(degrees), length + 9, y + 7, 18);
    }
  }
  ctx.restore();
  for (let degrees = -60; degrees <= 60; degrees += 15) {
    const angle = degrees * Math.PI / 180;
    const x = Math.sin(angle), y = Math.cos(angle);
    line(247 + x * 132, 219 - y * 132, 247 + x * 144, 219 - y * 144);
  }
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(247, 83);
  ctx.lineTo(238, 101);
  ctx.lineTo(256, 101);
  ctx.fill();
  for (const side of [-1, 1]) {
    line(247 + side * 69, 219, 247 + side * 25, 219, AMBER, 6);
    line(247 + side * 25, 219, 247 + side * 25, 229, AMBER, 5);
  }
  arc(247, 219, 5, AMBER, 3);

  function tape(x: number, width: number, value: number, step: number, pixels: number, unit: string) {
    rect(x, 54, width, 338, '#192831', '#71848a');
    ctx.save();
    ctx.beginPath();
    ctx.rect(x + 2, 56, width - 4, 334);
    ctx.clip();
    const start = Math.floor(value / step) * step;
    for (let i = -9; i <= 9; i++) {
      const tick = start + i * step;
      if (tick < 0) continue;
      const y = 219 + (value - tick) * pixels;
      line(x + width - 17, y, x + width - 3, y);
      text(tick, x + width - 21, y + 6, 21, WHITE, 'right');
    }
    ctx.restore();
    rect(x + 1, 198, width - 2, 43, '#061015', CYAN);
    text(pad(value), x + width / 2, 230, 28, WHITE, 'center');
    text(unit, x + width / 2, 51, 16, CYAN, 'center');
  }
  tape(7, 94, r.ias, 10, 4, 'IAS KT');
  tape(394, 90, r.altitude, 100, 0.44, 'ALT FT');
  line(496, 94, 496, 345, '#7e969b');
  for (const mark of [-2000, -1000, 0, 1000, 2000]) line(490, 219 - mark * 0.055, 500, 219 - mark * 0.055);
  const pointer = 219 - clamp(r.verticalSpeed, -2200, 2200) * 0.055;
  line(501, pointer, 488, pointer, GREEN, 4);
  rect(9, 401, 494, 42, '#15232b', '#647b82');
  text('V/S', 19, 429, 19, CYAN);
  text((r.verticalSpeed >= 0 ? '+' : '') + Math.round(r.verticalSpeed) + ' FPM', 493, 430, 32, WHITE, 'right');
  rect(9, 449, 494, 54, '#17252c', '#647b82');
  for (let d = -30; d <= 30; d += 10) {
    const x = 256 + d * 6;
    line(x, 454, x, 465);
    text(pad((r.heading + d + 360) % 360, 3), x, 487, 19, WHITE, 'center');
  }
  rect(223, 449, 66, 34, '#061015', MAGENTA);
  text(pad(Math.round(r.heading) % 360, 3), 256, 475, 26, WHITE, 'center');

  // Navigation display. Airport-local bearings retain the authored runway headings.
  ctx.save();
  ctx.translate(SIZE, 0);
  text('NAV  ·  PORTO VENTURA', 16, 29, 22, GREEN);
  text('HDG ' + pad(Math.round(r.heading) % 360, 3) + '°', 256, 65, 30, WHITE, 'center');
  const cx = 256, cy = 268, radius = 172;
  arc(cx, cy, radius, '#8fa8ac', 3);
  arc(cx, cy, radius * 0.5, '#3d646c', 2);
  const cardinal = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' } as Record<number, string>;
  for (let degrees = 0; degrees < 360; degrees += 10) {
    const angle = (degrees - r.heading) * Math.PI / 180;
    const x = Math.sin(angle), y = Math.cos(angle);
    line(cx + x * radius, cy - y * radius, cx + x * (radius - 10), cy - y * (radius - 10));
    if (degrees % 30 === 0) text(cardinal[degrees] ?? degrees / 10, cx + x * (radius - 29),
      cy - y * (radius - 29) + 7, 19, WHITE, 'center');
  }
  const distance = Math.hypot(a.p[0], a.p[2] + 470) / 1852;
  const bearing = Math.atan2(-a.p[0], a.p[2] + 470) - r.heading * Math.PI / 180;
  const range = Math.min(130, distance * 42);
  const markerX = cx + Math.sin(bearing) * range, markerY = cy - Math.cos(bearing) * range;
  line(cx, cy, markerX, markerY, MAGENTA);
  ctx.strokeRect(markerX - 5, markerY - 5, 10, 10);
  text('PV INTL', markerX + 9, markerY - 5, 18, MAGENTA);
  line(cx, cy - 18, cx, cy + 20, WHITE, 4);
  line(cx - 22, cy + 4, cx + 22, cy + 4, WHITE, 4);
  line(cx - 8, cy + 19, cx + 8, cy + 19, WHITE, 3);
  text('GS ' + Math.round(a.v * 1.943844) + ' KT', 19, 465, 22, CYAN);
  text('PV ' + distance.toFixed(1) + ' NM', 493, 465, 22, GREEN, 'right');
  text('TAS ' + Math.round(r.tas) + ' KT', 19, 495);
  text('RWY 09 / 27', 493, 495, 19, WHITE, 'right');
  ctx.restore();

  // Engine and configuration display. These values come from each airframe.
  ctx.save();
  ctx.translate(2 * SIZE, 0);
  text(a.s.id.startsWith('a') ? 'ECAM  ·  ENGINE' : 'EICAS  ·  ENGINE', 16, 29, 22, GREEN);
  for (let engine = 0; engine < 2; engine++) {
    const x = 137 + engine * 238, y = 152;
    arc(x, y, 83, '#667d85', 3);
    arc(x, y, 70, GREEN, 7, Math.PI * 0.76, Math.PI * (0.76 + 1.47 * clamp(r.engine / 100, 0, 1)));
    text(pad(r.engine) + '%', x, y + 11, 37, WHITE, 'center');
    text('ENG ' + (engine + 1), x, y + 46, 20, CYAN, 'center');
  }
  text('THR CMD ' + pad(r.throttle) + '%', 256, 270, 24, CYAN, 'center');
  rect(18, 294, 476, 37, '#16272f', '#5b777d');
  rect(22, 298, 468 * r.throttle / 100, 29, '#539a75');
  text('FLAPS  ' + r.flaps, 20, 371, 27, GREEN);
  text('GEAR  ' + (r.gear ? 'DOWN' : 'UP'), 20, 412, 27, r.gear ? GREEN : CYAN);
  text('PARK BRK  ' + (r.brake ? 'ON' : 'OFF'), 20, 453, 26, r.brake ? AMBER : GREEN);
  text(r.damage > 0 ? 'DAMAGE ' + pad(r.damage) + '%' : 'CONFIG NORMAL', 20, 492, 23, r.damage > 0 ? AMBER : GREEN);
  ctx.restore();
}

/** A single cockpit atlas, updated only for the viewed aircraft. */
export class AirportInstruments {
  readonly texture: THREE.CanvasTexture;
  private readonly context: CanvasRenderingContext2D;
  private last: AirportAircraft | null = null;
  private refreshAt = -Infinity;
  private stamp = '';

  constructor() {
    const canvas = document.createElement('canvas');
    canvas.width = 3 * SIZE;
    canvas.height = SIZE;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Airport cockpit Canvas2D context unavailable');
    this.context = context;
    this.texture = new THREE.CanvasTexture(canvas);
    this.texture.name = 'Porto Ventura live cockpit displays';
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.flipY = false;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
  }

  update(a: AirportAircraft, nowSeconds: number): void {
    if (this.last === a && nowSeconds < this.refreshAt) return;
    this.refreshAt = nowSeconds + 0.08;
    const reading = getAirportFlightReadings(a);
    const stamp = [a.p[0].toFixed(0), a.p[2].toFixed(0), ...Object.values(reading)
      .map(value => typeof value === 'number' ? value.toFixed(1) : value)].join('|');
    if (this.last === a && stamp === this.stamp) return;
    this.last = a;
    this.stamp = stamp;
    paintPanel(this.context, a, reading);
    this.texture.needsUpdate = true;
  }

  dispose(): void { this.texture.dispose(); }
}
