"""Bake the supplied E46 into shared, indexed gameplay geometry; retain the source outside public."""
from pathlib import Path
import json,struct,sys,re,shutil,hashlib,io
from collections import defaultdict
import numpy as np
from PIL import Image

src=Path(sys.argv[1])
root=Path('public/assets/e46'); root.mkdir(parents=True,exist_ok=True)
master=Path('source-assets/vehicles')/src.name
master.parent.mkdir(parents=True,exist_ok=True)
if not master.exists(): shutil.copyfile(src,master)
assert hashlib.file_digest(src.open('rb'),'sha256').digest()==hashlib.file_digest(master.open('rb'),'sha256').digest()
raw=src.read_bytes(); jlen=struct.unpack_from('<I',raw,12)[0]
doc=json.loads(raw[20:20+jlen]); data=memoryview(raw)[28+jlen:]
def acc(i):
    a=doc['accessors'][i]; b=doc['bufferViews'][a['bufferView']]
    dims={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4}[a['type']]
    dtype=np.dtype({5126:'<f4',5123:'<u2',5125:'<u4',5121:'u1'}[a['componentType']])
    return np.ndarray((a['count'],dims),dtype=dtype,buffer=data,
        offset=b.get('byteOffset',0)+a.get('byteOffset',0),strides=(b.get('byteStride',dtype.itemsize*dims),dtype.itemsize))
groups = defaultdict(list)
cabin = defaultdict(list)
wheel_parts = defaultdict(list)
cabin_names = re.compile(
    r"dashboard|pillar|headliner|seat|upholstery|headrest|door card|door insert|wood trim|wood dash|door handle|"
    r"instrument|gauge tick|handbrake|console|gear knob|shifter|vent|carpet|pedal|footwell|bonnet|hood|mirror|"
    r"glovebox|radio|climate|window seal|windshield cowl|windshield base seal", re.I)
outside = re.compile(
    r'quarter|front wing|door skin|door glazing|wheel arch|rocker|bonnet|boot|roof crown|pillar|roof side rail|'
    r'windshield|bumper|intake|kidney|grille surround|headlamp|tail lamp|tail light|rear lamp|'
    r'turn signal amber reflector|projector lens|fog lens|mirror|undertray|underbody|number plate|roundel|'
    r'window seal|valance|side rubbing strip|door handle', re.I)
omit = re.compile(r'defroster|bulb|seam|lower hem|inside|interior|shield|housing mount', re.I)
rim = re.compile(r'^Tyre FL$|^Wheel barrel|^Rim flange|^Wheel hub|sculpted spoke face|rolled spoke edge|'
                 r'centre cap|roundel|hex bolt', re.I)
windscreen_frame = re.compile(r'sculpted a pillar|windshield cowl|windshield base seal|windshield ceramic frit',re.I)
cabin_preview = re.compile(r'headrest|front backrest|front cushion|seat shell|dashboard upper',re.I)
finer_body = re.compile(r'quarter|boot|windshield|lamp|pillar|bumper|door glazing|window seal|mirror',re.I)

def walk(index, shift, part='body', steering=False, axle=None, rendered_wheel=False):
    n = doc['nodes'][index]
    name = n.get('name','')
    assert not any(k in n for k in ('matrix','rotation','scale'))
    shift = shift + np.array(n.get('translation',[0,0,0]))
    if name in ('Door_L_front','Door_R_front'):
        part = name
    steering = steering or name == 'SteeringWheel'
    if name.startswith('Wheel_') and len(name) == 8:
        axle = shift
        rendered_wheel = name == 'Wheel_FL'
    exterior = axle is None and not steering and outside.search(name) and (
        not omit.search(name) or 'windshield' in name.lower())
    inside = axle is None and (steering or cabin_names.search(name) or windscreen_frame.search(name))
    wheel = rendered_wheel and rim.search(name)
    if 'mesh' in n and (exterior or inside or wheel):
        for primitive in doc['meshes'][n['mesh']]['primitives']:
            mat = primitive.get('material',0)
            attributes = primitive['attributes']
            pos = acc(attributes['POSITION']).copy() + (shift - axle if wheel else shift)
            normal = acc(attributes['NORMAL']).copy()
            pos[:,[0,2]] *= -1
            normal[:,[0,2]] *= -1
            uv = acc(attributes['TEXCOORD_0']).copy() if 'TEXCOORD_0' in attributes else np.zeros((len(pos),2))
            ind = acc(primitive['indices']).reshape(-1,3).copy() if 'indices' in primitive else np.arange(len(pos)).reshape(-1,3)
            piece = (pos.astype('f4'), uv.astype('f4'), normal.astype('f4'), ind)
            if exterior and not name.startswith('Rearview mirror'):
                groups[(part,mat)].append((piece, bool(finer_body.search(name))))
            if inside and mat not in (8,9,23,25):
                label = 'steering' if steering else 'needle' if index == 2661 else 'cabin'
                if windscreen_frame.search(name):
                    label = 'windscreen-frame'
                cabin[(label,mat)].append(piece)
                if cabin_preview.search(name) and mat in (14,17):
                    groups[('cabin-preview',14)].append((piece,False))
            if wheel:
                wheel_parts[('wheel',mat)].append(piece)
    for child in n.get('children',[]):
        walk(child,shift,part,steering,axle,rendered_wheel)

