import { VEHICLE_HANDLING_CONFIGS, type HandlingProfile, type VehicleConfig } from './vehiclePhysics';
import { TRAFFIC_VEHICLE_SPECS } from './trafficModels';
export type BoardableTrafficKind = 'car' | 'suv' | 'van';
export type VehicleStyle = 'gt' | 'bmw' | 'saloon' | 'estate' | 'streetSaloon' | 'suv' | 'van';

interface VehicleStyleDef {
  label: string;
  paint: number;
  cabinHeight: number;
  cabinLength: number;
  performance: number;
  weight: number;
  traffic?: BoardableTrafficKind;
}

export const VEHICLE_STYLE = {
  gt: { label: 'Rocca GT', paint: 0xa4262f, cabinHeight: 1, cabinLength: 1, performance: 1, weight: 1 },
  bmw: { label: 'BMW 330i E46', paint: 0x9b9fa4, cabinHeight: 1.18, cabinLength: 1.25,
    performance: .79, weight: 1.10, traffic: 'car' },
  saloon: { label: 'Meridian Saloon', paint: 0x76878c, cabinHeight: 1.22, cabinLength: 1.28, performance: 0.81, weight: 1.12 },
  estate: { label: 'Cala Estate', paint: 0x4f6149, cabinHeight: 1.48, cabinLength: 1.53, performance: 0.69, weight: 1.28 },
  streetSaloon: { label: 'Vela Saloon', paint: 0x667d86, cabinHeight: 1.18, cabinLength: 1.25,
    performance: 0.78, weight: 1.14, traffic: 'car' },
  suv: { label: 'Sierra SUV', paint: 0x5e6753, cabinHeight: 1.42, cabinLength: 1.44,
    performance: 0.68, weight: 1.48, traffic: 'suv' },
  van: { label: 'Porto Van', paint: 0xb9b8ab, cabinHeight: 1.55, cabinLength: 1.60,
    performance: 0.56, weight: 1.78, traffic: 'van' },
} as const satisfies Record<VehicleStyle, VehicleStyleDef>;

const SPORTS_DIMENSIONS = { width: 1.98, height: 1.72, length: 4.48,
  frontAxle: -1.36, rearAxle: 1.34, wheelRadius: 0.34 };

export const STREET_VEHICLE_STYLE: Record<BoardableTrafficKind, VehicleStyle> = {
  car: 'streetSaloon', suv: 'suv', van: 'van',
};

export function getVehicleDimensions(style: VehicleStyle) {
  const variant: VehicleStyleDef = VEHICLE_STYLE[style];
  return variant.traffic ? TRAFFIC_VEHICLE_SPECS[variant.traffic] : SPORTS_DIMENSIONS;
}

export function getVehicleLayout(style: VehicleStyle) {
  const variant: VehicleStyleDef = VEHICLE_STYLE[style];
  const dimensions = getVehicleDimensions(style);
  return {
    ...dimensions,
    scaleX: dimensions.width / SPORTS_DIMENSIONS.width,
    scaleY: variant.traffic ? dimensions.height / 1.5 : 1,
    scaleZ: dimensions.length / SPORTS_DIMENSIONS.length,
    doorShift: variant.traffic === 'van' ? -0.43 : 0,
    wheelHalfWidth: variant.traffic ? dimensions.width * 0.43 : 0.85,
  };
}

export function vehicleConfig(profile: HandlingProfile, style: VehicleStyle): VehicleConfig {
  const base = VEHICLE_HANDLING_CONFIGS[profile];
  if (style === 'gt') return base;
  const variant: VehicleStyleDef = VEHICLE_STYLE[style];
  const { performance, weight } = variant;
  const dimensions = getVehicleDimensions(style);
  const chassis = variant.traffic ? {
    halfLength: dimensions.length * 0.5,
    halfWidth: dimensions.width * 0.5,
    frontAxleDistance: -dimensions.frontAxle,
    rearAxleDistance: dimensions.rearAxle,
    wheelbase: dimensions.rearAxle - dimensions.frontAxle,
    wheelHalfWidth: dimensions.width * 0.43,
    wheelRadius: dimensions.wheelRadius,
    trackWidth: dimensions.width * 0.86,
  } : {};
  return {
    ...base,
    ...chassis,
    maxForwardSpeed: base.maxForwardSpeed * performance,
    engineAccel: base.engineAccel * performance,
    brakeDecel: base.brakeDecel / Math.sqrt(weight),
    yawInertia: base.yawInertia * weight,
    massKg: base.massKg * weight,
    aeroDrag: base.aeroDrag / performance,
  };
}
