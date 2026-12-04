import * as THREE from 'three';
import { getTerrainHeight } from './terrain';
import { getNaturalHeight } from './terrainBase';
import { getUrbanBlockFootpaths } from './blockInfill';
import type { CityScenery } from './urbanParks';
import { isPortoReplacementArea } from './portoPlacement';
import { isReplacedCityDistrict } from './worldData';
/** Map-authoritative paths through urban infill blocks. These are pedestrian
 * routes, deliberately not registered as driveable roads or vehicle lanes.
 */
export function buildUrbanFootpaths():CityScenery {
  const group=new THREE.Group();group.name='v9 connected courtyard pedestrian walkways';
  const geometries:THREE.BufferGeometry[]=[],materials:THREE.Material[]=[];
  const material=new THREE.MeshStandardMaterial({color:0xd4c4a5,side:THREE.DoubleSide,roughness:0.96});materials.push(material);
  const vertices:number[]=[],indices:number[]=[];
  for(const path of getUrbanBlockFootpaths()){
    const dx=path.bx-path.ax,dz=path.bz-path.az,len=Math.hypot(dx,dz);
    const nx=-dz/len,nz=dx/len,count=Math.max(2,Math.ceil(len/14));
    let prev=-1;
    for(let i=0;i<=count;i++){
      const t=i/count,px=path.ax+dx*t,pz=path.az+dz*t;
      if (isPortoReplacementArea(px, pz, path.width + 6) || isReplacedCityDistrict(px, pz)) {
        prev = -1;
        continue;
      }
      const current=vertices.length/3;
      for(const side of [-1,1]){
        const x=px+nx*path.width*0.5*side,z=pz+nz*path.width*0.5*side;
        // Most pedestrian paths are away from car roads: avoid thousands
        // of expensive full-road-network queries during first scene build.
        const y=path.id.endsWith('-access')?getTerrainHeight(x,z):getNaturalHeight(x,z);
        vertices.push(x,y+0.17,z);
      }
      if(prev>=0)indices.push(prev,prev+2,prev+1,prev+1,prev+2,prev+3);
      prev=current;
    }
  }
  if(vertices.length){
    const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    geometry.setIndex(indices);geometry.computeVertexNormals();geometries.push(geometry);
    const mesh=new THREE.Mesh(geometry,material);mesh.receiveShadow=true;group.add(mesh);
  }
  return {group,geometries,materials,dispose(){geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose())}};
}
