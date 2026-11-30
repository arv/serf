"""The samurai, painted, after the early 3D strategy games.

Read from the village camera by a few big shapes: a pair of tall gilt horns,
a snarling mask, shoulder plates wider than he is, a flared skirt of plates
over pale trousers, heavy gauntlets and shin guards, and a long sword. The
seat's colour is the lacing: broad bands on the shoulder plates, the neck
guard, the cuirass and the skirt, and the sash.
"""

import math

import numpy as np
from mathutils import Vector

import samurai as S
from laborer import (GRIP, HEAD, HEAD_ANGLES, SIDES, arm_weight, apron_weight,
                     collar_ring, foot_weight, hand, hoop, neck, pw, rigid,
                     shin_weight, sleeve_weight, spread, torso_point,
                     torso_weight, trouser_weight, tube, seat_weight,
                     _split_sides, _strips)
from painter import (Part, band, columns, curve, dyed, fill, line, loft,
                     noise, over, ramp, segment, tint)

V = S.V
LACQUER, LACQUER_HI, LACQUER_LO = 0x2B2E3A, 0x6E7791, 0x101117
GOLD, GOLD_HI, GOLD_LO = 0xC8932C, 0xF6D878, 0x6B4510
MASK, MASK_HI, MASK_LO = 0x7A2517, 0xC4573A, 0x30100A
INDIGO, INDIGO_LO = 0x30385A, 0x161A2C
PALE, PALE_HI, PALE_LO = 0xBEB6A0, 0xE4DEC8, 0x6C6554
LEATHER, LEATHER_LO = 0x45291A, 0x1C0F09
STEEL, STEEL_EDGE, STEEL_LO = 0x9DA9B8, 0xF4F9FF, 0x47505E


# --- Paint -------------------------------------------------------------

def lacquer_base(p, u, v):
    """Black lacquer: a gleam along the top of each plate, dark under it,
    and the wear of a campaign."""
    c = fill(len(p), LACQUER)
    c = tint(c, 0.86 + 0.28 * noise(p, (22, 22, 22), 201))
    c = over(c, LACQUER_HI, 0.85 * ramp(.30, .06, v) * ramp(0, .04, v))
    c = over(c, LACQUER_LO, 0.8 * ramp(.62, .86, v))
    scratch = ramp(.74, .86, noise(p, (150, 40, 150), 203))
    return over(c, 0x8F97AD, 0.55 * scratch)


def rivets(c, u, v, count, at=0.17):
    dot = np.hypot((((u * count) % 1) - 0.5) / count * 3.2, (v - at) * 0.55)
    c = over(c, LACQUER_LO, line(dot, .030, .008))
    return over(c, GOLD_HI, line(dot, .019, .006))


def gilt_edge(c, v, width=0.10):
    """A gold binding along a plate's lower edge, and the shadow it sits in."""
    c = over(c, LACQUER_LO, line(np.abs(v - (1 - width - .045)), .028, .012))
    c = over(c, GOLD, ramp(1 - width - .01, 1 - width + .01, v))
    c = over(c, GOLD_HI, line(np.abs(v - (1 - width * 0.62)), width * .16, .012))
    return over(c, GOLD_LO, ramp(.955, .985, v))


def lacing(t, count):
    """Rows of thick silk cord: the shade the seat's colour is dyed with."""
    u, v = t['u'], t['v']
    cord = np.abs(((u * count) % 1) - 0.5) * 2
    shade = 1.16 - 0.62 * ramp(.55, .95, cord)
    knot = line(np.abs(((u * count) % 1) - 0.5), .17, .08)
    return shade * (1 - 0.18 * knot * np.sin(v * 38))


def plate_paint(studs=7, cords=15, edge=0.11):
    def paint(t):
        p, u, v = t['p'], t['u'], t['v']
        c = lacquer_base(p, u, v)
        c = rivets(c, u, v, studs)
        c = gilt_edge(c, v, edge)
        c = over(c, LACQUER_LO, line(np.minimum(u, 1 - u), .018, .008))
        c = over(c, GOLD, line(np.minimum(u, 1 - u), .008, .004))
        return dyed(c, t['team'], lacing(t, cords))

    return paint


def gold_paint(t):
    p, u, v = t['p'], t['u'], t['v']
    c = fill(len(p), GOLD)
    c = tint(c, 0.88 + 0.24 * noise(p, (40, 40, 40), 205))
    edge = np.minimum(np.minimum(u, 1 - u), np.abs(u - .5))
    c = over(c, GOLD_HI, line(edge, .085, .04))
    rib = np.minimum(np.abs(u - .25), np.abs(u - .75))
    c = over(c, GOLD_LO, line(rib, .035, .025))
    c = over(c, GOLD_LO, 0.55 * ramp(.30, .02, v))
    return over(c, GOLD_HI, 0.4 * ramp(.6, 1.0, v))


# --- Lames -------------------------------------------------------------

def lame(point, cols, weight, out, laced=True):
    """One plate as a loft's arguments: `point(a, v)` runs a across it and v
    down it. The middle band is the lacing the seat dyes."""
    vs = (0.0, 0.40, 0.66, 1.0)
    rows = [[point(a, v) for a in cols] for v in vs]
    return (rows, weight, {'closed': False,
                           'team': (lambda i, j: i == 1) if laced else None,
                           'out': out})


def outward(middle, i, j):
    return Vector((middle.x, 0.25, middle.z))


def upward(middle, i, j):
    return Vector((0, 1, 0))


# --- Head, helmet and mask ---------------------------------------------

