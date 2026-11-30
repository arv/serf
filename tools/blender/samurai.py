"""The kit every figure is built from, and the samurai.

Everything is authored in the game's rig space (joints.json, from
export_joints.py): y up, +z the way he faces, +x his left, T-pose, about 2.08
units from sole to crown. `P` is the one place that meets Blender's z-up.

build.py is the command line; README.md says what an exported file holds.
"""

import json
import math
import os
import pathlib
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector, noise

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]
RIG = json.loads((HERE / 'joints.json').read_text())
J = {k: Vector(v) for k, v in RIG['joints'].items()}
TAU = math.tau


def P(p):
    """Rig space to Blender space."""
    return Vector((p[0], -p[2], p[1]))


def V(x, y, z):
    return Vector((x, y, z))


def lerp(a, b, t):
    return a + (b - a) * t


def smooth(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def table(rows, y):
    """Piecewise-linear lookup of [key, v1, v2, ...] rows."""
    if y <= rows[0][0]:
        return rows[0][1:]
    for a, b in zip(rows, rows[1:]):
        if y <= b[0]:
            t = (y - a[0]) / (b[0] - a[0])
            return [lerp(p, q, t) for p, q in zip(a[1:], b[1:])]
    return rows[-1][1:]


# --- Skin weights ------------------------------------------------------

def rigid(bone):
    return lambda p: {bone: 1.0}


def blend(a, b, t):
    return {a: 1 - t, b: t}


def trunk(p):
    if p.y < 1.26:
        return blend('hips', 'spine', smooth(1.10, 1.26, p.y))
    return blend('spine', 'chest', smooth(1.34, 1.50, p.y))


def skirt(p):
    swing = 0.75 * (1 - smooth(0.72, 1.10, p.y))
    side = min(1.0, abs(p.x) / 0.1)
    return blend('hips', 'upperleg.l' if p.x > 0 else 'upperleg.r', swing * side)


def leg(side):
    thigh, shin = f'upperleg.{side}', f'lowerleg.{side}'

    def w(p):
        if p.y > 0.98:
            return blend(thigh, 'hips', smooth(0.98, 1.12, p.y))
        return blend(shin, thigh, smooth(0.52, 0.66, p.y))

    return w


def foot(side):
    def w(p):
        if p.y > 0.2:
            return {f'lowerleg.{side}': 1.0}
        return blend(f'foot.{side}', f'toes.{side}', smooth(0.01, 0.07, p.z))

    return w


def arm(side):
    up, low, hand = f'upperarm.{side}', f'lowerarm.{side}', f'hand.{side}'

    def w(p):
        x = abs(p.x)
        if x < 0.42:
            return blend('chest', up, smooth(0.19, 0.32, x))
        if x < 0.74:
            return blend(up, low, smooth(0.54, 0.61, x))
        return blend(low, hand, smooth(0.84, 0.89, x))

    return w


# --- Materials ---------------------------------------------------------

def linear(hexcolor):
    def f(c):
        c /= 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (f((hexcolor >> 16) & 255), f((hexcolor >> 8) & 255), f(hexcolor & 255), 1)


MATERIALS = {}


def material(name, color, rough, metal=0.0, mottle=None, wear=None, weave=0.0,
             dust=0.0, team=False, attr=None):
    """A procedural surface: base colour, mottling, worn edges, weave, road
    dust. `bake_spec` keeps the sockets the bake reads."""
    m = bpy.data.materials.new(name)
    # Nothing wears it yet, and MPFB clears away materials nothing wears.
    m.use_fake_user = True
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    nt.links.new(bsdf.outputs[0], out.inputs[0])
    geo = nt.nodes.new('ShaderNodeNewGeometry')

    rgb = nt.nodes.new('ShaderNodeRGB')
    rgb.outputs[0].default_value = linear(color)
    current = rgb.outputs[0]
    if attr:
        painted = nt.nodes.new('ShaderNodeAttribute')
        painted.attribute_name = attr
        current = painted.outputs['Color']

    def mix(a, other, factor):
        n = nt.nodes.new('ShaderNodeMix')
        n.data_type = 'RGBA'
        nt.links.new(factor, n.inputs[0])
        nt.links.new(a, n.inputs[6])
        n.inputs[7].default_value = linear(other)
        return n.outputs[2]

    def ramp(socket, lo, hi, top=1.0):
        n = nt.nodes.new('ShaderNodeMapRange')
        nt.links.new(socket, n.inputs[0])
        n.inputs[1].default_value = lo
        n.inputs[2].default_value = hi
        n.inputs[3].default_value = 0.0
        n.inputs[4].default_value = top
        return n.outputs[0]

    def noisy(scale, detail=4.0, stretch=None):
        n = nt.nodes.new('ShaderNodeTexNoise')
        n.inputs['Scale'].default_value = scale
        n.inputs['Detail'].default_value = detail
        if stretch:
            s = nt.nodes.new('ShaderNodeVectorMath')
            s.operation = 'MULTIPLY'
            s.inputs[1].default_value = stretch
            nt.links.new(geo.outputs['Position'], s.inputs[0])
            nt.links.new(s.outputs[0], n.inputs['Vector'])
        else:
            nt.links.new(geo.outputs['Position'], n.inputs['Vector'])
        return n.outputs[0]

    if mottle:
        other, scale, amount = mottle
        current = mix(current, other, ramp(noisy(scale), 0.38, 0.66, amount))
    if weave:
        for stretch in ((1, 1, 0.12), (0.12, 0.12, 1)):
            current = mix(current, 0x000000,
                          ramp(noisy(150, 1.0, stretch), 0.45, 0.62, weave))
    if wear:
        other, amount = wear
        bevel = nt.nodes.new('ShaderNodeBevel')
        bevel.samples = 8
        bevel.inputs['Radius'].default_value = 0.007
        dot = nt.nodes.new('ShaderNodeVectorMath')
        dot.operation = 'DOT_PRODUCT'
        nt.links.new(bevel.outputs[0], dot.inputs[0])
        nt.links.new(geo.outputs['Normal'], dot.inputs[1])
        edge = nt.nodes.new('ShaderNodeMath')
        edge.operation = 'MULTIPLY'
        nt.links.new(ramp(dot.outputs['Value'], 0.985, 0.88), edge.inputs[0])
        nt.links.new(ramp(noisy(38, 6.0), 0.34, 0.62), edge.inputs[1])
        scaled = nt.nodes.new('ShaderNodeMath')
        scaled.operation = 'MULTIPLY'
        scaled.inputs[1].default_value = amount
        nt.links.new(edge.outputs[0], scaled.inputs[0])
        current = mix(current, other, scaled.outputs[0])
    if dust:
        sep = nt.nodes.new('ShaderNodeSeparateXYZ')
        nt.links.new(geo.outputs['Position'], sep.inputs[0])
        low = nt.nodes.new('ShaderNodeMath')
        low.operation = 'MULTIPLY'
        nt.links.new(ramp(sep.outputs['Z'], 0.75, 0.02), low.inputs[0])
        nt.links.new(ramp(noisy(11, 6.0), 0.35, 0.7, dust), low.inputs[1])
        current = mix(current, 0x8a7556, low.outputs[0])

    nt.links.new(current, bsdf.inputs['Base Color'])
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    m['rough'] = rough
    m['metal'] = metal
    m['team'] = team
    MATERIALS[name] = m
    return current


SOCKETS = {}


def make_materials():
    def add(name, *a, **k):
        SOCKETS[name] = material(name, *a, **k)

    add('lacquer', 0x17161a, 0.30, 0.15, mottle=(0x2a2220, 9, 0.7),
        wear=(0x8a5a38, 0.95), dust=0.35)
    add('redlacquer', 0x6d150f, 0.32, 0.1, mottle=(0x3a0b08, 14, 0.8),
        wear=(0xc07a50, 0.8))
    add('gold', 0xd9a63c, 0.34, 1.0, mottle=(0x7a5518, 26, 0.75),
        wear=(0xffe49a, 0.9))
    add('iron', 0x45464c, 0.46, 0.85, mottle=(0x2b231d, 18, 0.8),
        wear=(0xa8a9ad, 0.8), dust=0.4)
    # The team pair bake near white; the game multiplies the seat's colour in.
    add('lace', 0xd8d4cc, 0.74, mottle=(0x9d998f, 42, 0.8), weave=0.25,
        dust=0.25, team=True)
    add('teamcloth', 0xcfcac0, 0.86, mottle=(0xa39e93, 7, 0.8), weave=0.3,
        team=True)
    add('hakama', 0x2c2f42, 0.92, mottle=(0x1a1b27, 6, 0.85), weave=0.5,
        dust=0.65)
    add('sleeve', 0x3a3340, 0.9, mottle=(0x7a6646, 55, 0.45), weave=0.4)
    add('undercloth', 0x24222a, 0.92, weave=0.35, dust=0.4)
    add('leather', 0x4a2c19, 0.62, mottle=(0x2a170c, 30, 0.8),
        wear=(0xa9794c, 0.7), dust=0.3)
    add('skin', 0xb67c58, 0.55, mottle=(0x8f5540, 40, 0.65))
    add('straw', 0xb49152, 0.92, mottle=(0x6d5228, 70, 0.9), weave=0.45,
        dust=0.5)
    add('ivory', 0xd9ccaa, 0.5, mottle=(0x9d8a62, 60, 0.7))
    add('hair', 0xb9b3a6, 0.7, mottle=(0x6f6a62, 120, 0.8))
    add('black', 0x08070a, 0.5)
    add('eyewhite', 0xd8cfc2, 0.3)
    add('cord', 0xcfc3a4, 0.85, mottle=(0x8d7d58, 60, 0.8))


# --- Geometry ----------------------------------------------------------

PARTS = []
# Pieces kept out of the atlas because their own texture has holes in it.
CUTOUTS = []

# The game mesh is the same model sampled more coarsely: fewer sides to each
# cord and rim, fewer divisions to each plate. Armies have to draw it.
LIGHT = False


def coarse(n, keep, least):
    return max(least, round(n * keep)) if LIGHT else n


def bake_modifiers(obj):
    deps = bpy.context.evaluated_depsgraph_get()
    done = bpy.data.meshes.new_from_object(obj.evaluated_get(deps))
    obj.modifiers.clear()
    obj.data = done
    return done


def decimate(obj, tris):
    obj.data.calc_loop_triangles()
    have = len(obj.data.loop_triangles)
    if have <= tris:
        return
    m = obj.modifiers.new('thin', 'DECIMATE')
    m.ratio = tris / have
    m.use_collapse_triangulate = True
    bake_modifiers(obj)


def weigh(obj, weight):
    groups = {}
    for v in obj.data.vertices:
        p = V(v.co.x, v.co.z, -v.co.y)
        for bone, w in weight(p).items():
            if w <= 0.001:
                continue
            if bone not in groups:
                groups[bone] = obj.vertex_groups.new(name=bone)
            groups[bone].add([v.index], w, 'REPLACE')


def add(verts, faces, mat, weight, solid=0.0, bevel=0.0, sub=0, sharp=38,
        target=None, name='part'):
    """One piece: make it, run the modifiers, then weigh each vertex."""
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([P(v) for v in verts], [], faces)
    mesh.update()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if solid:
        m = obj.modifiers.new('solid', 'SOLIDIFY')
        m.thickness = solid
        m.offset = 0
        m.use_even_offset = True
    if bevel:
        m = obj.modifiers.new('bevel', 'BEVEL')
        m.width = bevel
        m.segments = 1 if LIGHT else 2
        m.limit_method = 'ANGLE'
        m.angle_limit = math.radians(42)
    if sub:
        m = obj.modifiers.new('sub', 'SUBSURF')
        m.levels = m.render_levels = sub
    done = bake_modifiers(obj)
    done.materials.clear()
    done.materials.append(MATERIALS[mat])
    done.polygons.foreach_set('use_smooth', [True] * len(done.polygons))
    done.set_sharp_from_angle(angle=math.radians(sharp))
    if weight:
        weigh(obj, weight)
    (PARTS if target is None else target).append(obj)
    return obj


def sheet(fn, nu, nv, mat, weight, closed=False, exact=False, **kw):
    """A grid over fn(u, v), u and v in 0..1; `closed` joins the u seam."""
    if not exact:
        nu, nv = coarse(nu, 0.42, 8 if closed else 3), coarse(nv, 0.45, 2)
    if LIGHT:
        # A bevel on an already coarse plate costs more than it shows.
        kw.pop('bevel', None)
    verts, faces = [], []
    cols = nu if closed else nu + 1
    for j in range(nv + 1):
        for i in range(cols):
            verts.append(fn(i / nu, j / nv))
    for j in range(nv):
        for i in range(nu):
            a = j * cols + i
            b = j * cols + (i + 1) % cols
            faces.append((a, b, b + cols, a + cols))
    return add(verts, faces, mat, weight, **kw)


def tube(path, radius, mat, weight, sides=6, flat=1.0, caps=True, up=None, **kw):
    """Sweep an ellipse along a path; radius may be a list or a function."""
    path = [Vector(p) for p in path]
    n = len(path)
    if LIGHT:
        radius_of = radius
        if not callable(radius) and isinstance(radius, (list, tuple)):
            radius_of = None
        if radius_of is not None and n > 5:
            step = 3 if n > 20 else 2
            path = path[:-1:step] + [path[-1]]
            n = len(path)
        sides = max(3, round(sides * 0.5))
        kw.pop('bevel', None)
        # Hair-thin cords never show their ends.
        thin = not callable(radius) and not isinstance(radius, (list, tuple))
        caps = caps and not (thin and radius < 0.006)
    verts, faces = [], []
    ref = Vector(up) if up else None
    prev = None
    for i, c in enumerate(path):
        along = (path[min(i + 1, n - 1)] - path[max(i - 1, 0)]).normalized()
        if ref is not None:
            u = along.cross(ref).normalized()
        elif prev is None:
            helper = V(0, 0, 1) if abs(along.z) < 0.9 else V(1, 0, 0)
            u = along.cross(helper).normalized()
        else:
            u = (prev - along * prev.dot(along)).normalized()
        prev = u
        f = u.cross(along).normalized()
        if callable(radius):
            r = radius(i / (n - 1))
        elif isinstance(radius, (list, tuple)):
            r = radius[i]
        else:
            r = radius
        for k in range(sides):
            a = k / sides * TAU
            verts.append(c + u * math.cos(a) * r + f * math.sin(a) * r * flat)
    for i in range(n - 1):
        for k in range(sides):
            a = i * sides + k
            b = i * sides + (k + 1) % sides
            faces.append((a, b, b + sides, a + sides))
    if caps:
        faces.append(tuple(range(sides))[::-1])
        faces.append(tuple(range((n - 1) * sides, n * sides)))
    return add(verts, faces, mat, weight, **kw)


def ball(c, r, mat, weight, seg=14, **kw):
    bm = bmesh.new()
    detail = 3 if seg > 10 else 1
    if LIGHT:
        detail = 2 if max(r) > 0.02 else 1
    bmesh.ops.create_icosphere(bm, subdivisions=detail, radius=1)
    verts = [V(c[0] + v.co.x * r[0], c[1] + v.co.y * r[1], c[2] + v.co.z * r[2])
             for v in bm.verts]
    faces = [[v.index for v in f.verts] for f in bm.faces]
    bm.free()
    return add(verts, faces, mat, weight, sharp=60, **kw)


def box(c, size, mat, weight, rot=None, bevel=0.003, **kw):
    if LIGHT:
        bevel = 0.0
    rot = rot or Matrix.Identity(3)
    verts = []
    for dx in (-1, 1):
        for dy in (-1, 1):
            for dz in (-1, 1):
                verts.append(Vector(c) + rot @ V(dx * size[0] / 2,
                                                 dy * size[1] / 2,
                                                 dz * size[2] / 2))
    faces = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6),
             (0, 2, 6, 4), (1, 5, 7, 3)]
    return add(verts, faces, mat, weight, bevel=bevel, **kw)


