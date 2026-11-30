"""The fighters besides the samurai: the spear ashigaru and the archer of
the seats, the brigands and their hunters, and the oni. Each is cut to a
different outline, so they can be told apart from the village camera.
"""

import math

import numpy as np
from mathutils import Vector

import folk as F
import samurai as S
from bushi import MASK_ANGLES, MASK_RINGS, grown, lame, plate_paint, slab
from laborer import HEAD, SIDES, hoop, rigid, torso_weight, tube
from painter import (Part, band, columns, fill, line, loft, noise, over, ramp,
                     segment, tint)

V = S.V
STEEL, STEEL_EDGE, STEEL_LO = 0x9DA9B8, 0xF4F9FF, 0x47505E


def held(p):
    """Weights for what is held: it rides the hand slot, bound to no bone."""
    return {}


# --- Shared armour ------------------------------------------------------

def plate_skirt(paint, centres, half, top=1.128, step=.098, tall=.118, rows=3):
    """Hanging plates of lames round the hips."""
    part = Part('kusazuri', paint, density=1.0, ao_floor=0.5)
    pieces = []
    for centre in centres:
        for k in range(rows):
            def point(a, v, centre=centre, k=k):
                angle = centre + (2 * a - 1) * (half + 1.1 * k)
                y = top - k * step - v * tall
                drop = top - y
                swell = k * .013 + v * .014
                return hoop(y, .184 + drop * .34 + swell, .146 + drop * .34 + swell,
                            .146 + drop * .34 + swell, [angle], power=2.3)[0]

            pieces.append(lame(point, [0, .25, .5, .75, 1], F.side_weight(centre),
                               lambda middle, i, j: Vector((middle.x, .25, middle.z))))
    columns(part, pieces)
    return [part]


def shoulder_dome(paint, side, plates=3, reach=.080, half=.170, curve=.085,
                  name='shield', laced=True):
    """One great domed guard over a shoulder, plate lapping plate."""
    up = 'upperarm.l' if side > 0 else 'upperarm.r'

    def weight(p):
        return {'chest': 0.42, up: 0.58}

    part = Part(name, paint, density=1.1, ao_floor=0.6)
    pieces = []
    for k in range(plates):
        def point(a, v, k=k):
            x = .128 + k * reach + v * (reach + .030)
            across = 2 * a - 1
            wide = half * (1 - .10 * k)
            lift = (.084 + (x - .128) * .16 + v * .022
                    + .024 * math.sin(math.pi * min(1, k / 2 + v / 3)))
            return V(side * x, 1.66 + lift - curve * across * across,
                     across * wide - .006)

        pieces += slab(point, [0, .16, .34, .5, .66, .84, 1], weight, laced=laced)
    columns(part, pieces)
    return [part]


def disc(name, paint, centre, radius, depth, weight, sides=14):
    """A round boss facing front."""
    part = Part(name, paint, density=1.3, ao_floor=0.7)
    cx, cy, cz = centre

    def ring(r, z):
        return [V(cx + math.sin(math.tau * j / sides) * r,
                  cy + math.cos(math.tau * j / sides) * r, z) for j in range(sides)]

    loft(part, [ring(radius, cz), ring(radius * .92, cz + depth * .55),
                ring(radius * .45, cz + depth * .92), [V(cx, cy, cz + depth)]],
         weight, out=lambda middle, i, j: Vector((0, 0, 1)))
    return [part]


# --- Weapons -------------------------------------------------------------

def edged_paint(bright=(0.0,), rust=None, base=STEEL):
    """Steel on a section whose u runs round it: bright along each u in
    `bright` (the edges), dark along the ridge."""

    def paint(t):
        p, u, v = t['p'], t['u'], t['v']
        y = p[:, 1]
        c = fill(len(p), base)
        c = tint(c, 0.84 + 0.3 * noise(p, (60, 20, 60), 501))
        for q in (.25, .75):
            c = over(c, STEEL_LO, line(np.abs(u - q), .045, .03))
            c = over(c, STEEL_EDGE, line(np.abs(np.abs(u - q) - .075), .022, .02) * 0.7)
        if rust is not None:
            c = over(c, rust, 0.85 * ramp(.56, .76, noise(p, (46, 20, 46), 503)))
        for at in bright:
            away = np.minimum(np.abs(u - at), 1 - np.abs(u - at))
            wave = .085 + .016 * np.sin(y * 70) + .008 * np.sin(y * 163)
            c = over(c, STEEL_EDGE, 1 - ramp(wave - .02, wave + .02, away))
        return tint(c, 0.9 + 0.2 * ramp(.1, 1.0, v) + 0.1 * np.sin(y * 9))

    return paint


