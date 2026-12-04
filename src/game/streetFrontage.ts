import * as THREE from 'three';
import { clamp, hash2D } from './geoMath';
import type { RoadNetworkData } from './roadNetwork';
import { getTerrainHeight } from './terrain';
import { isInHeritageBenchmark } from './visualBenchmark';
import type { QualityPreset } from './chunkStreamer';
import type { PlacedBuilding } from './worldPopulator';

const signs = [
  { label: 'Forn del Sol', finish: 0x8d4f37, ink: '#f5e5c3' },
  { label: 'Mercat Costa', finish: 0x2d6256, ink: '#f7e6ad' },
  { label: 'Cafè Brisa', finish: 0x945547, ink: '#fff1d5' },
  { label: 'Llibreria Plaça', finish: 0x3d4e64, ink: '#f5dfad' },
  { label: 'Farmàcia Illa', finish: 0x3e624d, ink: '#f2f6de' },
  { label: 'Taller Llevant', finish: 0x4d555e, ink: '#f3d6a1' },
];
const shopCharacters = new Set(['city', 'harbour', 'historic', 'village']);

export interface StorefrontPlan { sign: number; x: number; width: number; awning: boolean }
export type BusinessKind = 'bakery' | 'market' | 'garage';
export interface StreetBusiness { name: string; kind: BusinessKind; x: number; y: number; z: number }
type Point = { x: number; y: number; z: number };
type Row = readonly [Point, Point];

function sampleBuilding(b: PlacedBuilding, salt: number): number {
  return hash2D(Math.round(b.x * 4), Math.round(b.z * 4), salt);
}

export function describeStorefront(building: PlacedBuilding): StorefrontPlan | null {
  const a = building.architecture;
  if (!building.frontage || !a || !shopCharacters.has(a.character) || isInHeritageBenchmark(building.x, building.z, 5)) return null;
  const density = a.character === 'city' ? 0.66 : a.character === 'harbour' ? 0.72 : a.character === 'historic' ? 0.45 : 0.26;
  if (sampleBuilding(building, 7841) >= density) return null;
  const width = Math.min(building.width * 0.77, 7.2);
  const offset = (building.width - width) * 0.5 - 0.34;
  return { sign: Math.floor(sampleBuilding(building, 7843) * signs.length),
    x: clamp(a.doorOffset, -offset, offset), width, awning: a.hasAwning && sampleBuilding(building, 7847) > 0.20 };
}

function localPoint(b: PlacedBuilding, lx: number, ly: number, lz: number): Point {
  const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
  return { x: b.x + c * lx + s * lz, y: b.y + ly, z: b.z - s * lx + c * lz };
}

export function entranceRows(b: PlacedBuilding, net: RoadNetworkData): Row[] {
  const frontage = b.frontage;
  if (!frontage || !b.architecture || frontage.walkwaySpan < 0.8 || frontage.walkwaySpan > 12) return [];
  const storefront = describeStorefront(b);
  const centre = storefront?.x ?? b.architecture.doorOffset;
  const halfWidth = storefront ? 0.94 : 0.71;
  const rows: Row[] = [];
  const steps = Math.ceil(frontage.walkwaySpan / 0.85);
  for (let step = 0; step <= steps; step++) {
    const t = step / steps;
    const z = b.depth * 0.5 + 0.02 + frontage.walkwaySpan * t;
    const edge = halfWidth * (step === steps ? 1.12 : 1);
    const left = localPoint(b, centre - edge, 0, z), right = localPoint(b, centre + edge, 0, z);
    for (const p of [left, right]) {
      const road = net.queryNearest(p.x, p.z, 35);
      if (!road || road.dist <= road.halfWidth + 0.16) return [];
      const terrain = getTerrainHeight(p.x, p.z);
      const y = step === steps ? Math.max(terrain, frontage.walkwayY) : terrain;
      if (y < 0.30 || (step === steps && Math.abs(y - frontage.walkwayY) > 0.44)) return [];
      p.y = y + 0.036;
    }
    if (rows.length && Math.abs((rows[rows.length - 1][0].y + rows[rows.length - 1][1].y) - left.y - right.y) > 0.73) return [];
    rows.push([left, right]);
  }
  return rows;
}

const businesses = new WeakMap<PlacedBuilding, StreetBusiness | null>();

/** Use the same door and path as the rendered shopfront. */
export function describeStreetBusiness(b: PlacedBuilding, net: RoadNetworkData): StreetBusiness | null {
  const cached = businesses.get(b);
  if (cached !== undefined) return cached;
  const shop = describeStorefront(b);
  const kind = shop?.sign === 0 ? 'bakery' : shop?.sign === 1 ? 'market' : shop?.sign === 5 ? 'garage' : null;
  const door = kind ? entranceRows(b, net)[0] : null;
  const result: StreetBusiness | null = door && shop && kind ? {
    name: signs[shop.sign].label,
    kind,
    x: (door[0].x + door[1].x) * 0.5,
    y: (door[0].y + door[1].y) * 0.5,
    z: (door[0].z + door[1].z) * 0.5,
  } : null;
  businesses.set(b, result);
  return result;
}

