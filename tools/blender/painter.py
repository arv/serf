"""Low-poly figures with painted textures, in the manner of the early 3D
strategy games: a few thousand triangles, and nearly all the detail, light
and shadow painted into one small atlas.

A figure is a list of `Part`s. Each is lofted from rings of points, carries
its own skin weights, and has a `paint` function that colours its texels
from where they sit on the body. This module packs the parts into the atlas,
paints them, lights the paint, and writes the model the game loads.

All points are in the game's rig space (see samurai.py).
"""

import math

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

import samurai as S

SIZE = 1024
# A player's colour for previews, dyed as japanModels.ts does it.
SEAT_PREVIEW, DYE_LIFT = 0x008454, 2.6
# Team-coloured parts are painted this grey; the game multiplies the seat's
# colour, lifted, into it (japanModels.ts).
TEAM_GREY = 0xA6A6A6


class Part:
    def __init__(self, name, paint, density=1.0, ao_floor=0.42,
                 weapon=False):
        self.name = name
        # What the figure holds: its own mesh, in the weapon slot's frame
        # (grip at the origin, up +y), shaded apart from the body.
        self.weapon = weapon
        self.paint = paint
        self.density = density
        self.ao_floor = ao_floor
        self.verts, self.weights = [], []
        self.faces, self.uvs, self.team = [], [], []
        # Per face, the share of the rectangle's width its u runs across:
        # (start, width). `uvs` stay each loft's own, which is what the
        # paint reads.
        self.cells = []
        self.size = [0.01, 0.01]

    def vert(self, p, weights):
        self.verts.append(Vector(p))
        self.weights.append(weights)
        return len(self.verts) - 1

    def normal(self, face):
        """Newell's method: good for the warped quads a loft makes."""
        n = Vector((0, 0, 0))
        for a, b in zip(face, face[1:] + face[:1]):
            p, q = self.verts[a], self.verts[b]
            n += Vector(((p.y - q.y) * (p.z + q.z),
                         (p.z - q.z) * (p.x + q.x),
                         (p.x - q.x) * (p.y + q.y)))
        return n

    def face(self, ids, uv, team=False, out=None):
        """Add a face, wound so that it looks along `out`."""
        ids, uv = list(ids), list(uv)
        if out is not None and self.normal(ids).dot(Vector(out)) < 0:
            ids.reverse()
            uv.reverse()
        self.faces.append(ids)
        self.uvs.append(uv)
        self.team.append(team)
        self.cells.append((0.0, 1.0))


def mean(points):
    return sum(points, Vector((0, 0, 0))) / len(points)


def columns(part, lofts):
    """Several lofts in one part, each with a column of its rectangle to
    itself, so no two paint over each other. `lofts` holds the arguments of
    `loft` after the part, as (rings, weight, keywords)."""
    spans, widths, heights = [], [], []
    for rings, weight, keywords in lofts:
        start = len(part.faces)
        part.size = [0.0, 0.0]
        loft(part, rings, weight, **keywords)
        spans.append((start, len(part.faces)))
        widths.append(part.size[0])
        heights.append(part.size[1])
    total = sum(widths)
    at = 0.0
    for (start, stop), width in zip(spans, widths):
        for i in range(start, stop):
            part.cells[i] = (at / total, width / total)
        at += width
    part.size = [total, max(heights)]


