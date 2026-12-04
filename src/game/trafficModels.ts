import * as THREE from 'three';
import { loadE46 } from './bmwE46';
import type { FleetModel } from './trafficPopulation';

export const TRAFFIC_VEHICLE_SPECS = {
  car: { length: 4.4, width: 1.95, height: 1.50, wheelRadius: 0.315, frontAxle: -1.36, rearAxle: 1.33 },
  suv: { length: 4.8, width: 1.95, height: 1.75, wheelRadius: 0.373, frontAxle: -1.46, rearAxle: 1.43 },
  van: { length: 5.6, width: 1.95, height: 2.35, wheelRadius: 0.355, frontAxle: -1.65, rearAxle: 1.73 },
  bus: { length: 9.4, width: 2.30, height: 3.00, wheelRadius: 0.486, frontAxle: -2.73, rearAxle: 2.79 },
} as const;

export type TrafficVehicleKind = keyof typeof TRAFFIC_VEHICLE_SPECS;
type Spec = (typeof TRAFFIC_VEHICLE_SPECS)[TrafficVehicleKind];
type CrossSection = readonly [station: number, halfWidth: number, height: number];

interface Profile {
  belt: readonly CrossSection[];
  glazing: readonly [hoodLine: number, windscreen: number, rearRoof: number, rearDeck: number, width: number];
  pillars: readonly number[];
  sill: number;
  lampHeight: number;
}

const profiles: Record<TrafficVehicleKind, Profile> = {
  car: {
    belt: [[-0.5, 0.40, 0.48], [-0.45, 0.48, 0.54], [-0.22, 0.50, 0.61], [0.19, 0.49, 0.63],
      [0.38, 0.49, 0.60], [0.47, 0.47, 0.57], [0.5, 0.42, 0.51]],
    glazing: [-0.27, -0.12, 0.19, 0.33, 0.44], pillars: [-0.035, 0.128], sill: 0.14, lampHeight: 0.47,
  },
  suv: {
    belt: [[-0.5, 0.44, 0.53], [-0.46, 0.495, 0.59], [-0.22, 0.50, 0.63], [0.22, 0.495, 0.65],
      [0.43, 0.50, 0.64], [0.5, 0.455, 0.59]],
    glazing: [-0.23, -0.11, 0.38, 0.46, 0.46], pillars: [-0.035, 0.15, 0.31], sill: 0.15, lampHeight: 0.51,
  },
  van: {
    belt: [[-0.5, 0.42, 0.46], [-0.47, 0.48, 0.49], [-0.32, 0.495, 0.54], [-0.09, 0.50, 0.59],
      [0.13, 0.49, 0.60], [0.45, 0.50, 0.60], [0.5, 0.46, 0.56]],
    glazing: [-0.40, -0.26, 0.45, 0.49, 0.465], pillars: [-0.12, 0.12], sill: 0.10, lampHeight: 0.44,
  },
  bus: {
    belt: [[-0.5, 0.43, 0.56], [-0.475, 0.495, 0.60], [-0.42, 0.50, 0.61], [-0.16, 0.50, 0.61],
      [0.15, 0.50, 0.61], [0.42, 0.50, 0.61], [0.48, 0.49, 0.60], [0.5, 0.45, 0.55]],
    glazing: [-0.493, -0.455, 0.47, 0.496, 0.471], pillars: [-0.34, -0.25, -0.07, 0.11, 0.29, 0.39],
    sill: 0.11, lampHeight: 0.47,
  },
};

const wagonProfile: Profile = {
  belt: [[-.5,.40,.47],[-.45,.48,.53],[-.25,.50,.60],[.21,.50,.60],[.44,.49,.60],[.5,.44,.56]],
  glazing: [-.25,-.10,.39,.47,.44], pillars: [.01,.19,.36], sill: .15, lampHeight: .52,
};

const interceptorProfile: Profile = {
  belt: [[-0.5, 0.39, 0.44], [-0.44, 0.49, 0.52], [-0.25, 0.50, 0.59], [0.18, 0.48, 0.61],
    [0.36, 0.50, 0.64], [0.46, 0.48, 0.62], [0.5, 0.41, 0.56]],
  glazing: [-0.30, -0.095, 0.13, 0.36, 0.44], pillars: [0.082], sill: 0.13, lampHeight: 0.43,
};

