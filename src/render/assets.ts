import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import type {Enum} from '../shared/enum.ts';
import {
  BUILDING_DEFS,
  BUILDING_TYPES,
  type BuildingDef,
} from '../sim/defs/buildings';
import * as BuildingTypeId from '../sim/defs/buildingTypeIdEnum.ts';
import {applySurface, PaintedMaterial, Surface} from './buildingPaint';
import {factionTint, TEAM_SWATCH_UV} from './factionPalette';
import {GROUND_FIT} from './groundFit';
import {rockMaterial} from './groundTexture';
import {makeJapaneseTrees} from './japanTrees';
import {mapMaterials} from './materials';
import {loadPaintedTextures} from './paintedTextures';
import {makeMonument} from './procBuildings';
import {makeJapaneseBuilding, YAGURA_DECK} from './procJapan';
import {makeFishSign, makeShoal} from './procParts';
import type {VoidPaint} from './procTraining';
import {
  DEFAULT_FIGURE,
  figureForStrategy,
  makeStatueGeometry,
  type MonumentFigure,
} from './statue';

type BuildingTypeId = Enum<typeof BuildingTypeId>;

/**
 * GLB asset pipeline: building, tree, rock and prop models loaded from the
 * KayKit packs (CC0). When loading fails, callers fall back to the
 * procedural models in models.ts.
 */

const DIR = '/models/kaykit/';

/** The pack model whose texture atlas the monument is still painted from. */
const ATLAS_FILE = 'building_home_A_green.gltf';

/** Clones a loaded pack prop, scaled to `span` across and keeping its own
 * vertical origin. Null when the name is not in DECOR_PROP_FILES. */
export type PropFactory = (name: string, span: number) => THREE.Object3D | null;

/**
 * Clones a piece cut out of a pack model (PACK_PIECES), scaled to `height`.
 * The clone is centered in x, stands on y=0 and presents its face on z=0,
 * so a wall-mounted piece is placed by the wall plane it sits in. Null when
 * the name is unknown or its source model failed to load — every caller has
 * to survive that, the same way decor does.
 */
export type PieceFactory = (
  name: string,
  height: number,
) => THREE.Object3D | null;

/** Prop dressing placed around a building, in its unit-square space. */
interface Decor {
  /** A pack prop scene by file stem... */
  prop?: string;
  /** Height above the footprint, for dressing that sits on a roof. */
  y?: number;
  /**
   * Size by footprint span instead of height, keeping the prop's own
   * vertical origin. The pier needs both: it is sized by how far it runs
   * out, and its pilings belong below the waterline rather than lifted onto
   * the grass the way `size` would put them.
   */
  span?: number;
  /** ...or something we build ourselves, for what the pack has no model of.
   * Sized by the builder, not by `size`. The builder is handed a factory so
   * it can fold pack models into what it makes (the shoal is pack fish on a
   * path we author). */
  make?: (prop: PropFactory) => THREE.Object3D;
  at: [number, number];
  size: number;
  rot?: number;
  /** Object name, for decor other systems need to find again (the pier the
   * fisherman walks out on, the shoal buildingSync swims). */
  name?: string;
}

/**
 * The guard tower's deck, in the normalized template's own units — the
 * planking the watch stands on.
 *
 * Measured off the model: one flat up-facing disc at model y=1.400 running
 * the full width of the tower, with the merlons ringing it from 1.45 to
 * 1.50 — knee height on a man, which is what standing behind battlements
 * should look like. `normalize` scales the template by 1/1.1111 (the
 * model's widest footprint span), so model units convert at *0.9.
 */
const ROOF_Y = YAGURA_DECK;

/**
 * How far out on that deck a man stands. The merlons close in at model
 * radius 0.379 (template 0.341), so this keeps both men inside the
 * parapet with room to spare rather than standing in a gap.
 */
const POST_R = 0.2;

/** POST_R split across x and z, for the two posts on the diagonal. */
const POST_D = POST_R / Math.SQRT2;

/**
 * How big a building's template is drawn, in tiles.
 *
 * Templates are unit-square and origin-centered whatever they were modeled
 * at (normalize), so this one number is what puts a model on the ground at
 * the size the village sees — and what everything authored in template
 * units is multiplied by on its way out. Sizing by the SHORT side of the
 * footprint is what makes a squat model stay squat; the few the pack
 * authors too low to read at village zoom carry a modelScale to lift them
 * out of it (BuildingDef.modelScale).
 *
 * The 1.06 is a hair of overhang, so walls meet the ground they stand on
 * rather than floating inside their own footprint.
 */
function templateScale(def: BuildingDef): number {
  return Math.min(def.w, def.h) * 1.06 * (def.modelScale ?? 1);
}

/**
 * Where the fishery's deck meets the hut, in the template's unit square.
 *
 * The landward end rides the hut's own front wall, so it is the one part of
 * the jetty that SHOULD move with the hut's scale — authored in template
 * units and left to shrink with it.
 */
const PIER_BASE = 0.2;