def loft(part, rings, weight, closed=True, team=None, out=None):
    """Skin a run of rings. A ring of one point is a pole. `weight` takes a
    point to its bone weights; `team(i, j)` marks faces the seat dyes."""
    rings = [[Vector(p) for p in r] for r in rings]
    n = max(len(r) for r in rings)
    cols = n if closed else n - 1
    steps = [0.0]
    for a, b in zip(rings, rings[1:]):
        count = max(len(a), len(b))
        steps.append(steps[-1] + sum(
            (b[j % len(b)] - a[j % len(a)]).length for j in range(count)) / count)
    total = steps[-1] or 1.0
    v = [s / total for s in steps]
    ids = [[part.vert(p, weight(p)) for p in r] for r in rings]
    around = 0.0
    for r in rings:
        if len(r) > 1:
            edges = zip(r, r[1:] + (r[:1] if closed else []))
            around = max(around, sum((b - a).length for a, b in edges))
    part.size = [max(part.size[0], around), part.size[1] + total]
    for i in range(len(rings) - 1):
        a, b = ids[i], ids[i + 1]
        core = (mean(rings[i]) + mean(rings[i + 1])) / 2
        for j in range(cols):
            k = (j + 1) % n
            u0, u1, um = j / cols, (j + 1) / cols, (j + 0.5) / cols
            if len(a) == 1:
                face = [a[0], b[k], b[j]]
                uv = [(um, v[i]), (u1, v[i + 1]), (u0, v[i + 1])]
            elif len(b) == 1:
                face = [a[j], a[k], b[0]]
                uv = [(u0, v[i]), (u1, v[i]), (um, v[i + 1])]
            else:
                face = [a[j], a[k], b[k], b[j]]
                uv = [(u0, v[i]), (u1, v[i]), (u1, v[i + 1]), (u0, v[i + 1])]
            middle = mean([part.verts[x] for x in face])
            way = out(middle, i, j) if out else middle - core
            part.face(face, uv, bool(team and team(i, j)), way)


# --- Paint helpers, all over arrays of texels --------------------------

def rgb(hexcolor):
    return np.array([(hexcolor >> 16) & 255, (hexcolor >> 8) & 255,
                     hexcolor & 255], dtype=np.float64) / 255


def ramp(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def fill(n, hexcolor):
    return np.tile(rgb(hexcolor), (n, 1))


def dyed(base, team, shade=1.0):
    """Where a face takes the seat's colour, swap the paint for the grey the
    game dyes, keeping `shade` for its painted detail."""
    grey = rgb(TEAM_GREY) * np.broadcast_to(shade, len(base))[:, None]
    return np.where(team[:, None], grey, base)


def over(base, hexcolor, mask):
    """Lay a colour over `base` as far as `mask` says."""
    return base + (rgb(hexcolor) - base) * np.clip(mask, 0, 1)[:, None]


def tint(base, gain, mask=None):
    """Multiply `base` by `gain`, in full where the mask is 1."""
    k = 1 + (gain - 1) * (1 if mask is None else np.clip(mask, 0, 1))
    return base * np.asarray(k)[..., None]


def band(x, lo, hi, soft=0.004):
    soft = max(soft, 0.5 * texel[0])
    return ramp(lo - soft, lo + soft, x) * (1 - ramp(hi - soft, hi + soft, x))


# The size of a texel on the part being painted, in rig units. An edge
# softer than this can't be drawn, only stair-stepped.
texel = [0.0]


def line(distance, width, soft=0.002):
    soft = max(soft, 0.7 * texel[0])
    return 1 - ramp(width - soft, width + soft, distance)


def segment(x, y, a, b):
    """Distance in a plane from each (x, y) to the segment a-b."""
    ax, ay = a
    dx, dy = b[0] - ax, b[1] - ay
    t = np.clip(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy), 0, 1)
    return np.hypot(x - ax - t * dx, y - ay - t * dy)


def curve(x, y, points):
    return np.min([segment(x, y, a, b)
                   for a, b in zip(points, points[1:])], axis=0)