for i in doc['scenes'][doc['scene']]['nodes']:
    walk(i,np.zeros(3))

def clustered(parts,step,preserve_seams=False):
    bases = np.cumsum([0]+[len(p[0]) for p in parts[:-1]])
    pos = np.concatenate([p[0] for p in parts])
    uv = np.concatenate([p[1] for p in parts])
    normals = np.concatenate([p[2] for p in parts])
    ind = np.concatenate([p[3] + base for base,p in zip(bases,parts)])
    key = np.round(pos / step).astype(np.int32)
    # Preserve major normal and UV seams on close geometry.
    if preserve_seams:
        key = np.c_[key,np.round(normals * 3).astype(np.int32),np.round(uv * 12).astype(np.int32)]
    _, first, indices, sizes = np.unique(key, axis=0, return_index=True, return_inverse=True, return_counts=True)
    averaged_positions = np.zeros((len(first),3),dtype=np.float32)
    averaged_normals = np.zeros_like(averaged_positions)
    np.add.at(averaged_positions,indices,pos)
    np.add.at(averaged_normals,indices,normals)
    averaged_positions /= sizes[:,None]
    averaged_normals /= np.maximum(1e-8,np.linalg.norm(averaged_normals,axis=1))[:,None]
    ind = indices[ind]
    keep = (ind[:,0] != ind[:,1]) & (ind[:,0] != ind[:,2]) & (ind[:,1] != ind[:,2])
    ind = ind[keep]
    return averaged_positions,uv[first],averaged_normals,ind[np.unique(np.sort(ind,axis=1),axis=0,return_index=True)[1]]

def separate_pieces(pieces, preserve_seams=False):
    result = [clustered([piece],detail,preserve_seams) for piece,detail in pieces]
    offsets = np.cumsum([0]+[len(p[0]) for p in result[:-1]])
    return (*(np.concatenate([piece[i] for piece in result]) for i in range(3)),
            np.concatenate([piece[3] + offset for piece,offset in zip(result,offsets)]))

texture_index=doc['materials'][0]['pbrMetallicRoughness']['metallicRoughnessTexture']['index']
image=doc['images'][doc['textures'][texture_index]['source']]
view=doc['bufferViews'][image['bufferView']]
ext='png' if image['mimeType']=='image/png' else 'jpg'
(root/('paint-roughness.'+ext)).write_bytes(data[view.get('byteOffset',0):view.get('byteOffset',0)+view['byteLength']])

