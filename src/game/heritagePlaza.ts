import * as THREE from 'three';
import { CIVIC_PLAZAS, isCivicGroundReserved } from './urbanPlazas';
import { getRoadNetwork } from './roadNetwork';
import { getTerrainHeight } from './terrain';

export type HeritageFurnitureKind='cafe'|'market'|'planter'|'bench'|'bicycle';
export interface HeritageFurnitureSite {kind:HeritageFurnitureKind; x:number; z:number; yaw:number}

/** All placements are on the protected piazza. They never spawn in drivable
 * corridors, fountain basin, or the middle of the access passage. */
export function getHeritageFurnitureSites(): HeritageFurnitureSite[] {
  const p=CIVIC_PLAZAS[0], net=getRoadNetwork();
  const sites:HeritageFurnitureSite[]=[];
  const propose=(kind:HeritageFurnitureKind,lx:number,lz:number,yaw=0)=>{
    const x=p.x+lx,z=p.z+lz;
    if(Math.hypot(lx,lz)<7 || (Math.abs(lx)<5 && lz>0))return;
    if(!isCivicGroundReserved(x,z) || net.isInsideRoadCorridor(x,z,2.0))return;
    sites.push({kind,x,z,yaw});
  };
  for(const x of [-15,-10,10,15]) for(const z of [-12,11]) propose('cafe',x,z,x<0?-.24:.24);
  for(const x of [-19,19]) for(const z of [-15,0,15]) propose('planter',x,z);
  for(const x of [-14,14]) for(const z of [-17,17]) propose('bench',x,z, z>0?0:Math.PI);
  for(const x of [-17,17]) propose('market',x,-5,x<0?-.1:.1);
  for(const x of [-19,19]) for(const z of [-7,7]) propose('bicycle',x,z,Math.PI*.5);
  return sites;
}

/** Local, copyrighted-asset-free architectural props. At most one draw call
 * per material/shape; no shadow-casting transparent billboards. */
export function buildHeritagePlaza(): {
  group:THREE.Group;
  dispose():void;
  stats:{sites:number;instances:number;drawCalls:number};
} {
  const group = new THREE.Group(); group.name='v11 300m heritage district cafe market and street props';
  const sites=getHeritageFurnitureSites();
  const geometries:THREE.BufferGeometry[]=[];
  const materials:THREE.Material[]=[];
  const geo=<T extends THREE.BufferGeometry>(g:T)=>{geometries.push(g);return g};
  const mat=<T extends THREE.Material>(m:T)=>{materials.push(m);return m};
  const box=geo(new THREE.BoxGeometry(1,1,1));
  const cylinder=geo(new THREE.CylinderGeometry(.5,.5,1,10));
  const canopy=geo(new THREE.ConeGeometry(1,1,10));
  const torus=geo(new THREE.TorusGeometry(.5,.07,5,12));
  const stone=mat(new THREE.MeshStandardMaterial({color:0xd7c4a5,roughness:.91}));
  const wood=mat(new THREE.MeshStandardMaterial({color:0x816245,roughness:.81}));
  const metal=mat(new THREE.MeshStandardMaterial({color:0x3d4546,roughness:.60,metalness:.45}));
  const fabric=mat(new THREE.MeshStandardMaterial({color:0xf1e5c9,roughness:.91,side:THREE.DoubleSide}));
  const ceramic=mat(new THREE.MeshStandardMaterial({color:0xa86149,roughness:.83}));
  const leaves=mat(new THREE.MeshStandardMaterial({color:0x52794d,roughness:.95}));
  const rubber=mat(new THREE.MeshStandardMaterial({color:0x292b28,roughness:.92}));
  type Bucket = 'stone'|'wood'|'metal'|'fabric'|'ceramic'|'leaves'|'rubber';
  type Shape = 'box'|'cylinder'|'canopy'|'torus';
  const matrices=new Map<string,THREE.Matrix4[]>();
  const dummy=new THREE.Object3D();
  const add=(shape:Shape,material:Bucket,x:number,y:number,z:number,w:number,h:number,d:number,yaw=0,rx=0)=>{
    dummy.position.set(x,y,z);dummy.rotation.set(rx,yaw,0);dummy.scale.set(w,h,d);dummy.updateMatrix();
    const key=`${shape}:${material}`;
    const arr=matrices.get(key)??[];arr.push(dummy.matrix.clone());matrices.set(key,arr);
  };
  for(const site of sites) {
    const {x,z,kind,yaw}=site;
    const y=getTerrainHeight(x,z)+.16;
    if(kind==='cafe') {
      add('cylinder','wood',x,y+.8,z,1.7,.16,1.7,yaw);
      for(const dx of [-.47,.47])for(const dz of [-.47,.47])
        add('box','metal',x+dx,y+.4,z+dz,.07,.8,.07);
      add('cylinder','metal',x,y+1.78,z,.09,2.0,.09);
      add('canopy','fabric',x,y+2.88,z,1.85,.56,1.85,yaw);
      for(const dx of [-1.35,1.35]){
        add('box','wood',x+dx,y+.55,z,.58,.13,.58,yaw);
        add('box','metal',x+dx,y+.28,z,.07,.54,.07,yaw);
      }
    } else if(kind==='market') {
      for(const dx of [-1.1,1.1])for(const dz of [-.65,.65])
        add('box','wood',x+dx,y+1.25,z+dz,.14,2.5,.14,yaw);
      add('box','fabric',x,y+2.65,z,2.8,.18,1.9,yaw);
      add('box','wood',x,y+1.0,z,2.65,.13,.7,yaw);
    } else if(kind==='planter') {
      add('cylinder','ceramic',x,y+.35,z,.85,.70,.85);
      add('canopy','leaves',x,y+1.03,z,.85,1.1,.85);
      add('cylinder','stone',x,y+.72,z,.92,.12,.92);
    } else if(kind==='bench') {
      add('box','wood',x,y+.56,z,1.9,.15,.66,yaw);
      add('box','wood',x,y+.95,z-.27,1.9,.75,.12,yaw);
      for(const dx of [-.72,.72])add('box','metal',x+dx,y+.29,z,.09,.58,.58,yaw);
    } else if(kind==='bicycle') {
      for(const dx of [-.58,.58])add('torus','rubber',x+dx,y+.54,z,1.05,1.05,1.05,yaw);
      add('box','metal',x,y+.68,z,1.0,.09,.11,yaw);
      add('box','metal',x-.03,y+.96,z,.11,.70,.10,yaw);
    }
  }
  const geometryByShape={box,cylinder,canopy,torus};
  const materialByKind={stone,wood,metal,fabric,ceramic,leaves,rubber};
  let instances=0;
  for(const [key,list] of matrices){
    const [shape,material]=key.split(':') as [Shape,Bucket];
    const inst=new THREE.InstancedMesh(geometryByShape[shape],materialByKind[material],list.length);
    list.forEach((m,i)=>inst.setMatrixAt(i,m));
    inst.instanceMatrix.needsUpdate=true;inst.computeBoundingSphere();
    inst.castShadow=true;inst.receiveShadow=true;group.add(inst);instances+=list.length;
  }
  return {group,stats:{sites:sites.length,instances,drawCalls:group.children.length},dispose(){
    group.traverse(o=>{if((o as THREE.InstancedMesh).isInstancedMesh)(o as THREE.InstancedMesh).dispose();});
    geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());
  }};
}
