import type { ColliderBox, WorldCollider } from './collisions';
import { pointInsideCollider } from './collisions';
import { clamp } from './geoMath';
import { portoToWorld, worldToPorto, isPortoReplacementArea } from './portoPlacement';
import { stepWalking, WALK_RADIUS, type WalkInput, type WalkPose } from './walking';
import type { StreetBusiness } from './streetFrontage';

type Point2 = readonly [number, number];
type Point3 = readonly [number, number, number];

interface Room {
  name: string;
  road: number;
  door: Point2;
  floor: number;
  room: readonly Point2[];
  approach: readonly Point2[];
}

interface WalkSurface {
  p: Point3;
  id: number | null;
  interior: string | null;
}

export interface PortoNavigation {
  readonly interiors: readonly Room[];
  readonly collision: { buildings: readonly { p: readonly Point2[]; bottom: number; top: number }[] };
  walkSample(x: number, z: number, y: number, road: number | null, oldX: number, oldZ: number,
    interior: string | null): WalkSurface | null;
}

const CELL = 32;
const QUERY_DISTANCE = 86;
const staffedLocations: Record<string, Pick<StreetBusiness, 'name' | 'kind'>> = {
  Officina_Tirreno: { name: 'Officina Tirreno', kind: 'garage' },
  Forno_Sant_Elia: { name: 'Forno Sant’Elia', kind: 'bakery' },
  PV11_Casa_Bottega_Rossi: { name: 'Bottega Rossi', kind: 'market' },
  Cartoleria_San_Michele: { name: 'Cartoleria San Michele', kind: 'market' },
};
const key = (x: number, z: number) => `${x}:${z}`;

function inPolygon(x: number, z: number, polygon: readonly Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, az] = polygon[i], [bx, bz] = polygon[j];
    if ((az > z) !== (bz > z) && x < ax + (bx - ax) * (z - az) / (bz - az)) inside = !inside;
  }
  return inside;
}

/** Production collision outlines remain available regardless of the render layer currently resident. */
export class PortoStreetPhysics {
  private readonly cells = new Map<string, ColliderBox[]>();
  private readonly indices = new WeakSet<WorldCollider>();
  private readonly found = new Set<ColliderBox>();
  private road: number | null = null;
  private interior: string | null = null;
  private readonly businesses: StreetBusiness[];

  constructor(private readonly navigation: PortoNavigation) {
    this.businesses = navigation.interiors.flatMap(room => {
      const business = staffedLocations[room.name];
      return business ? [{ ...business, ...portoToWorld(room.door[0], room.floor, room.door[1]) }] : [];
    });
    for (const { p, bottom, top } of navigation.collision.buildings) {
      for (let i = 0; i < p.length; i++) {
        const a = portoToWorld(p[i][0], bottom, p[i][1]);
        const b = portoToWorld(p[(i + 1) % p.length][0], top, p[(i + 1) % p.length][1]);
        const length = Math.hypot(a.x - b.x, a.z - b.z);
        if (length < 0.06) continue;
        const wall: ColliderBox = {
          x: (a.x + b.x) * 0.5, z: (a.z + b.z) * 0.5, yaw: Math.atan2(b.x - a.x, b.z - a.z),
          minY: a.y, maxY: b.y, halfWidth: 0.06, halfDepth: length * 0.5 + 0.06,
        };
        this.indices.add(wall);
        const maxX = Math.floor((Math.max(a.x, b.x) + 0.12) / CELL);
        const maxZ = Math.floor((Math.max(a.z, b.z) + 0.12) / CELL);
        for (let x = Math.floor((Math.min(a.x, b.x) - 0.12) / CELL); x <= maxX; x++) {
          for (let z = Math.floor((Math.min(a.z, b.z) - 0.12) / CELL); z <= maxZ; z++) {
            const id = key(x, z);
            const slot = this.cells.get(id) ?? [];
            slot.push(wall);
            this.cells.set(id, slot);
          }
        }
      }
    }
  }

  appendColliders(x: number, z: number, colliders: WorldCollider[]): void {
    if (!isPortoReplacementArea(x, z, QUERY_DISTANCE)) return;
    const reach = QUERY_DISTANCE;
    this.found.clear();
    const maxX = Math.floor((x + reach) / CELL);
    const maxZ = Math.floor((z + reach) / CELL);
    for (let ix = Math.floor((x - reach) / CELL); ix <= maxX; ix++) {
      for (let iz = Math.floor((z - reach) / CELL); iz <= maxZ; iz++) {
        for (const wall of this.cells.get(key(ix, iz)) ?? []) {
          if ((wall.x - x) ** 2 + (wall.z - z) ** 2 <= (reach + wall.halfDepth) ** 2) this.found.add(wall);
        }
      }
    }
    for (const wall of this.found) colliders.push(wall);
  }

  resetWalking(): void {
    this.road = null;
    this.interior = null;
  }

  get activeInterior(): string | null { return this.interior; }

  cameraInsideRoom(x: number, z: number): boolean {
    const room = this.navigation.interiors.find(candidate => candidate.name === this.interior);
    if (!room) return false;
    const local = worldToPorto(x, 0, z);
    return inPolygon(local.x, local.z, room.room);
  }

  appendBusinesses(x: number, z: number, range: number, result: StreetBusiness[]): void {
    for (const business of this.businesses) {
      if ((business.x - x) ** 2 + (business.z - z) ** 2 <= range * range) result.push(business);
    }
  }

  step(pose: WalkPose, input: WalkInput, yaw: number, dt: number,
    colliders: readonly WorldCollider[], isRoomReady: (name: string) => boolean): number {
    if (!isPortoReplacementArea(pose.x, pose.z, -14)) {
      this.resetWalking();
      return stepWalking(pose, input, yaw, dt, colliders);
    }

    const dynamic = colliders.filter(collider => !this.indices.has(collider));
    const elapsed = clamp(dt, 0, 0.05);
    const steps = Math.max(1, Math.ceil(elapsed * 5.15 / 0.115));
    let distance = 0;
    for (let i = 0; i < steps; i++) {
      const old = worldToPorto(pose.x, pose.y, pose.z);
      const road = this.road ?? this.navigation.interiors.find(room =>
        Math.abs(room.floor - old.y) < 1.2 && Math.hypot(room.door[0] - old.x, room.door[1] - old.z) < 9 &&
        inPolygon(old.x, old.z, room.approach))?.road ?? null;
      const samples: { x: number; z: number; hit: WalkSurface }[] = [];
      distance += stepWalking(pose, input, yaw, elapsed / steps, dynamic, 5.15, (x, z) => {
        const p = worldToPorto(x, pose.y, z);
        const hit = this.navigation.walkSample(p.x, p.z, p.y, road, old.x, old.z, this.interior);
        if (!hit || (hit.interior && !isRoomReady(hit.interior))) return null;
        const { y } = portoToWorld(hit.p[0], hit.p[1], hit.p[2]);
        if (dynamic.some(collider => (collider.minY ?? -Infinity) < y + 1.65 &&
          (collider.maxY ?? Infinity) > y + 0.10 && pointInsideCollider(x, z, collider, WALK_RADIUS))) return null;
        samples.push({ x, z, hit });
        return y;
      });
      const accepted = samples.find(sample => sample.x === pose.x && sample.z === pose.z);
      if (accepted) {
        this.road = accepted.hit.id;
        this.interior = accepted.hit.interior;
      }
    }
    return distance;
  }
}
