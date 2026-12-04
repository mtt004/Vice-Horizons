import * as THREE from 'three';
import { getRoadNetwork } from './roadNetwork';
import { portoToWorld } from './portoPlacement';
import type { PortoNavigation } from './portoStreetPhysics';

type Building = PortoNavigation['collision']['buildings'][number];
type Cell = { buildings: Building[] };
type Frontage = { x: number; y: number; z: number; nx: number; nz: number; width: number; height: number; seed: number };

const CELL = 40;
const RANGE = 85;
const MAX_BOXES = 780;
const MAX_SIGN_COUNT = 56;
const MAX_PLANTS = 58;
const labels = ['CAFFÈ', 'PANETTERIA', 'EDICOLA', 'DROGHERIA', 'FIORI', 'SARTORIA', 'TRATTORIA', 'LIBRERIA'];
const finishes = [0x35474c, 0x713d32, 0x406054, 0x7b644a, 0x594951, 0x415970, 0x526644, 0x514a46];
const stone = [0xb0a38a, 0xc1ae95, 0xc1b6a0, 0xad9a84];
const key = (x: number, z: number) => `${x}:${z}`;
const fraction = (n: number) => n - Math.floor(n);

function storefrontAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  labels.forEach((label, index) => {
    const x = index % 4 * 256;
    const y = Math.floor(index / 4) * 128;
    ctx.fillStyle = `#${finishes[index].toString(16).padStart(6, '0')}`;
    ctx.fillRect(x, y, 256, 128);
    ctx.strokeStyle = '#d2b582';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 13, y + 15, 230, 98);
    ctx.fillStyle = '#f1dfb6';
    ctx.font = '600 29px Georgia, serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(label, x + 128, y + 66, 207);
  });
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** Small street-facing additions indexed by the existing city footprint data. */
export class PortoStreetDetail {
  readonly group = new THREE.Group();
  readonly wallLights: THREE.Vector3[] = [];
  private readonly cells = new Map<string, Cell>();
  private readonly cache = new WeakMap<Building, Frontage | null>();
  private readonly boxGeometry = new THREE.BoxGeometry();
  private readonly plantGeometry = new THREE.IcosahedronGeometry(.5, 1);
  private readonly signGeometry = new THREE.BufferGeometry();
  private readonly texture = storefrontAtlas();
  private readonly builder = new THREE.Object3D();
  private readonly color = new THREE.Color();
  private readonly boxes = new THREE.InstancedMesh(this.boxGeometry,
    new THREE.MeshStandardMaterial({ roughness: .83 }), MAX_BOXES);
  private readonly plants = new THREE.InstancedMesh(this.plantGeometry,
    new THREE.MeshStandardMaterial({ roughness: .86 }), MAX_PLANTS);
  private readonly signMaterial = new THREE.MeshStandardMaterial({
    map: this.texture, emissiveMap: this.texture, emissive: 0xffefcb, emissiveIntensity: .08,
    roughness: .71, side: THREE.DoubleSide,
  });
  private readonly signs = new THREE.Mesh(this.signGeometry, this.signMaterial);
  private readonly signPositions = new THREE.Float32BufferAttribute(new Float32Array(MAX_SIGN_COUNT * 18), 3);
  private readonly signUVs = new THREE.Float32BufferAttribute(new Float32Array(MAX_SIGN_COUNT * 12), 2);
  private readonly signNormals = new THREE.Float32BufferAttribute(new Float32Array(MAX_SIGN_COUNT * 18), 3);
  private signCount = 0;
  private lastX = Infinity;
  private lastZ = Infinity;
  private lastQuality = '';
  private readonly net = getRoadNetwork();

  constructor(private readonly navigation: PortoNavigation) {
    this.group.name = 'Porto Ventura street-facing detail';
    this.group.add(this.boxes, this.plants, this.signs);
    this.boxes.count = this.plants.count = 0;
    this.signGeometry.setDrawRange(0, 0);
    this.signGeometry.setAttribute('position', this.signPositions);
    this.signGeometry.setAttribute('uv', this.signUVs);
    this.signGeometry.setAttribute('normal', this.signNormals);
    this.signs.frustumCulled = false;
    for (const mesh of [this.boxes, this.plants]) mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (const building of navigation.collision.buildings) {
      if (building.p.length < 3 || building.top - building.bottom < 3.8) continue;
      const [x, z] = building.p.reduce(([x,z], [px,pz]) => [x + px, z + pz], [0,0]);
      const id = key(Math.floor(x / building.p.length / CELL), Math.floor(z / building.p.length / CELL));
      const cell = this.cells.get(id) ?? { buildings: [] };
      cell.buildings.push(building);
      this.cells.set(id, cell);
    }
  }

