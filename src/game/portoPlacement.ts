import canalOutline from './portoCanal.json';

// One rigid placement for geometry, collisions, navigation and maps.
export const PORTO_ORIGIN = { x: 100, y: 0, z: 4100 } as const;
export const PORTO_YAW = 0.55;
export const PORTO_HALF = 1000;
export const PORTO_SEAM = 200;
const cos = Math.cos(PORTO_YAW);
const sin = Math.sin(PORTO_YAW);

export function portoToWorld(x: number, y: number, z: number) {
  return { x: PORTO_ORIGIN.x + cos * x + sin * z, y: PORTO_ORIGIN.y + y,
    z: PORTO_ORIGIN.z - sin * x + cos * z };
}

export function worldToPorto(x: number, y: number, z: number) {
  const dx = x - PORTO_ORIGIN.x, dz = z - PORTO_ORIGIN.z;
  return { x: cos * dx - sin * dz, y: y - PORTO_ORIGIN.y, z: sin * dx + cos * dz };
}

export function isPortoReplacementArea(x: number, z: number, margin = 0): boolean {
  const bound = PORTO_HALF + margin;
  if (Math.abs(x - PORTO_ORIGIN.x) > Math.SQRT2 * bound || Math.abs(z - PORTO_ORIGIN.z) > Math.SQRT2 * bound) return false;
  const local = worldToPorto(x, 0, z);
  return Math.max(Math.abs(local.x), Math.abs(local.z)) <= bound;
}

export function portoCoastZ(x: number): number {
  return 765 + 55 * Math.sin(x / 185) + 36 * Math.sin(x / 92 + 1.7)
    - 88 * Math.exp(-(((x - 330) / 190) ** 2)) + 42 * Math.exp(-(((x + 590) / 150) ** 2));
}

export function portoAnalyticHeight(x: number, z: number): number {
  const rise = Math.max(0, Math.min(1, (620 - z) / 1500));
  return 3.2 + 0.40 * rise ** 1.6 * (30 + 114 * Math.exp(-(((x + 480) / 440) ** 2) - ((z + 790) / 480) ** 2)
    + 89 * Math.exp(-(((x - 650) / 340) ** 2) - ((z + 680) / 510) ** 2) + 22 * Math.sin(x / 185 + z / 310) ** 2);
}

function inCanal(x: number, z: number): boolean {
  if (x < -606 || x > -530 || z < -33 || z > 860) return false;
  let inside = false;
  for (let i = 0, j = canalOutline.length - 1; i < canalOutline.length; j = i++) {
    const [ax, az] = canalOutline[i], [bx, bz] = canalOutline[j];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) inside = !inside;
  }
  return inside;
}

function beachWidth(x: number): number {
  return 22 + 10 * Math.sin((x - 500) / 83) ** 2 + 9 * Math.sin((x - 480) / 157) ** 2;
}

/** The city shore includes the authored beach below the seawall. */
export function portoWaterlineZ(x: number): number {
  return portoCoastZ(x) + (x >= 500 && x <= 985 ? beachWidth(x) * .96 : 0);
}

export function portoGroundHeight(x: number, z: number): number {
  if (inCanal(x, z)) return -1.5;
  const shore = portoCoastZ(x);
  if (z <= shore) return portoAnalyticHeight(x, z);
  // Positive-X coast is the supplied beach. Its waterproof surface tapers to the sea.
  if (x >= 500 && x <= 985) {
    const width = beachWidth(x);
    if (z - shore < width * 0.96) return Math.max(0.04, 3.24 * (1 - (z - shore) / width));
  }
  return -Math.min(28, 0.3 + (z - shore) * 0.075);
}

export function portoBlendWeight(localX: number, localZ: number): number {
  const t = Math.max(0, Math.min(1, (Math.max(Math.abs(localX), Math.abs(localZ)) - PORTO_HALF) / PORTO_SEAM));
  return 1 - t * t * (3 - 2 * t);
}
