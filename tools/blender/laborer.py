"""The working villager: builder, woodcutter and fisher share him.

Lean and wiry under a small straw hat: a short undyed jacket and leather
vest, a pleated knee-length hakama under an apron, wrapped shins and straw
sandals. The seat's colour is on the hat's brim, the vest's straps and
lapels, and the apron's edge.
"""

import math

import numpy as np
from mathutils import Vector

import samurai as S
from painter import (Part, band, curve, dyed, fill, line, loft, noise, over,
                     ramp, segment, tint)

V = S.V
SIDES = (1, -1)  # his left, his right
SKIN, SKIN_DEEP, HAIR = 0xB57B53, 0x6B3F28, 0x231812
LINEN, INDIGO = 0xBFBBAA, 0x2C3654
VEST, VEST_DEEP = 0x5C3B26, 0x24150C
SLATE, SLATE_HI, SLATE_LO = 0x66718E, 0xAEB5C8, 0x2E3449
APRON, SASH, LEATHER = 0x7E4B29, 0x8E3A22, 0x80502A
WRAP, STRAP, TABI = 0x39373F, 0xB0956A, 0x2B2831
STRAW, STRAW_DEEP = 0xBC9F6C, 0x6C5128


# --- Shapes ------------------------------------------------------------

def spread(n):
    """Angles round an upright ring, in degrees: 0 is the front, and the
    seam is at the back."""
    return [-180 + 360 * j / n for j in range(n)]


def pw(v, power):
    return math.copysign(abs(v) ** (2 / power), v)


def hoop(y, rx, front, back, angles, cx=0.0, cz=0.0, power=2.0):
    points = []
    for a in angles:
        s, c = math.sin(math.radians(a)), math.cos(math.radians(a))
        depth = front if c >= 0 else back
        points.append(V(cx + rx * pw(s, power), y, cz + depth * pw(c, power)))
    return points


def collar_ring(side, x, y, z, up, down, deep, n, power=2.0):
    """A ring round the T-posed arm at |x|; angle 0 is on top, 90 in front,
    and the seam is underneath."""
    points = []
    for j in range(n):
        a = math.radians(180 + 360 * j / n)
        c, s = math.cos(a), math.sin(a)
        reach = up if c >= 0 else down
        points.append(V(side * x, y + reach * pw(c, power),
                        z + deep * pw(s, power)))
    return points


def tube(part, path, radii, weight, n=6, team=None):
    """A tapering rod along `path`, closed to a point at its far end."""
    path = [Vector(p) for p in path]
    rings = []
    lean = None
    for i, (p, r) in enumerate(zip(path, radii)):
        along = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        if lean is None:
            lean = along.orthogonal().normalized()
        lean = (lean - along * lean.dot(along)).normalized()
        other = along.cross(lean)
        rings.append([p + (lean * math.cos(math.tau * j / n)
                           + other * math.sin(math.tau * j / n)) * r
                      for j in range(n)])
    rings.append([path[-1] + (path[-1] - path[-2]).normalized() * radii[-1]])
    loft(part, rings, weight, team=team)


def sheet(part, rows, weight, team=None, out=(0, 0, 1)):
    """A cloth panel from rows of points, facing `out`."""
    loft(part, rows, weight, closed=False, team=team,
         out=lambda middle, i, j: Vector(out))


# --- Weights -----------------------------------------------------------

def rigid(bone):
    return lambda p: {bone: 1.0}


def neck(p):
    t = S.smooth(1.715, 1.79, p.y)
    return {'chest': 0.7 * (1 - t), 'head': 0.3 + 0.7 * t}


def torso_weight(p):
    w = S.trunk(p)
    # The shoulders follow the arms part of the way.
    shoulder = 0.45 * S.smooth(0.15, 0.23, abs(p.x)) * S.smooth(1.50, 1.62, p.y)
    if shoulder > 0:
        w = {k: v * (1 - shoulder) for k, v in w.items()}
        w['upperarm.l' if p.x > 0 else 'upperarm.r'] = shoulder
    return w


def arm_weight(side):
    return S.arm('l' if side > 0 else 'r')


def sleeve_weight(side):
    up = 'upperarm.l' if side > 0 else 'upperarm.r'

    def w(p):
        t = S.smooth(0.19, 0.31, abs(p.x))
        # The pouch hanging under the arm stays partly with the ribs.
        hang = 0.35 * S.smooth(0.03, 0.09, 1.66 - p.y) * (1 - S.smooth(0.30, 0.46, abs(p.x)))
        t *= 1 - hang
        return {'chest': 1 - t, up: t}

    return w


def trouser_weight(side):
    s = 'l' if side > 0 else 'r'

    def w(p):
        if p.y >= 0.88:
            t = S.smooth(1.05, 0.88, p.y)
            middle = 1 - 0.5 * (1 - min(1.0, abs(p.x) / 0.07))
            t *= middle
            return {'hips': 1 - t, f'upperleg.{s}': t}
        knee = 0.5 * S.smooth(0.64, 0.50, p.y)
        return {f'upperleg.{s}': 1 - knee, f'lowerleg.{s}': knee}

    return w


def seat_weight(p):
    t = 0.6 * S.smooth(1.08, 0.92, p.y) * min(1.0, abs(p.x) / 0.12)
    return {'hips': 1 - t, 'upperleg.l' if p.x > 0 else 'upperleg.r': t}


def apron_weight(p):
    if p.y > 1.04:
        return {'hips': 1.0}
    t = 0.75 * S.smooth(1.04, 0.76, p.y)
    left = min(1.0, max(0.0, 0.5 + p.x / 0.13))
    return {'hips': 1 - t, 'upperleg.l': t * left, 'upperleg.r': t * (1 - left)}


