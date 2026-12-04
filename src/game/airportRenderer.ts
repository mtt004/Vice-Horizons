import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getAirportAircraftJoint, type AirportAircraft } from './airportFlight';
import type { AircraftPose } from './airportMotion';
import { AirportInstruments } from './airportInstruments';

export type AirportPoint = readonly [number, number, number];
export type AirportQuality = 'low' | 'medium' | 'high';
export type AirportLOD = 0 | 1 | 2;
export type AirportRenderPlane = AirportAircraft;
export interface AirportVisualObject {
  id: string;
  asset: string;
  position: AirportPoint;
  yaw?: number;
  pitch?: number;
  roll?: number;
  scale?: AirportPoint;
}

interface AircraftModel {
  root: THREE.Group;
  parts: { pivot: THREE.Object3D; axis: THREE.Vector3; base: THREE.Vector3; name: string }[];
  passengerDoor?: THREE.Object3D;
  cargoDoor?: THREE.Object3D;
  readonly dither: { value: number };
}
function addAircraftDither(root: THREE.Group, mask: { value: number }): void {
  const seen = new Set<THREE.Material>();
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    for (const material of ([] as THREE.Material[]).concat(node.material)) {
      if (seen.has(material)) continue;
      seen.add(material);
      material.onBeforeCompile = shader => {
        shader.uniforms.airportDither = mask;
        shader.fragmentShader = 'uniform float airportDither;\n' + shader.fragmentShader.replace(
          '#include <alphatest_fragment>',
          `#include <alphatest_fragment>
           float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
           if (airportDither >= 0.0 ? dither >= airportDither : dither < -airportDither) discard;`);
      };
      material.customProgramCacheKey = () => 'airport-lod-v27';
    }
  });
}
interface AircraftView {
  root: THREE.Group;
  models: Partial<Record<AirportLOD, AircraftModel>>;
  failures: Set<AirportLOD>;
  busy?: AirportLOD;
  lastClose: number;
}
const CELL = 150;
interface Tile {
  file: string;
  x: number;
  z: number;
  nodes: number;
  loaded?: THREE.Group;
  retryAt?: number;
}

const READY_BATCH = 4;

function freeTree(root: THREE.Object3D, shared: WeakSet<THREE.Texture['source']>): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  const bitmaps = new Set<ImageBitmap>();
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    geometries.add(node.geometry);
    for (const mat of ([] as THREE.Material[]).concat(node.material)) materials.add(mat);
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) {
    if (!shared.has(texture.source) && typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) bitmaps.add(texture.image);
    if (!(texture instanceof THREE.CanvasTexture) || !shared.has(texture.source)) texture.dispose();
  }
  for (const bitmap of bitmaps) bitmap.close();
  root.removeFromParent();
}

function batchStatic(root: THREE.Group): void {
  root.updateMatrixWorld(true);
  const buckets = new Map<string, THREE.Mesh[]>();
  const center = new THREE.Vector3();
  root.traverse(node => {
    if (!(node instanceof THREE.Mesh) || Array.isArray(node.material) || node.material.transparent) return;
    const geometry = node.geometry as THREE.BufferGeometry;
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox!;
    bounds.getCenter(center).applyMatrix4(node.matrixWorld);
    const span = bounds.getSize(new THREE.Vector3());
    if (Math.max(span.x, span.z) > CELL * 1.5) return;
    const attributes = Object.entries(geometry.attributes).map(([k, v]) => `${k}:${v.itemSize}:${v.normalized}`).sort();
    const key = [Math.floor(center.x / CELL), Math.floor(center.y / 10), Math.floor(center.z / CELL),
      node.material.uuid, Boolean(geometry.index), ...attributes].join('/');
    const batch = buckets.get(key) ?? [];
    batch.push(node);
    buckets.set(key, batch);
  });
  const instances = new Map<THREE.BufferGeometry, number>();
  root.traverse(node => {
    if (node instanceof THREE.Mesh) instances.set(node.geometry, (instances.get(node.geometry) ?? 0) + 1);
  });
  for (const batch of buckets.values()) {
    if (batch.length < 2) continue;
    const copies = batch.map(mesh => mesh.geometry.clone().applyMatrix4(mesh.matrixWorld));
    const merged = mergeGeometries(copies);
    for (const geometry of copies) geometry.dispose();
    if (!merged) continue;
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, batch[0].material);
    mesh.name = 'Airport static material batch';
    root.add(mesh);
    for (const original of batch) {
      const count = (instances.get(original.geometry) ?? 1) - 1;
      instances.set(original.geometry, count);
      if (count === 0) original.geometry.dispose();
      original.removeFromParent();
    }
  }
}

