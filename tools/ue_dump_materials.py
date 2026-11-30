"""Dump which textures and colours each material instance uses, since materials
themselves cannot be exported. Runs like ue_export_fbx.py (pythonscript
commandlet). Writes EXPORT_DIR/materials.json:

  { "MI_Name": { "path": "/Game/...", "parent": "M_Base",
                 "textures": { "Param": "Pack/Textures/T_Foo" },
                 "scalars": {...}, "colors": { "Param": [r, g, b, a] } } }

Texture values are paths relative to EXPORT_ROOT, matching the exported PNGs.
"""

import json
import os

import unreal

ROOT = os.environ.get("EXPORT_ROOT", "/Game").rstrip("/")
OUT = os.environ["EXPORT_DIR"]
mel = unreal.MaterialEditingLibrary


def rel(asset):
    if asset is None:
        return None
    p = asset.get_path_name().split(".")[0]
    return p[len(ROOT):].lstrip("/") if p.startswith(ROOT) else p


result = {}
for path in unreal.EditorAssetLibrary.list_assets(ROOT, recursive=True, include_folder=False):
    data = unreal.EditorAssetLibrary.find_asset_data(path)
    if str(data.asset_class_path.asset_name) != "MaterialInstanceConstant":
        continue
    mi = data.get_asset()
    entry = {"path": path.split(".")[0], "parent": mi.parent.get_name() if mi.parent else None,
             "textures": {}, "scalars": {}, "colors": {}}
    for name in mel.get_texture_parameter_names(mi):
        entry["textures"][str(name)] = rel(mel.get_material_instance_texture_parameter_value(mi, name))
    for name in mel.get_scalar_parameter_names(mi):
        entry["scalars"][str(name)] = round(mel.get_material_instance_scalar_parameter_value(mi, name), 4)
    for name in mel.get_vector_parameter_names(mi):
        c = mel.get_material_instance_vector_parameter_value(mi, name)
        entry["colors"][str(name)] = [round(c.r, 4), round(c.g, 4), round(c.b, 4), round(c.a, 4)]
    result[mi.get_name()] = entry

os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, "materials.json"), "w") as f:
    json.dump(dict(sorted(result.items())), f, indent=1)