def shin_weight(side):
    s = 'l' if side > 0 else 'r'

    def w(p):
        if p.y > 0.5:
            t = S.smooth(0.52, 0.66, p.y)
            return {f'lowerleg.{s}': 1 - t, f'upperleg.{s}': t}
        if p.y > 0.2:
            return {f'lowerleg.{s}': 1.0}
        t = S.smooth(0.2, 0.09, p.y)
        return {f'lowerleg.{s}': 1 - t, f'foot.{s}': t}

    return w


def foot_weight(side):
    return S.foot('l' if side > 0 else 'r')


# --- The head ----------------------------------------------------------

HEAD_ANGLES = [-180, -142, -104, -68, -32, 0, 32, 68, 104, 142]
# y, half width, depth in front, depth behind, centre z
HEAD = [(1.712, .078, .068, .078, -.006), (1.766, .060, .056, .066, -.006),
        (1.792, .061, .090, .070, -.004), (1.808, .076, .108, .078, 0),
        (1.838, .092, .106, .094, 0), (1.872, .103, .107, .108, 0),
        (1.898, .103, .104, .113, 0), (1.921, .108, .118, .117, 0),
        (1.968, .108, .109, .118, 0), (2.030, .090, .082, .100, -.004),
        (2.068, .052, .048, .062, -.008)]


def face_paint(t):
    p = t['p']
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    ax = np.abs(x)
    n = len(p)
    c = fill(n, SKIN)
    front = ramp(0.035, 0.062, z)

    c = over(c, 0xA85A3C, 0.4 * front * line(np.hypot((ax - .055) / 1.5, y - 1.862), .016, .012))
    c = tint(c, 0.74, front * line(segment(ax, y, (.094, 1.870), (.052, 1.832)), .006, .014))
    c = tint(c, 0.58, front * line(np.hypot((ax - .040) / 1.7, y - 1.901), .013, .008))
    # Eyes: a hard upper lid, a sliver of white and a dark centre.
    c = over(c, 0x180E0A, front * line(np.hypot((ax - .041) / 2.8, y - 1.8985), .0072, .0015))
    c = over(c, 0xD8C8AC, front * line(np.hypot((ax - .042) / 2.4, y - 1.8955), .0042, .001))
    c = over(c, 0x1C100A, front * line(np.hypot(ax - .039, y - 1.896), .0047, .001))
    c = tint(c, 1.24, front * line(segment(ax, y, (.024, 1.886), (.060, 1.888)), .0025, .003))
    # Heavy brows, drawn down toward the nose.
    brow = curve(ax, y, [(.012, 1.9115), (.038, 1.9225), (.078, 1.9235)])
    c = over(c, HAIR, front * line(brow, .0056, .002))
    c = tint(c, 0.70, front * line(segment(ax, y, (.006, 1.926), (.012, 1.908)), .002, .002))
    # Nose: a lit bridge between two shaded sides.
    c = tint(c, 1.20, front * line(segment(x, y, (0, 1.914), (0, 1.866)), .005, .005))
    c = tint(c, 0.68, front * line(segment(ax, y, (.015, 1.906), (.024, 1.862)), .004, .005))
    c = over(c, 0x38190F, front * line(np.hypot((ax - .014) / 1.3, y - 1.8535), .0042, .002))
    mouth = curve(x, y, [(-.034, 1.8255), (-.018, 1.8325), (0, 1.8315),
                         (.018, 1.8325), (.034, 1.8255)])
    c = over(c, 0x3A160E, front * line(mouth, .0034, .0015))
    c = tint(c, 1.18, front * line(segment(x, y, (-.014, 1.8235), (.014, 1.8235)), .004, .003))
    # Stubble, a drooping moustache and a chin tuft.
    jaw = ramp(1.852, 1.828, y) * ramp(-.01, .04, z)
    c = tint(c, 0.78, jaw * ramp(0.35, 0.75, noise(p, (240, 240, 240), 7)))
    moustache = curve(ax, y, [(.002, 1.8435), (.022, 1.8415), (.041, 1.828), (.049, 1.806)])
    c = over(c, 0x21150E, front * line(moustache, .0052, .003))
    c = over(c, 0x2A1B12, 0.92 * front * line(np.hypot(x / 1.5, y - 1.803), .0135, .008))
    # Hair: a high forehead, down past the ears, to the nape.
    hairline = np.interp(z, [-.13, -.03, .02, .06, .10, .14],
                         [1.795, 1.835, 1.895, 1.958, 1.990, 1.995])
    jitter = (noise(p, (130, 40, 130), 3) - 0.5) * 0.018
    sideburn = band(y, 1.846, 1.94) * band(z, .018, .048) * ramp(.082, .09, ax)
    hair = np.maximum(ramp(-.005, .005, y + jitter - hairline), sideburn)
    strands = ramp(0.55, 0.85, noise(p, (190, 26, 190), 5))
    c = over(c, HAIR, hair)
    c = over(c, 0x5A4230, hair * strands * 0.7)
    # The hat's cord, from over the ears to under the chin.
    cord = curve(z, y, [(.014, 1.965), (.030, 1.875), (.070, 1.815), (.112, 1.797)])
    c = over(c, 0x2C1B10, ramp(.045, .06, ax) * line(cord, .0036, .0015))
    c = over(c, 0x2C1B10, line(segment(x, y, (-.06, 1.800), (.06, 1.800)), .0032, .0015)
             * ramp(.07, .09, z))
    return c