/** Draws V27 in a child of the existing game scene. Owns all loaded GLB resources. */
export class AirportRenderer {
  readonly group = new THREE.Group();
  private readonly loader = new GLTFLoader();
  private readonly imageSources = new Map<string, Promise<THREE.Texture>>();
  private readonly sharedImages = new WeakSet<THREE.Texture['source']>();
  private instruments: AirportInstruments | null = null;
  private readonly aircraft = new Map<AirportRenderPlane, AircraftView>();
  private readonly library = new Map<string, THREE.Group>();
  private readonly dynamic = new Map<string, { asset: string; model: THREE.Object3D }>();
  private pending = 0;
  private nextLoadAt = 0;
  private loadedTiles = 0;
  private tiles: Tile[] = [];
  private readonly uploads: THREE.Mesh[] = [];
  private graphics?: { renderer: THREE.WebGLRenderer; camera: THREE.Camera; scene: THREE.Scene };
  private warming = false;
  private revealedThisFrame = 0;
  private lastLoadMs = 0;
  private disposed = false;
  private readonly staticScene = new THREE.Group();
  private equipmentScene?: THREE.Group;
  private equipmentRequested = false;
  private requested = false;
  error: unknown = null;

  constructor(private readonly base: URL) {
    this.group.name = 'Porto Ventura International V27';
    this.group.add(this.staticScene);
    // Keep only decoded airport image sources across chunks. Each material still
    // owns its wrapping, colour space and transforms, and buffers are never cached.
    this.loader.register(parser => {
      const loadImage = parser.loadImageSource.bind(parser);
      parser.loadImageSource = (index, loader) => {
        const uri = parser.json.images[index]?.uri;
        if (!uri) return loadImage(index, loader);
        const key = new URL(uri, parser.options.path).href;
        let pending = this.imageSources.get(key);
        if (!pending) {
          pending = loadImage(index, loader).then(texture => {
            this.sharedImages.add(texture.source);
            return texture;
          }).catch(error => { this.imageSources.delete(key); throw error; });
          this.imageSources.set(key, pending);
        }
        return pending.then(texture => texture.clone());
      };
      return { name: 'Vice Horizons airport images' };
    });
  }

  bindGraphics(renderer: THREE.WebGLRenderer, camera: THREE.Camera, scene: THREE.Scene): void {
    this.graphics = {renderer,camera,scene};
  }

  private prepareVisibleBatch(): void {
    this.revealedThisFrame = 0;
    if (this.warming || !this.uploads.length || this.disposed) return;
    const batch = this.uploads.splice(-READY_BATCH);
    const draw = () => {
      if (!this.disposed) for (const mesh of batch) mesh.visible = true;
      this.revealedThisFrame = batch.length;
      this.warming = false;
    };
    const g = this.graphics;
    if (!g || !g.renderer.getContext().getExtension('KHR_parallel_shader_compile')) {
      draw();
      return;
    }
    const prep = new THREE.Group();
    for (const mesh of batch) prep.add(mesh.clone(false));
    this.warming = true;
    // Compile only the small mesh batch about to appear, with the host
    // lights and fog. Poll readiness off the rendering stack.
    void g.renderer.compileAsync(prep, g.camera, g.scene).then(draw, error => {
      this.error = error;
      draw();
    });
  }