/**
 * How far that deck runs from there, in tiles of world — the length the
 * planks have to be, whatever the hut in front of them is.
 *
 * Decor is placed in the template's unit square, so everything here is
 * scaled by the hut's own size (`templateScale`) on its way into the world.
 * That is right for a barrel by the door and wrong for a jetty: a deck is
 * sized by how far the water is, not by how big the house is, and placement
 * only promises water within a tile of the footprint. So this one is
 * authored in tiles and divided back out below — shrink the hut or drop it
 * a footprint size and the planks are the same planks over the same water.
 *
 * 2.54 is what the deck measured when it was authored as 0.8 of a 3x3
 * template, which is the length every fit number in buildingSync was tuned
 * against (PIER_TRIM_STEP and the rest). On the 2x2 hut it runs from the
 * front wall to about two tiles past the footprint, against the one tile
 * placement promises.
 *
 * On seed 1: 416 legal sites, 134 whose deck ends on grass as authored, 0
 * still dry once #measurePier has aimed them. Change this and re-run
 * tools/modelLab/_pier.html, which is where those numbers come from —
 * `?stranded=1` renders whatever the last of them are.
 */
const PIER_TILES = 2.54;

/** PIER_TILES back in the template units a Decor entry is placed in. */
const PIER_RUN =
  PIER_TILES / templateScale(BUILDING_DEFS[BuildingTypeId.fishery]);

const DECOR_PROP_FILES = [
  'sack',
  'bucket_water',
  'barrel',
  'extra/anchor',
  'extra/boatrack',
  'extra/building_docks_green',
  'fish/fish',
  // RPG Tools Bits (CC0): the tool goods, carried and piled.
  'tools/axe',
  'tools/pickaxe',
  'tools/hammer',
  'tools/bucket_metal',
  'tools/fishing_rod',
  // Fantasy Weapons Bits (CC0): the one tool RPG Tools does not ship —
  // the scythe good, carried and piled like its five siblings above.
  'weapons/scythe',
  // Resource Bits (CC0): the raw goods — sawn planks, dressed stone and
  // the three metals, carried and piled; nuggets for the ore in a mine's
  // yard.
  'resources/Wood_Plank_A',
  'resources/Wood_Planks_Stack_Small',
  'resources/Wood_Planks_Stack_Medium',
  'resources/Wood_Planks_Stack_Large',
  'resources/Stone_Brick',
  'resources/Stone_Bricks_Stack_Small',
  'resources/Stone_Bricks_Stack_Medium',
  'resources/Stone_Bricks_Stack_Large',
  'resources/Iron_Bar',
  'resources/Iron_Bars',
  'resources/Iron_Bars_Stack_Medium',
  'resources/Iron_Bars_Stack_Large',
  'resources/Iron_Nuggets',
  'resources/Iron_Nugget_Large',
  'resources/Silver_Bar',
  'resources/Silver_Bars',
  'resources/Silver_Bars_Stack_Medium',
  'resources/Silver_Bars_Stack_Large',
  'resources/Silver_Nuggets',
  'resources/Silver_Nugget_Large',
  'resources/Gold_Bar',
  'resources/Gold_Bars',
  'resources/Gold_Bars_Stack_Medium',
  'resources/Gold_Bars_Stack_Large',
  'resources/Gold_Nuggets',
  'resources/Gold_Nugget_Large',
];

/**
 * Take the pack scythe's nib off, on whichever copy of it you hand in.
 *
 * Fantasy Weapons Bits authored a reaper's scythe, and its grip peg lies in
 * the blade's OWN plane — where a hand goes on a blade swung edge-up. A
 * mower sweeps the blade flat, and then that plane is horizontal, so the
 * peg is forced vertical; and of the two ways round, the one that keeps the
 * blade in front of the man points the peg at the turf. Measured: straight
 * down, at ankle height, 0.28 world from the free shoulder against an arm
 * that reaches 0.20. No hold fixes that, because the peg's bearing round
 * the snath is the model's to say and not the hold's — of 171,720
 * hold-and-slide combinations, the 41 that both cut properly and brought
 * the peg within reach all pointed it at the ground and cost the stroke 16
 * degrees of level. So the peg comes off and the farmer's free hand takes
 * the snath itself (characters.ts): a grip nobody uses is worse detail than
 * no grip at all.
 *
 * Called once per copy, because there are two and they are loaded
 * independently: this module's `props`, which dress the carried and piled
 * scythe good, and the character pack's, which is the one in his fist.
 *
 * The mesh is kitbashed out of 104 loose pieces that interpenetrate rather
 * than weld, so the peg lifts out whole: every piece that fits inside the
 * box below is the peg, root to tip (272 vertices in the vendored file),
 * and not one triangle straddles the seam. If a pack update ever moves it,
 * what comes out will not be peg-shaped, and then we leave the model alone
 * rather than cut into it. Returns whether the nib actually came off.
 */
