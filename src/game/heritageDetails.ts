import * as THREE from 'three';
import type { PlacedBuilding } from './worldPopulator';
import type { QualityPreset } from './chunkStreamer';
import { isInHeritageBenchmark } from './visualBenchmark';

export interface HeritageDetailAssets {
  box: THREE.BoxGeometry;
  cylinder: THREE.CylinderGeometry;
  materials: {
    stone: THREE.MeshStandardMaterial;
    iron: THREE.MeshStandardMaterial;
    wood: THREE.MeshStandardMaterial;
    clay: THREE.MeshStandardMaterial;
    foliage: THREE.MeshStandardMaterial;
    sign: THREE.MeshStandardMaterial;
  };
  dispose(): void;
}

/** Shared modular 3D geometry, not 1 mesh per architectural ornament. */
export function createHeritageDetailAssets(): HeritageDetailAssets {
  const box = new THREE.BoxGeometry(1, 1, 1);
  const cylinder = new THREE.CylinderGeometry(.5, .5, 1, 8);
  const materials = {
    stone: new THREE.MeshStandardMaterial({ color: 0xd8c3a6, roughness: .89 }),
    iron: new THREE.MeshStandardMaterial({ color: 0x35332f, roughness: .57, metalness: .53 }),
    wood: new THREE.MeshStandardMaterial({ color: 0x77513c, roughness: .8 }),
    clay: new THREE.MeshStandardMaterial({ color: 0xb05f47, roughness: .83 }),
    foliage: new THREE.MeshStandardMaterial({ color: 0x48673e, roughness: .96 }),
    sign: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .78, metalness: .05 }),
  };
  return { box, cylinder, materials, dispose() {
    box.dispose(); cylinder.dispose(); Object.values(materials).forEach(m => m.dispose());
  } };
}

type Category = keyof HeritageDetailAssets['materials'];
type Entry = { transform: THREE.Matrix4; color?: THREE.Color };

/** Three-dimensional details are intentionally confined to a measured 300m art
 * benchmark. Every part is a stable function of its house, never random per load.
 * All material/geometry assets are shared by the chunk streamer. */