def noise(p, scale, seed=0):
    """Smooth value noise in 0..1; `scale` is cells per unit, per axis."""
    q = p * np.asarray(scale, dtype=np.float64)
    cell = np.floor(q).astype(np.int64)
    f = q - cell
    f = f * f * (3 - 2 * f)

    def corner(dx, dy, dz):
        h = ((cell[:, 0] + dx) * 374761393 + (cell[:, 1] + dy) * 668265263
             + (cell[:, 2] + dz) * 1440662083 + seed * 1274126177)
        h &= 0xFFFFFFFF
        h = ((h ^ (h >> 13)) * 1103515245) & 0xFFFFFFFF
        return ((h ^ (h >> 16)) & 0xFFFF) / 65535.0

    def mix(a, b, t):
        return a + (b - a) * t

    x0 = mix(corner(0, 0, 0), corner(1, 0, 0), f[:, 0])
    x1 = mix(corner(0, 1, 0), corner(1, 1, 0), f[:, 0])
    x2 = mix(corner(0, 0, 1), corner(1, 0, 1), f[:, 0])
    x3 = mix(corner(0, 1, 1), corner(1, 1, 1), f[:, 0])
    return mix(mix(x0, x1, f[:, 1]), mix(x2, x3, f[:, 1]), f[:, 2])


# --- Atlas -------------------------------------------------------------

PAD = 3


def pack(parts):
    """Shelf-pack one rectangle per part, as large as they will all go."""
    scale = 700.0
    while True:
        sizes = []
        for i, part in enumerate(parts):
            k = scale * part.density
            sizes.append((max(8, math.ceil(part.size[0] * k)) + 2 * PAD,
                          max(8, math.ceil(part.size[1] * k)) + 2 * PAD, i))
        x = y = shelf = 0
        rects = [None] * len(parts)
        for w, h, i in sorted(sizes, key=lambda s: (-s[1], -s[0])):
            w = min(w, SIZE)
            if x + w > SIZE:
                x, y, shelf = 0, y + shelf, 0
            rects[i] = (x + PAD, y + PAD, w - 2 * PAD, h - 2 * PAD)
            x, shelf = x + w, max(shelf, h)
        if y + shelf <= SIZE:
            print(f'ATLAS {scale:.0f} texels per unit, {(y + shelf) / SIZE:.0%} used')
            return rects, scale
        scale *= 0.97


def atlas_uv(rect, uv, cell):
    x, y, w, h = rect
    u = cell[0] + uv[0] * cell[1]
    return ((x + u * w) / SIZE, (y + uv[1] * h) / SIZE)


def smooth_normals(part):
    normals = [Vector((0, 0, 0)) for _ in part.verts]
    for face in part.faces:
        n = part.normal(face)
        for i in face:
            normals[i] += n
    return [n.normalized() for n in normals]


def rasterize(parts, rects):
    """For every covered texel: its part, point, normal, local uv and team."""
    owner = np.full((SIZE, SIZE), -1, dtype=np.int32)
    point = np.zeros((SIZE, SIZE, 3))
    normal = np.zeros((SIZE, SIZE, 3))
    local = np.zeros((SIZE, SIZE, 2))
    team = np.zeros((SIZE, SIZE), dtype=bool)
    # Texels just outside a triangle are taken too, but never from one that
    # really covers them.
    inside = np.zeros((SIZE, SIZE), dtype=bool)
    for index, (part, rect) in enumerate(zip(parts, rects)):
        smooth = smooth_normals(part)
        for face, uv, cell, dye in zip(part.faces, part.uvs, part.cells,
                                       part.team):
            for k in range(1, len(face) - 1):
                corners = (0, k, k + 1)
                at = np.array([atlas_uv(rect, uv[c], cell)
                               for c in corners]) * SIZE
                (x0, y0), (x1, y1), (x2, y2) = at
                area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
                if abs(area) < 1e-9:
                    continue
                left, low = np.floor(at.min(axis=0) - 1).astype(int)
                right, high = np.ceil(at.max(axis=0) + 1).astype(int)
                left, low = max(left, 0), max(low, 0)
                right, high = min(right, SIZE - 1), min(high, SIZE - 1)
                gx, gy = np.meshgrid(np.arange(left, right + 1) + 0.5,
                                     np.arange(low, high + 1) + 0.5)
                b1 = ((gx - x0) * (y2 - y0) - (x2 - x0) * (gy - y0)) / area
                b2 = ((x1 - x0) * (gy - y0) - (gx - x0) * (y1 - y0)) / area
                b0 = 1 - b1 - b2
                worst = np.minimum(np.minimum(b0, b1), b2)
                ix, iy = (gx - 0.5).astype(int), (gy - 0.5).astype(int)
                solid = worst >= -1e-6
                near = (worst >= -0.25) & ~inside[iy, ix]
                take = solid | near
                if not take.any():
                    continue
                ix, iy = ix[take], iy[take]
                bary = np.stack([b0[take], b1[take], b2[take]], axis=1)
                bary = np.clip(bary, 0, 1)
                bary /= bary.sum(axis=1, keepdims=True)
                ids = [face[c] for c in corners]
                point[iy, ix] = bary @ np.array([part.verts[i] for i in ids])
                normal[iy, ix] = bary @ np.array([smooth[i] for i in ids])
                local[iy, ix] = bary @ np.array([uv[c] for c in corners])
                owner[iy, ix] = index
                team[iy, ix] = dye
                inside[iy, ix] |= solid[take]
    normal /= np.maximum(np.linalg.norm(normal, axis=2, keepdims=True), 1e-9)
    return owner, point, normal, local, team


