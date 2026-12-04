import { airportToWorld } from './airportV27Placement';
import { CITY_PARKS, HARBOR_FACILITIES } from './cityBlueprint';
import { getRoadNetwork, type BuiltRoadEdge } from './roadNetwork';
import monteRoads from './monteCarloMap.json';
import { MONTE_X, MONTE_Z } from './monteCarloPlacement';
import { isPortoReplacementArea } from './portoPlacement';
import { PORTO_CANAL, PORTO_DISTRICT_COORDINATES, PORTO_LAND_OUTLINE, PORTO_MAP_FOOTPRINTS,
  PORTO_PEDESTRIAN_PASSAGES, PORTO_WATER_OUTLINE } from './portoRoads';
import { populateChunk } from './worldPopulator';
import { ALL_LAND_POLYGONS, CITY_DISTRICTS, LAGUNA_ESMERALDA_POLYGON, RIVER_CENTERLINE, SECONDARY_WATERWAYS, VALLE_VERDE_RESERVOIR_POLYGON, type RoadEdgeDef } from './worldData';
import type { PoliceSearchArea } from './policeSearch';
import type { ActivityMarker } from './activitySystem';

/** World coordinates remain vector geometry; never enlarge a cached low-resolution map. */
const airportRunway = [-1250, 1250].map(localX => {
  const point = airportToWorld(localX, 0.02, -470);
  return [point.x, point.z] as const;
});

export interface MapViewport {
  width: number;
  height: number;
  centerX: number;
  centerZ: number;
  metresPerPixel: number;
}
export function mapWorldToScreen(x:number,z:number,v:MapViewport):[number,number] {
  return [v.width*0.5+(x-v.centerX)/v.metresPerPixel,v.height*0.5+(z-v.centerZ)/v.metresPerPixel];
}

export function drawPoliceSearchArea(ctx: CanvasRenderingContext2D, view: MapViewport,
  area: Readonly<PoliceSearchArea> | null): void {
  if (!area) return;
  const [x, y] = mapWorldToScreen(area.x, area.z, view);
  const radius = area.radius / view.metresPerPixel;
  if (x + radius < 0 || x - radius > view.width || y + radius < 0 || y - radius > view.height) return;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 176, 72, 0.23)';
  ctx.fill();
  ctx.strokeStyle = '#ffcb75';
  ctx.lineWidth = 1.6;
  if (radius >= 8) ctx.setLineDash([4, 3]);
  ctx.stroke();
  ctx.restore();
}

