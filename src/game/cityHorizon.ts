import { getRoadParcelsForChunk, isParcelFootprintClear } from './parcelGenerator';
import { isUrbanFootpathClear } from './blockInfill';
import { makeMediterraneanBuilding } from './architectureStyles';
import { CITY_PARKS } from './cityBlueprint';
import { footprintsOverlap } from './urbanBlocks';
import { getCityDistrictAt, isInsideAirportBoundary, isReplacedCityDistrict } from './worldData';
import { isPortoReplacementArea } from './portoPlacement';
import { getSignedIslandDistance } from './terrainBase';
import { getTerrainHeight, getTerrainNormalApprox } from './terrain';

export interface DistantCityBuilding {x:number;y:number;z:number;yaw:number;width:number;depth:number;height:number;facadeColor:number;roofColor:number;roofStyle:string}
/** Distant representation of *the same* parcel seeds as detailed geometry.
 * Cheap one/two draw calls per occupied kilometre, no distant colliders.
 * The exact detailed renderer remains the source of near-player collisions.
 */
export function getDistantCityBuildingsForChunk(cx:number,cz:number):DistantCityBuilding[] {
  const result:DistantCityBuilding[]=[];
  for(const parcel of getRoadParcelsForChunk(cx,cz)){
    const district=getCityDistrictAt(parcel.x,parcel.z);
    if(!district || district.buildingType==='warehouse' || parcel.noise>district.density)continue;
    const spec=makeMediterraneanBuilding(parcel.id,district.id,district.buildingType);
    const x=parcel.x+parcel.nx*spec.depth*0.5;
    const z=parcel.z+parcel.nz*spec.depth*0.5;
    if (isPortoReplacementArea(x, z, Math.hypot(spec.width, spec.depth) / 2) || isReplacedCityDistrict(x, z)) continue;
    if(getSignedIslandDistance(x,z)<30 || isInsideAirportBoundary(x,z,65))continue;
    if(CITY_PARKS.some(p=>footprintsOverlap({x,z,yaw:parcel.yaw,width:spec.width,depth:spec.depth},
      {x:p.x,z:p.z,yaw:0,width:p.width,depth:p.depth},4)))continue;
    if(!isParcelFootprintClear(x,z,parcel.yaw,spec.width,spec.depth,2.25))continue;
    if(!isUrbanFootpathClear(x,z,parcel.yaw,spec.width,spec.depth,0.6))continue;
    const y=getTerrainHeight(x,z);
    if(y<3.2||y>380||getTerrainNormalApprox(x,z,3).slope>0.34)continue;
    result.push({x,y,z,yaw:parcel.yaw,width:spec.width,depth:spec.depth,height:spec.height,
      facadeColor:spec.facadeColor,roofColor:spec.roofColor,roofStyle:spec.roofStyle});
  }
  return result;
}