def skull_paint(t):
    """Only the eyes are seen, in the shadow under the brim."""
    p = t['p']
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    ax = np.abs(x)
    c = fill(len(p), 0x7A4C34)
    front = ramp(.03, .06, z)
    c = tint(c, 0.50, ramp(1.896, 1.925, y))
    c = tint(c, 0.55, front * line(np.hypot((ax - .040) / 1.7, y - 1.903), .016, .008))
    c = over(c, 0x160C08, front * line(np.hypot((ax - .041) / 2.6, y - 1.9025), .0086, .002))
    c = over(c, 0xF0DFC0, front * line(np.hypot((ax - .042) / 2.2, y - 1.9005), .0058, .001))
    c = over(c, 0x120A06, front * line(np.hypot(ax - .037, y - 1.9005), .0052, .001))
    brow = curve(ax, y, [(.008, 1.907), (.040, 1.9215), (.082, 1.928)])
    return over(c, 0x140C08, front * line(brow, .0068, .002))


# y, half width, depth in front: the mask from under the eyes to the chin
MASK_RINGS = [(1.893, .100, .119), (1.860, .098, .124), (1.829, .092, .122),
              (1.800, .080, .115), (1.770, .052, .100)]
MASK_ANGLES = [-90, -62, -34, -12, 12, 34, 62, 90]


def mask_paint(t):
    p = t['p']
    x, y = p[:, 0], p[:, 1]
    ax = np.abs(x)
    c = fill(len(p), MASK)
    c = tint(c, 0.86 + 0.28 * noise(p, (30, 30, 30), 211))
    c = over(c, MASK_HI, line(segment(ax, y, (.030, 1.874), (.082, 1.868)), .007, .008))
    c = over(c, MASK_HI, line(segment(x, y, (0, 1.892), (0, 1.857)), .007, .005))
    c = over(c, MASK_LO, line(segment(ax, y, (.015, 1.889), (.027, 1.853)), .004, .004))
    c = over(c, MASK_LO, line(np.hypot((ax - .017) / 1.4, y - 1.8515), .0046, .002))
    # Creases of the snarl, from the nose down past the mouth.
    snarl = curve(ax, y, [(.022, 1.851), (.052, 1.836), (.066, 1.806)])
    c = over(c, MASK_LO, line(snarl, .0042, .002))
    c = over(c, MASK_HI, line(np.abs(snarl - .0095), .0030, .003))
    # An open mouth full of teeth.
    mouth = np.hypot(x / 2.5, y - 1.8185)
    c = over(c, 0x150706, line(mouth, .0125, .002))
    teeth = ramp(.35, .45, np.abs(((x * 105) % 1) - 0.5))
    for at in (1.8262, 1.8108):
        c = over(c, 0xE9DDBE, band(y, at - .0034, at + .0034, .001)
                 * line(ax, .027, .002) * (1 - teeth * .8))
    # A white moustache, swept out and down.
    sweep = curve(ax, y, [(.003, 1.8425), (.025, 1.8420), (.052, 1.826), (.066, 1.793)])
    hairs = 0.75 + 0.5 * noise(p, (260, 60, 260), 213)
    c = c + (fill(len(p), 0xD9D3C0) * hairs[:, None] - c) * line(sweep, .0068, .003)[:, None]
    c = over(c, GOLD_HI, line(np.hypot(ax - .074, y - 1.862), .0055, .002))
    c = over(c, MASK_HI, line(segment(x, y, (-.02, 1.7895), (.02, 1.7895)), .005, .004))
    return over(c, GOLD, line(np.abs(y - 1.8925), .0034, .0015))


def head():
    skull = Part('head', skull_paint, density=1.7, ao_floor=0.62)
    rings = [hoop(y, rx, f, b, HEAD_ANGLES, cz=cz) for y, rx, f, b, cz in HEAD]
    rings.append([V(0, 2.074, -.010)])
    loft(skull, rings, neck)

    mask = Part('mask', mask_paint, density=2.0, ao_floor=0.78)
    rows = []
    for y, rx, front in MASK_RINGS:
        row = hoop(y, rx, front, front, MASK_ANGLES, power=2.2)
        for j in (3, 4):
            # The nose stands out of it.
            row[j].z += {1.893: .008, 1.860: .030}.get(y, 0.0)
        rows.append(row)
    chin = [V(p.x * .45, 1.756, p.z * .86) for p in rows[-1]]
    loft(mask, [*rows, chin], rigid('head'), closed=False,
         out=lambda middle, i, j: Vector((middle.x, 0, middle.z)))
    return [skull, mask]


def bowl_paint(t):
    p = t['p']
    a = np.arctan2(p[:, 0], p[:, 2] + .004) / math.tau
    y = p[:, 1]
    c = fill(len(p), LACQUER)
    c = over(c, LACQUER_HI, 0.8 * ramp(.30, .02, np.abs(a - .07)) * ramp(1.98, 2.07, y))
    c = tint(c, 0.86 + 0.28 * noise(p, (30, 30, 30), 215))
    rib = np.abs(((a * 14) % 1) - 0.5)
    c = over(c, LACQUER_LO, line(np.abs(rib - .12), .06, .03))
    c = over(c, GOLD, line(rib, .055, .025) * ramp(1.975, 1.99, y))
    c = over(c, GOLD, band(y, 1.953, 1.978, .0015))
    c = over(c, GOLD_HI, line(np.abs(y - 1.972), .0028, .0015))
    return over(c, GOLD, ramp(2.083, 2.090, y))


# y, radius: the helmet's bowl from its rim up
BOWL = [(1.948, .136), (1.995, .134), (2.036, .121), (2.070, .092),
        (2.092, .050)]