def bez(a, b, c, n=12, d=None):
    """Points along a quadratic (or, with d, cubic) curve."""
    a, b, c = Vector(a), Vector(b), Vector(c)
    out = []
    for i in range(n + 1):
        t = i / n
        if d is None:
            out.append(a * (1 - t) ** 2 + b * 2 * t * (1 - t) + c * t * t)
        else:
            out.append(a * (1 - t) ** 3 + b * 3 * t * (1 - t) ** 2
                       + c * 3 * t * t * (1 - t) + Vector(d) * t ** 3)
    return out


def crest(c, normal_z, r, weight, petals=8, mat='gold'):
    """A small chrysanthemum mon facing +z (or -z)."""
    c = Vector(c)
    ball(c, (r * 0.34, r * 0.34, r * 0.22), mat, weight, 8)
    for i in range(petals):
        a = i / petals * TAU
        ball(c + V(math.cos(a) * r * 0.68, math.sin(a) * r * 0.68, 0),
             (r * 0.3, r * 0.3, r * 0.13), mat, weight, 8)


# --- The body under the armour -----------------------------------------

# height, half-width, half-depth, forward shift
TORSO = [(1.00, 0.150, 0.118, 0.0), (1.07, 0.172, 0.132, 0.0),
         (1.18, 0.150, 0.112, 0.006), (1.30, 0.166, 0.124, 0.012),
         (1.44, 0.205, 0.146, 0.020), (1.56, 0.222, 0.140, 0.014),
         (1.65, 0.222, 0.120, 0.0), (1.715, 0.150, 0.100, -0.006),
         (1.755, 0.068, 0.068, 0.0)]


def oval(theta, rx, rz, power=2.4):
    """A squarish ellipse; theta 0 is the front, a quarter turn his left."""
    s, c = math.sin(theta), math.cos(theta)
    e = 2 / power
    return (math.copysign(abs(s) ** e, s) * rx,
            math.copysign(abs(c) ** e, c) * rz)


def torso_point(theta, y, grow=0.0):
    rx, rz, shift = table(TORSO, y)
    x, z = oval(theta, rx + grow, rz + grow)
    return V(x, y, z + shift)


