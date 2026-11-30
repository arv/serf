"""The village folk besides the working villager (laborer.py): the peasant
who hauls, the farmer, the miner and the old abbot of the monument.
"""

import math

import numpy as np
from mathutils import Vector

import folk as F
import samurai as S
from laborer import HEAD, SIDES, hoop, neck, rigid, spread, torso_weight, tube
from painter import (Part, band, columns, fill, line, loft, noise, over, ramp,
                     segment, tint)

V = S.V
STRAW = 0xBC9F6C


# --- The peasant ---------------------------------------------------------

def peasant():
    """Light on his feet to carry: a short coat in the seat's colour, short
    dark breeches, bare shins and a towel round his head."""
    skin = F.face(skin=0xB98258, scalp='full', brow=.95, beard='stubble',
                  locks=0x1E140E)
    flesh = F.flesh(0xB98258)
    coat = F.cloth(0x7A7262, count=7, depth=.28)
    dark = F.cloth(0x2E3350, count=7, depth=.34, hem=0x181B2B)
    linen = F.cloth(0xD6CFBA, count=3, depth=.2)
    return [
        *F.head(skin), *F.topknot(F.hair(0x1E140E), F.plain(0xD6CFBA)),
        *F.headband(linen, y=1.958, grow=.011, team=False),
        *F.neck_part(flesh),
        *F.torso('chest', F.chest_flesh(0xB98258, 0x7A482C), grow=-.004),
        *F.wrap_shell('coat', coat, F.vest_rows([
            (1.12, 20), (1.30, 22), (1.44, 30), (1.56, 40), (1.645, 47),
            (1.703, 56)]), grow=.016, team=lambda i, j: True),
        # The coat's pale facing, down both edges of the opening.
        *F.cord('facing', linen, [
            [(s * a, y) for a, y in ((56, 1.703), (47, 1.645), (40, 1.56), (30, 1.44),
                                     (22, 1.30), (20, 1.13))]
            for s in SIDES], width=.012, grow=.022, team=False),
        *F.ragged_skirt('tails', coat, (
            (46, 28), (-46, 28), (112, 34), (-112, 34), (180, 34)), top=1.135,
            low=.89, jag=0.0, flare=.34, radius=(.178, .138),
            team=lambda i, j: True),
        *F.sleeves(coat, end=.55, wide=.92, hang=.62, team=True),
        *F.bare_arms(flesh, start=.50),
        *F.fists(F.glove_paint(0xB98258, deep=0x6B3F28), haft_right=.012,
                 size=1.14),
        *F.sash(F.cloth(0x23202A, count=14, depth=.4), grow=.014, team=False),
        *F.ties(F.cloth(0x23202A, count=2),
                (((.04, 1.13, .174), (.06, .90, .218), .036),), team=False),
        *F.seat(dark),
        *F.legs(dark, bottom=.66, flare=1.04),
        *F.shins(flesh, girth=1.06, top=.65),
        *F.shins(F.wraps(0x6E6252, 0x2A1C10, 30, cross=False), girth=1.16, top=.27,
                 name='ankles', rows=[(.265, .042, .040, .047, .115, -.040),
                                      (.170, .035, .037, .040, .115, -.058),
                                      (.095, .041, .046, .046, .115, -.066)]),
        *F.feet(F.boot_paint(0x9A6844, strap=STRAW, split=False)),
    ]


# --- The farmer ------------------------------------------------------------

