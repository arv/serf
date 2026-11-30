"""Render or export the game's people.

    blender -b -P tools/blender/build.py -- preview OUT_DIR NAME...
    blender -b -P tools/blender/build.py -- export NAME...   (or `all`)

`preview` writes NAME_front.png, _three, _side, _back and _face, and the
paint atlas. `export` writes public/models/japan/NAME.glb.
"""

import math
import pathlib
import sys

from mathutils import Matrix

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
sys.dont_write_bytecode = True

import bushi  # noqa: E402
import laborer  # noqa: E402
import painter  # noqa: E402
import samurai as S  # noqa: E402
import village  # noqa: E402
import warband  # noqa: E402

# name: the list of its parts
FIGURES = {
    'peasant': village.peasant,
    'laborer': laborer.parts,
    'farmer': village.farmer,
    'miner': village.miner,
    'samurai': bushi.parts,
    'ashigaru': warband.ashigaru,
    'yumi': warband.yumi,
    'nobushi': warband.nobushi,
    'hunter': warband.hunter,
    'oni': warband.oni,
    'elder': village.elder,
}
# The bow is drawn in its own frame and held in the left hand by the game, so
# a preview leaves it out.
UNPOSED = {'yumi'}


def pose(body, weapon, hand):
    """Lower the arms out of the T-pose (a render only, never exported)."""
    names = {g.index: g.name for g in body.vertex_groups}
    spins = {}
    for side, s in (('l', 1), ('r', -1)):
        pivot = S.P(S.J[f'upperarm.{side}'])
        spins[side] = (pivot, Matrix.Rotation(s * math.radians(70), 3, 'Y'))
    for v in body.data.vertices:
        co = v.co.copy()
        for side, (pivot, turn) in spins.items():
            w = sum(g.weight for g in v.groups
                    if names[g.group].endswith('.' + side)
                    and names[g.group].split('.')[0]
                    in ('upperarm', 'lowerarm', 'wrist', 'hand'))
            if w:
                co = co.lerp(pivot + turn @ (co - pivot), w)
        v.co = co
    if not weapon:
        return
    pivot, turn = spins[hand]
    slot = pivot + turn @ (S.P(S.J[f'handslot.{hand}']) - pivot)
    axes = [turn @ S.P(S.RIG['axes'][f'handslot.{hand}.{a}']) for a in 'xyz']
    frame = Matrix((axes[0], axes[1], axes[2])).transposed()
    back = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))
    for v in weapon.data.vertices:
        v.co = slot + frame @ (back @ v.co)


def preview(out, names):
    for name in names:
        def posed(body, weapon, hand, name=name):
            if weapon and name in UNPOSED:
                weapon.hide_render = True
                weapon = None
            pose(body, weapon, hand)

        painter.preview(out, name, FIGURES[name](), posed)


def export(names):
    for name in names:
        painter.export(name, FIGURES[name]())


if __name__ == '__main__':
    args = sys.argv[sys.argv.index('--') + 1:]
    if args[0] == 'preview':
        folder = pathlib.Path(args[1]).resolve()
        folder.mkdir(parents=True, exist_ok=True)
        preview(folder, args[2:])
    else:
        export(list(FIGURES) if args[1:] == ['all'] else args[1:])
