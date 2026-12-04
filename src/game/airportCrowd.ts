import type { AirportNavigation, AirportPoint } from './airportNavigation';
import type { AirportCheckpoint, AirportRuntimeObject } from './airportOperations';

export type AirportPassengerPaths = Record<string, readonly AirportPoint[]>;
interface Passenger {
  id: string;
  role: string;
  routes: readonly (readonly AirportPoint[])[];
  segment: number;
  waypoint: number;
  wait: number;
  position: AirportPoint;
  yaw: number;
  stride: number;
  airborne: boolean;
}

const roles = ['holiday','business','pilot','crew','security','handler','cleaner','engineer'];

/** A fixed-size airport crowd. Routes are supplied in local metres. */
export class AirportCrowd {
  private readonly passengers: Passenger[] = [];
  constructor(paths: AirportPassengerPaths, private readonly lanes: readonly AirportCheckpoint[],
    private readonly navigation: AirportNavigation,
    private readonly blocks: (p: AirportPoint, radius: number, height: number) => boolean) {
    for (let i=0;i<14;i++) {
      const lane = i % 2, index = Math.floor(i/2)%3;
      const keys = i < 8 ? [
        'entry'+lane,'check'+lane,'queue'+lane,'connection'+lane,'post'+lane,`gate${lane}_${1+index}`,
      ] : ['staff'+(i-8), 'shop'+((i-8)%4)];
      const routes = keys.map(key=>paths[key]).filter(path=>path?.length>1);
      // Keep staff on local loops instead of sending them through walls between separate posts.
      if (i>=8 && routes.length>1) routes.length=1;
      if (!routes.length) continue;
      const first = routes[0][0];
      this.passengers.push({id:`airport passenger ${i}`,role:roles[i%roles.length],routes,
        segment:0,waypoint:0,wait:2+i*3.1,position:first,yaw:0,stride:0,airborne:false});
    }
  }

  update(dt: number, player: AirportPoint | null): void {
    if (!player || Math.hypot(player[0],player[2]) > 310) return;
    for (const passenger of this.passengers) {
      if (passenger.wait > 0) { passenger.wait -= dt; continue; }
      const path = passenger.routes[passenger.segment];
      const point = path[passenger.waypoint];
      const dx=point[0]-passenger.position[0], dz=point[2]-passenger.position[2], distance=Math.hypot(dx,dz);
      if (distance < .10) {
        passenger.waypoint++;
        if (passenger.waypoint >= path.length) {
          passenger.segment++;
          passenger.waypoint=0;
          passenger.wait = passenger.segment===1 ? 5 : 1;
          if (passenger.segment===passenger.routes.length) {
            passenger.airborne=true;
            passenger.segment=0;
            passenger.position=passenger.routes[0][0];
            passenger.wait=28;
          }
        }
        continue;
      }
      // Checkpoint animation is player-owned. NPCs leave that lane free and
      // continue their route from its downstream queue when independently cleared.
      if (distance > 3 && this.lanes.some(l => Math.min(l.entry,l.exit) < passenger.position[2] &&
        l.entry + 2 > passenger.position[2] && l.occupant === 'player')) continue;
      if (distance > 3 && passenger.waypoint===0 && passenger.segment>1 &&
        (passenger.segment===3 || passenger.segment===4)) {
        passenger.position=point;
        passenger.wait=4;
        continue;
      }
      const step=Math.min(dt*1.55,distance);
      const x=passenger.position[0]+dx*step/distance, z=passenger.position[2]+dz*step/distance;
      const y=this.navigation.floorHeight(x,z,passenger.position[1],.4) ?? point[1];
      if (Math.abs(y-passenger.position[1])>.5 || this.navigation.blocked(x,z,y,.22,1.62) ||
        this.blocks([x,y,z],.22,1.62)) continue;
      passenger.position=[x,y,z];
      passenger.yaw=Math.atan2(dx,dz);
      passenger.stride+=step*6.5;
      passenger.airborne=false;
    }
  }

  visuals(): AirportRuntimeObject[] {
    const out: AirportRuntimeObject[]=[];
    for (const p of this.passengers) {
      if (p.airborne || (p.segment===0 && p.waypoint===0 && p.wait>0)) continue;
      out.push({id:p.id,asset:`person9_${p.role}_body`,position:p.position,yaw:p.yaw});
      for (const side of [-1,1]) {
        const x=p.position[0]+Math.cos(p.yaw)*side*.11, z=p.position[2]-Math.sin(p.yaw)*side*.11;
        const swing=Math.sin(p.stride)*side*.25;
        out.push({id:p.id+' leg '+side,asset:`person9_${p.role}_leg`,position:[x,p.position[1],z],yaw:p.yaw,pitch:swing});
        const shoulder=side*.265;
        out.push({id:p.id+' arm '+side,asset:`person9_${p.role}_arm`,
          position:[p.position[0]+Math.cos(p.yaw)*shoulder,p.position[1],p.position[2]-Math.sin(p.yaw)*shoulder],yaw:p.yaw,pitch:-swing});
      }
    }
    return out;
  }
}
