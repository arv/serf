import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {clone as skeletonClone} from 'three/addons/utils/SkeletonUtils.js';
import type {Enum} from '../shared/enum.ts';
import {clamp} from '../shared/math';
import {UNIT_DEFS} from '../sim/defs/units';
import * as AnimKeyNs from './animKeyEnum.ts';
import {ARROW_LENGTH, makeArrow, setPackArrow} from './arrowModel';
import {cutScytheNib, loadGltfRetry} from './assets';
import {factionTint} from './factionPalette';
import {type ArmChain, findArm, ikReach} from './ik';
import {
  type CharacterModel,
  type DetailLevels,
  loadCharacterModels,
  type ModelName,
  wearModel,
} from './japanModels';
import {
  refitClip,
  groundFeet,
  RELAXED_ARMS,
  relaxArms,
  trailBow,
  reproportion,
  RIG_HEIGHT,
} from './japanRig';
export type AnimKey = Enum<typeof AnimKeyNs>;
import * as UnitTypeId from '../sim/defs/unitTypeIdEnum.ts';
import * as GaitNs from './gaitEnum.ts';
export type Gait = Enum<typeof GaitNs>;

/**
 * Skinned-character pipeline: the KayKit skeleton and Character Animations
 * library (CC0), re-fitted to adult proportions (japanRig.ts), wearing
 * bodies modelled in Blender (japanModels.ts). Weapons are those models'
 * own, or pack tools, dropped into the rig's handslot bones. When the
 * assets can't load, callers fall back to the procedural people in
 * models.ts.
 */

const KK_DIR = '/models/kaykit/';
/** One pack character, loaded for its skeleton alone: all are Rig_Medium. */
const KK_RIG_FILE = 'Knight';
const KK_ANIMATION_FILES = [
  'MovementBasic',
  'General',
  'CombatMelee',
  'CombatRanged',
  'Tools',
];
const KK_PROP_FILES = [
  'axe_1handed',
  'axe_2handed',
  // The arrow on the string and in the air (arrowModel.ts takes it over
  // from the procedural build once loaded).
  'arrow',
  // From RPG Tools Bits (CC0) rather than the character packs — the one
  // pack Kay ships a fishing rod in. Line, floater and hook included.
  'tools/fishing_rod',
  // Also RPG Tools Bits: real hammer and pickaxe hand tools. The comment
  // over the procedural props ("the free packs ship no hammer/pickaxe")
  // stopped being true when this pack arrived; the modeled ones swap in
  // and the procedural builds stay as the not-yet-loaded fallback.
  'tools/hammer',
  'tools/pickaxe',
  // Fantasy Weapons Bits (CC0), vendored at last: the real scythe for the
  // farmer, authored like every pack prop — grip at the origin, up +Y —
  // with the procedural build as its not-yet-loaded fallback.
  'weapons/scythe',
  // The Lorekeeper's own staff, from the pack he comes in. Its gltf names
  // a texture beside it, which is why he keeps a directory rather than
  // sitting loose with the Adventurers props.
  'lorekeeper/Lorekeeper_Staff',
];

/** The pack cut its tools for a toy's fists; these bring them down to an
 * adult's. */
const PACK_PROP_SCALE: Record<string, number> = {
  axe_1handed: 0.72,
};
/** The same for the working tools held in the right hand: a size over life,
 * in keeping with the comic-sized fists that hold them. */
const TOOL_SCALE = 0.634;

/** What marks an archer's own copy of a relaxed clip. */
const BOW_CARRY = '_Bow';

const KK_CLIP_NAMES: Record<AnimKey, string> = {
  [AnimKeyNs.idle]: 'Idle_A',
  [AnimKeyNs.walk]: 'Walking_A',
  [AnimKeyNs.jog]: 'Running_A',
  [AnimKeyNs.attack]: 'Melee_1H_Attack_Chop',
  // Draw and release, composited at load from the pack's two halves
  // (see sequence in loadKayKitCharacters).
  [AnimKeyNs.shoot]: 'Bow_Shoot',
  // The levy on a tower roof: an overhand lob, empty-handed. The pack's
  // one throw, and it reads as a stone going over the parapet where the
  // bow draw read as a man miming an archer he is not.
  [AnimKeyNs.throwing]: 'Throw',
  // Real tool loops per work site.
  [AnimKeyNs.work]: 'Chopping',
  [AnimKeyNs.pickaxe]: 'Pickaxing',
  [AnimKeyNs.hammer]: 'Hammering',
  [AnimKeyNs.dig]: 'Digging',
  [AnimKeyNs.tend]: 'Working_A',
  // Hand-over-hand reeling doubles as cranking the well bucket up.
  [AnimKeyNs.draw]: 'Fishing_Reeling',
  // The scythe stroke: the pack's two-handed horizontal slice, which is
  // the mowing sweep — wind-up to the right, blade carried flat across
  // the body. The Tools library has no farm loop that swings anything.
  [AnimKeyNs.mow]: 'Melee_2H_Attack_Slice',
  // The patient hold, rod out over the water — the actual fisherman.
  [AnimKeyNs.fish]: 'Fishing_Idle',
  // Composited at load: gait legs + holding-pose arms.
  [AnimKeyNs.carry]: 'Carry_Walk',
  [AnimKeyNs.carryIdle]: 'Carry_Idle',
  [AnimKeyNs.death]: 'Death_A',
};

interface KKSpec {
  /** Whose body this is. */
  model: ModelName;
  /** Armed with a model's own weapon, in the right hand... */
  arms?: ModelName;
  /** ...or carrying the yumi in the left. */
  bow?: boolean;
  right?: string;
  /** Euler fix-up for right-hand props that load facing the wrong way. */
  rightRot?: [number, number, number];
  /** The right-hand prop is a work tool, not a standing weapon: hidden
   * except while performing this WORK.* kind. */
  rightWorkKind?: number;
  scale?: number;
  jog?: boolean;
  ranged?: boolean;
  attackClip?: string;
}

/** The yumi is laid out as the pack's bow was: a half turn about the grip
 * puts its string on the archer's side. */
const BOW_ROT: [number, number, number] = [0, Math.PI, 0];

/**
 * Figure keys: bodies that are not any unit's, addressed the same way a
 * unit kind is because `makeKayKitCharacter` reads one number.
 *
 * Numbered clear of UnitTypeId (1-8) on purpose, and never stored on an
 * entity or sent over the wire — nothing in the sim knows these exist.
 * They reach the character pipeline only from `statue.ts`, which asks for
 * a body to freeze rather than a man to animate. An unknown key already
 * falls back to the serf below, so a stale one degrades rather than
 * throwing.
 */
export const FIGURE_LOREKEEPER = 100;

const KK_SPECS = new Map<number, KKSpec>([
  // The old abbot of the monument, with his staff.
  [FIGURE_LOREKEEPER, {model: 'elder', right: 'lorekeeper/Lorekeeper_Staff'}],
  // The villager.
  [1, {model: 'peasant'}],
  [
    2,
    {
      // The laborer under a straw hat. The pack axe stays in the kit but
      // only for the chop: a laborer walks empty-handed.
      model: 'laborer',
      right: 'axe_1handed',
      // The axe loads blade-backwards in the grip; spin it to face the swing.
      rightRot: [0, Math.PI, 0],
      rightWorkKind: 1, // WORK.chop
    },
  ],
  [3, {model: 'samurai', arms: 'samurai', jog: true}],
  [
    4,
    {
      model: 'ashigaru',
      arms: 'ashigaru',
      jog: true,
      attackClip: 'Melee_1H_Attack_Stab',
    },
  ],
  // The bow rides the left hand: the pack's draw and release are authored
  // for it — the left arm holds the bow out, the right hand goes to the
  // string.
  [5, {model: 'yumi', bow: true, jog: true, ranged: true}],
  // The enemy: nobushi brigands, their hunters, and the oni brute.
  [6, {model: 'nobushi', arms: 'nobushi', jog: true}],
  [7, {model: 'hunter', bow: true, jog: true, ranged: true}],
  [
    8,
    {
      model: 'oni',
      arms: 'oni',
      scale: 1.18,
      jog: true,
      attackClip: 'Melee_2H_Attack_Chop',
    },
  ],
]);

/** Sim ground speed by kind byte, for matching gait playback to it. */
const KIND_SPEED = new Map<number, number>(
  Object.values(UNIT_DEFS).map(d => [d.id, d.speed]),
);

interface KKCharacter {
  scene: THREE.Group;
  scale: number;
  footY: number;
}

interface KKAssets {
  rig: KKCharacter;
  models: Map<ModelName, CharacterModel>;
  clips: Map<string, THREE.AnimationClip>;
  props: Map<string, THREE.Group>;
  /** Ground speed each gait clip is authored for, rig units/sec (0 =
   * unmeasured; gaits then play at their authored rate). */
  gaitSpeeds: {walk: number; jog: number};
}

let kkAssets: KKAssets | null = null;

/**
 * World-space height of a villager, in tiles.
 *
 * Oversized on purpose — RTS readability: units read at village zoom where
 * true-scale people vanish, and the early 3D strategy games this one looks
 * to draw their people large against their roofs. It stood at 0.85 for a
 * while, nearer the buildings' real proportions, and there the people were
 * lost among the halls.
 *
 * Exported because things that must sit on top of a villager (the hp bar) or
 * scale with his body (the de-overlap radius) have to move when this does.
 */
export const TARGET_HEIGHT = 1.1;

/** The held tools and the loads are authored in world units for a man this
 * tall, and grow with him from there. */
const PROP_HEIGHT = 0.85;
const PROP_GROWTH = TARGET_HEIGHT / PROP_HEIGHT;