export function cutScytheNib(root: THREE.Object3D): boolean {
  let mesh: THREE.Mesh | undefined;
  root.traverse(o => {
    if (!mesh && (o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh;
  });
  const geo = mesh?.geometry;
  const index = geo?.getIndex();
  const pos = geo?.getAttribute('position');
  if (!geo || !index || !pos) return false;

  // Union-find over the triangles: which vertices hang together.
  const parent = new Int32Array(pos.count);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = (a: number): number => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]!]!;
      a = parent[a]!;
    }
    return a;
  };
  for (let i = 0; i < index.count; i += 3) {
    const a = find(index.getX(i));
    const b = find(index.getX(i + 1));
    // Re-find after the first union: on a face whose first and third
    // corners already share a root, that union moves the third corner's
    // root, and linking the stale one points two roots at each other.
    // find's path halving happens to walk that pair back out again, so
    // the pieces still come out right, but nothing about union-find
    // promises that — it is one re-find to not depend on it.
    if (a !== b) parent[a] = b;
    const rb = find(b);
    const rc = find(index.getX(i + 2));
    if (rb !== rc) parent[rb] = rc;
  }
  // A piece is the nib only if ALL of it sits in the peg's own box — the
  // collar rings around the shaft overlap that band and must stay put.
  const box = new Map<number, THREE.Box3>();
  const P = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const r = find(i);
    P.fromBufferAttribute(pos, i);
    const b = box.get(r);
    if (b) b.expandByPoint(P);
    else box.set(r, new THREE.Box3(P.clone(), P.clone()));
  }
  const NIB = new THREE.Box3(
    new THREE.Vector3(-0.02, 0.64, -0.02),
    new THREE.Vector3(0.14, 0.8, 0.47),
  );
  const peg = new Set<number>();
  for (const [r, b] of box) {
    if (NIB.containsBox(b) && b.max.z > 0.12) peg.add(r);
  }
  // Whatever we picked has to BE a peg: a run at least a quarter of a unit
  // long out from the shaft. A couple of stray collar rings would not be.
  const picked = new THREE.Box3();
  for (let i = 0; i < pos.count; i++) {
    if (peg.has(find(i))) picked.expandByPoint(P.fromBufferAttribute(pos, i));
  }
  if (picked.isEmpty() || picked.max.z - picked.min.z < 0.25) return false;

  // Drop the peg's triangles, then repack every attribute down to the
  // vertices still indexed. Leaving the cut vertices in the buffer would be
  // simpler and would still draw correctly, but bounds are not drawn:
  // computeBoundingBox and Box3.setFromObject read the position attribute
  // and never the index, so an unindexed peg still reaches z = 0.446 and
  // would go on sizing and centring the carried scythe (glbCarryProp) as if
  // it were there.
  const kept: number[] = [];
  const renumber = new Int32Array(pos.count).fill(-1);
  const order: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    if (peg.has(find(index.getX(i)))) continue;
    for (let k = 0; k < 3; k++) {
      const v = index.getX(i + k);
      if (renumber[v] === -1) {
        renumber[v] = order.length;
        order.push(v);
      }
      kept.push(renumber[v]!);
    }
  }
  for (const [name, attr] of Object.entries(geo.attributes)) {
    const src = attr as THREE.BufferAttribute;
    const n = src.itemSize;
    const out = new Float32Array(order.length * n);
    for (let i = 0; i < order.length; i++) {
      for (let k = 0; k < n; k++) {
        out[i * n + k] = src.array[order[i]! * n + k] as number;
      }
    }
    geo.setAttribute(name, new THREE.BufferAttribute(out, n, src.normalized));
  }
  geo.setIndex(kept);
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return true;
}

/**
 * Props that ship as self-contained .glb rather than the .gltf pairs the
 * list above suffixes: the Dungeon Remastered pack (CC0, see
 * dungeon/LICENSE.txt) embeds its texture per file. Registered in `props`
 * under the stem, so glbYardProp('dungeon/banner_red', h) works like any
 * other prop. Today that is the rally flag's banner, one per seat: the
 * pack dyes it in the faction palette's own four (factionPalette.ts —
 * green, red, blue, gold), so each flag is picked, not tinted.
 */
const GLB_PROP_FILES = [
  'dungeon/banner_green.glb',
  'dungeon/banner_red.glb',
  'dungeon/banner_blue.glb',
  'dungeon/banner_yellow.glb',
];

// No goods-shaped decor on producers whose live stock piles up outside:
// the woodcutter's baked lumber pile read as planks that were never
// hauled. Tools and scenery (ore rocks) stay. Nor a wheelbarrow anywhere:
// a barrow is a good now (render/barrows.ts), and one standing in a yard
// would read as a barrow the castle does not have.
/**
 * Openings a training building backs in something other than the usual dark
 * slate recess — see VoidPaint. Exported for the fixture that runs the
 * finder over the real GLTFs (tools/modelLab/windowLights.test.ts): the pane
 * counts it pins are only the shipping counts if it reads the shipping
 * table.
 *
 * The archery range is the only one. Its tower carries two window bands: the
 * lower one is painted like everyone else's, and the upper ring of six is
 * painted from cell (1,6) — as are the sides of the straw bales down in its
 * shooting lane. The bales sit at model y 0.222 and the windows at 1.199, so
 * a floor between them lights the tower and leaves the straw alone. Without
 * this the range lit four windows to the castle's twenty-three, and from most
 * angles exactly one of them was facing you.
 */
export const EXTRA_VOIDS: Partial<Record<BuildingTypeId, VoidPaint[]>> = {
  [BuildingTypeId.archeryRange]: [{cell: [0, 3]}, {cell: [1, 6], minY: 0.8}],
};

/**
 * The buildings whose windows light while a course runs (procTraining.ts).
 * The castle is here for its serf hires, the one course it runs.
 *
 * Exported because this table, not the paint, is what decides which
 * buildings give their production away — a house has the same dark-slate
 * openings and would light just as readily — so what is in it is a gameplay
 * decision and windowLights.test.ts pins it.
 */
export const TRAINS: Partial<Record<BuildingTypeId, true>> = {
  [BuildingTypeId.barracks]: true,
  [BuildingTypeId.archeryRange]: true,
  [BuildingTypeId.storehouse]: true,
};

