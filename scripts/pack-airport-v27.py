"""Build bounded, byte-preserving render chunks from the local V27 production pack."""

from copy import deepcopy
from pathlib import Path
from collections import defaultdict
import hashlib
import json
import math
import os
import re
import struct
import sys


def read_glb(path):
    raw = path.read_bytes()
    magic, version, total, length, kind = struct.unpack_from('<5I', raw)
    assert magic == 0x46546C67 and version == 2 and total == len(raw) and kind == 0x4E4F534A
    meta = json.loads(raw[20:20 + length])
    assert len(meta['buffers']) == 1
    return meta, memoryview(raw)[28 + length:]


def save_nodes(source, bin_data, node_indices, path, images):
    """Copy only dependencies reachable from selected nodes, without re-encoding any accessor or image."""
    result = {'asset': deepcopy(source['asset']), 'scene': 0, 'scenes': [{'nodes': []}], 'buffers': [{}]}
    for key in ('extensionsUsed', 'extensionsRequired'):
        if key in source:
            result[key] = source[key]
    blob = bytearray()
    remap = defaultdict(dict)

    def copy(table, index):
        if index in remap[table]:
            return remap[table][index]
        collection = result.setdefault(table, [])
        new_index = len(collection)
        remap[table][index] = new_index
        value = deepcopy(source[table][index])
        collection.append(value)
        if table == 'nodes':
            assert 'children' not in value and 'skin' not in value
            value['mesh'] = copy('meshes', value['mesh'])
        if table == 'meshes':
            for part in value['primitives']:
                assert 'targets' not in part and 'extensions' not in part
                part['attributes'] = {name: copy('accessors', i) for name, i in part['attributes'].items()}
                if 'indices' in part:
                    part['indices'] = copy('accessors', part['indices'])
                if 'material' in part:
                    part['material'] = copy('materials', part['material'])
        if table == 'materials':
            def replace_texture_indices(record):
                for name, entry in record.items():
                    if isinstance(entry, dict):
                        if name.endswith('Texture') and 'index' in entry:
                            entry['index'] = copy('textures', entry['index'])
                        else:
                            replace_texture_indices(entry)
            replace_texture_indices(value)
        if table == 'textures':
            value['source'] = copy('images', value['source'])
            if 'sampler' in value:
                value['sampler'] = copy('samplers', value['sampler'])
        if table == 'accessors':
            assert 'sparse' not in value
            value['bufferView'] = copy('bufferViews', value['bufferView'])
        if table == 'images':
            view = source['bufferViews'][value.pop('bufferView')]
            start = view.get('byteOffset', 0)
            payload = bin_data[start:start + view['byteLength']]
            digest = hashlib.sha256(payload).hexdigest()
            extension = '.png' if value.pop('mimeType') == 'image/png' else '.jpg'
            image = images / (digest + extension)
            if not image.exists():
                image.parent.mkdir(parents=True, exist_ok=True)
                image.write_bytes(payload)
            value['name'] = digest
            value['uri'] = Path(os.path.relpath(image, path.parent)).as_posix()
        if table == 'bufferViews':
            assert value['buffer'] == 0
            offset = value.get('byteOffset', 0)
            blob.extend(b'\0' * (-len(blob) % 4))
            value['byteOffset'] = len(blob)
            blob.extend(bin_data[offset:offset + value['byteLength']])
        return new_index

    result['scenes'][0]['nodes'] = [copy('nodes', index) for index in node_indices]
    result['buffers'][0]['byteLength'] = len(blob)
    data = json.dumps(result, separators=(',', ':')).encode()
    data += b' ' * (-len(data) % 4)
    blob.extend(b'\0' * (-len(blob) % 4))
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('wb') as output:
        output.write(struct.pack('<5I', 0x46546C67, 2, 28 + len(data) + len(blob), len(data), 0x4E4F534A))
        output.write(data)
        output.write(struct.pack('<2I', len(blob), 0x004E4942))
        output.write(blob)


def node_center(meta, node):
    position = node.get('translation', [0, 0, 0])
    assert 'matrix' not in node and 'rotation' not in node and 'scale' not in node
    bounds = [meta['accessors'][p['attributes']['POSITION']] for p in meta['meshes'][node['mesh']]['primitives']]
    return [position[i] + (min(b['min'][i] for b in bounds) + max(b['max'][i] for b in bounds)) / 2 for i in (0, 2)]


def export_assets(root):
    manifest = json.loads((root / 'manifest.json').read_text())
    out = root / 'render'
    source, bin_data = read_glb(root / manifest['airport']['render'])
    groups = defaultdict(list)
    for i, node in enumerate(source['nodes']):
        if re.match(r'^(terrain(?:_ridges)?|landscape|scrub)_', node['name']):
            continue
        x, z = node_center(source, node)
        # Keep the building core and forecourt in finer spatial cells.
        cell = 240 if abs(x) < 620 and abs(z) < 240 else 450
        groups[(cell, math.floor(x / cell), math.floor(z / cell))].append(i)
    entries = []
    for (cell, x, z), indices in sorted(groups.items()):
        for start in range(0, len(indices), 45):
            file = f'static/{len(entries)}.glb'
            pack = indices[start:start + 45]
            save_nodes(source, bin_data, pack, out / file, out / "textures")
            entries.append({'file': file, 'x': (x + .5) * cell, 'z': (z + .5) * cell, 'nodes': len(pack)})
    for plane in manifest['aircraft']:
        for level in range(3):
            file = plane[f'lod{level}']
            data, binary = read_glb(root / file)
            save_nodes(data, binary, data['scenes'][data.get('scene', 0)]['nodes'], out / file, out / "textures")
    file = manifest['runtimeAssets']['file']
    data, binary = read_glb(root / file)
    save_nodes(data, binary, data['scenes'][data.get('scene', 0)]['nodes'], out / file, out / "textures")
    (out / 'tiles.json').write_text(json.dumps(entries, separators=(',', ':')))
    print(f'{len(entries)} static tiles, {sum(e["nodes"] for e in entries)} rendered source nodes')
    print(f'{sum(p.stat().st_size for p in out.rglob("*") if p.is_file()) / (1024 ** 2):.1f} MiB derived models and textures')


if __name__ == '__main__':
    export_assets(Path(sys.argv[1] if len(sys.argv) > 1 else 'public/airport-v27'))