export interface CharacterVisual {
  mixer: THREE.AnimationMixer;
  actions: Map<AnimKey, THREE.AnimationAction>;
  current: AnimKey | null;
  /** Locomotion clip for this unit, picked at build time to suit its sim
   * speed (see the gait matching in makeKayKitCharacter). */
  gait: Gait;
  /** Natural ground speed of each gait clip for this body, world units/sec
   * (0 = unmeasured: that gait plays at its authored rate). */
  gaitNat: {walk: number; jog: number};
  /** Ground speed the gait timeScales currently assume — setGaitSpeed's
   * deadband memory. */
  gaitSpeed: number;
  ranged: boolean;
  /** World-unit holder on the chest bone: carried goods parented here ride
   * the walk animation (bob, sway) instead of floating rigidly. */
  carryAnchor?: THREE.Group;
  /** World-unit holder in the right hand for swappable work tools. */
  toolAnchor?: THREE.Group;
  /** Sub-group of toolAnchor holding the currently swapped-in work tool. */
  toolCustom?: THREE.Group;
  /** The wardrobe's own hand prop (axe, sword, the farmer's scythe...),
   * hidden while a work tool is swapped in. */
  defaultTool?: THREE.Object3D;
  /** WORK.* currently equipped via setWorkTool (0 = the default prop). */
  toolKind: number;
  /** A carried tool with two holds, and where it currently sits between
   * them (see updateGrip). */
  grip?: GripRig;
  /** The archer's bow, string and nocked arrow (see BowRig). */
  bow?: BowRig;
  /** The close-up and village-view bodies (see showDetail). */
  detail?: DetailLevels;
  /** The fishing rod's line node, when a rod is the equipped work tool.
   * Re-hung plumb, and let out to the water when there is a hole to reach,
   * every frame by updateRodLine — see it for why this cannot be baked. */
  rodLine?: THREE.Object3D;
}

// --- The bow: a string that follows the draw hand, an arrow on it -------

/**
 * The pack bow is one mesh — limbs and string in a single primitive —
 * so the string is found by where it is: the thin straight run between
 * the nocks along the chord, at the bow's own measured x, within a
 * hundredth of the plane (the nock caps at the limb tips sit a little
 * further out and are not it). Its triangles are cut out of the index
 * and the string is drawn again as two segments of our own, nock to
 * draw hand and draw hand to nock, that a draw can fold. Measured on
 * bow_withString.gltf (tools/modelLab/animImpacts.mjs has the parser).
 * Geometry space: the bow lies along z, curves in x, the string is the
 * chord at BOW_STRING_X and the draw pulls it toward -x.
 */
const BOW_STRING_X = -0.325;
const BOW_STRING_CATCH = 0.015;
const BOW_STRING_HALF_Y = 0.012;
/** The pack string's thickness, so ours is the string it replaces. */
const BOW_STRING_RADIUS = 0.01;
/** Half the string's span: where it meets the nocks at the limb tips
 * (the limbs themselves run on to 0.99). */
const BOW_TIP_Z = 0.85;
/** The draw hand counts as on the string inside this box around it:
 * the middle half of its length, and nearer its plane than the reach
 * (which passes over the top tip and dips under the bow on the way to
 * the quiver) ever comes. Measured in bow space against the draw and
 * release clips: on the string the hand's y sits at 0.19..0.23, z at
 * -0.20..-0.04; reaching, it crosses at y 0.50 and z 0.84..1.0. */
const BOW_HOLD_Z = 0.5;
const BOW_HOLD_Y = 0.35;

export interface BowRig {
  mesh: THREE.Mesh;
  /** The draw hand. */
  hand: THREE.Object3D;
  /** Holder at the nock: the arrow hangs off it, tip toward the limbs. */
  nock: THREE.Group;
  /** The string, top tip to nock and nock to bottom tip. */
  upper: THREE.Mesh;
  lower: THREE.Mesh;
  /** Whether the string currently sits somewhere other than at rest. */
  drawn: boolean;
}

const BOW_P = new THREE.Vector3();
const BOW_A = new THREE.Vector3();
const BOW_B = new THREE.Vector3();
const BOW_UP = new THREE.Vector3(0, 1, 0);
const BOW_TOP = new THREE.Vector3(BOW_STRING_X, 0, BOW_TIP_Z);
const BOW_BOTTOM = new THREE.Vector3(BOW_STRING_X, 0, -BOW_TIP_Z);
const BOW_REST = new THREE.Vector3(BOW_STRING_X, 0, 0);

let bowStringGeometry: THREE.CylinderGeometry | null = null;
let bowStringMaterial: THREE.MeshLambertMaterial | null = null;

/** A unit string segment: a thin cylinder along +y, one unit long. */
function bowStringSegment(): THREE.Mesh {
  bowStringGeometry ??= new THREE.CylinderGeometry(
    BOW_STRING_RADIUS,
    BOW_STRING_RADIUS,
    1,
    4,
  );
  bowStringMaterial ??= new THREE.MeshLambertMaterial({color: 0xece6d6});
  const seg = new THREE.Mesh(bowStringGeometry, bowStringMaterial);
  seg.castShadow = true;
  return seg;
}

/** Lay a unit segment from `a` to `b`. */
function laySegment(seg: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3): void {
  seg.position.copy(a).add(b).multiplyScalar(0.5);
  BOW_P.copy(b).sub(a);
  seg.scale.y = BOW_P.length();
  seg.quaternion.setFromUnitVectors(BOW_UP, BOW_P.normalize());
}

/**
 * The pack bow without its string: the prop's geometry with every
 * triangle whose three corners lie on the string dropped from the index.
 * Built once per source geometry and shared — nothing about it is per
 * archer, and every bow on the field is the same mesh.
 */
const stringlessBows = new WeakMap<
  THREE.BufferGeometry,
  THREE.BufferGeometry
>();

function stringlessBow(
  source: THREE.BufferGeometry,
): THREE.BufferGeometry | undefined {
  const cached = stringlessBows.get(source);
  if (cached) return cached;
  // Either attribute flavour reads the same way; only the index is a
  // must, since the cut is made on it.
  const position = source.getAttribute('position');
  const index = source.getIndex();
  if (!position || !index) return undefined;
  const onString = (i: number): boolean =>
    Math.abs(position.getX(i) - BOW_STRING_X) < BOW_STRING_CATCH &&
    Math.abs(position.getY(i)) < BOW_STRING_HALF_Y &&
    Math.abs(position.getZ(i)) < BOW_TIP_Z + 0.01;
  const kept: number[] = [];
  let cut = 0;
  for (let t = 0; t < index.count; t += 3) {
    const a = index.getX(t);
    const b = index.getX(t + 1);
    const c = index.getX(t + 2);
    if (onString(a) && onString(b) && onString(c)) cut++;
    else kept.push(a, b, c);
  }
  if (cut === 0) return undefined;
  const geometry = source.clone();
  geometry.setIndex(kept);
  stringlessBows.set(source, geometry);
  return geometry;
}

/**
 * Rig a bow instance (one archer's clone of the pack prop): the mesh
 * swaps to the shared stringless geometry, the two-segment string goes
 * on in the pack string's place, and a nocked arrow is parented at the
 * string's middle, hidden until a draw. `scale` is the rig's world
 * scale, so the arrow on the string is the size of the one that flies
 * (arrowModel.ts, authored in world units).
 */
function rigBow(
  inst: THREE.Object3D,
  hand: THREE.Object3D | undefined,
  scale: number,
): BowRig | undefined {
  let mesh: THREE.Mesh | undefined;
  inst.traverse(o => {
    if (!mesh && o instanceof THREE.Mesh) mesh = o;
  });
  if (!mesh || !hand) return undefined;
  const geometry = stringlessBow(mesh.geometry);
  if (!geometry) return undefined;
  mesh.geometry = geometry;
  const upper = bowStringSegment();
  const lower = bowStringSegment();
  laySegment(upper, BOW_TOP, BOW_REST);
  laySegment(lower, BOW_REST, BOW_BOTTOM);
  const nock = new THREE.Group();
  nock.position.copy(BOW_REST);
  nock.visible = false;
  const arrow = makeArrow();
  // Authored tip at the origin, shaft down -Y, in world units: turn +Y
  // onto +x (toward the limbs), counter the rig's scale, and slide it
  // forward so the tail end sits on the nock.
  arrow.rotation.z = -Math.PI / 2;
  arrow.scale.setScalar(1 / scale);
  arrow.position.x = ARROW_LENGTH / scale;
  nock.add(arrow);
  mesh.add(upper, lower, nock);
  return {mesh, hand, nock, upper, lower, drawn: false};
}

/**
 * Fold the string to the draw hand and show the arrow on it, or let both
 * rest. Once a frame after the mixer has posed the rig, for any archer
 * on screen — the field (sceneSync), the tower roof (buildingSync) and
 * the lab page all call it. The hand holds the string while the shoot
 * clip is in its draw half and the hand is in the hold box (BOW_HOLD_*):
 * the release half opens exactly at the clip's midpoint (the Bow_Shoot
 * composite), where the hand snaps away and the flight arrow spawns, so
 * the string lets go on the same frame. The nock keeps the string in the
 * bow's plane and never ahead of rest: the hand sits a little in front
 * of the string while nocking, and a string pushed forward reads as
 * broken.
 */
export function updateBow(visual: CharacterVisual): void {
  const bow = visual.bow;
  if (!bow) return;
  let holding = false;
  if (visual.current === AnimKeyNs.shoot) {
    const action = visual.actions.get(AnimKeyNs.shoot);
    if (action && action.time < action.getClip().duration / 2) {
      bow.hand.getWorldPosition(BOW_P);
      bow.mesh.updateWorldMatrix(true, false);
      bow.mesh.worldToLocal(BOW_P);
      holding =
        Math.abs(BOW_P.z) < BOW_HOLD_Z && Math.abs(BOW_P.y) < BOW_HOLD_Y;
    }
  }
  if (!holding) {
    if (!bow.drawn) return;
    laySegment(bow.upper, BOW_TOP, BOW_REST);
    laySegment(bow.lower, BOW_REST, BOW_BOTTOM);
    bow.nock.visible = false;
    bow.drawn = false;
    return;
  }
  BOW_A.set(
    Math.min(BOW_P.x, BOW_STRING_X),
    0,
    clamp(BOW_P.z, -BOW_TIP_Z * 0.9, BOW_TIP_Z * 0.9),
  );
  laySegment(bow.upper, BOW_TOP, BOW_A);
  BOW_B.copy(BOW_BOTTOM);
  laySegment(bow.lower, BOW_A, BOW_B);
  bow.nock.position.copy(BOW_A);
  bow.nock.visible = true;
  bow.drawn = true;
}

/** Matte, shadow-casting setup shared by every loaded KayKit scene. */
function prepKayKitScene(scene: THREE.Group): void {
  scene.traverse(o => {
    if (o instanceof THREE.Mesh || o instanceof THREE.SkinnedMesh) {
      o.castShadow = true;
      const m = o.material as THREE.MeshStandardMaterial;
      if (m?.isMeshStandardMaterial) {
        m.roughness = 0.95;
        m.metalness = 0;
      }
    }
  });
}