  get diagnostics() { return { boxes: this.boxes.count, plants: this.plants.count, signs: this.signCount }; }

  private frontage(building: Building): Frontage | null {
    if (this.cache.has(building)) return this.cache.get(building) ?? null;
    let best: Frontage | null = null;
    let closest = Infinity;
    for (let i = 0; i < building.p.length; i++) {
      const [ax, az] = building.p[i];
      const [bx, bz] = building.p[(i + 1) % building.p.length];
      const width = Math.hypot(bx - ax, bz - az);
      if (width < 5.5 || width > 75) continue;
      const x = (ax + bx) * .5, z = (az + bz) * .5;
      const query = portoToWorld(x, building.bottom, z);
      const road = this.net.queryNearest(query.x, query.z, 17, building.bottom);
      if (!road?.edge.def.porto || road.isBridge || Math.abs(road.projY - building.bottom) > 2.0) continue;
      const kerb = road.dist - road.halfWidth;
      if (kerb < 1.15 || kerb > 5 || kerb >= closest) continue;
      const roadX = road.projX - query.x, roadZ = road.projZ - query.z;
      // The Porto transform is shared with the collision and road graph.
      const a = portoToWorld(x + (bz - az) / width, building.bottom, z - (bx - ax) / width);
      const facing = ((a.x - query.x) * roadX + (a.z - query.z) * roadZ) / road.dist;
      if (Math.abs(facing) < .86) continue;
      const sign = Math.sign(facing);
      best = { x, y: building.bottom, z, width, height: building.top - building.bottom,
        nx: (bz - az) / width * sign, nz: (ax - bx) / width * sign,
        seed: fraction(Math.sin(x * .723 + z * 1.391) * 43758.5453) };
      closest = kerb;
    }
    this.cache.set(building, best);
    return best;
  }

  private place(mesh: THREE.InstancedMesh, f: Frontage, along: number, up: number, away: number,
    width: number, height: number, depth: number, color: number, pitch = 0): void {
    if (mesh.count >= (mesh === this.boxes ? MAX_BOXES : MAX_PLANTS)) return;
    this.builder.position.set(f.x + f.nz * along + f.nx * away, f.y + up, f.z - f.nx * along + f.nz * away);
    this.builder.rotation.set(pitch, Math.atan2(f.nx, f.nz), 0, 'YXZ');
    this.builder.scale.set(width, height, depth);
    this.builder.updateMatrix();
    mesh.setMatrixAt(mesh.count, this.builder.matrix);
    mesh.setColorAt(mesh.count, this.color.setHex(color));
    mesh.count++;
  }

  private sign(f: Frontage, along: number, y: number, w: number, index: number): void {
    if (this.signCount >= MAX_SIGN_COUNT) return;
    for (const [s,t] of [[0,0],[1,0],[1,1],[0,0],[1,1],[0,1]]) {
      const l = along + (s - .5) * w;
      const i = this.signCount * 6 + (this.vertexIndex++ % 6);
      this.signPositions.setXYZ(i, f.x + f.nz * l + f.nx * .15, f.y + y + (t - .5) * .52,
        f.z - f.nx * l + f.nz * .15);
      this.signNormals.setXYZ(i, f.nx, 0, f.nz);
      this.signUVs.setXY(i, (index % 4 + .012 + .976 * s) * .25, (1 - Math.floor(index / 4) + .018 + .964 * t) * .5);
    }
    this.signCount++;
  }
  private vertexIndex = 0;

