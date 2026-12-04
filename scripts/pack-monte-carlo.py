"""Derive bounded Monte Carlo packs from the verified, extracted V19 source."""
import importlib.util
import json
import math
import mmap
from pathlib import Path
import struct
import sys
from collections import defaultdict

import numpy as np

module = importlib.util.spec_from_file_location('airport_pack', Path(__file__).with_name('pack-airport-v27.py'))
packer = importlib.util.module_from_spec(module)
module.loader.exec_module(packer)

source, output = map(Path, sys.argv[1:3])
output.mkdir(parents=True, exist_ok=True)

def glb(path):
    with path.open('rb') as file:
        mapped = mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ)
    size = struct.unpack_from('<I', mapped, 12)[0]
    return json.loads(mapped[20:20+size]), memoryview(mapped)[28+size:]

def write(path, data):
    path.write_text(json.dumps(data, separators=(',', ':')), encoding='utf-8')

def bounds(doc, node):
    parts = doc['meshes'][node['mesh']]['primitives']
    access = [doc['accessors'][p['attributes']['POSITION']] for p in parts]
    loc = node.get('translation', (0,0,0))
    scale = node.get('scale', (1,1,1))
    return [[min(a['min'][i] for a in access)*scale[i]+loc[i] for i in range(3)],
            [max(a['max'][i] for a in access)*scale[i]+loc[i] for i in range(3)]]

def urban(x,z):
    return -2200 <= x <= 1610 and -855 <= z <= 780

manifest = json.loads((source/'Integration_Manifest.json').read_text(encoding='utf8'))
metadata, binary = glb(source/manifest['assets']['static'])
for node in metadata['nodes']:
    if 'children' in node:
        assert not any(key in node for key in ('translation','rotation','scale','matrix'))
fleet, fleet_bin = glb(source/manifest['assets']['fleetPreview'])
boats = json.loads((source/manifest['assets']['boatManifest']).read_text(encoding='utf8'))
boat_by_id = {row['id']: row for row in boats}
assert len(boat_by_id) == len(boats) == len(fleet['nodes'])
assert all(node['translation'] == boat_by_id[node['extras']['object_id']]['translation'] for node in fleet['nodes'])
for row in boats:
    row['collisionHull'] = 'hulls/'+Path(row['collisionHull']).name
(output/'hulls').mkdir(exist_ok=True)
import shutil
for file in (source/'Marine/Hulls').glob('*.glb'):
    shutil.copyfile(file, output/'hulls'/file.name)
write(output/'marine.json', boats)
chunks = {}
for prefix, doc, payload in ([] if '--physics-only' in sys.argv else [('city',metadata,binary),('marine',fleet,fleet_bin)]):
    cells = defaultdict(list)
    for i, node in enumerate(doc['nodes']):
        category = node.get('extras',{}).get('category')
        if 'mesh' not in node or category in ('Terrain','Water'):
            continue
        lo, hi = bounds(doc,node)
        center = [(a+b)*.5 for a,b in zip(lo,hi)]
        if prefix == 'city' and not urban(center[0],center[2]):
            continue
        key = str(math.floor(center[0]/128))+'_'+str(math.floor(center[2]/128))
        tile = chunks.setdefault(key, {'x':(math.floor(center[0]/128)+.5)*128,'z':(math.floor(center[2]/128)+.5)*128,'packs':[],'coarse':[]})
        cells[key].append(i)
        if category in ('Building','Landmark','Tree','Palm','Vessel') and all(b-a>.12 for a,b in zip(lo,hi)):
            tile['coarse'].append([*[round(c,2) for c in center],*[round(b-a,2) for a,b in zip(lo,hi)],
                1 if category in ('Tree','Palm') else 2 if category == 'Vessel' else 0])
    for key, nodes in cells.items():
        # Limit both node creation and request size, including unique buffers for landmarks.
        part, cost, number = [], 0, 0
        def flush():
            name = f'blocks/{prefix}-{key}-{number}.glb'
            packer.save_nodes(doc,payload,part,output/name,output/'textures')
            chunks[key]['packs'].append(name)
        for i in nodes:
            node = doc['nodes'][i]
            estimate = sum(doc['bufferViews'][doc['accessors'][a]['bufferView']]['byteLength']
                           for q in doc['meshes'][node['mesh']]['primitives']
                           for a in [*q['attributes'].values(), *([q['indices']] if 'indices' in q else [])])
            if part and (cost+estimate>950000 or len(part)>=54):
                flush()
                part, cost, number = [], 0, number+1
            part.append(i)
            cost+=estimate
        if part: flush()
if chunks: write(output/'tiles.json', list(chunks.values()))

doc, data = glb(source/manifest['assets']['collision'])
def array(i, dim):
    a = doc['accessors'][i]
    v = doc['bufferViews'][a['bufferView']]
    dtype = {5126:'<f4',5125:'<u4',5123:'<u2',5121:'u1'}[a['componentType']]
    return np.frombuffer(data,dtype=dtype,count=a['count']*dim,offset=v.get('byteOffset',0)+a.get('byteOffset',0)).reshape(-1,dim)

def triangles(node):
    for part in doc['meshes'][node['mesh']]['primitives']:
        pos = array(part['attributes']['POSITION'],3)
        yield pos[array(part['indices'],1).reshape(-1,3)] if 'indices' in part else pos.reshape(-1,3,3)