/**
 * Ground speed a gait clip is authored for, in rig units/sec. An in-place
 * gait sweeps the planted foot backward under the body at exactly the
 * ground speed the cycle was built to cover, so: sample the foot over one
 * cycle, take the longest stretch it spends in the lowest fifth of its arc
 * (the stance phase), and divide its horizontal travel by the time. Runs
 * once per gait at load, on a throwaway rig clone.
 */
function measureGaitSpeed(
  scene: THREE.Group,
  clip: THREE.AnimationClip | undefined,
): number {
  if (!clip) return 0;
  const root = skeletonClone(scene);
  // GLTFLoader sanitizes bone names ('foot.l' loads as 'footl').
  const foot = root.getObjectByName('foot.l') ?? root.getObjectByName('footl');
  if (!foot) return 0;
  const mixer = new THREE.AnimationMixer(root);
  mixer.clipAction(clip).play();
  const N = 96;
  const dt = clip.duration / N;
  const pts: THREE.Vector3[] = [];
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < N; i++) {
    mixer.setTime(i * dt);
    root.updateMatrixWorld(true);
    const p = foot.getWorldPosition(new THREE.Vector3());
    pts.push(p);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const grounded = pts.map(p => p.y < minY + (maxY - minY) * 0.2);
  let bestStart = 0;
  let bestLen = 0;
  for (let s = 0; s < N; s++) {
    // Stance starts where grounded turns on (the scan is circular).
    if (grounded[(s + N - 1) % N] || !grounded[s]) continue;
    let len = 1;
    while (len < N && grounded[(s + len) % N]) len++;
    if (len > bestLen) {
      bestLen = len;
      bestStart = s;
    }
  }
  if (bestLen < 2) return 0;
  const a = pts[bestStart]!;
  const b = pts[(bestStart + bestLen - 1) % N]!;
  return Math.hypot(b.x - a.x, b.z - a.z) / ((bestLen - 1) * dt);
}

async function loadKayKitCharacters(): Promise<boolean> {
  {
    const loader = new GLTFLoader();
    let rig: KKCharacter | undefined;
    const clips = new Map<string, THREE.AnimationClip>();
    const props = new Map<string, THREE.Group>();
    const [models] = await Promise.all([
      loadCharacterModels(loader),
      loadGltfRetry(loader, `${KK_DIR}${KK_RIG_FILE}.glb`).then(gltf => {
        prepKayKitScene(gltf.scene);
        reproportion(gltf.scene);
        rig = {scene: gltf.scene, scale: TARGET_HEIGHT / RIG_HEIGHT, footY: 0};
      }),
      ...KK_ANIMATION_FILES.map(async f => {
        const gltf = await loadGltfRetry(
          loader,
          `${KK_DIR}Rig_Medium_${f}.glb`,
        );
        for (const clip of gltf.animations) {
          refitClip(clip);
          clips.set(clip.name, clip);
        }
      }),
      ...KK_PROP_FILES.map(async f => {
        const gltf = await loadGltfRetry(loader, `${KK_DIR}${f}.gltf`);
        prepKayKitScene(gltf.scene);
        props.set(f, gltf.scene);
      }),
    ]);
    // The pack has no carry-walk, so composite one: legs and hips from the
    // gait, arms frozen in the two-handed holding pose — carriers actually
    // hold their load instead of pumping their arms through it.
    const ARM_BONES = /upperarm|lowerarm|wrist|hand|handslot/;
    const composite = (
      baseName: string,
      holdName: string,
      name: string,
    ): THREE.AnimationClip | null => {
      const base = clips.get(baseName);
      const hold = clips.get(holdName);
      if (!base || !hold) return null;
      const legTracks = base.tracks.filter(t => !ARM_BONES.test(t.name));
      const armTracks = hold.tracks
        .filter(t => ARM_BONES.test(t.name))
        .map(t => {
          // A single static key: the pose's first frame, held.
          const size = t.getValueSize();
          const Track = t.constructor as new (
            name: string,
            times: number[],
            values: ArrayLike<number>,
          ) => THREE.KeyframeTrack;
          return new Track(t.name, [0], t.values.slice(0, size));
        });
      const clip = new THREE.AnimationClip(name, base.duration, [
        ...legTracks,
        ...armTracks,
      ]);
      clips.set(name, clip);
      return clip;
    };
    /**
     * Two clips played end to end as one loop, `first` then `second`,
     * for a pack action authored in halves. The loop is exactly twice
     * `first`'s length: `second` is kept for that length less `blend`
     * (clamped to the half), and the last `blend` seconds ease every bone
     * from where `second` was cut back to `first`'s opening pose — the
     * crossfade the mixer
     * would give two actions, baked in so one looping action carries the
     * whole shot and its release lands at phase 0.5 by construction,
     * not by measurement (LOOP_CUES, and the arrow's release watch in
     * sceneSync and buildingSync, count on that). Tracks `second` has and
     * `first` lacks are dropped: the one such track in the pack (the
     * release's handslot.l scale) is a constant 1. A track `first` has
     * and `second` lacks holds `first`'s last pose until the blend.
     */
    const sequence = (
      firstName: string,
      secondName: string,
      name: string,
      blend: number,
    ): THREE.AnimationClip | null => {
      const first = clips.get(firstName);
      const second = clips.get(secondName);
      if (!first || !second) return null;
      const D = first.duration;
      const total = 2 * D;
      // The blend lives inside the second half; 0 makes the wrap a snap.
      const fade = clamp(blend, 0, D);
      const keep = D - fade;
      const tracks = first.tracks.map(t => {
        const size = t.getValueSize();
        const times: number[] = Array.from(t.times);
        const values: number[] = Array.from(t.values);
        const tail = second.tracks.find(u => u.name === t.name);
        if (tail) {
          for (let k = 0; k < tail.times.length; k++) {
            const time = tail.times[k]!;
            if (time >= keep) break;
            // The halves meet at D: `first` already keys its last pose
            // there, so `second`'s opening key would double the time.
            if (D + time <= times[times.length - 1]!) continue;
            times.push(D + time);
            for (let c = 0; c < size; c++)
              values.push(tail.values[k * size + c]!);
          }
        }
        // Hold the pose until the blend begins. A track `second` lacks,
        // or one whose keys stop short of `keep`, would otherwise drift
        // toward the opening pose from its last key onward — most of
        // the second half rather than the last `fade` seconds of it.
        const last = times[times.length - 1]!;
        if (fade > 0 && total - fade > last) {
          times.push(total - fade);
          values.push(...values.slice(-size));
        }
        // Close the loop: ease back to the opening pose over `fade`.
        times.push(total);
        for (let c = 0; c < size; c++) values.push(t.values[c]!);
        const Track = t.constructor as new (
          name: string,
          times: number[],
          values: ArrayLike<number>,
        ) => THREE.KeyframeTrack;
        return new Track(t.name, times, values);
      });
      const clip = new THREE.AnimationClip(name, total, tracks);
      clips.set(name, clip);
      return clip;
    };
    composite('Walking_A', 'Holding_B', 'Carry_Walk');
    composite('Running_A', 'Holding_B', 'Carry_Jog');
    composite('Idle_A', 'Holding_B', 'Carry_Idle');
    // The pack splits a shot in two: Ranged_Bow_Draw reaches for the
    // arrow, nocks it and pulls to full draw, then holds; Ranged_Bow_Release
    // starts from that hold, snaps the string hand away and settles. The
    // draw ends where the release begins; the release ends nowhere near
    // the reach, which is what the blend is for. Looping the draw alone —
    // what the archer did before — pulled the string back over and over
    // and never let go:
    // the hold snapped straight back to the reach at the wrap, and the
    // twang and the arrow rode the pull-back, which is the one moment an
    // archer is certainly not shooting. Play the two back to back as one
    // loop, with the release landing exactly halfway (see sequence).
    sequence('Ranged_Bow_Draw', 'Ranged_Bow_Release', 'Bow_Shoot', 0.25);

    if (!rig) throw new Error('the character rig did not load');
    for (const [name, upper, fore] of RELAXED_ARMS) {
      const clip = clips.get(name);
      if (!clip) continue;
      relaxArms(rig.scene, clip, upper, fore);
      clips.set(name + BOW_CARRY, trailBow(rig.scene, clip));
    }
    const fall = clips.get(KK_CLIP_NAMES[AnimKeyNs.death]);
    if (fall) groundFeet(rig.scene, fall);
    const gaitSpeeds = {
      walk: measureGaitSpeed(
        rig.scene,
        clips.get(KK_CLIP_NAMES[AnimKeyNs.walk]),
      ),
      jog: measureGaitSpeed(rig.scene, clips.get(KK_CLIP_NAMES[AnimKeyNs.jog])),
    };

    kkAssets = {rig, models, clips, props, gaitSpeeds};
    const arrow = props.get('arrow');
    if (arrow) setPackArrow(arrow);
    // The scythe in the farmer's fist. The carried and piled one is a
    // separate load and gets the same cut over in assets.ts.
    const scythe = props.get('weapons/scythe');
    if (scythe) cutScytheNib(scythe);
    return true;
  }
}

// --- Swappable work tools ------------------------------------------------
// Authored in world units: grip at the origin, handle up +Y, head at the
// top — the same frame the pack's axe sits in after its fix-up. The hammer
// and pickaxe are modeled (RPG Tools Bits, see packToolProp) and the
// scythe too now (Fantasy Weapons Bits, see packScytheProp); the
// procedural builds below remain as their pre-load fallbacks.

const toolMesh = (geo: THREE.BufferGeometry, color: number): THREE.Mesh => {
  const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({color}));
  m.castShadow = true;
  return m;
};

// Tool proportions follow the pack's chibi exaggeration: the KayKit axe is
// nearly half a body tall with a fist-sized head, and the first draft of
// these (0.3-unit twigs) disappeared in hand next to it.
/**
 * Painted timber to match the painted people: grain along one axis, darker
 * at the foot, from a small texture made here.
 */
