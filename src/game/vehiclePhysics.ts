import { computeStabilityAction } from './stabilityController';
import { clamp } from './geoMath';
import { getVehicleCollision, isBox, type WorldCollider } from './collisions';
export type { ColliderCircle, ColliderBox, WorldCollider } from './collisions';
import { stepLateralDynamics, type DynamicsConfig } from './vehicleDynamics';
import { getRoadNetwork } from './roadNetwork';
import { classifyBiome, getSignedIslandDistance } from './terrainBase';
import { laneOffset } from './laneGraph';
import { roadSurfaceFriction, surfaceFromEnvironment, type RoadSurface, type WeatherConditions } from './weatherSystem';
import { getDriveSurfaceHeight } from './terrain';
import { PLAYER_SPAWN } from './worldData';
import { applyVehicleImpact, damageHandling, UNDAMAGED_VEHICLE, type VehicleDamage } from './vehicleDamage';

export interface VehicleConfig extends DynamicsConfig {
  maxForwardSpeed: number; // m/s (~44 m/s = 158 km/h)
  maxReverseSpeed: number; // m/s (~13 m/s = 47 km/h)
  engineAccel: number;     // m/s^2
  reverseAccel: number;    // m/s^2
  brakeDecel: number;      // m/s^2
  handbrakeDecel: number;  // m/s^2
  rollingDrag: number;     // 1/s
  aeroDrag: number;        // 1/m
  gripMultiplier: number; // vehicle-specific friction and stability tuning
  halfWidth: number;       // meters
  halfLength: number;      // meters
  stabilityEnabled?: boolean;
  stabilityGain?: number;
  trackWidth?: number;
  wheelHalfWidth?: number;
  wheelRadius?: number;
}

export const DEFAULT_VEHICLE_CONFIG: VehicleConfig = {
  maxForwardSpeed: 61.1, // 220 km/h performance GT, world-distance true
  maxReverseSpeed: 9,
  engineAccel: 6.5,     // traction- and power-curve-limited, not instant speed
  reverseAccel: 2.9,
  brakeDecel: 11.2,     // friction-limited (sport tyres on dry asphalt)
  handbrakeDecel: 4.5,
  rollingDrag: 0.010,
  aeroDrag: 0.00060,
  maxSteerAngle: 0.52,
  steerSpeed: 2.8,
  wheelbase: 2.7,
  massKg: 1450,
  yawInertia: 2750,
  frontAxleDistance: 1.24,
  rearAxleDistance: 1.46,
  frontCorneringStiffness: 59000,
  rearCorneringStiffness: 62000,
  gripMultiplier: 1,
  halfWidth: 0.96,
  halfLength: 2.18,
  stabilityEnabled: true,
  stabilityGain: 1,
  trackWidth: 1.58,
};

/** Handling only: these never change the input mapping or direction. */
export type HandlingProfile = 'simulation' | 'balanced' | 'accessible';
export const VEHICLE_HANDLING_CONFIGS: Record<HandlingProfile, VehicleConfig> = {
  simulation: {
    ...DEFAULT_VEHICLE_CONFIG,
    gripMultiplier: 0.92,
    steerSpeed: 2.5,
    engineAccel: 6.1,
    brakeDecel: 10.5,
    stabilityGain: 0.55,
  },
  balanced: DEFAULT_VEHICLE_CONFIG,
  accessible: {
    ...DEFAULT_VEHICLE_CONFIG,
    gripMultiplier: 1.12,
    steerSpeed: 3.2,
    engineAccel: 6.8,
    brakeDecel: 11.5,
    stabilityGain: 1.2,
  },
};

export interface VehicleInput {
  throttle: boolean; // W / ArrowUp
  brake: boolean;    // S / ArrowDown
  left: boolean;     // A / ArrowLeft
  right: boolean;    // D / ArrowRight
  handbrake: boolean; // Space
}