const BUILDING_DECOR: Partial<Record<BuildingTypeId, Decor[]>> = {
  [BuildingTypeId.fishery]: [
    // The pier runs out of the front face, so the building's facing carries
    // it toward the water (see Building.facing). Long enough to overhang the
    // footprint on purpose — some two tiles past it (PIER_TILES), where
    // placement only promises water within one, so the reach here is an aim
    // rather than a guarantee. Neither is the facing: it is a quarter turn,
    // and most shorelines do not run square to the grid. So this is the deck's
    // AUTHORED placement, and buildingSync fits it to the water from here
    // (#measurePier): a turn rotates the whole fishery about the footprint
    // center — hut and jetty stay square — while a trim shortens the deck
    // alone, about its landward end. Change the length or the standoff and
    // the fit shifts with it — tools/modelLab/_pier.html is where that
    // gets looked at.
    {
      prop: 'extra/building_docks_green',
      // The attach point abuts the hut's front wall, centered on the door.
      // It is derived from the MODEL's bounding box (normalize() centers by
      // bbox, and the boat off the gable skews it): door at template
      // [0.025, 0.19]. Recompute if the model changes shape.
      at: [0.03, PIER_BASE + PIER_RUN / 2],
      span: PIER_RUN,
      size: 1,
      rot: -Math.PI / 2,
      // buildingSync finds the pier by name and tells sceneSync where it
      // runs: the fisherman walks out on it and fishes off the end.
      name: 'fisheryPier',
    },
    // On the ridge, where the pack's sailing ship was — turned 45 degrees so
    // it stands near broadside to the default camera yaw. Along either axis
    // the fish would be read end-on and vanish.
    {
      make: prop => makeFishSign(0.19, prop),
      at: [0.06, -0.02],
      y: 0.34,
      size: 1,
      rot: Math.PI / 4,
    },
    // A shoal working the water off the pier. buildingSync swims it while
    // the fishery is staffed — an idle fishery's water is still. (It used to
    // say "the same way it turns a staffed well's windlass"; the well keeps
    // no staff now, and sceneSync turns that crank under the serf drawing
    // from it.) The y here is template-space only: the waterline is a world
    // plane below the shore, so buildingSync re-seats the group under it
    // once the building stands on real terrain.
    {
      make: prop => makeShoal(prop),
      at: [0, PIER_BASE + PIER_RUN + 0.02],
      y: 0.02,
      size: 1,
    },
  ],
  // Two marks on the tower's roof deck, and nothing to see: buildingSync
  // finds them by name and stands a live archer on each one for every man
  // the sim says is manning the tower. Empties rather than props, because
  // what goes here is a character with a mixer, not a piece of scenery.
  //
  // Across from one another on the diagonal rather than side by side: from
  // the default camera yaw that reads as two men watching two ways, and puts
  // one to either side of the tower instead of one behind the other. On
  // the diagonal POST_R splits evenly between the two axes. Nothing stands
  // in the middle of this deck, so unlike the roofed towers there is no
  // reason to push them out to the rim.
  [BuildingTypeId.guardTower]: [
    {
      make: () => new THREE.Group(),
      at: [-POST_D, POST_D],
      y: ROOF_Y,
      size: 1,
      name: 'towerPost0',
    },
    {
      make: () => new THREE.Group(),
      at: [POST_D, -POST_D],
      y: ROOF_Y,
      size: 1,
      name: 'towerPost1',
    },
  ],
};

interface Assets {
  buildings: Map<BuildingTypeId, THREE.Group>;
  /** The tree species (feet at 0, height 1) and the material they share. */
  woods: ReturnType<typeof makeJapaneseTrees>;
  /** Rock variants, same normalization. */
  rocks: THREE.BufferGeometry[];
  /** A flat lily pad, unit span. */
  lily: THREE.BufferGeometry;
  /** Shared palette-textured material for the pack's lily pads. */
  natureMaterial: THREE.Material;
  /** Painted, mossy stone for the rocks. */
  stoneMaterial: THREE.Material;
  /** Loaded pack prop scenes (sacks, resource piles...). */
  props: Map<string, THREE.Group>;
  /**
   * The pack's own building material, kept for the templates built after
   * loading rather than during it (see lazyTemplate). Every built building
   * draws with this one so there is no second material in the scene
   * pretending to match the pack's.
   */
  packMaterial: THREE.Material | null;
}

let assets: Assets | null = null;

/**
 * Flatten a gltf scene into one UV-mapped geometry so it can drive an
 * InstancedMesh with the pack's shared palette texture.
 */
function bakeToGeometry(scene: THREE.Group): {
  geometry: THREE.BufferGeometry;
  map: THREE.Texture | null;
} {
  scene.updateMatrixWorld(true);
  const parts: THREE.BufferGeometry[] = [];
  let map: THREE.Texture | null = null;
  scene.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    const geo = (o.geometry as THREE.BufferGeometry).clone().toNonIndexed();
    geo.applyMatrix4(o.matrixWorld);
    for (const name of Object.keys(geo.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv')
        geo.deleteAttribute(name);
    }
    map ??= (o.material as THREE.MeshStandardMaterial).map ?? null;
    parts.push(geo);
  });
  return {geometry: mergeGeometries(parts), map};
}

/** Feet on y=0, footprint normalized to a unit square around the origin. */
function normalize(scene: THREE.Group): THREE.Group {
  const bbox = new THREE.Box3().setFromObject(scene);
  const spanX = bbox.max.x - bbox.min.x;
  const spanZ = bbox.max.z - bbox.min.z;
  const s = 1 / Math.max(spanX, spanZ);
  const wrapper = new THREE.Group();
  scene.position.set(
    -(bbox.min.x + bbox.max.x) / 2,
    -bbox.min.y,
    -(bbox.min.z + bbox.max.z) / 2,
  );
  wrapper.scale.setScalar(s);
  wrapper.add(scene);
  const out = new THREE.Group();
  out.add(wrapper);
  return out;
}