type Point = readonly [x: number, y: number, z: number];

function loft(rings: readonly (readonly Point[])[]): THREE.BufferGeometry {
  const positions = rings.flatMap(ring => ring.flatMap(point => [...point]));
  const stride = rings[0].length;
  const indices: number[] = [];
  for (let ring = 1; ring < rings.length; ring++) {
    const start = (ring - 1) * stride;
    for (let side = 0; side < stride; side++) {
      const a = start + side, b = start + (side + 1) % stride;
      indices.push(a, a + stride, b, b, a + stride, b + stride);
    }
  }
  const end = (rings.length - 1) * stride;
  for (let side = 1; side + 1 < stride; side++) {
    indices.push(0, side, side + 1, end, end + side + 1, end + side);
  }
  const result = new THREE.BufferGeometry();
  result.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  result.setIndex(indices);
  result.computeVertexNormals();
  return result;
}

function bodyShell(spec: Spec, profile: Profile): THREE.BufferGeometry {
  const arch = spec.wheelRadius * 1.14;
  const stations = new Set(profile.belt.map(([z]) => z * spec.length));
  for (const axle of [spec.frontAxle, spec.rearAxle]) {
    for (const fraction of [-1, -0.8, -0.5, 0, 0.5, 0.8, 1]) stations.add(axle + fraction * arch);
  }
  const rings = [...stations].sort((a, b) => a - b).map(z => {
    const station = z / spec.length;
    const next = profile.belt.findIndex(section => section[0] > station);
    const end = next < 0 ? profile.belt.length - 1 : next;
    const [z0, w0, h0] = profile.belt[Math.max(0, end - 1)];
    const [z1, w1, h1] = profile.belt[end];
    const along = z1 > z0 ? (station - z0) / (z1 - z0) : 0;
    const width = THREE.MathUtils.lerp(w0, w1, along) * spec.width;
    const top = THREE.MathUtils.lerp(h0, h1, along) * spec.height;
    const gap = Math.min(Math.abs(z - spec.frontAxle), Math.abs(z - spec.rearAxle));
    const sill = spec.height * profile.sill;
    const bottom = gap < arch ? spec.wheelRadius + Math.sqrt(arch ** 2 - gap ** 2) : sill;
    const shoulder = Math.max(bottom + 0.026, top - spec.height * 0.075);
    return [[-width * 0.94, bottom, z], [-width, shoulder, z], [-width * 0.86, top, z],
      [width * 0.86, top, z], [width, shoulder, z], [width * 0.94, bottom, z]] as Point[];
  });
  return loft(rings);
}

function cabinShell(spec: Spec, profile: Profile, cargo: boolean): THREE.BufferGeometry {
  const [front, topFront, topRear, rear, width] = profile.glazing;
  const z0 = (cargo ? -0.12 : front) * spec.length;
  const z1 = (cargo ? -0.12 : topFront) * spec.length;
  const z2 = (spec === TRAFFIC_VEHICLE_SPECS.van && !cargo ? -0.121 : topRear) * spec.length;
  const z3 = (spec === TRAFFIC_VEHICLE_SPECS.van && !cargo ? -0.119 : rear) * spec.length;
  const lower = spec.height * 0.51, upper = spec.height * 0.967;
  const halfWidth = width * spec.width;
  const frontRing: Point[] = [[-halfWidth, lower, z0], [-halfWidth * 0.90, upper, z1],
    [halfWidth * 0.90, upper, z1], [halfWidth, lower, z0]];
  const rearRing: Point[] = [[-halfWidth, lower, z3], [-halfWidth * 0.90, upper, z2],
    [halfWidth * 0.90, upper, z2], [halfWidth, lower, z3]];
  return loft([frontRing, rearRing]);
}

function box(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z);
}

