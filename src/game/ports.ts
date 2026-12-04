import * as THREE from 'three';
import { HARBOR_FACILITIES } from './cityBlueprint';
import { getSignedIslandDistance } from './terrainBase';
import type { CityScenery } from './urbanParks';
import { isPortoReplacementArea } from './portoPlacement';
/** Cartographic port anchors share data with the map overlay and housing exclusions.
 * Boats and berths are low-cost static instances; drivable boats are not faked.
 */
export function buildPortFacilities():CityScenery {
  const group=new THREE.Group();group.name='v9 working harbour and marina infrastructure';
  const geometries:THREE.BufferGeometry[]=[],materials:THREE.Material[]=[];
  const geo=<T extends THREE.BufferGeometry>(g:T)=>{geometries.push(g);return g};
  const mat=<T extends THREE.Material>(m:T)=>{materials.push(m);return m};
  const pierMat=mat(new THREE.MeshStandardMaterial({color:0xb0a28b,roughness:0.9}));
  const yachtMat=mat(new THREE.MeshStandardMaterial({color:0xe6e9e5,roughness:0.48}));
  const sailMat=mat(new THREE.MeshStandardMaterial({color:0xfff4e6,roughness:0.75,side:THREE.DoubleSide}));
  const gantryMat=mat(new THREE.MeshStandardMaterial({color:0xcf692e,metalness:0.4,roughness:0.55}));
  const cargoMat=mat(new THREE.MeshStandardMaterial({color:0x52758a,roughness:0.85}));
  type Placement={x:number;z:number;yaw:number;w:number;d:number;h:number;y:number};
  const piers:Placement[]=[],hulls:Placement[]=[],masts:Placement[]=[],craneParts:Placement[]=[],containers:Placement[]=[];
  // Orientation follows the coastal shelf: the seaward direction has the most negative coast distance.
  for(const harbor of HARBOR_FACILITIES){
    if (isPortoReplacementArea(harbor.x, harbor.z, 125)) continue;
    let outward=0,best=Infinity;
    for(let k=0;k<16;k++){
      const angle=k*Math.PI/8;
      const d=getSignedIslandDistance(harbor.x+Math.cos(angle)*160,harbor.z+Math.sin(angle)*160);
      if(d<best){best=d;outward=angle}
    }
    const sx=Math.cos(outward),sz=Math.sin(outward),tx=-sz,tz=sx;
    const count=harbor.kind==='cargo'?8:Math.max(3,Math.ceil(harbor.berths/3));
    const spacing=Math.min(75,harbor.quayLength/(count+1));
    for(let i=0;i<count;i++){
      const along=(i-(count-1)/2)*spacing;
      const startX=harbor.x+tx*along,startZ=harbor.z+tz*along;
      const depth=harbor.kind==='cargo'?96:harbor.kind==='cruise'?88:harbor.kind==='fishing'?62:74;
      const x=startX+sx*depth*0.35,z=startZ+sz*depth*0.35;
      const yaw=Math.atan2(-sx,-sz);
      piers.push({x,z,yaw,w:harbor.kind==='cargo'?13:7,d:depth,h:1.2,y:1.4});
      if(harbor.kind==='cargo') {
        const gx=startX+sx*7,gz=startZ+sz*7;
        for(const side of [-1,1])craneParts.push({x:gx+tx*side*10,z:gz+tz*side*10,yaw:0,w:2.7,h:31,d:2.7,y:16.2});
        craneParts.push({x:gx+sx*12,z:gz+sz*12,yaw,w:28,h:3,d:53,y:32.5});
        for(let c=0;c<5;c++)containers.push({x:startX-sx*(15+c%2*14)+tx*((c-2)*8),z:startZ-sz*(15+c%2*14)+tz*((c-2)*8),yaw,w:12,h:3,d:5,y:3.8});
      } else {
        const boatCount=harbor.kind==='fishing'?2:3;
        for(let b=0;b<boatCount;b++){
          const side=b%2===0?-1:1;
          const bx=startX+sx*(22+b*15)+tx*side*15;
          const bz=startZ+sz*(22+b*15)+tz*side*15;
          hulls.push({x:bx,z:bz,yaw,w:harbor.kind==='cruise'?12:5.5,h:2.2,d:harbor.kind==='cruise'?39:15,y:1.0});
          if(harbor.kind!=='cruise')masts.push({x:bx,z:bz,yaw,w:2,h:15,d:2,y:9.0});
        }
      }
    }
  }
  const dummy=new THREE.Object3D();
  const batch=(items:Placement[],geometry:THREE.BufferGeometry,material:THREE.Material)=>{
    if(!items.length){geometry.dispose();return}
    const inst=new THREE.InstancedMesh(geo(geometry),material,items.length);
    items.forEach((p,i)=>{dummy.position.set(p.x,p.y,p.z);dummy.rotation.set(0,p.yaw,0);dummy.scale.set(p.w,p.h,p.d);dummy.updateMatrix();inst.setMatrixAt(i,dummy.matrix)});
    inst.instanceMatrix.needsUpdate=true;inst.computeBoundingSphere();inst.castShadow=true;group.add(inst);
  };
  batch(piers,new THREE.BoxGeometry(1,1,1),pierMat);
  batch(hulls,new THREE.BoxGeometry(1,1,1),yachtMat);
  batch(masts,new THREE.CylinderGeometry(0.3,0.5,1,6),sailMat);
  batch(craneParts,new THREE.BoxGeometry(1,1,1),gantryMat);
  batch(containers,new THREE.BoxGeometry(1,1,1),cargoMat);
  return {group,geometries,materials,dispose(){group.traverse(o=>{if((o as THREE.InstancedMesh).isInstancedMesh)(o as THREE.InstancedMesh).dispose()});geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());}};
}