def wood_paint(base=0x4A2A14, dark=0x1E0F06):
    def paint(t):
        p = t['p']
        grain = noise(np.stack([p[:, 0] * 240, p[:, 1] * 9, p[:, 2] * 240], axis=1),
                      (1, 1, 1), 505)
        c = fill(len(p), base)
        c = tint(c, 0.7 + 0.6 * grain)
        return over(c, dark, 0.6 * ramp(.66, .82, grain))

    return paint


def blade_loft(part, sections, weight=held):
    """A flat blade from (y, edge x, back x, half thickness) rows, tipped
    with a point. u runs from the edge (0) over one face to the back (.5)."""
    rings = []
    for y, edge, back, half in sections[:-1]:
        mid = (edge + back) / 2
        rings.append([V(edge, y, 0), V(mid, y, half), V(back, y, 0), V(mid, y, -half)])
    y, edge, _, _ = sections[-1]
    rings.append([V(edge, y, 0)])
    loft(part, rings, weight)


def upright(y, rx, rz, n=8):
    return [V(math.sin(math.tau * j / n) * rx, y, math.cos(math.tau * j / n) * rz)
            for j in range(n)]


def bands(name, paint, cuts, n=10):
    """Collars round a haft: each a run of (y, rx, rz)."""
    part = Part(name, paint, density=1.0, ao_floor=1.0, weapon=True)
    columns(part, [([upright(y, rx, rz, n) for y, rx, rz in cut], held, {})
                   for cut in cuts])
    return [part]


def yari():
    """The long spear: a leaf blade with two lugs and a red tassel."""
    shaft = Part('shaft', wood_paint(), density=0.7, ao_floor=1.0, weapon=True)
    loft(shaft, [upright(y, r, r) for y, r in ((-.97, .004), (-.95, .027),
                                                (.20, .026), (1.52, .023))], held)
    blade = Part('blade', edged_paint(bright=(0.0, 0.5)), density=1.2, ao_floor=1.0,
                 weapon=True)
    blade_loft(blade, [(1.52, .016, -.016, .014), (1.60, .062, -.062, .015),
                       (1.70, .054, -.054, .013), (1.84, .040, -.040, .011),
                       (1.98, .021, -.021, .008), (2.08, 0, 0, 0)])
    gold = F.plain(0xB98A30, gleam=0xF2D27A)
    lugs = F.spikes('lugs', edged_paint(bright=(0.0,)),
                    [([(0, 1.53, 0), (s * .075, 1.545, 0), (s * .112, 1.615, 0)],
                      [.017, .013, .007], held, 4) for s in SIDES],
                    ao_floor=1.0, weapon=True)
    tassel = []
    for k in range(16):
        a = math.tau * k / 16
        out = Vector((math.sin(a), 0, math.cos(a)))
        tassel.append(([out * .022 + Vector((0, 1.47, 0)),
                        out * .062 + Vector((0, 1.40, 0)),
                        out * .066 + Vector((0, 1.29 - .03 * (k % 2), 0))],
                       [.016, .012, .004], held, 3))
    return [shaft, blade, lugs,
            F.spikes('tassel', F.plain(0x9C1F14, rim=0x4A0C06), tassel, ao_floor=1.0,
                     weapon=True),
            *bands('collars', gold, (
                ((1.455, .020, .020), (1.462, .036, .036), (1.525, .030, .030),
                 (1.532, .016, .016)),
                ((-.99, .004, .004), (-.97, .031, .031), (-.90, .029, .029))))]


def cleaver():
    """A brigand's hooked blade, heavy at the end and badly kept."""
    grip = Part('grip', F.wraps(0x4A3724, 0x1E130A, 34), density=1.1, ao_floor=1.0,
                weapon=True)
    loft(grip, [upright(y, rx, rz) for y, rx, rz in
                ((-.190, .010, .008), (-.180, .030, .023), (.090, .028, .021))], held)
    blade = Part('blade', edged_paint(bright=(0.0,), rust=0x6E3B1C, base=0x6F737C),
                 density=1.25, ao_floor=1.0, weapon=True)
    blade_loft(blade, [(.115, .030, -.026, .013), (.300, .046, -.030, .014),
                       (.500, .062, -.034, .014), (.660, .094, -.032, .013),
                       (.780, .140, -.010, .011), (.860, .150, .040, .009),
                       (.870, .175, .100, .006), (.795, .190, .190, 0)])
    return [grip, blade, *bands('fittings', F.iron(rust=0x6E3B1C), (
        ((.088, .030, .022), (.092, .066, .030), (.118, .062, .028),
         (.122, .028, .018)),
        ((-.212, .004, .004), (-.200, .036, .030), (-.178, .030, .024))))]