def under_body():
    def jacket(u, v):
        y = lerp(1.10, 1.755, v)
        wrinkle = noise.noise(V(u * 24, y * 28, 0.3)) * 0.006
        return torso_point(u * TAU, y, wrinkle)

    sheet(jacket, 56, 30, 'sleeve', trunk, closed=True)
    sheet(lambda u, v: torso_point(u * TAU, lerp(0.99, 1.14, v), 0.014),
          48, 6, 'hakama', skirt, closed=True)
    for s in (-1, 1):
        tube(bez(V(s * 0.085, 1.738, 0.07), V(s * 0.03, 1.66, 0.14),
                 V(-s * 0.04, 1.55, 0.17)), 0.016, 'cord', trunk, 8, 0.45)
    tube([V(0, 1.70, 0.0), V(0, 1.80, 0.008), V(0, 1.90, 0.014)],
         [0.066, 0.054, 0.058], 'skin', rigid('head'), 16)


def hakama():
    for side, s in (('l', 1), ('r', -1)):
        hip, knee = J[f'upperleg.{side}'], J[f'lowerleg.{side}']

        def f(u, v, hip=hip, knee=knee, s=s):
            y = lerp(1.09, 0.43, v)
            r, = table([(0.43, 0.064), (0.48, 0.100), (0.55, 0.122),
                        (0.70, 0.124), (0.90, 0.128), (1.09, 0.112)], y)
            a = u * TAU
            # Pressed pleats, deepest through the thigh, then slack folds
            # bunching over the knee and into the gather.
            pleat = (abs(math.sin(a * 5)) ** 0.5 - 0.7) * 0.016 * smooth(0.5, 0.75, y)
            bag = smooth(0.72, 0.54, y)
            fold = (noise.noise(V(a * 2.2 * s, y * 17, 1.7)) * 0.014
                    + math.sin(y * 105 + math.sin(a * 2) * 2.5) * 0.007 * bag)
            gather = abs(math.sin(a * 11)) * 0.008 * smooth(0.52, 0.45, y)
            r += pleat + fold - gather
            cx = lerp(knee.x, hip.x, smooth(0.45, 1.09, y))
            cz = knee.z * (1 - smooth(0.55, 1.05, y))
            return V(cx + math.sin(a) * r, y, cz + math.cos(a) * r * 1.04)

        sheet(f, 96, 56, 'hakama', leg(side), closed=True, sharp=65)


def sleeves_and_hands():
    for side, s in (('l', 1), ('r', -1)):
        w = arm(side)

        def cloth(u, v, s=s):
            x = lerp(0.165, 0.60, v)
            r, = table([(0.165, 0.082), (0.27, 0.100), (0.42, 0.080),
                        (0.54, 0.074), (0.60, 0.056)], x)
            a = u * TAU
            r += noise.noise(V(a * 2.4, x * 26, s * 3.1)) * 0.011
            r += math.sin(x * 120 + math.sin(a) * 2) * 0.004 * smooth(0.44, 0.55, x)
            return V(s * x, 1.66 + math.cos(a) * r, math.sin(a) * r - 0.004)

        sheet(cloth, 48, 36, 'sleeve', w, closed=True, sharp=65)
        kote(side, s)
        hands(side, s)


def kote(side, s):
    """The armoured sleeve: cloth, three splints and the elbow cop."""
    w = arm(side)

    def kote_radius(x):
        return table([(0.56, 0.056), (0.64, 0.063), (0.74, 0.050),
                      (0.84, 0.036), (0.875, 0.035)], x)[0]

    def wrapping(u, v, s=s):
        x = lerp(0.565, 0.875, v)
        a = u * TAU
        return V(s * x, 1.66 + math.cos(a) * kote_radius(x),
                 math.sin(a) * kote_radius(x) - 0.012)

    sheet(wrapping, 24, 16, 'undercloth', w, closed=True)
    # Three iron splints along the outside of the forearm, the elbow
    # cop, and mail rows between them.
    for ang, width in ((-0.78, 0.017), (0.0, 0.021), (0.78, 0.017)):
        def splint(u, v, s=s, ang=ang, width=width):
            x = lerp(0.635, 0.848, v)
            r = kote_radius(x) + 0.007 - (u - 0.5) ** 2 * 0.012
            a = ang + (u - 0.5) * 2 * width / r
            return V(s * x, 1.66 + math.cos(a) * r,
                     math.sin(a) * r - 0.012)

        sheet(splint, 6, 10, 'lacquer', w, solid=0.006, bevel=0.002)
        for x in (0.652, 0.742, 0.832):
            r = kote_radius(x) + 0.013
            ball(V(s * x, 1.66 + math.cos(ang) * r,
                   math.sin(ang) * r - 0.012),
                 (0.0055,) * 3, 'gold', w, 8)
    ball(V(s * 0.585, 1.728, -0.016), (0.048, 0.017, 0.046), 'lacquer', w)
    ball(V(s * 0.585, 1.744, -0.016), (0.012, 0.009, 0.012), 'gold', w, 8)
    for x in (0.618, 0.862):
        tube([V(s * x, 1.66 + math.cos(a) * (kote_radius(x) + 0.006),
                math.sin(a) * (kote_radius(x) + 0.006) - 0.012)
              for a in (i / 24 * TAU for i in range(25))],
             0.006, 'lace', w, 6, caps=False)


def fuse(pieces, mat, weight, voxel, tris, ease=3):
    """Melt overlapping pieces into one smooth skin, then thin it out."""
    obj = join(pieces, 'fused')
    obj['keep'] = True
    m = obj.modifiers.new('remesh', 'REMESH')
    m.mode = 'VOXEL'
    m.voxel_size = voxel
    m = obj.modifiers.new('ease', 'SMOOTH')
    m.factor, m.iterations = 0.5, ease
    bake_modifiers(obj)
    decimate(obj, tris)
    done = obj.data
    done.materials.clear()
    done.materials.append(MATERIALS[mat])
    done.polygons.foreach_set('use_smooth', [True] * len(done.polygons))
    obj.vertex_groups.clear()
    weigh(obj, weight)
    PARTS.append(obj)
    return obj


def hands(side, s, skin='leather', armored=True, holding=None,
          relaxed=False):
    """A hand closed round a grip, or a fist with the thumb across the
    fingers on an empty one: gloved and plated for armour, else bare."""
    slot = J[f'handslot.{side}']
    wrist = J[f'wrist.{side}']
    # The bone the clips turn, and the one the weapon slot hangs from.
    hand = rigid(f'hand.{side}')
    if holding is None:
        holding = side == 'r'
    # The axis the fingers curl round, and how far out from it they lie.
    centre = slot.copy() if holding else slot + V(-s * 0.008, 0.012, 0)
    curl = 0.045 if holding else 0.031
    if relaxed:
        centre, curl = slot + V(-s * 0.014, -0.012, 0), 0.056
    flesh = []
    kw = {'target': flesh}

    def around(deg, radius, dz):
        """0 degrees is straight on past the knuckles, away from the wrist;
        90 is the back of the hand. Fingers curl from 96 down and under."""
        a = math.radians(deg)
        return V(centre.x + s * math.cos(a) * radius,
                 centre.y + math.sin(a) * radius, slot.z + dz)

    top = around(98, curl + 0.001, 0)
    tube([wrist + V(-s * 0.03, 0, 0), wrist.lerp(top, 0.55) + V(0, 0.006, 0),
          top], [0.030, 0.033, 0.024], skin, None, 14, 1.5, up=(0, 0, 1), **kw)

    # Index nearest the thumb, at the front; the little finger is shorter.
    for k, dz in enumerate((0.046, 0.0155, -0.015, -0.0445)):
        thick = 0.0146 - (0.0022 if k == 3 else 0)
        end = -128 if k == 3 else -146
        if relaxed:
            # Hanging loose: each a little more curled than the last.
            end = 4 - k * 11
        spread = 1.0 if not relaxed else 0.94
        path = [around(lerp(98, end, i / 12), curl, dz * spread)
                for i in range(13)]
        tube(path, lambda t, thick=thick: thick * lerp(1.0, 0.78, t),
             skin, None, 10, **kw)
        for i, swell in ((2, 1.12), (6, 1.0), (9, 0.92), (12, 0.78)):
            ball(path[i], (thick * swell,) * 3, skin, None, 8, **kw)
    if not holding and not relaxed:
        # The ball of the palm fills the middle of the fist.
        tube([around(0, 0, 0.050), around(0, 0, -0.043)], 0.023, skin, None,
             12, **kw)
        ball(around(0, 0, 0.049), (0.027, 0.027, 0.013), skin, None, **kw)
    # The thumb hugs the hand all the way: any daylight under it and it
    # reads as a handle. Its root is buried in the pad at the palm's side.
    base = wrist.lerp(slot, 0.46) + V(0, -0.004, 0.030)
    if relaxed:
        thumb = bez(base, around(150, 0.030, 0.062), around(80, 0.040, 0.076),
                    16, around(28, 0.052, 0.070))
    elif holding:
        thumb = bez(base, around(160, 0.040, 0.058), around(218, 0.044, 0.062),
                    16, around(264, 0.047, 0.050))
    else:
        thumb = bez(base, around(215, curl * 0.62, 0.066),
                    around(305, curl * 0.52, 0.073), 16,
                    around(352, curl + 0.018, 0.044))
    tube(thumb, lambda t: lerp(0.0205, 0.0128, t), skin, None, 10, **kw)
    ball(base.lerp(thumb[4], 0.5), (0.030, 0.022, 0.023), skin, None, **kw)
    ball(thumb[-1], (0.0132,) * 3, skin, None, 8, **kw)
    fused = fuse(flesh, skin, hand, 0.0034, 1500 if LIGHT else 6000)

    if armored:
        def plate(u, v):
            c = wrist.lerp(top, lerp(0.10, 0.92, v))
            half = lerp(0.034, 0.048, v)
            return c + V(0, 0.040 - (u - 0.5) ** 2 * 0.045,
                         (u - 0.5) * 2 * half)

        sheet(plate, 8, 6, 'lacquer', hand, solid=0.007, bevel=0.002)
        crest(wrist.lerp(top, 0.45) + V(0, 0.048, 0), 1, 0.011, hand, 6)
    return fused