function combine(parts: readonly { mesh: THREE.BufferGeometry; color?: number }[]): THREE.BufferGeometry {
  const positions: number[] = [], normals: number[] = [], colors: number[] = [];
  const tint = new THREE.Color();
  for (const { mesh, color = 0xffffff } of parts) {
    const flat = mesh.index ? mesh.toNonIndexed() : mesh;
    const position = flat.getAttribute('position');
    const normal = flat.getAttribute('normal');
    tint.setHex(color);
    for (let i = 0; i < position.count; i++) {
      positions.push(position.getX(i), position.getY(i), position.getZ(i));
      normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      colors.push(tint.r, tint.g, tint.b);
    }
    if (flat !== mesh) flat.dispose();
    mesh.dispose();
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

function bodyTrim(kind: TrafficVehicleKind, spec: Spec, profile: Profile) {
  const { width: w, height: h, length: l } = spec;
  const [, frontRoof, rearRoof, , windowWidth] = profile.glazing;
  const dark = 0x2c3236, rubber = 0x191f24, metal = 0x939c9c;
  const parts = [
    { mesh: box(w * 0.72, h * 0.115, 0.045, 0, h * 0.42, -l * 0.503), color: dark },
    { mesh: box(w * 0.87, h * 0.088, 0.14, 0, h * 0.23, -l * 0.485), color: metal },
    { mesh: box(w * 0.91, h * 0.083, 0.15, 0, h * 0.22, l * 0.486), color: dark },
    { mesh: box(0.33, 0.12, 0.027, 0, h * 0.39, l * 0.505), color: 0xe2e4de },
  ];
  if (kind === 'bus') {
    parts.push({ mesh: box(w * 0.67, 0.18, 0.04, 0, h * 0.874, l * -0.476), color: 0x272b2a });
    parts.push({ mesh: box(w * 0.39, 0.043, 0.012, 0, h * 0.873, l * -0.479), color: 0xf0b25d });
  }
  for (const side of [-1, 1]) {
    const mirrorLength = kind === 'bus' ? 0.46 : 0.24;
    parts.push({ mesh: box(0.23, 0.105, mirrorLength, side * w * 0.53, h * 0.65, l * (frontRoof - 0.055)), color: dark });
    parts.push({ mesh: box(0.011, h * 0.045, l * 0.57, side * w * 0.496, h * 0.48, 0), color: rubber });
    for (const pillar of profile.pillars) {
      const post = new THREE.BoxGeometry(0.052, 0.35 * h, kind === 'bus' ? 0.080 : 0.063)
        .rotateZ(side * 0.15).translate(side * w * windowWidth * 0.957, h * 0.788, pillar * l);
      parts.push({ mesh: post, color: rubber });
      if (pillar > frontRoof && pillar < rearRoof && kind !== 'bus') {
        parts.push({ mesh: box(0.032, 0.037, 0.13, side * w * 0.495, h * 0.544, (pillar - 0.015) * l), color: metal });
      }
    }
  }
  return combine(parts);
}

export function createTrafficWheelGeometry(): THREE.BufferGeometry {
  const tire = new THREE.CylinderGeometry(0.49, 0.49, 0.96, 18).rotateZ(Math.PI * 0.5);
  const rim = new THREE.CylinderGeometry(0.32, 0.32, 1.03, 16).rotateZ(Math.PI * 0.5);
  const hub = new THREE.CylinderGeometry(0.10, 0.10, 1.14, 10).rotateZ(Math.PI * 0.5);
  const parts: { mesh: THREE.BufferGeometry; color: number }[] = [
    { mesh: tire, color: 0x25272a }, { mesh: rim, color: 0x555c62 }, { mesh: hub, color: 0x9aa4aa },
  ];
  for (let i = 0; i < 5; i++) {
    for (const side of [-1, 1]) {
      parts.push({ mesh: box(0.04, 0.223, 0.053, side * 0.527, 0.175, 0).rotateX(i * Math.PI * 0.4), color: 0xa1a8ae });
    }
  }
  return combine(parts);
}

function shadowGeometry(): THREE.BufferGeometry {
  const positions = [0, 0, 0], colors = [0, 0, 0, 0.26];
  const indices = [];
  for (let i = 0; i < 24; i++) {
    const angle = i * Math.PI / 12;
    positions.push(0.5 * Math.cos(angle), 0, -0.5 * Math.sin(angle));
    colors.push(0, 0, 0, 0);
    indices.push(0, i + 1, (i + 1) % 24 + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geometry.setIndex(indices);
  return geometry;
}

/** Build the same exterior for the instanced fleet and a vehicle controlled by the player. */
export function createTrafficExterior(kind: TrafficVehicleKind | 'interceptor' | 'wagon') {
  const base = kind === 'interceptor' || kind === 'wagon' ? 'car' : kind;
  const spec = TRAFFIC_VEHICLE_SPECS[base];
  const profile = kind === 'wagon' ? wagonProfile : kind === 'interceptor' ? interceptorProfile : profiles[base];
  const [, front, rear, , capWidth] = profile.glazing;
  const painted = [
    { mesh: bodyShell(spec, profile) },
    { mesh: box(spec.width * capWidth * 1.79, spec.height * 0.039, (rear - front) * spec.length,
      0, spec.height * 0.972, (front + rear) * 0.5 * spec.length) },
  ];
  if (kind === 'van') painted.push({ mesh: cabinShell(spec, profile, true) });
  return { paint: combine(painted), glass: cabinShell(spec, profile, false),
    trim: bodyTrim(base, spec, profile), lampY: spec.height * profile.lampHeight };
}

interface RenderedVehicle {
  id?: number;
  kind: TrafficVehicleKind;
  model?: FleetModel;
  distance?: number;
  width: number; height: number; length: number;
  x: number; y: number; z: number; yaw: number;
  pitch: number; steer: number; roll: number;
  color: THREE.Color;
  braking: boolean;
  indicating: -1 | 0 | 1;
}

/** Each shell is shared by its class. Wheels, lights and contact shadows have fleet-wide batches. */
export class TrafficModels {
  readonly group = new THREE.Group();
  private readonly batches: Record<TrafficVehicleKind, {
    paint: THREE.InstancedMesh; glass: THREE.InstancedMesh; trim: THREE.InstancedMesh; used: number;
  }>;
  private readonly meshes: THREE.InstancedMesh[] = [];
  private readonly paint = new THREE.MeshPhysicalMaterial({
    roughness: 0.30, metalness: 0.26, clearcoat: 0.68, clearcoatRoughness: 0.19, vertexColors: true,
  });
  private readonly glass = new THREE.MeshPhysicalMaterial({
    color: 0x203842, roughness: 0.24, metalness: 0.19, clearcoat: 0.55,
    flatShading: true, side: THREE.DoubleSide,
  });
  private readonly trim = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.57, metalness: 0.23 });
  private readonly lamp = new THREE.MeshBasicMaterial({ toneMapped: false });
  private readonly shadow = new THREE.MeshBasicMaterial({
    transparent: true, vertexColors: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
  });
  private readonly wheels: THREE.InstancedMesh;
  private readonly wagon: ReturnType<TrafficModels['createBatch']>;
  private readonly lorry: { paint: THREE.InstancedMesh; glass: THREE.InstancedMesh; trim: THREE.InstancedMesh; used: number };
  private readonly distant: Record<TrafficVehicleKind,{ mesh: THREE.InstancedMesh; used: number }>;
  private readonly lamps: THREE.InstancedMesh;
  private readonly shadows: THREE.InstancedMesh;
  private readonly root = new THREE.Object3D();
  private readonly part = new THREE.Object3D();
  private readonly matrix = new THREE.Matrix4();
  private readonly lampColors = [0x93a0a4, 0xfff4d8, 0x871d22, 0xff2c18, 0x754621, 0xffb025]
    .map(color => new THREE.Color(color));
  private count = 0;
  private wheelCount = 0;
  private readonly bmw: { meshes: THREE.InstancedMesh[]; used: number }[] = [
    {meshes:[],used:0},{meshes:[],used:0},
  ];
  private disposed=false;
  private lit = false;
  private flashing = false;

  constructor(private readonly capacity: number) {
    this.group.name = 'Civilian vehicle models';
    this.batches = {
      car: this.createBatch('car'), suv: this.createBatch('suv'),
      van: this.createBatch('van'), bus: this.createBatch('bus'),
    };
    this.wagon = this.createBatch('wagon');
    const truckPaint=combine([
      {mesh:box(1.96,1.25,2.0,0,1.08,-1.82)},
      {mesh:box(1.9,.19,1.0,0,1.55,-1.72)},
    ]);
    const truckGlass=combine([{mesh:box(1.79,.39,.07,0,1.52,-2.81)}]);
    const truckTrim=combine([{mesh:box(1.90,1.2,3.67,0,1.72,.86)},{mesh:box(1.79,.34,4.3,0,.55,.53)}]);
    this.lorry={paint:this.mesh('traffic-truck-paint',truckPaint,this.paint,1),
      glass:this.mesh('traffic-truck-glass',truckGlass,this.glass,1),
      trim:this.mesh('traffic-truck-trim',truckTrim,this.trim,1),used:0};
    this.distant=Object.fromEntries((Object.keys(TRAFFIC_VEHICLE_SPECS) as TrafficVehicleKind[]).map(kind=>{
      const {width,height,length}=TRAFFIC_VEHICLE_SPECS[kind];
      const silhouette=combine([
        {mesh:box(width,.51*height,length,0,.41*height,0)},
        {mesh:box(width*.84,.34*height,length*(kind==='bus'?.9:.58),0,.79*height,length*.04)},
      ]);
      return [kind,{mesh:this.mesh('traffic-distance-'+kind,silhouette,this.paint,1),used:0}];
    })) as typeof this.distant;
    this.wheels = this.mesh('traffic-wheels', createTrafficWheelGeometry(), this.trim, 4);
    this.lamps = this.mesh('traffic-lamps', new THREE.BoxGeometry(1, 1, 1), this.lamp, 8);
    this.shadows = this.mesh('traffic-shadows', shadowGeometry(), this.shadow, 1);
    if (typeof document!=='undefined') {
      for (const [i,level] of (['traffic-near','traffic-far'] as const).entries()) {
        void loadE46(level).then(scene=>{
          if (this.disposed) return;
          scene.traverse(object=>{
            if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) return;
            this.bmw[i].meshes.push(this.mesh('traffic-bmw-'+level,object.geometry,object.material,1));
          });
        }).catch(error=>console.warn('Unable to load BMW traffic LOD',error));
      }
    }
  }

  private mesh(name: string, geometry: THREE.BufferGeometry, material: THREE.Material, slots: number) {
    const mesh = new THREE.InstancedMesh(geometry, material, this.capacity * slots);
    mesh.name = name;
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    this.meshes.push(mesh);
    this.group.add(mesh);
    return mesh;
  }

  private createBatch(kind: TrafficVehicleKind | 'wagon') {
    const exterior = createTrafficExterior(kind);
    return {
      paint: this.mesh(`traffic-${kind}-paint`, exterior.paint, this.paint, 1),
      glass: this.mesh(`traffic-${kind}-glass`, exterior.glass, this.glass, 1),
      trim: this.mesh(`traffic-${kind}-trim`, exterior.trim, this.trim, 1),
      used: 0,
    };
  }

  beginFrame(lit: boolean, time: number): void {
    for (const batch of Object.values(this.batches)) batch.used = 0;
    this.count = this.wheelCount = 0;
    this.wagon.used = 0;
    for (const lod of this.bmw) lod.used=0;
    for (const lod of Object.values(this.distant)) lod.used=0;
    this.lorry.used=0;
    this.lit = lit;
    this.flashing = Math.floor(time * 2.6) % 2 === 0;
  }

  private place(mesh: THREE.InstancedMesh, index: number, x: number, y: number, z: number,
    w: number, h: number, depth: number, steer = 0, roll = 0): void {
    this.part.position.set(x, y, z);
    this.part.rotation.set(roll, steer, 0, 'YXZ');
    this.part.scale.set(w, h, depth);
    this.part.updateMatrix();
    this.matrix.multiplyMatrices(this.root.matrix, this.part.matrix);
    mesh.setMatrixAt(index, this.matrix);
  }

  draw(vehicle: RenderedVehicle): void {
    const { kind, x, y, z, yaw, pitch, steer, roll, width, length, height } = vehicle;
    const distance = vehicle.distance ?? 0;
    const wagon = vehicle.model !== 'bmw' && kind === 'car' && distance < 185 && (vehicle.id ?? 0) % 5 === 2;
    const spec = TRAFFIC_VEHICLE_SPECS[kind];
    const profile = wagon ? wagonProfile : profiles[kind];
    const batch = vehicle.model === 'truck' ? this.lorry : wagon ? this.wagon : this.batches[kind];
    const index = this.count++;
    this.root.position.set(x, y, z);
    this.root.rotation.set(pitch, yaw, 0, 'YXZ');
    this.root.scale.set(width / spec.width, height / spec.height, length / spec.length);
    this.root.updateMatrix();
    const e46=vehicle.model==='bmw' ? this.bmw[(vehicle.distance ?? 0)<130 ? 0 : 1] : null;
    if (e46?.meshes.length) {
      const slot=e46.used++;
      for (const mesh of e46.meshes) {
        mesh.setMatrixAt(slot,this.root.matrix);
        if ((mesh.material as THREE.Material).name==='BMW paint') mesh.setColorAt(slot,vehicle.color);
      }
    } else if ((vehicle.distance ?? 0)>320 && vehicle.model!=='truck') {
      const {mesh}=this.distant[kind],slot=this.distant[kind].used++;
      mesh.setMatrixAt(slot,this.root.matrix);
      mesh.setColorAt(slot,vehicle.color);
    } else {
      const slot=batch.used++;
      batch.paint.setMatrixAt(slot, this.root.matrix);
      batch.paint.setColorAt(slot, vehicle.color);
      batch.glass.setMatrixAt(slot, this.root.matrix);
      batch.trim.setMatrixAt(slot, this.root.matrix);
    }
    this.place(this.shadows, index, 0, 0.069, 0, spec.width * 1.29, 1, spec.length * 1.08);
    for (let side = 0; side < 2; side++) {
      const direction = side === 0 ? -1 : 1;
      const wheelX = direction * spec.width * 0.43;
      for (let axle = 0; axle < 2; axle++) {
        const front = axle === 0;
        if (distance < 220) {
          this.place(this.wheels, this.wheelCount++, wheelX, spec.wheelRadius,
            front ? spec.frontAxle : spec.rearAxle, spec.width * 0.128, spec.wheelRadius * 2, spec.wheelRadius * 2,
            front ? steer : 0, roll);
        }
        const lampZ = (front ? -0.504 : 0.505) * spec.length;
        const lampY = spec.height * profile.lampHeight;
        const lampIndex = index * 8 + side * 4 + axle * 2;
        this.place(this.lamps, lampIndex, direction * spec.width * 0.277, lampY, lampZ,
          spec.width * 0.163, kind === 'bus' ? 0.19 : 0.126, 0.049);
        const normalLamp = front ? Number(this.lit) : vehicle.braking ? 3 : 2;
        this.lamps.setColorAt(lampIndex, this.lampColors[normalLamp]);
        this.place(this.lamps, lampIndex + 1, direction * spec.width * 0.376, lampY, lampZ,
          spec.width * 0.038, 0.109, 0.051);
        this.lamps.setColorAt(lampIndex + 1, this.lampColors[this.flashing && vehicle.indicating === direction ? 5 : 4]);
      }
    }
  }

  endFrame(): void {
    for (const { paint, glass, trim, used } of Object.values(this.batches)) paint.count = glass.count = trim.count = used;
    for (const lod of this.bmw) for (const mesh of lod.meshes) mesh.count=lod.used;
    for (const lod of Object.values(this.distant)) lod.mesh.count=lod.used;
    this.lorry.paint.count=this.lorry.glass.count=this.lorry.trim.count=this.lorry.used;
    this.wagon.paint.count = this.wagon.glass.count = this.wagon.trim.count = this.wagon.used;
    this.wheels.count = this.wheelCount;
    this.lamps.count = this.count * 8;
    this.shadows.count = this.count;
    for (const mesh of this.meshes) {
      if (!mesh.count) continue;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    this.disposed=true;
    const shared=new Set(this.bmw.flatMap(lod=>lod.meshes));
    for (const mesh of this.meshes) {
      this.group.remove(mesh);
      if (!shared.has(mesh)) mesh.geometry.dispose();
      mesh.dispose();
    }
    for (const material of [this.paint, this.glass, this.trim, this.lamp, this.shadow]) material.dispose();
  }
}
