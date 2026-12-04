import * as THREE from 'three';
import { portoFragment, portoVertex } from './portoVenturaShaders';
import { PortoVenturaWorker, type PortoLayer, type PortoPackedGroup } from './portoVenturaWorker';
import { PortoStreetDetail } from './portoStreetDetail';
import type { PortoNavigation as StreetNavigation } from './portoStreetPhysics';

type Triplet = [number, number, number];
type RoadId = number;
type Position = { x: number; y: number; z: number };
type Quality = 'low' | 'medium' | 'high';

export interface PortoWalkSample {
  p: Triplet;
  id: RoadId | null;
  interior?: string | null;
}

export interface PortoSurfaceSample {
  height: number;
  roadId: RoadId | null;
  layer?: number | string;
  structure?: string;
  material: string;
  traction: number;
  water?: boolean;
}

export interface PortoNavigation extends StreetNavigation {
  terrainHeight(x: number, z: number): number;
  coast(x: number): number;
  streetSample(x: number, z: number, y: number, from: RoadId | null): PortoWalkSample | null;
  nearestRoad3(x: number, z: number, y?: number): PortoWalkSample | null;
  buildingBlocked(x: number, z: number, y: number): boolean;
  waterfrontHeight(x: number, z: number): number | null;
  surfaceQuery(x: number, z: number, y: number, previousRoad?: RoadId | null): PortoSurfaceSample;
  routeLanes(from: string, to: string): string[] | null;
  lanePolyline(lane: string): Triplet[] | null;
}

type RenderLayer = Omit<PortoPackedGroup, 'geometry' | 'features' | 'index' | 'inst' | 'index32'> & {
  mesh: THREE.Mesh;
};

interface Adapter {
  navigation: Omit<PortoNavigation, 'walkSample' | 'surfaceQuery'> & {
    walkSample(...args: Parameters<StreetNavigation['walkSample']>): PortoWalkSample | null;
    surfaceQuery(...args: Parameters<PortoNavigation['surfaceQuery']>):
      Omit<PortoSurfaceSample, 'roadId'> & { roadId?: RoadId | null };
  };
  minimap: unknown;
  update(view: { position: Triplet; velocity: Triplet; routePoints: Triplet[]; quality: Quality; focal: number;
    roomPosition: Triplet; orbit: boolean }, now: number): void;
  drawList(): { group: RenderLayer; blend: number; proxy: boolean }[];
  close(): void;
  presets: Record<Quality, { scale: number }>;
  streamer: {
    live: Map<string, { fade: number }>;
    pending: Map<string, unknown>;
    bytes: number;
    plannedTriangles?: number;
    errors: { asset: string; error: string }[];
    stats: { requests: number; completed: number; evicted: number; aborted: number };
  };
}

interface StreamingModule {
  visibleIndexRange(layer: RenderLayer, distance: number, focal: number, scale: number): { start: number; count: number };
}

export interface PortoVenturaView {
  position: Position;
  velocity: Position;
  camera: THREE.PerspectiveCamera;
  quality: Quality;
  routePoints?: readonly Position[];
  roomPosition?: Position;
  orbit?: boolean;
  lights?: {
    sunDirection?: THREE.Vector3;
    sunColor?: THREE.Color;
    daylight?: number;
    headlights?: { position: Position; yaw: number; strength: number };
  };
}

/** Owns the city scene group, while the existing game owns the camera and all simulation. */
export class PortoVenturaRenderer {
  readonly group = new THREE.Group();
  readonly ready: Promise<void>;
  error: unknown = null;
  private adapter: Adapter | null = null;
  private cityNavigation: PortoNavigation | null = null;
  private streetDetail: PortoStreetDetail | null = null;
  private runtime: StreamingModule | null = null;
  private loader: PortoVenturaWorker<RenderLayer> | null = null;
  private closed = false;
  private readonly textures: THREE.Texture[] = [];
  private readonly inverse: THREE.Matrix4;
  private readonly inverseRotation: THREE.Matrix3;
  private readonly localCamera = new THREE.Vector3();
  private readonly sample = new THREE.Vector3();
  private readonly viewport = new THREE.Vector2();
  private readonly drawLayers = new Set<RenderLayer>();
  private readonly seenLayers = new Set<RenderLayer>();
  private startupBytes = 0;
  private lastVisible = { draws: 0, triangles: 0 };
  private readonly frustum = new THREE.Frustum();
  private readonly clip = new THREE.Matrix4();

