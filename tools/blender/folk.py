"""The parts the painted people are put together from.

Each maker takes its paint, so a farmer's jacket and a brigand's are the same
cut in different cloth. Points are in the game's rig space, arms out level.
"""

import math

import numpy as np
from mathutils import Vector

import samurai as S
from laborer import (GRIP, HEAD, HEAD_ANGLES, SIDES, TORSO, arm_weight,
                     apron_weight, collar_ring, foot_weight, hand, hoop, neck,
                     pw, rigid, seat_weight, shin_weight, sleeve_weight,
                     spread, torso_point, torso_weight, trouser_weight, tube,
                     _split_sides, _strips)
from painter import (Part, band, columns, curve, dyed, fill, line, loft,
                     noise, over, ramp, segment, tint)

V = S.V


# --- Paint -------------------------------------------------------------

def team_or(base, t, shade=1.0):
    """The seat's colour on the faces marked for it, `base` on the rest."""
    return dyed(base, t['team'], shade)


def folds(c, t, count, depth=0.26, phase=0.0):
    """Long creases running down a loft."""
    u, v = t['u'], t['v']
    run = np.sin((u * count + phase) * math.tau + np.sin(v * 7 + u * 11) * 1.4)
    c = tint(c, 1 - depth, ramp(.45, .95, run))
    return tint(c, 1 + depth * .7, ramp(.55, .98, -run))


def cloth(base, count=5, depth=0.24, weave=0.1, hem=None, patches=None,
          stripes=None, seed=0):
    """Woven cloth with its creases, as a paint. Faces marked for the seat
    keep the creases and take its colour."""

    def paint(t):
        p = t['p']
        c = fill(len(p), base)
        c = tint(c, 1 - weave + 2 * weave * noise(p, (22, 12, 22), 301 + seed))
        if stripes:
            colour, per = stripes
            c = over(c, colour, line(np.abs(((t['u'] * per) % 1) - .5), .16, .03))
        if patches:
            at = ramp(.62, .68, noise(p, (11, 11, 11), 303 + seed))
            c = over(c, patches, at)
            c = tint(c, 0.6, line(np.abs(noise(p, (11, 11, 11), 303 + seed) - .645),
                                  .006, .004))
        c = folds(c, t, count, depth, seed * .13)
        if hem:
            c = over(c, hem, ramp(.90, .93, t['v']))
        grey = folds(fill(len(p), 0xFFFFFF), t, count, depth * .8, seed * .13)[:, 0]
        if stripes:
            grey = grey * (1 - .35 * line(np.abs(((t['u'] * stripes[1]) % 1) - .5),
                                          .16, .03))
        return team_or(c, t, grey)

    return paint


def flesh(base, deep=0x6B3F28, soot=None, seed=0):
    """Bare skin, with the grooves between the muscles along it."""

    def paint(t):
        p, u, v = t['p'], t['u'], t['v']
        c = fill(len(p), base)
        c = tint(c, 0.9 + 0.2 * noise(p, (30, 30, 30), 311 + seed))
        ax = np.abs(p[:, 0])
        for at, lo, hi in ((.36, .56, .70), (.64, .58, .72), (.50, .30, .50),
                           (.30, .24, .46), (.72, .26, .44)):
            run = np.abs(u - at - .3 * (ax - lo))
            c = tint(c, 0.76, line(run, .012, .026) * band(ax, lo, hi, .03))
            c = tint(c, 1.16, line(run - .06, .016, .028) * band(ax, lo, hi, .03))
        c = over(c, deep, 0.45 * line(np.abs(ax - .575), .008, .014))
        if soot:
            c = over(c, soot, 0.6 * ramp(.58, .86, noise(p, (14, 14, 14), 313)))
        return c

    return paint


def chest_flesh(base, deep, soot=None, hair=None):
    """A bare trunk: breast, ribs and the ladder of the belly."""

    def paint(t):
        p = t['p']
        x, y, z = p[:, 0], p[:, 1], p[:, 2]
        ax = np.abs(x)
        front = ramp(.02, .05, z)
        c = fill(len(p), base)
        c = tint(c, 0.9 + 0.2 * noise(p, (26, 26, 26), 321))
        pec = curve(ax, y, [(0, 1.512), (.050, 1.488), (.125, 1.508), (.185, 1.565)])
        c = over(c, deep, 0.75 * front * line(pec, .0085, .008))
        c = tint(c, 1.2, front * line(curve(ax, y, [(.02, 1.57), (.10, 1.57)]), .018, .03))
        c = over(c, deep, 0.55 * front * line(segment(x, y, (0, 1.64), (0, 1.15)), .004, .007))
        for at in (1.405, 1.335, 1.265):
            c = over(c, deep, 0.55 * front * line(segment(ax, y, (.008, at), (.070, at + .006)),
                                                  .0048, .007))
            c = tint(c, 1.14, front * line(np.hypot((ax - .038) / 1.7, y - at - .034),
                                           .014, .018))
        c = over(c, deep, 0.45 * front * line(segment(ax, y, (.092, 1.42), (.070, 1.19)), .004, .008))
        c = over(c, deep, 0.5 * front * line(curve(ax, y, [(.02, 1.64), (.09, 1.68)]), .006, .008))
        # Down the back, the spine and the blades.
        rear = ramp(.02, .05, -z)
        c = over(c, deep, 0.55 * rear * line(ax, .006, .012))
        c = over(c, deep, 0.4 * rear * line(curve(ax, y, [(.03, 1.58), (.10, 1.52), (.15, 1.40)]),
                                             .007, .014))
        if hair:
            mat = ramp(.5, .85, noise(p, (150, 60, 150), 323))
            c = over(c, hair, front * mat * line(np.hypot(x / 1.5, y - 1.53), .06, .05))
        if soot:
            c = over(c, soot, 0.55 * ramp(.58, .86, noise(p, (14, 14, 14), 325)))
        return c

    return paint