def kanabo():
    """The oni's club: an eight-sided iron bar bristling with studs."""
    grip = Part('grip', F.wraps(0x3A1810, 0xB0956A, 30), density=1.0, ao_floor=1.0,
                weapon=True)
    loft(grip, [upright(y, r, r) for y, r in ((-.32, .006), (-.31, .040), (.22, .038))],
         held)
    club = Part('club', F.iron(0x34363E, 0x7A808E), density=1.0, ao_floor=1.0,
                weapon=True)
    loft(club, [upright(y, r, r) for y, r in
                ((.20, .044), (.45, .062), (.80, .092), (1.10, .118), (1.19, .092),
                 (1.215, .004))], held)
    studs = []
    for row in range(5):
        y = .50 + row * .138
        r = .062 + (y - .45) / .65 * .056
        for i in range(8):
            a = math.tau * (i + (row % 2) * .5) / 8
            out = Vector((math.sin(a), 0, math.cos(a)))
            studs.append(([out * (r - .012) + Vector((0, y, 0)),
                           out * (r + .052) + Vector((0, y, 0))], [.026, .004], held, 4))
    return [grip, club,
            F.spikes('studs', F.plain(0x9096A0, rim=0x3A3E46), studs, ao_floor=1.0,
                     weapon=True),
            *bands('club_bands', F.plain(0xB98A30, gleam=0xF2D27A), (
                ((-.34, .006, .006), (-.33, .056, .056), (-.29, .048, .048)),
                ((.19, .046, .046), (.20, .058, .058), (.24, .054, .054)),
                ((.428, .060, .060), (.435, .074, .074), (.475, .072, .072))))]


def yumi_bow():
    """The tall bow, laid out as the game's string rig measures it: along z,
    bellied toward +x, the string the chord at x=-0.325, nocked at z=±0.85.
    The rig cuts that string out and draws its own."""

    def spine(z):
        q = z / 0.85
        return -0.300 * q * q + 0.030 * math.sin(abs(q) * math.pi) ** 2

    def section(z, rx, ry, n=6):
        return [V(spine(z) + math.cos(math.tau * j / n) * rx,
                  math.sin(math.tau * j / n) * ry, z) for j in range(n)]

    def thick(z):
        return .013 + .015 * max(0.0, math.sin((z + .85) / 1.7 * math.pi)) ** 0.7

    def stave_paint(t):
        p = t['p']
        z = p[:, 2]
        c = fill(len(p), 0x35170B)
        c = tint(c, 0.8 + 0.4 * noise(p, (60, 60, 12), 511))
        c = over(c, 0xA9672C, line(np.abs(t['u'] - .12), .05, .06))
        for at in (-.80, -.62, -.40, -.24, .26, .44, .62, .80):
            c = over(c, 0xC9A458, band(z, at - .022, at + .022, .003))
            c = over(c, 0x2A1A08, line(np.abs(z - at), .004, .002))
        return over(c, 0x8E1A10, band(z, -.09, .09, .004))

    stave = Part('stave', stave_paint, density=1.2, ao_floor=1.0, weapon=True)
    zs = [-.85 + 1.7 * i / 24 for i in range(25)]
    loft(stave, [section(z, thick(z), thick(z) * 1.25) for z in zs], held)
    string = Part('string', F.plain(0x2A1A12), density=0.4, ao_floor=1.0, weapon=True)
    loft(string, [[V(-.325 + math.cos(math.tau * j / 4) * .004,
                     math.sin(math.tau * j / 4) * .004, -.85 + 1.7 * i / 8)
                   for j in range(4)] for i in range(9)], held)
    return [stave, string]


# --- The spear ashigaru --------------------------------------------------