  private readonly material = new THREE.ShaderMaterial({
    fog: true,
    side: THREE.DoubleSide,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      pvFocal: { value: 600 },
      pvDetailScale: { value: 1 },
      pvMix: { value: 1 },
      pvProxy: { value: 0 },
      pvTime: { value: 0 },
      pvDaylight: { value: 0.95 },
      pvSun: { value: new THREE.Vector3(-0.45, 0.76, 0.47).normalize() },
      pvSunColor: { value: new THREE.Color(0xffefd6) },
      pvAlbedo: { value: null },
      pvRoughness: { value: null },
      pvTextured: { value: 0 },
      pvNormals: { value: 0 },
      pvLamps: { value: Array.from({ length: 6 }, () => new THREE.Vector3()) },
      pvLampCount: { value: 0 },
      pvBeamOrigin: { value: new THREE.Vector3() },
      pvBeamDirection: { value: new THREE.Vector2() },
      pvBeamStrength: { value: 0 },
      pvEyeGround: { value: 0 },
    },
    vertexShader: portoVertex,
    fragmentShader: portoFragment,
  });

  constructor(private readonly renderer: THREE.WebGLRenderer, origin: Position & { yaw: number },
    assetRoot = new URL('./porto-ventura/', document.baseURI)) {
    this.group.name = 'Porto Ventura V16';
    this.group.position.set(origin.x, origin.y, origin.z);
    this.group.rotation.y = origin.yaw;
    this.group.updateMatrixWorld(true);
    this.inverse = this.group.matrixWorld.clone().invert();
    this.inverseRotation = new THREE.Matrix3().setFromMatrix4(this.inverse);
    Object.assign(this.material.defaultAttributeValues, { pvInstanceOffset: [0, 0, 0] });
    this.ready = this.initialize(assetRoot).catch(error => {
      if (!this.closed) this.error = error;
      this.loader?.close();
      throw error;
    });
    // The host may render the rest of the island while the city is starting.
    void this.ready.catch(() => {});
  }

  get navigation(): PortoNavigation | null { return this.cityNavigation; }
  get minimap(): unknown { return this.adapter?.minimap ?? null; }

  isInteriorResident(id: string): boolean {
    return (this.adapter?.streamer.live.get('room:' + id)?.fade ?? 0) > 0;
  }

  get telemetry() {
    const streamer = this.adapter?.streamer;
    return {
      ready: !!this.adapter,
      error: this.error ? String(this.error) : null,
      startupBytes: this.startupBytes,
      residentDynamicBytes: streamer?.bytes ?? 0,
      pending: streamer?.pending.size ?? 0,
      residentLayers: streamer?.live.size ?? 0,
      plannedTriangles: streamer?.plannedTriangles ?? 0,
      drawCalls: this.lastVisible.draws,
      streetDetail: this.streetDetail?.diagnostics ?? null,
      submittedTriangles: this.lastVisible.triangles,
      errors: streamer?.errors.slice() ?? [],
      streaming: streamer?.stats ? { ...streamer.stats } : null,
      decoder: this.loader ? { ...this.loader.stats } : null,
    };
  }

  private async initialize(base: URL): Promise<void> {
    const adapterURL = new URL('integration/vice-horizons.mjs', base).href;
    const streamingURL = new URL('runtime/streaming.mjs', base).href;
    const [integration, streaming] = await Promise.all([
      import(/* @vite-ignore */ adapterURL) as Promise<{
        createPortoVentura(options: {
          manifestURL: URL;
          hostLoad: (asset: PortoLayer, signal?: AbortSignal) => Promise<RenderLayer[]>;
          hostDispose: (groups: RenderLayer[]) => void;
        }): Promise<Adapter>;
      }>,
      import(/* @vite-ignore */ streamingURL) as Promise<StreamingModule>,
    ]);
    if (this.closed) return;
    const loader = new PortoVenturaWorker<RenderLayer>(base, this.makeRenderLayer, this.disposeLayers);
    this.loader = loader;
    const textureLoader = new THREE.TextureLoader();
    const loadAtlas = (file: string, color: boolean) => textureLoader.loadAsync(new URL(file, base).href).then(texture => {
      if (this.closed) { texture.dispose(); return; }
      texture.flipY = false;
      texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texture.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
      texture.needsUpdate = true;
      this.textures.push(texture);
      if (color) {
        this.material.uniforms.pvAlbedo.value = texture;
        this.material.uniforms.pvTextured.value = 1;
      } else {
        this.material.uniforms.pvRoughness.value = texture;
      }
    });
    const textures = Promise.all([
      loadAtlas('assets/textures/albedo_atlas.jpg', true),
      loadAtlas('assets/textures/normal_roughness_atlas.jpg', false),
    ]);
    void textures.catch(() => {});
    const adapter = await integration.createPortoVentura({ manifestURL: new URL('world-manifest.json', base),
      hostLoad: loader.load, hostDispose: this.disposeLayers });
    try {
      await textures;
    } catch (error) {
      adapter.close();
      throw error;
    }
    if (this.closed) { adapter.close(); return; }
    this.runtime = streaming;
    this.adapter = adapter;
    this.cityNavigation = {
      ...adapter.navigation,
      walkSample: (...args) => {
        const hit = adapter.navigation.walkSample(...args);
        return hit ? { ...hit, interior: hit.interior ?? null } : null;
      },
      surfaceQuery: (...args) => {
        const hit = adapter.navigation.surfaceQuery(...args);
        return { ...hit, roadId: hit.roadId ?? null };
      },
    };
    this.streetDetail = new PortoStreetDetail(this.cityNavigation);
    this.group.add(this.streetDetail.group);
    this.startupBytes = adapter.drawList().reduce((total, entry) => total + entry.group.size, 0);
  }

  private makeRenderLayer = (packed: PortoPackedGroup, asset: PortoLayer): RenderLayer => {
    const { geometry: vertices, features, index, inst, index32, ...details } = packed;
    const geo = inst ? new THREE.InstancedBufferGeometry() : new THREE.BufferGeometry();
    const layout = new THREE.InterleavedBuffer(new Float32Array(vertices), 6);
    const bytes = new THREE.InterleavedBuffer(new Uint8Array(features), 8);
    geo.setAttribute('position', new THREE.InterleavedBufferAttribute(layout, 3, 0));
    geo.setAttribute('uv', new THREE.InterleavedBufferAttribute(layout, 2, 3));
    geo.setAttribute('pvMaterialId', new THREE.InterleavedBufferAttribute(layout, 1, 5));
    geo.setAttribute('pvNormalByte', new THREE.InterleavedBufferAttribute(bytes, 3, 0, true));
    geo.setAttribute('pvColorByte', new THREE.InterleavedBufferAttribute(bytes, 3, 3, true));
    geo.setAttribute('pvFeature', new THREE.InterleavedBufferAttribute(bytes, 2, 6));
    geo.setIndex(new THREE.BufferAttribute(index32 ? new Uint32Array(index) : new Uint16Array(index), 1));
    if (inst && geo instanceof THREE.InstancedBufferGeometry) {
      geo.setAttribute('pvInstanceOffset', new THREE.InstancedBufferAttribute(new Float32Array(inst), 3));
      geo.instanceCount = packed.instances;
    }
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(...packed.center), packed.rad);
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.name = `Porto Ventura ${asset.id}`;
    mesh.userData.portoBlend = 0;
    mesh.userData.portoProxy = packed.proxy;
    mesh.onBeforeRender = () => {
      const { pvMix, pvProxy } = this.material.uniforms;
      pvMix.value = mesh.userData.portoBlend;
      pvProxy.value = mesh.userData.portoProxy ? 1 : 0;
      this.material.uniformsNeedUpdate = true;
    };
    return { ...details, mesh };
  };

  private disposeLayers = (groups: RenderLayer[]): void => {
    for (const entry of groups) {
      this.drawLayers.delete(entry);
      entry.mesh.removeFromParent();
      entry.mesh.geometry.dispose();
    }
  };

  private point(p: Position): Triplet {
    return this.sample.set(p.x, p.y, p.z).applyMatrix4(this.inverse).toArray();
  }

  update(view: PortoVenturaView, now = performance.now()): void {
    if (!this.adapter || !this.runtime || this.closed) return;
    const { camera, quality, lights } = view;
    const position = this.point(view.position);
    const v = view.velocity;
    const velocity = this.sample.set(v.x, v.y, v.z).applyMatrix3(this.inverseRotation).toArray();
    const routePoints = (view.routePoints ?? []).slice(0, 4).map(point => this.point(point));
    const roomPosition = view.roomPosition ? this.point(view.roomPosition) : position;
    const focal = this.renderer.getDrawingBufferSize(this.viewport).y /
      (2 * Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV()) / 2));
    this.adapter.update({ position, velocity, routePoints, quality, focal, roomPosition, orbit: !!view.orbit }, now);
    const uniforms = this.material.uniforms;
    const scale = this.adapter.presets[quality].scale;
    uniforms.pvFocal.value = focal;
    uniforms.pvDetailScale.value = scale;
    uniforms.pvTime.value = now / 1000;
    uniforms.pvNormals.value = uniforms.pvRoughness.value ? quality === 'low' ? .40 : 1 : 0;
    if (lights?.daylight !== undefined) uniforms.pvDaylight.value = lights.daylight;
    if (lights?.sunColor) uniforms.pvSunColor.value.copy(lights.sunColor);
    if (lights?.sunDirection) uniforms.pvSun.value.copy(lights.sunDirection).normalize();
    const close = !view.orbit && Math.max(Math.abs(position[0]), Math.abs(position[2])) < 1080;
    if (this.streetDetail) {
      if (close) this.streetDetail.update(position[0], position[2], uniforms.pvDaylight.value, quality);
      this.streetDetail.group.visible = close;
    }
    const nearLamps = close ? this.streetDetail?.wallLights : undefined;
    const lampCount = uniforms.pvDaylight.value < .72 ? Math.min(nearLamps?.length ?? 0, 6) : 0;
    uniforms.pvLampCount.value = lampCount;
    for (let i = 0; i < lampCount; i++) uniforms.pvLamps.value[i].copy(nearLamps![i]).applyMatrix4(this.group.matrixWorld);
    const beam = lights?.headlights;
    uniforms.pvBeamStrength.value = close ? beam?.strength ?? 0 : 0;
    if (beam && close) {
      uniforms.pvBeamOrigin.value.set(beam.position.x, beam.position.y, beam.position.z);
      uniforms.pvBeamDirection.value.set(-Math.sin(beam.yaw), -Math.cos(beam.yaw));
    }
    uniforms.pvEyeGround.value = view.position.y;

    camera.getWorldPosition(this.localCamera).applyMatrix4(this.inverse);
    this.frustum.setFromProjectionMatrix(this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      .multiply(this.group.matrixWorld));
    let draws = 0, triangles = 0;
    this.seenLayers.clear();
    for (const { group, blend, proxy } of this.adapter.drawList()) {
      this.seenLayers.add(group);
      if (!this.drawLayers.has(group)) {
        this.drawLayers.add(group);
        this.group.add(group.mesh);
      }
      const { mesh } = group;
      mesh.userData.portoBlend = blend;
      mesh.userData.portoProxy = proxy;
      const distance = Math.max(0.25, this.localCamera.distanceTo(mesh.geometry.boundingSphere!.center) - group.rad);
      const range = this.runtime.visibleIndexRange(group, distance, focal, scale);
      mesh.geometry.setDrawRange(range.start, range.count);
      mesh.visible = range.count > 0 && this.frustum.intersectsSphere(mesh.geometry.boundingSphere!);
      if (mesh.visible) {
        draws++;
        triangles += range.count / 3 * (group.instances || 1);
      }
    }
    // HLOD geometry stays resident but leaves the scene while its sector is fully refined.
    for (const group of this.drawLayers) {
      if (!this.seenLayers.has(group)) {
        group.mesh.removeFromParent();
        this.drawLayers.delete(group);
      }
    }
    this.lastVisible = { draws, triangles };
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.adapter?.close();
    this.loader?.close();
    this.streetDetail?.dispose();
    this.streetDetail = null;
    this.adapter = null;
    this.cityNavigation = null;
    this.group.removeFromParent();
    this.material.dispose();
    for (const texture of this.textures) texture.dispose();
  }
}