def helmet():
    h = rigid('head')
    bowl = Part('bowl', bowl_paint, density=1.5, ao_floor=0.75)
    rings = [hoop(y, r, r * 1.08, r * 1.08, spread(16), cz=-.004) for y, r in BOWL]
    rings.append([V(0, 2.100, -.004)])
    loft(bowl, rings, h)

    peak = Part('peak', plate_paint(studs=3, edge=0.34), density=1.5)

    def visor(a, v):
        angle = -78 + 156 * a
        reach = .146 + v * (.060 - .030 * abs(2 * a - 1))
        return hoop(1.962 - v * .020, reach, reach * 1.08, reach, [angle], cz=-.004)[0]

    loft(peak, [[visor(k / 8, v) for k in range(9)] for v in (0, .55, 1)], h,
         closed=False, out=lambda middle, i, j: Vector((0, 1, .2)))

    # The neck guard: three plates flaring out round the back and sides.
    guard = Part('neckguard', plate_paint(studs=11, cords=34, edge=0.14), density=1.1)
    pieces = []
    for k in range(3):
        def point(a, v, k=k):
            angle = 66 + 228 * a
            r = .143 + k * .038 + v * .058
            y = 1.972 - k * .046 - v * .064
            return hoop(y, r, r, r * 1.04, [angle], cz=-.006)[0]

        pieces.append(lame(point, [j / 12 for j in range(13)], h, outward))
    columns(guard, pieces)

    # Its front corners turn back into two little wings.
    wings = Part('wings', plate_paint(studs=2, cords=4, edge=0.2), density=1.4)
    pieces = []
    for s in SIDES:
        def point(a, v, s=s):
            root = hoop(1.978 - v * .112, .146 + v * .052, .146 + v * .052,
                        .146, [s * 66], cz=-.006)[0]
            return root + Vector((s * .074, .012, .040)) * a * (1 - .35 * v)

        pieces.append(lame(point, [0, .5, 1], h,
                           lambda middle, i, j: Vector((0, .2, 1)), laced=False))
    columns(wings, pieces)

    # The crest: two broad gilt horns, high and wide enough to know him by.
    horns = Part('horns', gold_paint, density=1.25, ao_floor=0.86)
    pieces = []
    for s in SIDES:
        a, b = Vector((s * .030, 2.010, .160)), Vector((s * .205, 2.060, .184))
        c, d = Vector((s * .150, 2.270, .160)), Vector((s * .268, 2.520, .112))
        path = []
        for i in range(8):
            q = i / 7
            m = 1 - q
            path.append(a * m ** 3 + b * 3 * m * m * q + c * 3 * m * q * q + d * q ** 3)
        rings = []
        for i, p in enumerate(path[:-1]):
            q = i / 7
            along = (path[i + 1] - path[max(i - 1, 0)]).normalized()
            side = along.cross(Vector((0, 0, 1))).normalized()
            wide = .031 + .015 * math.sin(math.pi * q) - .030 * q ** 3
            thick = .013 * (1 - .65 * q)
            rings.append([p + side * wide, p + Vector((0, 0, thick)),
                          p - side * wide, p - Vector((0, 0, thick))])
        rings.append([path[-1]])
        pieces.append((rings, h, {}))
    columns(horns, pieces)

    def disc_paint(t):
        p = t['p']
        r = np.hypot(p[:, 0], p[:, 1] - 2.045)
        c = fill(len(p), MASK)
        c = over(c, GOLD, ramp(.030, .033, r))
        c = over(c, GOLD_HI, line(np.abs(r - .0375), .0025, .001))
        c = over(c, MASK_HI, line(np.hypot(p[:, 0] + .008, p[:, 1] - 2.055), .008, .008))
        return c

    disc = Part('disc', disc_paint, density=1.6, ao_floor=0.8)
    rings = [[V(math.sin(math.tau * j / 10) * r, 2.045 + math.cos(math.tau * j / 10) * r, z)
              for j in range(10)] for r, z in ((.046, .160), (.041, .178), (.022, .188))]
    loft(disc, [*rings, [V(0, 2.045, .191)]], h,
         out=lambda middle, i, j: Vector((0, 0, 1)))

    # The throat plate under the mask.
    throat = Part('throat', plate_paint(studs=5, cords=18, edge=0.18), density=1.1)

    def bib(a, v):
        angle = -96 + 192 * a
        r = .082 + v * .062
        return hoop(1.790 - v * .098 - .012 * (1 - abs(2 * a - 1)) * v, r,
                    r * 1.14, r, [angle], cz=-.004)[0]

    columns(throat, [lame(bib, [j / 10 for j in range(11)], neck, outward)])
    return [bowl, peak, guard, wings, horns, disc, throat]


# --- Body ---------------------------------------------------------------

def under_paint(t):
    p = t['p']
    c = fill(len(p), INDIGO)
    c = tint(c, 0.85 + 0.3 * noise(p, (30, 14, 30), 221))
    link = np.abs(((p[:, 1] * 62 + p[:, 0] * 31) % 1) - 0.5)
    return over(c, INDIGO_LO, line(link, .14, .08))