def farmer():
    """Under a hat as wide as his shoulders and a cape of straw."""
    skin = F.face(skin=0xA87048, scalp='full', brow=1.15, beard='moustache', age=.45,
                  locks=0x2A1E14)
    flesh = F.flesh(0xA87048)
    muddy = F.flesh(0xA87048, soot=0x3E2A18, seed=7)
    indigo = F.cloth(0x2F4466, count=7, depth=.34, patches=0x42587A, seed=11)
    trousers = F.cloth(0x4E4434, count=7, depth=.32, patches=0x655840, seed=13)
    return [
        *F.head(skin, skin=0x9A6240),
        *F.brimmed_hat(F.straw(0xCBAE70, 0x6C5128, course=.032), (
            (2.262, 0), (2.225, .070), (2.165, .165), (2.098, .268), (2.040, .372)),
            tilt=.055, drop=.014, under=0x80612F, sides=18),
        *F.neck_part(flesh),
        *F.torso('jacket', indigo),
        *F.cord('tasuki', F.cloth(0xD6CFBA, count=3), [
            [(52, 1.655), (28, 1.545), (0, 1.42), (-30, 1.30), (-52, 1.22)],
            [(-52, 1.655), (-28, 1.545), (0, 1.42), (30, 1.30), (52, 1.22)],
        ], width=.040, grow=.017),
        # The rain cape: three skirts of straw, open down the front.
        *F.mantle('cape', F.reeds(), (
            ((1.738, .108, .100, .114), (1.545, .338, .176, .222)),
            ((1.600, .232, .146, .190), (1.330, .322, .182, .262)),
            ((1.400, .205, .136, .205), (1.120, .272, .170, .278))), jag=.066,
            seed=2),
        *F.sleeves(indigo, end=.49, wide=.96, hang=.8),
        *F.arm_ring(F.cloth(0x243652, count=9), 1, .50, .046, name='cuff_l'),
        *F.arm_ring(F.cloth(0x243652, count=9), -1, .50, .046, name='cuff_r'),
        *F.bare_arms(flesh, start=.45, girth=1.02),
        *F.fists(F.glove_paint(0xA87048, deep=0x5C3620), haft_right=.017,
                 size=1.14),
        *F.sash(F.cloth(0x8E2A1E, count=14, depth=.35), grow=.012),
        *F.ties(F.cloth(0x8E2A1E, count=2),
                (((.05, 1.13, .152), (.10, .88, .158), .040),)),
        *F.seat(trousers),
        *F.legs(trousers, bottom=.60, flare=1.12),
        *F.shins(muddy, girth=1.08, top=.65),
        *F.feet(F.boot_paint(0x6E4A30, strap=STRAW, split=False)),
    ]


# --- The miner ----------------------------------------------------------------

def basket_paint(t):
    p, u = t['p'], t['u']
    y = p[:, 1]
    row = y / .046
    cell = u * 18 + (np.floor(row) % 2) * .5
    c = fill(len(p), 0x8A6A3A)
    shade = noise(np.stack([np.floor(cell), np.floor(row), u * 0], axis=1) + .5,
                  (1, 1, 1), 601)
    c = tint(c, 0.7 + 0.55 * shade)
    c = over(c, 0x2E1E0C, line(np.minimum(row % 1, 1 - row % 1), .12, .06))
    c = over(c, 0x3A2812, line(np.minimum(cell % 1, 1 - cell % 1), .08, .05))
    for at in (1.135, 1.585):
        c = over(c, 0x3E2410, band(y, at - .022, at + .022, .003))
    return c


def ore_paint(t):
    p = t['p']
    c = fill(len(p), 0x35302C)
    c = tint(c, 0.7 + 0.6 * noise(p, (60, 60, 60), 603))
    c = over(c, 0xB8702E, 0.8 * ramp(.66, .8, noise(p, (46, 46, 46), 605)))
    return over(c, 0xE8EEF6, ramp(.82, .9, noise(p, (74, 74, 74), 607)))


def basket():
    """A tall woven carrier on his back, heaped with ore."""
    part = Part('basket', basket_paint, density=0.95)
    rings = []
    for y, rx, rz, z in ((1.115, .070, .050, -.185), (1.135, .108, .076, -.202),
                         (1.340, .136, .098, -.232), (1.585, .168, .120, -.258),
                         (1.610, .158, .112, -.258)):
        rings.append([V(math.sin(math.tau * j / 12) * rx, y,
                        z + math.cos(math.tau * j / 12) * rz) for j in range(12)])
    loft(part, [[V(0, 1.105, -.185)], *rings], rigid('chest'))
    lumps = []
    for i, (x, y, z, r) in enumerate((
            (-.085, 1.60, -.240, .062), (.060, 1.615, -.225, .070),
            (-.005, 1.625, -.305, .066), (.090, 1.59, -.300, .050),
            (-.070, 1.59, -.322, .048), (.000, 1.655, -.250, .058))):
        lean = Vector((((i * 7) % 5 - 2) * .012, r * 1.1, ((i * 3) % 5 - 2) * .012))
        a = Vector((x, y - r * .5, z))
        lumps.append(([a, a + lean * .45, a + lean], [r * .55, r, r * .3],
                      rigid('chest'), 5))
    return [part, F.spikes('ore', ore_paint, lumps, density=0.9, ao_floor=0.6)]


