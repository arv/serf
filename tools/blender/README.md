# The people, built in Blender

Every unit in the game is modelled, painted and exported by these scripts.
Nothing is sculpted by hand, so a change here and a re-export is the whole
workflow. Needs Blender 5.2.

They are low-poly figures with painted textures, after the early 3D strategy
games: 2,500 to 4,500 triangles, with folds, faces, weave, light and shadow
painted into one 1024 texture.

| File | What it holds |
| --- | --- |
| `painter.py` | Lofting, the atlas, the painted light, export and preview. |
| `folk.py` | Parts the figures share: faces, hats, clothes, arms, legs, things carried, each taking its own paint. |
| `warband.py` | The spear ashigaru, the archer, the brigand, their hunter and the oni, with their weapons. |
| `village.py` | The peasant, the farmer, the miner and the old abbot. |
| `laborer.py` | The working villager (builder, woodcutter, fisher). |
| `bushi.py` | The samurai and the sword. |
| `build.py` | The command line. |
| `samurai.py` | The rig space, the bind pose and the skin weights the others use. Its older baked samurai is no longer exported. |
| `export_joints.py` | Writes `joints.json`, the game rig's bind pose, from `src/render/japanRig.ts`. |

```sh
alias blender=/Applications/Blender.app/Contents/MacOS/Blender

# Look at figures: writes NAME_front, _three, _side, _back and _face.
blender -b -P tools/blender/build.py -- preview /tmp/people peasant oni

# Paint and write public/models/japan/NAME.glb (a few seconds each).
blender -b -P tools/blender/build.py -- export peasant
blender -b -P tools/blender/build.py -- export all
```

If the proportions in `japanRig.ts` change, run
`python3 tools/blender/export_joints.py` and re-export everything.

## Painting

A figure is a list of `Part`s. Each is lofted from rings of points, carries
its own skin weights, and has a `paint` function that colours its texels from
where they sit on the body, so a detail is placed in the same units as the
mesh. A `Part` marked `weapon` is exported as the held `weapon` on the same
texture. Paint is laid out in the arms-level pose, so a part that is scaled
afterwards has to hand its painter the unscaled points (`bushi.grown`).

Check a new part from the side and in motion: anything that does not reach
what holds it reads as floating.

## What a model file holds

- `body`, the close-up mesh, and `far`, the one for the zoom at which a whole
  village is on screen. These figures are light enough that the two are the
  same mesh.
- Two materials, `NAME` and `NAME_team`, on one atlas. The second is painted
  grey and the game multiplies the seat's colour into it. The preview dyes it
  green.
- `weapon`, where the figure has one, in the weapon slot's frame (grip at
  the origin, up +y). A blade's edge points along +x: the clips swing it that
  way, and it faces down while the figure stands. The bow is the exception:
  it has to match the string measurements in `characters.ts`, which cuts its
  string out and animates its own.

Skins are bound by bone name, so only the vertex positions and weights
matter, not which way Blender points a bone.
