"""Export chosen assets straight to GLB with Unreal's built-in glTF exporter,
for comparison with the FBX -> Blender route. Runs like ue_export_fbx.py
(pythonscript commandlet, -AllowCommandletRendering, no -nullrdr).

  EXPORT_ASSETS  comma-separated asset paths, e.g. /Game/Pack/Models/SM_House
  EXPORT_DIR     output folder (required); writes gltf_report.txt there
  EXPORT_BAKE    set to 1 to bake materials to textures (needs a real renderer)
"""

import os

import unreal

OUT = os.environ["EXPORT_DIR"]
ASSETS = [a for a in os.environ["EXPORT_ASSETS"].split(",") if a]
os.makedirs(OUT, exist_ok=True)

opts = unreal.GLTFExportOptions()
opts.export_uniform_scale = 0.01  # cm -> m
opts.export_preview_mesh = True
opts.default_level_of_detail = 0
opts.export_vertex_colors = True
opts.export_vertex_skin_weights = True
if os.environ.get("EXPORT_BAKE") == "1":
    opts.bake_material_inputs = unreal.GLTFMaterialBakeMode.SIMPLE
else:
    opts.bake_material_inputs = unreal.GLTFMaterialBakeMode.DISABLED

with open(os.path.join(OUT, "gltf_report.txt"), "w") as report:
    for path in ASSETS:
        asset = unreal.EditorAssetLibrary.load_asset(path)
        name = path.rsplit("/", 1)[-1]
        dst = os.path.join(OUT, name + ".glb")
        report.write(f"...  {path}\n")
        report.flush()
        messages = unreal.GLTFExporter.export_to_gltf(asset, dst, opts, set())
        report.write(f"{'ok  ' if os.path.exists(dst) else 'FAIL'} {path}\n")
        for kind in ("suggestions", "warnings", "errors"):
            for m in getattr(messages, kind, []) or []:
                report.write(f"  {kind}: {m}\n")
        report.flush()
