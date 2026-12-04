import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getRoadNetwork, type RoadNetworkData } from './roadNetwork';
import { getRoadCorridorProfile, hasPavedSidewalk } from './roadCorridor';
import type { QualityPreset } from './chunkStreamer';
import { canStartCrossing, streetCrosswalks, type StreetCrosswalk } from './crosswalks';
import type { RoadVehicle } from './trafficRules';

interface Wardrobe {
  top: THREE.Color;
  trousers: THREE.Color;
  shoes: THREE.Color;
  skin: THREE.Color;
  hair: THREE.Color;
  size: number;
  build: number;
  bag: 'backpack' | 'tote' | null;
}

interface WalkSite {
  edge: number;
  x: number;
  z: number;
  from: number;
  to: number;
  offset: number;
  phase: number;
  speed: number;
  outfit: Wardrobe;
  stop: boolean;
}

const palette = (tones: number[]) => tones.map(tone => new THREE.Color(tone));
const skinTones = palette([0xf1c9a0, 0xd9a77f, 0xb98560, 0x8f5f46, 0x654435]);
const hairTones = palette([0x3a2d27, 0x684633, 0x282a2e, 0x96744d, 0x6f6665]);
const tops = palette([0xa9a498, 0x405f6c, 0x95554b, 0xd5c5a8, 0x485548, 0x7b7789, 0x735c47, 0x658187]);
const trousers = palette([0x243649, 0x454947, 0x3b3a3c, 0x797461, 0x555d6b]);
const shoes = palette([0x48392e, 0x383a3b, 0xaca69b]);
const bagColor = new THREE.Color(0x594b39);
const SITE_CELL = 100;

function stableVariation(id: number, salt: number): number {
  const n = Math.imul(id ^ salt, 0x45d9f3b);
  return ((Math.imul(n ^ n >>> 16, 0x45d9f3b) >>> 0) / 0x100000000);
}

function wardrobe(id: number): Wardrobe {
  const pick = (tones: THREE.Color[], salt: number) => tones[Math.floor(stableVariation(id, salt) * tones.length)];
  const accessory = stableVariation(id, 517);
  return { top: pick(tops, 221), trousers: pick(trousers, 357), shoes: pick(shoes, 627),
    skin: pick(skinTones, 861), hair: pick(hairTones, 1029), size: .89 + stableVariation(id, 143) * .23,
    build: .83 + stableVariation(id, 971) * .34, bag: accessory < .22 ? 'backpack' : accessory < .41 ? 'tote' : null };
}

/** Walk to a real street destination, pause briefly, then return along the pavement. */
export function pedestrianMotion(seconds: number, speed: number, phase: number, start: number, end: number) {
  const length = Math.max(0, end - start);
  const pace = Math.max(0.3, speed);
  const ramp = Math.min(0.68, length / pace);
  const duration = length / pace + ramp;
  const half = duration + 3.5;
  const cycle = half * 2;
  const clock = ((seconds + phase * 12) % cycle + cycle) % cycle;
  const returning = clock >= half;
  const t = returning ? clock - half : clock;
  const turn = returning ? Math.PI : 0;
  const direction = returning ? -1 : 1;
  const origin = returning ? end : start;
  if (t >= duration) {
    const turnProgress = Math.max(0, (t - half + 0.85) / 0.85);
    const easing = turnProgress * turnProgress * (3 - 2 * turnProgress);
    return { s: origin + direction * length, speed: 0, turn: turn + Math.PI * easing };
  }
  const remaining = duration - t;
  const rampTime = Math.min(t, remaining);
  const travelled = t < ramp ? 0.5 * pace * t ** 2 / ramp
    : remaining < ramp ? length - 0.5 * pace * remaining ** 2 / ramp
      : pace * (t - ramp * 0.5);
  return { s: origin + direction * travelled, speed: pace * Math.min(1, rampTime / ramp), turn };
}

export function pedestrianProgress(seconds: number, speed: number, phase: number, start: number, end: number): number {
  return pedestrianMotion(seconds, speed, phase, start, end).s;
}


function createSculptedTorso(): THREE.BufferGeometry {
  const shape=new THREE.Shape();
  shape.moveTo(-.17,-.42);shape.lineTo(.17,-.42);
  shape.lineTo(.26,.24);shape.lineTo(.22,.4);shape.lineTo(-.22,.4);
  shape.lineTo(-.26,.24);shape.closePath();
  const geo=new THREE.ExtrudeGeometry(shape,{
    depth:.22,bevelEnabled:true,bevelSize:.04,bevelThickness:.035,bevelSegments:2,
  });
  geo.center();return geo;
}