export interface VehicleState {
  x: number;
  y: number;
  z: number;
  vy: number;
  yaw: number;          // 0 = facing -Z (North); +yaw = turned LEFT (-X); -yaw = turned RIGHT (+X)
  pitch: number;        // nose up (+) / down (-)
  roll: number;         // bank right/left
  speed: number;        // signed longitudinal speed along heading (m/s)
  lateralSpeed: number; // sideways speed, positive towards the driver's left
  yawRate: number;      // left-positive angular velocity (radians/sec)
  tyreGripUsage: number; // 0..1, near 1 when tyres are at their grip limit
  stabilityActive: boolean;
  tractionControlActive: boolean;
  absActive: boolean;
  stabilityYawMoment: number; // Nm (left positive)
  lateralAccel: number; // physical sideways acceleration, m/s^2
  longitudinalAccel: number; // for body pitch response
  bodyPitch: number; // visual suspension response (relative to terrain pitch)
  bodyRoll: number; // visual suspension response (relative to terrain roll)
  gear: number; // visual/audio-only automatic gear
  engineRpm: number; // visual/audio-only RPM
  steerAngle: number;   // positive = steered LEFT, negative = steered RIGHT
  wheelSpin: number;    // accumulated wheel rotation (rad)
  suspensionTravel: [number,number,number,number]; // FL FR RL RR visual strut length change (m)
  suspensionVelocity: [number,number,number,number]; // spring-damper velocity (m/s)
  grounded: boolean;
  onRoad: boolean;
  onBridge: boolean;
  inWater: boolean;
  surface: RoadSurface;
  braking: boolean;
  reversing: boolean;
  roadName: string | null;
  speedKmh: number;
  damage: VehicleDamage;
}

export function createInitialVehicleState(
  x = PLAYER_SPAWN.x,
  z = PLAYER_SPAWN.z,
  yaw = PLAYER_SPAWN.yaw,
): VehicleState {
  const surf = getDriveSurfaceHeight(x, z);
  return {
    x,
    y: surf.height,
    z,
    vy: 0,
    yaw,
    pitch: 0,
    roll: 0,
    speed: 0,
    lateralSpeed: 0,
    yawRate: 0,
    tyreGripUsage: 0,
    stabilityActive: false,
    tractionControlActive: false,
    absActive: false,
    stabilityYawMoment: 0,
    lateralAccel: 0,
    longitudinalAccel: 0,
    bodyPitch: 0,
    bodyRoll: 0,
    gear: 1,
    engineRpm: 850,
    steerAngle: 0,
    wheelSpin: 0,
    suspensionTravel: [0,0,0,0],
    suspensionVelocity: [0,0,0,0],
    grounded: true,
    onRoad: surf.onRoad,
    onBridge: surf.onBridge,
    inWater: surf.height < 0,
    surface: surfaceFromEnvironment(surf.onRoad, surf.height < 0, 0, surf.height,
      surf.onRoad ? 'urban' : classifyBiome(x, z, surf.height, 0), surf.roadSurface),
    braking: false,
    reversing: false,
    roadName: surf.roadName,
    speedKmh: 0,
    damage: UNDAMAGED_VEHICLE,
  };
}

