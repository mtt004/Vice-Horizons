"""Trace illustrated island geometry from the 0..20 km reference grid.

Uses colour-seeded ocean segmentation, connected components, and mild contour
simplification. The original artwork is never modified. The generated polygons
are reviewed via preview image and tested against a reference land mask.
"""
from pathlib import Path
import re, json, base64
import cv2
import numpy as np
from PIL import Image
ROOT=Path(__file__).resolve().parent.parent
SOURCE=ROOT/'public/assets/aistudio/image_4c128539.png'
OUT=ROOT/'src/game/referenceCoast.ts'
GRID=(46,28,1241,1219)
im=np.array(Image.open(SOURCE).convert('RGB'))
h,s,v=cv2.split(cv2.cvtColor(im,cv2.COLOR_RGB2HSV))
# Ocean blue is strongly saturated and blue-leaning. Distinguish it from green
# forest, grey cliffs, pale buildings and the light-blue map roads.
sea=((h>=77)&(h<=122)&(s>65)) | ((im[:,:,2].astype(float)>im[:,:,1]*1.08)&(im[:,:,2].astype(float)>im[:,:,0]*1.28)&(s>50))
sea=np.uint8(sea)*255
sea=cv2.morphologyEx(sea,cv2.MORPH_CLOSE,np.ones((5,5),np.uint8))
N,labels,stats,_=cv2.connectedComponentsWithStats(sea,8)
sea=(labels==max(range(1,N),key=lambda i:stats[i,cv2.CC_STAT_AREA])).astype('uint8')*255
land=255-sea
# Printed non-geographic legend and header panels must not become beaches.
land[0:195,0:350]=0
land[0:342,1090:]=0
land[870:,0:257]=0
land[1040:,997:]=0
# Ocean beyond map frame cannot become land due to grid labels.
x0,y0,x1,y1=GRID
land=land[y0:y1+1,x0:x1+1]
land=cv2.morphologyEx(land,cv2.MORPH_OPEN,np.ones((3,3),np.uint8))
# Keep main landmass and three named southern islands; reject text specks.
n,lab,st,_=cv2.connectedComponentsWithStats(land,8)
components=sorted([i for i in range(1,n) if st[i,cv2.CC_STAT_AREA]>1700],key=lambda i:st[i,cv2.CC_STAT_AREA],reverse=True)
main=(lab==components[0]).astype('uint8')*255
# Fill internal holes (lakes and rivers remain independent terrain water systems).
def outer_contour(mask):
    contours,_=cv2.findContours(mask,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)
    return max(contours,key=cv2.contourArea)
def clean(mask):
    out=np.zeros_like(mask)
    cv2.drawContours(out,[outer_contour(mask)],-1,255,-1)
    return out
main=clean(main)
# Label and extract islands based on geographic locations in the printed image.
polys={'MAIN_ISLAND_POLYGON':main}
# Note: coordinate windows are image-grid-relative and not the game's polygons.
windows={'ISLA_CORAL_POLYGON':(170,955,370,1175),
         'ISLA_PALMERA_POLYGON':(425,990,735,1180),
         'ISLA_DEL_FARO_POLYGON':(760,1010,945,1167)}
for key,(xx0,yy0,xx1,yy1) in windows.items():
    candidates=[i for i in components[1:] if xx0 <= st[i,cv2.CC_STAT_LEFT]+st[i,cv2.CC_STAT_WIDTH]/2 <= xx1 and yy0<=st[i,cv2.CC_STAT_TOP]+st[i,cv2.CC_STAT_HEIGHT]/2<=yy1]
    if not candidates: raise RuntimeError('Cannot locate '+key+' among reference components')
    component=max(candidates,key=lambda i:st[i,cv2.CC_STAT_AREA]);polys[key]=clean(np.uint8(lab==component)*255)
# Build the reference land mask including the major offshore islands.
refmask=np.zeros_like(land)
for p in polys.values(): refmask=np.maximum(refmask,p)
# tiny islets (we do not enlarge them or connect them artificially)
for i in components[1:]:
    region=np.uint8(lab==i)*255
    if any(np.count_nonzero(region & p)>0 for p in list(polys.values())[1:]): continue
    # Preserve additional small islands only if they are away from title panels
    if st[i,cv2.CC_STAT_AREA] > 125:
        refmask=np.maximum(refmask,region)
# Precompute signed-distance fields: traced coast contains >1000 vertices, so
# checking every polygon edge for each terrain sample would be prohibitively slow.
# A 512x512 interpolated grid gives about 39m spacing and metre-level values.
width,height=(x1-x0),(y1-y0)
grid_size=512
sdf_lines=['/* Generated from source image by scripts/trace-reference-coast.py. */',
 '/* Two grids: mainland and mainland+islands, 512x512, signed distances (metres). */',
 'export const COAST_FIELD_SIZE=512;',
 'const decode = (base64:string):Int16Array => {',
 '  const chars=atob(base64); const values=new Int16Array(chars.length/2);',
 '  for(let i=0;i<values.length;i++){const n=chars.charCodeAt(2*i)|(chars.charCodeAt(2*i+1)<<8);values[i]=n>=32768?n-65536:n;}',
 '  return values;',
 '};']