def head():
    skull = Part('head', face_paint, density=1.9, ao_floor=0.62)
    rings = [hoop(y, rx, f, b, HEAD_ANGLES, cz=cz) for y, rx, f, b, cz in HEAD]
    # The eyes sit back under the brow.
    for i, (ring, row) in enumerate(zip(rings, HEAD)):
        for j in (4, 6):
            if row[0] == 1.898:
                ring[j].z -= .013
            if row[0] == 1.921:
                ring[j].z += .003
    rings.append([V(0, 2.084, -.010)])
    loft(skull, rings, neck)

    nose = Part('nose', face_paint, density=1.9, ao_floor=0.75)
    bridge, tip, base = V(0, 1.914, .113), V(0, 1.863, .137), V(0, 1.852, .108)
    wings = {s: V(s * .025, 1.855, .107) for s in SIDES}
    ids = {}
    for key, p in (('bridge', bridge), ('tip', tip), ('base', base),
                   (1, wings[1]), (-1, wings[-1])):
        ids[key] = nose.vert(p, {'head': 1.0})

    def flat(keys, out):
        face = [ids[k] for k in keys]
        uv = [((nose.verts[i].x + .028) / .056, (nose.verts[i].y - 1.848) / .07)
              for i in face]
        nose.face(face, uv, out=out)

    for s in SIDES:
        flat(('bridge', s, 'tip'), (s * 1, .3, .6))
        flat(('tip', s, 'base'), (s * .5, -1, .4))
    nose.size = [.06, .09]

    def ear_paint(t):
        p = t['p']
        c = fill(len(p), 0xA46A48)
        middle = np.hypot((p[:, 2] + .008) / .8, p[:, 1] - 1.890)
        return over(c, SKIN_DEEP, line(middle, .016, .008))

    ears = Part('ears', ear_paint, ao_floor=0.7)
    for s in SIDES:
        rim = [V(s * .101, 1.920, .006), V(s * .122, 1.925, -.014),
               V(s * .122, 1.884, -.028), V(s * .108, 1.852, -.004),
               V(s * .103, 1.878, .012)]
        hollow = ears.vert((s * .110, 1.887, -.006), {'head': 1.0})
        around = [ears.vert(p, {'head': 1.0}) for p in rim]
        at = 0.0 if s > 0 else 0.5

        def uv(i):
            q = ears.verts[i]
            return (at + (q.z + .032) / .1, (q.y - 1.848) / .082)

        for a, b in zip(around, around[1:] + around[:1]):
            face = [hollow, a, b]
            ears.face(face, [uv(i) for i in face], out=(s, 0, 0))
    ears.size = [.1, .08]

    def hair_paint(t):
        p = t['p']
        c = fill(len(p), HAIR)
        c = over(c, 0x5C4431, ramp(0.55, 0.85, noise(p, (200, 22, 200), 9)))
        return over(c, SASH, band(p[:, 1], 1.898, 1.922))

    tail = Part('tail', hair_paint)
    tube(tail, [(0, 1.955, -.100), (0, 1.915, -.142), (0, 1.848, -.162),
                (0, 1.762, -.148)], [.030, .034, .028, .008], rigid('head'))
    return [skull, nose, ears, tail]


# --- The hat -----------------------------------------------------------

HAT_CENTRE = -.008


def tilted(ring):
    """The brim comes down over the eyes in front."""
    for p in ring:
        p.y -= 0.014 + 0.095 * (p.z - HAT_CENTRE)
    return ring


def straw_paint(t):
    p = t['p']
    r = np.hypot(p[:, 0], p[:, 2] - HAT_CENTRE)
    a = np.arctan2(p[:, 0], p[:, 2] - HAT_CENTRE) / math.tau
    row = r / .0235
    cell = a * 34 + (np.floor(row) % 2) * 0.5
    c = fill(len(p), STRAW)
    # Woven in staggered courses: each straw a little its own colour.
    shade = noise(np.stack([np.floor(cell), np.floor(row), r * 0], axis=1) + 0.5,
                  (1, 1, 1), 11)
    c = tint(c, 0.76 + 0.40 * shade)
    c = over(c, STRAW_DEEP, line(np.minimum(row % 1, 1 - row % 1), .13, .07))
    c = over(c, STRAW_DEEP, 0.75 * line(np.minimum(cell % 1, 1 - cell % 1), .09, .05))
    c = over(c, 0x4A3318, line(r, .028, .006))
    # Weathered darker out toward the rim.
    c = tint(c, 1.06 - 0.30 * ramp(.07, .23, r))
    c = over(c, 0x2E1E0E, line(np.abs(r - .227), .005, .002))
    trim = 1 - 0.28 * line(np.abs(r - .2445), .0022, .001) - 0.4 * ramp(.255, .262, r)
    return dyed(c, t['team'], trim)


def under_paint(t):
    p = t['p']
    a = np.arctan2(p[:, 0], p[:, 2] - HAT_CENTRE) / math.tau
    c = fill(len(p), 0x8A6C3E)
    return over(c, 0x3E2A14, line(np.abs((a * 18) % 1 - 0.5), .1, .05))