/**
 * Load one GLTF with retries: transient fetch failures (a dev-server
 * restart mid-flight, a flaky connection) used to reject the whole asset
 * Promise.all and silently dress the entire game in the procedural
 * fallback — which wore the legacy japan look and read as a different
 * game. Three attempts with a growing pause covers the transient class;
 * a real failure still throws, and boot turns it into a visible error
 * instead of a costume change.
 */
export async function loadGltfRetry(
  loader: GLTFLoader,
  url: string,
  attempts = 3,
): Promise<Awaited<ReturnType<GLTFLoader['loadAsync']>>> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await loader.loadAsync(url);
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1)
        await new Promise(r => setTimeout(r, 350 * (i + 1)));
    }
  }
  throw new Error(
    `asset failed after ${attempts} attempts: ${url} (${String(lastErr)})`,
  );
}

let glbLoading: Promise<boolean> | null = null;
let menuLoading: Promise<boolean> | null = null;
/** Reused when a menu is followed by a match; released once the pack is complete. */
const loadedScenes = new Map<string, THREE.Group>();

/** The menu draws only the castle and scenery, never the rest of the village. */
export function loadMenuAssets(): Promise<boolean> {
  // A completed menu batch survives a pending or failed full-pack upgrade.
  // Returning to the menu must not wait for models it will never draw.
  if (menuLoading && assets) return menuLoading;
  if (glbLoading) return glbLoading;
  menuLoading ??= loadAssetBatch(true).catch((err: unknown) => {
    menuLoading = null;
    throw err;
  });
  return menuLoading;
}

async function loadFullPack(): Promise<boolean> {
  // A navigation can request the full pack while the menu is still loading.
  // Finish that batch first so two builders cannot replace each other's cache.
  // A failed menu batch can be retried as part of this full load.
  await menuLoading?.catch(() => {});
  const ok = await loadAssetBatch(false);
  if (ok) loadedScenes.clear();
  return ok;
}

/**
 * Fetch and prepare the building pack, once per page.
 *
 * Several screens want it — the menu backdrop, the editor, a match, the
 * field guide — and this used to rebuild the whole cache on every call,
 * re-fetching ~3 MB and replacing the templates that live clones already
 * share. Idempotent here rather than at each call site, because the ones
 * that overlap do not know about each other.
 *
 * A failure is not cached: the next screen to ask gets a fresh attempt.
 */
export function loadGlbAssets(): Promise<boolean> {
  glbLoading ??= loadFullPack().then(
    ok => {
      if (!ok) glbLoading = null;
      return ok;
    },
    (err: unknown) => {
      glbLoading = null;
      throw err;
    },
  );
  return glbLoading;
}