def leather(base=0x5C3B26, lo=0x24150C, studs=None, stitch=True):
    def paint(t):
        p, u, v = t['p'], t['u'], t['v']
        c = fill(len(p), base)
        c = tint(c, 0.76 + 0.48 * noise(p, (30, 24, 30), 331))
        c = over(c, 0xA9805A, 0.45 * ramp(0.64, 0.88, noise(p, (62, 46, 62), 333)))
        c = over(c, lo, line(np.minimum(v, 1 - v), .05, .02))
        if stitch:
            dash = ramp(.45, .55, (u * 70) % 1)
            c = over(c, 0xC7A77B, line(np.abs(np.minimum(v, 1 - v) - .11), .012, .006) * dash)
        if studs:
            colour, count = studs
            for row in (.30, .70):
                dot = np.hypot((((u * count) % 1) - .5) / count * 3.0, (v - row) * .5)
                c = over(c, lo, line(dot, .034, .008))
                c = over(c, colour, line(dot, .022, .006))
        return team_or(c, t, 1.0 - .4 * line(np.minimum(v, 1 - v), .06, .03))

    return paint


def wraps(base=0x39373F, cord=0xB0956A, turns=23, cross=True):
    """Cloth bound round a limb in turns, tied with crossed cord."""

    def paint(t):
        p, u = t['p'], t['u']
        along = np.where(np.abs(p[:, 1] - 1.66) < .12, np.abs(p[:, 0]), p[:, 1])
        c = fill(len(p), base)
        c = tint(c, 0.82 + 0.36 * noise(p, (50, 50, 50), 341))
        lap = (along * turns + 0.35 * np.sin(u * math.tau)) % 1
        c = over(c, 0x120F0C, 0.8 * line(lap, .10, .05))
        c = tint(c, 1.4, line(lap - 0.22, .08, .07))
        if cross:
            lace = np.minimum(np.abs(((along * 9 + u * 3) % 1) - 0.5),
                              np.abs(((along * 9 - u * 3) % 1) - 0.5))
            c = over(c, cord, line(lace, .055, .025) * band(u, .28, .72, .02))
        return team_or(c, t, 1.1 - 0.4 * line(lap, .12, .06))

    return paint


def straw(base=0xBC9F6C, deep=0x6C5128, centre=(0.0, -0.008), course=.026):
    """Plaited straw laid round a hat's crown."""

    def paint(t):
        p = t['p']
        r = np.hypot(p[:, 0] - centre[0], p[:, 2] - centre[1])
        a = np.arctan2(p[:, 0] - centre[0], p[:, 2] - centre[1]) / math.tau
        row = r / course
        cell = a * 40 + (np.floor(row) % 2) * 0.5
        c = fill(len(p), base)
        shade = noise(np.stack([np.floor(cell), np.floor(row), r * 0], axis=1) + 0.5,
                      (1, 1, 1), 351)
        c = tint(c, 0.76 + 0.40 * shade)
        c = over(c, deep, line(np.minimum(row % 1, 1 - row % 1), .13, .07))
        c = over(c, deep, 0.75 * line(np.minimum(cell % 1, 1 - cell % 1), .09, .05))
        c = tint(c, 1.08 - 0.30 * ramp(.10, .34, r))
        c = over(c, 0x33220F, line(np.abs(t['v'] - .985), .03, .01))
        return team_or(c, t, 1.0 - 0.3 * line(np.minimum(row % 1, 1 - row % 1), .16, .08))

    return paint


def reeds(base=0xA98C55, deep=0x4E3A1C, tip=0xD8C08A):
    """Loose straw hanging in strands: a rain cape or a broom."""

    def paint(t):
        p, u, v = t['p'], t['u'], t['v']
        a = np.arctan2(p[:, 0], p[:, 2]) / math.tau
        strand = noise(np.stack([a * 150, p[:, 1] * 14, a * 0], axis=1), (1, 1, 1), 361)
        c = fill(len(p), base)
        c = tint(c, 0.62 + 0.76 * strand)
        c = over(c, deep, 0.8 * ramp(.62, .8, noise(np.stack([a * 90, p[:, 1] * 9, a * 0], axis=1),
                                                     (1, 1, 1), 363)))
        c = over(c, tip, 0.55 * ramp(.70, 1.0, v))
        return over(c, deep, line(v - .06, .05, .03))

    return paint


def fur(base, tip, dark, stripes=None):
    """A pelt: clumped hair, with a tiger's bars if asked."""

    def paint(t):
        p, v = t['p'], t['v']
        c = fill(len(p), base)
        clump = noise(p, (70, 34, 70), 371)
        c = tint(c, 0.7 + 0.6 * clump)
        c = over(c, tip, 0.7 * ramp(.62, .86, noise(p, (130, 60, 130), 373)))
        c = over(c, dark, 0.7 * ramp(.66, .84, noise(p, (95, 40, 95), 375)))
        if stripes:
            a = np.arctan2(p[:, 0], p[:, 2]) / math.tau
            wobble = (noise(p, (14, 22, 14), 377) - .5) * 1.1
            bars = np.abs(((a * 17 + p[:, 1] * 7 + wobble) % 1) - .5)
            c = over(c, stripes, 1 - ramp(.12, .19, bars))
        c = over(c, dark, 0.6 * ramp(.9, 1.0, v))
        return team_or(c, t, 0.7 + .6 * clump)

    return paint


def hair(base=0x201712, sheen=0x5C4431, braid=0):
    def paint(t):
        p = t['p']
        c = fill(len(p), base)
        c = over(c, sheen, ramp(0.55, 0.85, noise(p, (200, 24, 200), 381)))
        if braid:
            knot = np.abs(((p[:, 1] * braid + np.abs(p[:, 0]) * 22) % 1) - .5)
            c = over(c, 0x0C0806, line(knot - .02, .10, .07))
            c = tint(c, 1.3, line(knot - .26, .10, .10))
        return c

    return paint