def feet(armored=True, sock='undercloth'):
    for side, s in (('l', 1), ('r', -1)):
        ankle = J[f'foot.{side}']
        w = foot(side)
        x = ankle.x
        spine = [V(x, 0.062, -0.145), V(x, 0.075, -0.115), V(x, 0.085, -0.065),
                 V(x, 0.062, 0.01), V(x, 0.046, 0.08), V(x, 0.040, 0.125),
                 V(x, 0.036, 0.148)]
        tube(spine, [0.022, 0.048, 0.056, 0.058, 0.056, 0.046, 0.016],
             sock, w, 18, 0.66, up=(1, 0, 0))
        tube([V(x, 0.075, -0.066), V(x, 0.19, -0.052)], [0.052, 0.050],
             sock, w, 16)
        sole = [V(x, 0.013, -0.155), V(x, 0.013, -0.12), V(x, 0.013, -0.04),
                V(x, 0.013, 0.06), V(x, 0.013, 0.125), V(x, 0.013, 0.16)]
        tube(sole, [0.018, 0.054, 0.060, 0.070, 0.058, 0.020], 'straw', w, 20,
             0.22, up=(0, 1, 0))
        for i in range(15):
            z = -0.13 + i * 0.019
            tube([V(x - 0.056, 0.022, z), V(x, 0.027, z + 0.004),
                  V(x + 0.056, 0.022, z)], 0.0058, 'straw', w, 5)
        for sx in (-1, 1):
            tube(bez(V(x, 0.086, 0.088), V(x + sx * 0.055, 0.10, 0.04),
                     V(x + sx * 0.063, 0.028, -0.012)), 0.0085, 'cord', w, 7)
            tube(bez(V(x + sx * 0.056, 0.03, -0.02),
                     V(x + sx * 0.07, 0.09, -0.07), V(x, 0.14, -0.002)),
                 0.0065, 'cord', w, 7)
        ball(V(x, 0.092, 0.092), (0.016, 0.012, 0.016), 'cord', w, 8)
        for k in range(3 if armored else 0):
            def kogake(u, v, k=k, x=x):
                z = lerp(-0.012 + k * 0.032, 0.026 + k * 0.032, v)
                a = (u - 0.5) * 2.3
                top = lerp(0.116, 0.08, (z + 0.012) / 0.11)
                return V(x + math.sin(a) * 0.062, top - 0.046 * (1 - math.cos(a)), z)

            sheet(kogake, 10, 3, 'iron', w, solid=0.005, bevel=0.0018)


def greaves(thighs=True, knees=True):
    for side, s in (('l', 1), ('r', -1)):
        x, w = J[f'foot.{side}'].x, leg(side)
        profile = [(0.15, 0.052, -0.052), (0.26, 0.062, -0.036),
                   (0.38, 0.084, -0.016), (0.47, 0.072, 0.0),
                   (0.54, 0.066, 0.012)]

        def around(a, y, grow, x=x, profile=profile):
            r, z = table(profile, y)
            return V(x + math.sin(a) * (r + grow), y,
                     z + math.cos(a) * (r + grow))

        sheet(lambda u, v: around(u * TAU, lerp(0.15, 0.53, v), 0.0),
              32, 20, 'undercloth', w, closed=True)
        for k in range(-3, 4):
            def splint(u, v, k=k, around=around):
                y = lerp(0.165, 0.515 - abs(k) * 0.012, v)
                a = k * 0.52 + (u - 0.5) * 0.40
                return around(a, y, 0.011 + math.sin(u * math.pi) * 0.006)

            sheet(splint, 5, 18, 'lacquer', w, solid=0.006, bevel=0.002)
            for y in (0.185, 0.49 - abs(k) * 0.012):
                ball(around(k * 0.52, y, 0.022), (0.0055,) * 3, 'gold', w, 8)
        for y in (0.215, 0.425):
            for dy in (0, 0.017):
                tube([around(i / 40 * TAU, y + dy, 0.023) for i in range(41)],
                     0.0068, 'cord', w, 6, caps=False)
            knot = around(s * 1.9, y + 0.008, 0.032)
            ball(knot, (0.017, 0.014, 0.017), 'cord', w, 8)
            for d in (-0.02, 0.022):
                tube(bez(knot, knot + V(s * 0.025, -0.01, d),
                         knot + V(s * 0.012, -0.075, d * 1.6)),
                     0.0055, 'cord', w, 6)

        if not knees:
            continue

        # Knee cop: a domed plate rising off the top of the greave.
        def knee(u, v, around=around):
            y = lerp(0.505, 0.635, v)
            a = (u - 0.5) * 2.0 * (1 - 0.55 * smooth(0.45, 1.0, v))
            return around(a, min(y, 0.54), 0.052 + math.sin(u * math.pi) * 0.018
                          - v * 0.008) + V(0, y - min(y, 0.54), 0)

        sheet(knee, 14, 8, 'lacquer', w, solid=0.008, bevel=0.0025)
        crest(around(0, 0.54, 0.088) + V(0, 0.02, 0), 1, 0.017, w, 8)

        # Thigh guard: an apron of small plates sewn in rows.
        hip, kn = J[f'upperleg.{side}'], J[f'lowerleg.{side}']
        for row in range(5 if thighs else 0):
            y = 0.835 - row * 0.047
            cx = lerp(kn.x, hip.x, smooth(0.45, 1.09, y))
            r = 0.152
            for col in range(9):
                a = (col - 4) * 0.24 + (0.06 if row % 2 else -0.06)
                at = V(cx + math.sin(a) * r, y, math.cos(a) * r * 1.02)
                rot = Matrix.Rotation(a, 3, 'Y')
                box(at, (0.031, 0.043, 0.008),
                    'iron' if (row + col) % 2 else 'lacquer', w, rot)
                ball(at + rot @ V(0, 0.008, 0.007), (0.0042,) * 3, 'gold', w, 8)
            tube([V(cx + math.sin(i / 20 * 2.3 - 1.15) * (r + 0.004), y - 0.021,
                    math.cos(i / 20 * 2.3 - 1.15) * (r + 0.004) * 1.02)
                  for i in range(21)], 0.0055, 'lace', w, 6)


# --- Armour ------------------------------------------------------------

DO = [(1.185, 0.182, 0.142, 0.006), (1.30, 0.188, 0.146, 0.014),
      (1.44, 0.226, 0.168, 0.020), (1.54, 0.240, 0.164, 0.014),
      (1.625, 0.222, 0.142, 0.0)]


def do_point(theta, y, grow=0.0):
    rx, rz, shift = table(DO, y)
    x, z = oval(theta, rx + grow, rz + grow, 2.6)
    return V(x, y, z + shift)


def rim(points, weight, r=0.0065, mat='gold'):
    tube(points, r, mat, weight, 8, caps=False)


def lames(point, count, y_top, height, overlap, t0, t1, nu, weight, flare=0.017,
          cords=0.0, pairs=False, trim=False, plate='lacquer', closed=False):
    """Overlapping lacquered strips, each laced to the one above it.

    point(theta, y, grow) is the surface they wrap; `cords` is the spacing
    of the lacing along it.
    """
    for i in range(count):
        top = y_top - i * height
        low = top - height - overlap

        def f(u, v, top=top, low=low, i=i):
            t = lerp(t0, t1, u)
            y = lerp(low, top + 0.004, v)
            return point(t, y, lerp(flare, 0.004, v) + i * 0.0006)

        sheet(f, nu, 4, plate, weight, closed=closed, solid=0.008, bevel=0.0026)
        samples = [lerp(t0, t1, k / 48) for k in range(49)]
        if trim and i == count - 1:
            rim([point(t, low, flare + 0.002) for t in samples], weight, 0.006)
        if cords:
            width = sum((point(b, top, 0) - point(a, top, 0)).length
                        for a, b in zip(samples, samples[1:]))
            n = max(3, int(width / cords))
            for k in range(n):
                offsets = (-0.0058, 0.0058) if pairs else (0.0,)
                for off in offsets:
                    u = (k + 0.5) / n + off / width
                    t = lerp(t0, t1, u)
                    lean = 0.0 if pairs else (0.002 if k % 2 else -0.002)
                    tube([point(t, low + height * 0.30, flare * 0.75 + 0.0065),
                          point(t + lean, low + height * 0.75, flare * 0.35 + 0.0078),
                          point(t + lean, top + 0.012, 0.0125)],
                         0.0048, 'lace', weight, 5, 0.65)
            # The cross-knots running along the bottom edge.
            knots = n if LIGHT else n * 2
            for k in range(knots):
                t = lerp(t0, t1, (k + 0.5) / knots)
                ball(point(t, low + 0.012, flare * 0.9 + 0.0055),
                     (0.0046, 0.0033, 0.0046), 'cord' if k % 2 else 'black',
                     weight, 6)