def hat():
    round_ = spread(14)
    top = Part('hat', straw_paint, density=1.15, ao_floor=0.8)
    rows = [(2.176, .040), (2.097, .140), (2.030, .226), (2.006, .262)]
    rings = [[V(0, 2.178, HAT_CENTRE)]]
    rings += [tilted(hoop(y, r, r, r, round_, cz=HAT_CENTRE)) for y, r in rows]
    loft(top, rings, rigid('head'), team=lambda i, j: i == 3,
         out=lambda middle, i, j: Vector((middle.x, .5, middle.z - HAT_CENTRE)))
    under = Part('hat_under', under_paint, density=0.7, ao_floor=0.5)
    rings = [tilted(hoop(y, r, r, r, round_, cz=HAT_CENTRE))
             for y, r in ((2.003, .261), (2.058, .100))]
    loft(under, rings, rigid('head'), out=lambda middle, i, j: Vector((0, -1, 0)))
    return [top, under]


# --- Jacket, vest and sleeves ------------------------------------------

# y, half width, depth in front, depth behind, centre z
TORSO = [(1.095, .150, .108, .104, 0), (1.185, .134, .097, .095, 0),
         (1.30, .157, .112, .103, .004), (1.44, .191, .130, .112, .006),
         (1.56, .214, .128, .116, .004), (1.645, .222, .106, .108, 0),
         (1.700, .166, .086, .099, -.006), (1.748, .078, .070, .080, -.006)]


def torso_point(y, angle, grow=0.0):
    rx, front, back, cz = S.table(TORSO, y)
    return hoop(y, rx + grow, front + grow, back + grow, [angle], cz=cz,
                power=2.4)[0]


def fold(c, x, y, a, b, width=.008, depth=0.34):
    """A painted crease: shadow along a-b with its lit lip beside it."""
    c = tint(c, 1 - depth, line(segment(x, y, a, b), width * .6, width * .7))
    lip = line(segment(x, y, (a[0], a[1] + width * 1.7), (b[0], b[1] + width * 1.7)),
               width * .5, width * .7)
    return tint(c, 1 + depth * .6, lip)


def jacket_paint(t):
    p = t['p']
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    ax = np.abs(x)
    c = fill(len(p), LINEN)
    c = tint(c, 0.9 + 0.2 * noise(p, (16, 9, 16), 21))
    for a, b in (((.185, 1.565), (.075, 1.36)), ((.175, 1.47), (.105, 1.255)),
                 ((.075, 1.33), (.025, 1.20)), ((.17, 1.31), (.13, 1.215))):
        c = fold(c, ax, y, a, b)
    # Bunched where the sash pulls it in.
    gather = np.sin(y * 190 + np.sin(x * 55) * 2.2)
    c = tint(c, 1 + 0.22 * gather * band(y, 1.12, 1.25, .02))
    front = ramp(.03, .06, z)
    half = np.clip((y - 1.43) * 0.34, 0, None)
    inside = front * ramp(-.003, .003, half - ax) * ramp(1.43, 1.44, y)
    chest = fill(len(p), SKIN)
    chest = tint(chest, 0.7, line(segment(x, y, (0, 1.66), (0, 1.47)), .003, .005))
    pec = curve(ax, y, [(0, 1.565), (.04, 1.553), (.10, 1.578)])
    chest = tint(chest, 0.68, line(pec, .004, .007))
    chest = tint(chest, 1.18, line(curve(ax, y, [(.015, 1.60), (.075, 1.605)]), .008, .014))
    c = c + (chest - c) * inside[:, None]
    # The collar band: down both sides of the opening, one side crossing over.
    lapel = front * line(np.abs(ax - half - .013), .014, .002) * ramp(1.43, 1.44, y)
    cross = front * line(segment(x, y, (.012, 1.455), (-.085, 1.19)), .015, .002)
    nape = (1 - ramp(-.03, 0.0, z)) * ramp(1.712, 1.722, y)
    collar = np.maximum(np.maximum(lapel, cross), nape)
    c = over(c, INDIGO, collar)
    edge = front * line(np.abs(ax - half - .028), .003, .0015) * ramp(1.44, 1.45, y)
    return over(c, 0x15182A, edge)


def vest_paint(t):
    p = t['p']
    x, y = p[:, 0], p[:, 1]
    ax = np.abs(x)
    u, v = t['u'], t['v']
    c = fill(len(p), VEST)
    c = tint(c, 0.78 + 0.44 * noise(p, (28, 20, 28), 31))
    c = over(c, 0x96704C, 0.55 * ramp(0.62, 0.86, noise(p, (55, 40, 55), 33)))
    c = fold(c, ax, y, (.20, 1.50), (.11, 1.24), .007, 0.38)
    c = fold(c, x, y, (-.03, 1.58), (-.012, 1.20), .006, 0.3)
    c = over(c, VEST_DEEP, line(np.abs(y - 1.176), .004, .0015))
    stitch = ramp(0.45, 0.55, (u * 90) % 1)
    c = over(c, 0xC9A878, line(np.abs(y - 1.192), .0022, .001) * stitch)
    trim = 1 - 0.38 * line(np.minimum(u, 1 - u), .006, .003) - 0.25 * ramp(.55, .8, noise(p, (90, 90, 90), 35))
    return dyed(c, t['team'], trim)


def strap_paint(t):
    u = t['u']
    edge = line(np.minimum(u, 1 - u), .12, .06)
    weave = 0.12 * np.sin(t['p'][:, 1] * 620)
    return dyed(fill(len(u), SASH), t['team'], 1.04 - 0.4 * edge + weave)