  get ready(): boolean { return this.loadedTiles > 0; }
  get telemetry() {
    return { ready: this.ready, tiles: this.loadedTiles, pending: this.pending, readyMeshes: this.uploads.length, revealedThisFrame: this.revealedThisFrame, sharedImages: this.imageSources.size,
      lastLoadMs: this.lastLoadMs, visibleAircraft: [...this.aircraft.values()].filter(view => view.root.visible && Object.keys(view.models).length).length };
  }

  loadStatic(): void {
    if (this.requested || this.disposed) return;
    this.requested = true;
    void fetch(new URL('render/tiles.json', this.base)).then(async response => {
      if (!response.ok) throw new Error(`Airport tile index returned ${response.status}`);
      this.tiles = await response.json() as Tile[];
    }).catch(error => { this.error = error; });
  }

  private available(): boolean {
    return !this.pending && !this.warming && this.uploads.length === 0 && !this.disposed && performance.now() >= this.nextLoadAt;
  }

  private loadScene(file: string, useScene: (scene: THREE.Group) => void, failed?: () => void): void {
    this.pending = 1;
    const start = performance.now();
    void this.loader.loadAsync(new URL(`render/${file}`, this.base).href).then(({ scene }) => {
      if (this.disposed) { freeTree(scene, this.sharedImages); return; }
      useScene(scene);
    }).catch(error => { failed?.(); this.error = error; }).finally(() => {
      this.lastLoadMs = performance.now() - start;
      this.nextLoadAt = performance.now() + 85;
      this.pending = 0;
    });
  }

