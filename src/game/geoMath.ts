import type { Vec2 } from './worldData';

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Deterministic 2D hash -> [0, 1]
 */
export function hash2D(ix: number, iz: number, seed = 20261121): number {
  let h = (ix * 374761393 + iz * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/**
 * Smooth 2D value noise in [-1, 1]
 */
export function valueNoise2D(x: number, z: number, seed = 20261121): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);

  const v = lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
  return v * 2 - 1;
}

export function fbm2D(
  x: number,
  z: number,
  octaves = 4,
  lacunarity = 2.05,
  gain = 0.5,
  seed = 20261121,
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(x * freq, z * freq, seed + i * 97);
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return sum / norm;
}

export function ridgedNoise2D(
  x: number,
  z: number,
  octaves = 4,
  lacunarity = 2.1,
  gain = 0.52,
  seed = 7319,
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let weight = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    let n = 1 - Math.abs(valueNoise2D(x * freq, z * freq, seed + i * 131));
    n = n * n * weight;
    weight = clamp(n * 1.6, 0.2, 1);
    sum += n * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return sum / norm;
}

export function pointInPolygon(x: number, z: number, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const zi = poly[i][1];
    const xj = poly[j][0];
    const zj = poly[j][1];
    const intersect =
      zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function distanceToSegmentSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-9) return wx * wx + wz * wz;
  const t = clamp((wx * vx + wz * vz) / lenSq, 0, 1);
  const dx = px - (ax + t * vx);
  const dz = pz - (az + t * vz);
  return dx * dx + dz * dz;
}

/**
 * Signed distance to a closed 2D polygon: positive inside, negative outside.
 */
export function signedDistanceToPolygon(x: number, z: number, poly: readonly Vec2[]): number {
  let minSq = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const dSq = distanceToSegmentSq(x, z, poly[j][0], poly[j][1], poly[i][0], poly[i][1]);
    if (dSq < minSq) minSq = dSq;
  }
  const dist = Math.sqrt(minSq);
  return pointInPolygon(x, z, poly) ? dist : -dist;
}

export function distanceToPolyline(x: number, z: number, pts: readonly Vec2[]): number {
  let minSq = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const dSq = distanceToSegmentSq(x, z, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    if (dSq < minSq) minSq = dSq;
  }
  return Math.sqrt(minSq);
}

/**
 * Centripetal-like Catmull-Rom 2D interpolation
 */
export function evalCatmullRom2D(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  t: number,
): Vec2 {
  const t2 = t * t;
  const t3 = t2 * t;
  const x =
    0.5 *
    (2 * p1[0] +
      (-p0[0] + p2[0]) * t +
      (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
      (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
  const z =
    0.5 *
    (2 * p1[1] +
      (-p0[1] + p2[1]) * t +
      (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
      (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
  return [x, z];
}

export function sampleSpline2D(points: readonly Vec2[], stepMeters = 20): Vec2[] {
  if (points.length < 2) return [...points];
  // Estimate total length first
  let totalLen = 0;
  for (let i = 0; i < points.length - 1; i++) {
    totalLen += Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]);
  }
  const segCount = Math.max(4, Math.ceil(totalLen / stepMeters));
  const out: Vec2[] = [];

  if (points.length === 2) {
    for (let i = 0; i <= segCount; i++) {
      const t = i / segCount;
      out.push([lerp(points[0][0], points[1][0], t), lerp(points[0][1], points[1][1], t)]);
    }
    return out;
  }

  const spans = points.length - 1;
  for (let s = 0; s < spans; s++) {
    const p0 = points[Math.max(0, s - 1)];
    const p1 = points[s];
    const p2 = points[s + 1];
    const p3 = points[Math.min(points.length - 1, s + 2)];
    const spanLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const subSteps = Math.max(2, Math.ceil(spanLen / stepMeters));
    for (let k = 0; k < subSteps; k++) {
      out.push(evalCatmullRom2D(p0, p1, p2, p3, k / subSteps));
    }
  }
  out.push(points[points.length - 1]);
  return out;
}
