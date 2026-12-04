import * as THREE from 'three';
import { CITY_PARKS } from './cityBlueprint';
import { isPortoReplacementArea } from './portoPlacement';
import { isReplacedCityDistrict } from './worldData';
import { getTerrainHeight } from './terrain';

export interface CityScenery { group: THREE.Group; geometries: THREE.BufferGeometry[]; materials: THREE.Material[]; dispose():void }
/** Parks are genuinely reserved geometry, not painted green scenery under buildings. */
export function buildCityParks():CityScenery {
  const group=new THREE.Group();group.name='v9 master-map city parks and squares';
  const geometries:THREE.BufferGeometry[]=[],materials:THREE.Material[]=[];
  const geo=<T extends THREE.BufferGeometry>(g:T)=>{geometries.push(g);return g};
  const mat=<T extends THREE.Material>(m:T)=>{materials.push(m);return m};
  const lawn=mat(new THREE.MeshStandardMaterial({color:0x63894b,roughness:1,side:THREE.DoubleSide}));
  const gravel=mat(new THREE.MeshStandardMaterial({color:0xc3b89a,roughness:0.95,side:THREE.DoubleSide}));
  const masonry=mat(new THREE.MeshStandardMaterial({color:0xe0d6bf,roughness:0.9}));
  const foliage=mat(new THREE.MeshStandardMaterial({color:0x366c37,roughness:1}));
  const bark=mat(new THREE.MeshStandardMaterial({color:0x765e42,roughness:1}));
  const seaGlass=mat(new THREE.MeshStandardMaterial({color:0x5aa9a9,roughness:0.24}));
  function ground(x:number,z:number,w:number,d:number,material:THREE.Material,lift:number):void {
    const verts:number[]=[],indices:number[]=[],n=7;
    for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){
      const px=x+(i/n-0.5)*w,pz=z+(j/n-0.5)*d;
      verts.push(px,getTerrainHeight(px,pz)+lift,pz);
    }
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const k=j*(n+1)+i;indices.push(k,k+n+1,k+1,k+1,k+n+1,k+n+2);
    }
    const g=geo(new THREE.BufferGeometry());g.setAttribute('position',new THREE.Float32BufferAttribute(verts,3));g.setIndex(indices);g.computeVertexNormals();
    const mesh=new THREE.Mesh(g,material);mesh.receiveShadow=true;group.add(mesh);
  }
  const trees:{x:number;y:number;z:number;size:number}[]=[];
  const benches:{x:number;y:number;z:number;yaw:number}[]=[];
  for(const park of CITY_PARKS) {
    if (isPortoReplacementArea(park.x, park.z, Math.hypot(park.width, park.depth) / 2) ||
      isReplacedCityDistrict(park.x, park.z)) continue;
    const plaza=park.kind==='plaza';
    ground(park.x,park.z,park.width,park.depth,plaza?gravel:lawn,0.13);
    if(!plaza){
      ground(park.x,park.z,park.width*0.85,4.0,gravel,0.21);
      ground(park.x,park.z,4.0,park.depth*0.85,gravel,0.22);
    }
    const columns=Math.max(3,Math.floor(park.width/35));
    const rows=Math.max(3,Math.floor(park.depth/32));
    for(let j=0;j<rows;j++)for(let i=0;i<columns;i++){
      if((i+j)%3===0||plaza)continue;
      const x=park.x+(i/(columns-1)-0.5)*park.width*0.80;
      const z=park.z+(j/(rows-1)-0.5)*park.depth*0.78;
      if(Math.abs(x-park.x)<8||Math.abs(z-park.z)<8)continue;
      trees.push({x,z,y:getTerrainHeight(x,z),size:0.8+((i*7+j*11)%6)*0.12});
    }
    for(const side of [-1,1])for(let i=0;i<3;i++){
      const x=park.x+(i-1)*park.width*0.23;
      const z=park.z+side*park.depth*0.32;
      benches.push({x,z,y:getTerrainHeight(x,z)+0.60,yaw:side===1?0:Math.PI});
    }
    if(plaza){
      const bowl=new THREE.Mesh(geo(new THREE.CylinderGeometry(3.8,4.3,0.9,18)),masonry);
      bowl.position.set(park.x,getTerrainHeight(park.x,park.z)+0.42,park.z);group.add(bowl);
      const water=new THREE.Mesh(geo(new THREE.CylinderGeometry(3.28,3.28,0.04,18)),seaGlass);
      water.position.set(park.x,getTerrainHeight(park.x,park.z)+0.90,park.z);group.add(water);
    }
  }
  const dummy=new THREE.Object3D();
  function makeBatch(g:THREE.BufferGeometry,m:THREE.Material,count:number,cb:(i:number)=>void):void {
    if(!count){g.dispose();return}const mesh=new THREE.InstancedMesh(geo(g),m,count);
    for(let i=0;i<count;i++){cb(i);dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix)}
    mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();mesh.castShadow=true;group.add(mesh);
  }
  makeBatch(new THREE.CylinderGeometry(1,1,1,5),bark,trees.length,i=>{
    const t=trees[i];dummy.position.set(t.x,t.y+2.5*t.size,t.z);dummy.scale.set(0.65*t.size,5*t.size,0.65*t.size);dummy.rotation.set(0,0,0);
  });
  makeBatch(new THREE.IcosahedronGeometry(1,1),foliage,trees.length,i=>{
    const t=trees[i];dummy.position.set(t.x,t.y+6*t.size,t.z);dummy.scale.set(3.1*t.size,3.2*t.size,3.1*t.size);dummy.rotation.set(0,0,0);
  });
  makeBatch(new THREE.BoxGeometry(1,1,1),masonry,benches.length,i=>{
    const b=benches[i];dummy.position.set(b.x,b.y,b.z);dummy.rotation.set(0,b.yaw,0);dummy.scale.set(2.0,0.25,0.75);
  });
  return {group,geometries,materials,dispose(){group.traverse(o=>{if((o as THREE.InstancedMesh).isInstancedMesh)(o as THREE.InstancedMesh).dispose()});geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());}};
}