def ashigaru():
    skin = F.face(skin=0xB07A52, scalp='shaved', brow=1.3, scowl=.7,
                  beard='moustache', locks=0x1C130E)
    robe = F.cloth(0x6E6656, count=6, depth=.30)
    plate = plate_paint(studs=4, cords=9, edge=.17)
    steel_disc = disc_paint(0x4A4E58)

    return [
        *F.head(skin), *F.topknot(F.hair(0x1C130E), F.plain(0x8E2A1E)),
        *F.headband(F.cloth(0xD8D0BA, count=3, depth=.2), tails=True),
        *F.neck_part(F.flesh(0xA46A48), 1.08),
        *F.torso('robe', robe, team=lambda i, j: True,
                 bulk=lambda y: (1.0 + .08 * S.smooth(1.25, 1.55, y), 1.02)),
        *F.cord('harness', F.leather(0x3A2415, stitch=False), [
            [(34, 1.655), (22, 1.575), (14, 1.52)],
            [(-34, 1.655), (-22, 1.575), (-14, 1.52)],
            [(20, 1.40), (60, 1.36), (110, 1.40), (150, 1.52), (162, 1.63)],
            [(-20, 1.40), (-60, 1.36), (-110, 1.40), (-150, 1.52), (-162, 1.63)],
        ], width=.040, grow=.020, bulk=lambda y: (1.07, 1.04), team=False),
        # The round plate over his breast.
        *disc('breastplate', steel_disc, (0, 1.48, .128), .108, .052, torso_weight),
        *shoulder_dome(plate, 1, plates=4, reach=.082, half=.192, curve=.096),
        *plate_skirt(plate, (33, -33, 101, -101, 180), 29, tall=.130, step=.108),
        *F.sash(F.cloth(0x8E2A1E, count=14, depth=.35), grow=.012),
        *F.ties(F.cloth(0x8E2A1E, count=2), (((.03, 1.13, .185), (.01, .86, .262), .042),)),
        *F.sleeves(robe, end=.47, wide=1.06, team=True),
        *F.bare_arms(F.flesh(0xB07A52), start=.42, girth=1.08),
        *F.guards(F.leather(0x35231A, studs=(0xAAB0BA, 9)), start=.575, end=.875,
                  girth=1.12),
        *F.fists(F.glove_paint(0x3A2618, plate=0x2A2C34), haft_right=.027,
                 size=1.16),
        *F.seat(F.cloth(0x2E2C36)),
        *F.legs(F.cloth(0x35323E, count=7, depth=.34, hem=0x1C1A22), bottom=.50,
                flare=1.06),
        *F.shins(F.wraps(0x3A2D20, 0xB79A68, 21), girth=1.18, top=.57),
        *F.feet(F.boot_paint(0x3A2415, cap=0x23252E, split=False), size=1.12),
        *yari(),
    ]


def disc_paint(base):
    """An iron boss bound in gilt, the house's three commas on it."""

    def paint(t):
        p, u, v = t['p'], t['u'], t['v']
        x = p[:, 0]
        y = p[:, 1] - 1.48
        r = np.hypot(x, y)
        c = fill(len(p), base)
        c = tint(c, 0.84 + 0.32 * noise(p, (40, 40, 40), 521))
        c = over(c, 0xAEB6C6, 0.7 * line(np.hypot(x + .035, y - .040), .022, .030))
        c = over(c, 0xC8932C, ramp(.086, .090, r))
        c = over(c, 0xF6D878, line(np.abs(r - .097), .0036, .002))
        c = over(c, 0x14151A, line(np.abs(r - .083), .004, .002))
        for k in range(8):
            a = math.tau * k / 8
            c = over(c, 0xE8D49A, line(np.hypot(x - .068 * math.cos(a), y - .068 * math.sin(a)),
                                       .0075, .002))
        c = over(c, 0xC8932C, line(np.abs(r - .042), .0052, .002))
        for k in range(3):
            a = math.tau * k / 3 + math.pi / 2
            c = over(c, 0xF6D878, line(np.hypot(x - .018 * math.cos(a), y - .018 * math.sin(a)),
                                       .0115, .002))
        return c

    return paint


# --- The archer ----------------------------------------------------------