function timber(light: number, dark: number): THREE.DataTexture {
  const w = 32;
  const h = 64;
  const data = new Uint8Array(w * h * 4);
  const pale = new THREE.Color(light);
  const deep = new THREE.Color(dark);
  const c = new THREE.Color();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const grain = Math.sin(x * 1.7 + Math.sin(y * 0.19 + x * 0.5) * 1.6);
      const knot = Math.sin(x * 5.3 + y * 0.9) * 0.12;
      c.copy(deep).lerp(pale, 0.55 + 0.35 * grain + knot);
      c.multiplyScalar(0.72 + 0.36 * (y / h)).convertLinearToSRGB();
      data.set([c.r * 255, c.g * 255, c.b * 255, 255], (y * w + x) * 4);
    }
  }
  const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function malletProp(): THREE.Group {
  const g = new THREE.Group();
  const wood = timber(0x9a6c3e, 0x4a2c16);
  const part = (
    radius: [number, number],
    length: number,
    sides: number,
    color: number,
    map: THREE.Texture | null,
  ): THREE.Mesh => {
    const m = toolMesh(
      new THREE.CylinderGeometry(...radius, length, sides),
      color,
    );
    (m.material as THREE.MeshLambertMaterial).map = map;
    g.add(m);
    return m;
  };
  part([0.016, 0.019], 0.34, 7, 0xffffff, wood).position.y = 0.24;
  // Cord round the grip, and a knob so it can't slide from the fist.
  part([0.022, 0.022], 0.07, 7, 0x3a2418, null).position.y = 0.105;
  part([0.024, 0.02], 0.022, 7, 0x5a3a22, null).position.y = 0.07;
  const head = part([0.057, 0.057], 0.17, 8, 0xffffff, wood);
  head.rotation.z = Math.PI / 2;
  head.position.y = 0.385;
  for (const x of [-0.06, 0.06]) {
    const band = part([0.061, 0.061], 0.022, 8, 0x2c2a28, null);
    band.rotation.z = Math.PI / 2;
    band.position.set(x, 0.385, 0);
  }
  return g;
}

function pickaxeProp(): THREE.Group {
  const g = new THREE.Group();
  const handle = toolMesh(
    new THREE.CylinderGeometry(0.022, 0.028, 0.48, 6),
    0x8a6a42,
  );
  handle.position.y = 0.2;
  const collar = toolMesh(new THREE.BoxGeometry(0.08, 0.06, 0.06), 0x5c666e);
  collar.position.y = 0.44;
  g.add(handle, collar);
  for (const side of [-1, 1]) {
    const spike = toolMesh(new THREE.ConeGeometry(0.05, 0.3, 6), 0x77848e);
    // Head spikes run across the swing plane, tips drooping slightly.
    spike.rotation.z = -side * (Math.PI / 2 + 0.22);
    spike.position.set(side * 0.16, 0.42, 0);
    g.add(spike);
  }
  return g;
}

function spadeProp(): THREE.Group {
  // Same frame as every tool: grip at the origin, haft up +Y, business
  // end at the top. The blade-down experiment put the blade at the sky in
  // the dig loop — the handslot points +Y at the ground mid-stroke.
  // The blade is one extruded spade profile — shoulders at the socket, a
  // rounded taper to the point. The box-plus-pyramid attempt read as a
  // sideways spearhead the moment the camera saw it edge-on.
  const g = new THREE.Group();
  const handle = toolMesh(
    new THREE.CylinderGeometry(0.024, 0.03, 0.42, 6),
    0x8a6a42,
  );
  handle.position.y = 0.21;
  const profile = new THREE.Shape();
  profile.moveTo(-0.085, 0);
  profile.lineTo(-0.095, 0.09);
  profile.quadraticCurveTo(-0.075, 0.2, 0, 0.25);
  profile.quadraticCurveTo(0.075, 0.2, 0.095, 0.09);
  profile.lineTo(0.085, 0);
  profile.closePath();
  const blade = toolMesh(
    new THREE.ExtrudeGeometry(profile, {depth: 0.028, bevelEnabled: false}),
    0x8b95a0,
  );
  blade.position.set(0, 0.41, -0.014);
  const grip = toolMesh(
    new THREE.CylinderGeometry(0.022, 0.022, 0.13, 6),
    0x6b4e2e,
  );
  grip.rotation.z = Math.PI / 2;
  grip.position.y = -0.02;
  g.add(handle, blade, grip);
  return g;
}

function scytheProp(): THREE.Group {
  // The pre-load fallback for the Fantasy Weapons Bits scythe (see
  // WORK_TOOLS), in the same frame as every tool: grip at the origin,
  // snath up +Y, business end at the top. The blade is a flattened arc
  // hooked out sideways from the snath's head, so the two-handed slice
  // carries it flat through the stalks — a blade authored hanging down
  // (the way a real scythe mows) pointed at the sky through the whole
  // swing, because the handslot leads with the prop's +Y.
  const g = new THREE.Group();
  const lower = toolMesh(
    new THREE.CylinderGeometry(0.024, 0.03, 0.36, 6),
    0x8a6a42,
  );
  lower.position.y = 0.15;
  // The snath's upper run leans a touch forward — the bent haft is most
  // of what says scythe rather than staff at village zoom.
  const upper = toolMesh(
    new THREE.CylinderGeometry(0.019, 0.024, 0.34, 6),
    0x8a6a42,
  );
  upper.rotation.x = 0.24;
  upper.position.set(0, 0.47, 0.04);
  // The mower's second grip: a short nib pegged out of the haft.
  const nib = toolMesh(
    new THREE.CylinderGeometry(0.016, 0.016, 0.11, 6),
    0x6b4e2e,
  );
  nib.rotation.x = Math.PI / 2;
  nib.position.set(0, 0.33, 0.05);
  // Tang collar where the blade is bolted on.
  const collar = toolMesh(new THREE.BoxGeometry(0.05, 0.05, 0.07), 0x6b4e2e);
  collar.position.set(0, 0.63, 0.09);
  // The blade: a quarter-hoop laid flat and squashed thin — the same
  // read as the carried scythe good (models.ts), steel like the spade's
  // edge. The arc springs from the collar and sweeps out past +z.
  const blade = toolMesh(
    new THREE.TorusGeometry(0.19, 0.03, 4, 12, 1.9),
    0x8b95a0,
  );
  blade.rotation.set(Math.PI / 2, 0, 0);
  blade.rotation.order = 'ZYX';
  blade.rotation.y = -2.1; // aim the arc's spring at the collar
  // Squash the tube along the torus axis: thin in elevation, wide in
  // plan — a curved knife lying flat, not a bent rod.
  blade.scale.z = 0.32;
  blade.position.set(0.09, 0.63, 0.22);
  g.add(lower, upper, nib, collar, blade);
  return g;
}

/**
 * How far the rod's line node is stretched past its authored length.
 *
 * The line stops 1.94 under the tip as authored, which at our scale strands
 * the hook chest-high over the pier. Exported because the model lab's
 * `?raw=1` has to be able to put the rod back exactly as the pack ships it,
 * and a copy of this number there would be a copy that drifts.
 *
 * 1.4 and not the 1.8 this wore while the line hung off a slanted rod: that
 * line spent much of its length on sideways reach rather than depth, and
 * dropped plumb the same 1.8 would sink the hook half again as far as it
 * ever did. 1.4 is the drop the 1.8 actually achieved — a shade under 0.3
 * below the planks — so hanging the line plumb changed which way the tackle
 * falls and not how far.
 *
 * Which is NOT far enough to wet it: a fishery's deck clears the waterline
 * by about 0.47 on a median shore (0.4 to 0.9 across seeds 1-5 — pad height
 * from the height field, plus PIER_DECK_Y), so the float rides in the air
 * short of the lake. A bigger constant is not the fix for that: the drop
 * wanted is the tip's height over the water, which is per-site, so it is
 * worked out a frame at a time instead (updateRodLine's `waterY`) — today
 * only for a man fishing a hole in the ice, where a float hanging over
 * the hole reads as a line that never went in.
 */
export const ROD_LINE_STRETCH = 1.4;

/**
 * The rod's own axis: up +Y with the sweep the model is authored with
 * leaning it toward +z. Measured off the asset — grip node to line node —
 * rather than assumed, because the sweep is what makes the shaft's
 * direction not simply "the model's +y".
 */
const ROD_SHAFT = new THREE.Vector3(0, 0.9139, 0.4059).normalize();

/**
 * Where that shaft has to lie, as a direction in the bare hand socket's
 * frame: the fisherman's own forward, pitched 38 degrees up, so the rod
 * reaches out ahead of him rather than out across him.
 *
 * This is a choice made against the clip, and worth saying so. Fishing_Idle
 * is a two-handed pose, and the segment between its fists — `handslotl`
 * minus `handslotr`, steady to 0.18 of a degree over the whole clip — lies
 * 77.6 degrees off his right, with hips, chest and head all square to the
 * front. Laid on THAT axis the rod is gripped perfectly by both hands and
 * points across his body; laid forward it is gripped by the right hand
 * (which is the socket it hangs from, so that one cannot miss it) while the
 * left falls short of the haft. Forward is what the fishery wants, so the
 * left hand is the thing that gives.
 *
 * Read off `tools/modelLab/_angler.html`, which stands the man on the
 * game's rig and prints both the aim and how far each fist misses by.
 */
export const ROD_AIM = new THREE.Vector3(0.5562, 0.8293, 0.0531).normalize();

/**
 * Which way the rod's guide face points, in the model's frame — the side
 * the line guides stand off and the reel hangs from. Exactly square to
 * ROD_SHAFT, and measured the only way that is not guesswork: take the rod
 * mesh's own vertices, throw away the ones hugging the shaft, and average
 * where the rest stand proud (the guides are the only thing on it that
 * does).
 *
 * NOT the reel handle: `fishing_rod_reelhandle` is the crank, and a crank
 * sticks out the SIDE of a reel — it sits 89.9 degrees off this, so rolling
 * by it hangs the spool sideways and runs the line down the wrong face of
 * the pole.
 *
 * This face rides UP (see `rodOrientation`). The model carries it on the
 * rod's upper side, so hanging it downward turns the whole rod over.
 */
export const ROD_GUIDES = new THREE.Vector3(0, 0.4059, -0.9139).normalize();

/**
 * Straight down, in that same socket frame — where the line has to fall.
 *
 * The line is not string: it is a rigid node hanging off the tip, so left
 * alone it swings with whatever the rod is aimed at. Hung on its own it
 * falls plumb from wherever the tip has ended up, which is both what a
 * weighted line does and the only reading that survives a change to
 * ROD_AIM.
 */