def cuirass_paint(t):
    p, u = t['p'], t['u']
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    # Broad bands of lacquered plate, each overlapping the one below.
    phase = ((y - 1.168) / .086) % 1
    c = lacquer_base(p, u, 1 - phase)
    c = over(c, LACQUER_LO, line(phase, .075, .03))
    c = over(c, GOLD, band(phase, .085, .175, .02))
    dot = np.hypot((((u * 20) % 1) - 0.5) / 20 * 3.0, (phase - 0.72) * .07)
    c = over(c, GOLD_HI, line(dot, .0085, .003))
    c = dyed(c, t['team'], lacing(t, 30))
    # The breastplate: gilt-bound, with the house's three commas in gold.
    front = ramp(.04, .07, z)
    top = ramp(1.500, 1.506, y) * front
    plate = lacquer_base(p, u, 1 - ramp(1.50, 1.63, y))
    c = c + (plate - c) * top[:, None]
    c = over(c, GOLD, front * line(np.abs(y - 1.502), .0065, .0015))
    c = over(c, GOLD_HI, front * line(np.abs(y - 1.622), .0060, .0015))
    r = np.hypot(x, y - 1.558)
    c = over(c, GOLD, front * line(np.abs(r - .045), .0055, .0015))
    c = over(c, LACQUER_LO, front * (1 - ramp(.037, .040, r)))
    for k in range(3):
        a = math.tau * k / 3 + math.pi / 2
        away = np.hypot(x - .019 * math.cos(a), y - 1.558 - .019 * math.sin(a))
        c = over(c, GOLD_HI, front * line(away, .0125, .002))
    return c


def strap_paint(t):
    u = t['u']
    c = fill(len(u), LACQUER)
    c = over(c, GOLD, line(np.minimum(u, 1 - u), .15, .06))
    return dyed(c, t['team'], 1.0)


def sode_weight(side, hold=0.34):
    """`hold` is how much of a plate stays with the chest as the arm moves."""
    up = 'upperarm.l' if side > 0 else 'upperarm.r'
    return lambda p: {'chest': hold, up: 1 - hold}


def sode_lift(x):
    """How far above the T-posed arm a shoulder plate stands. It climbs along
    the arm, so with the arm down the plate flares out from his side."""
    return .076 + (x - .17) * .36


def body():
    under = Part('under', under_paint, density=0.6)
    rings = [[torso_point(y, a) for a in spread(12)]
             for y in (1.095, 1.185, 1.30, 1.44, 1.56, 1.645, 1.70, 1.748)]
    loft(under, rings, torso_weight)

    collar = Part('collar', under_paint, density=0.5)
    loft(collar, [hoop(y, r, r, r, spread(10), cz=-.008)
                  for y, r in ((1.715, .092), (1.765, .066), (1.800, .064))], neck)

    chest = Part('cuirass', cuirass_paint, density=1.35)
    # y, how far the plate stands off the body, and the width it adds
    cut = [(1.170, .032, 1.02), (1.250, .026, 1.01), (1.276, .028, 1.02),
           (1.345, .030, 1.05), (1.420, .036, 1.09), (1.446, .037, 1.11),
           (1.520, .040, 1.15), (1.580, .040, 1.15), (1.630, .030, 1.08)]
    rings = []
    for y, grow, wide in cut:
        ring = [torso_point(y, a, grow) for a in spread(16)]
        for p in ring:
            p.x *= wide
        rings.append(ring)
    loft(chest, rings, torso_weight, team=lambda i, j: i in (1, 4))

    straps = Part('straps', strap_paint, density=0.9)
    pieces = []
    for s in SIDES:
        path = [(22, 1.615), (40, 1.690), (90, 1.722), (140, 1.692), (160, 1.615)]
        rows = [[torso_point(y, s * (a - 8), .040), torso_point(y, s * (a + 8), .040)]
                for a, y in path]
        pieces.append((rows, torso_weight,
                       {'closed': False, 'team': lambda i, j: True,
                        'out': lambda middle, i, j: Vector((middle.x, .5, middle.z))}))
    columns(straps, pieces)
    return [under, collar, chest, straps]


# How thick a shoulder plate is: seen edge-on it must not thin to a line.
THICK = Vector((0, -.020, 0))


def slab(point, cols, weight, laced=True):
    """A lame with a thickness: its face, its under side and its three open
    edges, as a list of `loft` arguments."""
    face = lame(point, cols, weight, upward, laced=laced)
    under = lame(lambda a, v: point(a, v) + THICK, cols, weight,
                 lambda middle, i, j: Vector((0, -1, 0)), laced=False)
    edges = [([[point(a, 1.0) for a in cols],
               [point(a, 1.0) + THICK for a in cols]], weight,
              {'closed': False, 'out': outward})]
    for a, way in ((0.0, -1), (1.0, 1)):
        vs = (0.0, 0.5, 1.0)
        edges.append(([[point(a, v) for v in vs], [point(a, v) + THICK for v in vs]],
                      weight, {'closed': False,
                               'out': lambda middle, i, j, way=way: Vector((0, 0, way))}))
    return [face, under, *edges]


def shoulders():
    """The great square plates, wider than he is."""
    sode = Part('sode', plate_paint(studs=6, cords=14, edge=0.17), density=1.1,
                ao_floor=0.6)
    pieces = []
    for s in SIDES:
        for k in range(4):
            def point(a, v, s=s, k=k):
                x = .184 + k * .077 + v * .100
                across = 2 * a - 1
                z = across * (.150 + .075 * (x - .184))
                lift = sode_lift(x) + v * .022
                return V(s * x, 1.66 + lift - .046 * across * across, z - .006)

            pieces += slab(point, [0, .16, .38, .62, .84, 1], sode_weight(s))
    columns(sode, pieces)

    # The crown plate reaches in over the shoulder strap, so the great plate
    # is seen to hang from his body however the arm swings.
    crown = Part('sode_crown', plate_paint(studs=4, edge=0.3), density=1.1)
    pieces = []
    for s in SIDES:
        def point(a, v, s=s):
            x = .122 + v * .096
            across = 2 * a - 1
            lift = sode_lift(x) + .012 + math.sin(v * math.pi) * .024
            return V(s * x, 1.66 + lift - .042 * across * across, across * .132 - .006)

        pieces += slab(point, [0, .2, .5, .8, 1], sode_weight(s, 0.66), laced=False)
    columns(crown, pieces)
    return [sode, crown]