def occlusion(parts, points, normals, reach=0.2, rays=14):
    """How open each texel is to the sky around it, 0..1."""
    verts, tris = [], []
    for part in parts:
        base = len(verts)
        verts += part.verts
        for face in part.faces:
            for k in range(1, len(face) - 1):
                tris.append((base + face[0], base + face[k], base + face[k + 1]))
    tree = BVHTree.FromPolygons(verts, tris)
    golden = math.pi * (3 - math.sqrt(5))
    fan = []
    for i in range(rays):
        r = math.sqrt((i + 0.5) / rays)
        fan.append((r * math.cos(i * golden), r * math.sin(i * golden),
                    math.sqrt(1 - r * r)))
    open_sky = np.ones(len(points))
    for t, (p, n) in enumerate(zip(points.tolist(), normals.tolist())):
        n = Vector(n)
        side = n.orthogonal().normalized()
        up = n.cross(side)
        origin = Vector(p) + n * 0.006
        shut = 0.0
        for x, y, z in fan:
            hit = tree.ray_cast(origin, side * x + up * y + n * z, reach)
            if hit[0] is not None:
                shut += 1 - 0.55 * hit[3] / reach
        open_sky[t] = 1 - shut / rays
    return open_sky


# The painter's light: high, in front, a little to his left.
LIGHT = np.array([0.38, 0.78, 0.50]) / np.linalg.norm([0.38, 0.78, 0.50])
SHADOW = np.array([0.50, 0.47, 0.60])
LIT = np.array([1.24, 1.17, 1.03])


def light(base, p, n, open_sky, floor, height):
    """Paint the light in: warm where it falls, cool where it does not.
    `height` is how far up the body each texel stands."""
    facing = ramp(-0.55, 0.92, n @ LIGHT)[:, None]
    colour = base * (SHADOW + (LIT - SHADOW) * facing)
    shade = floor + (1 - floor) * np.clip(open_sky, 0, 1) ** 1.5
    colour = colour * shade[:, None] + (1 - shade)[:, None] * [0.015, 0.01, 0.035]
    # Darker toward the feet, so the head and shoulders read first.
    colour *= (0.76 + 0.28 * ramp(0.15, 1.85, height))[:, None]
    # Brush work: long upright strokes under a finer grain.
    brush = (noise(p, (62, 17, 62), 1) - 0.5) * 0.20
    grain = (noise(p, (150, 150, 150), 2) - 0.5) * 0.10
    colour *= (1 + brush + grain)[:, None]
    return np.clip((colour - 0.36) * 1.10 + 0.37, 0, 1)