export function respawnVehicleOnNearestRoad(state: VehicleState,
  accepts: (x: number, y: number, z: number, yaw: number) => boolean = () => true): void {
  const net = getRoadNetwork();
  const originX = Number.isFinite(state.x) ? state.x : PLAYER_SPAWN.x;
  const originZ = Number.isFinite(state.z) ? state.z : PLAYER_SPAWN.z;
  const hit = (Number.isFinite(state.y) ? net.queryNearest(originX, originZ, 75, state.y) : null) ??
    net.queryNearest(originX, originZ, 20000);
  let placed = false;
  if (hit) {
    const alignment = -Math.sin(state.yaw) * hit.tangentX - Math.cos(state.yaw) * hit.tangentZ;
    const direction = alignment >= 0 ? 1 : -1;
    const offset = laneOffset(hit.edge, direction, 0);
    const yaw = Math.atan2(-hit.tangentX * direction, -hit.tangentZ * direction);
    for (const displacement of [0, 7, -7, 14, -14, 25, -25, 40, -40, 68, -68]) {
      const point = net.sampleAt(hit.edge, clamp(hit.s + displacement, 0, hit.edge.totalLength));
      const x = point.x - point.tz * offset;
      const z = point.z + point.tx * offset;
      const surface = getDriveSurfaceHeight(x, z, point.y);
      const laneYaw = Math.atan2(-point.tx * direction, -point.tz * direction);
      if (!surface.onRoad || surface.onBridge !== point.isBridge || Math.abs(surface.height - point.y) >= 0.6 ||
        !accepts(x, surface.height + 0.1, z, laneYaw)) continue;
      Object.assign(state, { x, y: surface.height + 0.1, z, yaw: laneYaw });
      placed = true;
      break;
    }
    if (!placed && accepts(hit.projX, hit.projY + 0.1, hit.projZ, yaw)) {
      Object.assign(state, { x: hit.projX, y: hit.projY + 0.1, z: hit.projZ, yaw });
      placed = true;
    }
  }
  if (!placed) {
    for (const edge of net.edges) {
      if (edge.def.isBridge || edge.def.accessRole === 'track') continue;
      const point = net.sampleAt(edge, edge.totalLength * 0.5);
      const offset = laneOffset(edge, 1, 0);
      const x = point.x - point.tz * offset;
      const z = point.z + point.tx * offset;
      const surface = getDriveSurfaceHeight(x, z, point.y);
      const yaw = Math.atan2(-point.tx, -point.tz);
      if (!surface.onRoad || surface.height < 0 || !accepts(x, surface.height + 0.1, z, yaw)) continue;
      Object.assign(state, { x, y: surface.height + 0.1, z, yaw });
      placed = true;
      break;
    }
  }
  if (!placed) {
    state.x = PLAYER_SPAWN.x;
    state.z = PLAYER_SPAWN.z;
    state.y = getDriveSurfaceHeight(state.x, state.z).height + 0.1;
    state.yaw = PLAYER_SPAWN.yaw;
  }
  state.vy = 0;
  state.speed = 0;
  state.lateralSpeed = 0;
  state.yawRate = 0;
  state.tyreGripUsage = 0;
  state.stabilityActive = false;
  state.tractionControlActive = false;
  state.absActive = false;
  state.stabilityYawMoment = 0;
  state.lateralAccel = 0;
  state.longitudinalAccel = 0;
  state.bodyPitch = 0;
  state.bodyRoll = 0;
  state.gear = 1;
  state.engineRpm = 850;
  state.steerAngle = 0;
  state.suspensionTravel.fill(0);
  state.suspensionVelocity.fill(0);
  state.pitch = 0;
  state.roll = 0;
  state.grounded = true;
  const surface = getDriveSurfaceHeight(state.x, state.z, state.y);
  state.onRoad = surface.onRoad;
  state.onBridge = surface.onBridge;
  state.inWater = surface.height < -0.25;
  state.roadName = surface.roadName;
  state.surface = surfaceFromEnvironment(state.onRoad, state.inWater, 0, surface.height,
    state.onRoad ? 'urban' : classifyBiome(state.x, state.z, surface.height, 0), surface.roadSurface);
  state.speedKmh = 0;
}

/**
 * Steps the car physics forward by dt seconds (clamped <= 0.05s).
 * Coordinate convention:
 *   yaw = 0 -> forward = (0, 0, -1) (North)
 *   Pressing A (left) -> positive steerAngle -> turns LEFT (-X when facing -Z) -> yaw increases
 *   Pressing D (right) -> negative steerAngle -> turns RIGHT (+X when facing -Z) -> yaw decreases
 */
