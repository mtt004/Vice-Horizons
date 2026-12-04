import { kmToWorld } from './worldData';
/** Cartographic anchors from the registered 20×20 km master-plan artwork.
 * Roads/housing are generated only inside already mapped city polygons.
 * The illustration is not a cadastral survey; these are planned civic exclusions.
 */
export interface CitySpace {
  id: string;
  label: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  kind: 'park' | 'garden' | 'plaza';
}
function space(id:string,label:string,kmX:number,kmY:number,width:number,depth:number,kind:CitySpace['kind']):CitySpace {
  const [x,z]=kmToWorld(kmX,kmY);
  return {id,label,x,z,width,depth,kind};
}
export const CITY_PARKS: readonly CitySpace[] = [
  space('parque-central','Parque Central',8.2,8.35,210,175,'park'),
  space('jardines-del-norte','Jardines del Norte',11.45,7.45,200,165,'park'),
  space('parque-del-puerto','Parque del Puerto',13.3,7.25,220,170,'park'),
  space('jardin-del-sol','Jardín del Sol',14.12,6.40,145,120,'garden'),
  space('plaza-de-la-ciudad','Plaza de la Ciudad',9.0,6.48,90,65,'plaza'),
  space('jardines-del-oeste','Jardines del Oeste',7.65,7.25,130,100,'garden'),
  space('plaza-las-arcadas','Plaza las Arcadas',10.15,5.48,90,65,'plaza'),
] as const;

export interface HarborFacility {
  id:string; label:string; kind:'cargo'|'cruise'|'marina'|'fishing';
  x:number;z:number; berths:number; quayLength:number; yaw:number;
}
function harbor(id:string,label:string,kind:HarborFacility['kind'],x:number,y:number,berths:number,quayLength:number,yaw=0):HarborFacility {
  const [wx,wz]=kmToWorld(x,y);
  return {id,label,kind,x:wx,z:wz,berths,quayLength,yaw};
}
export const HARBOR_FACILITIES: readonly HarborFacility[] = [
  harbor('seaport-container','Seaport Cargo Terminal','cargo',13.65,4.65,8,520,0.16),
  harbor('ciudad-cruise','Ciudad Vieja Cruise Quay','cruise',11.20,4.73,4,340,0),
  harbor('marina-del-sol','Marina del Sol','marina',6.95,4.70,26,320,-0.15),
  harbor('las-brisas-fishing','Las Brisas Fishing Harbour','fishing',16.25,14.95,10,130,0.4),
  harbor('cayo-azul-marina','Cayo Azul Marina','marina',18.08,11.55,12,150,-0.2),
] as const;
/** Non-road facilities reserve buildable land too, to keep city green and navigable. */
export function isInsideProtectedCitySpace(x:number,z:number,extra=0):boolean {
  return CITY_PARKS.some(p=>Math.abs(x-p.x)<p.width*0.5+extra && Math.abs(z-p.z)<p.depth*0.5+extra);
}