def yumi():
    skin = F.face(skin=0xBC8660, scalp='full', brow=1.05, scowl=.35, beard='none',
                  locks=0x17110D)
    kimono = F.cloth(0x7A7262, count=7, depth=.28)
    dark = F.cloth(0x2B3044, count=7, depth=.34, hem=0x171A26)
    arm = F.flesh(0xBC8660)
    fists = F.fists(F.glove_paint(0x3A2618, plate=0x2A2C34), haft_right=.012,
                    haft_left=.020, size=1.12)
    fists[0].paint = F.glove_paint(0xBC8660, deep=0x6B3F28, cuff=0xD8D0BA)
    return [
        *F.head(skin), *F.topknot(F.hair(0x17110D), F.plain(0xC9BFA6)),
        *F.headband(F.cloth(0xD8D0BA, count=3, depth=.2), y=1.958),
        *F.neck_part(F.flesh(0xBC8660)),
        # His bow arm and its shoulder are bare; the kimono covers the rest.
        *F.torso('chest', F.chest_flesh(0xBC8660, 0x7A4A2E), grow=-.004),
        *F.wrap_shell('kimono', kimono, [
            (1.095, -180, 180), (1.185, 78, 428), (1.30, 112, 404), (1.44, 150, 374),
            (1.56, 166, 352), (1.645, 172, 334), (1.703, 176, 316)],
            grow=.016, team=lambda i, j: True, cols=17),
        *F.cord('kimono_edge', F.cloth(0x1F2230, count=2), [
            [(-44, 1.700), (-26, 1.645), (-8, 1.56), (14, 1.44), (44, 1.30),
             (68, 1.19), (96, 1.12)]], width=.046, grow=.024, team=False),
        *F.cord('quiver_strap', F.leather(0x4A2D18), [
            [(-76, 1.690), (-40, 1.58), (0, 1.44), (36, 1.30), (66, 1.19)]],
            width=.050, grow=.030, team=False),
        # The sleeve he has slipped off hangs at his hip.
        *loose_sleeve(kimono),
        *F.sleeves(kimono, sides=(-1,), end=.52, wide=1.06, team=True),
        *F.bare_arms(arm, sides=(1,), girth=1.14),
        *F.bare_arms(arm, sides=(-1,), start=.47),
        *F.guards(F.wraps(0xD2C8AE, 0x4A2D18, 30), sides=(1,), start=.735,
                  end=.885, girth=.86, name='wristwrap'),
        # On the string arm, the heavy studded guard.
        *F.guards(F.leather(0x4A2D18, studs=(0xC9A458, 8)), sides=(-1,),
                  start=.565, end=.878, girth=1.22),
        *F.arm_ring(F.leather(0x35231A, studs=(0xAAB0BA, 6), stitch=False), 1, .36, .090),
        *fists,
        *F.quiver(F.leather(0x2A1A12, studs=(0xC9A458, 5)), F.plain(0x8A6A3C),
                  F.plain(0xEEE8D6, rim=0x8A2A18), arrows=11, z=-.188),
        *F.seat(dark),
        *F.legs(dark, bottom=.30, flare=1.14),
        *F.sash(F.cloth(0x1F2230, count=14, depth=.4), grow=.014, team=False),
        *F.ties(F.cloth(0x8E2A1E, count=2),
                (((.04, 1.13, .162), (.02, .84, .176), .040),
                 ((.07, 1.13, .158), (.12, .90, .170), .032))),
        *F.shins(F.wraps(0x2E2A30, 0xB79A68, 24), girth=1.04, top=.37),
        *F.feet(F.boot_paint(0x2B2831, strap=0xBC9F6C)),
        *yumi_bow(),
    ]


def loose_sleeve(paint):
    part = Part('loose_sleeve', paint, density=0.9)

    def weight(p):
        t = 0.5 * S.smooth(1.10, 0.86, p.y)
        return {'hips': 1 - t, 'upperleg.l': t}

    tube(part, [(.150, 1.180, -.010), (.226, 1.100, -.030), (.250, .960, -.045),
                (.236, .850, -.050)], [.050, .072, .062, .030], weight, n=8,
         team=lambda i, j: True)
    return [part]


# --- The brigand ----------------------------------------------------------

def braid_weight(p):
    t = S.smooth(1.84, 1.62, p.y)
    return {'head': 1 - t, 'chest': t}