# --- Arms and hands -----------------------------------------------------

def sleeve_paint(t):
    p, u = t['p'], t['u']
    ax = np.abs(p[:, 0])
    c = under_paint(t)
    for at in (0.30, 0.70):
        run = np.abs(u - at - (ax - .3) * 0.25)
        c = tint(c, 0.7, line(run, .02, .03) * band(ax, .25, .52, .03))
    return over(c, GOLD_LO, line(np.abs(ax - .552), .008, .002))


def kote_paint(t):
    p, u = t['p'], t['u']
    ax = np.abs(p[:, 0])
    c = under_paint(t)
    # Splints of lacquer up the outside of the forearm, bound in gold.
    splint = band(ax, .625, .848, .004)
    for at in (0.34, 0.50, 0.66):
        away = np.abs(u - at)
        c = over(c, LACQUER_LO, splint * line(away, .074, .012))
        c = over(c, LACQUER, splint * line(away, .058, .008))
        c = over(c, LACQUER_HI, splint * line(np.abs(u - at - .020), .016, .018))
        c = over(c, GOLD, splint * line(np.abs(away - .062), .011, .005))
    for lo in (.600, .853):
        c = over(c, GOLD, band(ax, lo, lo + .022, .002))
        c = over(c, GOLD_HI, line(np.abs(ax - lo - .008), .003, .0015))
        c = over(c, LACQUER_LO, line(np.abs(ax - lo - .024), .003, .0015))
    return c


def gauntlet_paint(t):
    p = t['p']
    ax, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]
    reach = np.hypot(ax - GRIP[0], y - GRIP[1])
    c = fill(len(p), LEATHER)
    c = tint(c, 0.82 + 0.36 * noise(p, (60, 60, 60), 231))
    outer = ramp(.043, .052, reach) * ramp(.945, .965, ax + np.clip(1.66 - y, 0, None))
    for off in (-.030, 0.0, .030):
        gap = np.abs(z - GRIP[2] - off)
        c = over(c, LEATHER_LO, line(gap, .0036, .002) * outer)
        c = tint(c, 1.35, line(np.abs(gap - .010), .004, .004) * outer)
    # A plate over the back of the hand, and one on each knuckle.
    back = ramp(1.668, 1.676, y) * band(ax, .878, .972, .003)
    c = over(c, LACQUER, back)
    c = over(c, GOLD, back * line(np.abs(np.abs(z - GRIP[2]) - .036), .005, .002))
    c = over(c, GOLD_HI, band(ax, .996, 1.018, .003) * ramp(1.640, 1.652, y))
    return over(c, GOLD, line(np.abs(ax - .874), .006, .002))


def arms():
    sleeves = Part('sleeves', sleeve_paint, density=0.75)
    # |x|, centre y, reach up, reach down, half depth
    cut = [(.185, 1.645, .042, .072, .076), (.265, 1.655, .062, .082, .078),
           (.380, 1.658, .064, .078, .072), (.480, 1.660, .058, .066, .066),
           (.578, 1.660, .050, .052, .054)]
    for s in SIDES:
        loft(sleeves, [collar_ring(s, x, y, -.010, up, down, deep, 8)
                       for x, y, up, down, deep in cut], sleeve_weight(s))
    sleeves.size = [sleeves.size[0] * 2, sleeves.size[1] / 2]
    _split_sides(sleeves)

    kote = Part('kote', kote_paint, density=1.1)
    # |x|, half height, half depth: thick at the forearm, tight at the wrist
    cut = [(.562, .055, .058), (.600, .069, .068), (.690, .069, .066),
           (.780, .060, .060), (.846, .048, .052), (.862, .060, .062),
           (.892, .048, .052)]
    for s in SIDES:
        loft(kote, [collar_ring(s, x, 1.660, -.012, r, r, deep, 8, power=2.5)
                    for x, r, deep in cut], arm_weight(s))
    kote.size = [kote.size[0] * 2, kote.size[1] / 2]
    _split_sides(kote)

    fists = [Part('hand_l', gauntlet_paint, density=1.2),
             Part('hand_r', gauntlet_paint, density=1.2)]
    # His right closes on the sword's hilt, his left on nothing.
    for fist, s, haft in ((fists[0], 1, .006), (fists[1], -1, .022)):
        hand(fist, s, haft)
        knuckles = V(s * GRIP[0], GRIP[1], GRIP[2])
        # Bigger than life, about the line the hilt runs through.
        for p in fist.verts:
            p.xyz = knuckles + (p - knuckles) * 1.14
        _strips(fist, (32, 42, None))
        fist.size = [.38, .13]
    return [sleeves, kote, *fists]


# --- Sash, skirt, trousers ----------------------------------------------

