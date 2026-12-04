/** Shared metre-space V27 navigation. It never makes a render mesh a collision surface. */
export type AirportPoint = readonly [number, number, number];
export type AirportBox = readonly [number, number, number, number, number, number];
type Rectangle = readonly [number, number, number, number];
type Level = readonly [number, number, number, number, number];
type Ramp = readonly [number, number, number, number, number, number];
type Triangle = readonly [AirportPoint, AirportPoint, AirportPoint];

export interface AirportNavigationData {
  collisionBoxes: readonly AirportBox[];
  walkSurfaces: readonly Level[];
  staticRamps: readonly Ramp[];
  physicsV4: {
    collisionGridM: number;
    terrainTriangles: readonly Triangle[];
    ceilingSurfaces: readonly Level[];
  };
  passengerV5: { surfaceApertures: readonly Rectangle[] };
}

export const airportDistance = (a: AirportPoint, b: AirportPoint) => Math.hypot(a[0] - b[0], a[2] - b[2]);
export const airportOverlap = (x: number, z: number, p: Rectangle, radius = 0) =>
  x + radius >= p[0] && x - radius <= p[2] && z + radius >= p[1] && z - radius <= p[3];

export function airportCapsuleBox(x: number, z: number, feet: number, radius: number, height: number,
  box: AirportBox): boolean {
  const dx = Math.max(box[0] - x, 0, x - box[2]);
  const dz = Math.max(box[1] - z, 0, z - box[3]);
  const dy = Math.max(box[4] - (feet + height - radius), 0, feet + radius - box[5]);
  return dx * dx + dy * dy + dz * dz < (radius - 0.002) ** 2;
}

class AirportSpatialIndex<T> {
  private readonly cells = new Map<number, T[]>();
  constructor(private readonly cellSize: number) {}

  private key(x: number, z: number) { return x * 16384 + z; }

  add(bounds: Rectangle, item: T) {
    for (let x = Math.floor(bounds[0] / this.cellSize); x <= Math.floor(bounds[2] / this.cellSize); x++) {
      for (let z = Math.floor(bounds[1] / this.cellSize); z <= Math.floor(bounds[3] / this.cellSize); z++) {
        const key = this.key(x, z);
        const current = this.cells.get(key);
        if (current) current.push(item);
        else this.cells.set(key, [item]);
      }
    }
  }

  near(x: number, z: number, radius = 0): readonly T[] {
    const a = Math.floor((x - radius) / this.cellSize);
    const b = Math.floor((z - radius) / this.cellSize);
    if (radius === 0) return this.cells.get(this.key(a, b)) ?? [];
    const c = Math.floor((x + radius) / this.cellSize);
    const d = Math.floor((z + radius) / this.cellSize);
    if (a === c && b === d) return this.cells.get(this.key(a, b)) ?? [];
    const result = new Set<T>();
    for (let i = a; i <= c; i++) {
      for (let j = b; j <= d; j++) {
        const cell = this.cells.get(this.key(i, j));
        if (cell) for (const value of cell) result.add(value);
      }
    }
    return [...result];
  }
}

interface IndexedTriangle {
  a: AirportPoint;
  b: AirportPoint;
  c: AirportPoint;
  inverseDet: number;
}

function rampBounds(ramp: Ramp): Rectangle {
  return [ramp[0], Math.min(ramp[2], ramp[3]), ramp[1], Math.max(ramp[2], ramp[3])];
}
function rampHeight(ramp: Ramp, z: number): number {
  return ramp[4] + (ramp[5] - ramp[4]) * (z - ramp[2]) / (ramp[3] - ramp[2]);
}

export class AirportNavigation {
  private readonly colliders: AirportSpatialIndex<AirportBox>;
  private readonly floors: AirportSpatialIndex<Level>;
  private readonly ceilings: AirportSpatialIndex<Level>;
  private readonly ramps: AirportSpatialIndex<Ramp>;
  private readonly triangles: AirportSpatialIndex<IndexedTriangle>;