const ROD_PLUMB = new THREE.Vector3(0.3101, -0.9467, -0.0872).normalize();

/** The line's own hanging axis, in the line node's frame: it falls down
 * the node's -y, which is also the axis the stretch below runs along. */
const LINE_HANG = new THREE.Vector3(0, -1, 0);

/**
 * How the rod sits in the fist: shaft along ROD_AIM, guide face up.
 *
 * Two constraints, so this is a whole orientation and not a shortest-arc
 * turn. `setFromUnitVectors(ROD_SHAFT, ROD_AIM)` gets the shaft right and
 * leaves the roll about it to fall out of the arithmetic, which is how the
 * reel came to hang off the side of the pole. Naming the second axis pins
 * it.
 *
 * Which way that axis goes is one word, and it is worth being exact about
 * it because the reel rides on the guide face — the two are 0.8 degrees
 * apart on this model, so they cannot be split. The guide face rides UP,
 * and the reel therefore sits ABOVE the shaft. Turning it over is a matter
 * of targeting `down` here instead, and nothing else.
 *
 * Both triads are orthonormal by construction — ROD_GUIDES is square to
 * ROD_SHAFT as measured, and `up` is taken square to ROD_AIM here — so
 * mapping one basis onto the other is a pure rotation.
 */
function rodOrientation(): THREE.Quaternion {
  // Straight up, taken square to the aim — the guide face rides on top.
  const up = ROD_PLUMB.clone()
    .addScaledVector(ROD_AIM, -ROD_PLUMB.dot(ROD_AIM))
    .normalize()
    .negate();
  const from = new THREE.Matrix4().makeBasis(
    ROD_SHAFT,
    ROD_GUIDES,
    new THREE.Vector3().crossVectors(ROD_SHAFT, ROD_GUIDES),
  );
  const to = new THREE.Matrix4().makeBasis(
    ROD_AIM,
    up,
    new THREE.Vector3().crossVectors(ROD_AIM, up),
  );
  const qFrom = new THREE.Quaternion().setFromRotationMatrix(from);
  const qTo = new THREE.Quaternion().setFromRotationMatrix(to);
  return qTo.multiply(qFrom.invert());
}

function fishingPoleProp(): THREE.Group {
  // The RPG Tools Bits rod: grip at the origin, rod up +Y with a built-in
  // forward sweep toward +z, line + floater + hook hanging off the tip
  // node. Source scale puts the tip at y=2.37 — scale it to the same
  // over-half-a-body length the other tools wear.
  const rod = kkAssets!.props.get('tools/fishing_rod')!.clone();
  const s = 0.36;
  rod.scale.setScalar(s);
  // Stretch the line toward the water. See ROD_LINE_STRETCH for how far,
  // and why; updateRodLine lets it out further over a hole in the ice.
  const line = rod.getObjectByName('fishing_rod_line');
  if (line) stretchLine(line, ROD_LINE_STRETCH);
  // Swing the shaft onto ROD_AIM — the man's forward, NOT the axis his two
  // fists make; see ROD_AIM for why those differ and what it costs — and
  // slide the rod down its own haft so the right fist closes GRIP_SLIDE
  // along it rather than on the butt cap. gripPose's slide cannot do that
  // job here: it runs down the HOLDER's +y on the assumption that the haft
  // does too, and this haft is aimed 40-odd degrees off it — which is the
  // very error gripPose's own comment describes, a fist closed on air
  // beside the wood.
  const tilt = new THREE.Group();
  tilt.quaternion.copy(rodOrientation());
  tilt.position.copy(ROD_AIM).multiplyScalar(-GRIP_SLIDE);
  tilt.add(rod);
  // The line is NOT hung here. It is rigid, so whatever this group is
  // aimed at it inherits, and the pose it would have to be corrected
  // against is not known until the clip has run — see updateRodLine.
  // The relaxed gripPose that suits the swung tools lays a rod tip-down.
  // Cancel it — the rotation (inverse, hence the reversed order) back to
  // the bare handslot axis that ROD_AIM and ROD_PLUMB are measured in, and
  // the slide with it, since `tilt` has just laid a truer one down the
  // rod's own haft.
  const wrap = new THREE.Group();
  wrap.rotation.order = 'ZYX';
  wrap.rotation.set(-0.35, 0, 0.55);
  wrap.position.y = GRIP_SLIDE;
  wrap.add(tilt);
  return wrap;
}

/** Straight down, once, as the rotation that takes the line node's own
 * hanging axis there. Both are constant, so this is built at load and only
 * ever copied. */
const LINE_PLUMB = new THREE.Quaternion().setFromUnitVectors(
  LINE_HANG,
  new THREE.Vector3(0, -1, 0),
);
const LINE_PARENT_P = new THREE.Vector3();
const LINE_PARENT_Q = new THREE.Quaternion();
const LINE_PARENT_S = new THREE.Vector3();
const LINE_TIP = new THREE.Vector3();

/** The float on the line: what a line let out to the water sets on it. */
const LINE_FLOAT = 'fishing_rod_floater';
/** What rides down the line, which keeps its own shape however far the
 * line is stretched. By name, not "all children": if the loader ever
 * splits the line node's own mesh into a child primitive, a blanket
 * counter-scale would catch it and cancel the stretch. */
const LINE_TACKLE = [LINE_FLOAT, 'fishing_rod_hook'] as const;

/**
 * Stretch the line node `k` times its authored length, the float and hook
 * counter-scaled so they ride down it at their own size.
 *
 * Set outright, not multiplied in: the pack authors all three nodes at unit
 * scale (fishing_rod.gltf gives them none), and updateRodLine calls this
 * every frame, where a relative stretch would compound.
 */
function stretchLine(line: THREE.Object3D, k: number): void {
  line.scale.y = k;
  for (const name of LINE_TACKLE) {
    const o = line.getObjectByName(name);
    if (o) o.scale.y = 1 / k;
  }
}

/**
 * Hang the fishing line plumb, against the pose the clip has just struck —
 * and, given the height of the water under it, long enough to reach it:
 * the float riding on `waterY`, the hook under it.
 *
 * Without `waterY` the line keeps its authored length (ROD_LINE_STRETCH),
 * which leaves the float short of the lake off any deck. How far short is
 * per-site — the planks' height over the water — so the reach can only be
 * worked out here, against the tip this frame posed. sceneSync asks for it
 * while a man fishes a hole in the ice, where a float hanging over the hole
 * is a line that never went into it.
 *
 * A rod is rigid and belongs to the fist: it rolls and swings with the
 * wrist, and that is right. A line does not — it answers to gravity and
 * nothing else. But the pack models the line as a rigid node hanging off
 * the rod's tip, so left alone it swings with the rod, and the correction
 * has to be re-derived from wherever the hand has ended up.
 *
 * This cannot be baked, which is the mistake it replaces. A constant
 * measured in the hand socket's frame is only true for the pose it was
 * measured at: correct to within 2.7 degrees across Fishing_Idle, and then
 * 56 degrees out on the walk back down the pier, 64 carrying, and 73 on a
 * plain idle — a line standing up out of the rod like a wire. The bound
 * looked safe only because it had been measured across one clip.
 *
 * Cheap enough to run unconditionally: one matrix off the parent and a
 * handful of copies, for the handful of men holding rods.
 */
export function updateRodLine(visual: CharacterVisual, waterY?: number): void {
  const line = visual.rodLine;
  const parent = line?.parent;
  if (!line || !parent) return;
  parent.updateWorldMatrix(true, false);
  parent.matrixWorld.decompose(LINE_PARENT_P, LINE_PARENT_Q, LINE_PARENT_S);
  line.quaternion.copy(LINE_PLUMB).premultiply(LINE_PARENT_Q.invert());
  let k = ROD_LINE_STRETCH;
  const float = line.getObjectByName(LINE_FLOAT);
  if (waterY !== undefined && float) {
    const tipY = LINE_TIP.copy(line.position).applyMatrix4(
      parent.matrixWorld,
    ).y;
    // Hung plumb, the line's own axis is the world's vertical, so the float
    // drops its authored depth down the line per unit of stretch, through
    // the hand's scale (uniform: every scale on the way down is a scalar).
    const perUnit = -float.position.y * LINE_PARENT_S.y;
    if (perUnit > 0 && tipY > waterY) k = (tipY - waterY) / perUnit;
  }
  stretchLine(line, k);
}

/** How far down its own haft a tool is gripped, world units. Exported so
 * the model lab's live knobs re-derive the slide from the same number
 * rather than a copy of it. */
export const GRIP_SLIDE = 0.14;

/**
 * How a tool sits in the fist. `x` tips its head out in front, `z` drops
 * the head towards the ground, and `y` rolls the tool about its own haft
 * — which way the head faces once the other two have aimed the haft.
 *
 * The three are applied in that order (Euler XZY), so the haft roll rides
 * INSIDE the aim: a tool can be turned about its own shaft without moving
 * the shaft, and the grip slide below still runs down the haft the tool
 * ends up on.
 */
interface Hold {
  x: number;
  y: number;
  z: number;
}

/**
 * Relaxed grip: mid-haft, head tipped out and a touch forward. Tools sat
 * grip-at-end pointing straight down the idle arm, which parked the spade
 * blade at the ankle and read as dropped rather than held; these angles
 * were tuned live in the fitting room and still swing true in the work
 * loops.
 */
const RELAXED: Hold = {x: 0.35, y: 0, z: -0.55};

function gripPose<T extends THREE.Object3D>(tool: T, hold: Hold = RELAXED): T {
  tool.rotation.order = 'XZY';
  tool.rotation.set(hold.x, hold.y, hold.z);
  // The slide has to run down the tool's OWN haft. `position` lands in
  // the hand's frame and is applied after the rotation, so the bare
  // (0, -GRIP_SLIDE, 0) this used to be carried the haft sideways out of
  // the fist as much as down it: every hand tool in the game hung a haft's
  // width — 0.08 world, three times the shaft's own radius — clear of the
  // hand that was supposed to be gripping it, the fist closed on air
  // beside the wood. Rotated into the pose, the slide moves the grip
  // along the haft and nothing else, and the haft runs through the fist.
  tool.position.set(0, -GRIP_SLIDE, 0).applyEuler(tool.rotation);
  return tool;
}