def plain(colour, rim=None, gleam=None):
    """A hard smooth thing: horn, tusk, bead or bone."""

    def paint(t):
        p, v = t['p'], t['v']
        c = fill(len(p), colour)
        c = tint(c, 0.86 + 0.28 * noise(p, (60, 60, 60), 391))
        if rim:
            c = over(c, rim, ramp(.55, .05, v))
        if gleam:
            c = over(c, gleam, 0.5 * ramp(.6, .95, noise(p, (24, 80, 24), 393)))
        return team_or(c, t, 1.0)

    return paint


def iron(base=0x3B3D45, hi=0x8A909E, lo=0x15161A, rust=None):
    def paint(t):
        p, u, v = t['p'], t['u'], t['v']
        c = fill(len(p), base)
        c = tint(c, 0.82 + 0.36 * noise(p, (34, 34, 34), 395))
        c = over(c, hi, 0.65 * ramp(.30, .05, v) * ramp(0, .04, v))
        c = over(c, lo, 0.7 * ramp(.7, .95, v))
        c = over(c, hi, 0.5 * ramp(.74, .88, noise(p, (130, 40, 130), 397)))
        if rust:
            c = over(c, rust, 0.8 * ramp(.55, .74, noise(p, (22, 22, 22), 399)))
        return team_or(c, t, 1.0)

    return paint


# --- Faces -------------------------------------------------------------

def face(skin=0xB57B53, deep=0x6B3F28, locks=0x231812, scalp='full',
         brow=1.0, scowl=0.0, beard='stubble', age=0.0, scar=False,
         eye=0x1C100A, soot=None):
    """The paint of a face. `scalp` is 'full', 'shaved' or 'bald'."""

    def paint(t):
        p = t['p']
        x, y, z = p[:, 0], p[:, 1], p[:, 2]
        ax = np.abs(x)
        c = fill(len(p), skin)
        c = tint(c, 0.92 + 0.16 * noise(p, (40, 40, 40), 401))
        front = ramp(0.035, 0.062, z)
        c = over(c, 0xA85A3C, 0.35 * front * line(np.hypot((ax - .055) / 1.5, y - 1.862), .016, .012))
        c = tint(c, 0.72, front * line(segment(ax, y, (.094, 1.870), (.052, 1.832)), .006, .014))
        c = tint(c, 0.56, front * line(np.hypot((ax - .040) / 1.7, y - 1.902), .013, .008))
        # Eyes under a hard upper lid.
        c = over(c, 0x160C08, front * line(np.hypot((ax - .041) / 2.8, y - 1.8990), .0074, .0015))
        c = over(c, 0xDCCDB0, front * line(np.hypot((ax - .042) / 2.4, y - 1.8958), .0044, .001))
        c = over(c, eye, front * line(np.hypot(ax - .039, y - 1.8962), .0048, .001))
        c = tint(c, 1.22, front * line(segment(ax, y, (.024, 1.886), (.060, 1.888)), .0025, .003))
        inner = 1.9115 - .008 * scowl
        shape = curve(ax, y, [(.012, inner), (.038, 1.9225), (.078, 1.9235 + .004 * scowl)])
        c = over(c, locks if age < .8 else 0xD8D4C8, front * line(shape, .0052 * brow, .002))
        c = tint(c, 0.7, front * scowl * line(segment(ax, y, (.006, 1.928), (.012, 1.908)), .0022, .002))
        # Nose and mouth.
        c = tint(c, 1.20, front * line(segment(x, y, (0, 1.914), (0, 1.866)), .005, .005))
        c = tint(c, 0.68, front * line(segment(ax, y, (.015, 1.906), (.024, 1.862)), .004, .005))
        c = over(c, 0x38190F, front * line(np.hypot((ax - .014) / 1.3, y - 1.8535), .0042, .002))
        droop = .006 * scowl
        mouth = curve(x, y, [(-.034, 1.8255 - droop), (-.018, 1.8325), (0, 1.8315),
                             (.018, 1.8325), (.034, 1.8255 - droop)])
        c = over(c, 0x3A160E, front * line(mouth, .0036, .0015))
        c = tint(c, 1.18, front * line(segment(x, y, (-.014, 1.8235), (.014, 1.8235)), .004, .003))
        if age:
            for at, wide in ((1.946, .060), (1.962, .052), (1.934, .040)):
                c = tint(c, 1 - .34 * age, front * line(segment(ax, y, (0, at), (wide, at - .003)),
                                                        .0018, .0025))
            c = tint(c, 1 - .3 * age, front * line(segment(ax, y, (.064, 1.897), (.088, 1.882)), .0018, .0025))
            c = tint(c, 1 - .3 * age, front * line(segment(ax, y, (.026, 1.848), (.050, 1.818)), .002, .003))
        jaw = ramp(1.852, 1.828, y) * ramp(-.01, .04, z)
        if beard in ('stubble', 'full', 'moustache'):
            c = tint(c, 0.76, jaw * ramp(0.35, 0.75, noise(p, (240, 240, 240), 403)))
        if beard in ('moustache', 'full', 'white'):
            tone = 0xDDD9CE if beard == 'white' else locks
            sweep = curve(ax, y, [(.002, 1.8440), (.022, 1.8418), (.042, 1.828), (.052, 1.802)])
            c = over(c, tone, front * line(sweep, .0056, .003))
        if beard in ('full', 'white'):
            tone = 0xDDD9CE if beard == 'white' else locks
            grown = jaw * np.maximum(ramp(1.826, 1.812, y), ramp(.052, .066, ax))
            c = over(c, tone, grown)
            strands = ramp(.55, .85, noise(p, (180, 40, 180), 405))
            c = over(c, 0xFFFFFF if beard == 'white' else 0x5A4230, grown * strands * .35)
        if scar:
            cut = segment(x, y, (.030, 1.950), (.070, 1.842))
            c = over(c, 0xD8967A, front * line(cut, .0026, .0018))
            c = over(c, 0x5A2418, front * line(np.abs(cut - .0036), .0012, .001))
        # The hair, or the shadow of it.
        hairline = np.interp(z, [-.13, -.03, .02, .06, .10, .14],
                             [1.795, 1.835, 1.895, 1.958, 1.990, 1.995])
        jitter = (noise(p, (130, 40, 130), 407) - 0.5) * 0.018
        sideburn = band(y, 1.846, 1.94) * band(z, .018, .048) * ramp(.082, .09, ax)
        cover = np.maximum(ramp(-.005, .005, y + jitter - hairline), sideburn)
        if scalp == 'full':
            c = over(c, locks, cover)
            strands = ramp(0.55, 0.85, noise(p, (190, 26, 190), 409))
            c = over(c, 0x5A4230 if age < .8 else 0xF0EEE6, cover * strands * 0.6)
        elif scalp == 'shaved':
            grain = ramp(0.3, 0.8, noise(p, (260, 260, 260), 411))
            c = over(c, locks, cover * (0.62 + 0.3 * grain))
        else:
            c = tint(c, 1.18, line(np.hypot((x - .03) / 1.2, y - 2.04), .02, .04))
        if soot:
            c = over(c, soot, 0.5 * ramp(.56, .82, noise(p, (20, 20, 20), 413)))
        return c

    return paint