for name,mask in [('MAINLAND_FIELD',main),('ALL_LAND_FIELD',refmask)]:
    dist_land=cv2.distanceTransform(mask,cv2.DIST_L2,5)
    dist_sea=cv2.distanceTransform(255-mask,cv2.DIST_L2,5)
    distance_m=(dist_land-dist_sea)*20_000/((width+height)/2)
    small=cv2.resize(distance_m,(grid_size,grid_size),interpolation=cv2.INTER_LINEAR)
    raw=np.clip(np.rint(small),-32760,32760).astype('<i2').tobytes()
    b64=base64.b64encode(raw).decode('ascii')
    sdf_lines.append(f'export const {name}=decode(')
    sdf_lines.append('  '+('\n  + '.join('"'+b64[i:i+100]+'"' for i in range(0,len(b64),100)))+');')
sdf_lines.extend(['export function sampleCoastDistance(x:number,z:number,field:Int16Array=ALL_LAND_FIELD):number{',
 ' const px=Math.min(511,Math.max(0,(x+10000)/20000*511));',
 ' const py=Math.min(511,Math.max(0,(z+10000)/20000*511));',
 ' const x0=Math.floor(px),z0=Math.floor(py),x1=Math.min(511,x0+1),z1=Math.min(511,z0+1);',
 ' const tx=px-x0,tz=py-z0;',
 ' const a=field[z0*512+x0]*(1-tx)+field[z0*512+x1]*tx;',
 ' const b=field[z1*512+x0]*(1-tx)+field[z1*512+x1]*tx;',
 ' return a*(1-tz)+b*tz;',
 '}'])
(ROOT/'src/game/coastDistanceGrid.ts').write_text('\n'.join(sdf_lines)+'\n')

# World km coordinates from exactly the same crop defined in worldData.ts
width,height=(x1-x0),(y1-y0)
def points(mask,epsilon=1.65):
    contour=outer_contour(mask)
    approx=cv2.approxPolyDP(contour,epsilon,True)[:,0,:]
    return [(round(px/width*20,5),round(20-py/height*20,5)) for px,py in approx]
res={key:points(mask,1.4 if key=='MAIN_ISLAND_POLYGON' else 1.25) for key,mask in polys.items()}
# Keep geometry oriented and entirely inside physical 0..20 km world.
for k,pts in res.items():
    assert len(pts)>=15 and all(0<=x<=20 and 0<=y<=20 for x,y in pts),(k,len(pts))
lines=['/* Generated from the original 1254x1254 island master-plan artwork. */',
       '/* Source grid in pixels: (46,28)–(1241,1219); no procedural coastline jitter. */',
       "import { kmToWorld, type Vec2 } from './worldData';"]
# Import cycles! Instead export normalized numbers, worldData maps them. The above is replaced.
lines=['/* Reference-derived coordinates, 0–20 km grid; see scripts/trace-reference-coast.py. */','export type CoastPoint = readonly [number, number];']
for k,pts in res.items():
    lines.append(f'export const REF_{k}: readonly CoastPoint[] = [')
    lines.extend(f'  [{x},{y}],' for x,y in pts)
    lines.append('];')
OUT.write_text('\n'.join(lines)+'\n')
# Compare against v6 original polygons from saved source (v7 copy before replacement).
original_points=json.loads((ROOT/'scripts/v6-coast-baseline.json').read_text())
def old_poly(key):
    if key != 'MAIN_ISLAND_POLYGON': raise ValueError(key)
    mask=np.zeros_like(land)
    cv2.fillPoly(mask,[np.array([[x/20*width,(20-y)/20*height] for x,y in original_points],dtype=np.int32)],255)
    return mask
before=old_poly('MAIN_ISLAND_POLYGON')
def metrics(pred,truth):
    intersection=np.count_nonzero((pred>0)&(truth>0));union=np.count_nonzero((pred>0)|(truth>0))
    return round(intersection/union,5)
simplified=np.zeros_like(main)
cv2.fillPoly(simplified,[np.array([[x/20*width,(20-y)/20*height] for x,y in res['MAIN_ISLAND_POLYGON']],dtype=np.int32)],255)
metrics_out={'mainland_v6_iou':metrics(before,main), 'mainland_v7_trace_iou':metrics(simplified,main),
  'vertex_counts':{k:len(v) for k,v in res.items()},'reference_image':str(SOURCE),
  'registration_grid':{'left':x0,'top':y0,'right':x1,'bottom':y1},
  'notes':'V7 trace IoU uses the same segmentation target used to derive its polygon; not independent human-labelled validation.'}
(ROOT/'V7_COAST_METRICS.json').write_text(json.dumps(metrics_out,indent=2))
# diagnostic image: compare old red polygon vs traced white line over real artwork
vis=im.copy()
coords=np.array([[x0+x/20*width,y0+(20-y)/20*height] for x,y in original_points],dtype=np.int32)
cv2.polylines(vis,[coords],True,(255,65,75),2)
for key,mask in polys.items():
    cc=outer_contour(mask)[:,0,:]; cc[:,0]+=x0;cc[:,1]+=y0
    cv2.polylines(vis,[cc],True,(255,252,125),1)
Image.fromarray(vis).save(ROOT/'V7_REFERENCE_TRACE_PREVIEW.png')
cv2.imwrite(str(ROOT/'V7_REFERENCE_MAIN_MASK.png'),main)
asset=ROOT/'public/assets/geo/reference-land-mask.png'
asset.parent.mkdir(parents=True,exist_ok=True)
cv2.imwrite(str(asset),refmask)
print(json.dumps(metrics_out,indent=2))