def cuirass():
    lames(do_point, 5, 1.52, 0.063, 0.017, 0, TAU, 72, trunk, cords=0.026,
          pairs=True, closed=True)

    # The breast and back plates, with their gilt edges.
    def high(t):
        c = math.cos(t)
        front = 1.592 - 0.012 * math.cos(t * 3) if c > 0 else 1.628
        return front - 0.052 * abs(math.sin(t)) ** 6

    sheet(lambda u, v: do_point(u * TAU, lerp(1.505, high(u * TAU), v),
                                lerp(0.020, 0.004, v)),
          72, 8, 'lacquer', trunk, closed=True, solid=0.009, bevel=0.003)
    ring = [i / 96 * TAU for i in range(97)]
    rim([do_point(t, high(t), 0.006) for t in ring], trunk)
    rim([do_point(t, 1.512, 0.027) for t in ring], trunk, 0.0052)
    rim([do_point(t, high(t) - 0.02, 0.0135) for t in ring], trunk, 0.0034, 'redlacquer')
    crest(do_point(0, 1.545, 0.030), 1, 0.030, trunk, 12)
    for k in range(-5, 6):
        if abs(k) > 1:
            ball(do_point(k * 0.19, 1.528, 0.026), (0.0062,) * 3, 'gold', trunk, 8)

    # Shoulder straps over the top.
    for s in (-1, 1):
        path = bez(V(s * 0.118, 1.575, 0.176), V(s * 0.150, 1.745, 0.125),
                   V(s * 0.140, 1.775, -0.075), 20, V(s * 0.115, 1.60, -0.158))
        tube(path, 0.040, 'lacquer', trunk, 12, 0.30, up=(1, 0, 0))
        for k in (2, 5, 15, 18):
            ball(path[k] + V(0, 0.009, 0.010 if k < 10 else -0.010),
                 (0.0095,) * 3, 'gold', trunk, 8)
        for off in (-0.036, 0.036):
            tube([p + V(off, 0.004, 0) for p in path], 0.0045, 'gold', trunk, 6)

        # Little hanging guards over the armpit lacing.
        def guard(theta, y, grow, s=s):
            return V(s * 0.128 + theta * 0.1, y, 0.188 - theta ** 2 * 0.07
                     + grow - (1.585 - y) * 0.03)

        width = 0.40 if s > 0 else 0.46
        if s > 0:
            sheet(lambda u, v: guard(lerp(-width, width, u),
                                     lerp(1.455 + 0.02 * abs(u - 0.5), 1.59, v),
                                     0.006),
                  10, 8, 'lacquer', trunk, solid=0.008, bevel=0.0025)
            rim([guard(lerp(-width, width, k / 12), 1.458 + 0.02 * abs(k / 12 - 0.5), 0.012)
                 for k in range(13)], trunk, 0.0045)
            crest(guard(0, 1.53, 0.018), 1, 0.019, trunk, 6)
        else:
            lames(guard, 3, 1.59, 0.040, 0.008, -width, width, 12, trunk,
                  flare=0.012, cords=0.022, trim=True)

    # The agemaki: the great knot on his back.
    at = V(0, 1.47, -0.180)
    for s in (-1, 1):
        tube(bez(at, at + V(s * 0.13, 0.075, -0.012), at + V(s * 0.125, -0.012, -0.008),
                 18, at), 0.0115, 'lace', trunk, 8)
        tube(bez(at, at + V(s * 0.012, -0.075, -0.015), at + V(s * 0.042, -0.15, -0.006)),
             0.0105, 'lace', trunk, 8)
        for k in range(7):
            end = at + V(s * 0.042, -0.15, -0.006)
            tube([end, end + V(s * 0.006 + (k - 3) * 0.006, -0.065, (k % 2) * 0.008)],
                 [0.0058, 0.002], 'lace', trunk, 5)
    ball(at + V(0, 0, -0.006), (0.03, 0.025, 0.018), 'lace', trunk)
    tube([at + V(0, 0.01, 0.02), at + V(0, 0.065, 0.012)], 0.011, 'gold', trunk, 8)


def waist():
    # A twisted sash, knotted in front.
    for strand in (0, 1, 2):
        path = []
        for i in range(145):
            t = i / 144 * TAU
            a = t * 14 + strand * TAU / 3
            path.append(do_point(t, 1.188 + math.sin(a) * 0.017,
                                 0.026 + math.cos(a) * 0.010))
        tube(path, 0.0135, 'teamcloth', trunk, 8, caps=False)
    knot = do_point(0.12, 1.185, 0.052)
    ball(knot, (0.040, 0.030, 0.024), 'teamcloth', trunk)
    for s in (-1, 1):
        tube(bez(knot, knot + V(s * 0.11, 0.045, 0.012), knot + V(s * 0.095, -0.03, 0.006),
                 16, knot), 0.016, 'teamcloth', trunk, 10, 0.5)
        tail = bez(knot, knot + V(s * 0.028, -0.09, 0.062), knot + V(s * 0.058, -0.215, 0.052))
        tube(tail, lambda t: lerp(0.017, 0.030, t), 'teamcloth', skirt, 12, 0.28,
             up=(0, 0, 1))


def tassets(which=range(7), rows=5, trim=True):
    for k in which:
        centre = k / 7 * TAU
        half = TAU / 14 - 0.035

        def point(theta, y, grow, centre=centre):
            drop = 1.14 - y
            x, z = oval(theta, 0.196 + drop * 0.30 + grow,
                        0.162 + drop * 0.30 + grow, 2.3)
            return V(x, y, z + 0.006)

        # One weight for the whole tasset keeps its lames from tearing apart.
        sample = point(centre, 0.94, 0)
        fixed = skirt(sample)
        lames(point, rows, 1.128, 0.052, 0.016, centre - half, centre + half, 12,
              lambda p, fixed=fixed: fixed, flare=0.019, cords=0.030, trim=trim)
        for j in range(4):
            t = centre - half * 0.7 + j * half * 1.4 / 3
            tube([do_point(t, 1.20, 0.018), point(t, 1.115, 0.013)], 0.0058,
                 'lace', skirt, 6)


def shoulder_guards(sides=('l', 'r')):
    for side, s in (('l', 1), ('r', -1)):
        if side not in sides:
            continue
        w = rigid(f'upperarm.{side}')

        # Lames run across the arm; "height" is measured out along it.
        def point(theta, y, grow, s=s):
            out = 1.90 - y
            half = 0.128 + out * 0.10
            z = theta * half
            lift = 0.128 + out * 0.045 + grow - theta ** 2 * 0.062
            return V(s * out, 1.66 + lift, z - 0.006)

        lames(point, 6, 1.690, 0.057, 0.014, -1.0, 1.0, 24, w, flare=0.016,
              cords=0.027, trim=True)

        # The gilt-edged crown plate the lames hang from.
        def crown(u, v, point=point):
            return point(lerp(-1.0, 1.0, u), lerp(1.688, 1.728, v),
                         0.012 + math.sin(v * math.pi) * 0.012)

        sheet(crown, 24, 5, 'lacquer', w, solid=0.010, bevel=0.003)
        for y, g in ((1.728, 0.014), (1.69, 0.018)):
            rim([point(lerp(-1.0, 1.0, k / 24), y, g) for k in range(25)], w, 0.0068)
        crest(point(0, 1.708, 0.036), 1, 0.0, w, 0) if False else None
        for th in (-0.55, 0, 0.55):
            ball(point(th, 1.708, 0.033), (0.011, 0.009, 0.011), 'gold', w, 8)
        for th in (-1.0, 1.0):
            rim([point(th, lerp(1.69, 1.35, k / 20), 0.012) for k in range(21)],
                w, 0.0052)


# --- Helmet and mask ---------------------------------------------------

BOWL = V(0, 2.000, -0.004)
BR = V(0.137, 0.128, 0.150)


def bowl_point(theta, lat, grow=0.0):
    return V(BOWL.x + math.sin(theta) * math.cos(lat) * (BR.x + grow),
             BOWL.y + math.sin(lat) * (BR.y + grow),
             BOWL.z + math.cos(theta) * math.cos(lat) * (BR.z + grow))