function createHead(): THREE.BufferGeometry {
  const parts = [
    new THREE.SphereGeometry(.18, 12, 9),
    new THREE.SphereGeometry(.033, 6, 5).scale(.72, 1, 1).translate(0, -.024, -.165),
    ...[-1, 1].map(side => new THREE.SphereGeometry(.038, 6, 5).scale(.55, 1.05, .84)
      .translate(side * .16, -.015, .017)),
  ];
  const head = mergeGeometries(parts);
  parts.forEach(part => part.dispose());
  return head;
}

/** Keep a supporting foot planted as its body moves past it, then lift it for the next step. */
export function pedestrianFoot(phase: number, amount: number): { forward: number; lift: number } {
  const t = ((phase % 1) + 1) % 1;
  if (t < .6) return { forward: (.5 - t / .6) * .64 * amount, lift: 0 };
  const swing = (t - .6) / .4;
  return { forward: (swing * swing * (3 - 2 * swing) - .5) * .64 * amount,
    lift: Math.sin(swing * Math.PI) * .095 * amount };
}

interface CrossingWalker {
  site: StreetCrosswalk;
  side: -1 | 1;
  progress: number;
  pause: number;
  yaw: number;
  stride: number;
}

const CROSSING_PACE = 1.45;
const PAVEMENT_APPROACH = 7;
const crossingOutfit = wardrobe(670);