# Preserve hard trim on the player mesh. Combine distant materials and omit running gear,
# which the engine fits and animates independently.
categories={0:0,8:8,11:11,9:10,10:10,12:11,13:10}
for name,step in [('player',.033),('traffic-near',.105),('traffic-far',.19),('cabin',.022)]:
    packs = defaultdict(list)
    if name == 'cabin':
        packs.update(cabin)
    elif name == 'player':
        for key, pieces in groups.items():
            packs[key] = [(piece, .14 if key[0] == 'cabin-preview' else .020 if fine else step)
                          for piece,fine in pieces]
        for key,pieces in wheel_parts.items():
            packs[key] = [(piece,.031) for piece in pieces]
    else:
        for (part,mat),pieces in groups.items():
            if part != 'cabin-preview':
                packs[('body',categories.get(mat,1))].extend(piece for piece,_ in pieces)
    result={'asset':{'version':'2.0'},'scene':0,'scenes':[{'nodes':[]}],
      'nodes':[],'meshes':[],'materials':[],'buffers':[{}],'bufferViews':[],'accessors':[],
      'images':[{'uri':'paint-roughness.'+ext}],'textures':[{'source':0}]}
    blob=bytearray()
    def put(array,target,typ,component):
        blob.extend(bytes(-len(blob)%4))
        b=len(result['bufferViews']); result['bufferViews'].append({'buffer':0,'byteOffset':len(blob),'byteLength':array.nbytes,'target':target})
        blob.extend(array.tobytes()); i=len(result['accessors'])
        a={'bufferView':b,'componentType':component,'type':typ,'count':len(array)}
        if typ=='VEC3':a.update(min=array.min(axis=0).tolist(),max=array.max(axis=0).tolist())
        result['accessors'].append(a);return i
    count=0
    part_indices={}
    def add_texture(index):
        source=doc['textures'][index]['source']
        image=doc['images'][source]
        view=doc['bufferViews'][image['bufferView']]
        file=f'cabin-material-{source}.webp'
        if not any(row['uri']==file for row in result['images']):
            offset=view.get('byteOffset',0)
            with Image.open(io.BytesIO(data[offset:offset+view['byteLength']])) as texture:
                texture.thumbnail((1024,1024),Image.Resampling.LANCZOS)
                texture.save(root/file,format='WEBP',lossless=True)
            result['textures'].append({'source':len(result['images'])})
            result['images'].append({'uri':file})
        return next(i for i,row in enumerate(result['images']) if row['uri']==file)

    for (part,mat),parts in sorted(packs.items()):
        detail=step
        if name=='cabin':
            if mat in (19,20,26): detail=.002
            elif part == 'steering': detail=.006
            elif part == 'windscreen-frame': detail=.009
            elif mat in (17,18): detail=.013
        if name == 'player':
            pos,uv,norm,ind = separate_pieces(parts)
        elif name == 'cabin':
            pos,uv,norm,ind = separate_pieces([(piece,detail) for piece in parts],part == 'steering')
        else:
            pos,uv,norm,ind = clustered(parts,detail)
        if not len(ind):continue
        original = doc['materials'][mat]
        src_material = original['pbrMetallicRoughness']
        color = src_material.get('baseColorFactor',[.15,.15,.15,1])
        finish = {
            0: (.34,.34), 1: (.53,.13), 2: (.88,.02), 4: (.23,.72), 5: (.33,.51),
            8: (.21,.07), 9: (.24,.04), 10: (.28,.62), 11: (.26,.15), 12: (.32,.09),
            13: (.29,.12), 14: (.74,.01), 16: (.91,.0), 17: (.67,.01), 18: (.38,.03),
            22: (.52,.03), 28: (.80,.01), 29: (.68,.01), 30: (.17,.80),
        }
        roughness,metallic = finish.get(mat,(.52,.12))
        if mat == 0 and name != 'cabin': color = [1,1,1,1]
        if mat == 8:
            color = [.069,.120,.131,.47] if name == 'player' else [.040,.067,.087,1]
        if mat == 9 and name == 'player': color = [.63,.68,.74,.24]
        pbr = {'baseColorFactor':color,'roughnessFactor':roughness,'metallicFactor':metallic}
        material = {'name':'BMW paint' if mat == 0 else original['name'],'pbrMetallicRoughness':pbr}
        if mat == 0:
            pbr['metallicRoughnessTexture']={'index':0}
        if mat in (0,8,9,11,18) and name in ('player','cabin'):
            material['extensions'] = {'KHR_materials_clearcoat': {
                'clearcoatFactor': .74 if mat in (0,8) else .44,
                'clearcoatRoughnessFactor': .16 if mat in (0,8) else .24,
            }}
        if mat in (8,9) and name == 'player': material['alphaMode'] = 'BLEND'
        if mat == 11: material['emissiveFactor'] = [.22,.008,.004]
        if name == 'cabin':
            material['doubleSided']=original.get('doubleSided',False)
            for field in ('baseColorTexture','metallicRoughnessTexture'):
                if mat in (14,16,17,18,19,26) and field in src_material:
                    pbr[field]={'index':add_texture(src_material[field]['index'])}
            if mat in (19,20,26): material['emissiveFactor']=[.12,.049,.013]
        idx=len(result['materials']);result['materials'].append(material)
        attrs={t:put(np.asarray(arr,dtype='<f4'),34962,typ,5126) for t,arr,typ in
               [('POSITION',pos,'VEC3'),('NORMAL',norm,'VEC3'),('TEXCOORD_0',uv,'VEC2')]}
        small = len(pos) <= 65536
        indices = put(ind.astype('<u2' if small else '<u4').flatten(),34963,'SCALAR',5123 if small else 5125)
        if part not in part_indices:
            part_indices[part]=len(result['meshes'])
            result['scenes'][0]['nodes'].append(len(result['nodes']))
            result['nodes'].append({'name':part,'mesh':part_indices[part]})
            result['meshes'].append({'primitives':[]})
        result['meshes'][part_indices[part]]['primitives'].append({'attributes':attrs,'indices':indices,'material':idx})
        count+=len(ind)
    if name=='cabin':
        result['extensionsUsed']=['EXT_texture_webp']
        result['extensionsRequired']=['EXT_texture_webp']
        for texture in result['textures'][1:]:
            texture['extensions']={'EXT_texture_webp':{'source':texture.pop('source')}}
    if name in ('player','cabin'):
        result.setdefault('extensionsUsed',[]).append('KHR_materials_clearcoat')
    blob.extend(bytes(-len(blob)%4))
    result['buffers'][0]['byteLength']=len(blob)
    header=json.dumps(result,separators=(',',':')).encode()
    header+=b' '*(-len(header)%4)
    with (root/(name+'.glb')).open('wb') as f:
        f.write(struct.pack('<5I',0x46546c67,2,28+len(header)+len(blob),len(header),0x4e4f534a))
        f.write(header);f.write(struct.pack('<2I',len(blob),0x004e4942));f.write(blob)
    print(name,count,'triangles',len(result['materials']),'materials')


