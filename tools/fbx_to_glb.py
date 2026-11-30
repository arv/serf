"""Convert a folder of FBX files to GLB with Blender, mirroring the layout.

  /Applications/Blender.app/Contents/MacOS/Blender --background \
      --python tools/fbx_to_glb.py -- SRC_DIR OUT_DIR [--scale N] [--only GLOB ...]

Textures are not embedded: the GLBs keep their material names and base colours
only, and the game binds the shared palette texture itself. Writes
OUT_DIR/manifest.json with, per model: materials, skinned, clips and the
bounding-box size in metres. With --only the manifest is merged, not replaced.

  --scale N    extra uniform scale, for when sizes come out wrong (Unreal works
               in cm; Blender's importer normally converts using the FBX units)
  --only GLOB  convert only relative paths matching the glob (repeatable)
  --vertex-colors  keep the active vertex colour layer (dropped by default)
"""

import argparse
import fnmatch
import json
import os
import sys
import traceback

import bpy
from mathutils import Vector


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(prog="fbx_to_glb.py")
    p.add_argument("src")
    p.add_argument("out")
    p.add_argument("--scale", type=float, default=1.0)
    p.add_argument("--only", action="append", default=[])
    p.add_argument("--vertex-colors", action="store_true")
    return p.parse_args(argv)


def world_size(meshes):
    lo = Vector((float("inf"),) * 3)
    hi = Vector((float("-inf"),) * 3)
    for ob in meshes:
        for corner in ob.bound_box:
            v = ob.matrix_world @ Vector(corner)
            lo = Vector(map(min, lo, v))
            hi = Vector(map(max, hi, v))
    if not meshes:
        return [0, 0, 0]
    # Blender is Z-up; report as glTF/three.js see it: x = width, y = height, z = depth.
    d = hi - lo
    return [round(d.x, 3), round(d.z, 3), round(d.y, 3)]


def curve_lists(action):
    """F-curve collections of an action: layered (Blender 4.4+) or legacy."""
    if getattr(action, "layers", None):
        for layer in action.layers:
            for strip in layer.strips:
                for bag in strip.channelbags:
                    yield bag.fcurves
    else:
        yield action.fcurves


def fcurves(action):
    for curves in curve_lists(action):
        yield from curves


def drop_object_curves():
    """Unreal animation FBX files animate the armature object itself (the root
    bone turns into the object, keyed at scale 0.01). Played on a character,
    that track would shrink its "root" node to 1%. Keep bone curves only."""
    for action in bpy.data.actions:
        for curves in curve_lists(action):
            for fc in [fc for fc in curves if not fc.data_path.startswith("pose.bones")]:
                curves.remove(fc)


def apply_scale(armatures):
    """Bake object scale into the data so every node comes out at scale 1 and
    bones are in metres. transform_apply does not touch animation, so bone
    location curves are scaled by hand; otherwise clips would move bones 100x
    too far on a skeleton whose scale has been applied."""
    drop_object_curves()
    factors = {a.name: a.scale.x for a in armatures}
    bpy.ops.object.select_all(action="SELECT")
    if bpy.context.selected_objects:
        bpy.context.view_layer.objects.active = bpy.context.selected_objects[0]
        bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
    factor = next(iter(factors.values()), 1.0)
    if abs(factor - 1.0) > 1e-6:
        for action in bpy.data.actions:
            for fc in fcurves(action):
                if fc.data_path.endswith(".location"):
                    for k in fc.keyframe_points:
                        k.co.y *= factor
                        k.handle_left.y *= factor
                        k.handle_right.y *= factor
                    fc.update()


def convert(src, dst, scale, vertex_colors):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    # Unreal skeletons have no dummy end bones, so every leaf bone is real: keep them.
    bpy.ops.import_scene.fbx(filepath=src, global_scale=scale, use_anim=True, ignore_leaf_bones=False)

    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    armatures = [o for o in bpy.data.objects if o.type == "ARMATURE"]
    apply_scale(armatures)

    # One clip per animation file, named after the file (Unreal calls them all "Unreal Take").
    stem = os.path.splitext(os.path.basename(src))[0]
    for i, action in enumerate(bpy.data.actions):
        action.name = stem if i == 0 else f"{stem}_{i}"

    bpy.context.view_layer.update()
    info = {
        "materials": sorted({s.material.name for o in meshes for s in o.material_slots if s.material}),
        "skinned": any(m.type == "ARMATURE" for o in meshes for m in o.modifiers),
        "bones": sum(len(a.data.bones) for a in armatures),
        "clips": sorted(a.name for a in bpy.data.actions),
        "size": world_size(meshes),
        "triangles": sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in meshes),
    }

    os.makedirs(os.path.dirname(dst), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=dst,
        export_format="GLB",
        export_image_format="NONE",
        export_yup=True,
        export_apply=False,
        export_animations=bool(bpy.data.actions),
        export_animation_mode="ACTIONS",
        export_skins=True,
        export_tangents=False,
        # three.js multiplies base colour by COLOR_0 when present; Synty's vertex
        # colours are shader masks, not tints, so leave them out by default.
        export_vertex_color="ACTIVE" if vertex_colors else "NONE",
        export_cameras=False,
        export_lights=False,
    )
    return info


def main():
    args = parse_args()
    src_root, out_root = os.path.abspath(args.src), os.path.abspath(args.out)
    files = []
    for d, _, names in os.walk(src_root):
        for n in sorted(names):
            if n.lower().endswith(".fbx"):
                rel = os.path.relpath(os.path.join(d, n), src_root)
                if not args.only or any(fnmatch.fnmatch(rel, g) for g in args.only):
                    files.append(rel)
    files.sort()

    manifest_path = os.path.join(out_root, "manifest.json")
    manifest = {}
    if args.only and os.path.exists(manifest_path):
        with open(manifest_path) as f:
            manifest = json.load(f)

    failed = []
    for i, rel in enumerate(files, 1):
        key = os.path.splitext(rel)[0] + ".glb"
        try:
            manifest[key] = convert(os.path.join(src_root, rel), os.path.join(out_root, key), args.scale, args.vertex_colors)
            print(f"[{i}/{len(files)}] ok   {key} {manifest[key]['size']}", flush=True)
        except Exception as e:  # keep going; report at the end
            traceback.print_exc()
            failed.append((rel, str(e)))
            print(f"[{i}/{len(files)}] FAIL {rel}: {e}", flush=True)

    os.makedirs(out_root, exist_ok=True)
    with open(manifest_path, "w") as f:
        json.dump(dict(sorted(manifest.items())), f, indent=1)
    print(f"\nConverted {len(files) - len(failed)}/{len(files)}, failed {len(failed)}")
    for rel, why in failed:
        print(f"  {rel}: {why}")


main()