/** Batched pavement walkers and one traffic-aware crossing within the player's area. */
export class PedestrianSystem {
  readonly group = new THREE.Group();
  private net: RoadNetworkData = getRoadNetwork();
  private readonly sites = new Map<string, WalkSite[]>();
  private nearby: WalkSite[] = [];
  private lastX = Infinity;
  private lastZ = Infinity;
  private time = 0;
  private maxCount = 26;
  private readonly crosswalks = streetCrosswalks(this.net);
  private crossing?: CrossingWalker;
  private nextCrosswalkSearch = 0;
  private readonly bodyGeo = createSculptedTorso();
  private readonly headGeo = createHead();
  private readonly legGeo = new THREE.CapsuleGeometry(.073, .27, 2, 6);
  private readonly shinGeo = new THREE.CapsuleGeometry(.062, .30, 2, 6);
  private readonly armGeo = new THREE.CapsuleGeometry(.048, .34, 2, 6);
  private readonly handGeo = new THREE.SphereGeometry(.046, 6, 5);
  private readonly shoeGeo = new THREE.BoxGeometry(.126, .093, .24);
  private readonly hairGeo = new THREE.SphereGeometry(.184, 10, 7, 0, Math.PI * 2, 0, Math.PI * .5);
  private readonly bagGeo = new THREE.BoxGeometry(.25, .32, .14);
  private readonly bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .92 });
  private readonly skinMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .93 });
  private readonly accessoryMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .86 });
  private readonly bodies = new THREE.InstancedMesh(this.bodyGeo, this.bodyMat, 40);
  private readonly heads = new THREE.InstancedMesh(this.headGeo, this.skinMat, 40);
  private readonly legs = new THREE.InstancedMesh(this.legGeo, this.bodyMat, 80);
  private readonly shins = new THREE.InstancedMesh(this.shinGeo, this.bodyMat, 80);
  private readonly arms = new THREE.InstancedMesh(this.armGeo, this.bodyMat, 80);
  private readonly hands = new THREE.InstancedMesh(this.handGeo, this.skinMat, 80);
  private readonly shoes = new THREE.InstancedMesh(this.shoeGeo, this.accessoryMat, 80);
  private readonly hair = new THREE.InstancedMesh(this.hairGeo, this.bodyMat, 40);
  private readonly bags = new THREE.InstancedMesh(this.bagGeo, this.accessoryMat, 40);
  private readonly meshes = [this.bodies, this.heads, this.legs, this.shins, this.arms, this.hands, this.shoes, this.hair, this.bags];
  private bagCount = 0;
  private dummy = new THREE.Object3D();

  constructor(quality:QualityPreset) {
    const parts = ['torsos', 'heads', 'thighs', 'shins', 'arms', 'hands', 'shoes', 'hair', 'bags'];
    this.meshes.forEach((mesh, i) => {
      mesh.name = 'pedestrian-' + parts[i];
      mesh.count = 0;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      this.group.add(mesh);
    });
    this.group.name = 'Pedestrians on city pavements';
    this.setQuality(quality);
    this.net.edges.forEach((edge, index) => {
      const profile = getRoadCorridorProfile(edge.def);
      if (!hasPavedSidewalk(edge.def)) return;
      const busy = edge.def.class === 'urban' || edge.def.class === 'arterial';
      const narrow = profile.sidewalk < 1.5;
      const margin = narrow ? 14 : 19;
      const step = busy ? (narrow ? 33 : 29) : 61;
      for (let s = margin; s < edge.totalLength - margin; s += step) {
        const p = this.net.sampleAt(edge, s);
        if (p.isBridge) continue;
        for (const side of [-1, 1] as const) {
          const id = index * 2039 + Math.floor(s) * 71 + side * 149;
          if (stableVariation(id, 43) > (busy ? .7 : .38)) continue;
          const offset = side * (edge.def.width * .5 + profile.sidewalk * (.42 + stableVariation(id, 53) * .18) + .08);
          const variant = stableVariation(id, 193);
          const resting = busy && !narrow && variant > .83;
          const from = resting ? s - 1 : Math.max(margin - 4, s - 10 - variant * 14);
          const to = resting ? s + 1 : Math.min(edge.totalLength - margin + 4, s + 17 + variant * 12);
          if (this.net.sampleAt(edge, from).isBridge || this.net.sampleAt(edge, to).isBridge) continue;
          const x = p.x + p.rx * offset, z = p.z + p.rz * offset;
          const site = { edge: index, x, z, from, to, offset, phase: variant * (resting ? .2 : 8), stop: resting,
            speed: resting ? .55 : .95 + .56 * stableVariation(id, 601), outfit: wardrobe(id) };
          const key = Math.floor(x / SITE_CELL) + ':' + Math.floor(z / SITE_CELL);
          const cell = this.sites.get(key);
          if (cell) cell.push(site);
          else this.sites.set(key, [site]);
        }
      }
    });
  }

  setQuality(q: QualityPreset): void { this.maxCount = q === 'low' ? 12 : q === 'medium' ? 22 : 36; }

  private updateNearby(x: number, z: number): void {
    if (Math.hypot(x - this.lastX, z - this.lastZ) < 45) return;
    this.lastX = x;
    this.lastZ = z;
    const possible: { site: WalkSite; d: number }[] = [];
    const radius = 245;
    for (let cz = Math.floor((z - radius) / SITE_CELL); cz <= Math.floor((z + radius) / SITE_CELL); cz++) {
      for (let cx = Math.floor((x - radius) / SITE_CELL); cx <= Math.floor((x + radius) / SITE_CELL); cx++) {
        for (const site of this.sites.get(cx + ':' + cz) ?? []) {
          const d = (site.x - x) ** 2 + (site.z - z) ** 2;
          if (d < radius ** 2) possible.push({ site, d });
        }
      }
    }
    possible.sort((a, b) => a.d - b.d);
    this.nearby = possible.slice(0, 40).map(entry => entry.site);
  }

  private place(mesh:THREE.InstancedMesh,i:number,x:number,y:number,z:number,yaw:number,
    scaleX=1,scaleY=1,scaleZ=1,tilt=0):void {
    this.dummy.position.set(x,y,z);
    this.dummy.rotation.set(tilt,yaw,0,'YXZ');
    this.dummy.scale.set(scaleX,scaleY,scaleZ);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(i,this.dummy.matrix);
  }
  getActiveCrosswalk(): StreetCrosswalk | undefined {
    const walker = this.crossing;
    if (walker && walker.progress >= 0 && walker.progress < walker.site.sidewalkOffset * 2) return walker.site;
  }

  private updateCrossing(dt: number, x: number, z: number, traffic: readonly RoadVehicle[],
    police: readonly RoadVehicle[], player?: RoadVehicle): boolean {
    if (this.crossing && Math.hypot(this.crossing.site.centre.x - x, this.crossing.site.centre.z - z) > 155) {
      this.crossing = undefined;
    }
    if (!this.crossing) {
      if (this.time < this.nextCrosswalkSearch) return false;
      this.nextCrosswalkSearch = this.time + 0.75;
      let nearest: StreetCrosswalk | undefined;
      let range = 100;
      for (const site of this.crosswalks) {
        const distance = Math.hypot(site.centre.x - x, site.centre.z - z);
        if (distance >= range) continue;
        nearest = site;
        range = distance;
      }
      if (!nearest) return false;
      this.crossing = { site: nearest, side: 1, progress: -PAVEMENT_APPROACH, pause: 0,
        yaw: Math.atan2(-nearest.tx, -nearest.tz), stride: 0 };
    }
    const walker = this.crossing;
    const { site } = walker;
    const edge = this.net.edges[site.edgeIndex];
    const width = site.sidewalkOffset * 2;
    const pace = walker.progress < 0 || walker.progress >= width ? 1.15 : CROSSING_PACE;
    const previous = walker.progress;
    if (previous < 0) {
      walker.progress = Math.min(0, previous + pace * dt);
      walker.pause = 0;
    } else if (previous === 0) {
      walker.pause += dt;
      if (walker.pause >= 0.9 && canStartCrossing(site, player ? [player, ...traffic, ...police] : [...traffic, ...police],
        width / CROSSING_PACE)) walker.progress += pace * dt;
    } else if (previous < width + PAVEMENT_APPROACH) {
      walker.progress = Math.min(width + PAVEMENT_APPROACH, previous + pace * dt);
      walker.pause = 0;
    } else {
      walker.pause += dt;
      if (walker.pause > 4.5) {
        walker.progress = -PAVEMENT_APPROACH;
        walker.side = walker.side === 1 ? -1 : 1;
        walker.pause = 0;
      }
    }
    const along = walker.progress < 0 ? walker.progress : walker.progress > width ? width - walker.progress : 0;
    const centre = this.net.sampleAt(edge, site.s + along * walker.side);
    const offset = walker.side * (site.sidewalkOffset - Math.max(0, Math.min(width, walker.progress)));
    const crossing = walker.progress >= 0 && walker.progress < width;
    const direction = walker.progress >= width ? -walker.side : walker.side;
    const heading = crossing ? Math.atan2(site.tz * -walker.side, site.tx * walker.side)
      : Math.atan2(-centre.tx * direction, -centre.tz * direction);
    const delta = Math.atan2(Math.sin(heading - walker.yaw), Math.cos(heading - walker.yaw));
    walker.yaw += Math.max(-dt * 6, Math.min(dt * 6, delta));
    const movement = Math.abs(walker.progress - previous);
    if (movement < 1) walker.stride += movement * 5.1;
    const pavement = Math.max(0, Math.min(1, (Math.abs(offset) - site.halfWidth + 0.15) / 0.25));
    const altitude = centre.y + 0.012 + 0.035 * pavement;
    this.drawWalker(0, centre.x + centre.rx * offset, altitude, centre.z + centre.rz * offset,
      walker.yaw, movement > 0 && movement < 1 ? pace : 0, walker.stride * .14, crossingOutfit, true);
    return true;
  }

  update(dt: number, playerX: number, playerZ: number, traffic: readonly RoadVehicle[] = [],
    police: readonly RoadVehicle[] = [], player?: RoadVehicle): void {
    dt = Math.min(.1, Math.max(0, dt));
    this.time += dt;
    this.updateNearby(playerX, playerZ);
    this.bagCount = 0;
    let count = this.updateCrossing(dt, playerX, playerZ, traffic, police, player) ? 1 : 0;
    for (const site of this.nearby) {
      if (count >= this.maxCount) break;
      const edge = this.net.edges[site.edge];
      const motion = pedestrianMotion(this.time, site.speed, site.phase, site.from, site.to);
      const p = this.net.sampleAt(edge, motion.s);
      if (p.isBridge) continue;
      const x = p.x + p.rx * site.offset, z = p.z + p.rz * site.offset;
      const close = (x - playerX) ** 2 + (z - playerZ) ** 2 < 72 ** 2;
      const yaw = Math.atan2(-p.tx, -p.tz) + motion.turn + (site.stop ? Math.sign(site.offset) * .4 : 0);
      this.drawWalker(count++, x, p.y + .047, z, yaw, motion.speed, motion.s / 1.08 + site.phase, site.outfit, close);
    }
    this.bodies.count = this.heads.count = this.hair.count = count;
    this.legs.count = this.shins.count = this.arms.count = this.hands.count = this.shoes.count = count * 2;
    this.bags.count = this.bagCount;
    for (let i = 0; i < this.bagCount; i++) this.bags.setColorAt(i, bagColor);
    for (const mesh of this.meshes) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private drawWalker(count: number, x: number, baseY: number, z: number, yaw: number, speed: number,
    phase: number, outfit: Wardrobe, close: boolean): void {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const size = outfit.size, build = outfit.build;
    const effort = Math.min(1, speed / 1.1);
    const bounce = Math.abs(Math.sin(phase * Math.PI * 2)) * .022 * effort;
    const sway = Math.sin(phase * Math.PI * 2) * .018 * effort;
    const idleLook = Math.sin(this.time * .92 + phase) * .19 * (1 - effort);
    this.place(this.bodies, count, x, baseY + (1.13 + bounce) * size, z, yaw + sway, .86 * size * build, .82 * size, .89 * size * build, .06 * effort);
    this.place(this.heads, count, x, baseY + (1.60 + bounce) * size, z, yaw + idleLook, .63 * size, .82 * size, .72 * size);
    this.place(this.hair, count, x, baseY + (1.61 + bounce) * size, z, yaw + idleLook, .66 * size, .83 * size, .76 * size);
    this.bodies.setColorAt(count, outfit.top);
    this.heads.setColorAt(count, outfit.skin);
    this.hair.setColorAt(count, outfit.hair);
    for (let leg = 0; leg < 2; leg++) {
      const i = count * 2 + leg;
      const side = leg === 0 ? -1 : 1;
      const feet = pedestrianFoot(phase + leg * .5, effort);
      const hip = .87 + bounce;
      const ankle = .08 + feet.lift;
      const rise = hip - ankle;
      const distance = Math.hypot(rise, feet.forward);
      const kneeBend = Math.sqrt(Math.max(.002, .425 ** 2 - distance ** 2 * .25));
      const kneeForward = feet.forward * .5 + kneeBend * rise / distance;
      const kneeY = (hip + ankle) * .5 + kneeBend * feet.forward / distance;
      const hipX = x + side * .106 * c * size * build, hipZ = z - side * .106 * s * size * build;
      const kneeX = hipX - kneeForward * s * size, kneeZ = hipZ - kneeForward * c * size;
      const ankleX = hipX - feet.forward * s * size, ankleZ = hipZ - feet.forward * c * size;
      this.place(this.legs, i, (hipX + kneeX) * .5, baseY + (hip + kneeY) * .5 * size, (hipZ + kneeZ) * .5,
        yaw, size * build, size, size, Math.atan2(kneeForward, hip - kneeY));
      this.place(this.shins, i, (kneeX + ankleX) * .5, baseY + (kneeY + ankle) * .5 * size, (kneeZ + ankleZ) * .5,
        yaw, size * build, size, size, Math.atan2(feet.forward - kneeForward, kneeY - ankle));
      this.place(this.shoes, i, ankleX - .05 * s * size, baseY + (.052 + feet.lift) * size,
        ankleZ - .05 * c * size, yaw, size, size, size);
      this.legs.setColorAt(i, outfit.trousers);
      this.shins.setColorAt(i, outfit.trousers);
      this.shoes.setColorAt(i, outfit.shoes);

      const carrying = close && side === 1 && outfit.bag === 'tote';
      const armForward = carrying ? .04 : Math.sin((phase + leg * .5) * Math.PI * 2) * .16 * effort;
      const shoulderX = x + side * .223 * c * size * build, shoulderZ = z - side * .223 * s * size * build;
      const handX = shoulderX - armForward * s * size, handZ = shoulderZ - armForward * c * size;
      this.place(this.arms, i, (shoulderX + handX) * .5, baseY + (1.10 + bounce) * size,
        (shoulderZ + handZ) * .5, yaw, size, size, size, Math.atan2(armForward, .44));
      this.place(this.hands, i, handX, baseY + (.87 + bounce) * size, handZ, yaw, size, size, size);
      this.arms.setColorAt(i, outfit.top);
      this.hands.setColorAt(i, outfit.skin);
      if (carrying) this.place(this.bags, this.bagCount++, handX, baseY + (.68 + bounce) * size, handZ, yaw, .82 * size, size, size);
    }
    if (close && outfit.bag === 'backpack') {
      this.place(this.bags, this.bagCount++, x + .157 * s * size, baseY + (1.23 + bounce) * size,
        z + .157 * c * size, yaw, size * build, size, size);
    }
  }
  dispose(): void {
    this.group.remove(...this.meshes);
    for (const mesh of this.meshes) mesh.dispose();
    for (const geo of [this.bodyGeo, this.headGeo, this.legGeo, this.shinGeo, this.armGeo, this.handGeo,
      this.shoeGeo, this.hairGeo, this.bagGeo]) geo.dispose();
    for (const mat of [this.bodyMat, this.skinMat, this.accessoryMat]) mat.dispose();
  }
}