def nobushi():
    skin = F.face(skin=0x9C6844, scalp='bald', brow=1.75, scowl=1.0, beard='full',
                  scar=True, locks=0x1A110C)
    rag = F.cloth(0x55432C, count=6, depth=.34, patches=0x6E5A3E, seed=2)
    vest = F.cloth(0x3E2C22, count=4, depth=.24, stripes=(0x8A6E4A, 16), seed=4)
    flesh = F.flesh(0x9C6844, soot=0x4A3322)
    return [
        *F.head(skin, skin=0x8E5A3C, nose_size=1.2),
        *F.tail_of_hair(F.hair(0x1A110C, braid=17),
                        [(0, 2.040, -.080), (0, 2.050, -.170), (0, 1.900, -.215),
                         (0, 1.700, -.215), (0, 1.500, -.230), (0, 1.330, -.222),
                         (0, 1.240, -.214)],
                        [.032, .048, .040, .034, .028, .018, .034], braid_weight),
        *F.headband(F.cloth(0x7A2417, count=4), y=1.955, team=False),
        *F.neck_part(flesh, 1.16),
        *F.torso('chest', F.chest_flesh(0x9C6844, 0x5C3620, soot=0x4A3322,
                                        hair=0x1E140E),
                 bulk=lambda y: (1.0 + .07 * S.smooth(1.25, 1.55, y), 1.03)),
        *F.wrap_shell('vest', vest, F.vest_rows([
            (1.14, 24), (1.30, 28), (1.44, 38), (1.56, 50), (1.645, 56),
            (1.703, 64)]), grow=.022, bulk=lambda y: (1.09, 1.07),
            team=lambda i, j: j in (0, 11)),
        # One plate off a better man's armour.
        *shoulder_dome(F.iron(0x4A4038, 0x948672, rust=0x6E3B1C), 1, plates=3,
                       reach=.062, half=.130, curve=.070, name='old_plate',
                       laced=False),
        *F.bare_arms(flesh, girth=1.18),
        *F.guards(F.leather(0x3A2415, studs=(0x8A8E96, 7)), sides=(-1,), start=.59,
                  end=.87, girth=1.12),
        *F.guards(F.wraps(0x6E5A42, 0x2A1C10, 28), sides=(1,), start=.70, end=.88,
                  girth=.94, name='wristwrap'),
        *F.arm_ring(F.cloth(0x7A2417, count=6), -1, .37, .055),
        *F.fists(F.glove_paint(0x9C6844, deep=0x4A2A18, cuff=0x3A2415),
                 haft_right=.027, size=1.18),
        *F.sash(F.cloth(0x7A2417, count=14, depth=.4), grow=.016),
        *F.ties(F.cloth(0x7A2417, count=2),
                (((-.06, 1.13, .180), (-.11, .82, .250), .046),)),
        *F.ragged_skirt('rags', F.cloth(0x33261C, count=3, patches=0x4E3B2A, seed=7),
                        ((48, 24), (-80, 26), (178, 42)), low=.80, jag=.10, seed=3),
        *F.seat(rag),
        *F.legs(rag, bottom=.55, flare=1.16),
        *F.shins(F.wraps(0x4B3F30, 0x1E140C, 17), girth=1.12, top=.59),
        *F.feet(F.boot_paint(0x8E5A3C, strap=0x9A7E4E, split=False), size=1.06),
        *cleaver(),
    ]


# --- The brigand's hunter --------------------------------------------------

def scarf_paint(t):
    c = F.cloth(0x2E3426, count=3, depth=.2)(t)
    return over(c, 0x161A10, line(np.abs(t['p'][:, 1] - 1.868), .006, .003))


def scarf():
    """A cloth pulled up over nose and mouth."""
    part = Part('scarf', scarf_paint, density=1.3, ao_floor=0.75)
    rows = []
    for y, rx, front in MASK_RINGS:
        row = hoop(y - .004, rx + .008, front + .006, front, MASK_ANGLES, power=2.2)
        for j in (3, 4):
            row[j].z += {1.893: .006, 1.860: .028}.get(y, 0.0)
        rows.append(row)
    low = [V(q.x * .72, 1.735, q.z * .86) for q in rows[-2]]
    loft(part, [*rows, low], rigid('head'), closed=False,
         out=lambda middle, i, j: Vector((middle.x, 0, middle.z)))
    return [part]