/** How long a clip change takes to blend, seconds — playAnimation's
 * crossfade, and the time a two-hold tool takes to change hands with it. */
const CROSSFADE = 0.16;

/** A carried tool that is held one way and worked another. */
interface GripRig {
  tool: THREE.Object3D;
  /** The clip the `work` hold is for. */
  clip: AnimKey;
  rest: Hold;
  work: Hold;
  /** Where the tool sits between the two right now, 0 = rest, 1 = work. */
  t: number;
  /** The free arm, and the spot on the tool its hand belongs on while the
   * work clip plays. Both null on a rig without the bones or a tool with
   * no second grip — then the free hand is left to the clip. */
  free: ArmChain | null;
  grasp: THREE.Object3D | null;
  /** That hand's own prop socket — the bore a tool would be laid down if
   * this hand were carrying one. Turning it onto the haft is what closes
   * the fist around the shaft instead of across it. */
  slot: THREE.Object3D | null;
}

const GRASP_TARGET = new THREE.Vector3();
const GRASP_HAND = new THREE.Vector3();
const GRASP_AXIS = new THREE.Vector3();
const GRASP_BORE = new THREE.Vector3();
const GRASP_ROT = new THREE.Matrix4();
const GRASP_TURN = new THREE.Quaternion();
const GRASP_WANT = new THREE.Quaternion();
const GRASP_PQ = new THREE.Quaternion();
const GRASP_PQI = new THREE.Quaternion();
const GRASP_STILL = new THREE.Quaternion();

/** CCD rounds for the free hand. The clip starts it a hand's width off the
 * haft (0.08 world at the worst frame of the stroke); 2 rounds leave a
 * fifth of that still showing, 6 leave under a tenth, and past that the
 * curve is flat. */
const GRASP_ROUNDS = 6;

/**
 * Per frame, after the mixer: settle a two-hold tool into the hold its
 * clip wants, and put the free hand on it.
 *
 * **The hold.** Snapping between the two at the clip change put a visible
 * flick in the scythe at the top of every stroke and again at the end of
 * it — the man re-gripping in one frame, a lane at a time, all over the
 * field. Easing over the crossfade the clips themselves blend across hides
 * the change inside the change of stroke.
 *
 * **The free hand.** Melee_2H_Attack_Slice was authored two-handed around
 * a sword's hilt, so the left hand travels a hand's width off the snath
 * for the whole stroke: measured against the haft it misses by 0.03 to
 * 0.08 world units, which at village zoom is a man swinging a scythe with
 * one fist closed on nothing. The clip is right about WHERE along the
 * shaft the hand wants to be (it tracks two thirds of the way up it, the
 * mower's leading hand) and wrong only about the last finger's width, so
 * the fix is a nudge, not a new pose: CCD the arm at a fixed spot on the
 * snath, from the clip's own frame, which moves the hand and leaves the
 * shoulder and the elbow's bend where the animator put them.
 *
 * The reach is weighted by the same `t` the hold eases on, so it fades in
 * with the stroke and is skipped outright at rest — the walk and the idle
 * keep the clip's own arm, untouched.
 */
export function updateGrip(visual: CharacterVisual, dt: number): void {
  const grip = visual.grip;
  if (!grip) return;
  // Nothing is held when the tool is not in the hand: setWorkTool hides it
  // for a stowed tool (hands full of goods) or one swapped out for another
  // kind of work, and it does that in the same frame the clip changes —
  // while this blend still has its 0.16s to run. Reaching the arm at a
  // scythe nobody can see is a hand closing on thin air, so an empty hand
  // gives the arm straight back to the clip.
  const held = grip.tool.visible;
  const want = held && visual.current === grip.clip ? 1 : 0;
  if (grip.t !== want) {
    const step = dt / CROSSFADE;
    grip.t =
      want > grip.t
        ? Math.min(want, grip.t + step)
        : Math.max(want, grip.t - step);
    const t = grip.t;
    const mix = (a: number, b: number) => a + (b - a) * t;
    gripPose(grip.tool, {
      x: mix(grip.rest.x, grip.work.x),
      y: mix(grip.rest.y, grip.work.y),
      z: mix(grip.rest.z, grip.work.z),
    });
  }
  // The hold has to be settled before the grasp reads the tool: the spot
  // on the snath rides the very rotation eased above. `held` again and not
  // just `t`, because the hold goes on easing out of a hidden tool (which
  // costs nothing — it is not drawn) while the arm must let go at once.
  if (!held || grip.t <= 0 || !grip.free || !grip.grasp) return;
  grip.grasp.updateWorldMatrix(true, false);
  grip.free.hand.updateWorldMatrix(true, false);
  grip.grasp.getWorldPosition(GRASP_TARGET);
  grip.free.hand.getWorldPosition(GRASP_HAND);
  ikReach(grip.free, GRASP_TARGET.lerp(GRASP_HAND, 1 - grip.t), GRASP_ROUNDS);
  if (!grip.slot) return;
  // Then turn the fist so what it is holding runs through it. The reach
  // alone put the hand on the grip but left the bore crossing it by up to
  // 65 degrees — the peg went through the side of the fist, which at a
  // close zoom reads as a hand resting against it rather than holding it.
  // The turn is about the hand bone alone, whose own origin is what the
  // reach just placed, so the hand rotates and does not move.
  grip.slot.updateWorldMatrix(true, false);
  GRASP_AXIS.set(0, 1, 0)
    .applyMatrix4(GRASP_ROT.extractRotation(grip.grasp.matrixWorld))
    .normalize();
  GRASP_BORE.set(0, 1, 0)
    .applyMatrix4(GRASP_ROT.extractRotation(grip.slot.matrixWorld))
    .normalize();
  // A shaft has no near end and no far one as far as a fist is concerned,
  // so take whichever way round is the shorter turn — the other is the
  // same grip with the wrist put through half a revolution.
  if (GRASP_BORE.dot(GRASP_AXIS) < 0) GRASP_AXIS.negate();
  GRASP_WANT.setFromUnitVectors(GRASP_BORE, GRASP_AXIS);
  GRASP_TURN.slerpQuaternions(GRASP_STILL, GRASP_WANT, grip.t);
  const hand = grip.free.hand;
  hand.parent!.getWorldQuaternion(GRASP_PQ);
  GRASP_PQI.copy(GRASP_PQ).invert();
  hand.quaternion
    .premultiply(GRASP_PQ)
    .premultiply(GRASP_TURN)
    .premultiply(GRASP_PQI);
}

/**
 * A pack tool sized into the procedural props' frame: grip at the origin,
 * handle up +Y, and `height` world units tall — the same over-half-a-body
 * exaggeration the hand-built ones wear, so a swap changes the silhouette
 * and nothing else. Falls back to the procedural build until the pack is
 * in (or if a file ever goes missing).
 */
function packToolProp(
  prop: string,
  height: number,
  fallback: () => THREE.Group,
): THREE.Group {
  const src = kkAssets?.props.get(prop);
  if (!src) return fallback();
  const tool = src.clone();
  const bb = new THREE.Box3().setFromObject(tool);
  const h = Math.max(bb.max.y - bb.min.y, 1e-6);
  const g = new THREE.Group();
  g.scale.setScalar(height / h);
  g.add(tool);
  return g;
}

/** Name of the empty a tool hangs where its second hand goes. */
const GRASP_NODE = 'grasp';

/**
 * The pack scythe. Its origin sits mid-haft rather than at the butt, so
 * the pose's own slide alone grips it three fifths of the way up —
 * head-heavy, the snath trailing as a counterweight; the inner offset
 * pushes the tool back out along the snath until the fist is on the
 * middle wrapping.
 *
 * Which way round it faces is the hold's business, not the prop's
 * (SCYTHE_CARRY, SCYTHE_MOW): the haft roll belongs on the same rotation
 * as the aim so that the two can be crossfaded as one, and rolling here
 * instead is the same matrix anyway — the slide down the snath is along
 * the roll's own axis.
 */
function packScytheProp(): THREE.Group {
  if (!kkAssets?.props.get('weapons/scythe')) return scytheProp();
  const inner = packToolProp('weapons/scythe', 0.8, scytheProp);
  // Slide the grip down the snath. A mower's hands go near the butt with
  // the blade out at the far end of the shaft; 0.10 held it a third of the
  // way up with the free hand a palm's width under the blade and a third
  // of the tool trailing uselessly behind the fists. 0.28 puts the right
  // fist 22% up from the butt and the free hand on the middle wrapping
  // itself — the grip the pack authored — with the blade out where the
  // leverage is.
  //
  // This was not available while one hold had to serve the carry and the
  // stroke both (the note this replaces found the tool buried to the
  // wrappings at 0.22). It is affordable now because the two holds are
  // separate: SCYTHE_MOW re-aims for the longer lever, and the carry
  // barely notices — the blade still rests on the grass at idle.
  inner.position.y = 0.28;
  // Where the free hand goes, in the pack file's own units (the model is a
  // child of `inner` at identity, so this frame is the file's). Its +Y is
  // the run the fist closes around — here the snath itself, the nib being
  // off (cutScytheNib). The height is not a taste call: the clip holds the
  // two fists about 0.47 apart down the shaft, so with the right one at
  // -0.37 (the slide above) the free one tracks -0.05 to 0.21 across the
  // stroke. 0.105 is the middle of that, and it lands on the wrapping.
  const grasp = new THREE.Object3D();
  grasp.name = GRASP_NODE;
  grasp.position.set(0, 0.105, 0);
  inner.add(grasp);
  const g = new THREE.Group();
  g.add(inner);
  return g;
}

/**
 * How the farmer carries his scythe between lanes: head tipped out, the
 * blade turned half a round off the pack's own +Y so the hook hangs under
 * the far end of the snath, and the roll that floats the head clear of the
 * turf. The pack file hooks the blade out to one side of the haft in the
 * haft's OWN plane (a reaper's scythe, not a mower's), so this hold reads
 * the way a scythe over the shoulder does and the blade rides low beside
 * him rather than curling past the hat.
 */
const SCYTHE_CARRY: Hold = {x: 0.35, y: Math.PI, z: -0.1};