def paint(parts, rects, scale):
    owner, point, normal, local, team = rasterize(parts, rects)
    covered = owner >= 0
    # Occlusion is soft: one reading serves each block of four texels.
    rows, cols = np.nonzero(covered)
    block = (owner[rows, cols].astype(np.int64) * SIZE * SIZE
             + (rows // 2) * SIZE + cols // 2)
    _, first, back = np.unique(block, return_index=True, return_inverse=True)
    some = (rows[first], cols[first])
    held = np.array([part.weapon for part in parts])
    reading = np.ones(len(first))
    # The body and what it holds are drawn in different frames, so neither
    # may shade the other.
    for which in (False, True):
        pick = held[owner[some]] == which
        if pick.any():
            group = [part for part in parts if part.weapon == which]
            reading[pick] = occlusion(group, point[some][pick],
                                      normal[some][pick])
    sky = np.ones((SIZE, SIZE))
    sky[rows, cols] = reading[back]
    image = np.zeros((SIZE, SIZE, 3))
    for index, part in enumerate(parts):
        here = owner == index
        if not here.any():
            continue
        texels = {'p': point[here], 'n': normal[here], 'u': local[here][:, 0],
                  'v': local[here][:, 1], 'team': team[here]}
        texel[0] = 1 / (scale * part.density)
        up = texels['p'][:, 1]
        if part.weapon:
            up = np.full(len(up), 1.6)
        image[here] = light(part.paint(texels), texels['p'], texels['n'],
                            sky[here], part.ao_floor, up)
    # Bleed outward, so mipmaps never pull in the empty atlas.
    for _ in range(8):
        for axis, step in ((0, 1), (0, -1), (1, 1), (1, -1)):
            from_there = np.roll(covered, step, axis) & ~covered
            image[from_there] = np.roll(image, step, axis)[from_there]
            covered |= from_there
    return image


# --- Blender -----------------------------------------------------------

def atlas_image(name, pixels):
    img = bpy.data.images.new(name, SIZE, SIZE, alpha=True)
    rgba = np.ones((SIZE, SIZE, 4), dtype=np.float32)
    rgba[..., :3] = pixels
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    return img


def game_material(name, image):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    surface = nt.nodes['Principled BSDF']
    texture = nt.nodes.new('ShaderNodeTexImage')
    texture.image = image
    nt.links.new(texture.outputs[0], surface.inputs['Base Color'])
    surface.inputs['Roughness'].default_value = 1.0
    surface.inputs['Metallic'].default_value = 0.0
    # Hems, sleeves and the hat's edge are seen from both sides.
    m.use_backface_culling = False
    return m


def mesh_object(name, parts, rects, materials):
    verts, faces, uvs, slots, weights = [], [], [], [], []
    for part, rect in zip(parts, rects):
        base = len(verts)
        verts += [S.P(v) for v in part.verts]
        weights += part.weights
        for face, uv, cell, dye in zip(part.faces, part.uvs, part.cells,
                                       part.team):
            faces.append([base + i for i in face])
            uvs += [atlas_uv(rect, c, cell) for c in uv]
            slots.append(1 if dye else 0)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    for m in materials:
        mesh.materials.append(m)
    mesh.polygons.foreach_set('material_index', slots)
    mesh.polygons.foreach_set('use_smooth', [True] * len(faces))
    layer = mesh.uv_layers.new(name='atlas')
    layer.data.foreach_set('uv', [c for uv in uvs for c in uv])
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    groups = {}
    for i, w in enumerate(weights):
        if not w:
            continue
        total = sum(w.values())
        for bone, amount in w.items():
            if amount / total <= 0.001:
                continue
            if bone not in groups:
                groups[bone] = obj.vertex_groups.new(name=bone)
            groups[bone].add([i], amount / total, 'REPLACE')
    return obj


def make(name, parts):
    """A blank file holding the painted figure:
    (body, what it holds or None, atlas image)."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rects, scale = pack(parts)
    image = atlas_image(name, paint(parts, rects, scale))
    materials = [game_material(name, image), game_material(f'{name}_team', image)]
    meshes = []
    for which, label in ((False, 'body'), (True, 'weapon')):
        group = [(part, rect) for part, rect in zip(parts, rects)
                 if part.weapon == which]
        meshes.append(mesh_object(label, *map(list, zip(*group)), materials)
                      if group else None)
    return meshes[0], meshes[1], image


def triangles(obj):
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def export(name, parts):
    """Write public/models/japan/NAME.glb: a `body`, the `far` the game asks
    for, and the skeleton both are bound to by bone name. `far` is the same
    mesh: the whole figure is light enough for a crowd, and thinning one by
    machine tears its paint."""
    body, weapon, _ = make(name, parts)
    distant = body.copy()
    distant.name = 'far'
    bpy.context.collection.objects.link(distant)
    arm_data = bpy.data.armatures.new('rig')
    rig = bpy.data.objects.new('rig', arm_data)
    bpy.context.collection.objects.link(rig)
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    for bone_name in sorted({g.name for o in (body, distant)
                             for g in o.vertex_groups}):
        bone = arm_data.edit_bones.new(bone_name)
        bone.head = S.P(S.J[bone_name])
        bone.tail = bone.head + Vector((0, 0, 0.05))
    bpy.ops.object.mode_set(mode='OBJECT')
    for o in (body, distant):
        o.parent = rig
        o.modifiers.new('rig', 'ARMATURE').object = rig
    bpy.ops.object.select_all(action='DESELECT')
    for o in (rig, body, distant, *([weapon] if weapon else [])):
        o.select_set(True)
    target = S.ROOT / f'public/models/japan/{name}.glb'
    bpy.ops.export_scene.gltf(
        filepath=str(target), export_format='GLB', export_yup=True,
        export_skins=True, export_animations=False,
        export_image_format='JPEG', export_image_quality=92,
        use_selection=True)
    print(f'EXPORTED {name} near={triangles(body)} far={triangles(distant)} '
          f'bytes={target.stat().st_size}')


def preview(out, name, parts, pose):
    """Render the paint as it is, unlit, from four sides and the head close
    up, and save the atlas. `pose` lowers the arms."""
    body, weapon, image = make(name, parts)
    image.filepath_raw = str(out / f'{name}_atlas.png')
    image.file_format = 'PNG'
    image.save()
    print(f'TRIANGLES {name}: {triangles(body)}')
    pose(body, weapon, 'r')
    for m in body.data.materials:
        nt = m.node_tree
        texture = next(n for n in nt.nodes if n.type == 'TEX_IMAGE')
        flat = nt.nodes.new('ShaderNodeEmission')
        colour = texture.outputs[0]
        if m.name.endswith('_team'):
            dye = nt.nodes.new('ShaderNodeVectorMath')
            dye.operation = 'MULTIPLY'
            nt.links.new(colour, dye.inputs[0])
            dye.inputs[1].default_value = [
                c * DYE_LIFT for c in S.linear(SEAT_PREVIEW)[:3]]
            colour = dye.outputs[0]
        nt.links.new(colour, flat.inputs[0])
        screen = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
        nt.links.new(flat.outputs[0], screen.inputs[0])
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 12
    scene.view_settings.view_transform = 'Standard'
    world = bpy.data.worlds.new('field')
    scene.world = world
    world.use_nodes = True
    ground = world.node_tree.nodes['Background']
    ground.inputs[0].default_value = (0.095, 0.115, 0.045, 1)
    top = max(v.y for part in parts if not part.weapon for v in part.verts)
    taller = max(1.0, top / 2.25)
    for label, yaw, height in (('front', 0, 0.35), ('three', 38, 1.1),
                               ('side', 90, 0.35), ('back', 165, 1.7)):
        S.shoot(scene, out / f'{name}_{label}.png', S.V(0, 1.12 * taller, 0),
                6.0 * taller, yaw, height, 90, (440, 720))
    S.shoot(scene, out / f'{name}_face.png', S.V(0, 1.92, 0.02), 1.7, 22,
            -0.05, 90, (440, 440))
