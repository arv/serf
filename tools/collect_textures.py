"""Copy the textures the converted GLBs need into GLB_DIR/textures and write
GLB_DIR/textures/materials.json mapping each material name found in the GLBs
to its texture files.

  python3 tools/collect_textures.py FBX_DIR GLB_DIR

Needs FBX_DIR/materials.json (tools/ue_dump_materials.py) and
GLB_DIR/manifest.json (tools/fbx_to_glb.py). Copies every palette variant
(T_Polygon*_NN_A/B/C) whether referenced or not, so alternates can be swapped in.
"""

import glob
import json
import os
import re
import shutil
import sys

fbx_dir, glb_dir = sys.argv[1], sys.argv[2]
out_dir = os.path.join(glb_dir, "textures")
os.makedirs(out_dir, exist_ok=True)

with open(os.path.join(fbx_dir, "materials.json")) as f:
    dumped = json.load(f)
with open(os.path.join(glb_dir, "manifest.json")) as f:
    manifest = json.load(f)

# Unreal parameter name -> key in the output. Anything else (triplanar, masks,
# water, noise) only makes sense inside Unreal's own shaders.
PARAMS = {
    "BaseTexture": "base",
    "NormalTexture": "normal",
    "EmissiveTexture": "emissive",
    "AlphaTexture": "alpha",
    "MetallicRoughnessTexture": "metallicRoughness",
    "Leaf_Texture": "leaf",
    "Leaf_Normal": "leafNormal",
    "Trunk_Texture": "trunk",
    "Trunk_Normal": "trunkNormal",
}

copied = {}


def copy(rel):
    """Copy FBX_DIR/rel.(png|tga) flat into textures/; returns the file name."""
    if not rel or rel.startswith("/"):  # engine placeholder textures
        return None
    for ext in (".png", ".tga"):
        src = os.path.join(fbx_dir, rel + ext)
        if os.path.exists(src):
            name = os.path.basename(src)
            if copied.setdefault(name, src) != src:
                raise SystemExit(f"texture name clash: {src} vs {copied[name]}")
            shutil.copy2(src, os.path.join(out_dir, name))
            return name
    return None


used = sorted({m for v in manifest.values() for m in v["materials"]})
result, unmapped = {}, []
for name in used:
    # Unreal's FBX export appends _1, _2... when a mesh has the same material in several slots.
    source = name if name in dumped else re.sub(r"_\d+$", "", name)
    if source not in dumped:
        unmapped.append(name)
        continue
    entry = {"parent": dumped[source]["parent"]}
    if source != name:
        entry["sameAs"] = source
    for param, key in PARAMS.items():
        file = copy(dumped[source]["textures"].get(param))
        if file:
            entry[key] = file
    result[name] = entry

for src in glob.glob(os.path.join(fbx_dir, "**", "T_Polygon*_[0-9][0-9]_[A-Z].png"), recursive=True):
    copy(os.path.relpath(src, fbx_dir)[: -len(".png")])

with open(os.path.join(out_dir, "materials.json"), "w") as f:
    json.dump({"materials": result, "unmapped": unmapped}, f, indent=1)
print(f"materials mapped {len(result)}, unmapped {len(unmapped)}: {unmapped}")
print(f"textures copied {len(copied)}")