def helmet():
    h = rigid('head')
    sheet(lambda u, v: bowl_point(u * TAU, lerp(-0.04, 1.50, v)), 64, 20,
          'lacquer', h, closed=True, solid=0.008)
    for k in range(32):
        t = (k + 0.5) / 32 * TAU
        tube([bowl_point(t, lerp(0.06, 1.36, i / 16), 0.004) for i in range(17)],
             lambda q: lerp(0.0048, 0.0022, q), 'iron', h, 6)
        for lat in (0.22, 0.34):
            ball(bowl_point(t + TAU / 64, lat, 0.005), (0.0042,) * 3, 'iron', h, 8)
    for lat, r in ((0.045, 0.0085), (0.13, 0.004), (1.33, 0.0075), (1.40, 0.0055)):
        rim([bowl_point(i / 72 * TAU, lat, 0.006) for i in range(73)], h, r)
    ball(bowl_point(0, math.pi / 2, 0.0), (0.026, 0.011, 0.026), 'gold', h)
    ball(bowl_point(0, math.pi / 2, 0.012), (0.011, 0.009, 0.011), 'redlacquer', h, 8)

    # Visor.
    def visor(u, v):
        t = lerp(-1.18, 1.18, u)
        out = v * 0.050 * (1 - 0.35 * (abs(t) / 1.18) ** 3)
        p = bowl_point(t, 0.02, out)
        return V(p.x, p.y - v * 0.010 + v * v * 0.003, p.z)

    sheet(visor, 40, 6, 'lacquer', h, solid=0.008, bevel=0.003)
    rim([visor(k / 40, 1.0) for k in range(41)], h, 0.0065)

    # Neck guard: five flaring laced lames round the back and sides.
    def guard(theta, y, grow):
        drop = 2.005 - y
        flare = drop * 0.62 + drop * drop * 2.1
        return V(math.sin(theta) * (0.140 + flare + grow), y - 0.0,
                 math.cos(theta) * (0.148 + flare * 0.82 + grow) - 0.006)

    lames(guard, 5, 1.998, 0.027, 0.012, 1.18, TAU - 1.18, 56, h, flare=0.014,
          cords=0.022, trim=True)

    for s in (-1, 1):
        # The turn-backs at its front corners, each with the house mon.
        def turn(u, v, s=s):
            y = lerp(1.905, 2.030, v)
            inner = guard(s * 1.20, min(y, 1.998), 0.014)
            inner.y = y
            outward = V(s * 0.80, 0, 0.60).normalized()
            reach = u * (0.070 - 0.028 * (v - 0.4) ** 2 * 4)
            return inner + outward * reach + V(0, u * 0.012, -u * u * 0.012)

        sheet(turn, 10, 12, 'lacquer', h, solid=0.009, bevel=0.003)
        rim([turn(1.0, k / 16) for k in range(17)], h, 0.0058)
        rim([turn(k / 10, 1.0) for k in range(11)], h, 0.0052)
        rim([turn(k / 10, 0.0) for k in range(11)], h, 0.0052)
        crest(turn(0.5, 0.52) + V(s * -0.002, 0, 0.012), 1, 0.024, h, 5)

        # The crest: two broad gilt horns.
        horn = bez(V(s * 0.022, 2.058, 0.163), V(s * 0.165, 2.085, 0.185),
                   V(s * 0.150, 2.200, 0.166), 24, V(s * 0.215, 2.305, 0.142))
        tube(horn, lambda t: 0.023 + 0.012 * math.sin(t * math.pi) - 0.021 * t ** 3,
             'gold', h, 12, 0.17, up=(0, 0, 1), bevel=0.0015)
    box(V(0, 2.052, 0.158), (0.085, 0.042, 0.016), 'gold', h)
    ball(V(0, 2.098, 0.170), (0.039, 0.039, 0.011), 'redlacquer', h)
    rim([V(math.cos(a) * 0.041, 2.098 + math.sin(a) * 0.041, 0.174)
         for a in (i / 36 * TAU for i in range(37))], h, 0.0062)


def face():
    h = rigid('head')
    ball(V(0, 1.962, 0.002), (0.108, 0.122, 0.118), 'skin', h)
    for s in (-1, 1):
        eye = V(s * 0.038, 1.968, 0.110)
        ball(eye, (0.021, 0.0095, 0.011), 'eyewhite', h)
        ball(eye + V(-s * 0.002, 0, 0.0095), (0.0082, 0.0082, 0.0035), 'black', h, 8)
        # Lids and a hard, drawn-down brow.
        tube(bez(eye + V(-s * 0.025, -0.003, 0.004), eye + V(0, 0.015, 0.015),
                 eye + V(s * 0.026, 0.002, 0.0)), 0.0052, 'skin', h, 7)
        tube(bez(eye + V(-s * 0.027, 0.012, 0.012), eye + V(s * 0.002, 0.030, 0.019),
                 eye + V(s * 0.034, 0.031, 0.0)),
             lambda t: lerp(0.0105, 0.004, t), 'black', h, 8, 0.65)
        tube(bez(eye + V(-s * 0.026, -0.002, 0.004), eye + V(0, -0.014, 0.012),
                 eye + V(s * 0.025, 0.0, 0.0)), 0.0042, 'skin', h, 7)

    # The menpo, a red lacquer half-mask.
    rows = [(1.855, 0.062, 0.122), (1.875, 0.086, 0.134), (1.900, 0.103, 0.132),
            (1.925, 0.112, 0.130), (1.947, 0.114, 0.124)]

    def mask(u, v):
        t = lerp(-1.40, 1.40, u)
        top = 1.953 - 0.016 * math.exp(-((abs(t) - 0.38) / 0.28) ** 2)
        y = lerp(1.852 + 0.020 * (abs(t) / 1.4) ** 2, top, v)
        rx, rz = table(rows, y)
        cheek = math.exp(-((abs(t) - 0.62) / 0.20) ** 2
                         - ((y - 1.918) / 0.017) ** 2) * 0.012
        chin = math.exp(-(t / 0.28) ** 2 - ((y - 1.866) / 0.013) ** 2) * 0.010
        fold = sum(math.exp(-((abs(t) - 0.34 - (1.92 - y) * 4.2 - k * 0.09) / 0.028) ** 2)
                   for k in range(2)) * 0.0045 * smooth(1.93, 1.905, y) * smooth(1.868, 1.89, y)
        return V(math.sin(t) * (rx + cheek + chin + fold), y,
                 math.cos(t) * (rz + cheek + chin + fold))

    sheet(mask, 80, 40, 'redlacquer', h, solid=0.006, sharp=55)
    rim([mask(k / 60, 1.0) for k in range(61)], h, 0.0034, 'iron')
    rim([mask(k / 60, 0.0) for k in range(61)], h, 0.0042, 'iron')

    nose = bez(V(0, 1.955, 0.122), V(0, 1.938, 0.150), V(0, 1.918, 0.162))
    tube(nose, lambda t: lerp(0.0095, 0.021, t ** 1.5), 'redlacquer', h, 14, 0.82,
         up=(1, 0, 0))
    for s in (-1, 1):
        ball(V(s * 0.016, 1.916, 0.148), (0.013, 0.011, 0.012), 'redlacquer', h)

    ball(V(0, 1.887, 0.128), (0.044, 0.0165, 0.010), 'black', h)
    for k in range(-3, 4):
        z = 0.1375 - abs(k) ** 2 * 0.0010
        box(V(k * 0.0108, 1.8975, z), (0.0092, 0.0115, 0.005), 'ivory', h, bevel=0.0015)
        box(V(k * 0.0108, 1.8775, z), (0.0086, 0.0092, 0.005), 'ivory', h, bevel=0.0015)
    for y, sag in ((1.9045, 0.006), (1.8705, -0.004)):
        rim(bez(V(-0.052, y - sag, 0.126), V(0, y + sag, 0.154),
                V(0.052, y - sag, 0.126), 20), h, 0.0048, 'redlacquer')

    # A bristling horsehair moustache and chin tuft.
    for s in (-1, 1):
        for k in range(24):
            q = k / 23
            start = V(s * (0.005 + q * 0.02), 1.9085, 0.148 - q * 0.004)
            wob = noise.noise(V(k * 1.7, s * 3.0, 0))
            tube(bez(start, start + V(s * 0.048, 0.006 + wob * 0.006, -0.004),
                     V(s * (0.078 + q * 0.012 + wob * 0.012), 1.878 - q * 0.018,
                       0.118 - q * 0.012)),
                 lambda t: lerp(0.0030, 0.0008, t), 'hair', h, 5)
    for k in range(26):
        x = (k - 12.5) * 0.0024
        wob = noise.noise(V(k * 2.3, 1.0, 0))
        tube(bez(V(x, 1.861, 0.132), V(x * 1.4, 1.84, 0.144 + wob * 0.006),
                 V(x * 1.9, 1.805 + abs(x) * 0.5 + wob * 0.012, 0.130)),
             lambda t: lerp(0.0026, 0.0006, t), 'hair', h, 5)

    # Throat guard, hung from the mask.
    def throat(theta, y, grow):
        drop = 1.862 - y
        return V(math.sin(theta) * (0.082 + drop * 0.62 + grow), y,
                 math.cos(theta) * (0.108 + drop * 0.46 + grow) - 0.006
                 + 0.010 * (1 - math.cos(theta)) * 0)

    bib = lambda p: {'head': 0.55, 'chest': 0.45}
    lames(throat, 3, 1.864, 0.028, 0.012, -1.65, 1.65, 40, bib, flare=0.011,
          cords=0.019, trim=True)

    # Helmet cords, down past the cheeks and tied under the chin.
    knot = V(0, 1.842, 0.150)
    for s in (-1, 1):
        tube(bez(V(s * 0.128, 2.000, 0.030), V(s * 0.142, 1.878, 0.102),
                 knot), 0.0072, 'cord', h, 8)
        tube(bez(knot, knot + V(s * 0.075, 0.012, 0.024),
                 knot + V(s * 0.056, -0.028, 0.012), 14, knot), 0.0078, 'cord', h, 8)
        tube(bez(knot, knot + V(s * 0.018, -0.05, 0.034),
                 knot + V(s * 0.038, -0.128, 0.034)), 0.0074, 'cord', h, 8)
    ball(knot, (0.019, 0.016, 0.015), 'cord', h)