const COLS = 2;
const ROWS = 4;
const CELL_WIDTH = 512;
const CELL_HEIGHT = 128;

function createStorefrontAtlas(): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = COLS * CELL_WIDTH;
  canvas.height = ROWS * CELL_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  for (let i = 0; i < signs.length; i++) {
    const { label, finish, ink } = signs[i];
    const x = i % COLS * CELL_WIDTH, y = Math.floor(i / COLS) * CELL_HEIGHT;
    ctx.fillStyle = `#${finish.toString(16).padStart(6, '0')}`;
    ctx.fillRect(x, y, CELL_WIDTH, CELL_HEIGHT);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 12, y + 15, CELL_WIDTH - 24, CELL_HEIGHT - 30);
    ctx.beginPath();
    for (const edge of [x + 33, x + CELL_WIDTH - 33]) {
      ctx.moveTo(edge - 8, y + 64);
      ctx.lineTo(edge + 8, y + 64);
    }
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = i === 4 ? 'bold 47px Arial, sans-serif' : 'bold 49px Georgia, serif';
    ctx.fillStyle = ink;
    ctx.fillText(label.toLocaleUpperCase('ca'), x + CELL_WIDTH / 2, y + 66, CELL_WIDTH - 103);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export function createStreetFrontageAssets() {
  const atlas = createStorefrontAtlas();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const trim = new THREE.MeshStandardMaterial({ roughness: 0.89 });
  const glass = new THREE.MeshStandardMaterial({ roughness: 0.27, metalness: 0.11,
    emissive: 0xffc999, emissiveIntensity: 0.02 });
  const sign = new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.88, emissive: 0xffffff,
    emissiveMap: atlas, emissiveIntensity: 0 });
  const paving = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, side: THREE.DoubleSide });
  return { box, trim, glass, sign, paving,
    dispose() {
      box.dispose();
      atlas?.dispose();
      for (const material of [trim, glass, sign, paving]) material.dispose();
    },
  };
}

interface ColoredInstance { matrix: THREE.Matrix4; color: number }
type Assets = ReturnType<typeof createStreetFrontageAssets>;