def head(paint, skin=0xA46A48, deep=0x6B3F28, nose_size=1.0):
    """A skull, a nose and two ears, all wearing `paint`."""
    skull = Part('head', paint, density=1.9, ao_floor=0.62)
    rings = [hoop(y, rx, f, b, HEAD_ANGLES, cz=cz) for y, rx, f, b, cz in HEAD]
    # The eyes sit back under the brow.
    for ring, row in zip(rings, HEAD):
        for j in (4, 6):
            if row[0] == 1.898:
                ring[j].z -= .013
            if row[0] == 1.921:
                ring[j].z += .003
    rings.append([V(0, 2.084, -.010)])
    loft(skull, rings, neck)

    nose = Part('nose', paint, density=1.9, ao_floor=0.75)
    tip = .113 + .024 * nose_size
    wide = .025 * nose_size
    points = {'bridge': V(0, 1.914, .113), 'tip': V(0, 1.863, tip),
              'base': V(0, 1.852, .108), 1: V(wide, 1.855, .107),
              -1: V(-wide, 1.855, .107)}
    ids = {key: nose.vert(p, {'head': 1.0}) for key, p in points.items()}
    for s in SIDES:
        for keys, out in ((('bridge', s, 'tip'), (s, .3, .6)),
                          (('tip', s, 'base'), (s * .5, -1, .4))):
            corners = [ids[k] for k in keys]
            uv = [((nose.verts[i].x + .04) / .08, (nose.verts[i].y - 1.848) / .07)
                  for i in corners]
            nose.face(corners, uv, out=out)
    nose.size = [.06, .09]

    def ear_paint(t):
        p = t['p']
        c = fill(len(p), skin)
        middle = np.hypot((p[:, 2] + .008) / .8, p[:, 1] - 1.890)
        return over(c, deep, line(middle, .016, .008))

    ears = Part('ears', ear_paint, ao_floor=0.7)
    for s in SIDES:
        rim = [V(s * .101, 1.920, .006), V(s * .122, 1.925, -.014),
               V(s * .122, 1.884, -.028), V(s * .108, 1.852, -.004),
               V(s * .103, 1.878, .012)]
        hollow = ears.vert((s * .110, 1.887, -.006), {'head': 1.0})
        around = [ears.vert(p, {'head': 1.0}) for p in rim]
        at = 0.0 if s > 0 else 0.5

        def uv(i, at=at):
            q = ears.verts[i]
            return (at + (q.z + .032) / .1, (q.y - 1.848) / .082)

        for a, b in zip(around, around[1:] + around[:1]):
            corners = [hollow, a, b]
            ears.face(corners, [uv(i) for i in corners], out=(s, 0, 0))
    ears.size = [.1, .08]
    return [skull, nose, ears]


def spike(path, radii, weight, n=5):
    """One tapering lock, horn, claw or stud as `loft` arguments."""
    path = [Vector(p) for p in path]
    rings, lean = [], None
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
    return (rings, weight, {})


def spikes(name, paint, items, density=1.0, **keywords):
    """Many spikes sharing one rectangle of the atlas."""
    part = Part(name, paint, density=density, **keywords)
    columns(part, [spike(*item) for item in items])
    return part


def topknot(paint, tie):
    knot = Part('topknot', paint, density=1.2)
    tube(knot, [(0, 2.060, -.030), (0, 2.118, -.045), (0, 2.140, -.085),
                (0, 2.100, -.140), (0, 2.040, -.150)],
         [.030, .036, .028, .022, .008], rigid('head'))
    band_ = Part('tie', tie, density=1.2)
    tube(band_, [(0, 2.082, -.034), (0, 2.108, -.044)], [.040, .040], rigid('head'))
    return [knot, band_]


def tail_of_hair(paint, path, radii, weight=None):
    part = Part('braid', paint, density=1.1)
    tube(part, path, radii, weight or rigid('head'))
    return [part]


def headband(paint, y=1.950, grow=.008, tails=True, team=True):
    """A cloth tied round the brow, its ends loose behind."""
    ring = Part('headband', paint, density=1.4)
    rows = []
    for dy in (-.019, .019):
        rx, front, back, cz = S.table([row for row in HEAD], y + dy)
        rows.append(hoop(y + dy, rx + grow, front + grow, back + grow, spread(14), cz=cz))
    loft(ring, rows, rigid('head'), team=(lambda i, j: True) if team else None)
    out = [ring]
    if tails:
        ends = Part('headband_tails', paint, density=1.0)
        pieces = []
        for s, drop in ((1, .17), (-1, .21)):
            path = [V(s * .012, y, -.128), V(s * .040, y - drop * .45, -.170),
                    V(s * .066, y - drop, -.162)]
            rows = [[q + V(-.020, 0, 0), q + V(.020, 0, 0)] for q in path]
            pieces.append((rows, rigid('head'),
                           {'closed': False,
                            'team': (lambda i, j: True) if team else None,
                            'out': lambda middle, i, j: Vector((0, 0, -1))}))
        columns(ends, pieces)
        out.append(ends)
    return out