def sleeve_paint(t):
    p = t['p']
    ax, u = np.abs(p[:, 0]), t['u']
    c = fill(len(p), LINEN)
    c = tint(c, 0.9 + 0.2 * noise(p, (16, 12, 16), 41))
    crease = np.sin(ax * 150 + np.sin(u * math.tau * 2) * 2.6)
    c = tint(c, 1 + 0.2 * crease * band(ax, .34, .47, .02))
    # Folds fanning from the shoulder seam.
    for at in (0.18, 0.34, 0.66, 0.82):
        run = np.abs(u - at - (ax - .24) * 0.28)
        c = tint(c, 0.72, line(run, .014, .022) * band(ax, .23, .45, .03))
        c = tint(c, 1.2, line(np.abs(run - .045), .012, .018) * band(ax, .23, .45, .03))
    c = over(c, VEST_DEEP, line(np.abs(ax - .222), .004, .002))
    c = over(c, INDIGO, ramp(.480, .484, ax))
    return over(c, 0x8D94B0, line(np.abs(ax - .4815), .0022, .001))


def upper_body():
    jacket = Part('jacket', jacket_paint, density=1.15)
    rings = [[torso_point(row[0], a) for a in spread(12)] for row in TORSO]
    loft(jacket, rings, torso_weight)

    vest = Part('vest', vest_paint, density=1.05)
    # y, how far each front edge stands open, in degrees
    opening = [(1.155, 15), (1.30, 17), (1.44, 24), (1.56, 33), (1.645, 41),
               (1.703, 50)]
    rows = []
    for y, gap in opening:
        angles = [gap, gap + 9, max(gap + 20, 68), 94, 122, 151, 180, 209, 238,
                  266, min(340 - gap, 292), 351 - gap, 360 - gap]
        rows.append([torso_point(y, a, .014) for a in angles])
    loft(vest, rows, torso_weight, closed=False, team=lambda i, j: j in (0, 11),
         out=lambda middle, i, j: Vector((middle.x, 0, middle.z)))

    straps = Part('straps', strap_paint, density=1.0)
    # (angle, y) up the back and over the shoulder to meet the lapel
    path = [(171, 1.165), (158, 1.30), (141, 1.44), (126, 1.56), (113, 1.645),
            (96, 1.704), (66, 1.690)]
    for s in SIDES:
        rows = [[torso_point(y, s * (a - 6), .022), torso_point(y, s * (a + 6), .022)]
                for a, y in path]
        loft(straps, rows, torso_weight, closed=False, team=lambda i, j: True,
             out=lambda middle, i, j: Vector((middle.x, .4, middle.z)))
    straps.size = [.12, straps.size[1]]

    sleeves = Part('sleeves', sleeve_paint, density=0.9)
    # |x|, centre y, reach up, reach down, half depth
    cut = [(.185, 1.642, .030, .070, .076), (.252, 1.650, .052, .086, .081),
           (.338, 1.658, .063, .099, .078), (.430, 1.660, .060, .108, .074),
           (.483, 1.660, .064, .117, .078), (.508, 1.660, .067, .121, .081)]
    for s in SIDES:
        rings = [collar_ring(s, x, y, -.008, up, down, deep, 10)
                 for x, y, up, down, deep in cut]
        loft(sleeves, rings, sleeve_weight(s))
    sleeves.size = [sleeves.size[0] * 2, sleeves.size[1] / 2]
    for part in (sleeves,):
        _split_sides(part)
    return [jacket, vest, straps, sleeves]


def _split_sides(part):
    """Give a part lofted once per side two columns of its rectangle, so the
    two do not paint over each other."""
    for i, face in enumerate(part.faces):
        right = sum(part.verts[k].x for k in face) < 0
        part.cells[i] = (0.5 if right else 0.0, 0.5)


# --- Arms and hands ----------------------------------------------------

def arm_paint(t):
    p = t['p']
    ax, u = np.abs(p[:, 0]), t['u']
    c = fill(len(p), SKIN)
    c = tint(c, 0.9 + 0.2 * noise(p, (34, 34, 34), 51))
    # Sinew: grooves running the length of the forearm and upper arm.
    for at, lo, hi in ((.36, .58, .68), (.64, .57, .67), (.50, .46, .55)):
        run = np.abs(u - at - 0.35 * (ax - lo))
        c = tint(c, 0.72, line(run, .012, .024) * band(ax, lo, hi, .02))
        c = tint(c, 1.18, line(np.abs(run - .06), .016, .026) * band(ax, lo, hi, .02))
    c = tint(c, 0.74, band(ax, .565, .583, .006) * 0.7)
    leather = ramp(.676, .680, ax)
    wrap = fill(len(p), LEATHER)
    wrap = tint(wrap, 0.82 + 0.36 * noise(p, (60, 60, 60), 53))
    for at in (.700, .752, .806, .852):
        wrap = over(wrap, 0x2C180C, band(ax, at, at + .011, .0015))
        wrap = over(wrap, 0xC08A54, band(ax, at + .012, at + .017, .0015))
    # Lacing up the outside.
    lace = np.minimum(np.abs(((ax * 21 + u * 5) % 1) - 0.5),
                      np.abs(((ax * 21 - u * 5) % 1) - 0.5))
    wrap = over(wrap, STRAP, line(lace, .07, .04) * band(u, .40, .60, .02))
    wrap = over(wrap, 0x1E1008, line(np.abs(ax - .6795), .0035, .0015))
    return c + (wrap - c) * leather[:, None]


# The haft each hand closes round: along z, through the weapon slot.
GRIP = (.983, 1.619, -.004)


