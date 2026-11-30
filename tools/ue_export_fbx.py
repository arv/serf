"""Bulk-export a content folder from an Unreal project to FBX (meshes,
skeletal meshes, animations) and PNG (textures), mirroring the folder layout.

Run headless with UnrealEditor-Cmd (see the shell command that came with this
script). Settings come from environment variables:

  EXPORT_ROOT  content path to export, e.g. /Game/PolygonSamuraiEmpire
               (default: /Game, everything in the project)
  EXPORT_DIR   output folder on disk (required)
  EXPORT_FORCE set to 1 to re-export files that already exist (default: skip
               them, so a crashed run can simply be started again)

Do not pass -nullrdr: skeletal meshes assert without render data. Use
-AllowCommandletRendering instead.

Prints one line per asset and a summary of anything that failed. The commandlet
hides Python's print output from stdout, so the same lines are also appended to
EXPORT_DIR/export_report.txt as they happen.
"""

import os

import unreal

ROOT = os.environ.get("EXPORT_ROOT", "/Game").rstrip("/")
OUT = os.environ.get("EXPORT_DIR")
if not OUT:
    raise SystemExit("Set EXPORT_DIR to the output folder.")

fbx_options = unreal.FbxExportOption()
fbx_options.ascii = False
fbx_options.collision = False
fbx_options.level_of_detail = False
fbx_options.vertex_color = True
fbx_options.export_morph_targets = True

# Asset class -> file extension. Anything else (materials, blueprints, levels,
# sounds, effects) is skipped: it cannot be exported to a portable format.
EXTENSIONS = {
    "StaticMesh": ".fbx",
    "SkeletalMesh": ".fbx",
    "AnimSequence": ".fbx",
    "Texture2D": ".png",
}


def export(asset, path, ext):
    task = unreal.AssetExportTask()
    task.object = asset
    task.filename = path
    task.automated = True
    task.prompt = False
    task.replace_identical = True
    if ext == ".fbx":
        task.options = fbx_options
    return unreal.Exporter.run_asset_export_task(task)


FORCE = os.environ.get("EXPORT_FORCE") == "1"
os.makedirs(OUT, exist_ok=True)
_report = open(os.path.join(OUT, "export_report.txt"), "w")


def print(*args):  # noqa: A001 - shadow print so every line also reaches the report
    line = " ".join(str(a) for a in args)
    _report.write(line + "\n")
    _report.flush()
    unreal.log(line)


def main():
    paths = unreal.EditorAssetLibrary.list_assets(ROOT, recursive=True, include_folder=False)
    counts, skipped, failed = {}, {}, []
    for asset_path in paths:
        asset = unreal.EditorAssetLibrary.load_asset(asset_path)
        if asset is None:
            failed.append((asset_path, "could not load"))
            continue
        cls = asset.get_class().get_name()
        ext = EXTENSIONS.get(cls)
        if ext is None:
            skipped[cls] = skipped.get(cls, 0) + 1
            continue
        # /Game/Pack/Meshes/SM_House.SM_House -> Pack/Meshes/SM_House
        rel = asset_path.split(".")[0][len(ROOT):].lstrip("/")
        out_path = os.path.join(OUT, rel + ext)
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        tga_path = out_path[: -len(".png")] + ".tga"
        if not FORCE and (os.path.exists(out_path) or (ext == ".png" and os.path.exists(tga_path))):
            counts[cls] = counts.get(cls, 0) + 1
            print(f"kept {cls:13} {rel}")
            continue
        print(f"...  {cls:13} {rel}")
        ok = export(asset, out_path, ext)
        if not ok and ext == ".png":
            out_path = tga_path
            ok = export(asset, out_path, ".tga")
        if ok:
            counts[cls] = counts.get(cls, 0) + 1
            print(f"ok   {cls:13} {rel}")
        else:
            failed.append((asset_path, "export returned false"))
            print(f"FAIL {cls:13} {rel}")

    print("\nExported:", counts)
    print("Skipped (not exportable):", skipped)
    print(f"Failed: {len(failed)}")
    for p, why in failed:
        print(f"  {p}: {why}")
    _report.close()


main()