def brimmed_hat(paint, rows, tilt=.095, drop=.014, centre=-.008, under=0x8A6C3E,
                team_row=None, sides=16):
    """A hat from (y, radius) rows, apex first, its brim over the eyes."""
    round_ = spread(sides)

    def tipped(ring):
        for q in ring:
            q.y -= drop + tilt * (q.z - centre)
        return ring

    apex_y, _ = rows[0]
    top = Part('hat', paint, density=1.0, ao_floor=0.8)
    rings = [[V(0, apex_y - drop, centre)]]
    rings += [tipped(hoop(y, r, r, r, round_, cz=centre)) for y, r in rows[1:]]
    loft(top, rings, rigid('head'),
         team=(lambda i, j: i == team_row) if team_row is not None else None,
         out=lambda middle, i, j: Vector((middle.x, .5, middle.z - centre)))

    def lining(t):
        p = t['p']
        a = np.arctan2(p[:, 0], p[:, 2] - centre) / math.tau
        c = fill(len(p), under)
        return over(c, 0x2E1E0E, line(np.abs((a * 20) % 1 - 0.5), .1, .05))

    below = Part('hat_under', lining, density=0.55, ao_floor=0.5)
    y_edge, r_edge = rows[-1]
    rings = [tipped(hoop(y, r, r, r, round_, cz=centre))
             for y, r in ((y_edge - .004, r_edge - .002), (y_edge + .05, r_edge * .42))]
    loft(below, rings, rigid('head'), out=lambda middle, i, j: Vector((0, -1, 0)))
    return [top, below]


# --- Trunk -------------------------------------------------------------

def shaped(ring, y, bulk):
    """Widen a ring of the trunk by `bulk(y)`, in width and in depth."""
    if bulk:
        wide, deep = bulk(y)
        for q in ring:
            q.x *= wide
            q.z *= deep
    return ring


def trunk_at(y, angle, grow=0.0, bulk=None):
    return shaped([torso_point(y, angle, grow)], y, bulk)[0]


TRUNK_ROWS = [row[0] for row in TORSO]


def torso(name, paint, grow=0.0, bulk=None, team=None, density=1.1, sides=14,
          ys=None):
    part = Part(name, paint, density=density)
    rings = [shaped([torso_point(y, a, grow) for a in spread(sides)], y, bulk)
             for y in (ys or TRUNK_ROWS)]
    loft(part, rings, torso_weight, team=team)
    return [part]


def wrap_shell(name, paint, rows, grow=.012, bulk=None, team=None, cols=13,
               density=1.1):
    """A coat or vest open down the front: `rows` of (y, left, right), the
    angles its two edges stand at, the left one counted from the front toward
    his left and the right one back round to the front."""
    part = Part(name, paint, density=density)
    rings = []
    for y, start, stop in rows:
        angles = [start + (stop - start) * j / (cols - 1) for j in range(cols)]
        rings.append(shaped([torso_point(y, a, grow) for a in angles], y, bulk))
    loft(part, rings, torso_weight, closed=False, team=team,
         out=lambda middle, i, j: Vector((middle.x, 0, middle.z)))
    return [part]


def vest_rows(opening, low=1.14, high=1.703):
    """Rows for a shell open evenly: (y, degrees each edge stands open)."""
    return [(y, gap, 360 - gap) for y, gap in opening]


def neck_part(paint, wide=1.0):
    part = Part('neck', paint, density=0.8)
    loft(part, [hoop(y, r * wide, r * wide, r * wide, spread(10), cz=-.008)
                for y, r in ((1.700, .090), (1.755, .062), (1.800, .060))], neck)
    return [part]


def cord(name, paint, runs, width=.022, grow=.030, bulk=None, team=True):
    """Flat straps over the trunk, each a run of (angle, y)."""
    part = Part(name, paint, density=1.0)
    pieces = []
    for run in runs:
        rows = []
        for i, (a, y) in enumerate(run):
            rows.append([trunk_at(y - width / 2, a, grow, bulk),
                         trunk_at(y + width / 2, a, grow, bulk)])
        pieces.append((rows, torso_weight,
                       {'closed': False,
                        'team': (lambda i, j: True) if team else None,
                        'out': lambda middle, i, j: Vector((middle.x, .3, middle.z))}))
    columns(part, pieces)
    return [part]


# --- Arms --------------------------------------------------------------

def arm_tube(name, paint, cut, sides=(1, -1), n=8, power=2.0, weight=None,
             team=None, density=1.0, cz=-.010):
    """A tube along each level arm: `cut` rows of (|x|, centre y, reach up,
    reach down, half depth)."""
    part = Part(name, paint, density=density)
    for s in sides:
        rings = [collar_ring(s, x, y, cz, up, down, deep, n, power=power)
                 for x, y, up, down, deep in cut]
        loft(part, rings, (weight or arm_weight)(s), team=team)
    if len(sides) == 2:
        part.size = [part.size[0] * 2, part.size[1] / 2]
        _split_sides(part)
    return part


def sleeves(paint, sides=(1, -1), end=.50, wide=1.0, hang=1.0, team=False):
    cut = [(.185, 1.642, .032, .070, .076), (.252, 1.650, .052, .086, .081),
           (.338, 1.658, .063, .099, .078), (.430, 1.660, .060, .108, .074)]
    cut = [row for row in cut if row[0] < end - .02]
    cut.append((end, 1.660, .064, .114 if end > .4 else .085, .078))
    cut = [(x, y, up * wide, down * wide * hang, deep * wide)
           for x, y, up, down, deep in cut]
    return [arm_tube('sleeves', paint, cut, sides, n=10, weight=sleeve_weight,
                     team=(lambda i, j: True) if team else None, density=0.9)]