  updateStatic(focus: AirportPoint, quality: AirportQuality): void {
    this.prepareVisibleBatch();
    if (!this.available()) return;
    const range = quality === 'low' ? 1250 : 1620;
    const departed = this.tiles.find(tile => tile.loaded &&
      Math.hypot(tile.x - focus[0], tile.z - focus[2]) > range + 600);
    if (departed?.loaded) {
      freeTree(departed.loaded, this.sharedImages);
      departed.loaded = undefined;
      this.loadedTiles--;
      this.nextLoadAt = performance.now() + 50;
      return;
    }
    let nearest: Tile | undefined;
    let best = range;
    for (const tile of this.tiles) {
      if (tile.loaded || (tile.retryAt ?? 0) > performance.now()) continue;
      const distance = Math.hypot(tile.x - focus[0], tile.z - focus[2]);
      if (distance < best) { best = distance; nearest = tile; }
    }
    if (!nearest) return;
    const tile = nearest;
    this.loadScene(tile.file, scene => {
      batchStatic(scene);
      this.staticScene.add(scene);
      tile.loaded = scene;
      this.loadedTiles++;
      scene.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        node.visible = false;
        node.receiveShadow = true;
        this.uploads.push(node);
      });
    }, () => { tile.retryAt = Infinity; });
  }

  loadEquipment(): void {
    if (this.equipmentRequested || !this.ready || !this.available()) return;
    this.equipmentRequested = true;
    this.loadScene('equipment/runtime_assets.glb', scene => {
      this.equipmentScene = scene;
      for (const node of [...scene.children]) {
        if (!node.name.startsWith('ASSET_')) continue;
        const name = node.name.slice(6).replace(/(?:_0)+$/, '');
        const model = this.library.get(name) ?? new THREE.Group();
        if (!this.library.has(name)) { scene.add(model); this.library.set(name, model); }
        model.add(node);
      }
    });
  }

  updateEquipment(objects: readonly AirportVisualObject[], focus: AirportPoint, range: number): void {
    if (!this.equipmentScene) return;
    const keep = new Set<string>();
    for (const object of objects) {
      const [x, y, z] = object.position;
      if (Math.hypot(x - focus[0], z - focus[2]) > range || Math.abs(y - focus[1]) > 130) continue;
      const previous = this.dynamic.get(object.id);
      let mesh = previous?.model;
      if (!mesh || previous?.asset !== object.asset) {
        mesh?.removeFromParent();
        this.dynamic.delete(object.id);
        mesh = this.library.get(object.asset)?.clone(true);
        if (!mesh) continue;
        mesh.name = object.id;
        this.dynamic.set(object.id, {asset:object.asset,model:mesh});
        this.group.add(mesh);
      }
      keep.add(object.id);
      mesh.position.set(x, y, z);
      mesh.rotation.set(object.pitch ?? 0, object.yaw ?? 0, object.roll ?? 0, 'YXZ');
      if (object.scale) mesh.scale.set(...object.scale);
    }
    for (const [id, entry] of this.dynamic) {
      if (keep.has(id)) continue;
      entry.model.removeFromParent();
      this.dynamic.delete(id);
    }
  }

  private queueModel(aircraft: AirportRenderPlane, view: AircraftView, level: AirportLOD): void {
    if (view.busy !== undefined || !this.ready || !this.available() || view.failures.has(level)) return;
    view.busy = level;
    this.loadScene(`aircraft/${aircraft.s.id}/lod${level}.glb`, scene => {
      const model: AircraftModel = { root: scene, parts: [], dither: { value: 1 } };
      const prefix = `ASSET_plane_${aircraft.s.id}_`;
      for (const mesh of [...scene.children]) {
        if (!mesh.name.startsWith(prefix)) continue;
        if (level === 0 && mesh.name.endsWith('_cockpitScreens16')) {
          this.instruments ??= new AirportInstruments();
          this.sharedImages.add(this.instruments.texture.source);
          const display = this.instruments.texture;
          mesh.traverse(node => {
            if (!(node instanceof THREE.Mesh) || !(node.material instanceof THREE.MeshStandardMaterial)) return;
            const material = node.material.clone();
            material.map = display;
            material.emissiveMap = display;
            material.emissive.set(0xffffff);
            material.emissiveIntensity = .65;
            node.material = material;
          });
        }
        const name = mesh.name.slice(prefix.length);
        const joint = aircraft.s.articulations[name];
        if (name === 'paxdoor') model.passengerDoor = mesh;
        if (name === 'cargodoor') model.cargoDoor = mesh;
        if (!joint) continue;
        const base = new THREE.Vector3(...joint.pivot);
        const pivot = new THREE.Group();
        pivot.position.copy(base);
        scene.add(pivot);
        mesh.position.sub(base);
        pivot.add(mesh);
        model.parts.push({ pivot, axis: new THREE.Vector3(...joint.axis).normalize(), base, name });
      }
      addAircraftDither(scene, model.dither);
      scene.visible = false;
      view.models[level] = model;
      view.root.add(scene);
      scene.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        node.visible = false;
        this.uploads.push(node);
      });
      view.busy = undefined;
    }, () => { view.failures.add(level); view.busy = undefined; });
  }

  updateAircraft(planes: readonly AirportRenderPlane[], focus: AirportPoint,
    selected: AirportRenderPlane | null, quality: AirportQuality, time: number,
    renderedPose: (plane: AirportRenderPlane) => AircraftPose,
    traffic: readonly AirportRenderPlane[] = []): void {
    if (selected) this.instruments?.update(selected, time);
    const viewScale = quality === 'low' ? 0.78 : quality === 'high' ? 1.25 : 1;
    const ordered = [...planes].sort((a, b) => {
      if (a === selected) return -1;
      if (b === selected) return 1;
      return Math.hypot(a.p[0] - focus[0], a.p[2] - focus[2]) - Math.hypot(b.p[0] - focus[0], b.p[2] - focus[2]);
    });
    for (const plane of ordered) {
      const pose = renderedPose(plane);
      const [x, y, z] = pose.p;
      const range = Math.hypot(x - focus[0], y - focus[1], z - focus[2]);
      let view = this.aircraft.get(plane);
      if (!view) {
        if (range > 1600 && plane !== selected) continue;
        const root = new THREE.Group();
        root.name = `Airport aircraft ${plane.s.id}`;
        root.rotation.order = 'YXZ';
        view = { root, models: {}, failures: new Set(), lastClose: time };
        this.aircraft.set(plane, view);
        this.group.add(root);
      }
      view.root.visible = range < 2300 || plane === selected;
      if (!view.root.visible) {
        if (range > 3000 && this.available() && view.busy === undefined) {
          const model = view.models[0] ?? view.models[1] ?? view.models[2];
          if (model) {
            freeTree(model.root, this.sharedImages);
            if (view.models[0] === model) delete view.models[0];
            else if (view.models[1] === model) delete view.models[1];
            else delete view.models[2];
            this.nextLoadAt = performance.now() + 50;
          }
        }
        continue;
      }
      const cabinLimit = 110 * viewScale, apronLimit = 300 * viewScale;
      const selectedHere = plane === selected;
      // Scheduled traffic has no accessible interior. Avoid loading cabin geometry for the queue.
      const closest: AirportLOD = traffic.includes(plane) ? (quality === 'low' ? 2 : 1) : 0;
      const distanceLOD: AirportLOD = selectedHere || range < cabinLimit * 1.27 ? 0 : range < apronLimit * 1.27 ? 1 : 2;
      const near = Math.max(closest, distanceLOD) as AirportLOD;
      const limit = near === 0 ? cabinLimit : apronLimit;
      const blend = selectedHere || near === 2 ? 0 : THREE.MathUtils.clamp((range / limit - 1) / .27, 0, 1);
      const far = near < 2 && blend > 0 ? (near + 1) as AirportLOD : undefined;
      if (near === 0) view.lastClose = time;
      const fallback = view.models[2] ?? view.models[1] ?? view.models[0];
      if (!view.models[near]) this.queueModel(plane, view, fallback || selectedHere ? near : 2);
      else if (far !== undefined && !view.models[far]) this.queueModel(plane, view, far);
      const closeModel = view.models[near];
      const farModel = far === undefined ? undefined : view.models[far];
      const needed = closeModel ?? farModel ?? fallback;
      if (near !== 0 && view.models[0] && time - view.lastClose > 20 && needed !== view.models[0]) {
        freeTree(view.models[0].root, this.sharedImages);
        delete view.models[0];
      }
      view.root.position.set(x, y, z);
      view.root.rotation.set(-pose.pitch, pose.yaw, pose.roll);
      for (const model of Object.values(view.models)) {
        const mixed = closeModel && farModel && (model === closeModel || model === farModel);
        model.root.visible = model === needed || !!mixed;
        if (!model.root.visible) continue;
        model.dither.value = mixed ? (model === closeModel ? 1-blend : blend-1) : 1;
        for (const { pivot, axis, base, name } of model.parts) {
          const joint = getAirportAircraftJoint(plane, name);
          if (!joint) continue;
          pivot.position.set(base.x + joint.slide[0], base.y + joint.slide[1], base.z + joint.slide[2]);
          pivot.quaternion.setFromAxisAngle(axis, joint.angle);
        }
        model.passengerDoor?.position.set(plane.paxOpen ? .12 : 0, plane.paxOpen ? .04 : 0, plane.paxOpen ? 1.2 : 0);
        model.cargoDoor?.position.set(plane.cargoOpen ? .25 : 0, plane.cargoOpen ? 1.62 : 0, 0);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const entry of this.dynamic.values()) entry.model.removeFromParent();
    freeTree(this.staticScene, this.sharedImages);
    if (this.equipmentScene) freeTree(this.equipmentScene, this.sharedImages);
    for (const view of this.aircraft.values()) freeTree(view.root, this.sharedImages);
    this.instruments?.dispose();
    for (const pending of this.imageSources.values()) void pending.then(texture => {
      if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) texture.image.close();
      texture.dispose();
    }, () => {});
    this.imageSources.clear();
    this.group.removeFromParent();
  }
}