def miner():
    """Stripped to a leather vest, with the day's ore on his back."""
    skin = F.face(skin=0x9A6644, scalp='full', brow=1.45, scowl=.55, beard='full',
                  soot=0x1E1510, locks=0x140E0A)
    flesh = F.flesh(0x9A6644, soot=0x2E2018, seed=5)
    hide = F.leather(0x4A2F1C)
    dark = F.cloth(0x34302E, count=7, depth=.32, patches=0x484038, seed=17)
    return [
        *F.head(skin, skin=0x8A5838, nose_size=1.15),
        # The towel round his head is the clan's, to be seen from above.
        *F.headband(F.cloth(0xCFC7AE, count=4, depth=.26), y=1.975, grow=.018),
        *F.neck_part(flesh, 1.12),
        *F.torso('chest', F.chest_flesh(0x9A6644, 0x5A341E, soot=0x2E2018,
                                        hair=0x1A100A),
                 bulk=lambda y: (1.0 + .08 * S.smooth(1.25, 1.55, y), 1.04)),
        *F.wrap_shell('vest', hide, F.vest_rows([
            (1.14, 20), (1.30, 24), (1.44, 34), (1.56, 46), (1.645, 52),
            (1.703, 62)]), grow=.022, bulk=lambda y: (1.09, 1.07),
            team=lambda i, j: j in (0, 11)),
        *F.cord('basket_straps', F.leather(0x35200F, stitch=False), [
            [(s * a, y) for a, y in ((150, 1.50), (112, 1.665), (80, 1.700),
                                     (50, 1.60), (42, 1.46), (70, 1.33))]
            for s in SIDES], width=.036, grow=.038,
            bulk=lambda y: (1.07, 1.05), team=False),
        *basket(),
        *F.bare_arms(flesh, girth=1.22),
        *F.guards(F.wraps(0x5A4E40, 0x1E140C, 30), start=.665, end=.875, girth=1.06),
        *F.fists(F.glove_paint(0x8A5838, deep=0x3E2214), haft_right=.020,
                 size=1.18),
        *F.sash(F.cloth(0x8E2A1E, count=14, depth=.35), grow=.014),
        *F.panel('apron', hide, ((1.130, .134, .092), (1.030, .158, .102),
                                 (.870, .176, .112), (.720, .170, .108),
                                 (.690, .168, .108)),
                 team=lambda i, j: i == 3),
        *F.seat(dark),
        *F.legs(dark, bottom=.60, flare=1.10),
        *F.shins(F.wraps(0x4E4436, 0xA88E60, 19), girth=1.16, top=.62),
        *F.feet(F.boot_paint(0x32241A, split=False), size=1.08),
    ]


# --- The old abbot ------------------------------------------------------------

SAFFRON = 0xB4761E


def robe_weight(p):
    """The long skirt swings with the legs, a little at the knee."""
    if p.y > 1.06:
        return {'hips': 1.0}
    side = 'l' if p.x > 0 else 'r'
    across = min(1.0, abs(p.x) / .14)
    t = 0.8 * S.smooth(1.06, .70, p.y) * (0.35 + 0.65 * across)
    low = 0.55 * S.smooth(.62, .34, p.y) * across
    return {'hips': 1 - t, f'upperleg.{side}': t * (1 - low), f'lowerleg.{side}': t * low}


def long_skirt(paint, low=.16):
    part = Part('robe_skirt', paint, density=0.85)
    rings = []
    for y, rx, rz in ((1.150, .160, .120), (1.020, .190, .140), (.760, .222, .162),
                      (.480, .246, .180), (low, .268, .196)):
        ring = hoop(y, rx, rz, rz, spread(22), power=2.2)
        if y < 1.0:
            for j, q in enumerate(ring):
                if j % 2:
                    q.x *= .90
                    q.z *= .90
        rings.append(ring)
    loft(part, rings, robe_weight)
    return [part]


def kesa_paint(t):
    """The patched mantle: squares of dark red stitched with gold."""
    p, u, v = t['p'], t['u'], t['v']
    c = fill(len(p), 0x5E1A14)
    c = tint(c, 0.82 + 0.36 * noise(p, (26, 26, 26), 611))
    grid = np.minimum(np.abs(((p[:, 1] * 15) % 1) - .5), np.abs(((u * 2) % 1) - .5))
    c = over(c, 0xD6A63C, line(grid, .045, .02))
    return over(c, 0xD6A63C, line(np.minimum(u, 1 - u), .07, .03))