def bare_arms(paint, sides=(1, -1), girth=1.0, start=.19):
    # |x|, radius up and down, half depth, centre y
    shape = [(.19, .062, .064, 1.648), (.27, .074, .072, 1.655),
             (.37, .060, .060, 1.660), (.45, .064, .062, 1.660),
             (.53, .048, .050, 1.659), (.59, .042, .044, 1.658),
             (.66, .060, .058, 1.660), (.76, .047, .049, 1.660),
             (.85, .034, .042, 1.660), (.89, .034, .042, 1.660)]
    if start > shape[0][0]:
        for a, b in zip(shape, shape[1:]):
            if a[0] <= start < b[0]:
                t = (start - a[0]) / (b[0] - a[0])
                # Its first ring is drawn in, to stay inside a sleeve's end.
                first = [p + (q - p) * t for p, q in zip(a, b)]
                first = (first[0], first[1] * .78, first[2] * .78, first[3])
                shape = [first, *[row for row in shape if row[0] > start + .012]]
                break
    cut = [(x, y, r * girth, r * girth, d * girth) for x, r, d, y in shape]
    return [arm_tube('arms', paint, cut, sides)]


def guards(paint, sides=(1, -1), start=.60, end=.87, girth=1.0, team_rows=None,
           name='guards'):
    """Something stiff or bound round each forearm."""
    shape = [(0.0, .052), (0.15, .068), (0.45, .062), (0.75, .052), (1.0, .045)]
    cut = [(start + (end - start) * q, 1.660, r * girth, r * girth, r * girth * 1.02)
           for q, r in shape]
    cut.insert(0, (start - .006, 1.660, .040 * girth, .040 * girth, .040 * girth))
    cut.append((end + .006, 1.660, .036 * girth, .036 * girth, .040 * girth))
    return [arm_tube(name, paint, cut, sides, power=2.4,
                     team=(lambda i, j: i in team_rows) if team_rows else None,
                     density=1.05)]


def arm_ring(paint, side, x, r, wide=.040, name='armring'):
    cut = [(x - wide / 2 - .004, 1.660, r * .8, r * .8, r * .8),
           (x - wide / 2, 1.660, r, r, r), (x + wide / 2, 1.660, r, r, r),
           (x + wide / 2 + .004, 1.660, r * .8, r * .8, r * .8)]
    part = Part(name, paint, density=1.1)
    loft(part, [collar_ring(side, *row[:2], -.010, *row[2:], 9) for row in cut],
         arm_weight(side))
    return [part]


def glove_paint(skin, deep=0x24140C, plate=None, cuff=None):
    """A fist, bare or gloved, the fingers parted by painted shadow."""

    def paint(t):
        p = t['p']
        ax, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]
        reach = np.hypot(ax - GRIP[0], y - GRIP[1])
        c = fill(len(p), skin)
        c = tint(c, 0.86 + 0.28 * noise(p, (60, 60, 60), 421))
        outer = ramp(.040, .049, reach) * ramp(.945, .965, ax + np.clip(1.66 - y, 0, None))
        for off in (-.028, 0.0, .028):
            gap = np.abs(z - GRIP[2] - off)
            c = over(c, deep, line(gap, .0032, .002) * outer)
            c = tint(c, 1.24, line(np.abs(gap - .009), .0035, .004) * outer)
        c = tint(c, 1.22, band(ax, .994, 1.016, .006) * ramp(1.63, 1.65, y) * 0.8)
        c = tint(c, 0.74, band(y, 1.590, 1.598, .003) * ramp(1.0, 1.015, ax))
        if plate:
            back = ramp(1.668, 1.676, y) * band(ax, .878, .975, .003)
            c = over(c, plate, back)
        if cuff:
            c = over(c, cuff, 1 - ramp(.886, .892, ax))
        return c

    return paint


def fists(paint, haft_right=.022, haft_left=.006, size=1.0):
    out = [Part('hand_l', paint, density=1.2), Part('hand_r', paint, density=1.2)]
    for fist, s, haft in ((out[0], 1, haft_left), (out[1], -1, haft_right)):
        hand(fist, s, haft)
        knuckles = V(s * GRIP[0], GRIP[1], GRIP[2])
        for q in fist.verts:
            q.xyz = knuckles + (q - knuckles) * size
        _strips(fist, (32, 42, None))
        fist.size = [.34 * size, .12 * size]
    return out


# --- Hips and legs -----------------------------------------------------

def seat(paint, wide=1.0):
    part = Part('seat', paint, density=0.65)
    rings = []
    for y, rx, front, back in ((1.168, .146, .106, .106), (1.085, .176, .128, .126),
                               (0.985, .190, .136, .136), (0.925, .150, .105, .105)):
        ring = hoop(y, rx * wide, front * wide, back * wide, spread(14), power=2.2)
        for j, q in enumerate(ring):
            if j % 2:
                q.x *= .95
                q.z *= .95
        rings.append(ring)
    loft(part, rings, seat_weight)
    return [part]


def legs(paint, bottom=.486, wide=1.0, flare=1.0, name='trousers'):
    """Trouser legs down to `bottom`; `flare` swells them at the shin."""
    # y, half width, half depth, centre |x|, centre z
    cut = [(1.040, .082, .118, .084, 0), (0.900, .110, .132, .108, 0),
           (0.740, .120, .137, .128, .004), (0.600, .118, .134, .138, .008),
           (0.486, .114, .130, .144, .008), (0.300, .108, .122, .146, -.020),
           (0.180, .102, .116, .146, -.044)]
    keep = [row for row in cut if row[0] > bottom + .05]
    last = next((row for row in cut if row[0] <= bottom + .05), cut[-1])
    keep.append((bottom, last[1] * .9, last[2] * .9, last[3], last[4]))
    part = Part(name, paint, density=0.8)
    for s in SIDES:
        rings = []
        for y, rx, rz, cx, cz in keep:
            swell = flare if y < .8 else 1.0
            ring = hoop(y, rx * wide * swell, rz * wide * swell, rz * wide * swell,
                        spread(14), cx=s * cx, cz=cz)
            if bottom < y < 1.0:
                for j, q in enumerate(ring):
                    if j % 2:
                        q.x = s * cx + (q.x - s * cx) * .87
                        q.z = cz + (q.z - cz) * .87
            rings.append(ring)
        loft(part, rings, trouser_weight(s))
    part.size = [part.size[0] * 2, part.size[1] / 2]
    _split_sides(part)
    return [part]