/**
 * How he holds it to cut, which is not how he carries it. The blade is a
 * flat crescent lying in the snath's own plane, so the hold alone decides
 * whether it sweeps through the stalks or through the air above them —
 * and the carry hold swung it 39 degrees out of the plane of the stroke
 * with the edge 44 degrees off the way the blade was travelling. It read
 * as a man dragging a hook through the wheat sideways.
 *
 * Read off the clip rather than guessed: at the cut (the fast third of
 * Melee_2H_Attack_Slice, where the blade crosses his front) these angles
 * put the blade's own plane within 6 degrees of level and its edge within
 * 39 of the direction of travel, tip at a hand's height over the turf.
 * Measured with the model lab's `?rx=/?ry=/?rz=` knobs on `_farm.html`,
 * averaged over the three frames of the cut itself.
 *
 * The aim is flatter than it was because the grip moved down the snath
 * (packScytheProp): the blade swings further out from a fist nearer the
 * butt, so less drop is needed to lay it on the stalks. That costs the
 * edge some of its lead — 27 degrees off the travel at the old grip, 39
 * at this one — which is the price of a mower's leverage and cheap at it.
 *
 * No single hold does both jobs: every hold that lays the blade flat in
 * the stroke buries it, or stands it up past his face, on the walk out.
 * Hence the two, crossfaded by updateGrip on the same 0.16s the clips
 * blend over.
 */
const SCYTHE_MOW: Hold = {x: -0.3, y: Math.PI - 0.34, z: 0.03};

/** Work tools wanting a hold of their own; the rest take RELAXED. The
 * scythe's is the mowing one: this path only ever equips it for WORK.mow,
 * and a farmer — who carries his own — never reaches it (see setWorkTool's
 * `covered`). */
const WORK_TOOL_HOLD: Record<number, Hold> = {
  // Square in the slot, as the clips expect a pack tool, and along the line
  // the builder's fingers are modelled round (tools/blender/human.py).
  3: {x: 0, y: 0, z: 0}, // WORK.hammer
  8: SCYTHE_MOW, // WORK.mow
};

const WORK_TOOLS: Record<number, () => THREE.Group> = {
  // A carpenter's wooden mallet: the pack's hammer is a toy's block of iron.
  3: malletProp, // WORK.hammer
  2: () => packToolProp('tools/pickaxe', 0.58, pickaxeProp), // WORK.pickaxe
  4: spadeProp, // WORK.dig
  6: () => new THREE.Group(), // WORK.draw — bare hands on the well crank
  7: fishingPoleProp, // WORK.fish
  8: packScytheProp, // WORK.mow
  9: () => new THREE.Group(), // WORK.sow — the seed goes out of a bare fist
};

/** setWorkTool sentinel: hands are full (carrying goods) — no tool shows,
 * not even the profession's carried one. */
export const TOOL_STOWED = -1;

/**
 * Equip the right tool for a work animation: mallet for building and
 * smithing, pickaxe at the rock faces, spade in the fields. Kind 0 (or an
 * unmapped kind) restores the wardrobe's own prop. No-op for characters
 * without a tool anchor (the procedural fallback).
 */
export function setWorkTool(visual: CharacterVisual, workKind: number): void {
  if (!visual.toolCustom || visual.toolKind === workKind) return;
  visual.toolKind = workKind;
  visual.toolCustom.clear();
  // Dropped with the old tool; re-found below if the new one has a line.
  visual.rodLine = undefined;
  if (workKind === TOOL_STOWED) {
    if (visual.defaultTool) visual.defaultTool.visible = false;
    return;
  }
  const make = WORK_TOOLS[workKind];
  // A default tool that already matches the work keeps its place (the
  // farmer mows with the scythe he carries).
  const covered = make && visual.defaultTool?.userData.workKind === workKind;
  if (make && !covered) {
    // The pose lives on the holder, not the tool: the rod cancels these
    // very angles from inside itself (fishingPoleProp), so re-posing the
    // tool would undo its own fix-up.
    gripPose(visual.toolCustom, WORK_TOOL_HOLD[workKind]);
    visual.toolCustom.add(make());
    // By name rather than by work kind: the rod is the only prop with a
    // line, so finding one is what says there is one to hang.
    visual.rodLine =
      visual.toolCustom.getObjectByName('fishing_rod_line') ?? undefined;
    if (visual.defaultTool) visual.defaultTool.visible = false;
  } else if (visual.defaultTool) {
    const d = visual.defaultTool.userData;
    visual.defaultTool.visible = !d.workOnly || workKind === d.workKind;
  }
}

/** Workplace looks layered over the worker kind (profession byte). */
interface ProfLook {
  spec: KKSpec;
  /** Permanent carried tool + the WORK.* it already covers. */
  tool?: () => THREE.Group;
  toolWorkKind?: number;
  /** How that tool sits in the fist while it is merely carried. */
  grip?: Hold;
  /** A second hold, for the clip the tool is actually worked with: a
   * scythe is carried one way and swung another (see SCYTHE_MOW). Without
   * it the carried hold serves the work clip too — the pickaxe's does. */
  swing?: {clip: AnimKey; hold: Hold};
}

const PROF_LOOKS = new Map<number, ProfLook>([
  // Farmer: straw hat and rain cape, the long sickle in hand.
  [
    1,
    {
      spec: {model: 'farmer'},
      tool: packScytheProp,
      toolWorkKind: 8, // WORK.mow
      grip: SCYTHE_CARRY,
      swing: {clip: AnimKeyNs.mow, hold: SCYTHE_MOW},
    },
  ],
  // Miner: head towel, and the pickaxe over the shoulder.
  [
    2,
    {
      spec: {model: 'miner'},
      tool: () => packToolProp('tools/pickaxe', 0.58, pickaxeProp),
      toolWorkKind: 2, // WORK.pickaxe
    },
  ],
]);

/**
 * The tallest a drawn unit stands, in world units.
 *
 * TARGET_HEIGHT is what a body is normalized *to*, not what it ends up:
 * a spec may scale it again afterwards (the Barbarian's 1.18 puts him a
 * head over everyone). Anything that needs a bound on how tall a man can
 * be — the x-ray occlusion sweep, which must never under-report — takes
 * this rather than TARGET_HEIGHT. Both spec tables are read, so a scale
 * added to either is covered without anyone remembering this line.
 */
export const TALLEST_UNIT =
  TARGET_HEIGHT *
  Math.max(
    1,
    ...[...KK_SPECS.values(), ...[...PROF_LOOKS.values()].map(l => l.spec)].map(
      spec => spec.scale ?? 1,
    ),
  );

function makeKayKitCharacter(
  kind: number,
  profession = 0,
  owner = 0,
): {group: THREE.Group; visual: CharacterVisual} | null {
  if (!kkAssets) return null;
  const look = kind === 2 ? PROF_LOOKS.get(profession) : undefined;
  const spec = look?.spec ?? KK_SPECS.get(kind) ?? KK_SPECS.get(1)!;
  const char = kkAssets.rig;
  const model = kkAssets.models.get(spec.model);
  if (!model) return null;
  const root = skeletonClone(char.scene);

  // The seat's colour goes into cloth and lacing. Brigands fly nobody's.
  const detail = wearModel(root, model, factionTint(owner));

  // GLTFLoader sanitizes node names ('handslot.r' loads as 'handslotr'),
  // so look up both spellings.
  const boneOf = (bone: string): THREE.Object3D | undefined =>
    root.getObjectByName(bone) ??
    root.getObjectByName(bone.replace(/[^\w-]/g, ''));

  // Pack props are authored for the rig's handslot bones — identity drop-in.
  const slot = (
    bone: string,
    file: string | undefined,
    offset?: [number, number, number],
    rot?: [number, number, number],
  ) => {
    if (!file) return;
    const prop = kkAssets!.props.get(file);
    const anchor = boneOf(bone);
    if (!prop || !anchor) {
      console.warn(
        `[characters] slot miss: prop=${file}:${!!prop} bone=${bone}:${!!anchor}`,
      );
      return;
    }
    const inst = prop.clone();
    inst.scale.multiplyScalar(PACK_PROP_SCALE[file] ?? 1);
    if (offset) inst.position.set(...offset);
    if (rot) inst.rotation.set(...rot);
    anchor.add(inst);
    return {inst, anchor};
  };
  const rightHand = slot('handslot.r', spec.right, undefined, spec.rightRot);
  if (rightHand && spec.rightWorkKind !== undefined) {
    rightHand.inst.userData.workKind = spec.rightWorkKind;
    rightHand.inst.userData.workOnly = true;
    rightHand.inst.visible = false;
  }
  /** A model's own weapon, authored in the pack props' frame, so it drops
   * into the handslot at identity like any of them. */
  const wield = (
    bone: string,
    from: ModelName,
    rot?: [number, number, number],
  ): THREE.Object3D | undefined => {
    const weapon = kkAssets!.models.get(from)?.weapon;
    const anchor = boneOf(bone);
    if (!weapon || !anchor) return undefined;
    const inst = weapon.clone();
    if (rot) inst.rotation.set(...rot);
    anchor.add(inst);
    return inst;
  };
  const builtWeapon = spec.arms ? wield('handslot.r', spec.arms) : undefined;
  const yumi = spec.bow ? wield('handslot.l', 'yumi', BOW_ROT) : undefined;

  const s = char.scale * (spec.scale ?? 1);

  // The archer's bow gets a live string and an arrow to nock on it.
  const bow = yumi ? rigBow(yumi, boneOf('handslot.r'), s) : undefined;

  // --- Gait paced by ground speed ----------------------------------------
  // The sim slides this unit at a fixed tiles/sec; the clips were authored
  // for a rig covering ground at their own rate, which scales with the
  // body (a shorter serf takes shorter strides). Left at that rate the
  // feet skate — visibly so since TARGET_HEIGHT came down — so each gait
  // plays at sim speed / natural speed, held inside GAIT_RATE's band.
  // The clip itself stays a wardrobe choice: soldiers jog, everyone else
  // walks. Fully honest pacing was tried — a serf's 1.8 tiles/sec is two
  // body-heights a second, properly a run — and a village of serfs on the
  // run clip read as a village fleeing a fire. So villagers keep the walk
  // at a capped hustle, and the glide left over is accepted as the same
  // RTS stylization that oversizes them in the first place.
  // The base kind speed only seeds the rate — the real thing also wears
  // road/trail multipliers and the serfSpeed tech, so sceneSync keeps
  // re-feeding the speed it observes (setGaitSpeed).
  const simSpeed = KIND_SPEED.get(kind) ?? UNIT_DEFS[UnitTypeId.worker].speed;
  const walkNat = kkAssets.gaitSpeeds.walk * s;
  const jogNat = kkAssets.gaitSpeeds.jog * s;
  const gait: Gait = spec.jog ? GaitNs.jog : GaitNs.walk;

  // Carried goods anchor: on the chest bone (so loads bob and sway with
  // the gait), counter-scaled back to world units, held out in front at
  // arms' reach — same bone-space frame the quiver back-attach uses.
  let carryAnchor: THREE.Group | undefined;
  const chest = root.getObjectByName('chest');
  if (chest) {
    carryAnchor = new THREE.Group();
    carryAnchor.scale.setScalar(PROP_GROWTH / s);
    carryAnchor.position.set(0, 0.02, 0.22);
    chest.add(carryAnchor);
  }

  // Work-tool anchor in the right hand, counter-scaled to world units so
  // the procedural mallet/pickaxe/spade drop in at their authored size.
  let toolAnchor: THREE.Group | undefined;
  let toolCustom: THREE.Group | undefined;
  let proceduralTool: THREE.Object3D | undefined;
  let grip: GripRig | undefined;
  const hand = boneOf('handslot.r');
  if (hand) {
    toolAnchor = new THREE.Group();
    toolAnchor.scale.setScalar((TOOL_SCALE * PROP_GROWTH) / s);
    hand.add(toolAnchor);
    toolCustom = gripPose(new THREE.Group());
    toolAnchor.add(toolCustom);
    if (look?.tool) {
      // The profession's own tool: carried at rest like a soldier carries
      // a sword, worked with on site, and stowed only while the hands are
      // full of goods (TOOL_STOWED).
      const rest = look.grip ?? RELAXED;
      proceduralTool = gripPose(look.tool(), rest);
      proceduralTool.userData.workKind = look.toolWorkKind ?? 0;
      toolAnchor.add(proceduralTool);
      if (look.swing) {
        grip = {
          tool: proceduralTool,
          clip: look.swing.clip,
          rest,
          work: look.swing.hold,
          t: 0,
          // The off hand goes on the tool only if the tool says where and
          // the rig has an arm to put there; either missing is simply a
          // one-handed swing, which is what every other tool does.
          free: findArm(root, 'l'),
          grasp: proceduralTool.getObjectByName(GRASP_NODE) ?? null,
          slot: boneOf('handslot.l') ?? null,
        };
      }
    }
  }

  const inner = new THREE.Group();
  inner.position.y = char.footY * s;
  inner.scale.setScalar(s);
  inner.add(root);
  const group = new THREE.Group();
  group.add(inner);

  const mixer = new THREE.AnimationMixer(root);
  const actions = new Map<AnimKey, THREE.AnimationAction>();
  for (const key of ANIM_KEYS) {
    let name =
      key === AnimKeyNs.attack && spec.attackClip
        ? spec.attackClip
        : KK_CLIP_NAMES[key];
    // A jogging carrier gets the run-legged carry composite.
    if (
      key === AnimKeyNs.carry &&
      gait === GaitNs.jog &&
      kkAssets.clips.has('Carry_Jog')
    )
      name = 'Carry_Jog';
    const clip =
      (spec.bow && kkAssets.clips.get(name + BOW_CARRY)) ||
      kkAssets.clips.get(name);
    if (!clip) continue;
    const action = mixer.clipAction(clip);
    if (key === AnimKeyNs.death) {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true; // hold the final crumpled pose
    }
    actions.set(key, action);
  }

  const visual: CharacterVisual = {
    mixer,
    actions,
    current: null,
    gait,
    gaitNat: {walk: walkNat, jog: jogNat},
    gaitSpeed: 0,
    ranged: spec.ranged ?? false,
    carryAnchor,
    toolAnchor,
    toolCustom,
    defaultTool: proceduralTool ?? rightHand?.inst ?? builtWeapon,
    toolKind: 0,
    grip,
    bow,
    detail,
  };
  setGaitSpeed(visual, simSpeed);
  return {group, visual};
}

