import { kmToWorld } from './worldData';
import type { StreetBusiness } from './streetFrontage';
import { portoToWorld } from './portoPlacement';

/** A small driving activity with real world-space targets and progress. */
export interface DeliveryStop { id: string; label: string; x: number; z: number; y?: number }
export type DeliveryState = 'idle'|'active'|'complete';
const stop=(id:string,label:string,x:number,y:number):DeliveryStop=>{const [wx,wz]=kmToWorld(x,y);return {id,label,x:wx,z:wz}};
export const DELIVERY_ROUTE:readonly DeliveryStop[]=[
  { id: 'city-market', label: 'Collect parcel — Corso dei Cantieri', ...portoToWorld(-80, 9.5553, -95) },
  { id: 'old-town', label: 'Deliver to Porto Ventura Old Town', ...portoToWorld(-90, 0, 185) },
  stop('port-gates','Deliver to Seaport gates',14.4,7.45),
];
export class DeliveryActivity {
  private step=0;
  private state:DeliveryState='idle';
  private reward=0;
  private route = DELIVERY_ROUTE;
  private payout = 250;
  start(route = DELIVERY_ROUTE, payout = 250):void {
    if (!route.length) return;
    this.route = route;
    this.payout = payout;
    this.step=0;this.reward=0;this.state='active';
  }
  cancel():void{this.step=0;this.reward=0;this.state='idle'}
  update(x:number,z:number,speedKmh:number,radius=65,maxSpeed=25):boolean {
    if(this.state!=='active')return false;
    const target=this.route[this.step];
    if(Math.hypot(x-target.x,z-target.z)>radius||Math.abs(speedKmh)>maxSpeed)return false;
    this.step++;if(this.step>=this.route.length){this.reward=this.payout;this.state='complete'}
    return true;
  }
  status():{state:DeliveryState;completed:number;total:number;reward:number;target:DeliveryStop|null}{
    return {state:this.state,completed:this.step,total:this.route.length,reward:this.reward,
      target:this.state==='active'?this.route[this.step]:null};
  }
}

export interface ActivityMarker { x: number; z: number; label: string; kind: 'business' | 'delivery' | 'event' }
export interface ActivityHud {
  prompt: string;
  objective: string;
  notice: string;
  cash: number;
  markers: readonly ActivityMarker[];
}
export const INITIAL_ACTIVITY_HUD: ActivityHud = { prompt: '', objective: '', notice: '', cash: 100, markers: [] };

interface ActivityPlayer { x: number; y: number; z: number; onFoot: boolean; wanted: boolean; speedKmh: number }
export interface RoadsideEventPoint { x: number; y: number; z: number; yaw: number }
interface RoadsideEvent extends RoadsideEventPoint { kind: 'parcel' | 'aid'; remaining: number }
export const REPAIR_COST = 45;

function closeTo(player: ActivityPlayer, point: { x: number; y: number; z: number }, radius: number): boolean {
  return Math.abs(player.y - point.y) < 1.9 && Math.hypot(player.x - point.x, player.z - point.z) < radius;
}

/** Session state shared by the standalone and browser game. World queries stay in the engine. */
export class IslandActivities {
  private delivery = new DeliveryActivity();
  private cash = INITIAL_ACTIVITY_HUD.cash;
  private notice = '';
  private noticeTime = 0;
  private event: RoadsideEvent | null = null;
  private eventCountdown = 38;
  private eventNumber = 0;
  private drivingDistance = 0;
  private previousMarkers: readonly ActivityMarker[] = [];

  getEvent(): Readonly<RoadsideEvent> | null { return this.event; }

  update(dt: number, player: ActivityPlayer, findRoadsideSpot: () => RoadsideEventPoint | null): void {
    this.noticeTime -= dt;
    if (this.event) {
      this.event.remaining -= dt;
      if (this.event.remaining <= 0 || Math.hypot(player.x - this.event.x, player.z - this.event.z) > 360) {
        this.dismissEvent();
      }
      return;
    }
    this.eventCountdown -= dt;
    if (!player.onFoot && !player.wanted) this.drivingDistance += Math.abs(player.speedKmh) * dt / 3.6;
    if (this.eventCountdown > 0 || this.drivingDistance < 180 || player.onFoot || player.wanted ||
        player.speedKmh < 8 || player.speedKmh > 70 || this.delivery.status().state === 'active') return;
    const location = findRoadsideSpot();
    if (location) {
      this.event = { ...location, kind: this.eventNumber++ % 2 ? 'aid' : 'parcel', remaining: 95 };
    } else {
      this.eventCountdown = 7;
    }
  }

  private dismissEvent(): void {
    this.event = null;
    this.eventCountdown = 65;
    this.drivingDistance = 0;
  }