def pale_paint(t):
    """Pale pleated hakama: the light below that sets off the dark plate."""
    p = t['p']
    y = p[:, 1]
    phase = (t['u'] * 7) % 1
    ridge = np.abs(phase - 0.5) * 2
    c = fill(len(p), PALE_LO)
    c = over(c, PALE, ramp(0.10, 0.55, ridge))
    c = over(c, PALE_HI, ramp(0.72, 0.98, ridge))
    c = over(c, 0x3C372C, line(ridge, .07, .05))
    c = tint(c, 0.88 + 0.24 * noise(p, (45, 8, 45), 241))
    wave = np.sin(t['u'] * math.tau * 3) * .018
    for at, deep in ((.905, .26), (.700, .30), (.600, .22)):
        c = tint(c, 1 - deep, line(np.abs(y - at - wave), .006, .010))
        c = tint(c, 1 + deep * .5, line(np.abs(y - at - wave - .018), .005, .009))
    return over(c, 0x7A6A4C, 0.6 * ramp(.66, .52, y) * noise(p, (24, 24, 24), 243) * 1.5)


def sash_paint(t):
    p = t['p']
    a = np.arctan2(p[:, 0], p[:, 2]) / math.tau
    twist = (a * 30 + p[:, 1] * 44) % 1
    shade = 1.12 - 0.55 * line(np.abs(twist - 0.8), .10, .08)
    shade = shade + 0.22 * line(np.abs(twist - 0.3), .13, .12)
    return dyed(fill(len(p), 0x8E2A1E), t['team'], shade)


def skirt_weight(centre):
    """One side of the skirt swings with its leg; front and back share."""

    def w(p):
        if abs(centre) in (0, 180):
            return apron_weight(p)
        t = 0.74 * S.smooth(1.10, 0.80, p.y)
        return {'hips': 1 - t, ('upperleg.l' if centre > 0 else 'upperleg.r'): t}

    return w


def skirt():
    sash = Part('sash', sash_paint, density=0.95)
    rings = [hoop(y, rx, rz, rz, spread(16), power=2.4)
             for y, rx, rz in ((1.102, .176, .134), (1.124, .192, .148),
                               (1.172, .186, .144), (1.196, .166, .128))]
    loft(sash, rings, S.trunk, team=lambda i, j: True)

    knot = Part('knot', sash_paint, density=0.9)
    pieces = []
    for top, low in (((.030, 1.140, .186), (.008, 0.935, .245)),
                     ((.056, 1.142, .184), (.098, 0.965, .232))):
        rows = [[V(top[0] - .018, top[1], top[2]), V(top[0] + .018, top[1], top[2])],
                [V((top[0] + low[0]) / 2 - .024, (top[1] + low[1]) / 2,
                   (top[2] + low[2]) / 2 + .016),
                 V((top[0] + low[0]) / 2 + .024, (top[1] + low[1]) / 2,
                   (top[2] + low[2]) / 2 + .016)],
                [V(low[0] - .030, low[1], low[2]), V(low[0] + .030, low[1], low[2])]]
        pieces.append((rows, apron_weight,
                       {'closed': False, 'team': lambda i, j: True,
                        'out': lambda middle, i, j: Vector((0, 0, 1))}))
    columns(knot, pieces)

    plates = Part('kusazuri', plate_paint(studs=4, cords=9, edge=0.15), density=1.05,
                  ao_floor=0.5)
    pieces = []
    for centre in (0, 60, -60, 120, -120, 180):
        for k in range(3):
            def point(a, v, centre=centre, k=k):
                angle = centre + (2 * a - 1) * (23.5 + 1.1 * k)
                y = 1.128 - k * .098 - v * .118
                drop = 1.128 - y
                grow = k * .013 + v * .014
                rx = .184 + drop * .34 + grow
                rz = .146 + drop * .34 + grow
                return hoop(y, rx, rz, rz, [angle], power=2.3)[0]

            pieces.append(lame(point, [0, .25, .5, .75, 1], skirt_weight(centre),
                               outward))
    columns(plates, pieces)

    seat = Part('seat', pale_paint, density=0.5)
    rings = [hoop(y, rx, front, front, spread(14), power=2.2)
             for y, rx, front in ((1.160, .146, .106), (1.085, .168, .120),
                                  (0.985, .176, .126), (0.925, .146, .102))]
    loft(seat, rings, seat_weight)

    legs = Part('hakama', pale_paint, density=0.8)
    # y, half width, half depth, centre |x|, centre z
    cut = [(1.040, .078, .110, .084, 0), (0.900, .106, .128, .108, 0),
           (0.760, .116, .134, .126, .004), (0.630, .108, .118, .130, .008),
           (0.545, .072, .072, .124, .010)]
    for s in SIDES:
        rings = []
        for y, rx, rz, cx, cz in cut:
            ring = hoop(y, rx, rz, rz, spread(14), cx=s * cx, cz=cz)
            if 0.6 < y < 1.0:
                for j, p in enumerate(ring):
                    if j % 2:
                        p.x = s * cx + (p.x - s * cx) * .87
                        p.z = cz + (p.z - cz) * .87
            rings.append(ring)
        loft(legs, rings, trouser_weight(s))
    legs.size = [legs.size[0] * 2, legs.size[1] / 2]
    _split_sides(legs)
    return [sash, knot, plates, seat, legs]


# --- Shin guards, knees and boots ---------------------------------------

def greave_paint(t):
    p, u = t['p'], t['u']
    y = p[:, 1]
    c = under_paint(t)
    # The seam is at the back: splints cover the front and both sides.
    front = band(u, .20, .80, .012)
    strip = np.abs(((u * 11) % 1) - 0.5)
    plate = fill(len(p), LACQUER)
    plate = tint(plate, 0.86 + 0.28 * noise(p, (40, 14, 40), 251))
    plate = over(plate, LACQUER_HI, line(np.abs((u * 11) % 1 - 0.34), .09, .08))
    plate = over(plate, GOLD, ramp(.36, .42, strip))
    plate = over(plate, LACQUER_LO, line(np.abs(strip - .33), .035, .02))
    c = c + (plate - c) * front[:, None]
    for lo, hi in ((.532, .566), (.122, .156)):
        c = over(c, GOLD, band(y, lo, hi, .002))
        c = over(c, GOLD_HI, line(np.abs(y - hi + .009), .004, .0015))
        c = over(c, LACQUER_LO, line(np.abs(y - lo + .004), .004, .0015))
    return dyed(c, t['team'], 1.1 - 0.4 * line(np.abs(((y * 80) % 1) - 0.5), .14, .1))


