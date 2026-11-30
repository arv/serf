import * as THREE from 'three';
import type {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {loadGltfRetry} from './assets';

/**
 * The people, built in Blender (tools/blender), worn on the game's own
 * skeleton: low-poly figures with their light and shadow painted into one
 * texture each.
 *
 * A model's skin is bound by bone *name*: its vertex positions are authored
 * in the rig's bind pose, so which way Blender thought each bone pointed
 * never matters. Two materials share one atlas, and the second, the parts
 * painted grey, takes the seat's colour. A model carries a `body` for close
 * up and a `far` for the zoom at which a whole village is on screen, which
 * these figures are light enough to make the same mesh.
 */

const DIR = '/models/japan/';

export const MODEL_NAMES = [
  'peasant',
  'laborer',
  'farmer',
  'miner',
  'samurai',
  'ashigaru',
  'yumi',
  'nobushi',
  'hunter',
  'oni',
  'elder',
] as const;

export type ModelName = (typeof MODEL_NAMES)[number];

/** How much of its own paint a figure shows whatever the lamps do, so the
 * scene's shade can't bury what the painter already shaded. */
const PAINT_GLOW = 0.22;
/** And how much of it the lamps light on top: all of it washes it out. */
const PAINT_LIT = 0.72;
/** How far the seat's colour is pushed into the grey painted for it. */
const PAINT_DYE = 1.7;

export interface CharacterModel {
  near: THREE.SkinnedMesh[];
  far: THREE.SkinnedMesh[];
  /** In the weapon slot's frame, like every pack prop. */
  weapon: THREE.Object3D | null;
}

/** One dressed character's two bodies, one of them showing. */
export interface DetailLevels {
  near: THREE.Object3D[];
  far: THREE.Object3D[];
  distant: boolean;
}

/**
 * The view height, in world units, past which a villager is too few pixels
 * tall for the close-up body to show anything the light one does not. The
 * camera runs from 5 (closest) to well past the 25 a match opens at.
 */
const DISTANT_VIEW = 12;

let distantView = false;

/** The renderer says each frame how much of the valley is on screen. */
export function setViewHeight(height: number): void {
  distantView = height > DISTANT_VIEW;
}

/** Show whichever body suits the view. A screen that never calls this, the
 * wardrobe or a field guide card, keeps the close-up one. */
export function showDetail(levels: DetailLevels | undefined): void {
  if (!levels || levels.distant === distantView) return;
  levels.distant = distantView;
  for (const o of levels.near) o.visible = !distantView;
  for (const o of levels.far) o.visible = distantView;
}

/** The suffix tools/blender gives the material the seat's colour dyes. */
const TEAM = /_team$/;
const UNOWNED = 0x8a7d68;

async function loadCharacterModel(
  loader: GLTFLoader,
  name: ModelName,
): Promise<CharacterModel> {
  const url = `${DIR}${name}.glb`;
  const gltf = await loadGltfRetry(loader, url);
  const near: THREE.SkinnedMesh[] = [];
  const far: THREE.SkinnedMesh[] = [];
  const lifted = new Set<THREE.Material>();
  gltf.scene.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    o.castShadow = true;
    const m = o.material as THREE.MeshStandardMaterial;
    if (!lifted.has(m)) {
      lifted.add(m);
      if (m.map) m.map.anisotropy = 8;
      m.emissiveMap = m.map;
      m.emissive.setScalar(1);
      m.emissiveIntensity = PAINT_GLOW;
      m.color.setScalar(PAINT_LIT);
    }
    if (!(o instanceof THREE.SkinnedMesh)) return;
    // Two materials make a group of meshes, named for the node it was.
    const distant = o.name === 'far' || o.parent?.name === 'far';
    (distant ? far : near).push(o);
  });
  const weapon = gltf.scene.getObjectByName('weapon') ?? null;
  weapon?.removeFromParent();
  if (near.length === 0 || far.length === 0) {
    throw new Error(`${url} is missing one of its two bodies`);
  }
  return {near, far, weapon};
}

export async function loadCharacterModels(
  loader: GLTFLoader,
): Promise<Map<ModelName, CharacterModel>> {
  return new Map(
    await Promise.all(
      MODEL_NAMES.map(
        async name => [name, await loadCharacterModel(loader, name)] as const,
      ),
    ),
  );
}

const geometries = new Map<string, THREE.BufferGeometry>();
const materials = new Map<string, THREE.Material>();

/** The model's geometry with its joint numbers rewritten for `bones`. */
function rebound(
  mesh: THREE.SkinnedMesh,
  bones: THREE.Bone[],
): THREE.BufferGeometry {
  const key = `${mesh.geometry.uuid}:${bones.map(b => b.name).join()}`;
  let geo = geometries.get(key);
  if (geo) return geo;
  const to = mesh.skeleton.bones.map(from => {
    const i = bones.findIndex(b => b.name === from.name);
    if (i < 0) throw new Error(`no bone ${from.name} on the game's rig`);
    return i;
  });
  geo = mesh.geometry.clone();
  const joints = geo.getAttribute('skinIndex');
  const out = new Uint16Array(joints.count * 4);
  for (let v = 0; v < joints.count; v++) {
    for (let k = 0; k < 4; k++) {
      out[v * 4 + k] = to[joints.getComponent(v, k)]!;
    }
  }
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(out, 4));
  geometries.set(key, geo);
  return geo;
}

function dyed(
  source: THREE.Material,
  faction: number | undefined,
): THREE.Material {
  if (!TEAM.test(source.name)) return source;
  const color = faction ?? UNOWNED;
  const key = `${source.uuid}:${color}`;
  let m = materials.get(key);
  if (!m) {
    const copy = (source as THREE.MeshStandardMaterial).clone();
    copy.color.set(color).multiplyScalar(PAINT_DYE * PAINT_LIT);
    copy.emissive.set(color).multiplyScalar(PAINT_DYE);
    materials.set(key, (m = copy));
  }
  return m;
}

/**
 * Put a model on one freshly cloned character in place of whatever it
 * wears. Must run while the skeleton is in its bind pose.
 */
export function wearModel(
  root: THREE.Object3D,
  model: CharacterModel,
  faction: number | undefined,
): DetailLevels {
  let rig: THREE.Skeleton | undefined;
  const old: THREE.Object3D[] = [];
  root.traverse(o => {
    if (o instanceof THREE.SkinnedMesh) {
      rig ??= o.skeleton;
      old.push(o);
    }
  });
  const levels: DetailLevels = {near: [], far: [], distant: false};
  if (!rig) return levels;
  for (const o of old) o.removeFromParent();
  root.updateMatrixWorld(true);
  const bones = rig.bones;
  const skeletonPose = new THREE.Skeleton(bones);
  for (const distant of [false, true]) {
    for (const source of distant ? model.far : model.near) {
      const mesh = new THREE.SkinnedMesh(
        rebound(source, bones),
        dyed(source.material as THREE.Material, faction),
      );
      mesh.name = distant ? 'far' : 'body';
      mesh.castShadow = true;
      mesh.visible = !distant;
      root.add(mesh);
      mesh.updateMatrixWorld(true);
      mesh.bind(skeletonPose, mesh.matrixWorld);
      (distant ? levels.far : levels.near).push(mesh);
    }
  }
  return levels;
}