def hand_paint(t):
    p = t['p']
    ax, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]
    reach = np.hypot(ax - GRIP[0], y - GRIP[1])
    c = fill(len(p), SKIN)
    c = tint(c, 0.9 + 0.2 * noise(p, (60, 60, 60), 61))
    outer = ramp(.040, .047, reach) * ramp(.945, .965, ax + np.clip(1.66 - y, 0, None))
    for off in (-.027, 0.0, .027):
        gap = np.abs(z - GRIP[2] - off)
        c = over(c, SKIN_DEEP, line(gap, .0028, .002) * outer)
        c = tint(c, 1.18, line(np.abs(gap - .008), .003, .004) * outer)
    # Knuckles, and the joints below them.
    c = tint(c, 1.22, band(ax, .994, 1.016, .006) * ramp(1.63, 1.65, y) * 0.8)
    c = tint(c, 0.74, band(y, 1.590, 1.598, .003) * ramp(1.0, 1.015, ax))
    return over(c, LEATHER, 1 - ramp(.884, .890, ax))


def hand(part, side, haft):
    weight = rigid('hand.l' if side > 0 else 'hand.r')
    # |x|, centre y, reach up, reach down, half width
    palm = [(.868, 1.660, .031, .031, .036), (.915, 1.664, .032, .027, .053),
            (.966, 1.668, .030, .019, .058), (1.000, 1.662, .022, .016, .054)]
    rings = [collar_ring(side, x, y, GRIP[2], up, down, deep, 8, power=2.7)
             for x, y, up, down, deep in palm]
    rings.append([V(side * 1.008, 1.660, GRIP[2])])
    loft(part, rings, weight)
    # Four fingers as one curl round the haft: angle from straight up.
    curl = [(12, .033, .052), (55, .032, .055), (95, .031, .055), (138, .028, .053),
            (182, .026, .050), (222, .024, .046), (250, .019, .040)]
    inner = haft + .001

    def at(phi, r, off):
        a = math.radians(phi)
        return V(side * (GRIP[0] + math.sin(a) * r), GRIP[1] + math.cos(a) * r,
                 GRIP[2] + off)

    rings = [[at(phi, inner, -w * .8), at(phi, inner + thick * .55, -w),
              at(phi, inner + thick, -w * .7), at(phi, inner + thick, w * .7),
              at(phi, inner + thick * .55, w), at(phi, inner, w * .8)]
             for phi, thick, w in curl]
    rings.append([at(264, inner + .008, 0)])
    loft(part, rings, weight)
    # The thumb, from the heel of the hand round under the haft.
    thumb = [(.918, 1.650, .040), (.944, 1.622, .062), (.968, 1.597, .060),
             (.988, 1.584, .052)]
    tube(part, [(side * x, y, z) for x, y, z in thumb], [.024, .022, .018, .012], weight)


def arms():
    skin = Part('arms', arm_paint, density=1.0)
    # |x|, half height, half depth, centre y, centre z
    cut = [(.40, .052, .052, 1.660, -.006), (.50, .047, .050, 1.659, -.012),
           (.575, .039, .042, 1.658, -.018), (.634, .058, .056, 1.660, -.014),
           (.674, .054, .052, 1.660, -.012), (.682, .062, .060, 1.660, -.012),
           (.762, .048, .050, 1.660, -.008), (.842, .035, .042, 1.660, -.005),
           (.880, .035, .042, 1.660, -.004)]
    for s in SIDES:
        rings = [collar_ring(s, x, y, z, r, r, deep, 8) for x, r, deep, y, z in cut]
        loft(skin, rings, arm_weight(s))
    skin.size = [skin.size[0] * 2, skin.size[1] / 2]
    _split_sides(skin)

    fists = [Part('hand_l', hand_paint, density=1.25),
             Part('hand_r', hand_paint, density=1.25)]
    hand(fists[0], 1, .005)
    hand(fists[1], -1, .029)
    for f in fists:
        # Three lofts share one rectangle: give each its own strip.
        _strips(f, (48, 48, None))
        f.size = [.34, .12]
    return [skin, *fists]


def _strips(part, counts):
    """Spread the faces of several lofts across one rectangle, side by side.
    `counts` is how many faces each has; None takes the rest."""
    start = 0
    for k, count in enumerate(counts):
        stop = len(part.faces) if count is None else start + count
        for i in range(start, stop):
            part.cells[i] = (k / len(counts), 1 / len(counts))
        start = stop


# --- Hakama, apron and sash --------------------------------------------

def pleats(t, count):
    """Deep painted pleats that follow the folds in the mesh."""
    p = t['p']
    y = p[:, 1]
    phase = (t['u'] * count / 2) % 1
    ridge = np.abs(phase - 0.5) * 2  # 1 on a ridge, 0 in the valley
    c = fill(len(p), SLATE_LO)
    c = over(c, SLATE, ramp(0.12, 0.55, ridge))
    c = over(c, SLATE_HI, ramp(0.70, 0.98, ridge))
    c = over(c, 0x12141F, line(ridge, .07, .05))
    c = tint(c, 0.86 + 0.28 * noise(p, (45, 8, 45), 71))
    which = np.floor(t['u'] * count / 2 + 0.5)
    own = noise(np.stack([which, np.sign(p[:, 0]), which * 0], axis=1) + 0.5,
                (1, 1, 1), 75)
    c = tint(c, 0.82 + 0.34 * own)
    # Creases where the cloth breaks over the thigh and gathers at the knee.
    wave = np.sin(t['u'] * math.tau * 3) * .018
    for at, deep in ((.905, .30), (.665, .34), (.580, .22)):
        c = tint(c, 1 - deep, line(np.abs(y - at - wave), .006, .010))
        c = tint(c, 1 + deep * .7, line(np.abs(y - at - wave - .018), .005, .009))
    # Road dust on the hem, and the hem's own stitched edge.
    c = over(c, 0x6E5C42, 0.55 * ramp(.62, .49, y) * noise(p, (24, 24, 24), 73) * 1.5)
    return c