export function buildStreetFrontages(buildings: readonly PlacedBuilding[], assets: Assets, net: RoadNetworkData,
  quality: QualityPreset): { group: THREE.Group; geometries: THREE.BufferGeometry[] } {
  const group = new THREE.Group();
  group.name = 'Street frontages';
  const geometries: THREE.BufferGeometry[] = [];
  const trim: ColoredInstance[] = [], glazing: ColoredInstance[] = [];
  const signPositions: number[] = [], signUvs: number[] = [], signIndices: number[] = [];
  const pathPositions: number[] = [], pathColors: number[] = [];
  const matrix = new THREE.Object3D();
  const color = new THREE.Color();

  function add(dest: ColoredInstance[], b: PlacedBuilding, lx: number, y: number, lz: number,
    width: number, height: number, depth: number, shade: number, pitch = 0): void {
    const p = localPoint(b, lx, y, lz);
    matrix.position.set(p.x, p.y, p.z);
    matrix.rotation.set(pitch, b.yaw, 0, 'YXZ');
    matrix.scale.set(width, height, depth);
    matrix.updateMatrix();
    dest.push({ matrix: matrix.matrix.clone(), color: shade });
  }

  function addSign(b: PlacedBuilding, index: number, x: number, y: number, z: number, width: number, h: number): void {
    const start = signPositions.length / 3;
    for (const [lr, bt] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
      const p = localPoint(b, x + lr * width, y + bt * h, z);
      signPositions.push(p.x, p.y, p.z);
      signUvs.push((index % COLS + 0.5 + lr * 0.98) / COLS,
        1 - (Math.floor(index / COLS) + 0.5 - bt * 0.94) / ROWS);
    }
    signIndices.push(start, start + 1, start + 2, start, start + 2, start + 3);
  }

  for (const b of buildings) {
    const a = b.architecture;
    if (!a || b.archetype === 'warehouse' || b.archetype === 'lighthouse' || b.archetype === 'modern') continue;
    const front = b.depth * 0.5;
    const shop = describeStorefront(b);
    const rows = entranceRows(b, net);
    for (let i = 1; i < rows.length; i++) {
      const [nearLeft, nearRight] = rows[i - 1], [farLeft, farRight] = rows[i];
      color.setHex(i % 3 === 0 ? 0xb8aa92 : i % 3 === 1 ? 0xc2b399 : 0xcbbca2);
      for (const p of [nearLeft, farLeft, nearRight, nearRight, farLeft, farRight]) {
        pathPositions.push(p.x, p.y, p.z);
        pathColors.push(color.r, color.g, color.b);
      }
    }
    if (shop) {
      const { x, width, sign } = shop;
      const finish = signs[sign].finish;
      const frame = sign === 3 ? 0x4c4750 : 0x544940;
      const header = Math.min(2.80, a.floorHeight - 0.34);
      const storefront = front + 0.35;
      add(trim, b, x, 1.30, storefront, width + 0.26, 2.56, 0.12, frame);
      add(trim, b, x, 0.31, storefront + 0.08, width + 0.32, 0.53, 0.18, 0x9c8f7a);
      add(trim, b, x, header, storefront + 0.08, width + 0.25, 0.55, 0.18, finish);
      addSign(b, sign, x, header, storefront + 0.185, width * 0.91, 0.44);
      for (const side of [-1, 1]) {
        const glassWidth = (width - 1.36) * 0.5;
        const centre = x + side * (0.67 + glassWidth * 0.5);
        add(glazing, b, centre, 1.49, storefront + 0.075, glassWidth - 0.12, 1.77, 0.08,
          sign === 0 || sign === 2 ? 0x929382 : 0x607b78);
        add(trim, b, centre, 0.86, storefront + 0.129, glassWidth - 0.15, 0.10, 0.07, 0x9f8967);
        add(trim, b, centre - side * glassWidth * 0.13, 1.47, storefront + 0.12, 0.078, 1.83, 0.07, frame);
      }
      add(glazing, b, x, 1.38, storefront + 0.11, 1.18, 2.12, 0.074, 0x495c5a);
      add(trim, b, x - 0.39, 1.31, storefront + 0.17, 0.072, 0.30, 0.092, 0xb3a482);
      if (shop.awning) {
        const count = quality === 'low' ? 1 : 7;
        for (let stripe = 0; stripe < count; stripe++) {
          const stripeWidth = width / count;
          const sx = x + (stripe + 0.5 - count * 0.5) * stripeWidth;
          const shade = stripe % 2 === 0 ? finish : 0xe9d9b7;
          add(trim, b, sx, header + 0.40, front + 0.74, stripeWidth + 0.012, 0.069, 1.25, shade, 0.32);
          add(trim, b, sx, header + 0.14, front + 1.33, stripeWidth + 0.012, 0.16, 0.045, shade);
        }
      }
    } else if (quality === 'low' && rows.length) {
      add(trim, b, a.doorOffset, 1.35, front + 0.10, 2.12, 2.76, 0.13, 0xcabbab);
      add(trim, b, a.doorOffset, 1.30, front + 0.18, 1.85, 2.58, 0.11, 0x715944);
    }
    if (quality === 'low' || isInHeritageBenchmark(b.x, b.z, 5) ||
      (a.character !== 'city' && a.character !== 'harbour' && a.character !== 'historic')) continue;
    // Return the stone base and one row of windows around the sides visible at street junctions.
    for (const side of [-1, 1]) {
      const wall = side * (b.width * 0.5 + 0.055);
      add(trim, b, wall, 0.47, 0, 0.14, 0.95, b.depth + 0.063, 0xc1b19c);
      add(trim, b, wall, a.floorHeight + 0.16, 0, 0.135, 0.17, b.depth + 0.063, 0xd6c6b1);
      const stacks = quality === 'high' ? [-0.24, 0.24] : [side * 0.17];
      for (const stack of stacks) for (let floor = 0; floor < Math.min(a.floors, 4); floor++) {
        const y = 1.64 + floor * a.floorHeight, z = b.depth * stack;
        if (y + 0.74 >= b.height - 0.80) continue;
        add(trim, b, wall, y, z, 0.11, 1.55, 1.47, 0xd7cab5);
        add(glazing, b, wall + side * 0.08, y, z, 0.07, 1.34, 1.23, 0x535e5d);
        add(trim, b, wall + side * 0.10, y - 0.77, z, 0.26, 0.13, 1.61, 0xc9b89f);
      }
    }
  }

  function finishInstances(entries: readonly ColoredInstance[], material: THREE.Material, name: string): void {
    if (!entries.length) return;
    const instance = new THREE.InstancedMesh(assets.box, material, entries.length);
    instance.name = name;
    entries.forEach((entry, index) => {
      instance.setMatrixAt(index, entry.matrix);
      instance.setColorAt(index, color.setHex(entry.color));
    });
    instance.instanceMatrix.needsUpdate = true;
    if (instance.instanceColor) instance.instanceColor.needsUpdate = true;
    instance.receiveShadow = true;
    instance.computeBoundingSphere();
    group.add(instance);
  }

  finishInstances(trim, assets.trim, 'Storefront trim, awnings and side walls');
  finishInstances(glazing, assets.glass, 'Storefront and side-wall glass');
  if (pathPositions.length) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pathPositions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(pathColors, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, assets.paving);
    mesh.name = 'Paved entrances';
    mesh.receiveShadow = true;
    group.add(mesh);
    geometries.push(geometry);
  }
  if (signPositions.length) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(signPositions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(signUvs, 2));
    geometry.setIndex(signIndices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, assets.sign);
    mesh.name = 'Shop signs';
    group.add(mesh);
    geometries.push(geometry);
  }
  return { group, geometries };
}
