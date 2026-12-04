import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ProceduralAudio } from './audio';
import { createCarModel, type CarModelRig } from './carModel';
import { WorldChunkStreamer, type QualityPreset } from './chunkStreamer';
import { clamp } from './geoMath';
import { getVehicleCollision, pointInsideCollider, isBox } from './collisions';
import { WeatherSystem, type WeatherMode } from './weatherSystem';
import { IslandActivities, type ActivityHud } from './activitySystem';
import { findRoadsideEventPoint, planLocalDelivery } from './activityLocations';
import { RainEffects } from './rainEffects';
import { WetRoadReflections } from './roadReflections';
import { PedestrianSystem } from './pedestrianSystem';
import { advanceFixedSteps, gameplayFrameSeconds, PHYSICS_STEP_SECONDS } from './fixedStep';
import { createMaterialLibrary, type MaterialLibrary } from './materials';
import { buildStaticWorldFeatures, type StaticWorldBuild } from './roadMeshes';
import { getRoadNetwork } from './roadNetwork';
import { TrafficSystem, type BoardableTrafficVehicle } from './trafficSystem';
import { TrafficRules, type PoliceRoadVehicle, type RoadVehicle } from './trafficRules';
import { createPersonModel } from './personModel';
import { canStandAt, stepWalking, type WalkPose } from './walking';
import { AIRPORT_PARKING_CENTER, ParkedFleet, type LocalCar } from './parkedFleet';
import { getVehicleLayout, STREET_VEHICLE_STYLE, VEHICLE_STYLE, vehicleConfig, type VehicleStyle } from './vehicleStyles';
import { PoliceSystem } from './policeSystem';
import type { PoliceSearchArea } from './policeSearch';
import { damageMessage, damagedHeadlamp, UNDAMAGED_VEHICLE } from './vehicleDamage';
import {
  carLocalPosition, doorSweepClear, planVehicleAccess, vehicleAccessFrame, VEHICLE_ACCESS_SECONDS,
  type AccessDirection, type DoorApproach, type DoorSide,
} from './vehicleAccess';
import type { WantedStatus } from './wantedSystem';
import { getDriveSurfaceHeight, getRegionAt, getTerrainHeight, setPortoSurfaceQuery, setMontePhysics } from './terrain';
import {
  type WorldCollider,
  type VehicleInput,
  type VehicleState,
  createInitialVehicleState,
  respawnVehicleOnNearestRoad,
  stepVehiclePhysics,
  VEHICLE_HANDLING_CONFIGS,
  type HandlingProfile,
} from './vehiclePhysics';
import { PLAYER_SPAWN, WORLD_HALF } from './worldData';
import { PORTO_ORIGIN, PORTO_YAW, isPortoReplacementArea } from './portoPlacement';
import { PortoVenturaRenderer } from './portoVenturaRenderer';
import { PortoStreetPhysics } from './portoStreetPhysics';
import { MonteCarloRuntime } from './monteCarloRuntime';
import { AirportRuntime, type AirportPose } from './airportRuntime';

export type CameraMode = 'chase' | 'cockpit' | 'orbit' | 'elevated' | 'aerial';

interface ActiveVehicleAccess {
  direction: AccessDirection;
  car: LocalCar;
  approach: DoorApproach;
  originalWalker: WalkPose | null;
  elapsed: number;
  trafficId?: number;
}

interface DepartingDriver {
  model: ReturnType<typeof createPersonModel>;
  pose: WalkPose;
  heading: number;
  age: number;
}

type BoardingTarget = { car: LocalCar; traffic?: undefined } | { car?: undefined; traffic: BoardableTrafficVehicle };

export const CAMERA_MODE_LABELS: Record<CameraMode, string> = {
  chase: 'Chase Cam',
  cockpit: 'Driver Cockpit',
  orbit: 'Free Orbit',
  elevated: 'Map Drone',
  aerial: 'Island Aerial',
};

const CAMERA_MODES: CameraMode[] = ['chase', 'cockpit', 'orbit', 'elevated', 'aerial'];
const NO_AIRPORT_INPUT: ReadonlySet<string> = new Set();

export type GameModeState = 'title' | 'playing' | 'paused';

export interface HudTelemetry {
  speedKmh: number;
  gear: number;
  engineRpm: number;
  reversing: boolean;
  braking: boolean;
  stabilityActive: boolean;
  tractionControlActive: boolean;
  absActive: boolean;
  onRoad: boolean;
  onBridge: boolean;
  inWater: boolean;
  regionName: string;
  regionSubtitle: string;
  roadName: string | null;
  fps: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  cameraMode: CameraMode;
  quality: QualityPreset;
  handlingProfile: HandlingProfile;
  weatherLabel: string;
  weatherMode: WeatherMode;
  surfaceType: string;
  wetness: number;
  loadedPopChunks: number;
  highLodChunks: number;
  wanted: WantedStatus;
  policeSearchArea: Readonly<PoliceSearchArea> | null;
  onFoot: boolean;
  firstPersonOnFoot?: boolean;
  airportInteraction?: { prompt: string; guidance: string };
  vehiclePrompt: string;
  damageLabel: string;
  activities: ActivityHud;
}

export class ViceHorizonsEngine {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;
  private mats: MaterialLibrary;
  private staticWorld: StaticWorldBuild;
  private streamer: WorldChunkStreamer;
  private porto: PortoVenturaRenderer;
  readonly monte = new MonteCarloRuntime();
  readonly airport = new AirportRuntime();
  private portoPhysics: PortoStreetPhysics | null = null;
  private nextPortoRoute = 0;
  private portoRoute: { x: number; y: number; z: number }[] = [];
  private traffic: TrafficSystem;
  private police: PoliceSystem;
  private pedestrians: PedestrianSystem;
  private carRig: CarModelRig;
  private carStyle: VehicleStyle = 'bmw';
  private walker = createPersonModel();
  private parkedFleet = new ParkedFleet();
  private walking: WalkPose | null = null;
  private footCameraYaw = 0;
  private firstPersonOnFoot = false;
  private footLookPitch = 0;
  private cameraInEnclosedWalkway = false;
  private vehicleNotice = '';
  private vehicleNoticeUntil = 0;
  private vehicleAccess: ActiveVehicleAccess | null = null;
  private departingDriver: DepartingDriver | null = null;
  private carState: VehicleState;
  private audio = new ProceduralAudio();
  private weather = new WeatherSystem();
  private activities = new IslandActivities();
  private roadsidePerson: ReturnType<typeof createPersonModel> | null = null;
  private rainFX = new RainEffects();
  private wetReflections!: WetRoadReflections;