  private show(message: string): void {
    this.notice = message;
    this.noticeTime = 7;
  }

  cancelCurrent(): void {
    if (this.delivery.status().state === 'active') {
      this.delivery.cancel();
      this.show('Delivery cancelled');
    }
    if (this.event) this.dismissEvent();
  }

  private nearbyBusiness(player: ActivityPlayer, businesses: readonly StreetBusiness[]): StreetBusiness | undefined {
    return player.onFoot ? businesses.find(business => closeTo(player, business, 3.2)) : undefined;
  }

  private atDrop(player: ActivityPlayer, target: DeliveryStop | null): boolean {
    if (!target || player.onFoot || Math.abs(player.speedKmh) > 5) return false;
    if (target.y !== undefined && Math.abs(player.y - target.y) > 2.6) return false;
    return Math.hypot(player.x - target.x, player.z - target.z) <= 18;
  }

  interact(player: ActivityPlayer, businesses: readonly StreetBusiness[], repair: () => string | null,
    planRoute: (kind: 'market' | 'bakery' | 'parcel') => readonly DeliveryStop[]): void {
    if (player.wanted) return;
    const delivery = this.delivery.status();
    if (this.atDrop(player, delivery.target) && this.delivery.update(player.x, player.z, player.speedKmh, 18, 5)) {
      const result = this.delivery.status();
      if (result.state === 'complete') {
        this.cash += result.reward;
        this.show(`Delivery complete · +€${result.reward}`);
      } else {
        this.show('Parcel delivered. Continue to the next stop.');
      }
      return;
    }
    if (this.event && player.onFoot && closeTo(player, this.event, 3.2)) {
      if (this.event.kind === 'parcel') {
        const route = planRoute('parcel');
        if (!route.length) { this.show('No drop-off available'); return; }
        this.delivery.start(route, 90);
        this.show('Parcel collected. Deliver it to the marked stop.');
      } else {
        this.cash += 30;
        this.show('Roadside assistance called · +€30');
      }
      this.dismissEvent();
      return;
    }
    const business = this.nearbyBusiness(player, businesses);
    if (!business) return;
    if (business.kind === 'garage') {
      if (this.cash < REPAIR_COST) { this.show(`Repairs cost €${REPAIR_COST}`); return; }
      const reason = repair();
      if (reason) { this.show(reason); return; }
      this.cash -= REPAIR_COST;
      this.show(`Vehicle repaired · −€${REPAIR_COST}`);
      return;
    }
    if (delivery.state === 'active') { this.show('Finish your current delivery first'); return; }
    const route = planRoute(business.kind);
    if (!route.length) { this.show('No deliveries available here'); return; }
    this.delivery.start(route, business.kind === 'market' ? 180 : 110);
    if (this.event) this.dismissEvent();
    this.show(`Parcel collected from ${business.name}`);
  }

  hud(player: ActivityPlayer, businesses: readonly StreetBusiness[]): ActivityHud {
    const delivery = this.delivery.status();
    const business = this.nearbyBusiness(player, businesses);
    const event = this.event;
    const markers: ActivityMarker[] = businesses.map(shop => ({ x: shop.x, z: shop.z, label: shop.name, kind: 'business' }));
    if (event) markers.push({ x: event.x, z: event.z, label: 'Roadside request', kind: 'event' });
    if (delivery.target) markers.push({ ...delivery.target, kind: 'delivery' });
    let objective = '';
    if (delivery.target) {
      const distance = Math.round(Math.hypot(player.x - delivery.target.x, player.z - delivery.target.z));
      objective = `${delivery.target.label} · ${distance} m (${delivery.completed + 1}/${delivery.total})`;
    } else if (event) {
      objective = `Roadside request · ${Math.round(Math.hypot(player.x - event.x, player.z - event.z))} m`;
    }
    let prompt = '';
    if (!player.wanted) {
      if (this.atDrop(player, delivery.target)) prompt = 'E · Hand over parcel';
      else if (event && player.onFoot && closeTo(player, event, 3.2)) {
        prompt = event.kind === 'parcel' ? 'E · Help the courier' : 'E · Call roadside assistance';
      } else if (business) {
        prompt = business.kind === 'garage'
          ? `E · ${business.name} (repair €${REPAIR_COST})`
          : `E · ${business.name} (collect parcel)`;
      }
    }
    if (markers.length !== this.previousMarkers.length || markers.some((marker, index) => {
      const previous = this.previousMarkers[index];
      return marker.x !== previous.x || marker.z !== previous.z || marker.kind !== previous.kind || marker.label !== previous.label;
    })) this.previousMarkers = markers;
    return { prompt, objective, notice: this.noticeTime > 0 ? this.notice : '', cash: this.cash, markers: this.previousMarkers };
  }
}