export function drawActivityMarkers(ctx: CanvasRenderingContext2D, view: MapViewport,
  markers: readonly ActivityMarker[], minimap = false): void {
  if (!markers.length) return;
  ctx.save();
  ctx.lineWidth = 1.75;
  ctx.strokeStyle = '#071828';
  for (const marker of markers) {
    let [x, y] = mapWorldToScreen(marker.x, marker.z, view);
    const isBusiness = marker.kind === 'business';
    const margin = 8;
    if (x < margin || x > view.width - margin || y < margin || y > view.height - margin) {
      if (!minimap || isBusiness) continue;
      const cx = view.width * 0.5, cy = view.height * 0.5;
      const keep = Math.min((cx - margin) / Math.abs(x - cx), (cy - margin) / Math.abs(y - cy));
      x = cx + (x - cx) * keep;
      y = cy + (y - cy) * keep;
    }
    ctx.fillStyle = isBusiness ? '#73e1aa' : marker.kind === 'delivery' ? '#67e8f9' : '#dfbbff';
    ctx.beginPath();
    if (isBusiness) {
      ctx.rect(x - 3.3, y - 3.3, 6.6, 6.6);
    } else {
      ctx.moveTo(x, y - 6);
      ctx.lineTo(x + 6, y);
      ctx.lineTo(x, y + 6);
      ctx.lineTo(x - 6, y);
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}
export interface CartographicRoadStyle { visible:boolean;color:string;width:number }
export function getCartographicRoadStyle(edge:Pick<RoadEdgeDef,'class'|'width'|'accessRole'|'atlasConnector'>,metresPerPixel:number):CartographicRoadStyle {
  const role=edge.accessRole??'primary';
  const priority=edge.class==='highway'||edge.class==='bridge'?0:edge.class==='arterial'||edge.class==='mountain'||(edge.atlasConnector&&metresPerPixel>3.5)?1:role==='primary'?2:role==='collector'?3:role==='lane'?4:5;
  const visible=priority<=1 || (metresPerPixel<=14&&priority<=2) || (metresPerPixel<=8&&priority<=3) || (metresPerPixel<=3.5&&priority<=4) || metresPerPixel<=2.2;
  const palette=['#ff7f71','#ffce7b','#e1be87','#c9ac85','#e3d2b6','#bca58d'];
  return {visible,color:edge.class==='bridge'?'#7bdbf3':palette[priority],width:Math.min(9,Math.max(priority<=1?1.5:0.8,edge.width/metresPerPixel))};
}
const bounds=new WeakMap<BuiltRoadEdge,{minX:number;maxX:number;minZ:number;maxZ:number}>();
function roadBounds(edge:BuiltRoadEdge) {
  let b=bounds.get(edge);if(b)return b;
  b={minX:Infinity,maxX:-Infinity,minZ:Infinity,maxZ:-Infinity};
  for(const p of edge.samples){b.minX=Math.min(b.minX,p.x);b.maxX=Math.max(b.maxX,p.x);b.minZ=Math.min(b.minZ,p.z);b.maxZ=Math.max(b.maxZ,p.z);}
  bounds.set(edge,b);return b;
}
function drawPolygon(ctx:CanvasRenderingContext2D,v:MapViewport,poly:readonly (readonly [number,number])[],fill:string,stroke?:string):void {
  if(poly.length<3)return;
  ctx.beginPath();
  for(let i=0;i<poly.length;i++){
    const [x,y]=mapWorldToScreen(poly[i][0],poly[i][1],v);
    if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
  }
  ctx.closePath();ctx.fillStyle=fill;ctx.fill();
  if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=1;ctx.stroke();}
}
function drawLine(ctx:CanvasRenderingContext2D,v:MapViewport,points:readonly (readonly [number,number])[],color:string,width:number):void {
  if(points.length<2)return;
  ctx.beginPath();let lastX=Infinity,lastY=Infinity;
  for(let i=0;i<points.length;i++){
    const [x,y]=mapWorldToScreen(points[i][0],points[i][1],v);
    if(i===0)ctx.moveTo(x,y);
    else if(i===points.length-1||Math.hypot(x-lastX,y-lastY)>=.75)ctx.lineTo(x,y);
    else continue;
    lastX=x;lastY=y;
  }
  ctx.strokeStyle=color;ctx.lineWidth=width;ctx.lineCap='round';ctx.lineJoin='round';ctx.stroke();
}
const MAX_BUILDING_TILES=48;
const buildingChunks=new Map<string,ReturnType<typeof populateChunk>['buildings']>();
/** Deterministic bounded LRU. The vector map keeps building geometry, never image bitmaps. */
export function getMapBuildingCacheStats():{loaded:number;capacity:number}{return {loaded:buildingChunks.size,capacity:MAX_BUILDING_TILES};}
export function resetMapBuildingCache():void{buildingChunks.clear();}
function mapTileBuildings(cx:number,cz:number):ReturnType<typeof populateChunk>['buildings']{
  const key=`${cx},${cz}`;
  const cached=buildingChunks.get(key);
  if(cached){buildingChunks.delete(key);buildingChunks.set(key,cached);return cached;}
  const buildings=populateChunk(cx,cz,1000).buildings;
  if(buildingChunks.size>=MAX_BUILDING_TILES){
    const first=buildingChunks.keys().next().value;
    if(first!==undefined)buildingChunks.delete(first);
  }
  buildingChunks.set(key,buildings);
  return buildings;
}
function drawBuildings(ctx:CanvasRenderingContext2D,v:MapViewport):boolean {
  if(v.metresPerPixel>2.3)return false;
  let newlyGenerated=0,morePending=false;
  const hx=v.width*v.metresPerPixel/2,hz=v.height*v.metresPerPixel/2;
  const minX=Math.floor((v.centerX-hx)/1000),maxX=Math.floor((v.centerX+hx)/1000);
  const minZ=Math.floor((v.centerZ-hz)/1000),maxZ=Math.floor((v.centerZ+hz)/1000);
  if((maxX-minX+1)*(maxZ-minZ+1)>30)return false;
  ctx.fillStyle='#e5cab0';ctx.strokeStyle='#816f61';ctx.lineWidth=.65;
  for(let cx=minX;cx<=maxX;cx++)for(let cz=minZ;cz<=maxZ;cz++){
    const key=`${cx},${cz}`;
    if(!buildingChunks.has(key)){
      if(newlyGenerated>=2){morePending=true;continue;}
      newlyGenerated++;
    }
    const buildings=mapTileBuildings(cx,cz);
    for(const b of buildings){
      if(Math.abs(b.x-v.centerX)>hx+60 || Math.abs(b.z-v.centerZ)>hz+60)continue;
      const [x,y]=mapWorldToScreen(b.x,b.z,v);
      ctx.save();ctx.translate(x,y);ctx.rotate(-b.yaw);
      ctx.beginPath();ctx.rect(-b.width/(2*v.metresPerPixel),-b.depth/(2*v.metresPerPixel),b.width/v.metresPerPixel,b.depth/v.metresPerPixel);
      ctx.fill();ctx.stroke();ctx.restore();
    }
  }
  ctx.beginPath();
  for (const footprint of PORTO_MAP_FOOTPRINTS) {
    if (footprint.maxX < v.centerX - hx || footprint.minX > v.centerX + hx ||
      footprint.maxZ < v.centerZ - hz || footprint.minZ > v.centerZ + hz) continue;
    footprint.polygon.forEach(([x, z], index) => {
      const [sx, sy] = mapWorldToScreen(x, z, v);
      if (index === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    });
    ctx.closePath();
  }
  ctx.fill();ctx.stroke();
  return morePending;
}
/** Draw only the visible level of the actual world road graph, in crisp canvas vector paths. */
export function drawVectorMap(ctx:CanvasRenderingContext2D,v:MapViewport,requestContinuation?:()=>void):void {
  const hx=v.width*v.metresPerPixel/2,hz=v.height*v.metresPerPixel/2;
  ctx.save();ctx.beginPath();ctx.rect(0,0,v.width,v.height);ctx.clip();
  ctx.fillStyle='#082b43';ctx.fillRect(0,0,v.width,v.height);
  for(const poly of ALL_LAND_POLYGONS)drawPolygon(ctx,v,poly,'#326b55','#71bdb5');
  for(const water of [VALLE_VERDE_RESERVOIR_POLYGON,LAGUNA_ESMERALDA_POLYGON])drawPolygon(ctx,v,water,'#167e9e','#80bccc');
  if(v.metresPerPixel<14){
    for(const d of CITY_DISTRICTS) if (d.id !== 'downtown' && d.id !== 'ciudad-vieja')
      drawPolygon(ctx,v,d.outline,'rgba(206,165,125,0.20)');
  }
  for(const p of CITY_PARKS){
    if(Math.abs(p.x-v.centerX)>hx+p.width||Math.abs(p.z-v.centerZ)>hz+p.depth)continue;
    drawPolygon(ctx,v,[[p.x-p.width/2,p.z-p.depth/2],[p.x+p.width/2,p.z-p.depth/2],[p.x+p.width/2,p.z+p.depth/2],[p.x-p.width/2,p.z+p.depth/2]],'#417f52');
  }
  drawLine(ctx,v,RIVER_CENTERLINE,'#5cc6e2',Math.max(1.3,18/v.metresPerPixel));
  for(const stream of SECONDARY_WATERWAYS)drawLine(ctx,v,stream,'#5cc6e2',Math.max(.8,5/v.metresPerPixel));
  drawPolygon(ctx,v,PORTO_WATER_OUTLINE,'#082b43');
  drawPolygon(ctx,v,PORTO_LAND_OUTLINE,'#537b64');
  drawLine(ctx,v,PORTO_CANAL,'#5cc6e2',Math.max(1, 18/v.metresPerPixel));
  drawLine(ctx, v, airportRunway, '#899cae', Math.min(12, Math.max(1, 45 / v.metresPerPixel)));
  for(const e of getRoadNetwork().edges){
    const style=getCartographicRoadStyle(e.def,v.metresPerPixel);if(!style.visible)continue;
    const b=roadBounds(e);
    if(b.maxX<v.centerX-hx-30||b.minX>v.centerX+hx+30||b.maxZ<v.centerZ-hz-30||b.minZ>v.centerZ+hz+30)continue;
    ctx.beginPath();let lastX=Infinity,lastY=Infinity;
    for(let i=0;i<e.samples.length;i++){
      const p=e.samples[i], [x,y]=mapWorldToScreen(p.x,p.z,v);
      if(i===0)ctx.moveTo(x,y);
      else if(i===e.samples.length-1||Math.hypot(x-lastX,y-lastY)>.6)ctx.lineTo(x,y);
      else continue;
      lastX=x;lastY=y;
    }
    ctx.strokeStyle=style.color;ctx.lineWidth=style.width;ctx.lineCap='round';ctx.lineJoin='round';ctx.stroke();
  }
  if (v.metresPerPixel < 12 && Math.abs(v.centerX-MONTE_X)<hx+2300 && Math.abs(v.centerZ-MONTE_Z)<hz+1000) {
    for (const road of monteRoads) {
      const [x,z]=road[0];
      if (Math.abs(MONTE_X-x-v.centerX)>hx+1200 || Math.abs(MONTE_Z-z-v.centerZ)>hz+1200) continue;
      drawLine(ctx,v,road.map(([a,b])=>[MONTE_X-a,MONTE_Z-b]),'#b4b5a4',Math.max(.7,4/v.metresPerPixel));
    }
  }
  for(const port of HARBOR_FACILITIES){
    if(isPortoReplacementArea(port.x,port.z))continue;
    if(Math.abs(port.x-v.centerX)>hx+40||Math.abs(port.z-v.centerZ)>hz+40)continue;
    const [x,y]=mapWorldToScreen(port.x,port.z,v);
    ctx.fillStyle='#58d1dc';ctx.fillRect(x-2,y-2,4,4);
  }
  if(v.metresPerPixel<5){
    for(const passage of PORTO_PEDESTRIAN_PASSAGES)drawLine(ctx,v,passage,'#eac894',.85);
  }
  const moreBuildings=drawBuildings(ctx,v);
  if(v.metresPerPixel>=1.9 && v.metresPerPixel<6){
    ctx.font='11px sans-serif';ctx.textAlign='center';ctx.fillStyle='#f3e7cc';
    for(const {name,point:[x,z]} of PORTO_DISTRICT_COORDINATES){
      if(Math.abs(x-v.centerX)>hx || Math.abs(z-v.centerZ)>hz)continue;
      const [sx,sy]=mapWorldToScreen(x,z,v);
      ctx.fillText(name==='OldTown'?'Old Town':name,sx,sy);
    }
  }
  ctx.restore();
  if(moreBuildings && requestContinuation)requestContinuation();
}