def knee_paint(t):
    u, v = t['u'], t['v']
    p = t['p']
    c = lacquer_base(p, u, v)
    r = np.hypot((u - .5) * 1.1, v - .48)
    c = over(c, GOLD, line(np.abs(r - .23), .040, .02))
    c = over(c, GOLD_HI, line(r, .085, .03))
    return gilt_edge(c, v, .16)


def boot_paint(t):
    p = t['p']
    y, z = p[:, 1], p[:, 2]
    c = fill(len(p), LEATHER)
    c = tint(c, 0.82 + 0.36 * noise(p, (60, 60, 60), 261))
    c = over(c, LEATHER_LO, line(np.abs(z - .040), .005, .002))
    cap = ramp(.064, .072, z)
    c = over(c, LACQUER, cap)
    c = over(c, GOLD, line(np.abs(z - .066), .007, .002))
    return over(c, GOLD_LO, line(np.abs(y - .092), .006, .002) * (1 - cap))


def sole_paint(t):
    p = t['p']
    c = fill(len(p), 0x8A7046)
    c = over(c, 0x4A3A22, line(np.abs((p[:, 2] * 52) % 1 - 0.5), .14, .08))
    return tint(c, 0.6, ramp(.014, .004, p[:, 1]))


def legs_and_feet():
    greaves = Part('greaves', greave_paint, density=1.05)
    # y, half width, depth in front, depth behind, centre |x|, centre z
    cut = [(.568, .078, .076, .072, .122, .010), (.532, .074, .070, .072, .121, .008),
           (.508, .071, .068, .072, .120, .006), (.380, .068, .062, .074, .117, -.018),
           (.250, .052, .052, .054, .115, -.044), (.225, .050, .051, .052, .115, -.047),
           (.110, .054, .058, .056, .115, -.064)]
    for s in SIDES:
        loft(greaves, [hoop(y, rx * 1.09, f * 1.09, b * 1.06, spread(12), cx=s * cx,
                            cz=cz)
                       for y, rx, f, b, cx, cz in cut], shin_weight(s),
             team=lambda i, j: i in (1, 4))
    greaves.size = [greaves.size[0] * 2, greaves.size[1] / 2]
    _split_sides(greaves)

    knees = Part('knees', knee_paint, density=1.1)
    for s in SIDES:
        rows = []
        for y, half, z in ((.648, .036, .066), (.612, .066, .094), (.570, .070, .104),
                           (.528, .046, .092)):
            rows.append([V(s * .122 + half * a, y, z - .040 * a * a)
                         for a in (-1, -.55, 0, .55, 1)])
        loft(knees, rows, shin_weight(s), closed=False,
             out=lambda middle, i, j: Vector((0, 0, 1)))
    knees.size = [knees.size[0] * 2, knees.size[1] / 2]
    _split_sides(knees)

    boots = Part('boots', boot_paint, density=0.9)
    soles = Part('soles', sole_paint, density=0.7)
    # z, half width, top
    run = [(-.130, .034, .078), (-.100, .051, .136), (-.052, .056, .134),
           (-.004, .058, .088), (.054, .063, .074), (.098, .056, .062),
           (.126, .028, .046)]
    for s in SIDES:
        rings = [[V(s * .115 + w * pw(math.sin(a), 2.6),
                    (top + .022) / 2 + (top - .022) / 2 * pw(math.cos(a), 2.6), z)
                  for a in (math.pi + math.tau * j / 8 for j in range(8))]
                 for z, w, top in run]
        loft(boots, [[V(s * .115, .048, -.140)], *rings, [V(s * .115, .034, .138)]],
             foot_weight(s))
        rings = [[V(s * .115 - w - .009, .001, z), V(s * .115 - w - .009, .024, z),
                  V(s * .115 + w + .009, .024, z), V(s * .115 + w + .009, .001, z)]
                 for z, w, _ in run]
        loft(soles, [[V(s * .115, .012, -.142)], *rings, [V(s * .115, .012, .142)]],
             foot_weight(s))
    for part in (boots, soles):
        part.size = [part.size[0] * 2, part.size[1] / 2]
        _split_sides(part)
    return [greaves, knees, boots, soles]


# --- Swords ---------------------------------------------------------------

def scabbard_paint(t):
    p, u, v = t['p'], t['u'], t['v']
    c = fill(len(p), 0x16161C)
    c = over(c, 0x5C6278, line(np.abs(u - .30), .07, .06))
    c = over(c, GOLD, np.maximum(ramp(.92, .93, v), band(v, .05, .09, .004)))
    return dyed(c, t['team'], 1.0)


def grip_paint(t):
    """Black silk wound in crossing turns over pale ray skin."""
    p, u = t['p'], t['u']
    y = p[:, 1]
    one = np.abs(((u * 4 + y * 17) % 1) - 0.5)
    two = np.abs(((u * 4 - y * 17) % 1) - 0.5)
    diamond = ramp(.20, .26, one) * ramp(.20, .26, two)
    c = fill(len(p), 0x15131A)
    c = over(c, 0x45414F, line(np.minimum(one, two), .06, .04))
    return over(c, 0xD8CBA4, diamond)


