/**
 * Small, planar bicycle dynamics model (metres, seconds, radians).
 * The car's forward axis points along local -Z, and positive yaw/steering is LEFT.
 * Not a full rigid-body suspension or Pacejka tyre model: saturation makes tyre
 * forces finite while yaw inertia avoids the old instant heading changes.
 */
import { clamp } from './geoMath';

export interface DynamicsConfig {
  wheelbase: number;
  maxSteerAngle: number;
  steerSpeed: number;
  massKg: number;
  yawInertia: number;
  frontAxleDistance: number;
  rearAxleDistance: number;
  frontCorneringStiffness: number;
  rearCorneringStiffness: number;
}

export interface DynamicsState {
  speed: number; // local forward speed, signed (m/s)
  lateralSpeed: number; // local LEFT speed (m/s)
  yawRate: number; // LEFT-positive rad/s
  steerAngle: number; // LEFT-positive wheel angle (rad)
  yaw: number;
  tyreGripUsage: number; // 0..1, at friction limit near 1
  lateralAccel: number; // left-positive, m/s^2
}

export function steeringLimit(speed: number, grip: number, cfg: DynamicsConfig): number {
  // Steering geometry is a *driver request*, not a lateral-acceleration cap.
  // The previous 1/v² steering limiter prevented even attainable corners.
  // A modest speed-sensitive steering rack still prevents a digital keyboard
  // from commanding full mechanical lock at motorway speeds; tyre forces and
  // yaw inertia (below) determine what the car can actually follow.
  void grip;
  return Math.min(cfg.maxSteerAngle, Math.max(0.13,
    cfg.maxSteerAngle / (1 + 0.60 * Math.pow(Math.abs(speed) / 17, 1.25))));
}

export function stepLateralDynamics(
  state: DynamicsState,
  dt: number,
  steerInput: number,
  handbrake: boolean,
  grip: number,
  cfg: DynamicsConfig,
  correctiveYawMomentNm = 0,
): void {
  const speed = state.speed;
  const absSpeed = Math.abs(speed);
  const targetAngle = clamp(steerInput, -1, 1) * steeringLimit(absSpeed, grip, cfg);
  // Respond on the FIRST physics update, but physical wheels take time to turn.
  // Allow quicker recentering than turn-in to make keyboard controls precise.
  const rate = steerInput === 0 ? cfg.steerSpeed * 1.5 : cfg.steerSpeed;
  state.steerAngle += clamp(targetAngle - state.steerAngle, -rate * dt, rate * dt);

  if (grip <= 0) {
    // With no ground contact, keep heading inertia and preserve the direction
    // of travel while the body rotates beneath it.
    const angle = state.yawRate * dt;
    const lateral = state.lateralSpeed;
    state.speed = speed * Math.cos(angle) + lateral * Math.sin(angle);
    state.lateralSpeed = lateral * Math.cos(angle) - speed * Math.sin(angle);
    state.yaw += angle;
    state.lateralAccel = 0;
    state.tyreGripUsage = 0;
    return;
  }

  const kinematicYaw = (speed / cfg.wheelbase) * Math.tan(state.steerAngle);

  // Near zero, tyre slip angles are ill-defined. Also use reversible kinematic
  // steering when backing up: A/D still steer the WHEELS left/right and the car
  // turns the opposite way when reversing, like a real car.
  if (speed < 0 || absSpeed < 3) {
    state.yawRate += (kinematicYaw - state.yawRate) * (1 - Math.exp(-11 * dt));
    state.lateralSpeed *= Math.exp(-8 * dt);
    state.lateralAccel = speed * state.yawRate;
    state.tyreGripUsage = 0;
    state.yaw += state.yawRate * dt;
    return;
  }

  const frontLoad = cfg.massKg * 9.81 * cfg.rearAxleDistance / cfg.wheelbase;
  const rearLoad = cfg.massKg * 9.81 * cfg.frontAxleDistance / cfg.wheelbase;
  const frontGripMax = Math.max(100, grip * frontLoad);
  const rearGripMax = Math.max(100, grip * rearLoad * (handbrake ? 0.31 : 1));

  const frontSlip = state.steerAngle - Math.atan2(
    state.lateralSpeed + cfg.frontAxleDistance * state.yawRate, absSpeed,
  );
  const rearSlip = -Math.atan2(
    state.lateralSpeed - cfg.rearAxleDistance * state.yawRate, absSpeed,
  );
  const rawFront = cfg.frontCorneringStiffness * frontSlip;
  const rawRear = cfg.rearCorneringStiffness * rearSlip;
  const frontForce = clamp(rawFront, -frontGripMax, frontGripMax);
  const rearForce = clamp(rawRear, -rearGripMax, rearGripMax);

  const lateralForce = frontForce * Math.cos(state.steerAngle) + rearForce;
  const yawAcceleration = (
    cfg.frontAxleDistance * frontForce * Math.cos(state.steerAngle)
    - cfg.rearAxleDistance * rearForce
  ) / cfg.yawInertia + correctiveYawMomentNm / cfg.yawInertia;

  // Body-coordinate coupling is essential: sideways speed rises during a turn
  // until tyres generate the centripetal force. Without it the car slides.

  // Blend physical *derivatives*, not lateral velocity itself. Multiplying
  // the accumulated velocity by a speed weight every tick previously erased
  // sideways motion abruptly while transitioning from parking to road speeds.
  const dynamicWeight = clamp((absSpeed - 3) / 3, 0, 1);
  const kinBlend = 1-Math.exp(-9*dt);
  state.yawRate = (state.yawRate + yawAcceleration*dt*dynamicWeight) *
    (1-kinBlend*(1-dynamicWeight)) + kinematicYaw*kinBlend*(1-dynamicWeight);
  const lateralDerivative=lateralForce / cfg.massKg - speed*state.yawRate;
  state.lateralSpeed += lateralDerivative*dt*dynamicWeight;
  state.lateralSpeed *= Math.exp(-8*dt*(1-dynamicWeight));
  // Keep numerical transients bounded after improbable collisions or stalls;
  // normal road speeds never touch this limit.
  state.lateralSpeed = clamp(state.lateralSpeed, -absSpeed * 0.48, absSpeed * 0.48);
  state.yawRate = clamp(state.yawRate, -1.9, 1.9);
  state.lateralAccel = lateralForce / cfg.massKg;
  state.tyreGripUsage = clamp(Math.max(
    Math.abs(rawFront) / frontGripMax,
    Math.abs(rawRear) / rearGripMax,
  ), 0, 1);
  state.yaw += state.yawRate * dt;
}