export function stepVehiclePhysics(
  state: VehicleState,
  input: VehicleInput,
  dtRaw: number,
  colliders: readonly WorldCollider[] = [],
  cfg: VehicleConfig = DEFAULT_VEHICLE_CONFIG,
  weather: WeatherConditions = {rain:0,wetness:0,cloud:0,label:'Sunny'},
  onImpact?: (collider: WorldCollider, impactSpeed: number, playerStrikeSpeed: number) => void,
): void {
  const dt = clamp(dtRaw, 0, 0.05);
  if (dt <= 0) return;

  // 1. Longitudinal dynamics in metres/second. Road traction, rather than
  // a frame-based magic multiplier, bounds acceleration and braking.
  const prevSpeed = state.speed;
  const absSpeed = Math.abs(prevSpeed);
  const { power, steerBias } = damageHandling(state.damage ?? UNDAMAGED_VEHICLE);
  const maxForwardSpeed = cfg.maxForwardSpeed * (0.70 + 0.30 * power);
  const surfaceGrip = state.grounded ? roadSurfaceFriction(state.surface, weather.wetness) * cfg.gripMultiplier : 0;
  const maxLongAccel = surfaceGrip * 9.81;
  const throttle = input.throttle && !input.brake;
  const reverse = input.brake && !input.throttle;
  state.braking = false;
  let commandedAccel = 0;
  if (input.handbrake) {
    // Handbrake reduces rear lateral traction in the dynamics model below.
    state.braking = true;
    commandedAccel = -Math.sign(prevSpeed) * cfg.handbrakeDecel;
  } else if (throttle) {
    if (prevSpeed < -0.6) {
      commandedAccel = Math.min(cfg.brakeDecel, maxLongAccel);
      state.braking = true;
    } else {
      // Power tapers naturally as speed increases rather than holding a huge
      // constant force until the car suddenly hits its speed limit.
      commandedAccel = cfg.engineAccel * power * (1 - 0.58 * Math.pow(clamp(absSpeed / maxForwardSpeed, 0, 1), 1.25));
    }
  } else if (reverse) {
    if (prevSpeed > 0.6) {
      commandedAccel = -cfg.brakeDecel;
      state.braking = true;
    } else {
      commandedAccel = -cfg.reverseAccel * power;
    }
  }
  // Finite grip circle: the same tyres cannot produce peak cornering and
  // peak braking/drive force simultaneously. ABS/TCS are conservative
  // aggregate-wheel slip protections, not full hydraulic brake simulation.
  const lateralFraction=clamp(Math.abs(state.lateralAccel)/(Math.max(0.1,surfaceGrip)*9.81),0,0.97);
  const combinedLimit=maxLongAccel*Math.sqrt(Math.max(0.08,1-lateralFraction*lateralFraction));
  state.tractionControlActive=state.grounded && throttle && commandedAccel>combinedLimit+0.05;
  state.absActive=state.grounded && state.braking && Math.abs(commandedAccel)>combinedLimit+0.05;
  commandedAccel = clamp(commandedAccel, -combinedLimit, combinedLimit);
  const slopeAccel = state.grounded ? -9.81 * Math.sin(state.pitch) * 0.88 : 0;
  const dragMult = state.inWater ? 4.5 : state.onRoad ? 1 : 1.8;
  const rollingResistance = state.grounded && absSpeed > 0.08
    ? (Math.sign(prevSpeed) * 0.14 + prevSpeed * cfg.rollingDrag) * dragMult : 0;
  const dragAccel = prevSpeed * absSpeed * cfg.aeroDrag * (state.grounded ? dragMult : 1) + rollingResistance;
  const accel = commandedAccel + slopeAccel - dragAccel;
  state.speed += accel * dt;

  if (input.handbrake && Math.sign(prevSpeed) !== Math.sign(state.speed)) state.speed = 0;
  if (!throttle && !reverse && Math.abs(state.speed) < 0.11 && Math.abs(slopeAccel) < 0.6) state.speed = 0;
  // Avoid skipping directly into reverse on the frame in which braking stops.
  if (reverse && prevSpeed > 0.6 && state.speed < 0) state.speed = 0;
  if (throttle && prevSpeed < -0.6 && state.speed > 0) state.speed = 0;
  state.speed = clamp(state.speed, -cfg.maxReverseSpeed, maxForwardSpeed);
  state.longitudinalAccel = (state.speed - prevSpeed) / dt;
  state.reversing = state.speed < -0.25;

  // 2. Wheel angle, tyre slip, yaw inertia and finite front/rear tyre forces.
  // Our convention is A/Left = positive steer = positive yaw, D/Right negative.
  const steerInput = clamp(Number(input.left) - Number(input.right) + steerBias * Math.min(absSpeed / 5, 1), -1, 1);
  const intervention=computeStabilityAction(state,steerInput,input.handbrake,surfaceGrip,cfg);
  state.stabilityActive=intervention.active;
  state.stabilityYawMoment=intervention.yawMomentNm;
  // Independent left/right braking creates a real (bounded) corrective yaw
  // moment and costs longitudinal speed; it never teleports rotation.
  if(intervention.active){
    const escDecel=(intervention.leftBrakeN+intervention.rightBrakeN)/cfg.massKg;
    const change=Math.min(Math.abs(state.speed),escDecel*dt);
    state.speed-=Math.sign(state.speed)*change;
  }
  stepLateralDynamics(state, dt, steerInput, input.handbrake, surfaceGrip, cfg,intervention.yawMomentNm);
  // The combined body velocity is what determines travel distance, not just
  // the longitudinal component. This makes the HUD match drifting motion.
  const fx = -Math.sin(state.yaw);
  const fz = -Math.cos(state.yaw);
  const rx = Math.cos(state.yaw);
  const rz = -Math.sin(state.yaw);
  state.x += (fx * state.speed - rx * state.lateralSpeed) * dt;
  state.z += (fz * state.speed - rz * state.lateralSpeed) * dt;

  // Automatic gear and RPM model for engine audio. No manual controls added.
  const gearUpAt = [0, 12.5, 23, 34, 45, 55];
  const gearDownAt = [0, 9.5, 20, 30, 41, 51];
  const forwardSpeed = Math.max(0, state.speed);
  if (state.gear < 6 && forwardSpeed > gearUpAt[state.gear]) state.gear++;
  else if (state.gear > 1 && forwardSpeed < gearDownAt[state.gear - 1]) state.gear--;
  const rpmPerSpeed = [355, 245, 177, 132, 104, 82];
  state.engineRpm = clamp(
    850 + forwardSpeed * rpmPerSpeed[state.gear - 1] + (throttle ? 260 : 0), 850, 6900,
  );

  // Keep inside the original 20 km x 20 km world boundary.
  state.x = clamp(state.x, -9920, 9920);
  state.z = clamp(state.z, -9920, 9920);

  // 4. Bridge guardrail containment (prevents accidentally driving off high sea bridges)
  const net = getRoadNetwork();
  const bridgeCheck = net.queryBridgeDeck(state.x, state.z, 2.2);
  // Only enforce edge containment while above actual channel water. The
  // former rule also clamped the car to the old bridge centreline on the
  // island landing, trapping it at exits when the next road turned away.
  if (bridgeCheck && getSignedIslandDistance(state.x,state.z) < 8 && state.y >= bridgeCheck.projY - 2.0) {
    const guardLimit = bridgeCheck.halfWidth - 0.85;
    if (bridgeCheck.dist > guardLimit) {
      const dx = state.x - bridgeCheck.projX;
      const dz = state.z - bridgeCheck.projZ;
      const len = Math.hypot(dx, dz) || 1;
      state.x = bridgeCheck.projX + (dx / len) * guardLimit;
      state.z = bridgeCheck.projZ + (dz / len) * guardLimit;
      state.speed *= 0.86;
      state.lateralSpeed *= 0.45;
      state.yawRate *= 0.5;
    }
  }

  // 5. Geometry-matched obstacles: buildings AND moving vehicles are oriented
  // rectangles. Resolve velocity along the impact normal instead of erasing
  // almost all forward speed for a minor scrape against a passing car.
  for (const col of colliders) {
    if (col.maxY !== undefined && state.y > col.maxY + 0.8) continue;
    if (col.minY !== undefined && state.y + 1.1 < col.minY) continue;
    const hit = getVehicleCollision(state.x,state.z,state.yaw,cfg.halfWidth,cfg.halfLength,col);
    if (!hit) continue;
    state.x += hit.nx*(hit.depth+0.002);
    state.z += hit.nz*(hit.depth+0.002);
    const vx = fx*state.speed-rx*state.lateralSpeed;
    const vz = fz*state.speed-rz*state.lateralSpeed;
    const normalVelocity = vx*hit.nx+vz*hit.nz;
    const playerStrikeSpeed = Math.max(0, -normalVelocity);
    const obstacleNormalSpeed = isBox(col)
      ? (col.velocityX ?? 0) * hit.nx + (col.velocityZ ?? 0) * hit.nz
      : 0;
    // Use relative closing speed and bound the contribution from kinematic vehicles.
    const impactSpeed = clamp((Number.isFinite(obstacleNormalSpeed) ? obstacleNormalSpeed : 0)
      - normalVelocity, 0, playerStrikeSpeed + 8);
    if (impactSpeed > 0) {
      if (impactSpeed > 3) {
        const normalX = hit.nx * rx + hit.nz * rz;
        const normalZ = -(hit.nx * fx + hit.nz * fz);
        const obstacleX = col.x - state.x, obstacleZ = col.z - state.z;
        const endHit = Math.abs(normalZ) > Math.abs(normalX);
        const localX = endHit ? (obstacleX * rx + obstacleZ * rz) / cfg.halfWidth : -Math.sign(normalX);
        const localZ = endHit ? -Math.sign(normalZ) : -(obstacleX * fx + obstacleZ * fz) / cfg.halfLength;
        state.damage = applyVehicleImpact(state.damage ?? UNDAMAGED_VEHICLE, impactSpeed, localX, localZ);
      }
      // Keep tangential motion and retain 0.12 restitution. A kinematic
      // vehicle can add at most 8 m/s on the contact normal.
      const normalImpulse = Math.min(impactSpeed * 1.12, playerStrikeSpeed * 1.12 + 8);
      const correctedX = vx + normalImpulse * hit.nx;
      const correctedZ = vz + normalImpulse * hit.nz;
      state.speed = correctedX*fx+correctedZ*fz;
      state.lateralSpeed = -(correctedX*rx+correctedZ*rz);
      state.yawRate *= 0.84;
      const ram = col.kind === 'police' ? col.policeRam : undefined;
      if (ram?.pit && state.grounded && impactSpeed>1.4) {
        const fromFront=(col.x-state.x)*fx+(col.z-state.z)*fz;
        const flank=hit.nx*rx+hit.nz*rz;
        if (fromFront<-.36 && Math.abs(flank)>.42) {
          state.yawRate=clamp(state.yawRate-flank*Math.min(1.15,impactSpeed*.2),-1.6,1.6);
          state.speed*=.88;
          ram.pit=false;
        }
      }
      onImpact?.(col,impactSpeed,Math.min(playerStrikeSpeed,impactSpeed));
    }
  }

  // 6. Ground contact, gravity & 4-wheel pitch/roll alignment
  const centerSurf = getDriveSurfaceHeight(state.x, state.z, state.y);
  const groundY = centerSurf.height;

  // Shallow water clamping so the car buoys instead of sinking to the ocean floor
  const minBuoyantY = -0.55;
  const effectiveGroundY = Math.max(groundY, minBuoyantY);

  if (state.y > effectiveGroundY + 0.14) {
    state.vy -= 22.0 * dt;
    state.y += state.vy * dt;
    if (state.y <= effectiveGroundY) {
      state.y = effectiveGroundY;
      state.vy = 0;
      state.grounded = true;
    } else {
      state.grounded = false;
    }
  } else {
    // Smoothly track road/terrain crest without sudden pops
    state.y = effectiveGroundY;
    state.vy = 0;
    state.grounded = true;
  }

  // Share four *actual corner* contact probes between chassis alignment and
  // independent suspension. This replaces eight terrain queries with four
  // per physics tick, a useful optimisation at the 120 Hz simulation rate.
  const wheelHalfW = cfg.wheelHalfWidth ?? 0.85;
  const frontProbe = cfg.wheelHalfWidth === undefined ? 1.35 : cfg.frontAxleDistance;
  const rearProbe = cfg.wheelHalfWidth === undefined ? 1.35 : cfg.rearAxleDistance;
  const wheelHeights: [number,number,number,number] = [0,0,0,0];
  for (let i=0;i<4;i++) {
    const side=i%2===0?-1:1;
    const f=i<2?frontProbe:-rearProbe,r=wheelHalfW*side;
    wheelHeights[i]=getDriveSurfaceHeight(
      state.x+fx*f+rx*r,state.z+fz*f+rz*r,state.y).height;
  }
  const hF=(wheelHeights[0]+wheelHeights[1])*0.5;
  const hB=(wheelHeights[2]+wheelHeights[3])*0.5;
  const hR=(wheelHeights[1]+wheelHeights[3])*0.5;
  const hL=(wheelHeights[0]+wheelHeights[2])*0.5;

  const targetPitch = Math.atan2(
    Math.max(hF, minBuoyantY) - Math.max(hB, minBuoyantY),
    frontProbe + rearProbe,
  );
  const targetRoll = Math.atan2(
    Math.max(hL, minBuoyantY) - Math.max(hR, minBuoyantY),
    wheelHalfW * 2,
  );

  const alignAlpha = 1 - Math.exp(-14 * dt);
  state.pitch += (clamp(targetPitch, -0.45, 0.45) - state.pitch) * alignAlpha;
  state.roll += (clamp(targetRoll, -0.35, 0.35) - state.roll) * alignAlpha;

  // Damped visual body response: steering has no input delay, but the car's
  // mass rolls and pitches progressively on its suspension.
  const bodyAlpha = 1 - Math.exp(-6.5 * dt);
  state.bodyPitch += (clamp(state.longitudinalAccel * 0.011, -0.09, 0.07) - state.bodyPitch) * bodyAlpha;
  state.bodyRoll += (clamp(-state.lateralAccel * 0.012, -0.105, 0.105) - state.bodyRoll) * bodyAlpha;

  // Four independently damped wheel/strut contacts. Use actual wheel positions
  // and local chassis attitude, not just one center-height sample.  This gives
  // each wheel its own vertical travel over road crowns, potholes and kerbs.
  const springOmega = 18; // rad/s; critically damped small-travel GT suspension
  for(let i=0;i<4;i++) {
    const side=i%2===0?-1:1;
    const localForward=i<2?frontProbe:-rearProbe, localRight=wheelHalfW*side;
    const wheelSurface=wheelHeights[i];
    const chassisExpected=state.y+Math.sin(state.pitch)*localForward+
      Math.sin(state.roll)*localRight;
    const travelTarget=clamp(wheelSurface-chassisExpected,-0.22,0.22);
    const error=travelTarget-state.suspensionTravel[i];
    const accelSpring=springOmega*springOmega*error-2*0.88*springOmega*state.suspensionVelocity[i];
    state.suspensionVelocity[i]+=accelSpring*dt;
    state.suspensionTravel[i]=clamp(state.suspensionTravel[i]+state.suspensionVelocity[i]*dt,-0.24,0.24);
  }

  // Wheel rolling animation
  const wheelRadius = cfg.wheelRadius ?? 0.34;
  state.wheelSpin += (state.speed / wheelRadius) * dt;

  state.onRoad = centerSurf.onRoad;
  state.onBridge = centerSurf.onBridge;
  state.inWater = groundY < -0.25;
  state.roadName = centerSurf.roadName;
  state.surface = surfaceFromEnvironment(state.onRoad,state.inWater,weather.wetness,groundY,
    state.onRoad ? 'urban' : classifyBiome(state.x,state.z,groundY,0), centerSurf.roadSurface);
  state.speedKmh = Math.round(Math.hypot(state.speed, state.lateralSpeed) * 3.6);
}
