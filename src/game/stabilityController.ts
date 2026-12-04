/**
 * Simplified four-corner selective-braking stability assistance. All yaw angles
 * are LEFT-positive, and all forces are physical Newtons, not arbitrary angle
 * corrections. ESC cannot increase available tyre grip.
 */
import { clamp } from './geoMath';
import type { DynamicsConfig, DynamicsState } from './vehicleDynamics';

export interface StabilityConfig extends DynamicsConfig {
  stabilityEnabled?: boolean;
  stabilityGain?: number;
  trackWidth?: number;
}
export interface StabilityAction {
  active: boolean;
  desiredYawRate: number;
  sideslipAngle: number;
  yawMomentNm: number;
  leftBrakeN: number;
  rightBrakeN: number;
}
export function computeStabilityAction(
  state: DynamicsState,
  steeringInput: number,
  handbrake: boolean,
  grip: number,
  cfg: StabilityConfig,
): StabilityAction {
  const v=Math.abs(state.speed);
  const slip=Math.atan2(state.lateralSpeed,Math.max(1,v));
  const steerTarget=clamp(steeringInput,-1,1)*cfg.maxSteerAngle;
  const requestedYaw=state.speed/cfg.wheelbase*Math.tan(state.steerAngle || steerTarget*0.15);
  const physicalYaw=grip*9.81/Math.max(v,4);
  const desiredYaw=clamp(requestedYaw,-physicalYaw,physicalYaw);
  const none={active:false,desiredYawRate:desiredYaw,sideslipAngle:slip,yawMomentNm:0,leftBrakeN:0,rightBrakeN:0};
  if(cfg.stabilityEnabled===false || handbrake || v<6 || grip<0.12) return none;
  const yawError=desiredYaw-state.yawRate;
  // Permit modest deviation before control engages. This prevents ESP from
  // fighting normal cornering and keeps deliberate steering responsive.
  const slipDeadzone=0.043;
  const yawDeadzone=0.11;
  if(Math.abs(yawError)<yawDeadzone && Math.abs(slip)<slipDeadzone)return none;
  const dead=(value:number,threshold:number)=>Math.sign(value)*Math.max(0,Math.abs(value)-threshold);
  const gain=cfg.stabilityGain ?? 1;
  // Proportional yaw feedback plus sideslip damping. Desired yaw is physically
  // capped, so neither an impossible turn nor a road-surface grip increase can
  // be commanded by ESC.
  const request=cfg.yawInertia*(2.5*dead(yawError,yawDeadzone)-1.95*dead(slip,slipDeadzone))*gain;
  const track=cfg.trackWidth??1.58;
  const available=cfg.massKg*9.81*grip*0.28;
  const brakeN=clamp(Math.abs(request)*2/track,0,available);
  const moment=Math.sign(request)*brakeN*track/2;
  return {active:brakeN>2,desiredYawRate:desiredYaw,sideslipAngle:slip,
    yawMomentNm:moment,leftBrakeN:moment>0?brakeN:0,rightBrakeN:moment<0?brakeN:0};
}