# --- Banner and swords -------------------------------------------------

def banner(mon='dots'):
    c = rigid('chest')
    base, top = V(0, 1.36, -0.195), V(0, 2.70, -0.315)
    tube([base, top], 0.0105, 'black', c, 10)
    tube([top + V(-0.012, 0, 0), top + V(0.275, 0, 0)], 0.0085, 'black', c, 8)
    for p in (top, top + V(0.275, 0, 0), base):
        ball(p, (0.017,) * 3, 'gold', c, 8)
    for y in (1.43, 1.60):
        z = lerp(base.z, top.z, (y - base.y) / (top.y - base.y))
        box(V(0, y, z + 0.016), (0.048, 0.036, 0.050), 'iron', c)

    def cloth(u, v, lift=0.0):
        y = lerp(top.y - 0.64, top.y - 0.016, v)
        z = lerp(base.z, top.z, (y - base.y) / (top.y - base.y))
        slack = 1 - v
        ripple = (math.sin(u * 7.5 + v * 3) * 0.020 + noise.noise(V(u * 3, v * 5, 2)) * 0.012)
        return V(0.020 + u * 0.245, y, z + ripple * slack * u ** 0.5 + lift)

    sheet(cloth, 36, 56, 'teamcloth', c, solid=0.0045, sharp=65)
    for face_side in (-1, 1):
        # Three comma-dots in a ring: the clan's mark.
        for r, mat, lift in ((0.074, 'cord', 0.0052), (0.062, 'black', 0.0066)):
            def disc(u, v, r=r, lift=lift, face_side=face_side):
                a, rr = u * TAU, v * r
                return cloth(0.5 + math.cos(a) * rr / 0.245,
                             0.66 + math.sin(a) * rr / 0.624, lift * face_side)

            sheet(disc, 28, 4, mat, c, closed=True)
        for k in range(3 if mon == 'dots' else 0):
            a = k / 3 * TAU + math.pi / 2

            def dot(u, v, a=a, face_side=face_side):
                b, rr = u * TAU, v * 0.024
                return cloth(0.5 + (math.cos(a) * 0.030 + math.cos(b) * rr) / 0.245,
                             0.66 + (math.sin(a) * 0.030 + math.sin(b) * rr) / 0.624,
                             0.0080 * face_side)

            sheet(dot, 16, 2, 'cord', c, closed=True)
    for v in (0.15, 0.42, 0.7, 0.97):
        p = cloth(0.0, v)
        tube([p, V(0, p.y, p.z - 0.004)], 0.007, 'cord', c, 6)


def worn_swords():
    """The empty sheath of the sword in his hand, and the short sword."""
    h = rigid('hips')

    def saya(a, b, c, r):
        path = bez(a, b, c, 28)
        tube(path, lambda t: r * (1 - 0.18 * t), 'lacquer', h, 14, 0.62)
        for i, mat, grow in ((0, 'gold', 1.22), (6, 'lace', 1.18), (27, 'gold', 1.0)):
            tube(path[i:i + 2], r * grow, mat, h, 14, 0.66)
        tube(bez(path[6], path[6] + V(0.07, -0.09, 0.03), path[9] + V(0.02, -0.05, 0)),
             0.0085, 'lace', h, 8)
        return path

    saya(V(0.158, 1.205, 0.170), V(0.300, 1.145, -0.150), V(0.365, 0.905, -0.545), 0.032)
    path = saya(V(0.115, 1.165, 0.198), V(0.290, 1.105, -0.02), V(0.335, 0.985, -0.285), 0.027)
    along = (path[0] - path[1]).normalized()
    end = path[0] + along * 0.185
    tube([path[0], path[0] + along * 0.014], 0.043, 'gold', h, 20)
    tube([path[0] + along * 0.014, end], 0.022, 'ivory', h, 14, 0.72)
    ball(end, (0.026, 0.023, 0.026), 'gold', h, 8)
    side = along.orthogonal().normalized()
    other = along.cross(side)
    for sign in (-1, 1):
        wrap = []
        for i in range(41):
            q = i / 40
            a = sign * q * TAU * 3.5
            wrap.append(path[0] + along * (0.018 + q * 0.158)
                        + side * math.cos(a) * 0.023 + other * math.sin(a) * 0.019)
        tube(wrap, 0.0060, 'black', h, 6, 0.5)


def katana():
    """In the weapon slot's frame: grip at the origin, blade up +y, the edge
    toward +x, the way the strike leads. Flat metals, no atlas."""
    flat = {}

    def pbr(name, color, rough, metal):
        m = bpy.data.materials.new('k_' + name)
        m.use_nodes = True
        b = m.node_tree.nodes['Principled BSDF']
        b.inputs['Base Color'].default_value = linear(color)
        b.inputs['Roughness'].default_value = rough
        b.inputs['Metallic'].default_value = metal
        MATERIALS['k_' + name] = m
        flat[name] = 'k_' + name

    for args in (('steel', 0x9aa4ad, 0.22, 1.0), ('edge', 0xe4ebf0, 0.30, 1.0),
                 ('gold', 0xc99a3a, 0.35, 1.0), ('rayskin', 0xcfc6ac, 0.6, 0.0),
                 ('silk', 0x121016, 0.75, 0.0), ('guard', 0x2a2724, 0.45, 0.8)):
        pbr(*args)
    out = []
    kw = {'target': out}

    def spine_z(t):
        return -0.085 * t ** 1.7

    def section(i, n):
        t = i / n
        y = lerp(0.120, 1.010, t)
        width = lerp(0.050, 0.035, t)
        thick = lerp(0.0120, 0.0075, t)
        tip = smooth(0.915, 1.0, t)
        z = spine_z(t)
        edge = z + width / 2 - width * 0.96 * tip ** 1.8
        back = z - width / 2
        k = max(0.03, 1 - tip ** 3)
        return y, edge, back, thick * k, z

    n = 48
    # Three strips a side: the bright tempered edge, the flat, the back.
    for mat, pick in (('edge', (0, 1)), ('steel', (1, 2)), ('steel', (2, 3))):
        for sx in (-1, 1):
            verts, faces = [], []
            for i in range(n + 1):
                y, edge, back, th, z = section(i, n)
                wave = math.sin(i * 1.15) * 0.0016
                line = [(0.0, edge),
                        (sx * th * 0.33, lerp(edge, back, 0.30) + wave),
                        (sx * th * 0.50, lerp(edge, back, 0.62)),
                        (sx * th * 0.30, back)]
                for k in pick:
                    verts.append(V(line[k][0], y, line[k][1]))
            for i in range(n):
                a = i * 2
                faces.append((a, a + 1, a + 3, a + 2))
            add(verts, faces, flat[mat], None, sharp=20, **kw)
    verts, faces = [], []
    for i in range(n + 1):
        y, edge, back, th, z = section(i, n)
        verts += [V(-th * 0.30, y, back), V(th * 0.30, y, back)]
    for i in range(n):
        a = i * 2
        faces.append((a, a + 1, a + 3, a + 2))
    add(verts, faces, flat['steel'], None, sharp=20, **kw)

    box(V(0, 0.130, 0.0), (0.021, 0.042, 0.054), flat['gold'], None, **kw)
    tube([V(0, 0.096, 0), V(0, 0.111, 0)], 0.062, flat['guard'], None, 32, **kw)
    tube([V(math.sin(a) * 0.062, 0.1035, math.cos(a) * 0.062)
          for a in (i / 40 * TAU for i in range(41))], 0.0072, flat['gold'], None, 8,
         caps=False, **kw)
    tube([V(0, -0.205, 0), V(0, -0.05, 0.002), V(0, 0.097, 0)], 0.0235,
         flat['rayskin'], None, 18, 0.74, up=(0, 0, 1), **kw)
    for y in (0.088, -0.212):
        tube([V(0, y - 0.013, 0), V(0, y + 0.013, 0)], 0.0282, flat['gold'], None,
             18, 0.78, up=(0, 0, 1), **kw)
    for sign in (-1, 1):
        for phase in (0, math.pi):
            wrap = []
            for i in range(65):
                q = i / 64
                a = sign * q * TAU * 3.5 + phase
                wrap.append(V(math.cos(a) * 0.0196, lerp(-0.198, 0.074, q),
                              math.sin(a) * 0.0256))
            tube(wrap, 0.0058, flat['silk'], None, 6, 0.55, **kw)
    # Drawn above with the edge toward +z: a quarter turn about the grip
    # (Blender's z is the rig's y) brings it to +x.
    for o in out:
        for v in o.data.vertices:
            v.co.x, v.co.y = -v.co.y, v.co.x
    return out


# --- Assembly ----------------------------------------------------------