async function loadAssetBatch(menuOnly: boolean): Promise<boolean> {
  {
    const loader = new GLTFLoader();
    const types = menuOnly ? [BuildingTypeId.storehouse] : BUILDING_TYPES;
    const files = new Set(menuOnly ? [] : [ATLAS_FILE]);
    const ROCK_FILES = [
      'rock_single_A.gltf',
      'rock_single_B.gltf',
      'rock_single_C.gltf',
    ];
    // Natural dressing the scatter system strews on its own: lily pads on
    // still shallows. The reeds, shrubs and snags are ours (japanTrees.ts).
    const DOODAD_FILES = ['waterlily_A.gltf'];
    const loaded = loadedScenes;
    // Fetched beside the models, and wanted as soon as a material is made.
    const painted = loadPaintedTextures();
    const results = await Promise.allSettled(
      [
        ...files,
        ...ROCK_FILES,
        ...DOODAD_FILES,
        ...(menuOnly ? [] : DECOR_PROP_FILES.map(p => `${p}.gltf`)),
        ...(menuOnly ? [] : GLB_PROP_FILES),
      ].map(async f => {
        if (loaded.has(f)) return;
        const gltf = await loadGltfRetry(loader, `${DIR}${f}`);
        gltf.scene.traverse(o => {
          if (o instanceof THREE.Mesh) {
            o.castShadow = true;
            o.receiveShadow = true;
            const m = o.material as THREE.MeshStandardMaterial;
            if (m?.isMeshStandardMaterial) {
              m.roughness = 0.95;
              m.metalness = 0;
            }
          }
        });
        loaded.set(f, gltf.scene);
      }),
    );

    // Drain the batch even on failure: a retry must not race late results
    // from the previous batch when it publishes or clears the shared cache.
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    await painted;

    let natureMap: THREE.Texture | null = null;
    // Normalize: base at 0, and unit HEIGHT for tall things (trees) or unit
    // FOOTPRINT for ground clutter — the pack is authored for hex tiles, so
    // rocks are wider than they are tall and must be sized by span or they
    // overhang our square tiles (and clip the workers beside them).
    const bakeNormalized = (
      f: string,
      bySpan = false,
    ): THREE.BufferGeometry => {
      const {geometry: geo, map} = bakeToGeometry(loaded.get(f)!);
      natureMap ??= map;
      geo.computeBoundingBox();
      const tb = geo.boundingBox!;
      geo.translate(
        -(tb.min.x + tb.max.x) / 2,
        -tb.min.y,
        -(tb.min.z + tb.max.z) / 2,
      );
      const span = bySpan
        ? Math.max(tb.max.x - tb.min.x, tb.max.z - tb.min.z)
        : tb.max.y - tb.min.y;
      const s = 1 / span;
      geo.scale(s, s, s);
      return geo;
    };
    // The woods are ours (japanTrees.ts), on a material of their own.
    const woods = assets?.woods ?? makeJapaneseTrees();
    const rocks = assets?.rocks ?? ROCK_FILES.map(f => bakeNormalized(f, true));
    // Lily pads lie flat, span-normalized like the rocks.
    const lily = assets?.lily ?? bakeNormalized('waterlily_A.gltf', true);
    const natureMaterial =
      assets?.natureMaterial ?? new THREE.MeshLambertMaterial({map: natureMap});
    const stoneMaterial = assets?.stoneMaterial ?? rockMaterial();

    /** A prop clone scaled by footprint span, keeping its own y origin —
     * for props that are meant to sit into the ground rather than on it. */
    const propOfSpan = (src: THREE.Group, span: number): THREE.Group => {
      const c = src.clone();
      const bb = new THREE.Box3().setFromObject(c);
      const across = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z, 1e-6);
      c.position.set(-(bb.min.x + bb.max.x) / 2, 0, -(bb.min.z + bb.max.z) / 2);
      const g = new THREE.Group();
      g.scale.setScalar(span / across);
      g.add(c);
      return g;
    };

    /** A prop clone normalized to `size` tall, feet on the ground. */
    const propOfSize = (src: THREE.Group, size: number): THREE.Group => {
      const c = src.clone();
      const bb = new THREE.Box3().setFromObject(c);
      const h = Math.max(bb.max.y - bb.min.y, 1e-6);
      c.position.set(
        -(bb.min.x + bb.max.x) / 2,
        -bb.min.y,
        -(bb.min.z + bb.max.z) / 2,
      );
      const g = new THREE.Group();
      g.scale.setScalar(size / h);
      g.add(c);
      return g;
    };

    /**
     * Dress a normalized building's yard: ore boulders, carts, sacks — the
     * mines in particular read apart by their spoil, not just their roof
     * color. Positions are in the unit square the template was normalized
     * to, so decor is placed the same whether the shell was loaded or built.
     */
    const dress = (type: BuildingTypeId, group: THREE.Group): void => {
      for (const d of BUILDING_DECOR[type] ?? []) {
        let obj: THREE.Object3D | undefined;
        if (d.make !== undefined) {
          obj = d.make((name, span) => {
            const src = loaded.get(`${name}.gltf`);
            return src ? propOfSpan(src, span) : null;
          });
        } else if (d.prop !== undefined) {
          const src = loaded.get(`${d.prop}.gltf`);
          if (src)
            obj =
              d.span !== undefined
                ? propOfSpan(src, d.span)
                : propOfSize(src, d.size);
        }
        if (!obj) continue;
        if (d.name) obj.name = d.name;
        // Yard dressing stands on its own feet and meets the slope with
        // them; anything given a height is up on the building and moves
        // with it (groundFit.ts).
        if (d.y === undefined) obj.userData[GROUND_FIT] = 'foot';
        obj.position.set(d.at[0], d.y ?? 0, d.at[1]);
        obj.rotation.y = d.rot ?? 0;
        group.add(obj);
      }
    };

    // The pack's own material, kept for the monument, which is still cut
    // from the pack's atlas (procBuildings.ts).
    let packMaterial: THREE.Material | null = null;
    loaded.get(ATLAS_FILE)?.traverse(o => {
      if (!packMaterial && o instanceof THREE.Mesh)
        packMaterial = o.material as THREE.Material;
    });

    // Every building is modelled in procJapan.ts. They carry their team
    // colour as a second material group already, so need no split.
    const buildings = new Map(assets?.buildings);
    for (const type of types) {
      if (buildings.has(type)) continue;
      const model = makeJapaneseBuilding(type);
      if (!model) continue;
      const group = normalize(model);
      dress(type, group);
      buildings.set(type, group);
    }

    const props = new Map<string, THREE.Group>();
    for (const p of DECOR_PROP_FILES) {
      const scene = loaded.get(`${p}.gltf`);
      if (scene) props.set(p, scene);
    }
    for (const p of GLB_PROP_FILES) {
      const scene = loaded.get(p);
      if (scene) props.set(p.replace(/\.glb$/, ''), scene);
    }
    // The carried and piled scythe wants its nib off too, and this copy is
    // loaded apart from the one in the farmer's fist (characters.ts cuts
    // that one). Same surgery, two geometries.
    const scythe = props.get('weapons/scythe');
    if (scythe) cutScytheNib(scythe);
    assets = {
      buildings,
      woods,
      rocks,
      lily,
      natureMaterial,
      stoneMaterial,
      props,
      packMaterial,
    };
    return true;
  }
}

/**
 * Split a building's triangles into two draw groups: everything textured
 * as usual, plus the team-color slot KayKit reserves in the atlas. Done
 * once per building template; instances just swap group 1's material for
 * their owner's color.
 */