def hunter():
    skin = F.face(skin=0x9C6A46, scalp='full', brow=1.5, scowl=.85, beard='none',
                  locks=0x1E150F)
    coat = F.cloth(0x47513A, count=7, depth=.30, patches=0x5C4A30, seed=5)
    pelt = F.fur(0x6B563A, 0xC0A47A, 0x2A1E12)
    brown = F.cloth(0x4A3A28, count=7, depth=.32, patches=0x5E4C36, seed=9)
    return [
        *F.head(skin, skin=0x8E5A3C), *scarf(),
        # A deep hat of old straw, pulled low.
        *F.brimmed_hat(F.straw(0x9A7E4C, 0x45331A), (
            (2.235, 0), (2.215, .060), (2.160, .140), (2.085, .200), (2.000, .238),
            (1.962, .252)), tilt=.13, drop=.028, under=0x5A4426),
        *F.neck_part(F.flesh(0x9C6A46)),
        *F.torso('coat', coat, grow=.006),
        *F.mantle('pelt', pelt, (
            ((1.742, .120, .105, .122), (1.575, .318, .170, .205)),
            ((1.690, .150, .112, .140), (1.505, .262, .162, .225))), jag=.052),
        *F.cord('belts', F.leather(0x3A2415), [
            [(52, 1.56), (20, 1.42), (-18, 1.30), (-48, 1.19)]], width=.048,
            grow=.026, team=False),
        *F.sleeves(coat, end=.48, wide=1.0),
        *F.bare_arms(F.flesh(0x9C6A46), start=.43),
        *F.guards(pelt, start=.60, end=.855, girth=1.18),
        *F.fists(F.glove_paint(0x4A3222, plate=None), haft_right=.012,
                 haft_left=.020, size=1.12),
        *F.sash(F.cloth(0x7A2417, count=14, depth=.35), grow=.012),
        *F.ties(F.cloth(0x7A2417, count=2),
                (((.05, 1.13, .160), (.09, .86, .172), .040),)),
        *F.ragged_skirt('hide', pelt, ((-95, 34), (95, 34), (180, 40)), low=.83,
                        jag=.07, seed=11),
        *F.quiver(F.fur(0x4E3E2A, 0x8E7654, 0x1E150C), F.plain(0x6E5230),
                  F.plain(0x8A3A22, rim=0xE8DCC0), arrows=8, z=-.200),
        *F.seat(brown),
        *F.legs(brown, bottom=.52, flare=1.08),
        *F.shins(pelt, girth=1.24, top=.56),
        *F.feet(F.boot_paint(0x35241A, split=False), size=1.08),
    ]


# --- The oni ---------------------------------------------------------------

ONI, ONI_DEEP = 0xA6321F, 0x4C1008


def oni_face(t):
    p = t['p']
    x, y, z = p[:, 0], p[:, 1], p[:, 2]
    ax = np.abs(x)
    c = fill(len(p), ONI)
    c = tint(c, 0.86 + 0.28 * noise(p, (34, 34, 34), 531))
    front = ramp(0.03, 0.06, z)
    # A heavy ridge over sunken burning eyes.
    ridge = curve_of(ax, y, [(.006, 1.912), (.040, 1.931), (.092, 1.935)])
    c = tint(c, 1.28, front * line(ridge - .012, .008, .008))
    c = over(c, 0x2A0804, front * line(np.hypot((ax - .042) / 1.7, y - 1.903), .019, .006))
    c = over(c, 0xFFD23A, front * line(np.hypot((ax - .043) / 1.9, y - 1.901), .0098, .002))
    c = over(c, 0xFFF2A0, front * line(np.hypot((ax - .048) / 1.4, y - 1.9035), .0036, .002))
    c = over(c, 0x1A0402, front * line(np.hypot((ax - .040) * 2.4, y - 1.901), .0085, .002))
    c = over(c, 0x1E1008, front * line(ridge, .0078, .002))
    c = over(c, ONI_DEEP, front * line(segment(ax, y, (.008, 1.952), (.020, 1.918)), .003, .003))
    c = over(c, ONI_DEEP, front * line(np.hypot((ax - .017) / 1.5, y - 1.853), .0074, .003))
    # A wide snarl full of teeth.
    mouth = np.hypot(x / 3.0, y - 1.821 + 2.2 * x * x)
    c = over(c, 0x240604, front * line(mouth, .018, .002))
    teeth = ramp(.30, .42, np.abs(((x * 84) % 1) - 0.5))
    for at, tall in ((1.8318, .0050), (1.8100, .0050)):
        c = over(c, 0xF0E4C0, front * band(y + 2.2 * x * x, at - tall, at + tall, .001)
                 * line(ax, .046, .002) * (1 - teeth * .85))
    snarl = curve_of(ax, y, [(.022, 1.858), (.062, 1.842), (.076, 1.806)])
    c = over(c, ONI_DEEP, front * line(snarl, .0048, .002))
    c = tint(c, 1.22, front * line(snarl - .011, .004, .004))
    return c


def curve_of(x, y, points):
    return np.min([segment(x, y, a, b) for a, b in zip(points, points[1:])], axis=0)