export function buildHeritageBuildingDetails(
  buildings: readonly PlacedBuilding[],
  assets: HeritageDetailAssets,
  quality: QualityPreset,
): { group: THREE.Group; stats: { instances: number; drawCalls: number; buildings: number } } {
  const group = new THREE.Group();
  group.name = '300m historic hero facades (modular instanced meshes)';
  const layers: Record<Category, Entry[]> = {
    stone: [], iron: [], wood: [], clay: [], foliage: [], sign: [],
  };
  const dummy = new THREE.Object3D();
  let upgradedBuildings = 0;
  const add = (type:Category, b:PlacedBuilding, lx:number, ly:number, lz:number,
    sx:number, sy:number, sz:number, col?:THREE.Color, yawOffset=0) => {
    const cs = Math.cos(b.yaw), sn = Math.sin(b.yaw);
    dummy.position.set(b.x + lx*cs + lz*sn, b.y+ly, b.z-lx*sn+lz*cs);
    dummy.rotation.set(0,b.yaw+yawOffset,0);
    dummy.scale.set(sx,sy,sz);
    dummy.updateMatrix();
    layers[type].push({transform:dummy.matrix.clone(),color:col});
  };

  if (quality !== 'low') for (const b of buildings) {
    if (!isInHeritageBenchmark(b.x,b.z,5) || b.archetype === 'warehouse' || b.archetype === 'lighthouse') continue;
    const a=b.architecture;
    const levels=Math.max(1, Math.min(6,a?.floors??Math.floor(b.height/3.3)));
    const floorH=a?.floorHeight??3.35;
    const bays=Math.max(2,a?.windowBays??3);
    const bayStep=b.width*.83/bays;
    const front=b.depth*.5;
    upgradedBuildings++;
    // Hand-sized ground-floor base courses and alternating quoin stones.
    add('stone',b,0,.2,front+.035,b.width*.99,.32,.12);
    for (const side of [-1,1]) {
      const sideX=side*(b.width*.5-.20);
      add('clay',b,sideX,b.height*.5,front+.055,.14,b.height-.6,.11);
      // Each downpipe has an actual outlet elbow, not just a painted line.
      add('iron',b,sideX,b.height*.5,front+.24,.08,b.height-.8,.09);
      add('iron',b,sideX+side*.1,.30,front+.28,.22,.09,.12);
      for (let level=0;level<levels;level++) {
        for (let course=0;course<3;course++) {
          const ly=level*floorH+.54+course*.81;
          if(ly>b.height-.3)continue;
          add('stone',b,side*(b.width*.5-.05),ly,front+.085,.23,.33,.23);
        }
      }
    }
    // Split stone lintel and plinth profiles reveal the scale of masonry bays.
    for(let level=0;level<levels;level++) for(let bay=0;bay<bays;bay++) {
      const lx=((bay+.5)/bays-.5)*b.width*.83;
      const y=level*floorH+1.80;
      const windowW=Math.min(bayStep*.64,a?.windowWidth??1.45);
      const windowH=a?.windowHeight??1.7;
      if (level === 0 && Math.abs(lx-(a?.doorOffset??0))<bayStep*.45) continue;
      // Stone lintel with two real vertical reveals beside the dark glazing.
      add('stone',b,lx,y+windowH*.5+.13,front+.18,windowW+.42,.18,.29);
      for(const side of [-1,1]) {
        add('stone',b,lx+side*(windowW*.5+.12),y,front+.16,.13,windowH+.1,.22);
        // Timber louvres on each shutter: in Medium they are two large
        // distinct slats; high detail uses a denser six-slat arrangement.
        const slats=quality==='high'?6:2;
        for(let slat=0;slat<slats;slat++) {
          const oy=(slat-(slats-1)*.5)*(windowH*.86/slats);
          add('wood',b,lx+side*(windowW*.5+.2),y+oy,front+.29,.26,.045,.055);
        }
      }
      // Depth-separated mullions and crossbar produce readable window scale.
      add('iron',b,lx,y,front-.22,.042,windowH*.90,.05);
      add('iron',b,lx,y+.05,front-.22,windowW*.92,.044,.05);
      if (quality==='high' && (bay+level+b.colorIndex)%3===0) {
        // Colourful ceramic flower boxes with actual greenery rather than decals.
        const sy=y-windowH*.5-.28;
        add('clay',b,lx,sy,front+.38,windowW*.73,.20,.30);
        for(let plant=0;plant<3;plant++) {
          add('foliage',b,lx+(plant-1)*windowW*.24,sy+.21,front+.4,.24,.33,.24);
        }
      }
    }
    const balconyLevels=Math.min(Math.max(0,levels-1),a?.balconyFloors??1);
    const balconyBay=(a?.balconyBay??0)%bays;
    const balconyX=((balconyBay+.5)/bays-.5)*b.width*.83;
    for(let level=1;level<=balconyLevels;level++) {
      const y=level*floorH+.20;
      const width=Math.min(3.1,bayStep*.92);
      // The v10 single solid slab railing is replaced visually with open iron
      // balusters and a continuous upper rail. Existing balcony collisions stay unchanged.
      for(let i=0;i<=6;i++) {
        const lx=balconyX+(i/6-.5)*(width-.12);
        add('iron',b,lx,y+.64,front+.51,.052,.85,.055);
      }
      add('iron',b,balconyX,y+1.08,front+.52,width,.065,.09);
      add('iron',b,balconyX,y+.31,front+.53,width,.052,.08);
    }
    // Door studs / hinge / heavy hand-forged handle.
    const doorX=a?.doorOffset??0;
    add('wood',b,doorX,1.31,front+.26,.085,2.12,.10);
    add('iron',b,doorX+.48,1.35,front+.30,.075,.31,.11);
    for(let hinge=0;hinge<3;hinge++) add('iron',b,doorX-.85,.48+hinge*.8,front+.28,.17,.09,.09);
    // Eave shadows, ceramic roof ridge and shallow brick supports.
    add('stone',b,0,b.height-.26,front+.13,b.width*1.03,.22,.24);
    const roofStyle=a?.roofStyle??'gable';
    if(quality==='high' && roofStyle!=='terrace') {
      const roofRise=Math.max(2.2,b.width*(a?.character==='historic'?.19:.22));
      const ridgeY=b.height-.78+.52*roofRise+.08;
      const count=Math.max(4,Math.min(28,Math.floor(b.depth/.75)));
      for(let i=0;i<count;i++) {
        const rz=(i+.5)/count*b.depth-b.depth*.5;
        add('clay',b,0,ridgeY,rz,.25,.21,b.depth/count+.07);
      }
    }
    if(a?.hasAwning || b.colorIndex%5===0) {
      // External shop plaque - no copyrighted trade names / branding.
      const col = new THREE.Color([0x55746a,0x8c5945,0x9d814c,0x4e6674][b.colorIndex%4]);
      add('sign',b,doorX,3.20,front+.32,Math.min(3.6,bayStep*1.3),.48,.13,col);
    }
  }

  for(const kind of Object.keys(layers) as Category[]) {
    const items=layers[kind]; if(!items.length) continue;
    const mesh=new THREE.InstancedMesh(assets.box,assets.materials[kind],items.length);
    items.forEach((item,i)=>{
      mesh.setMatrixAt(i,item.transform);
      if(item.color)mesh.setColorAt(i,item.color);
    });
    mesh.instanceMatrix.needsUpdate=true;
    if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
    mesh.computeBoundingSphere();
    mesh.castShadow=quality==='high';
    mesh.receiveShadow=true;
    group.add(mesh);
  }
  return {group,stats:{instances:Object.values(layers).reduce((sum,arr)=>sum+arr.length,0),drawCalls:group.children.length,buildings:upgradedBuildings}};
}