# y, half width, depth in front, depth behind, centre |x|, centre z
SHIN = [(0.645, .052, .050, .052, .124, .012), (0.525, .060, .052, .062, .120, .008),
        (0.405, .060, .048, .070, .117, -.016), (0.270, .042, .040, .048, .115, -.040),
        (0.170, .034, .036, .039, .115, -.058), (0.085, .040, .045, .045, .115, -.066)]


def cut_at(rows, top):
    """`rows` of (y, ...) listed from the top down, begun exactly at `top`."""
    for a, b in zip(rows, rows[1:]):
        if a[0] >= top > b[0]:
            t = (a[0] - top) / (a[0] - b[0])
            first = tuple(p + (q - p) * t for p, q in zip(a, b))
            return [first, *[row for row in rows if row[0] < top - .012]]
    return [row for row in rows if row[0] <= top]


def shins(paint, girth=1.0, top=.65, team_rows=None, name='shins', rows=None):
    part = Part(name, paint, density=1.0)
    for s in SIDES:
        rings = [hoop(y, rx * girth, f * girth, b * girth, spread(9), cx=s * cx, cz=cz)
                 for y, rx, f, b, cx, cz in cut_at(rows or SHIN, top)]
        loft(part, rings, shin_weight(s),
             team=(lambda i, j: i in team_rows) if team_rows else None)
    part.size = [part.size[0] * 2, part.size[1] / 2]
    _split_sides(part)
    return [part]


def thighs(paint, girth=1.0):
    """Bare or tight upper legs, for those whose trousers stop short."""
    rows = [(1.040, .080, .092, .090, .092, 0), (0.860, .086, .088, .086, .112, .004),
            (0.700, .068, .068, .068, .122, .008), (0.620, .055, .056, .054, .124, .012)]
    part = Part('thighs', paint, density=0.7)
    for s in SIDES:
        rings = [hoop(y, rx * girth, f * girth, b * girth, spread(10), cx=s * cx, cz=cz)
                 for y, rx, f, b, cx, cz in rows]
        loft(part, rings, trouser_weight(s))
    part.size = [part.size[0] * 2, part.size[1] / 2]
    _split_sides(part)
    return [part]


# z, half width, top
FOOT = [(-.126, .030, .070), (-.098, .046, .126), (-.052, .050, .122),
        (-.004, .052, .076), (.052, .056, .062), (.092, .049, .050),
        (.116, .024, .040)]


def boot_paint(upper, strap=None, cap=None, split=True):
    def paint(t):
        p = t['p']
        y, z = p[:, 1], p[:, 2]
        inward = (np.abs(p[:, 0]) - .115) * -1
        c = fill(len(p), upper)
        c = tint(c, 0.82 + 0.36 * noise(p, (60, 60, 60), 431))
        if split:
            c = over(c, 0x100B08, line(np.abs(inward - .016), .0035, .0015) * ramp(.062, .075, z))
        if cap:
            c = over(c, cap, ramp(.062, .070, z))
        if strap:
            top = ramp(.036, .048, y)
            for end in ((.052, -.020), (-.052, -.012)):
                c = over(c, strap, top * line(segment(inward, z, (.016, .082), end), .0078, .002))
            c = over(c, strap, band(y, .098, .114, .002) * (1 - ramp(-.02, .0, z)))
        return c

    return paint


def sole_paint(base=0xBC9F6C, deep=0x6C5128):
    def paint(t):
        p = t['p']
        c = fill(len(p), base)
        c = over(c, deep, line(np.abs((p[:, 2] * 56) % 1 - 0.5), .13, .08))
        c = tint(c, 0.8 + 0.4 * noise(p, (80, 80, 80), 433))
        return tint(c, 0.6, ramp(.012, .004, p[:, 1]))

    return paint


def feet(upper, soles=True, size=1.0):
    boots = Part('feet', upper, density=0.9)
    under = Part('soles', sole_paint(), density=0.75)
    for s in SIDES:
        rings = [[V(s * .115 + w * size * pw(math.sin(a), 2.6),
                    (top * size + .022) / 2 + (top * size - .022) / 2 * pw(math.cos(a), 2.6),
                    z * size - .066 * (1 - size))
                  for a in (math.pi + math.tau * j / 8 for j in range(8))]
                 for z, w, top in FOOT]
        loft(boots, [[V(s * .115, .045, -.134 * size)], *rings,
                     [V(s * .115, .032, .126 * size)]], foot_weight(s))
        if soles:
            rings = [[V(s * .115 - w * size - .009, .001, z * size),
                      V(s * .115 - w * size - .009, .024, z * size),
                      V(s * .115 + w * size + .009, .024, z * size),
                      V(s * .115 + w * size + .009, .001, z * size)]
                     for z, w, _ in FOOT]
            loft(under, [[V(s * .115, .012, -.138 * size)], *rings,
                         [V(s * .115, .012, .130 * size)]], foot_weight(s))
    out = [boots, under] if soles else [boots]
    for part in out:
        part.size = [part.size[0] * 2, part.size[1] / 2]
        _split_sides(part)
    return out


def sash(paint, grow=0.0, team=True, bulk=None, y=1.0):
    part = Part('sash', paint, density=0.95)
    rows = ((1.092, .160, .118), (1.112, .172, .128), (1.162, .166, .124),
            (1.186, .148, .110))
    wide, deep = bulk(1.14) if bulk else (1, 1)
    rings = [hoop(h, (rx + grow) * wide, (rz + grow) * deep, (rz + grow) * deep,
                  spread(16), power=2.4) for h, rx, rz in rows]
    loft(part, rings, S.trunk, team=(lambda i, j: True) if team else None)
    return [part]