function splitTeamColorGroups(root: THREE.Object3D): void {
  const {u0, u1, v0, v1} = TEAM_SWATCH_UV;
  root.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    const geo = (o.geometry as THREE.BufferGeometry).clone();
    const index = geo.getIndex();
    const uv = geo.getAttribute('uv');
    if (!uv) return;
    // An extruded shape — the monument's shield — comes out non-indexed,
    // its triangles plain runs of three vertices. Skipping those left the
    // shield in the pack's stock green on every seat's monument.
    const vertex = (i: number): number => (index ? index.getX(i) : i);
    const inSlot = (i: number): boolean => {
      const u = uv.getX(i);
      const v = uv.getY(i);
      return u >= u0 && u <= u1 && v >= v0 && v <= v1;
    };
    const plain: number[] = [];
    const team: number[] = [];
    for (let i = 0; i < (index ?? uv).count; i += 3) {
      const a = vertex(i);
      const b = vertex(i + 1);
      const c = vertex(i + 2);
      // A triangle belongs to the team slot only if it lies wholly inside.
      (inSlot(a) && inSlot(b) && inSlot(c) ? team : plain).push(a, b, c);
    }
    if (team.length === 0) return; // nothing faction-colored on this mesh
    geo.setIndex([...plain, ...team]);
    geo.clearGroups();
    geo.addGroup(0, plain.length, 0);
    geo.addGroup(plain.length, team.length, 1);
    o.geometry = geo;
    // Slot 1 is a placeholder here; makeGlbBuilding fills it per owner.
    o.material = [o.material as THREE.Material, o.material as THREE.Material];
  });
}

/** Per-owner material for the team-color slot, flat or painted. */
const teamMaterials = new Map<string, THREE.MeshLambertMaterial>();

function teamMaterial(
  color: number,
  painted: boolean,
): THREE.MeshLambertMaterial {
  const key = `${color}:${painted}`;
  let m = teamMaterials.get(key);
  if (!m) {
    m = painted
      ? new PaintedMaterial({color, side: THREE.DoubleSide})
      : new THREE.MeshLambertMaterial({color});
    // Whose it is has to outlast the winter: the seasons snow this slot
    // lightly and in patches (seasons.ts), where a plain roof goes white.
    m.userData.team = true;
    teamMaterials.set(key, m);
  }
  return m;
}

/**
 * The monument's template, built on first use rather than with the rest.
 *
 * Every other built building is baked inside loadGlbAssets, which must not
 * wait on the character pack (see the note on makeMonument) — and the
 * monument's figure comes out of exactly that pack. The two loads race in
 * one Promise.all (matchScreen.ts), so baking it with the others would
 * leave a permanently headless plinth on whichever runs first.
 *
 * Deferring costs nothing: both loads are awaited before a frame is drawn,
 * so by the time anything asks for this the characters are up. Cached the
 * moment it succeeds; a null figure is NOT cached, so a call that somehow
 * lands early raises the pedestal alone that once and the next one gets the
 * whole thing.
 */
/**
 * Which likeness each seat's monument wears, by owner. Set from the roster
 * (matchScreen), which is where the playbooks arrive; empty until then, and
 * an owner with no entry raises the serf like the human seat does.
 *
 * A module-level map rather than an argument threaded through buildingSync:
 * makeGlbBuilding already takes the owner and already varies by it (the
 * team-colour slot), so the owner is the key the renderer has, and the
 * render layer does not read ui/store.
 */
const seatFigures = new Map<number, MonumentFigure>();

/**
 * Tell the renderer who each seat raises. Safe to call again — a re-deal or
 * a reconnect re-sends the roster — and it drops the templates it had cached
 * for the old deal, since a seat may now wear a different face.
 */
export function setSeatFigures(
  players: readonly {id: number; strategy?: number}[],
): void {
  seatFigures.clear();
  for (const p of players) seatFigures.set(p.id, figureForStrategy(p.strategy));
  monumentTemplates.clear();
  assets?.buildings.delete(BuildingTypeId.monument);
}

/**
 * Lay the village's paint over the monument: weathered, split stone, which
 * on the gilded figure reads as patina. After the team split, which reads
 * the pack's own uvs.
 */
function paintMonument(root: THREE.Object3D): void {
  root.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    const geo = (o.geometry as THREE.BufferGeometry).clone();
    geo.deleteAttribute('aSurfaceUv');
    applySurface(geo, Surface.plaster);
    o.geometry = geo;
    mapMaterials(o, source => {
      const from = source as THREE.MeshStandardMaterial;
      return new PaintedMaterial({color: from.color, map: from.map});
    });
  });
}

/** Templates already built, one per distinct figure in the deal. */
const monumentTemplates = new Map<MonumentFigure, THREE.Group>();

function lazyTemplate(
  type: BuildingTypeId,
  figure: MonumentFigure,
): THREE.Group | undefined {
  if (type !== BuildingTypeId.monument || !assets) return undefined;
  const cached = monumentTemplates.get(figure);
  if (cached) return cached;
  const statue = makeStatueGeometry(figure.pose, figure.kind);
  const group = normalize(makeMonument(assets.packMaterial, statue));
  // No `dress` pass: that closure lives inside loadGlbAssets, and the only
  // thing it does is hang BUILDING_DECOR on a template. The monument has no
  // decor entry — the figure IS its dressing — so there is nothing here for
  // it to do and no reason to lift it out of the loader for one caller.
  splitTeamColorGroups(group);
  paintMonument(group);
  // Cached per figure, not per type: two seats with different playbooks
  // raise different monuments, and the old single-slot cache would have
  // handed whichever was built first to both.
  if (statue) monumentTemplates.set(figure, group);
  return group;
}

