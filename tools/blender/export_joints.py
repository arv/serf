"""Write the game's re-proportioned bind pose to joints.json.

The positions are what japanFigures.ts `reproportion` makes of the pack rig,
in rig units, y up, +z the way the figure faces.
"""
import json, pathlib, re, struct

root = pathlib.Path(__file__).resolve().parents[2]
raw = (root / 'public/models/kaykit/Knight.glb').read_bytes()
size = struct.unpack('<I', raw[12:16])[0]
gltf = json.loads(raw[20:20 + size])
source = (root / 'src/render/japanRig.ts').read_text()
table = source[source.index('const BONES'):source.index('const PACK_HIPS')]
bones = {}
for quoted, bare, value in re.findall(r"(?:'([\w.]+)'|(\w+)):\s*(\[[^\]]*\]|[\d.]+)", table):
    bones[quoted or bare] = json.loads(value)

def mat(t, q):
    x, y, z, w = q
    return [[1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w), t[0]],
            [2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w), t[1]],
            [2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y), t[2]],
            [0, 0, 0, 1]]

def mul(a, b):
    return [[sum(a[i][k]*b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]

joints = {}
axes = {}
def walk(i, parent):
    node = gltf['nodes'][i]
    t = node.get('translation', [0, 0, 0])
    name = node.get('name', '')
    to = bones.get(name)
    if isinstance(to, list):
        t = to
    elif to is not None:
        length = sum(c*c for c in t) ** 0.5
        t = [c * to / length for c in t]
    world = mul(parent, mat(t, node.get('rotation', [0, 0, 0, 1])))
    if name.startswith('handslot'):
        # The prop frame: weapons are authored grip at the origin, up +y.
        for axis, key in enumerate(('x', 'y', 'z')):
            axes[f'{name}.{key}'] = [round(world[k][axis], 4) for k in range(3)]
    if 'mesh' not in node:
        joints[name] = [round(world[k][3], 4) for k in range(3)]
    for c in node.get('children', []):
        walk(c, world)

identity = mat([0, 0, 0], [0, 0, 0, 1])
for r in gltf['scenes'][0]['nodes']:
    walk(r, identity)
(pathlib.Path(__file__).parent / 'joints.json').write_text(json.dumps({'joints': joints, 'axes': axes}, indent=1) + '\n')
print(json.dumps(axes))