def worn_swords():
    """The empty scabbard of the blade in his hand, and a short sword."""
    sheaths = Part('scabbards', scabbard_paint, density=0.7)
    grips = Part('worn_grips', grip_paint, density=0.9)
    guards = Part('worn_guards', gold_paint, density=0.9)
    for path, radius in (
            ([(.178, 1.190, .120), (.268, 1.120, -.080), (.330, 1.010, -.300),
              (.372, .890, -.520)], .031),
            ([(.120, 1.150, .176), (.236, 1.098, .040), (.300, 1.030, -.110),
              (.340, .970, -.230)], .026)):
        tube(sheaths, path, [radius, radius * .95, radius * .88, radius * .7],
             rigid('hips'), n=6)
    sheaths.size = [sheaths.size[0], sheaths.size[1] / 2]
    _strips(sheaths, (30, None))
    # The short sword's hilt stands out ahead of his hip.
    tube(grips, [(.108, 1.158, .192), (.062, 1.182, .240), (.026, 1.202, .282)],
         [.022, .022, .021], rigid('hips'), n=6)
    tube(guards, [(.122, 1.150, .176), (.109, 1.157, .190), (.101, 1.162, .199)],
         [.040, .044, .010], rigid('hips'), n=8)
    return [sheaths, grips, guards]


def blade_paint(t):
    p, u, v = t['p'], t['u'], t['v']
    y = p[:, 1]
    c = fill(len(p), STEEL)
    # u runs round the section: the edge at 0, the back at one half.
    edge = np.minimum(u, 1 - u)
    # The spine, which the village camera looks down on, catches the sky.
    c = over(c, STEEL_EDGE, 0.7 * line(np.abs(u - .5), .075, .04))
    wave = .125 + .018 * np.sin(y * 70) + .008 * np.sin(y * 163)
    c = over(c, STEEL_EDGE, 1 - ramp(wave - .02, wave + .02, edge))
    ridge = np.minimum(np.abs(u - .25), np.abs(u - .75))
    c = over(c, STEEL_LO, line(ridge, .030, .02))
    c = over(c, 0xFFFFFF, line(np.abs(ridge - .055), .020, .02) * 0.8)
    return tint(c, 0.90 + 0.2 * ramp(.1, 1.0, v) + 0.12 * np.sin(y * 9))


def katana():
    """In the weapon slot's frame: grip at the origin, blade up +y, the edge
    toward +x, the way the strike leads. Longer and broader than life, to be
    read from far off."""
    blade = Part('blade', blade_paint, density=1.3, ao_floor=1.0, weapon=True)
    rings = []
    for i in range(11):
        q = i / 10
        y = .135 + q * .955
        width = .072 - .018 * q
        thick = .030 - .014 * q
        tip = float(ramp(.84, 1.0, q))
        z = -.105 * q ** 1.7
        edge = z + width / 2 - width * .96 * tip ** 1.6
        back = z - width / 2
        mid = (edge + back) / 2 - width * .10 * (1 - tip)
        half = thick / 2 * (1 - .8 * tip)
        rings.append([V(0, y, edge), V(half, y, mid), V(0, y, back), V(-half, y, mid)])
    rings.append([V(0, 1.108, -.138)])
    loft(blade, rings, lambda p: {})

    def oval(y, rx, rz):
        return [V(math.sin(math.tau * j / 8) * rx, y, math.cos(math.tau * j / 8) * rz)
                for j in range(8)]

    hilt = Part('hilt', grip_paint, density=1.2, ao_floor=1.0, weapon=True)
    loft(hilt, [oval(y, rx, rz) for y, rx, rz in
                ((-.200, .021, .029), (-.090, .020, .027), (.020, .021, .028),
                 (.098, .022, .029))], lambda p: {})

    fittings = Part('fittings', gold_paint, density=1.1, ao_floor=1.0, weapon=True)
    pieces = []
    for cut in (
            # The pommel cap, the broad guard and the blade's collar.
            ((-.236, .004, .006), (-.230, .025, .033), (-.196, .026, .034),
             (-.192, .020, .028)),
            ((.094, .020, .028), (.098, .070, .076), (.120, .070, .076),
             (.124, .018, .030)),
            ((.122, .016, .040), (.168, .013, .037), (.172, .004, .020))):
        pieces.append(([oval(y, rx, rz) for y, rx, rz in cut], lambda p: {}, {}))
    columns(fittings, pieces)
    # Drawn above with the edge toward +z; turn it a quarter about the grip.
    # The clips swing a blade along the slot's x (edge down while he stands).
    for part in (blade, hilt, fittings):
        for p in part.verts:
            p.xyz = (p.z, p.y, -p.x)
    return [blade, hilt, fittings]


# The head and helmet are a size over life, grown about the neck.
HEAD_GROWTH, NECK = 1.13, Vector((0, 1.77, -.006))


def as_drawn(paint):
    """Hand a painter the points as they were before the head grew."""
    neck_at = np.array(NECK)
    return lambda t: paint(
        {**t, 'p': neck_at + (t['p'] - neck_at) / HEAD_GROWTH})


def grown(group):
    for part in group:
        for p in part.verts:
            p.xyz = NECK + (p - NECK) * HEAD_GROWTH
        part.paint = as_drawn(part.paint)
    return group


def parts():
    return [*grown([*head(), *helmet()]), *body(), *shoulders(), *arms(), *skirt(),
            *legs_and_feet(), *worn_swords(), *katana()]