def join(objs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    objs[0].name = name
    objs[0].data.name = name
    return objs[0]


def build():
    """The samurai: his parts, and the sword that goes in his hand."""
    under_body()
    hakama()
    sleeves_and_hands()
    feet()
    greaves()
    cuirass()
    waist()
    tassets()
    shoulder_guards()
    helmet()
    face()
    banner()
    worn_swords()
    blade = katana()
    body = join(PARTS, 'samurai')
    sword = join(blade, 'katana')
    for o in (body, sword):
        o.data.calc_loop_triangles()
        print(f'TRIANGLES {o.name}: {len(o.data.loop_triangles)}')
    return body, sword


# --- Rendering the model on its own ------------------------------------

def use_gpu(scene):
    scene.render.engine = 'CYCLES'
    if os.environ.get('SERF_CPU'):
        # Slower, and clear of Metal's shader cache, which has crashed Blender.
        scene.cycles.device = 'CPU'
        return
    try:
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = 'METAL'
        prefs.get_devices()
        for d in prefs.devices:
            d.use = True
        scene.cycles.device = 'GPU'
    except Exception as err:  # CPU is only slower
        print('GPU unavailable:', err)


def stage(scene):
    world = bpy.data.worlds.new('w')
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes['Background']
    bg.inputs[0].default_value = (0.20, 0.23, 0.28, 1)
    bg.inputs[1].default_value = 0.9
    for name, energy, color, rot in (
            ('key', 4.2, (1.0, 0.90, 0.76), (48, 0, 38)),
            ('rim', 3.6, (0.62, 0.74, 1.0), (62, 0, -152)),
            ('fill', 0.8, (0.9, 0.92, 1.0), (72, 0, -55))):
        light = bpy.data.lights.new(name, 'SUN')
        light.energy, light.color, light.angle = energy, color, math.radians(8)
        o = bpy.data.objects.new(name, light)
        o.rotation_euler = [math.radians(a) for a in rot]
        scene.collection.objects.link(o)
    ground = bpy.data.meshes.new('ground')
    ground.from_pydata([(-8, -8, 0), (8, -8, 0), (8, 8, 0), (-8, 8, 0)], [], [(0, 1, 2, 3)])
    g = bpy.data.objects.new('ground', ground)
    scene.collection.objects.link(g)
    m = bpy.data.materials.new('floor')
    m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0.085, 0.080, 0.070, 1)
    b.inputs['Roughness'].default_value = 0.95
    ground.materials.append(m)


def shoot(scene, path, target, distance, yaw, height, lens, res):
    cam = bpy.data.cameras.new('cam')
    cam.lens = lens
    o = bpy.data.objects.new('cam', cam)
    scene.collection.objects.link(o)
    a = math.radians(yaw)
    at = P(target)
    o.location = at + Vector((math.sin(a) * distance, -math.cos(a) * distance, height))
    o.rotation_euler = (at - o.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = o
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


# --- Baking and export -------------------------------------------------

def bake_atlas(body, size):
    scene = bpy.context.scene
    use_gpu(scene)
    bpy.ops.object.select_all(action='DESELECT')
    body.select_set(True)
    bpy.context.view_layer.objects.active = body
    # Borrowed pieces (human.py) are read by their own UVs while baking into
    # a second layer, which is then the only one that ships.
    borrowed = [layer.name for layer in body.data.uv_layers]
    if borrowed:
        atlas = body.data.uv_layers.new(name='atlas')
        body.data.uv_layers.active = atlas
        body.data.uv_layers['atlas'].active_render = True
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.0006)
    bpy.ops.object.mode_set(mode='OBJECT')
    # A face earns more of the atlas than its share of the skin.
    keen = {i for i, m in enumerate(body.data.materials)
            if m.name in ('skinface', 'eyeball')}
    if keen:
        layer = body.data.uv_layers.active.data
        for poly in body.data.polygons:
            if poly.material_index in keen:
                for k in poly.loop_indices:
                    layer[k].uv *= 2.3
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.uv.select_all(action='SELECT')
        bpy.ops.uv.pack_islands(margin=0.0012, rotate=False)
        bpy.ops.object.mode_set(mode='OBJECT')
    world = bpy.data.worlds.new('bake')
    scene.world = world
    world.light_settings.distance = 0.16

    def image(name, data):
        img = bpy.data.images.new(name, size, size, alpha=False)
        if data:
            img.colorspace_settings.name = 'Non-Color'
        return img

    images = {k: image(k, k != 'albedo') for k in ('albedo', 'orm', 'ao')}
    images['orm'].scale(size // 2, size // 2)
    targets, emits = {}, {}
    for m in body.data.materials:
        nt = m.node_tree
        tex = nt.nodes.new('ShaderNodeTexImage')
        targets[m.name] = tex
        emits[m.name] = nt.nodes.new('ShaderNodeEmission')

    def run(kind, img, samples, source=None):
        scene.cycles.samples = samples
        for m in body.data.materials:
            nt = m.node_tree
            tex = targets[m.name]
            tex.image = img
            nt.nodes.active = tex
            out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
            if source:
                e = emits[m.name]
                for link in list(e.inputs[0].links):
                    nt.links.remove(link)
                source(m, nt, e.inputs[0])
                nt.links.new(e.outputs[0], out.inputs[0])
        bpy.ops.object.bake(type=kind, margin=6, use_clear=True)
        print('BAKED', img.name)

    def colour(m, nt, socket):
        nt.links.new(SOCKETS[m.name], socket)

    def surface(m, nt, socket):
        socket.default_value = (1.0, m['rough'], m['metal'], 1.0)

    run('EMIT', images['albedo'], 12, colour)
    run('EMIT', images['orm'], 1, surface)
    for m in body.data.materials:
        nt = m.node_tree
        out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
        bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
        nt.links.new(bsdf.outputs[0], out.inputs[0])
    run('AO', images['ao'], 48)

    def pixels(img):
        a = np.empty(size * size * 4, dtype=np.float32)
        img.pixels.foreach_get(a)
        return a.reshape(size, size, 4)

    # Paint the occlusion into the colour: at village zoom those soft darks
    # between the plates are most of what reads as depth.
    albedo, ao = pixels(images['albedo']), pixels(images['ao'])
    albedo[..., :3] *= 0.34 + 0.66 * ao[..., :1]
    images['albedo'].pixels.foreach_set(albedo.ravel())
    for name in borrowed:
        body.data.uv_layers.remove(body.data.uv_layers[name])
    images['albedo'].pack()
    images['orm'].pack()
    return images


def game_material(name, images):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    colour = nt.nodes.new('ShaderNodeTexImage')
    colour.image = images['albedo']
    orm = nt.nodes.new('ShaderNodeTexImage')
    orm.image = images['orm']
    split = nt.nodes.new('ShaderNodeSeparateColor')
    nt.links.new(colour.outputs[0], b.inputs['Base Color'])
    nt.links.new(orm.outputs[0], split.inputs[0])
    nt.links.new(split.outputs['Green'], b.inputs['Roughness'])
    nt.links.new(split.outputs['Blue'], b.inputs['Metallic'])
    return m


def reset():
    """A blank file and the shared materials, ready for the next figure."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    PARTS.clear()
    CUTOUTS.clear()
    MATERIALS.clear()
    SOCKETS.clear()
    make_materials()


def export_figure(name, builder, near, far, size=1024):
    """Build, thin to the near budget, bake, and write name.glb with a
    `body` for close up, a `far` for the village view (same atlas) and, if
    the builder made one, the `weapon`."""
    body, weapon = builder()
    decimate(body, near)
    images = bake_atlas(body, size)
    team = [bool(m['team']) for m in body.data.materials]
    slots = [1 if team[p.material_index] else 0 for p in body.data.polygons]
    body.data.materials.clear()
    body.data.materials.append(game_material(f'{name}', images))
    body.data.materials.append(game_material(f'{name}_team', images))
    body.data.polygons.foreach_set('material_index', slots)

    body.name = 'body'
    distant = body.copy()
    distant.data = body.data.copy()
    distant.name = 'far'
    bpy.context.collection.objects.link(distant)
    decimate(distant, far)

    arm_data = bpy.data.armatures.new('rig')
    rig = bpy.data.objects.new('rig', arm_data)
    bpy.context.collection.objects.link(rig)
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    names = {g.name for o in (body, distant) for g in o.vertex_groups}
    for bone_name in sorted(names):
        bone = arm_data.edit_bones.new(bone_name)
        bone.head = P(J[bone_name])
        bone.tail = bone.head + Vector((0, 0, 0.05))
    bpy.ops.object.mode_set(mode='OBJECT')
    chosen = [rig, body, distant, *CUTOUTS]
    for o in (body, distant, *CUTOUTS):
        o.parent = rig
        o.modifiers.new('rig', 'ARMATURE').object = rig
    if weapon:
        weapon.name = 'weapon'
        chosen.append(weapon)
    bpy.ops.object.select_all(action='DESELECT')
    for o in chosen:
        o.select_set(True)

    target = ROOT / f'public/models/japan/{name}.glb'
    target.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(target), export_format='GLB', export_yup=True,
        export_skins=True, export_animations=False,
        # JPEG has no alpha, which the cutout cards are nothing without.
        export_image_format='WEBP' if CUTOUTS else 'JPEG',
        export_image_quality=88, use_selection=True)
    counts = []
    for o in (body, distant):
        o.data.calc_loop_triangles()
        counts.append(len(o.data.loop_triangles))
    print(f'EXPORTED {name} near={counts[0]} far={counts[1]} '
          f'bytes={target.stat().st_size}')