/**
 * The clip a gait plays. Gait and AnimKey are separate enums whose numbers
 * collide (GaitNs.walk === AnimKeyNs.idle, GaitNs.jog === AnimKeyNs.walk),
 * so a gait must never be handed to playAnimation raw — when the members
 * were strings the two unions overlapped and 'walk' was both, which is
 * exactly how every walking serf came to play the idle clip.
 */
export function gaitAnimKey(gait: Gait): AnimKey {
  return gait === GaitNs.jog ? AnimKeyNs.jog : AnimKeyNs.walk;
}

/**
 * Playback-rate band per gait. The walk's cap is the one knob for how much
 * hustle a villager shows: a serf's true speed ratio is ~6x, so his walk
 * rides this cap flat-out and everything above it is the accepted glide.
 * Tuned by eye: 1.5x read as everyone hurrying somewhere; 1.3x is a
 * purposeful working walk (past ~2x the legs read as comedy). The jog
 * band is wide enough that soldiers track their true speed — 1.2x to 1.8x
 * across kinds — before a leg-blur cap.
 */
const GAIT_RATE: Record<Gait, {lo: number; hi: number}> = {
  [GaitNs.walk]: {lo: 0.85, hi: 1.3},
  [GaitNs.jog]: {lo: 0.8, hi: 1.8},
};

/**
 * Pace the gaits for a body covering `speed` world units/sec: each clip
 * plays at speed / its natural ground speed, held inside GAIT_RATE (see
 * the gait pacing note in makeKayKitCharacter). Seeded there with the
 * kind's base sim speed; sceneSync re-feeds the speed it actually observes
 * between publishes, which is where roads, trails and the serfSpeed tech
 * show up. Deadbanded so steady cruising writes nothing; playAnimation's
 * reset() leaves timeScale alone, so rates survive clip switches.
 */
export function setGaitSpeed(visual: CharacterVisual, speed: number): void {
  if (Math.abs(speed - visual.gaitSpeed) < visual.gaitSpeed * 0.02) return;
  visual.gaitSpeed = speed;
  const set = (key: AnimKey, g: Gait, nat: number): void => {
    const action = visual.actions.get(key);
    if (!action) return;
    const band = GAIT_RATE[g];
    action.timeScale = nat > 0 ? clamp(speed / nat, band.lo, band.hi) : 1;
  };
  set(AnimKeyNs.walk, GaitNs.walk, visual.gaitNat.walk);
  set(AnimKeyNs.jog, GaitNs.jog, visual.gaitNat.jog);
  set(
    AnimKeyNs.carry,
    visual.gait,
    visual.gait === GaitNs.jog ? visual.gaitNat.jog : visual.gaitNat.walk,
  );
}

/**
 * Load the character + animation library once. Resolves false (and the
 * renderer falls back to procedural people) if the assets can't load.
 */
let charLoading: Promise<boolean> | null = null;

/**
 * Fetch and prepare the character pack, once per page — the wardrobe, a
 * match and the field guide all ask for it, and rebuilding the rig cache
 * under a screen already using it re-fetches ~7 MB for nothing. A failure
 * is not cached, so the next screen to ask retries.
 */
export function loadCharacterAssets(): Promise<boolean> {
  charLoading ??= loadKayKitCharacters().then(
    ok => {
      if (!ok) charLoading = null;
      return ok;
    },
    (err: unknown) => {
      charLoading = null;
      throw err;
    },
  );
  return charLoading;
}

export function charactersReady(): boolean {
  return kkAssets !== null;
}

/** A boot sole's ground measurements, in world units. */
export interface Sole {
  width: number;
  length: number;
  /** How far the foot stands off the body's centerline — the natural
   * straddle of a walker's two feet about their line of march. */
  offset: number;
}

/**
 * A villager's sandal print, in world units: the sole japanFigures.ts
 * models, and the stance of the hips above it. Null until the characters
 * load, like everything else measured off them.
 */
export function serfSole(): Sole | null {
  if (!kkAssets) return null;
  const s = kkAssets.rig.scale;
  return {width: 0.12 * s, length: 0.29 * s, offset: 0.115 * s};
}

/**
 * A dressed, animated character for one unit. Returns null until assets
 * are loaded (callers fall back to the procedural person).
 */
export function makeCharacter(
  kind: number,
  profession = 0,
  owner = 0,
): {group: THREE.Group; visual: CharacterVisual} | null {
  return makeKayKitCharacter(kind, profession, owner);
}

/** Crossfade to the clip for this key; no-op when already playing it. */
export function playAnimation(
  visual: CharacterVisual,
  key: AnimKey,
  offset: number,
): void {
  if (visual.current === key) return;
  const next = visual.actions.get(key) ?? visual.actions.get(AnimKeyNs.idle);
  if (!next) return;
  const prev =
    visual.current !== null ? visual.actions.get(visual.current) : undefined;
  next.reset();
  // Desync the crowd: start loops at a per-unit offset.
  next.time = offset * next.getClip().duration;
  next.play();
  if (prev && prev !== next) {
    prev.crossFadeTo(next, CROSSFADE, false);
  } else if (!prev) {
    // No known predecessor: `current` was nulled by the off-screen cull,
    // and the unit's state may have changed while nobody was sampling its
    // mixer. Whatever was playing at the cull is still enabled at full
    // weight — a fade only ever reaches the clip recorded in `current` —
    // so without this sweep a soldier whose fight ended off-screen came
    // back blending the attack loop into idle, hacking at thin air for
    // the rest of his life. Stopping (not fading) is safe: the pop this
    // hides happens on the unit's first frame back on screen, where a
    // restart already reads as intended (see the cull note in sceneSync).
    for (const action of visual.actions.values()) {
      if (action !== next) action.stop();
    }
  }
  visual.current = key;
}

/** Every animation key, in id order — what the clip loader walks. */
export const ANIM_KEYS: readonly AnimKey[] = [
  AnimKeyNs.idle,
  AnimKeyNs.walk,
  AnimKeyNs.jog,
  AnimKeyNs.attack,
  AnimKeyNs.shoot,
  AnimKeyNs.throwing,
  AnimKeyNs.work,
  AnimKeyNs.pickaxe,
  AnimKeyNs.hammer,
  AnimKeyNs.dig,
  AnimKeyNs.tend,
  AnimKeyNs.draw,
  AnimKeyNs.fish,
  AnimKeyNs.carry,
  AnimKeyNs.carryIdle,
  AnimKeyNs.death,
  AnimKeyNs.mow,
];
