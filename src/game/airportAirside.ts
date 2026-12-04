import type { AirportAircraft } from './airportFlight';
import type { AirportPoint } from './airportNavigation';
import type { AirportVisualObject } from './airportRenderer';

export interface AirportGroundAssets {
  instances: readonly {
    asset: string;
    position: AirportPoint;
    yaw: number;
    route?: readonly (readonly [number, number])[] | null;
    speed: number;
  }[];
}
type GroundVehicle = { id: string; asset: string; points: readonly (readonly [number, number])[];
  speed: number; segment: number; position: AirportPoint; yaw: number; pace: number };
const close = (a: AirportPoint,b: AirportPoint, radius: number) =>
  Math.abs(a[1]-b[1]) < 5 && Math.hypot(a[0]-b[0],a[2]-b[2]) < radius;
export class AirportAirside {
  private readonly services: GroundVehicle[];

  constructor(private readonly fleet: readonly AirportAircraft[], data: AirportGroundAssets) {
    this.services=data.instances.flatMap((item,index) => item.route && item.route.length>1 && item.speed>0
      ? [{ id:`airport service ${index}`,asset:item.asset,points:[...item.route,...item.route.slice(1,-1).reverse()],
          speed:item.speed,segment:0,position:item.position,yaw:item.yaw,pace:0 }]
      : []);
  }

  update(dt: number, focus: AirportPoint): void {
    for (const service of this.services) {
      const target=service.points[service.segment];
      const dx=target[0]-service.position[0],dz=target[1]-service.position[2],dist=Math.hypot(dx,dz);
      if (dist < .3) { service.segment=(service.segment+1)%service.points.length; continue; }
      if (close(service.position,focus,5.5) || this.fleet.some(a => !a.parked && close(service.position,a.p,24))) {
        service.pace=Math.max(0,service.pace-dt*5); continue;
      }
      service.pace=Math.min(service.speed,service.pace+1.5*dt);
      const frac=Math.min(1,dt*service.pace/dist);
      service.position=[service.position[0]+dx*frac,.025,service.position[2]+dz*frac];
      service.yaw=Math.atan2(dx,dz);
    }
  }

  visuals(): AirportVisualObject[] {
    return this.services.map(s=>({
      id:s.id,asset:s.asset,position:s.position,yaw:s.yaw,
    }));
  }
}