def bead(centre, r):
    """One bead as `loft` arguments."""
    c = Vector(centre)

    def ring(dy, w):
        return [c + Vector((math.cos(math.tau * j / 6) * w, dy,
                            math.sin(math.tau * j / 6) * w)) for j in range(6)]

    return ([[c + Vector((0, -r, 0))], ring(-r * .55, r * .84), ring(r * .55, r * .84),
             [c + Vector((0, r, 0))]], torso_weight, {})


def beads():
    part = Part('beads', F.plain(0x3E1E0C, gleam=0xC07A3A), density=1.1, ao_floor=0.8)
    pieces = []
    for i in range(19):
        a = -108 + 216 * i / 18
        sag = math.cos(math.radians(a * 90 / 108))
        y = 1.690 - .215 * sag ** 1.6
        q = F.trunk_at(y, a * (1 - .45 * sag), .040)
        pieces.append(bead(q, .027 if i != 9 else .042))
    columns(part, pieces)
    return [part]


def beard_weight(p):
    t = S.smooth(1.76, 1.56, p.y)
    return {'head': 1 - t, 'chest': t}


def whiskers():
    white = F.hair(0xD8D4C8, 0xFFFFFF)
    locks = [
        ([(x, 1.806, .100), (x * 1.5, 1.700, .150 - abs(x) * .4),
          (x * 1.7, 1.560 + abs(x), .190 - abs(x) * .6),
          (x * 1.2, 1.420 + abs(x) * 2.6, .182 - abs(x) * .7)],
         [.030 - abs(x) * .15, .036 - abs(x) * .2, .024, .003], beard_weight, 5)
        for x in (-.052, -.026, 0.0, .026, .052)]
    for s in SIDES:
        locks.append(([(s * .006, 1.842, .122), (s * .054, 1.826, .122),
                       (s * .084, 1.780, .114), (s * .092, 1.700, .122)],
                      [.015, .014, .009, .002], beard_weight, 4))
        locks.append(([(s * .018, 1.926, .112), (s * .070, 1.936, .102),
                       (s * .108, 1.912, .076), (s * .122, 1.862, .066)],
                      [.012, .014, .008, .002], rigid('head'), 4))
    return [F.spikes('whiskers', white, locks, density=1.1, ao_floor=0.75)]


def elder():
    skin = F.face(skin=0xB08060, scalp='bald', brow=1.6, beard='white', age=1.0,
                  locks=0x8A847A)
    saffron = F.cloth(SAFFRON, count=8, depth=.30, hem=0x6E440E)
    under = F.cloth(0xD8CFB4, count=4, depth=.2)
    return [
        *F.head(skin, skin=0x9E7054), *whiskers(),
        *F.neck_part(F.flesh(0xB08060)),
        *F.torso('robe', saffron, bulk=lambda y: (1.03, 1.05)),
        *F.cord('collar', under, [
            [(s * a, y) for a, y in ((74, 1.700), (40, 1.62), (14, 1.50),
                                     (-6, 1.38))]
            for s in SIDES], width=.030, grow=.016, bulk=lambda y: (1.03, 1.05),
            team=False),
        # The mantle over his left shoulder, front and back to the right hip.
        *F.cord('kesa', kesa_paint, [
            [(70, 1.690), (38, 1.60), (8, 1.47), (-22, 1.34), (-56, 1.23),
             (-84, 1.17)],
            [(106, 1.690), (140, 1.58), (172, 1.45), (206, 1.32), (240, 1.22),
             (268, 1.17)]],
            width=.150, grow=.030, bulk=lambda y: (1.03, 1.05), team=False),
        *beads(),
        *long_skirt(saffron),
        *F.sash(F.cloth(0x4A2A12, count=14, depth=.35), grow=.016, team=False),
        *F.sleeves(saffron, end=.62, wide=1.10, hang=1.28),
        *F.bare_arms(F.flesh(0xB08060), start=.53, girth=.94),
        *F.fists(F.glove_paint(0xB08060, deep=0x6B3F28), haft_right=.024,
                 size=1.06),
        *F.shins(under, girth=1.0, top=.28, name='ankles',
                 rows=[(.265, .042, .040, .047, .115, -.040),
                       (.170, .035, .037, .040, .115, -.058),
                       (.095, .041, .046, .046, .115, -.066)]),
        *F.feet(F.boot_paint(0xD8CFB4, strap=0x3A2410)),
    ]