def hakama_paint(t):
    c = pleats(t, 14)
    y = t['p'][:, 1]
    c = over(c, 0x171A28, line(np.abs(y - .512), .006, .002))
    return over(c, 0x9AA0B4, line(np.abs(y - .524), .0025, .001))


def seat_paint(t):
    return pleats(t, 16)


def apron_paint(t):
    p = t['p']
    x, y, u, v = p[:, 0], p[:, 1], t['u'], t['v']
    c = fill(len(p), APRON)
    c = tint(c, 0.76 + 0.48 * noise(p, (24, 18, 24), 81))
    c = over(c, 0xB98A58, 0.5 * ramp(0.62, 0.88, noise(p, (60, 45, 60), 83)))
    for at in (0.34, 0.68):
        c = tint(c, 0.62, line(np.abs(u - at - 0.05 * np.sin(v * 5)), .025, .04) * ramp(.05, .35, v))
        c = tint(c, 1.25, line(np.abs(u - at - .085), .018, .035) * ramp(.05, .35, v))
    c = over(c, 0x3A2010, line(np.abs(y - 1.045), .004, .0015))
    stitch = ramp(0.4, 0.6, (y * 48) % 1)
    c = over(c, 0xE0C294, line(np.abs(np.abs(u - .5) - .285), .006, .003) * stitch)
    trim = 1 - 0.3 * ramp(0.55, 0.8, noise(p, (80, 80, 80), 85))
    return dyed(c, t['team'], trim)


def sash_paint(t):
    p = t['p']
    a = np.arctan2(p[:, 0], p[:, 2]) / math.tau
    twist = (a * 34 + p[:, 1] * 46) % 1
    c = fill(len(p), SASH)
    c = over(c, 0xD0703E, 0.75 * line(np.abs(twist - 0.3), .14, .12))
    c = over(c, 0x34120A, line(np.abs(twist - 0.8), .09, .07))
    return c


def pouch_paint(t):
    p = t['p']
    y, z = p[:, 1], p[:, 2]
    c = fill(len(p), LEATHER)
    c = tint(c, 0.78 + 0.44 * noise(p, (50, 50, 50), 91))
    c = over(c, 0x241208, line(np.abs(y - 1.052 - 2.4 * (z - .01) ** 2), .004, .0015))
    c = tint(c, 1.2, ramp(1.056, 1.066, y))
    return over(c, 0xE0C090, line(np.hypot(y - 1.040, z - .010), .009, .002))


def lower_body():
    seat = Part('seat', seat_paint, density=0.75)
    round_ = spread(16)
    rings = []
    for y, rx, front, back in ((1.168, .146, .106, .106), (1.085, .180, .130, .128),
                               (0.985, .194, .138, .138), (0.925, .150, .105, .105)):
        ring = hoop(y, rx, front, back, round_, power=2.2)
        for j, p in enumerate(ring):
            if j % 2:
                p.x *= .945
                p.z *= .945
        rings.append(ring)
    loft(seat, rings, seat_weight)

    legs = Part('hakama', hakama_paint, density=0.85)
    # y, half width, half depth, centre |x|, centre z
    cut = [(1.040, .082, .118, .084, 0), (0.900, .113, .136, .108, 0),
           (0.740, .124, .141, .128, .004), (0.600, .124, .139, .139, .008),
           (0.486, .120, .134, .146, .008)]
    for s in SIDES:
        rings = []
        for y, rx, rz, cx, cz in cut:
            ring = hoop(y, rx, rz, rz, spread(14), cx=s * cx, cz=cz)
            if y < 1.0:
                for j, p in enumerate(ring):
                    if j % 2:
                        p.x = s * cx + (p.x - s * cx) * .86
                        p.z = cz + (p.z - cz) * .86
            rings.append(ring)
        loft(legs, rings, trouser_weight(s))
    legs.size = [legs.size[0] * 2, legs.size[1] / 2]
    _split_sides(legs)

    apron = Part('apron', apron_paint, density=1.0)
    # y, depth, half width
    drop = [(1.130, .128, .084), (1.045, .150, .086), (0.930, .166, .090),
            (0.820, .164, .093), (0.718, .158, .096), (0.694, .157, .096)]
    rows = [[V(w * f, y, z - 1.5 * (w * f) ** 2) for f in (-1, -.78, -.3, .3, .78, 1)]
            for y, z, w in drop]
    sheet(apron, rows, apron_weight, team=lambda i, j: j in (0, 4) or i == 4)

    flap = Part('flap', apron_paint, density=0.7)
    drop = [(1.130, -.124, .074), (1.030, -.150, .078), (0.920, -.158, .082),
            (0.820, -.158, .084), (0.796, -.157, .084)]
    rows = [[V(w * f, y, z + 1.5 * (w * f) ** 2) for f in (-1, -.34, .34, 1)]
            for y, z, w in drop]
    sheet(flap, rows, apron_weight, team=lambda i, j: i == 3, out=(0, 0, -1))

    sash = Part('sash', sash_paint, density=1.0)
    rings = [hoop(y, rx, rz, rz, spread(16), power=2.4)
             for y, rx, rz in ((1.092, .160, .118), (1.112, .170, .126),
                               (1.158, .164, .122), (1.182, .146, .108))]
    loft(sash, rings, S.trunk)

    knot = Part('knot', sash_paint, density=1.0)
    tube(knot, [(.030, 1.150, .122), (.056, 1.136, .150), (.086, 1.140, .126)],
         [.020, .032, .016], rigid('hips'))
    for top, low in (((.052, 1.125, .152), (.040, 0.965, .182)),
                     ((.064, 1.128, .150), (.104, 0.990, .172))):
        middle = (Vector(top) + Vector(low)) / 2 + Vector((0, 0, .014))
        tube(knot, [top, middle, low], [.014, .016, .013], apron_weight, n=4)
    _strips(knot, (24, 12, None))

    pouch = Part('pouch', pouch_paint, density=1.0)
    rings = [hoop(y, rx, rz, rz, spread(8), cx=-.196, cz=.012, power=3.0)
             for y, rx, rz in ((1.095, .020, .046), (1.080, .034, .060),
                               (1.000, .040, .064), (0.975, .026, .048))]
    rings = [[V(-.196, 1.100, .012)], *rings, [V(-.196, 0.968, .012)]]
    loft(pouch, rings, rigid('hips'))
    return [seat, legs, apron, flap, sash, knot, pouch]