  constructor(private readonly data: AirportNavigationData) {
    const size = data.physicsV4.collisionGridM;
    this.colliders = new AirportSpatialIndex(size);
    this.floors = new AirportSpatialIndex(size);
    this.ceilings = new AirportSpatialIndex(size);
    this.ramps = new AirportSpatialIndex(size);
    this.triangles = new AirportSpatialIndex(size * 4);
    for (const b of data.collisionBoxes) this.colliders.add([b[0], b[1], b[2], b[3]], b);
    for (const level of data.walkSurfaces) this.floors.add([level[0], level[1], level[2], level[3]], level);
    for (const level of data.physicsV4.ceilingSurfaces) this.ceilings.add([level[0], level[1], level[2], level[3]], level);
    for (const ramp of data.staticRamps) this.ramps.add(rampBounds(ramp), ramp);
    for (const [a, b, c] of data.physicsV4.terrainTriangles) {
      const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (Math.abs(det) <= 1e-8) continue;
      const bounds: Rectangle = [Math.min(a[0], b[0], c[0]), Math.min(a[2], b[2], c[2]),
        Math.max(a[0], b[0], c[0]), Math.max(a[2], b[2], c[2])];
      this.triangles.add(bounds, { a, b, c, inverseDet: 1 / det });
    }
  }

  nearbyColliders(x: number, z: number, radius: number): readonly AirportBox[] {
    return this.colliders.near(x, z, radius);
  }

  blocked(x: number, z: number, feetY: number, radius = 0.32, height = 1.78): boolean {
    return this.colliders.near(x, z, radius).some(box => airportCapsuleBox(x, z, feetY, radius, height, box));
  }

  terrainHeight(x: number, z: number): number | null {
    let highest = -Infinity;
    for (const { a, b, c, inverseDet } of this.triangles.near(x, z)) {
      const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) * inverseDet;
      const v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) * inverseDet;
      const w = 1 - u - v;
      if (u >= -1e-6 && v >= -1e-6 && w >= -1e-6) highest = Math.max(highest, u * a[1] + v * b[1] + w * c[1]);
    }
    return highest > -Infinity ? highest : null;
  }

  floorHeight(x: number, z: number, feetY: number, maxStep = .31, dynamicHeight?: number | null): number | null {
    const top = feetY + maxStep;
    const inHole = this.data.passengerV5.surfaceApertures.some(bounds => airportOverlap(x, z, bounds));
    const terrain = inHole ? null : this.terrainHeight(x, z);
    let highest = terrain !== null && terrain <= top ? terrain : -Infinity;
    if (dynamicHeight != null && dynamicHeight <= top) highest = Math.max(highest, dynamicHeight);
    for (const floor of this.floors.near(x, z)) {
      if (floor[4] <= top && (floor[4] < -.5 || !inHole) &&
        airportOverlap(x, z, [floor[0], floor[1], floor[2], floor[3]])) highest = Math.max(highest, floor[4]);
    }
    for (const ramp of this.ramps.near(x, z)) {
      if (!airportOverlap(x, z, rampBounds(ramp))) continue;
      const y = rampHeight(ramp, z);
      if (y <= top) highest = Math.max(highest, y);
    }
    return highest > -Infinity ? highest : null;
  }

  ceilingAt(x: number, z: number, feetY: number, topY: number, radius = .32): number {
    let ceiling = Infinity;
    for (const floor of this.ceilings.near(x, z, radius)) {
      if (floor[4] > feetY + .2 && floor[4] < topY &&
        airportOverlap(x, z, [floor[0], floor[1], floor[2], floor[3]], radius)) ceiling = Math.min(ceiling, floor[4]);
    }
    for (const ramp of this.ramps.near(x, z)) {
      if (!airportOverlap(x, z, rampBounds(ramp))) continue;
      const underside = rampHeight(ramp, z) - .18;
      if (underside > feetY + .2 && underside < topY) ceiling = Math.min(ceiling, underside);
    }
    for (const box of this.colliders.near(x, z, radius)) {
      if (box[4] > feetY + .2 && box[4] < topY &&
        airportOverlap(x, z, [box[0], box[1], box[2], box[3]], radius)) ceiling = Math.min(ceiling, box[4]);
    }
    return ceiling;
  }
}