def ties(paint, ends, team=True):
    """Loose ends hanging from a knot at the sash: (top, low, width) each."""
    part = Part('ties', paint, density=0.9)
    pieces = []
    for top, low, wide in ends:
        top, low = Vector(top), Vector(low)
        middle = (top + low) / 2 + Vector((0, 0, .016))
        rows = [[q + Vector((-w, 0, 0)), q + Vector((w, 0, 0))]
                for q, w in ((top, wide * .6), (middle, wide * .85), (low, wide))]
        pieces.append((rows, apron_weight,
                       {'closed': False,
                        'team': (lambda i, j: True) if team else None,
                        'out': lambda mid, i, j: Vector((0, 0, 1))}))
    columns(part, pieces)
    return [part]


def panel(name, paint, drop, cols=(-1, -.78, -.3, .3, .78, 1), bow=1.5, out=1,
          team=None, weight=apron_weight):
    """An apron or flap: `drop` rows of (y, depth, half width)."""
    part = Part(name, paint, density=0.95)
    rows = [[V(w * f, y, z - out * bow * (w * f) ** 2) for f in cols]
            for y, z, w in drop]
    loft(part, rows, weight, closed=False, team=team,
         out=lambda middle, i, j: Vector((0, 0, out)))
    return [part]


def side_weight(centre):
    """What hangs at a side swings with that leg; front and back share."""

    def w(p):
        if abs(centre) in (0, 180):
            return apron_weight(p)
        t = 0.74 * S.smooth(1.10, 0.80, p.y)
        return {'hips': 1 - t, ('upperleg.l' if centre > 0 else 'upperleg.r'): t}

    return w


def ragged_skirt(name, paint, panels, top=1.135, low=.80, jag=.07, flare=.30,
                 radius=(.188, .150), team=None, seed=0):
    """Flaps hung round the hips, their lower edges torn into points:
    `panels` of (centre angle, half width in degrees)."""
    part = Part(name, paint, density=0.9, ao_floor=0.5)
    pieces = []
    for n, (centre, half) in enumerate(panels):
        angles = [centre + half * (2 * k / 6 - 1) for k in range(7)]
        rows = []
        for q in (0.0, 0.5, 1.0):
            row = []
            for k, angle in enumerate(angles):
                bite = 0.0
                if q == 1.0:
                    bite = (jag if k % 2 else 0.0) + jag * .5 * (
                        ((seed + n * 7 + k * 13) % 5) / 5)
                y = top + (low - top) * q + bite
                grow = (top - y) * flare
                row.append(hoop(y, radius[0] + grow, radius[1] + grow,
                                radius[1] + grow, [angle], power=2.3)[0])
            rows.append(row)
        pieces.append((rows, side_weight(centre),
                       {'closed': False, 'team': team,
                        'out': lambda middle, i, j: Vector((middle.x, .2, middle.z))}))
    columns(part, pieces)
    return [part]


# --- Things carried on the back and shoulders ---------------------------

def mantle(name, paint, tiers, jag=.045, team=None, seed=0):
    """Ragged layers lying over the shoulders: each tier is (top ring, low
    ring) as (y, half width, depth in front, depth behind), with the front
    left open."""
    part = Part(name, paint, density=0.95, ao_floor=0.6)
    pieces = []
    angles = [30 + 300 * j / 16 for j in range(17)]
    for n, (a, b) in enumerate(tiers):
        upper = hoop(a[0], a[1], a[2], a[3], angles, cz=-.006, power=2.2)
        lower = hoop(b[0], b[1], b[2], b[3], angles, cz=-.006, power=2.2)
        for k, q in enumerate(lower):
            q.y -= jag * ((k % 2) + ((seed + n * 5 + k * 11) % 4) / 6)
        middle = [(p_ + q) / 2 + Vector((0, .018, 0)) for p_, q in zip(upper, lower)]
        pieces.append(([upper, middle, lower], torso_weight,
                       {'closed': False, 'team': team,
                        'out': lambda mid, i, j: Vector((mid.x, .6, mid.z))}))
    columns(part, pieces)
    return [part]


def quiver(body, shaft, fletch, arrows=9, lean=.20, z=-.215):
    """A quiver slung across the back, its arrows over his right shoulder."""
    foot, mouth = Vector((.13, 1.17, z + .03)), Vector((-.16, 1.66, z - .035))
    case = Part('quiver', body, density=1.0)
    rings, _, _ = spike([foot, (foot + mouth) / 2, mouth], [.052, .064, .074],
                        rigid('chest'), n=9)
    loft(case, [[foot + (foot - mouth).normalized() * .02], *rings[:-1],
                [mouth + (mouth - foot).normalized() * -.015]], rigid('chest'))
    along = (mouth - foot).normalized()
    side = along.orthogonal().normalized()
    other = along.cross(side)
    shafts, feathers = [], []
    for i in range(arrows):
        a = math.tau * i / arrows
        r = .045 if i % 2 else .024
        root = mouth + (side * math.cos(a) + other * math.sin(a)) * r
        tip = root + along * (.17 + .035 * (i % 3)) + (side * math.cos(a)
                                                        + other * math.sin(a)) * .018
        shafts.append(([root, tip], [.006, .006], rigid('chest'), 4))
        for turn in (0.0, math.pi / 2):
            wing = side * math.cos(a + turn) + other * math.sin(a + turn)
            low, high = tip - along * .095, tip - along * .005
            rows = [[low - wing * .004, low + wing * .004],
                    [(low + high) / 2 - wing * .026, (low + high) / 2 + wing * .026],
                    [high - wing * .006, high + wing * .006]]
            feathers.append((rows, rigid('chest'),
                             {'closed': False,
                              'out': lambda mid, i_, j_, w=along.cross(wing): w}))
    quills = Part('fletching', fletch, density=0.9, ao_floor=0.85)
    columns(quills, feathers)
    return [case, spikes('arrows', shaft, shafts, density=0.8), quills]