# --- Shins and feet ----------------------------------------------------

def shin_paint(t):
    p = t['p']
    y, u = p[:, 1], t['u']
    c = fill(len(p), WRAP)
    c = tint(c, 0.82 + 0.36 * noise(p, (50, 50, 50), 101))
    lap = (y * 23 + 0.35 * np.sin(u * math.tau)) % 1
    c = over(c, 0x141318, line(lap, .10, .05))
    c = tint(c, 1.45, line(np.abs(lap - 0.22), .08, .07))
    cross = np.minimum(np.abs(((y * 9 + u * 3) % 1) - 0.5),
                       np.abs(((y * 9 - u * 3) % 1) - 0.5))
    c = over(c, STRAP, line(cross, .055, .025) * band(u, .30, .70, .02) * band(y, .17, .50, .01))
    for at in (.170, .500):
        c = over(c, STRAP, band(y, at, at + .022, .002))
        c = over(c, 0x2A1C0E, line(np.abs(y - at - .011), .0022, .001))
    return c


def foot_paint(t):
    p = t['p']
    y, z = p[:, 1], p[:, 2]
    # Across the foot, positive toward his other foot.
    inward = (np.abs(p[:, 0]) - .115) * -1
    c = fill(len(p), TABI)
    c = tint(c, 0.82 + 0.36 * noise(p, (60, 60, 60), 111))
    c = over(c, 0x0C0B10, line(np.abs(inward - .016), .0035, .0015) * ramp(.062, .075, z))
    top = ramp(.036, .048, y)
    for end in ((.052, -.020), (-.052, -.012)):
        c = over(c, STRAW, top * line(segment(inward, z, (.016, .082), end), .0075, .002))
    c = over(c, STRAW, band(y, .098, .114, .002) * (1 - ramp(-.02, .0, z)))
    return c


def sole_paint(t):
    p = t['p']
    z = p[:, 2]
    c = fill(len(p), STRAW)
    c = over(c, STRAW_DEEP, line(np.abs((z * 56) % 1 - 0.5), .13, .08))
    c = tint(c, 0.8 + 0.4 * noise(p, (80, 80, 80), 121))
    return tint(c, 0.6, ramp(.012, .004, p[:, 1]))


def feet():
    shins = Part('shins', shin_paint, density=1.0)
    # y, half width, depth in front, depth behind, centre |x|, centre z
    cut = [(0.645, .052, .050, .052, .124, .012), (0.525, .061, .052, .062, .120, .008),
           (0.405, .060, .048, .068, .117, -.016), (0.270, .042, .040, .047, .115, -.040),
           (0.170, .037, .039, .042, .115, -.058), (0.085, .041, .046, .046, .115, -.066)]
    for s in SIDES:
        rings = [hoop(y, rx, f, b, spread(8), cx=s * cx, cz=cz)
                 for y, rx, f, b, cx, cz in cut]
        loft(shins, rings, shin_weight(s))
    shins.size = [shins.size[0] * 2, shins.size[1] / 2]
    _split_sides(shins)

    tabi = Part('feet', foot_paint, density=0.9)
    soles = Part('soles', sole_paint, density=0.8)
    # z, half width, top
    run = [(-.126, .030, .070), (-.098, .046, .126), (-.052, .050, .122),
           (-.004, .052, .076), (.052, .056, .062), (.092, .049, .050),
           (.116, .024, .040)]
    for s in SIDES:
        rings = [[V(s * .115 + w * pw(math.sin(a), 2.6),
                    (top + .022) / 2 + (top - .022) / 2 * pw(math.cos(a), 2.6), z)
                  for a in (math.pi + math.tau * j / 8 for j in range(8))]
                 for z, w, top in run]
        rings = [[V(s * .115, .045, -.134)], *rings, [V(s * .115, .032, .126)]]
        loft(tabi, rings, foot_weight(s))
        rings = [[V(s * .115 - w - .009, .001, z), V(s * .115 - w - .009, .024, z),
                  V(s * .115 + w + .009, .024, z), V(s * .115 + w + .009, .001, z)]
                 for z, w, _ in run]
        rings = [[V(s * .115, .012, -.138)], *rings, [V(s * .115, .012, .130)]]
        loft(soles, rings, foot_weight(s))
    for part in (tabi, soles):
        part.size = [part.size[0] * 2, part.size[1] / 2]
        _split_sides(part)
    return [shins, tabi, soles]


def parts():
    return [*head(), *hat(), *upper_body(), *arms(), *lower_body(), *feet()]