export function makeGlbBuilding(
  type: BuildingTypeId,
  owner = 0,
): THREE.Group | null {
  const template =
    type === BuildingTypeId.monument
      ? lazyTemplate(type, seatFigures.get(owner) ?? DEFAULT_FIGURE)
      : assets?.buildings.get(type);
  if (!template) return null;
  const def = BUILDING_DEFS[type];
  const group = template.clone();
  // Paint the team-color slot: rival castles, mills and mines read at a
  // glance without a marker floating over them. Bandits keep the stock
  // slate, which is exactly what "no faction" should look like.
  const faction = factionTint(owner);
  if (faction !== undefined) {
    group.traverse(o => {
      if (o instanceof THREE.Mesh && Array.isArray(o.material)) {
        // A painted building's colored cloth stays painted.
        const painted = o.material[1] instanceof PaintedMaterial;
        o.material = [o.material[0]!, teamMaterial(faction, painted)];
      }
    });
  }
  // Templates are unit-square and origin-centered, matching the hand-built
  // models (buildingSync positions the root at the footprint center), so the
  // footprint is the whole of the size — see templateScale.
  group.scale.setScalar(templateScale(def));
  return group;
}

/** Tree-species geometries for the scatter system, or null. */
export function glbTrees(): {
  geometries: THREE.BufferGeometry[];
  farGeometries?: THREE.BufferGeometry[];
  material: THREE.Material;
} | null {
  if (!assets) return null;
  return assets.woods;
}

/** Rock variants for the scatter system, or null. */
export function glbRocks(): {
  geometries: THREE.BufferGeometry[];
  material: THREE.Material;
} | null {
  if (!assets) return null;
  return {geometries: assets.rocks, material: assets.stoneMaterial};
}

/**
 * Water doodad geometries for the scatter system, or null before load.
 * More species (the KayKit Forest / Dungeon packs' bushes, mushrooms,
 * stumps...) slot in here: drop the .gltf/.bin pair into
 * public/models/kaykit/, add the filename to DOODAD_FILES above, bake it
 * like these two, and give ScatterMesh a placement rule.
 */
export function glbDoodads(): {
  lily: THREE.BufferGeometry;
  reed: THREE.BufferGeometry;
  material: THREE.Material;
  /** The reeds are drawn with the woods, not the lilies. */
  reedMaterial?: THREE.Material;
} | null {
  if (!assets) return null;
  return {
    lily: assets.lily,
    reed: assets.woods.reed,
    material: assets.natureMaterial,
    reedMaterial: assets.woods.material,
  };
}

/** Leafy shrubs and bare dead trunks for the scatter system, on the
 * woods' material. Null before load. */
export function glbForest(): {
  bushes: THREE.BufferGeometry[];
  deadTrees: THREE.BufferGeometry[];
  material: THREE.Material;
} | null {
  if (!assets) return null;
  return {
    bushes: assets.woods.bushes,
    deadTrees: assets.woods.deadTrees,
    material: assets.woods.material,
  };
}

/** A pack prop normalized to `height` tall, feet on the ground — the same
 * framing BUILDING_DECOR uses. For live stock that stands in for baked
 * yard decor the surgery cut out (the woodcutter's lumber stacks). */
export function glbYardProp(prop: string, height: number): THREE.Group | null {
  const src = assets?.props.get(prop);
  if (!src) return null;
  const c = src.clone();
  const bb = new THREE.Box3().setFromObject(c);
  const h = Math.max(bb.max.y - bb.min.y, 1e-6);
  c.position.set(
    -(bb.min.x + bb.max.x) / 2,
    -bb.min.y,
    -(bb.min.z + bb.max.z) / 2,
  );
  const g = new THREE.Group();
  g.scale.setScalar(height / h);
  g.add(c);
  return g;
}

/** A pack prop at `scale` world units per model unit, centered, feet on the
 * ground — for props that must keep their true size relative to one
 * another (a loose board and a bundle of them). */
export function glbPropAtScale(
  prop: string,
  scale: number,
): THREE.Group | null {
  const src = assets?.props.get(prop);
  if (!src) return null;
  const c = src.clone();
  const bb = new THREE.Box3().setFromObject(c);
  c.position.set(
    -(bb.min.x + bb.max.x) / 2,
    -bb.min.y,
    -(bb.min.z + bb.max.z) / 2,
  );
  const g = new THREE.Group();
  g.scale.setScalar(scale);
  g.add(c);
  return g;
}

/** Whether a pack prop (by DECOR_PROP_FILES stem) has loaded. */
export function hasGlbProp(prop: string): boolean {
  return assets?.props.has(prop) ?? false;
}

/**
 * A pack prop cloned and normalized for carrying: centered on the origin
 * and scaled to `span` across — so what a serf hauls matches what's piled
 * in the yards (the mill's squared beams, the quarry's stone). Null when
 * the assets aren't loaded or the prop is unknown.
 */
export function glbCarryProp(
  prop: string,
  span: number,
  rot?: [number, number, number],
): THREE.Group | null {
  const src = assets?.props.get(prop);
  if (!src) return null;
  const c = src.clone();
  // Laid before it is measured: the tools are authored standing (grip at
  // the origin, head up +Y), and a carried load lies across the arms — a
  // span read off the standing prop would be the head's width, not the
  // tool's length.
  if (rot) {
    c.rotation.set(...rot);
    c.updateMatrixWorld(true);
  }
  const bb = new THREE.Box3().setFromObject(c);
  const width = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z, 1e-6);
  c.position.set(
    -(bb.min.x + bb.max.x) / 2,
    -(bb.min.y + bb.max.y) / 2,
    -(bb.min.z + bb.max.z) / 2,
  );
  const g = new THREE.Group();
  g.scale.setScalar(span / width);
  g.add(c);
  return g;
}