def oni_head():
    skull = F.head(oni_face, skin=0x8E2818, deep=ONI_DEEP, nose_size=1.55)
    bone = F.plain(0xEADFC2, rim=0x6E4A26)
    horns = F.spikes('horns', bone, [
        ([(s * .052, 2.030, .068), (s * .104, 2.108, .108), (s * .146, 2.205, .096),
          (s * .136, 2.300, .052)], [.040, .033, .021, .008], rigid('head'), 6)
        for s in SIDES], density=1.2, ao_floor=0.85)
    tusks = F.spikes('tusks', bone, [
        ([(s * .042, 1.806, .104), (s * .062, 1.834, .132), (s * .068, 1.872, .130)],
         [.014, .010, .004], rigid('head'), 4) for s in SIDES], density=1.2,
        ao_floor=0.9)

    # A white mane thrown back from the brow and over the shoulders.
    locks = []

    def root(angle, y):
        rx, front, back, cz = S.table(HEAD, y)
        return hoop(y, rx - .006, front - .006, back - .006, [angle], cz=cz)[0]

    for ring, (y, count, spread_, length) in enumerate((
            (2.052, 9, 150, .20), (2.000, 11, 130, .27), (1.930, 11, 112, .34),
            (1.862, 9, 100, .30))):
        for i in range(count):
            angle = 180 + spread_ * (2 * i / (count - 1) - 1)
            a = root(angle, y)
            out = Vector((a.x, 0, a.z + .006)).normalized()
            fling = .8 + ((i * 7 + ring * 3) % 5) / 10
            b = a + out * length * .30 * fling + Vector((0, .026 - ring * .036, -.040))
            c = b + out * length * .20 * fling + Vector((0, -.095 - ring * .022, -.045))
            d = c + out * length * .05 + Vector((0, -.095 - ring * .018, -.012))
            locks.append(([a, b, c, d], [.050, .052, .032, .004], braid_weight, 5))
    mane = F.spikes('mane', F.hair(0xBFB7A4, 0xF4F0E4), locks, density=0.9,
                    ao_floor=0.42)
    return [*skull, horns, tusks, mane]


def oni_bulk(y):
    """Barrel chest and a thick middle."""
    t = S.smooth(1.18, 1.56, y)
    return 1.16 + .34 * t, 1.18 + .24 * t


def oni():
    flesh = F.flesh(ONI, deep=ONI_DEEP, seed=3)
    iron = F.iron(0x34363E, 0x8A909E)
    studded = F.leather(0x23150E, studs=(0xB9BEC8, 8), stitch=False)
    tiger = F.fur(0xD27A22, 0xF6B458, 0x4A2808, stripes=0x150B04)
    claws = F.glove_paint(ONI, deep=ONI_DEEP)
    return [
        *grown(oni_head()),
        *F.neck_part(flesh, 1.75),
        *F.torso('chest', F.chest_flesh(ONI, ONI_DEEP, hair=0x2A0A06), bulk=oni_bulk,
                 sides=16),
        *shoulder_dome(F.iron(0x2E3038, 0x8A909E, rust=0x5A2A14), 1, plates=2,
                       reach=.085, half=.185, curve=.100, name='pauldron',
                       laced=False),
        *F.bare_arms(flesh, girth=1.62),
        *F.arm_ring(studded, -1, .40, .075),
        *F.guards(studded, start=.585, end=.878, girth=1.52),
        *F.fists(claws, haft_right=.032, haft_left=.012, size=1.55),
        *F.sash(F.cloth(0x9A7E4E, count=22, depth=.5, weave=.2), grow=.030,
                bulk=oni_bulk, team=False),
        *F.ties(F.cloth(0x7A2417, count=2),
                (((.02, 1.12, .222), (-.01, .78, .305), .070),)),
        *F.ragged_skirt('tiger', tiger, (
            (0, 36), (78, 34), (-78, 34), (146, 36), (-146, 36)), top=1.170, low=.78,
            jag=.085, flare=.30, radius=(.228, .192), seed=5),
        *F.seat(tiger, wide=1.16),
        *F.thighs(flesh, girth=1.68),
        *F.shins(flesh, girth=1.70, top=.65),
        *F.shins(iron, girth=1.90, top=.28, name='anklets',
                 rows=[(.265, .042, .040, .047, .115, -.040),
                       (.175, .037, .039, .042, .115, -.058),
                       (.140, .037, .039, .042, .115, -.062)]),
        *F.feet(F.boot_paint(ONI, cap=0x3A1008), soles=False, size=1.26),
        *kanabo(),
    ]
