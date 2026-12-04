import * as THREE from 'three';
import { pointInsideCollider, type WorldCollider } from './collisions';
import { createCarModel, type CarModelRig } from './carModel';
import { createInitialVehicleState, type VehicleState } from './vehiclePhysics';
import { getDriveSurfaceHeight } from './terrain';
import { getRoadNetwork } from './roadNetwork';
import { getVehicleDimensions, type VehicleStyle } from './vehicleStyles';
import { airportToWorld, airportHeadingToWorldYaw } from './airportV27Placement';
import type { RoadVehicle } from './trafficRules';

export const AIRPORT_PARKING_CENTER = airportToWorld(-210,0,200);

export interface LocalCar {
  state: VehicleState;
  rig: CarModelRig;
  style: VehicleStyle;
  generated?: boolean;
}

export class ParkedFleet {
  readonly group = new THREE.Group();
  private cars: LocalCar[] = [];
  private readonly viewPoint=new THREE.Vector3();

  find(x: number, y: number, z: number, range: number): LocalCar | undefined {
    let closest: LocalCar | undefined;
    for (const car of this.cars) {
      const distance = Math.hypot(x - car.state.x, z - car.state.z);
      if (Math.abs(car.state.y - y) < 1.1 && distance < range) {
        closest = car;
        range = distance;
      }
    }
    return closest;
  }

  collider(car: VehicleState, style: VehicleStyle = 'gt'): WorldCollider {
    const { height, width, length } = getVehicleDimensions(style);
    return { x: car.x, z: car.z, yaw: car.yaw, halfWidth: width * 0.5, halfDepth: length * 0.5,
      minY: car.y, maxY: car.y + height };
  }

  appendColliders(x: number, z: number, out: WorldCollider[], excluded?: VehicleState): void {
    for (const car of this.cars) {
      if (car.state !== excluded && Math.hypot(x - car.state.x, z - car.state.z) <= 24) {
        out.push(this.collider(car.state, car.style));
      }
    }
  }

  appendNearbyRoadVehicles(x: number, z: number, out: RoadVehicle[]): void {
    for (const { state, style } of this.cars) {
      if (Math.hypot(state.x - x, state.z - z) > 155) continue;
      const { width, length } = getVehicleDimensions(style);
      out.push({ x: state.x, y: state.y, z: state.z, yaw: state.yaw, speed: 0, width, length });
    }
  }

  park(car: LocalCar): void {
    car.rig.setCockpitView(false);
    this.group.add(car.rig.root);
    this.cars.push(car);
  }

  take(car: LocalCar): void {
    const index = this.cars.indexOf(car);
    if (index < 0) return;
    this.cars.splice(index, 1);
    this.group.remove(car.rig.root);
  }

  seed(x: number, y: number, z: number, obstaclesAt: (x: number, z: number) => WorldCollider[], frustum?: THREE.Frustum): void {
    for (let i=this.cars.length-1;i>=0;i--) {
      const car=this.cars[i];
      if (!car.generated || Math.hypot(car.state.x-x,car.state.z-z)<720) continue;
      this.group.remove(car.rig.root);
      car.rig.dispose();
      this.cars.splice(i,1);
    }
    const existing=this.cars.filter(car=>car.generated).length;
    if (existing>=22) return;
    // Bay centres sit between the 3.2 m stripe pairs in the V27 landside lot.
    const lot=AIRPORT_PARKING_CENTER;
    if (Math.hypot(x-lot.x,z-lot.z)<320) {
      const bays=[[-239.4,158],[-229.8,188],[-217,218],[-204.2,248],[-191.4,188],[-181.8,218]];
      for (const [lx,lz] of bays) {
        const p=airportToWorld(lx,.055,lz);
        const distance=Math.hypot(x-p.x,z-p.z);
        if (distance<28 || distance>305 || this.find(p.x,p.y,p.z,6)) continue;
        if (frustum?.containsPoint(this.viewPoint.set(p.x,p.y+.8,p.z))) continue;
        if (obstaclesAt(p.x,p.z).some(o=>(o.minY ?? -Infinity)<p.y+1.8 &&
          (o.maxY ?? Infinity)>p.y && pointInsideCollider(p.x,p.z,o,2.25))) continue;
        const style: VehicleStyle='streetSaloon';
        const yaw=airportHeadingToWorldYaw(0);
        const state=createInitialVehicleState(p.x,p.z,yaw);
        state.y=p.y;
        const rig=createCarModel(style);
        rig.root.position.set(p.x,p.y,p.z);
        rig.root.rotation.y=yaw;
        this.park({rig,state,style,generated:true});
        return;
      }
    }
    if (this.find(x,y,z,52)) return;
    const net = getRoadNetwork();
    const spots = net.segments.flatMap(segment => {
      if (segment.isBridge || segment.halfWidth < 3 || segment.edge.def.accessRole === 'track') return [];
      const distance = Math.hypot(x - (segment.ax + segment.bx) / 2, z - (segment.az + segment.bz) / 2);
      if (distance < (frustum?40:12) || distance > (frustum?135:55) || Math.abs((segment.ay + segment.by) / 2 - y) > 2.4) return [];
      const lo=segment.edge.samples[segment.segIndex].s;
      if (lo<24 || segment.edge.totalLength-lo<24) return [];
      const sample = net.sampleAt(segment.edge, (segment.edge.samples[segment.segIndex].s +
        segment.edge.samples[segment.segIndex + 1].s) / 2);
      return [{ sample, distance, width: segment.halfWidth }];
    }).sort((a, b) => a.distance - b.distance);

    const styles: VehicleStyle[] = frustum ? ['saloon'] : ['saloon','estate'];
    for (const { sample, width } of spots) {
      for (const side of [-1, 1]) {
        if (!styles.length) return;
        const offset = side * (width + 2.45);
        const px = sample.x + sample.rx * offset;
        const pz = sample.z + sample.rz * offset;
        if (this.find(px, sample.y, pz, 8)) continue;
        const ground = getDriveSurfaceHeight(px, pz, sample.y);
        if (frustum?.containsPoint(this.viewPoint.set(px,ground.height+.8,pz))) continue;
        if (ground.onRoad || ground.height < 1 || Math.abs(ground.height - sample.y) > 0.45) continue;
        if (obstaclesAt(px, pz).some(obstacle => pointInsideCollider(px, pz, obstacle, 2.45))) continue;
        const style = styles.shift()!;
        const yaw = Math.atan2(-sample.tx * side, -sample.tz * side);
        const state = createInitialVehicleState(px, pz, yaw);
        state.y = ground.height + 0.05;
        const rig = createCarModel(style);
        rig.root.position.set(px, state.y, pz);
        rig.root.rotation.y = yaw;
        this.park({ rig, state, style, generated:true });
      }
    }
  }

  updateVisibility(x: number, z: number): void {
    for (const { state, rig } of this.cars) {
      rig.root.visible = Math.hypot(state.x - x, state.z - z) < 402;
    }
  }

  reset(): void {
    for (const car of this.cars) car.rig.dispose();
    this.cars.length = 0;
    this.group.clear();
  }
}