# Height field is derived from the supplied physical terrain. Holes below sea level
# stay water. Imported road triangles remain separate to support overlapping levels.
x0,z0,step,nx,nz=-2440,-1100,5,865,431
height = np.full((nz,nx),-12,dtype=np.float32)
boxes, roads = [], []
for node in doc['nodes']:
    if 'mesh' not in node: continue
    extra=node['extras']; category=extra['category']; lo,hi=extra.get('bounds') or bounds(doc,node)
    if category=='terrain_unvalidated':
        for mesh in triangles(node):
            for a,b,c in mesh:
                ax,az=a[0],a[2]
                dx,dz=b[0]-ax,b[2]-az
                ex,ez=c[0]-ax,c[2]-az
                det=dx*ez-dz*ex
                if abs(det)<1e-8:continue
                ix,jx=max(0,math.ceil((min(ax,b[0],c[0])-x0)/step)),min(nx-1,math.floor((max(ax,b[0],c[0])-x0)/step))
                iz,jz=max(0,math.ceil((min(az,b[2],c[2])-z0)/step)),min(nz-1,math.floor((max(az,b[2],c[2])-z0)/step))
                if ix>jx or iz>jz:continue
                px=x0+np.arange(ix,jx+1)[None,:]*step-ax
                pz=z0+np.arange(iz,jz+1)[:,None]*step-az
                u=(px*ez-pz*ex)/det; v=(dx*pz-dz*px)/det
                within=(u>=-1e-5)&(v>=-1e-5)&(u+v<=1.00001)
                view=height[iz:jz+1,ix:jx+1]
                view[within]=np.maximum(view[within],(a[1]+u*(b[1]-a[1])+v*(c[1]-a[1]))[within])
    elif category=='road':
        roads.append([extra['id'],[np.round(mesh,4).reshape(-1,9).tolist() for mesh in triangles(node)]])
    elif category in ('building_structure','permanent_obstacle','trunk_approximation') and urban((lo[0]+hi[0])/2,(lo[2]+hi[2])/2):
        if min(hi[0]-lo[0],hi[2]-lo[2])>.18 and hi[1]-lo[1]>.5:
            boxes.append([category,*[round(x,3) for x in lo+hi]])
graph=json.loads((source/manifest['assets']['roads']).read_text(encoding='utf8'))
# Ease the ground below streets so the host terrain mesh does not cover their
# pavement between height samples. Leave elevated and underground levels alone.
natural=height.copy()
for road in graph['roads']:
    pad=min(15,max(8,road['widthM']*.5+8))
    for a,b in zip(road['centerline'],road['centerline'][1:]):
        ax,ay,az=a; bx,by,bz=b
        dx,dz=bx-ax,bz-az
        length2=dx*dx+dz*dz
        if length2<.001: continue
        ix=max(0,math.floor((min(ax,bx)-pad-x0)/step))
        jx=min(nx-1,math.ceil((max(ax,bx)+pad-x0)/step))
        iz=max(0,math.floor((min(az,bz)-pad-z0)/step))
        jz=min(nz-1,math.ceil((max(az,bz)+pad-z0)/step))
        if ix>jx or iz>jz: continue
        px=x0+np.arange(ix,jx+1)[None,:]*step-ax
        pz=z0+np.arange(iz,jz+1)[:,None]*step-az
        t=np.clip((px*dx+pz*dz)/length2,0,1)
        distance=np.hypot(px-t*dx,pz-t*dz)
        y=ay+(by-ay)*t
        orig=natural[iz:jz+1,ix:jx+1]
        view=height[iz:jz+1,ix:jx+1]
        weight=np.clip((pad-distance)/5,0,1)
        graded=orig+np.minimum(0,y-.28-orig)*weight
        valid=(orig>0)&(np.abs(y-orig)<4.5)
        view[valid]=np.minimum(view[valid],graded[valid])
height_cm=np.round(height*100).clip(-32768,32767).astype('<i2')
import base64
write(Path('src/game/monteCarloTerrain.json'),base64.b64encode(height_cm.tobytes()).decode('ascii'))
write(output/'physics.json',{'grid':[x0,z0,step,nx,nz],'boxes':boxes,'roads':roads,
    'names':{r['collisionObjectId']:r['name'] for r in graph['roads']}})
shutil.copyfile(source/manifest['assets']['roads'],output/'road-network.json')
map_roads=[]
for road in graph['roads']:
    points=road['centerline']
    selected=[points[0]]
    for p in points[1:-1]:
        if math.hypot(p[0]-selected[-1][0],p[2]-selected[-1][2])>=14:
            selected.append(p)
    selected.append(points[-1])
    map_roads.append([[round(p[0],1),round(p[2],1)] for p in selected])
write(Path('src/game/monteCarloMap.json'),map_roads)

for name in ['Metadata/Asset_Licences.txt','Metadata/PROVENANCE_V19.md','Integration_Manifest.json']:
    shutil.copyfile(source/name,output/Path(name).name)
print(sum(len(cell['packs']) for cell in chunks.values()),'packs;',len(chunks),'cells;',len(roads),'road strips;',len(boxes),'collision bounds;',len(boats),'vessels')