  update(x: number, z: number, daylight: number, quality: string): void {
    this.signMaterial.emissiveIntensity = .055 + (1 - daylight) * .43;
    if (quality === this.lastQuality && Math.hypot(x - this.lastX, z - this.lastZ) < 22) return;
    this.lastX = x;
    this.lastZ = z;
    this.lastQuality = quality;
    this.boxes.count = this.plants.count = this.signCount = this.vertexIndex = 0;
    this.wallLights.length = 0;
    const nearby: Frontage[] = [];
    for (let i = Math.floor((x-RANGE)/CELL); i <= Math.floor((x+RANGE)/CELL); i++) {
      for (let j = Math.floor((z-RANGE)/CELL); j <= Math.floor((z+RANGE)/CELL); j++) {
        for (const building of this.cells.get(key(i,j))?.buildings ?? []) {
          const p = building.p[0];
          if (Math.hypot(p[0]-x,p[1]-z) > RANGE + 25) continue;
          const f = this.frontage(building);
          if (f && Math.hypot(x-f.x,z-f.z) < RANGE) nearby.push(f);
        }
      }
    }
    nearby.sort((a,b) => (a.x-x)**2 + (a.z-z)**2 - (b.x-x)**2 - (b.z-z)**2);
    for (const f of nearby.slice(0, quality === 'low' ? 26 : 38)) {
      const kind = Math.floor(f.seed * finishes.length);
      const pale = stone[kind % stone.length];
      const brick = finishes[kind];
      const width = Math.min(f.width - 1.3, 18);
      // Keep authored entrances untouched. Structural additions are overhead or flush with the facade.
      if (f.height > 9 && f.width < 25) {
        const pilasterHeight = Math.min(f.height * .64, 9.4);
        for (const side of [-1, 1]) {
          const along = side * (f.width * .5 - .32);
          this.place(this.boxes, f, along, pilasterHeight * .5 + .13, -.025, .22, pilasterHeight, .13, pale);
          this.place(this.boxes, f, along, pilasterHeight + .15, -.017, .33, .13, .18, pale);
        }
      }
      if (f.seed > .22) {
        const along = f.seed > .54 ? Math.min(2.0, width * .18) : -Math.min(1.4, width * .14);
        const signWidth = Math.min(4.75, Math.max(2.2, width * .43));
        this.place(this.boxes, f, along, 3.31, .08, signWidth + .1, .59, .13, brick);
        this.sign(f, along, 3.31, signWidth, kind);
        if (kind % 3 !== 1) {
          this.place(this.boxes, f, along, 2.84, .49, signWidth + .15, .075, 1.01, brick, -.24);
          this.place(this.boxes, f, along, 2.72, .97, signWidth + .15, .18, .045, brick);
          if (kind % 2 === 0) for (const stripe of [-.36,-.12,.12,.36]) {
            this.place(this.boxes, f, along + signWidth * stripe, 2.874, .49, signWidth * .095, .018, 1.01, 0xcac1a3, -.24);
          }
        }
        if (this.wallLights.length < 10) {
          const lamp = along + signWidth * .57;
          this.place(this.boxes, f, lamp, 3.54, .23, .19, .32, .22, 0x36332a);
          this.place(this.boxes, f, lamp, 3.44, .30, .14, .13, .093, 0xd9c197);
          this.wallLights.push(new THREE.Vector3(f.x + f.nz * lamp + f.nx * 1.1, f.y + 2.85,
            f.z - f.nx * lamp + f.nz * 1.1));
        }
      }
      if (f.seed > .36 && width > 7) {
        const along = -width * .45;
        const x = f.x + f.nz * along + f.nx * .18, z = f.z - f.nx * along + f.nz * .18;
        if (!this.navigation.interiors.some(room => Math.hypot(room.door[0] - x, room.door[1] - z) < 1.8)) {
          this.place(this.boxes, f, along, .22, .16, .70, .42, .33, kind % 2 ? 0x7a5648 : 0x777b70);
          this.place(this.plants, f, along - .11, .55, .19, .55, .51, .34, 0x465936);
          this.place(this.plants, f, along + .15, .54, .19, .52, .46, .36, 0x596845);
        }
      }
    }
    this.signGeometry.setDrawRange(0, this.signCount * 6);
    this.signPositions.needsUpdate = this.signNormals.needsUpdate = this.signUVs.needsUpdate = true;
    for (const mesh of [this.boxes, this.plants]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }

  dispose(): void {
    this.boxes.dispose();
    this.plants.dispose();
    this.boxes.material.dispose();
    this.plants.material.dispose();
    this.boxGeometry.dispose();
    this.plantGeometry.dispose();
    this.signGeometry.dispose();
    this.signMaterial.dispose();
    this.texture?.dispose();
    this.group.removeFromParent();
  }
}