  private sunLight: THREE.DirectionalLight;
  private environmentTarget: THREE.WebGLRenderTarget;
  private roadFinish: { material: THREE.MeshStandardMaterial; color: THREE.Color; roughness: number }[];
  private nextShadowUpdate = 0;
  private skyFill: THREE.HemisphereLight;
  private readonly contactShadow = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 6.1).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      depthWrite: false, transparent: true, polygonOffset: true, polygonOffsetFactor: -1,
      uniforms: { strength: { value: .62 } },
      vertexShader: 'varying vec2 shadowUV; void main() { shadowUV=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `varying vec2 shadowUV; uniform float strength; void main() {
        vec2 p = (shadowUV - .5) * 2.;
        float contact = (1. - smoothstep(.30, .98, abs(p.x))) *
          (1. - smoothstep(.38, .98, abs(p.y)));
        gl_FragColor = vec4(.023, .028, .033, contact * strength);
      }`,
    }));
  private headlights: THREE.SpotLight[] = [];
  private dayTime = 0.115; // Start with an oblique morning sun. One game day lasts 40 minutes.
  private sunDirection = new THREE.Vector3(-0.45, 0.58, 0.65).normalize();
  private dayFogColor = new THREE.Color(0xb0c6ce);
  private stormFogColor = new THREE.Color(0x72818a);
  private nightFogColor = new THREE.Color(0x15243a);
  private dayZenithColor = new THREE.Color(0x477da8);
  private nightZenithColor = new THREE.Color(0x061025);
  private dayHorizonColor = new THREE.Color(0xa6dcf5);
  private nightHorizonColor = new THREE.Color(0x21334b);
  private dayMidColor = new THREE.Color(0x79afcf);
  private nightMidColor = new THREE.Color(0x14284d);
  private skyMesh: THREE.Mesh;
  private debugGroup: THREE.Group;
  private debugEnabled = false;
  private readonly trafficFrustum = new THREE.Frustum();
  private readonly trafficProjection = new THREE.Matrix4();
  private readonly spawnObstacles: WorldCollider[]=[];
  private trafficWeekday=2;
  private frameMilliseconds=0;
  private diagnosticsAt=0;
  private parkingX=Infinity;
  private parkingZ=Infinity;
  private nextParking=0;
  private openingTraffic=false;
  private readonly trafficDiagnostics = document.createElement('pre');
  private collisionDebugMesh: THREE.LineSegments | null = null;

  private gameState: GameModeState = 'title';
  private cameraMode: CameraMode = 'chase';
  private quality: QualityPreset = 'medium';
  private handlingProfile: HandlingProfile = 'balanced';
  private muted = false;

  // Input state
  private keys = new Set<string>();
  private dragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private orbitYawOffset = 0;
  private orbitPitch = 0.24;
  private orbitDistance = 9.2;
  private elevatedDistance = 520;
  private aerialDistance = 4200;

  // Camera smoothing state
  private camPos = new THREE.Vector3();
  private camTarget = new THREE.Vector3();
  private camInitialized = false;
  private graphicsInterrupted = false;
  private nextWorldBuild = 0;

  // Scratch vectors (Zero-GC loop)
  private _desiredPos = new THREE.Vector3();
  private _desiredTarget = new THREE.Vector3();
  private _forward = new THREE.Vector3();
  private _cockpitWorld = new THREE.Vector3();
  private _nearbyColliders: WorldCollider[] = [];
  private trafficRoadVehicles: RoadVehicle[] = [];
  private parkedRoadVehicles: RoadVehicle[] = [];
  private policeRoadVehicles: PoliceRoadVehicle[] = [];
  private policeOnFoot: WalkPose[] = [];
  private _lastTickTime = performance.now();
  private physicsAccumulator = 0;

  // Loop & FPS accounting
  private frameId = 0;
  private disposed = false;
  private titleTime = 0;
  private fpsFrames = 0;
  private fpsAccum = 0;
  private currentFps = 60;
  private lastHudEmit = 0;
  private onTelemetry: (t: HudTelemetry) => void;
  private onActionShortcut?: (action: 'map' | 'pause') => void;

  constructor(
    container: HTMLElement,
    options: {
      initialQuality?: QualityPreset;
      autostart?: boolean;
      onTelemetry: (t: HudTelemetry) => void;
      onActionShortcut?: (action: 'map' | 'pause') => void;
    },
  ) {
    this.container = container;
    this.onTelemetry = options.onTelemetry;
    this.onActionShortcut = options.onActionShortcut;
    this.quality = options.initialQuality ?? 'low';

    // Detect software WebGL (SwiftShader/llvmpipe) to pace CPU rendering safely
    this.isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const width = Math.max(320, container.clientWidth || window.innerWidth);
    const height = Math.max(240, container.clientHeight || window.innerHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.78;
    this.renderer.setSize(width, height);
    this.applyQualityPixelRatio();
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && this.quality !== 'low';
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.add(this.rainFX.group);
    const horizonColor = new THREE.Color(0x4b9cd3);
    this.scene.background = horizonColor;
    this.scene.fog = new THREE.FogExp2(0x5ca8de, 0.000038);

    this.camera = new THREE.PerspectiveCamera(58, width / height, 0.35, 40000);

    // Studio/Caribbean environment reflection map (PMREM RoomEnvironment)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environmentTarget = pmrem.fromScene(room, 0.04);
    this.scene.environment = this.environmentTarget.texture;
    room.dispose();
    pmrem.dispose();

    // Procedural Caribbean Daylight Sky Dome (centered on camera so never far-clipped)
    const sunDir = new THREE.Vector3(-0.45, 0.58, 0.65).normalize();
    const skyGeo = new THREE.SphereGeometry(28000, 32, 16);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uSunDir: { value: sunDir.clone() },
        uZenith: { value: new THREE.Color(0x1668bd) },
        uMidSky: { value: new THREE.Color(0x49a4e6) },
        uHorizon: { value: new THREE.Color(0xa6dcf5) },
        uCloud: { value: 0.06 },
        uDaylight: { value: 1 },
        uTime: { value: 0 },
      },
      vertexShader: `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(position);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform vec3 uZenith;
        uniform vec3 uMidSky;
        uniform vec3 uHorizon;
        uniform float uCloud;
        uniform float uDaylight;
        uniform float uTime;
        varying vec3 vWorldDir;

        float cloudHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float cloudNoise(vec2 p) {
          vec2 cell = floor(p);
          vec2 f = fract(p);
          vec2 blend = f * f * (3.0 - 2.0 * f);
          return mix(mix(cloudHash(cell), cloudHash(cell + vec2(1.0, 0.0)), blend.x),
                     mix(cloudHash(cell + vec2(0.0, 1.0)), cloudHash(cell + vec2(1.0, 1.0)), blend.x), blend.y);
        }
        void main() {
          vec3 d = normalize(vWorldDir);
          float h = clamp(d.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uMidSky, smoothstep(0.0, 0.22, h));
          col = mix(col, uZenith, smoothstep(0.18, 0.85, h));
          float sunDot = max(dot(d, uSunDir), 0.0);
          float stormCover = smoothstep(0.24, 0.78, uCloud);
          col = mix(col, vec3(0.27, 0.33, 0.39) * mix(0.12, 1.0, uDaylight), stormCover * 0.88);
          float veil = 1.0 - stormCover;
          col += vec3(1.0, 0.86, 0.66) * pow(sunDot, 18.0) * 0.22 * veil;
          col += vec3(1.0, 0.96, 0.8) * smoothstep(0.998, 0.9998, sunDot) * veil;
          if (d.y > 0.0) {
            vec2 p = d.xz * (2.3 / (h + 0.2)) + vec2(uTime * 0.005, uTime * 0.002);
            float density = 0.56 * cloudNoise(p) + 0.27 * cloudNoise(p * 2.1)
                          + 0.12 * cloudNoise(p * 4.4) + 0.05 * cloudNoise(p * 8.1);
            float threshold = mix(0.61, 0.24, uCloud);
            float cloud = smoothstep(threshold, threshold + 0.15, density) * smoothstep(0.0, 0.16, h);
            vec3 silver = mix(vec3(0.62, 0.69, 0.73), vec3(0.92, 0.90, 0.84), density);
            vec3 storm = mix(vec3(0.28, 0.33, 0.36), vec3(0.48, 0.53, 0.57), density);
            vec3 litCloud = mix(silver, storm, smoothstep(0.25, 0.8, uCloud));
            col = mix(col, litCloud * mix(0.075, 1.0, uDaylight), cloud);
          }
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.frustumCulled = false;
    this.scene.add(this.skyMesh);

    // Warm Caribbean Sun + Cool Sky/Ocean Hemisphere Fill
    this.skyFill = new THREE.HemisphereLight(0x88c0f5, 0x2e4d18, 0.55);
    this.scene.add(this.skyFill);

    this.sunLight = new THREE.DirectionalLight(0xfff1d0, 1.55);
    this.sunLight.position.copy(sunDir).multiplyScalar(800);
    this.sunLight.castShadow = this.renderer.shadowMap.enabled;
    this.sunLight.shadow.autoUpdate = this.quality === 'high';
    this.sunLight.shadow.needsUpdate = true;
    this.sunLight.shadow.mapSize.width = 1024;
    this.sunLight.shadow.mapSize.height = 1024;
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 1600;
    const d = 110;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.02;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Build shared materials, static roads/water/ocean, and chunked terrain streamer
    this.mats = createMaterialLibrary(this.renderer);
    this.roadFinish = [this.mats.roadHighway, this.mats.roadArterial, this.mats.roadBridge, this.mats.roadPad,
      this.mats.roadStone, this.mats.roadDirt].map(material => ({
      material, color: material.color.clone(), roughness: material.roughness,
    }));
    this.wetReflections = new WetRoadReflections(this.mats);
    this.staticWorld = buildStaticWorldFeatures(this.mats);
    this.scene.add(this.staticWorld.group, this.airport.group, this.monte.group);
    this.airport.renderer.bindGraphics(this.renderer, this.camera, this.scene);
    this.airport.bindWorldColliders((x,z,out) => {
      this.streamer.getNearbyColliders(x,z,out);
      this.portoPhysics?.appendColliders(x,z,out);
      this.monte.physics?.appendColliders(x,z,out);
    });

    this.streamer = new WorldChunkStreamer(this.mats, this.quality);
    this.scene.add(this.streamer.group);
    this.porto = new PortoVenturaRenderer(this.renderer, { ...PORTO_ORIGIN, yaw: PORTO_YAW });
    this.scene.add(this.porto.group);
    void this.porto.ready.then(() => {
      const navigation = this.porto.navigation;
      if (this.disposed || !navigation) return;
      setPortoSurfaceQuery((x, z, y) => {
        const sample = navigation.surfaceQuery(x, z, y);
        return { ...sample, roadId: typeof sample.roadId === 'number' ? sample.roadId : null };
      });
      this.portoPhysics = new PortoStreetPhysics(navigation);
      this.seedParkedVehicles();
    }).catch(error => {
      if (this.disposed) return;
      console.error('Unable to load Porto Ventura', error);
      this.vehicleNotice = 'Porto Ventura could not load';
      this.vehicleNoticeUntil = Infinity;
      if (isPortoReplacementArea(this.carState.x,this.carState.z)) {
        this.placeRecoveryCar();
        this.resetRecoveryView();
      }
    });
    const trafficRules = new TrafficRules(getRoadNetwork());
    this.traffic = new TrafficSystem(this.quality, trafficRules);
    this.scene.add(this.traffic.group);
    this.police = new PoliceSystem(trafficRules);
    this.police.setWorldColliderQuery((x,z,out) => this.gatherWorldColliders(x,z,out), (x,z,out) => {
      this.traffic.appendNearbyColliders(x,z,out);
      this.parkedFleet.appendColliders(x,z,out);
    });
    this.scene.add(this.police.group);
    this.pedestrians = new PedestrianSystem(this.quality);
    this.scene.add(this.pedestrians.group);

    // Spawn on the production city street, then use the shared road safety checks.
    this.carState = createInitialVehicleState();
    respawnVehicleOnNearestRoad(this.carState);
    this.carRig = createCarModel('bmw');
    this.syncCarTransform();
    this.scene.add(this.carRig.root, this.parkedFleet.group, this.walker.root, this.contactShadow);
    this.walker.root.visible = false;
    // Headlights are attached to the local car frame, facing its -Z forward axis.
    for (const side of [-1, 1]) {
      const light = new THREE.SpotLight(0xfff5da, 0, 90, Math.PI / 7, 0.58, 1.25);
      light.position.set(side * 0.7, 1.15, -1.7);
      light.target.position.set(side * 0.7, 0.05, -42);
      this.carRig.root.add(light, light.target);
      this.headlights.push(light);
    }

    // Warm up immediate spawn chunks synchronously so frame 1 is complete
    const warmX = options.autostart ? this.carState.x : 0;
    const warmZ = options.autostart ? this.carState.z : 3400;
    for (let step = 0; step < 36; step++) {
      this.streamer.update(warmX, warmZ, 4);
    }

    this.seedParkedVehicles();

    // Build optional world-debug overlay (chunk bounds + road centerlines)
    this.debugGroup = this.buildDebugOverlay();
    this.debugGroup.visible = false;
    this.scene.add(this.debugGroup);
    this.trafficDiagnostics.hidden=true;
    this.trafficDiagnostics.setAttribute('aria-label','Traffic diagnostics');
    this.trafficDiagnostics.style.cssText='position:fixed;left:12px;bottom:90px;z-index:30;pointer-events:none;background:#07121dec;color:#eef7ff;padding:10px 13px;border-radius:7px;font:12px/1.45 monospace;margin:0';
    document.body.append(this.trafficDiagnostics);

    if (options.autostart) {
      this.gameState = 'playing';
      document.body.dataset.state = 'playing';
    } else {
      this.gameState = 'title';
      document.body.dataset.state = 'title';
    }

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.bindEvents();
    this.updateCamera(1);
    this.renderer.render(this.scene, this.camera);
    this.emitTelemetry(true);
    this.startLoop();
  }

  private buildDebugOverlay(): THREE.Group {
    const dbg = new THREE.Group();
    const gridHelper = new THREE.GridHelper(WORLD_HALF * 2, 20, 0x38bdf8, 0x0284c7);
    gridHelper.position.y = 45;
    dbg.add(gridHelper);

    const net = getRoadNetwork();
    const linePts: THREE.Vector3[] = [];
    for (const edge of net.edges) {
      for (let i = 0; i < edge.samples.length - 1; i++) {
        const a = edge.samples[i];
        const b = edge.samples[i + 1];
        linePts.push(new THREE.Vector3(a.x, a.y + 1.5, a.z));
        linePts.push(new THREE.Vector3(b.x, b.y + 1.5, b.z));
      }
    }
    const lineGeo = new THREE.BufferGeometry().setFromPoints(linePts);
    const lineMat = new THREE.LineBasicMaterial({ color: 0xfef08a });
    dbg.add(new THREE.LineSegments(lineGeo, lineMat));
    // Debug mode also reveals the *physical*, rotated building rectangles.
    // This makes invisible-wall regressions obvious during local driving.
    const collisionGeo = new THREE.BufferGeometry();
    collisionGeo.setAttribute('position',new THREE.BufferAttribute(new Float32Array(160*8*3),3)
      .setUsage(THREE.DynamicDrawUsage));
    collisionGeo.setDrawRange(0,0);
    this.collisionDebugMesh=new THREE.LineSegments(collisionGeo,
      new THREE.LineBasicMaterial({color:0xff6666,transparent:true,opacity:0.88,depthTest:false}));
    this.collisionDebugMesh.frustumCulled=false;
    dbg.add(this.collisionDebugMesh);
    return dbg;
  }

  private updateCollisionDebug(): void {
    const wire=this.collisionDebugMesh;
    if (!wire) return;
    const attr=wire.geometry.getAttribute('position') as THREE.BufferAttribute;
    const data=attr.array as Float32Array;
    let offset=0;
    for (const col of this._nearbyColliders) {
      if (!isBox(col) || offset+24>data.length) continue;
      const c=Math.cos(col.yaw),s=Math.sin(col.yaw);
      const local:[number,number][]= [[-col.halfWidth,-col.halfDepth],[col.halfWidth,-col.halfDepth],
        [col.halfWidth,col.halfDepth],[-col.halfWidth,col.halfDepth]];
      const pts=local.map(([lx,lz])=>[col.x+lx*c+lz*s,col.z-lx*s+lz*c]);
      const y=(col.minY??this.carState.y)+1;
      for(let i=0;i<4;i++) {
        const a=pts[i],b=pts[(i+1)%4];
        data[offset++]=a[0];data[offset++]=y;data[offset++]=a[1];
        data[offset++]=b[0];data[offset++]=y;data[offset++]=b[1];
      }
    }
    wire.geometry.setDrawRange(0,offset/3);
    attr.needsUpdate=true;
  }

  private applyQualityPixelRatio(): void {
    if (this.isSoftwareGl) {
      this.renderer.setPixelRatio(1);
      return;
    }
    const maxPr = this.quality === 'low' ? 1.0 : this.quality === 'medium' ? 1.5 : 2.0;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxPr));
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      if (this.gameState === 'playing') e.preventDefault();
    }
    const detained = this.police.wanted.status().phase === 'detained';
    if (detained && (e.code === 'KeyE' || e.code === 'KeyF' || e.code === 'KeyR')) return;
    this.keys.add(e.code);
    this.audio.unlock();

    if (e.repeat) return;
    if (this.gameState === 'playing' && !detained && this.airport.key(e.code, this.walking)) return;

    if (e.code === 'KeyC' && this.gameState === 'playing') {
      this.cycleCameraMode();
    } else if (e.code === 'KeyT' && this.gameState === 'playing') {
      this.cycleWeatherMode();
    } else if (e.code === 'KeyF' && this.gameState === 'playing') {
      if (this.airport.active) {
        const landing = this.airport.exit();
        if (landing) this.resumeAirportWalking(landing);
        else if (this.airport.parachuting) {
          this.orbitYawOffset = 0;
          this.camInitialized = false;
          this.setCameraMode('chase');
        }
      } else if (this.walking && this.airport.boardNearby(this.walking)) {
        this.finishWalking();
        this.orbitYawOffset = 0;
        this.camInitialized = false;
        this.emitTelemetry(true);
      } else this.toggleVehicle();
    } else if (e.code === 'KeyE' && this.gameState === 'playing') {
      const wasActive = this.airport.active;
      const airportMode = this.airport.mode;
      if (this.airport.interact(this.walking)) {
        if (this.airport.active && !wasActive) {
          this.finishWalking();
          this.orbitYawOffset = 0;
          this.camInitialized = false;
        }
        if (airportMode !== 'pilot' && this.airport.mode === 'pilot') {
          this.setCameraMode('cockpit');
          this.camInitialized = false;
        } else this.emitTelemetry(true);
      } else this.interactWithActivity();
    } else if (e.code === 'KeyR' && this.gameState === 'playing') {
      this.respawn();
    } else if (e.code === 'KeyM' && this.gameState === 'playing') {
      this.onActionShortcut?.('map');
    } else if ((e.code === 'Escape' || e.code === 'KeyP') && this.gameState !== 'title') {
      this.onActionShortcut?.('pause');
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onBlur = (): void => {
    this.keys.clear();
    this.dragging = false;
  };

  private onPointerDown = (e: PointerEvent): void => {
    this.audio.unlock();
    if (this.gameState !== 'playing') return;
    this.dragging = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.dragging || this.gameState !== 'playing') return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    // Non-inverted horizontal mouse look: dragging right rotates camera view right
    const sens = 0.0052;
    this.orbitYawOffset -= dx * sens;
    if (this.walking && this.firstPersonOnFoot) {
      this.footLookPitch = clamp(this.footLookPitch - dy * sens * .75, -1.35, 1.35);
    } else {
      this.orbitPitch = clamp(this.orbitPitch + dy * sens * 0.75, 0.04, 1.32);
    }
  };

  private onPointerUp = (): void => {
    this.dragging = false;
  };

  private onWheel = (e: WheelEvent): void => {
    if (this.gameState !== 'playing') return;
    const factor = 1 + Math.sign(e.deltaY) * 0.12;
    if (this.cameraMode === 'orbit' || this.cameraMode === 'chase') {
      this.orbitDistance = clamp(this.orbitDistance * factor, 5.5, 32);
    } else if (this.cameraMode === 'elevated') {
      this.elevatedDistance = clamp(this.elevatedDistance * factor, 160, 1400);
    } else if (this.cameraMode === 'aerial') {
      this.aerialDistance = clamp(this.aerialDistance * factor, 1800, 9000);
    }
  };

  private onResize = (): void => {
    if (this.disposed || this.graphicsInterrupted) return;
    const width = Math.max(320, this.container.clientWidth || window.innerWidth);
    const height = Math.max(240, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.applyQualityPixelRatio();
    this.renderer.render(this.scene, this.camera);
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('resize', this.onResize);
    const dom = this.renderer.domElement;
    dom.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    dom.addEventListener('wheel', this.onWheel, { passive: true });
    dom.addEventListener('webglcontextlost', this.onGraphicsInterrupted);
    dom.addEventListener('webglcontextrestored', this.onGraphicsRestored);
  }

  private unbindEvents(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.onResize);
    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    dom.removeEventListener('wheel', this.onWheel);
    dom.removeEventListener('webglcontextlost', this.onGraphicsInterrupted);
    dom.removeEventListener('webglcontextrestored', this.onGraphicsRestored);
  }

  startGame(): void {
    this.openingTraffic=this.gameState==='title';
    this.audio.unlock();
    this.audio.playClick();
    this.gameState = 'playing';
    this.physicsAccumulator = 0;
    this._lastTickTime = performance.now();
    this.audio.setPaused(false);
    this.keys.clear();
    this.orbitYawOffset = 0;
    this.orbitPitch = 0.22;
    this.camInitialized = false;
    document.body.dataset.state = 'playing';
    this.emitTelemetry(true);
  }

  setGameState(next: GameModeState): void {
    this.gameState = next;
    this.physicsAccumulator = 0;
    this._lastTickTime = performance.now();
    document.body.dataset.state = next;
    this.audio.setPaused(next !== 'playing');
    if (next !== 'playing') {
      this.keys.clear();
      this.dragging = false;
    }
    this.emitTelemetry(true);
  }

  cycleCameraMode(): CameraMode {
    if (this.airport.parachuting) return this.cameraMode;
    if (this.airport.active) {
      this.setCameraMode(this.cameraMode === 'cockpit' ? 'chase' : 'cockpit');
      this.camInitialized = false;
      return this.cameraMode;
    }
    if (this.walking) {
      this.firstPersonOnFoot = !this.firstPersonOnFoot;
      this.footLookPitch = 0;
      this.camInitialized = false;
      this.audio.playClick();
      this.emitTelemetry(true);
      return this.cameraMode;
    }
    const idx = CAMERA_MODES.indexOf(this.cameraMode);
    this.cameraMode = CAMERA_MODES[(idx + 1) % CAMERA_MODES.length];
    this.orbitYawOffset = 0;
    this.audio.playClick();
    this.emitTelemetry(true);
    return this.cameraMode;
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.orbitYawOffset = 0;
    this.audio.playClick();
    this.emitTelemetry(true);
  }

  setQuality(q: QualityPreset): void {
    this.quality = q;
    this.applyQualityPixelRatio();
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && q !== 'low';
    this.sunLight.castShadow = this.renderer.shadowMap.enabled;
    this.sunLight.shadow.autoUpdate = q === 'high';
    this.sunLight.shadow.needsUpdate = true;
    this.nextShadowUpdate = 0;
    this.streamer.setQuality(q);
    this.traffic.setQuality(q);
    this.pedestrians.setQuality(q);
    this.emitTelemetry(true);
  }

  setHandlingProfile(profile: HandlingProfile): void {
    if (!(profile in VEHICLE_HANDLING_CONFIGS)) return;
    this.handlingProfile = profile;
    this.emitTelemetry(true);
  }

  cycleWeatherMode(): WeatherMode {
    const modes:WeatherMode[]=['auto','dry','rain'];
    const next=modes[(modes.indexOf(this.weather.getMode())+1)%modes.length];
    this.weather.setMode(next);
    this.emitTelemetry(true);
    return next;
  }

  setWeatherMode(mode:WeatherMode):void {this.weather.setMode(mode);this.emitTelemetry(true);}

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.audio.setMuted(muted);
  }

  isMuted(): boolean {
    return this.muted;
  }

  setDebugOverlay(enabled: boolean): void {
    this.debugEnabled = enabled;
    this.debugGroup.visible = enabled;
    this.trafficDiagnostics.hidden=!enabled;
  }

  private onGraphicsInterrupted = (event: Event): void => {
    event.preventDefault();
    this.graphicsInterrupted = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.keys.clear();
    this.audio.setPaused(true);
  };

  private onGraphicsRestored = (): void => {
    if (this.disposed || !this.graphicsInterrupted) return;
    this.graphicsInterrupted = false;
    this.setQuality('low');
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    const previous = this.environmentTarget;
    this.environmentTarget = pmrem.fromScene(room, 0.04);
    this.scene.environment = this.environmentTarget.texture;
    previous.dispose();
    room.dispose();
    pmrem.dispose();
    if (this.gameState === 'playing' && !this.walking && !this.airport.active) this.resetRecoveryView();
    else this.camInitialized = false;
    this.onResize();
    this.audio.setPaused(this.gameState !== 'playing');
    this.startLoop();
  };

  private placeRecoveryCar(): void {
    const obstacles: WorldCollider[] = [];
    const config = vehicleConfig(this.handlingProfile, this.carStyle);
    respawnVehicleOnNearestRoad(this.carState, (x,y,z,yaw) => {
      if (!this.portoPhysics && isPortoReplacementArea(x,z)) return false;
      obstacles.length = 0;
      this.gatherWorldColliders(x,z,obstacles);
      this.parkedFleet.appendColliders(x,z,obstacles);
      this.traffic.appendNearbyColliders(x,z,obstacles);
      this.police.appendColliders({x,z},obstacles);
      return !obstacles.some(c => (c.minY ?? -Infinity) < y+1.6 && (c.maxY ?? Infinity) > y+.2 &&
        getVehicleCollision(x,z,yaw,config.halfWidth+.2,config.halfLength+.5,c));
    });
    this.syncCarTransform();
  }

  private resetRecoveryView(): void {
    this.cameraMode = 'chase';
    this.firstPersonOnFoot = false;
    this.orbitYawOffset = 0;
    this.orbitPitch = 0.22;
    this.footLookPitch = 0;
    this.dragging = false;
    this.camInitialized = false;
    this.physicsAccumulator = 0;
    this._lastTickTime = performance.now();
    this.keys.clear();
    if (this.gameState === 'playing') this.updateCamera(0.05);
  }

  respawn(): void {
    if (this.police.wanted.status().phase === 'detained') return;
    if (this.police.wanted.level && (this.walking || !this.carState.inWater)) return;
    this.airport.leave();
    this.finishWalking();
    if (!this.police.wanted.level) this.carState.damage = UNDAMAGED_VEHICLE;
    this.placeRecoveryCar();
    this.resetRecoveryView();
    this.audio.playClick();
    this.emitTelemetry(true);
  }

  teleportTo(x: number, z: number): boolean {
    if (this.police.wanted.level > 0) return false;
    this.activities.cancelCurrent();
    this.removeRoadsidePerson();
    this.airport.leave();
    this.finishWalking();
    this.carState.x = x;
    this.carState.z = z;
    respawnVehicleOnNearestRoad(this.carState);
    this.syncCarTransform();
    // The regular frame loop streams the destination incrementally.
    this.nextWorldBuild = 0;
    this.seedParkedVehicles();
    this.resetRecoveryView();
    this.emitTelemetry(true);
    return true;
  }

  resetToSpawn(): void {
    this.airport.leave();
    this.firstPersonOnFoot = false;
    this.activities.cancelCurrent();
    this.removeRoadsidePerson();
    this.police.reset();
    this.removeDepartingDriver();
    this.finishWalking();
    this.parkedFleet.reset();
    if (this.carStyle !== 'bmw') {
      this.scene.remove(this.carRig.root);
      this.carRig.dispose();
      this.carRig = createCarModel('bmw');
      this.carStyle = 'bmw';
      this.attachHeadlights();
      this.scene.add(this.carRig.root);
    }
    this.carState = createInitialVehicleState(PLAYER_SPAWN.x, PLAYER_SPAWN.z, PLAYER_SPAWN.yaw);
    this.placeRecoveryCar();
    this.resetRecoveryView();
    this.seedParkedVehicles();
    this.emitTelemetry(true);
  }

  getVehicleStateSnapshot(): Readonly<VehicleState> {
    return { ...this.carState };
  }

  private activityPlayer() {
    const { x, y, z } = this.walking ?? this.carState;
    return { x, y, z, onFoot: !!this.walking, speedKmh: Math.abs(this.carState.speed) * 3.6,
      wanted: this.police.wanted.level > 0 };
  }

  private interactWithActivity(): void {
    if (this.vehicleAccess) return;
    const player = this.activityPlayer();
    const shops = this.walking ? this.nearbyBusinesses(player.x, player.z, 4) : [];
    this.activities.interact(player, shops, () => {
      if (this.carState.inWater || Math.hypot(player.x - this.carState.x, player.z - this.carState.z) > 27 ||
          Math.abs(player.y - this.carState.y) > 2.5) return 'Park your vehicle within 27 m of the garage';
      if (!Object.values(this.carState.damage).some(damage => damage > 0.01)) return 'Your vehicle needs no repairs';
      this.carState.damage = UNDAMAGED_VEHICLE;
      this.syncCarTransform();
      return null;
    }, kind => planLocalDelivery(getRoadNetwork(), kind, player));
    if (!this.activities.getEvent()) this.removeRoadsidePerson();
    this.emitTelemetry(true);
  }

  private nearbyBusinesses(x: number, z: number, radius: number) {
    const shops = this.streamer.getNearbyBusinesses(x, z, radius);
    this.portoPhysics?.appendBusinesses(x, z, radius, shops);
    return shops;
  }

  private removeRoadsidePerson(): void {
    if (!this.roadsidePerson) return;
    this.scene.remove(this.roadsidePerson.root);
    this.roadsidePerson.dispose();
    this.roadsidePerson = null;
  }

  /**
   * Programmatic input injection helper for verification tests
   */
  setSimulatedInput(codes: string[]): void {
    this.keys.clear();
    for (const c of codes) this.keys.add(c);
  }

  private seedParkedVehicles(): void {
    const { x, y, z } = this.carState;
    this.parkedFleet.seed(x, y, z, (px, pz) => {
      const obstacles: WorldCollider[] = [];
      this.gatherWorldColliders(px, pz, obstacles);
      obstacles.push(this.parkedFleet.collider(this.carState, this.carStyle));
      return obstacles;
    });
  }

  private attachHeadlights(): void {
    for (const headlight of this.headlights) this.carRig.root.add(headlight, headlight.target);
  }

  private resumeAirportWalking(pose: AirportPose): void {
    this.walking = pose;
    this.walker.root.visible = true;
    this.footCameraYaw = pose.yaw;
    this.camInitialized = false;
    this.orbitYawOffset = 0;
    this.keys.clear();
  }

  private finishWalking(): void {
    this.cancelVehicleAccess();
    this.portoPhysics?.resetWalking();
    this.cameraInEnclosedWalkway = false;
    this.walking = null;
    this.walker.root.visible = false;
    this.vehicleNotice = '';
    this.physicsAccumulator = 0;
  }

  private rejectVehicleAction(message: string): void {
    this.vehicleNotice = message;
    this.vehicleNoticeUntil = performance.now() + 1800;
    this.emitTelemetry(true);
  }

  private vehicleAccessObstacles(target: VehicleState, trafficId?: number): WorldCollider[] {
    const { x, z } = target;
    const obstacles: WorldCollider[] = [];
    this.gatherWorldColliders(x, z, obstacles);
    this.traffic.appendNearbyColliders(x, z, obstacles, trafficId);
    this.police.appendColliders(target, obstacles);
    this.parkedFleet.appendColliders(x, z, obstacles, target);
    if (target !== this.carState) obstacles.push(this.parkedFleet.collider(this.carState, this.carStyle));
    return obstacles;
  }

  private gatherWorldColliders(x: number, z: number, obstacles: WorldCollider[]): void {
    this.streamer.getNearbyColliders(x, z, obstacles);
    this.portoPhysics?.appendColliders(x, z, obstacles);
    this.airport.appendWorldColliders(x, z, obstacles);
    this.monte.physics?.appendColliders(x,z,obstacles);
  }

  private trafficSpawnOccluded(x: number,y: number,z: number): boolean {
    const camera=this.camera.position;
    const dx=x-camera.x,dy=y-camera.y,dz=z-camera.z;
    const distance=Math.hypot(dx,dz);
    if (distance<70 || distance>440) return false;
    // Check for a sufficiently thick static obstacle across the projected car.
    // Restrict this to nearby visibility checks on the spawn budget.
    const count=Math.ceil(distance/30)+1;
    for (let i=2;i<count-2;i++) {
      const t=i/count;
      const sx=camera.x+dx*t, sy=camera.y+dy*t, sz=camera.z+dz*t;
      // The terrain test needs margin for the car's roof and nearby grade changes.
      if (getTerrainHeight(sx,sz)>sy+4 &&
          getTerrainHeight(sx-2,sz)>sy+2 && getTerrainHeight(sx+2,sz)>sy+2) return true;
      this.spawnObstacles.length=0;
      this.gatherWorldColliders(sx,sz,this.spawnObstacles);
      if (this.spawnObstacles.some(c=>'halfWidth' in c &&
          Math.min(c.halfWidth,c.halfDepth)>3 && (c.minY ?? -Infinity)<sy-1.7 &&
          (c.maxY ?? -Infinity)>sy+2.4 && pointInsideCollider(sx,sz,c,-2.65))) return true;
    }
    return false;
  }

  private updatePorto(now: number): void {
    const focus = this.walking ?? this.carState;
    const velocity = { x: -Math.sin(focus.yaw) * focus.speed, y: 0, z: -Math.cos(focus.yaw) * focus.speed };
    if (now >= this.nextPortoRoute) {
      this.nextPortoRoute = now + 350;
      this.portoRoute.length = 0;
      if (!this.walking && this.carState.onRoad && Math.abs(focus.speed) > 3 && isPortoReplacementArea(focus.x, focus.z, 350)) {
        const net = getRoadNetwork();
        const road = net.queryNearest(focus.x, focus.z, 18, focus.y);
        if (road) {
          const direction = velocity.x * road.tangentX + velocity.z * road.tangentZ >= 0 ? 1 : -1;
          for (const ahead of [28, 62, 104, 158]) {
            const s = road.s + ahead * direction;
            if (s <= 0 || s >= road.edge.totalLength) break;
            this.portoRoute.push(net.sampleAt(road.edge, s));
          }
        }
      }
    }
    this.porto.update({ position: focus, velocity, camera: this.camera, quality: this.quality,
      roomPosition: this.walking ?? undefined, routePoints: this.portoRoute,
      lights: { sunDirection: this.sunDirection, sunColor: this.sunLight.color,
        daylight: (this.skyMesh.material as THREE.ShaderMaterial).uniforms.uDaylight.value,
        headlights: this.carRig.root.visible && this.headlights.some(light => light.visible) ?
          { position: this.carState, yaw: this.carState.yaw,
            strength: Math.min(1, this.headlights.reduce((sum, light) => sum + (light.visible ? light.intensity : 0), 0) / 52) } : undefined } }, now);
  }

  private boardingTarget(walker: WalkPose): BoardingTarget | null {
    const { x, y, z } = walker;
    const distance = Math.abs(y - this.carState.y) < 1.1
      ? Math.hypot(x - this.carState.x, z - this.carState.z) : Infinity;
    const parked = this.parkedFleet.find(x, y, z, Math.min(3.1, distance));
    const nearby = parked ? Math.hypot(x - parked.state.x, z - parked.state.z) : distance;
    const traffic = this.traffic.findBoardable(x, y, z, Math.min(3.1, nearby));
    if (traffic) return { traffic };
    if (parked) return { car: parked };
    return distance < 3.1 ? { car: { state: this.carState, rig: this.carRig, style: this.carStyle } } : null;
  }

  private cancelVehicleAccess(): void {
    const access = this.vehicleAccess;
    if (!access) return;
    access.car.rig.setDoor(access.approach.side, 0);
    if (access.trafficId !== undefined) {
      this.traffic.cancelBoarding(access.trafficId);
      this.scene.remove(access.car.rig.root);
      access.car.rig.dispose();
    }
    this.vehicleAccess = null;
    this.walker.root.visible = !!this.walking;
    if (this.walking) this.walker.update(this.walking, 0);
  }

  toggleVehicle(): void {
    if (this.gameState !== 'playing' || this.vehicleAccess || this.police.wanted.status().phase === 'detained') return;
    const current = { state: this.carState, rig: this.carRig, style: this.carStyle };
    const walker = this.walking;
    let traffic: BoardableTrafficVehicle | undefined;
    let car = current;
    if (walker) {
      const target = this.boardingTarget(walker);
      if (!target) {
        this.rejectVehicleAction('Move beside a stopped vehicle');
        return;
      }
      traffic = target.traffic;
      if (target.car) car = target.car;
    } else if (current.state.speedKmh > 7 || !current.state.grounded || current.state.inWater) {
      this.rejectVehicleAction('Stop on solid ground to get out');
      return;
    }
    const state = traffic ? createInitialVehicleState(traffic.x, traffic.z, traffic.yaw) : car.state;
    if (traffic) state.y = traffic.y;
    const style = traffic ? (traffic.model==='bmw' ? 'bmw' : STREET_VEHICLE_STYLE[traffic.kind]) : car.style;
    const approach = planVehicleAccess(state, this.vehicleAccessObstacles(state, traffic?.id),
      walker ?? undefined, getVehicleLayout(style));
    if (!approach) {
      this.rejectVehicleAction(walker ? 'Move beside a clear door' : 'There is no room to open the doors');
      return;
    }
    if (traffic) {
      if (!this.traffic.reserveBoarding(traffic.id)) {
        this.rejectVehicleAction('Wait for the vehicle to stop');
        return;
      }
      const rig = createCarModel(style, traffic.paint);
      rig.root.position.set(state.x, state.y, state.z);
      rig.root.rotation.y = state.yaw;
      this.scene.add(rig.root);
      car = { state, rig, style };
    }
    this.vehicleAccess = { direction: walker ? 'enter' : 'exit', car, approach,
      originalWalker: walker ? { ...walker } : null, elapsed: 0, trafficId: traffic?.id };
    this.camPos.copy(this.camera.position);
    this.camera.getWorldDirection(this.camTarget).multiplyScalar(6).add(this.camPos);
    this.camInitialized = true;
    car.state.speed = car.state.lateralSpeed = car.state.yawRate = car.state.speedKmh = 0;
    car.rig.setCockpitView(false);
    this.keys.clear();
    this.vehicleNotice = '';
    this.physicsAccumulator = 0;
    this.emitTelemetry(true);
  }

  private updateVehicleAccess(dt: number): void {
    const access = this.vehicleAccess;
    if (!access) return;
    const { car, direction, approach: { side, stand }, originalWalker } = access;
    if (access.elapsed < 0.17 && access.elapsed + dt >= 0.17
      && !doorSweepClear(car.state, side, this.vehicleAccessObstacles(car.state, access.trafficId), car.rig.layout)) {
      this.cancelVehicleAccess();
      this.rejectVehicleAction('The door is blocked');
      return;
    }
    access.elapsed += dt;
    const progress = clamp(access.elapsed / VEHICLE_ACCESS_SECONDS, 0, 1);
    if (progress < 1) {
      const frame = vehicleAccessFrame(progress, direction);
      car.rig.setDoor(side, frame.door);
      const { scaleX, scaleY, scaleZ, doorShift } = car.rig.layout;
      const seated = carLocalPosition(car.state, side * 0.36 * scaleX, (scaleY - 1) * 0.27,
        (0.04 + doorShift) * scaleZ);
      const approach = originalWalker && frame.approach < 1 ? {
        x: THREE.MathUtils.lerp(originalWalker.x, stand.x, frame.approach),
        y: THREE.MathUtils.lerp(originalWalker.y, stand.y, frame.approach),
        z: THREE.MathUtils.lerp(originalWalker.z, stand.z, frame.approach),
      } : stand;
      const yaw = car.state.yaw + side * Math.PI * 0.5;
      const startYaw = originalWalker?.yaw ?? car.state.yaw;
      const rotation = Math.atan2(Math.sin(yaw - startYaw), Math.cos(yaw - startYaw));
      const faceDoor = direction === 'enter' ? frame.approach : clamp((1 - progress) / 0.27, 0, 1);
      this.walker.root.visible = frame.boarding < 0.88;
      this.walker.updateAccess({
        x: THREE.MathUtils.lerp(approach.x, seated.x, frame.boarding),
        y: THREE.MathUtils.lerp(approach.y, seated.y, frame.boarding) + Math.sin(Math.PI * frame.boarding) * 0.12,
        z: THREE.MathUtils.lerp(approach.z, seated.z, frame.boarding),
        yaw: startYaw + faceDoor * rotation, speed: 0,
      }, frame.boarding, frame.door);
      return;
    }
    if (access.trafficId !== undefined && !this.traffic.completeBoarding(access.trafficId)) {
      this.cancelVehicleAccess();
      return;
    }
    car.rig.setDoor(side, 0);
    this.vehicleAccess = null;
    if (direction === 'enter') {
      if (car.state !== this.carState) {
        this.parkedFleet.take(car);
        this.parkedFleet.park({ state: this.carState, rig: this.carRig, style: this.carStyle });
        this.carState = car.state;
        this.carRig = car.rig;
        this.carStyle = car.style;
        this.scene.add(car.rig.root);
        this.attachHeadlights();
      }
      this.finishWalking();
      this.cameraMode = 'chase';
      if (access.trafficId !== undefined) {
        this.police.reportVehicleTheft(this.carState);
        this.departTrafficDriver(car, side);
      }
    } else {
      this.walking = stand;
      this.walker.root.visible = true;
      this.walker.update(stand, 0);
      this.footCameraYaw = stand.yaw;
    }
    this.keys.clear();
    this.orbitYawOffset = 0;
    this.audio.playClick();
    this.emitTelemetry(true);
  }

  private departTrafficDriver(car: LocalCar, entrySide: DoorSide): void {
    const obstacles = this.vehicleAccessObstacles(car.state);
    const layout = car.rig.layout;
    for (const side of [-1, 1] as const) {
      const x = side * (layout.width * 0.5 + 0.79);
      const z = (layout.doorShift + (side === entrySide ? 0.75 : 0.22)) * layout.scaleZ;
      const start = carLocalPosition(car.state, x, 0, z);
      const ground = canStandAt(start.x, start.z, start.y, obstacles);
      if (ground === null) continue;
      this.removeDepartingDriver();
      const heading = car.state.yaw - side * Math.PI * 0.68;
      const pose = { x: start.x, y: ground, z: start.z, yaw: heading, speed: 0 };
      const model = createPersonModel('civilian');
      model.update(pose, 0);
      this.scene.add(model.root);
      this.departingDriver = { model, pose, heading, age: 0 };
      return;
    }
  }

  private removeDepartingDriver(): void {
    if (!this.departingDriver) return;
    this.scene.remove(this.departingDriver.model.root);
    this.departingDriver.model.dispose();
    this.departingDriver = null;
  }

  getWalkingSnapshot(): Readonly<WalkPose> | null {
    return this.walking && { ...this.walking };
  }

  private getCurrentInput(): VehicleInput {
    return {
      throttle: this.keys.has('KeyW') || this.keys.has('ArrowUp'),
      brake: this.keys.has('KeyS') || this.keys.has('ArrowDown'),
      left: this.keys.has('KeyA') || this.keys.has('ArrowLeft'),
      right: this.keys.has('KeyD') || this.keys.has('ArrowRight'),
      handbrake: this.keys.has('Space'),
    };
  }

  private syncCarTransform(): void {
    this.carRig.setDamage(this.carState.damage);
    this.carRig.root.position.set(this.carState.x, this.carState.y, this.carState.z);
    this.carRig.root.rotation.order = 'YXZ';
    this.carRig.root.rotation.set(this.carState.pitch, this.carState.yaw, this.carState.roll);
    // Body suspension is independent from the four ground-contact wheels.
    this.carRig.bodyGroup.rotation.set(this.carState.bodyPitch, 0, this.carState.bodyRoll);

    const { wheelRadius, scaleY } = this.carRig.layout;
    for (const [index, mount] of this.carRig.wheelMounts.entries()) {
      mount.position.y = (wheelRadius + this.carState.suspensionTravel[index]) / scaleY;
    }
    this.carRig.frontLeftSteer.rotation.y = this.carState.steerAngle;
    this.carRig.frontRightSteer.rotation.y = this.carState.steerAngle;
    for (let i = 0; i < this.carRig.wheels.length; i++) {
      this.carRig.wheels[i].rotation.x = -this.carState.wheelSpin;
    }

    this.carRig.brakeLightsMat.emissiveIntensity = this.carState.braking ? 3.2 : 0.6;
    this.carRig.reverseLightsMat.emissiveIntensity = this.carState.reversing ? 2.4 : 0.0;
  }

  private updateCamera(dt: number): void {
    // A real 120 km/h car travels 33 m each second. Expanding chase FOV
    // moderately adds peripheral optical flow without inventing world speed.
    const speedRatio = this.walking ? 0 : clamp(Math.abs(this.carState.speed) / 57, 0, 1);
    const speedCurve = Math.pow(speedRatio, 0.68);
    const baseFov = this.cameraMode === 'chase' ? 58 + 17 * speedCurve
      : this.cameraMode === 'cockpit' ? 58 + 5 * speedCurve : 58;
    const nextFov = this.camera.fov + (baseFov - this.camera.fov) * (1 - Math.exp(-4.5 * dt));
    const near = this.cameraMode === 'cockpit' && !this.airport.active && !this.walking ? 0.085 : 0.35;
    if (this.camera.near !== near || Math.abs(nextFov - this.camera.fov) > 0.025) {
      this.camera.near = near;
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }
    if (this.gameState === 'title') {
      // Live world camera flyover matching South View looking North over Harbour City & Monte Horizon
      this.carRig.setCockpitView(false);
      this.titleTime += dt;
      const angle = this.titleTime * 0.09;
      const focusX = -200 + Math.sin(angle) * 1400;
      const focusZ = 2400;
      this._desiredPos.set(focusX + Math.sin(angle * 0.7) * 900, 620, 7400);
      this._desiredTarget.set(focusX * 0.4, 180, -1800);
      this.camera.position.copy(this._desiredPos);
      this.camera.lookAt(this._desiredTarget);
      this.skyMesh.position.copy(this.camera.position);
      return;
    }

    const flight = this.airport.cameraPoints(this.cameraMode === 'cockpit', this.orbitYawOffset);
    if (flight) {
      this._desiredPos.set(...flight.eye);
      this._desiredTarget.set(...flight.target);
      if (!this.camInitialized || flight.attached) {
        this.camPos.copy(this._desiredPos);
        this.camTarget.copy(this._desiredTarget);
        this.camInitialized = true;
      } else {
        const alpha = 1 - Math.exp(-dt * (this.cameraMode === 'cockpit' ? 18 : 6));
        this.camPos.lerp(this._desiredPos, alpha);
        this.camTarget.lerp(this._desiredTarget, alpha);
      }
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camTarget);
      this.skyMesh.position.copy(this.camera.position);
      return;
    }

    if (this.vehicleAccess) {
      const { car, approach, trafficId } = this.vehicleAccess;
      const target = carLocalPosition(car.state, approach.side * 0.55, 0.9, 0.10);
      const obstacles = this.vehicleAccessObstacles(car.state, trafficId);
      this._desiredTarget.set(target.x, target.y, target.z);
      for (let distance = 4.7; distance >= 1.2; distance -= 0.45) {
        const viewpoint = carLocalPosition(car.state, approach.side * distance, 2.1, 2.65);
        const ground = getDriveSurfaceHeight(viewpoint.x, viewpoint.z, car.state.y).height;
        this._desiredPos.set(viewpoint.x, Math.max(viewpoint.y, ground + 1), viewpoint.z);
        if (!obstacles.some(obstacle => (obstacle.maxY ?? Infinity) > this._desiredPos.y
          && pointInsideCollider(viewpoint.x, viewpoint.z, obstacle, 0.34))) break;
      }
      this.applyCameraPose(dt);
      return;
    }

    if (this.walking) {
      const { x, y, z } = this.walking;
      const yaw = this.footCameraYaw + this.orbitYawOffset;
      this.walker.root.visible = !this.firstPersonOnFoot;
      this.carRig.setCockpitView(false);
      if (this.firstPersonOnFoot) {
        const eye = y + 1.61;
        const horizontal = Math.cos(this.footLookPitch) * 16;
        this.camera.position.set(x, eye, z);
        this._desiredTarget.set(x - Math.sin(yaw)*horizontal, eye+Math.sin(this.footLookPitch)*16,
          z - Math.cos(yaw)*horizontal);
        this.camera.lookAt(this._desiredTarget);
        this.skyMesh.position.copy(this.camera.position);
        return;
      }
      const room = this.portoPhysics;
      const onBridge = this.airport.onBoardingBridge(x, y, z);
      const indoors = !!room?.activeInterior || onBridge;
      if (indoors !== this.cameraInEnclosedWalkway) {
        this.cameraInEnclosedWalkway = indoors;
        this.camInitialized = false;
      }
      if (indoors) {
        this._desiredTarget.set(x - Math.sin(yaw) * 1.75, y + 1.29, z - Math.cos(yaw) * 1.75);
        this._desiredPos.set(x + Math.sin(yaw) * 0.22, y + 1.70, z + Math.cos(yaw) * 0.22);
        for (let distance = 1.55; distance >= 0.4; distance -= 0.23) {
          const camX = x + Math.sin(yaw) * distance;
          const camZ = z + Math.cos(yaw) * distance;
          const clear = onBridge ? this.airport.onBoardingBridge(camX, y, camZ) : room?.cameraInsideRoom(camX, camZ);
          if (!clear) continue;
          this._desiredPos.set(camX, y + 1.72, camZ);
          break;
        }
        this.applyCameraPose(dt);
        return;
      }
      this._desiredTarget.set(x, y + 1.26, z);
      this.gatherWorldColliders(x, z, this._nearbyColliders);
      for (let distance = 4.9; distance >= 0.9; distance -= 0.4) {
        const camX = x + Math.sin(yaw) * distance;
        const camZ = z + Math.cos(yaw) * distance;
        const ground = getDriveSurfaceHeight(camX, camZ, y).height;
        const camY = Math.max(y + 1.9 + distance * Math.sin(this.orbitPitch), ground + 1);
        this._desiredPos.set(camX, camY, camZ);
        if (!this._nearbyColliders.some(collider => (collider.maxY ?? Infinity) > camY
          && pointInsideCollider(camX, camZ, collider, 0.4))) break;
      }
      this.applyCameraPose(dt);
      return;
    }

    const carX = this.carState.x;
    const carY = this.carState.y;
    const carZ = this.carState.z;

    const cockpit = this.cameraMode === 'cockpit';
    this.carRig.setCockpitView(cockpit);
    if (cockpit) {
      this.carRig.steeringWheel.rotation.z = this.carState.steerAngle * 5;
      this.carRig.speedNeedle.rotation.z = (1.22 - 1.44 * clamp(this.carState.speedKmh / 220, 0, 1)) * Math.PI;
      this.carRig.root.updateMatrixWorld(true);
      this.carRig.cockpitAnchor.getWorldPosition(this._cockpitWorld);
      this.camera.position.copy(this._cockpitWorld);
      const lookYaw = this.carState.yaw + this.orbitYawOffset;
      const lookPitch = this.carState.pitch - (this.orbitPitch - 0.22) * 0.7;
      this._desiredTarget.set(
        this._cockpitWorld.x - Math.sin(lookYaw) * 30,
        this._cockpitWorld.y + Math.sin(lookPitch) * 20,
        this._cockpitWorld.z - Math.cos(lookYaw) * 30,
      );
      this.camera.lookAt(this._desiredTarget);
      this.skyMesh.position.copy(this.camera.position);
      return;
    }

    if (this.cameraMode === 'chase') {
      // Gently recenter camera behind car while driving unless user is dragging
      if (!this.dragging && Math.abs(this.carState.speed) > 1.5) {
        this.orbitYawOffset *= Math.exp(-2.6 * dt);
      }
      const camYaw = this.carState.yaw + this.orbitYawOffset;
      const speedRatio = clamp(Math.abs(this.carState.speed) / 57, 0, 1);
      const dist = this.orbitDistance + 2.8 * speedRatio;
      const backX = Math.sin(camYaw) * dist;
      const backZ = Math.cos(camYaw) * dist;
      const height = 2.6 + Math.sin(this.orbitPitch) * dist * 0.45 + 0.22 * speedRatio;

      this._desiredPos.set(carX + backX, carY + height, carZ + backZ);
      // Terrain clearance guard so chase camera never clips underground
      const groundAtCam = getDriveSurfaceHeight(this._desiredPos.x, this._desiredPos.z, carY).height;
      if (this._desiredPos.y < groundAtCam + 1.45) {
        this._desiredPos.y = groundAtCam + 1.45;
      }

      // Building obstacle pull-in guard
      this.gatherWorldColliders(carX, carZ, this._nearbyColliders);
      for (let i = 0; i < this._nearbyColliders.length; i++) {
        const col = this._nearbyColliders[i];
        if (col.maxY !== undefined && this._desiredPos.y > col.maxY) continue;
        if (pointInsideCollider(this._desiredPos.x, this._desiredPos.z, col, 1.2)) {
          this._desiredPos.y = Math.max(this._desiredPos.y, (col.maxY ?? carY + 12) + 2.5);
        }
      }

      this._desiredTarget.set(
        carX - Math.sin(this.carState.yaw) * 4.5,
        carY + 1.35,
        carZ - Math.cos(this.carState.yaw) * 4.5,
      );
    } else if (this.cameraMode === 'orbit') {
      const camYaw = this.carState.yaw + this.orbitYawOffset;
      const dist = this.orbitDistance * 1.35;
      this._desiredPos.set(
        carX + Math.sin(camYaw) * Math.cos(this.orbitPitch) * dist,
        carY + 1.8 + Math.sin(this.orbitPitch) * dist,
        carZ + Math.cos(camYaw) * Math.cos(this.orbitPitch) * dist,
      );
      const groundAtCam = getTerrainHeight(this._desiredPos.x, this._desiredPos.z);
      if (this._desiredPos.y < groundAtCam + 1.5) this._desiredPos.y = groundAtCam + 1.5;
      this._desiredTarget.set(carX, carY + 1.2, carZ);
    } else if (this.cameraMode === 'elevated') {
      const camYaw = this.orbitYawOffset;
      const dist = this.elevatedDistance;
      this._desiredPos.set(
        carX + Math.sin(camYaw) * dist * 0.72,
        carY + dist * 0.78,
        carZ + Math.cos(camYaw) * dist * 0.72,
      );
      this._desiredTarget.set(carX, carY, carZ);
    } else {
      // High-altitude island overview (aerial)
      const camYaw = this.orbitYawOffset;
      const dist = this.aerialDistance;
      this._desiredPos.set(
        Math.sin(camYaw) * dist * 1.05,
        2450 + this.orbitPitch * 1400,
        Math.cos(camYaw) * dist * 1.45 + 2200,
      );
      this._desiredTarget.set(0, 180, -800);
    }

    this.applyCameraPose(dt);
  }

  private applyCameraPose(dt: number): void {
    if (!this.camInitialized) {
      this.camPos.copy(this._desiredPos);
      this.camTarget.copy(this._desiredTarget);
      this.camInitialized = true;
    } else {
      const posAlpha = 1 - Math.exp(-11 * dt);
      const tgtAlpha = 1 - Math.exp(-15 * dt);
      this.camPos.lerp(this._desiredPos, posAlpha);
      this.camTarget.lerp(this._desiredTarget, tgtAlpha);
    }

    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camTarget);
    this.skyMesh.position.copy(this.camera.position);
  }

  private emitTelemetry(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastHudEmit < 100) return;
    this.lastHudEmit = now;

    const flightPose = this.airport.playerPose();
    const focus = flightPose ?? this.walking ?? this.carState;
    const region = getRegionAt(focus.x, focus.z);
    const boarding = this.walking && !this.vehicleAccess ? this.boardingTarget(this.walking) : null;
    const closeCar = boarding?.traffic ? (boarding.traffic.model==='bmw' ? 'bmw' : STREET_VEHICLE_STYLE[boarding.traffic.kind]) : boarding?.car?.style;
    const airportPrompt = this.airport.prompt();
    const vehiclePrompt = airportPrompt || (this.vehicleAccess ? (this.vehicleAccess.direction === 'enter' ? 'Getting in' : 'Getting out')
      : this.vehicleNotice && now < this.vehicleNoticeUntil ? this.vehicleNotice
      : this.walking ? closeCar ? `F · ${boarding?.traffic ? 'Take' : 'Drive'} ${VEHICLE_STYLE[closeCar].label}` : 'WASD · Walk  |  Shift · Sprint'
      : `${VEHICLE_STYLE[this.carStyle].label}  |  F · Get out`);
    const stats = this.streamer.getActiveChunkStats();

    this.onTelemetry({
      speedKmh: flightPose ? Math.round(Math.abs(flightPose.speed) * 3.6) : this.carState.speedKmh,
      gear: this.carState.gear,
      engineRpm: this.carState.engineRpm,
      reversing: this.carState.reversing,
      braking: this.carState.braking,
      stabilityActive: this.carState.stabilityActive,
      tractionControlActive: this.carState.tractionControlActive,
      absActive: this.carState.absActive,
      onRoad: this.carState.onRoad,
      onBridge: this.carState.onBridge,
      inWater: this.carState.inWater,
      regionName: region.name,
      regionSubtitle: region.subtitle,
      roadName: flightPose ? this.airport.flightStatus() : this.walking ? null : this.carState.roadName,
      fps: this.currentFps,
      x: focus.x,
      y: focus.y,
      z: focus.z,
      yaw: focus.yaw,
      cameraMode: this.cameraMode,
      quality: this.quality,
      handlingProfile: this.handlingProfile,
      weatherLabel: this.weather.current.label,
      weatherMode: this.weather.getMode(),
      surfaceType: flightPose ? 'flight' : this.walking ? 'on foot' : this.carState.surface,
      wetness: this.weather.current.wetness,
      loadedPopChunks: stats.loadedPopChunks,
      highLodChunks: stats.highLodChunks,
      wanted: this.police.wanted.status(),
      policeSearchArea: this.police.getSearchArea(),
      onFoot: !!this.walking,
      firstPersonOnFoot: !!this.walking && this.firstPersonOnFoot,
      airportInteraction: this.airport.interaction(this.walking),
      vehiclePrompt,
      damageLabel: this.walking ? '' : damageMessage(this.carState.damage),
      activities: this.activities.hud(this.activityPlayer(), this.nearbyBusinesses(focus.x, focus.z, 155)),
    });
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private updateAtmosphere(dt: number): void {
    if (this.gameState === 'playing') {
      const previous=this.dayTime;
      this.dayTime=(this.dayTime+dt/2400)%1;
      if (previous<.75 && this.dayTime>=.75) this.trafficWeekday=(this.trafficWeekday+1)%7;
      this.weather.update(dt);
    }
    const angle = this.dayTime * Math.PI * 2;
    const altitude = Math.sin(angle);
    const daylight = clamp((altitude + 0.19) / 0.72, 0.06, 1);
    const cloud=this.weather.current.cloud,wetness=this.weather.current.wetness;
    this.sunDirection.set(Math.cos(angle) * -0.65, Math.max(0.07, altitude), Math.cos(angle) * 0.76).normalize();
    const skyMat = this.skyMesh.material as THREE.ShaderMaterial;
    skyMat.uniforms.uSunDir.value.copy(this.sunDirection);
    skyMat.uniforms.uCloud.value = cloud;
    skyMat.uniforms.uDaylight.value = daylight;
    skyMat.uniforms.uTime.value += dt;
    skyMat.uniforms.uZenith.value.copy(this.nightZenithColor).lerp(this.dayZenithColor, daylight);
    skyMat.uniforms.uMidSky.value.copy(this.nightMidColor).lerp(this.dayMidColor, daylight);
    skyMat.uniforms.uHorizon.value.copy(this.nightHorizonColor).lerp(this.dayHorizonColor, daylight);
    this.sunLight.intensity = (0.06 + 2.3 * daylight) * (1 - cloud * 0.78);
    this.skyFill.intensity = (0.12 + 0.58 * daylight) * (1 - cloud * 0.12);
    this.scene.environmentIntensity = 0.20 + 0.37 * daylight;
    this.staticWorld.setDaylightFactor(daylight);
    this.streamer.setDaylightFactor(daylight);
    this.renderer.toneMappingExposure = (0.58 + 0.22 * daylight)*(1-cloud*0.18);
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.copy(this.nightFogColor).lerp(this.dayFogColor, daylight);
      this.scene.fog.color.lerp(this.stormFogColor, cloud * 0.72);
      skyMat.uniforms.uHorizon.value.lerp(this.scene.fog.color, 0.75);
      this.scene.fog.density=0.000038+this.weather.current.rain*0.000115;
    }
    for (const { material, color, roughness } of this.roadFinish) {
      const porous = material === this.mats.roadDirt;
      material.roughness = roughness - wetness * (porous ? 0.16 : 0.50);
      material.color.copy(color).multiplyScalar(1 - wetness * (porous ? 0.46 : 0.31));
    }
    const headlightPower = 26 * Math.max(1-daylight,cloud*0.55);
    const damagedCorners = [this.carState.damage.frontLeft, this.carState.damage.frontRight];
    for (const [index, headlight] of this.headlights.entries()) {
      headlight.intensity = headlightPower;
      headlight.visible = headlightPower > 2 && !damagedHeadlamp(damagedCorners[index]);
    }
  }

  private tick = (): void => {
    if (this.disposed || this.graphicsInterrupted) return;

    const now = performance.now();
    const rawDt = Math.max(0.001, (now - this._lastTickTime) / 1000);
    this._lastTickTime = now;
    this.frameMilliseconds=rawDt*1000;
    const dt = Math.min(rawDt, 0.05);

    // FPS tracking
    this.fpsFrames++;
    this.fpsAccum += rawDt;
    if (this.fpsAccum >= 0.5) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsFrames = 0;
      this.fpsAccum = 0;
    }

    this.updateAtmosphere(dt);

    // Update ocean wave shader uniform
    const oceanUniforms = this.mats.ocean.userData.uniforms;
    if (oceanUniforms) {
      oceanUniforms.uTime.value += dt;
    }

    const airportFocus = this.airport.playerPose() ?? this.walking ?? this.carState;
    const detainedAtStart = this.police.wanted.status().phase === 'detained';
    this.policeRoadVehicles.length = 0;
    this.policeOnFoot.length = 0;
    if (this.gameState === 'playing') {
      this.police.appendRoadVehicles(this.policeRoadVehicles);
      this.police.appendOfficerPoses(this.policeOnFoot);
    }
    const airportLanding = this.airport.update(dt, rawDt, detainedAtStart ? NO_AIRPORT_INPUT : this.keys, airportFocus, this.quality,
      this.gameState === 'playing', this.walking, this.policeRoadVehicles, this.trafficRoadVehicles, this.policeOnFoot);
    if (airportLanding) this.resumeAirportWalking(airportLanding);

    if (this.gameState === 'playing' && (this.portoPhysics || !isPortoReplacementArea(this.carState.x, this.carState.z))) {
      this.updateVehicleAccess(dt);
      const input = this.getCurrentInput();
      const flightPose = this.airport.playerPose();
      let focus = flightPose ?? this.walking ?? this.carState;
      const policeFocus = flightPose
        ? { ...flightPose, speedKmh: Math.abs(flightPose.speed) * 3.6, onRoad: false }
        : this.walking
        ? { ...this.walking, speedKmh: this.walking.speed * 3.6, onRoad: false, onFoot: true }
        : this.carState;
      this.gatherWorldColliders(focus.x, focus.z, this._nearbyColliders);
      this.parkedRoadVehicles.length = 0;
      this.parkedFleet.appendNearbyRoadVehicles(focus.x, focus.z, this.parkedRoadVehicles);
      if (this.walking) {
        const { x, y, z, yaw } = this.carState;
        const { width, length } = this.carRig.layout;
        this.parkedRoadVehicles.push({ x, y, z, yaw, speed: 0, width, length });
      }
      this.trafficProjection.multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse);
      this.trafficFrustum.setFromProjectionMatrix(this.trafficProjection);
      if (!this.airport.active && (Math.hypot(focus.x-this.parkingX,focus.z-this.parkingZ)>155 ||
        (this.airport.navigation && Math.hypot(focus.x-AIRPORT_PARKING_CENTER.x,focus.z-AIRPORT_PARKING_CENTER.z)<330 && now>=this.nextParking))) {
        this.nextParking=now+4200;
        this.parkingX=focus.x;
        this.parkingZ=focus.z;
        this.parkedFleet.seed(focus.x,focus.y,focus.z,(x,z)=>{
          const obstacles: WorldCollider[]=[];
          this.gatherWorldColliders(x,z,obstacles);
          this.traffic.appendNearbyColliders(x,z,obstacles);
          return obstacles;
        },this.trafficFrustum);
      }
      const event=this.activities.getEvent();
      this.traffic.update(dt, focus.x, focus.z, this.dayTime, focus.yaw, focus.speed,
        this.weather.current.wetness, this.policeRoadVehicles, this.parkedRoadVehicles, this.pedestrians.getActiveCrosswalk(),
        { weekday:this.trafficWeekday,event:event && Math.hypot(focus.x-event.x,focus.z-event.z)<560 ? .6 : 0,
          frameSeconds:rawDt,frustum:this.trafficFrustum,cameraCut:this.openingTraffic,occluded:(x,y,z)=>this.trafficSpawnOccluded(x,y,z),
          blocked:(x,y,z)=>{
            this.spawnObstacles.length=0;
            this.gatherWorldColliders(x,z,this.spawnObstacles);
            return this.spawnObstacles.some(collider=>(collider.minY ?? -Infinity)<y+2.6 &&
              (collider.maxY ?? Infinity)>y+.2 && pointInsideCollider(x,z,collider,2.4));
          }});
      this.openingTraffic=false;
      if (this.debugEnabled && now>=this.diagnosticsAt) {
        this.diagnosticsAt=now+300;
        const {active,virtual,moving,target,failures,bmwShare,rendered}=this.traffic.diagnostics;
        const {calls,triangles}=this.renderer.info.render;
        const police=this.police.diagnostics;
        this.trafficDiagnostics.textContent=
          'Traffic '+active+' active / '+moving+' moving / '+virtual+' virtual\n'+
          'Target '+target+' / '+rendered+' drawn / '+failures+' rejected spawns\n'+
          'BMW '+Math.round(bmwShare*100)+'% of passenger-car spawns\n'+
          calls+' draws / '+triangles.toLocaleString()+' triangles\n'+
          this.currentFps+' FPS / '+this.frameMilliseconds.toFixed(1)+' ms frame\n'+
          police.units+' police / '+(police.responding?'responding':
            police.responseSeconds!==null?police.responseSeconds.toFixed(1)+' s last response':'patrol');
      }
      this.traffic.appendNearbyColliders(focus.x, focus.z, this._nearbyColliders);
      this.parkedFleet.updateVisibility(focus.x, focus.z);
      this.parkedFleet.appendColliders(focus.x, focus.z, this._nearbyColliders);
      this.trafficRoadVehicles.length = 0;
      this.traffic.appendRoadVehicles(this.trafficRoadVehicles);
      const pursuitFrame = gameplayFrameSeconds(rawDt);
      const trafficCount = this.trafficRoadVehicles.length;
      const trafficPace = dt / pursuitFrame;
      if (trafficPace < 1) {
        // Traffic still uses its cheaper frame clock. Report its pace in pursuit-clock units.
        for (const car of this.trafficRoadVehicles) car.speed *= trafficPace;
      }
      this.trafficRoadVehicles.push(...this.parkedRoadVehicles);
      const released = this.police.updateFrame(pursuitFrame, policeFocus, this._nearbyColliders,
        this.weather.current.wetness, this.trafficRoadVehicles);
      if (trafficPace < 1) {
        for (let i = 0; i < trafficCount; i++) this.trafficRoadVehicles[i].speed /= trafficPace;
      }
      if (released) {
        input.throttle = input.brake = input.left = input.right = input.handbrake = false;
        this.resetToSpawn();
        this._nearbyColliders.length = 0;
        focus = this.carState;
      }
      this.police.appendColliders(focus, this._nearbyColliders);
      if (this.walking) this._nearbyColliders.push(this.parkedFleet.collider(this.carState, this.carStyle));
      if (this.police.wanted.status().phase === 'detained') {
        if (!detainedAtStart) this.keys.clear();
        this.cancelVehicleAccess();
        input.throttle = input.brake = input.left = input.right = false;
        input.handbrake = true;
      }
      this.pedestrians.update(dt, focus.x, focus.z, this.trafficRoadVehicles, this.policeRoadVehicles,
        this.walking ? undefined : { x: focus.x, y: focus.y, z: focus.z, yaw: focus.yaw, speed: focus.speed,
          width: this.carRig.layout.width, length: this.carRig.layout.length });
      const driver = this.departingDriver;
      if (driver) {
        driver.age += dt;
        const distance = Math.hypot(driver.pose.x - focus.x, driver.pose.z - focus.z);
        if (driver.age > 10 || distance > 85) this.removeDepartingDriver();
        else {
          const travelled = stepWalking(driver.pose, { forward: 1, sideways: 0, sprint: driver.age < 2.4 },
            driver.heading, dt, this._nearbyColliders);
          driver.model.update(driver.pose, travelled, dt);
        }
      }
      if(this.debugEnabled)this.updateCollisionDebug();

      // Fixed 120 Hz vehicle physics, independent from render refresh rate.
      // A 100 ms cap prevents large physics jumps after tab suspension.
      if (released || this.vehicleAccess || flightPose) {
        this.physicsAccumulator = 0;
      } else if (this.walking) {
        const walkInput = {
          forward: Number(input.throttle) - Number(input.brake),
          sideways: Number(input.right) - Number(input.left),
          sprint: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'),
        };
        const yaw = this.footCameraYaw + this.orbitYawOffset;
        const feet = this.walking;
        const steps = pursuitFrame > .05 ? 2 : 1;
        const step = pursuitFrame / steps;
        let moved = 0;
        for (let i = 0; i < steps; i++) {
          const airportFloor = this.airport.walkSurface(feet.x, feet.z, feet.y, this._nearbyColliders);
          moved += airportFloor !== undefined
            ? stepWalking(feet, walkInput, yaw, step, this._nearbyColliders, 5.15, (x, z, previousY, obstacles) => {
              const surface = this.airport.walkSurface(x, z, previousY, obstacles);
              return surface === undefined ? canStandAt(x, z, previousY, obstacles) : surface;
            })
            : this.portoPhysics
            ? this.portoPhysics.step(feet, walkInput, yaw, step, this._nearbyColliders, name => this.porto.isInteriorResident(name))
            : stepWalking(feet, walkInput, yaw, step, this._nearbyColliders);
        }
        this.walker.update(feet, moved, pursuitFrame);
      } else {
        const config = vehicleConfig(this.handlingProfile, this.carStyle);
        const frame = advanceFixedSteps(
          this.physicsAccumulator, rawDt, PHYSICS_STEP_SECONDS, 12,
          (stepDt) => stepVehiclePhysics(this.carState, input, stepDt, this._nearbyColliders,
            config, this.weather.current,
            (collider, speed, playerStrikeSpeed) => {
              this.police.reportImpact(collider.kind, playerStrikeSpeed, this.carState);
              if ('policeRam' in collider && collider.policeRam?.pit===false && collider.policeRam.unitId!==undefined)
                this.police.finishContact(collider.policeRam.unitId);
              this.audio.playImpact(speed, !!collider.kind);
            }),
        );
        this.physicsAccumulator = frame.remainder;
        const { x, y, z, yaw, speed } = this.carState;
        if (!Number.isFinite(x+y+z+yaw+speed) || y < -180) {
          this.resetToSpawn();
          focus = this.carState;
        } else this.syncCarTransform();
      }

      this.activities.update(dt, this.activityPlayer(), () =>
        findRoadsideEventPoint(getRoadNetwork(), this.carState, this._nearbyColliders));
      const roadside = this.activities.getEvent();
      if (roadside && !this.roadsidePerson) {
        this.roadsidePerson = createPersonModel('civilian');
        this.roadsidePerson.root.name = 'Roadside activity pedestrian';
        this.scene.add(this.roadsidePerson.root);
      } else if (!roadside) {
        this.removeRoadsidePerson();
      }
      if (roadside) this.roadsidePerson?.update({ ...roadside, speed: 0 }, 0, dt);
      this.rainFX.update(dt, this.weather.current.rain, focus.x, focus.y, focus.z, this.quality);

      const screeching = this.carState.grounded &&
        Math.abs(this.carState.speed) > 7 &&
        (this.carState.tyreGripUsage > 0.96 || (input.handbrake && Math.abs(this.carState.speed) > 12));
      this.audio.update(flightPose?.speed ?? this.carState.speed, input.throttle, !flightPose && screeching,
        flightPose ? 850 + (this.airport.plane?.engine ?? 0) * 3900 : this.carState.engineRpm,
        flightPose ? this.airport.mode === 'pilot' : !this.walking);
      this.audio.updateSiren(this.police.nearestSiren);

      // Stream terrain/scenery around car (or camera in aerial mode)
      const aerial = !this.walking && this.cameraMode === 'aerial';
      const streamX = aerial ? 0 : focus.x;
      const streamZ = aerial ? 1200 : focus.z;
      if (now >= this.nextWorldBuild) {
        const underPressure = rawDt > 0.045;
        this.streamer.update(streamX, streamZ, underPressure ? 1 : 2);
        this.nextWorldBuild = now + (underPressure ? 65 : 0);
      }

      // Keep tight shadow frustum centered on player car
      if (this.sunLight.castShadow && (this.quality === 'high' || now >= this.nextShadowUpdate)) {
        this.nextShadowUpdate = now + 125;
        this.sunLight.shadow.needsUpdate = true;
        this.sunLight.position.set(
          focus.x + this.sunDirection.x * 420,
          focus.y + this.sunDirection.y * 420,
          focus.z + this.sunDirection.z * 420,
        );
        this.sunLight.target.position.set(focus.x, focus.y, focus.z);
        this.sunLight.target.updateMatrixWorld();
      }
    } else if (this.gameState === 'title') {
      this.streamer.update(0, 2600, 1);
    }

    if (!this.sunLight.castShadow) {
      this.sunLight.position.copy(this.sunDirection).multiplyScalar(800);
    }
    this.contactShadow.visible = this.carRig.root.visible && this.carState.grounded && !this.carState.inWater &&
      this.cameraMode !== 'aerial' && this.gameState !== 'title';
    if (this.contactShadow.visible) {
      const { x, y, z, yaw, pitch, roll } = this.carState;
      const surface = getDriveSurfaceHeight(x, z, y);
      this.contactShadow.position.set(x, surface.height + .027, z);
      this.contactShadow.rotation.set(pitch, yaw, roll, 'YXZ');
      this.contactShadow.material.uniforms.strength.value = this.renderer.shadowMap.enabled ? .24 : .65;
    }
    this.updateCamera(dt);
    this.updatePorto(now);
    const monteFocus = this.airport.playerPose() ?? this.walking ?? this.carState;
    this.monte.update(monteFocus.x,monteFocus.z,this.quality,now);
    if (this.monte.physics) setMontePhysics(this.monte.physics);
    this.wetReflections.update(this.renderer,this.scene,this.carRig.root,
      this.carState.x,this.carState.y,this.carState.z,this.weather.current.wetness,
      dt,this.quality,this.isSoftwareGl);
    this.renderer.render(this.scene, this.camera);
    this.emitTelemetry(false);

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  private startLoop(): void {
    this._lastTickTime = performance.now();
    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  dispose(): void {
    this.cancelVehicleAccess();
    this.removeDepartingDriver();
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.unbindEvents();
    this.audio.dispose();
    this.rainFX.dispose();
    if(this.collisionDebugMesh){
      this.collisionDebugMesh.geometry.dispose();
      (this.collisionDebugMesh.material as THREE.Material).dispose();
    }
    this.scene.remove(this.rainFX.group);
    this.carRig.dispose();
    this.walker.dispose();
    this.removeRoadsidePerson();
    this.parkedFleet.reset();
    this.streamer.dispose();
    if (this.portoPhysics) setPortoSurfaceQuery();
    this.porto.dispose();
    this.airport.dispose();
    this.monte.dispose();
    setMontePhysics();
    this.traffic.dispose();
    this.trafficDiagnostics.remove();
    this.police.dispose();
    this.pedestrians.dispose();
    this.staticWorld.dispose();
    this.contactShadow.geometry.dispose();
    this.contactShadow.material.dispose();
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
    this.wetReflections.dispose();
    this.environmentTarget.dispose();
    this.mats.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
