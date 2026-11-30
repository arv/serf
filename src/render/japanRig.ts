import * as THREE from 'three';
import {clone as skeletonClone} from 'three/addons/utils/SkeletonUtils.js';

/**
 * The pack's skeleton and animation library, re-fitted to an adult.
 *
 * Only these are the pack's. Its characters are toys by construction (huge
 * heads, barrel limbs), so every body drawn on this rig is ours, modelled
 * in Blender (japanModels.ts). The skeleton is re-posed a little over seven
 * heads tall; the clips key rotations, so they carry over. tools/blender
 * reads the table below, so the models are built round the same joints.
 */

/** Head to heel, in rig units: what a body is normalized by, so that a hat
 * or a helmet crest does not shrink the one wearing it. */
export const RIG_HEIGHT = 2.08;

/**
 * Where each bone sits on its parent once re-proportioned, as a length
 * along the offset the pack authored (a number) or as an outright offset
 * for the bones whose parents are axis-aligned.
 */
const BONES: Record<string, number | [number, number, number]> = {
  'hips': [0, 1.04, 0],
  'spine': [0, 0.14, 0],
  'chest': [0, 0.26, 0],
  'head': [0, 0.34, 0],
  'upperleg.l': [0.115, 0.04, 0],
  'upperleg.r': [-0.115, 0.04, 0],
  'upperarm.l': [0.235, 0.22, 0],
  'upperarm.r': [-0.235, 0.22, 0],
  'lowerleg.l': 0.5,
  'lowerleg.r': 0.5,
  'foot.l': 0.48,
  'foot.r': 0.48,
  'toes.l': 0.15,
  'toes.r': 0.15,
  'lowerarm.l': 0.34,
  'lowerarm.r': 0.34,
  'wrist.l': 0.29,
  'wrist.r': 0.29,
  // The clips bend the wrist at `hand`, never at `wrist`, so it pivots at
  // the joint; the slot's offset puts the weapon where it always sat.
  'hand.l': 0.016,
  'hand.r': 0.016,
  'handslot.l': [0, 0.103, -0.0412],
  'handslot.r': [0, 0.103, -0.0412],
};
const PACK_HIPS = 0.406;
const HIPS = 1.04;
/** The lowest the hips go: half a clothed body's depth off the ground. */
const LYING_HIPS = 0.2;

const bare = (name: string): string => name.replace(/[^\w-]/g, '');

function boneNamed(
  root: THREE.Object3D,
  name: string,
): THREE.Object3D | undefined {
  return root.getObjectByName(name) ?? root.getObjectByName(bare(name));
}

/** Re-proportion the freshly loaded rig. */
export function reproportion(scene: THREE.Object3D): void {
  for (const [name, to] of Object.entries(BONES)) {
    const bone = boneNamed(scene, name);
    if (!bone) continue;
    if (typeof to === 'number') bone.position.setLength(to);
    else bone.position.set(...to);
  }
}

/**
 * Fit a library clip to the new proportions. The clips key every bone's
 * scale and position, which would put the toy skeleton back on the first
 * frame; only the hips (and the root) really move, and the hips ride higher
 * now. The rise fades out near the ground so the fallen still lie on it.
 */
export function refitClip(clip: THREE.AnimationClip): void {
  clip.tracks = clip.tracks.filter(
    t =>
      !t.name.endsWith('.scale') &&
      (!t.name.endsWith('.position') || /^(hips|root)\./.test(t.name)),
  );
  for (const t of clip.tracks) {
    if (t.name !== 'hips.position') continue;
    const values = Float32Array.from(t.values);
    for (let i = 1; i < values.length; i += 3) {
      const y = values[i]!;
      const up = THREE.MathUtils.smoothstep(y, 0.1, PACK_HIPS);
      values[i] = Math.max(LYING_HIPS, y + (HIPS - PACK_HIPS) * up);
    }
    t.values = values;
  }
}

/** How much of an arm's side-to-side sway survives being drawn in. */
const SWING_KEPT = 0.35;

/**
 * The relaxed clips and how far each should hold the upper arm and the
 * forearm out from the body, in degrees. They were drawn for the pack's
 * barrel-bodied toys, which hold their arms some 40 degrees out to clear
 * themselves: on a man it reads as hugging something very large.
 */
export const RELAXED_ARMS: readonly [string, number, number][] = [
  ['Idle_A', 11, 9],
  ['Walking_A', 12, 7],
  ['Running_A', 16, 6],
];

/**
 * How far off straight ahead the front of anything in a fist points, above
 * zero being outward. The clips aim it well out, which with the fist drawn
 * in beside the hip ran a spear's butt through the body behind; straight in
 * front of the fist is a flared skirt, which this clears.
 */
const HAFT_LEAN = 0.12;

/**
 * Draw a clip's arms in toward the body, in place. Each key of the upper
 * arm, then of the forearm, is swung toward the midline until the clip's
 * average stands `upper` or `fore` degrees out, damping the sway about
 * that average. Forward and back movement is untouched. The hand then
 * turns to keep whatever it holds clear of the body.
 */
export function relaxArms(
  rig: THREE.Object3D,
  clip: THREE.AnimationClip,
  upper: number,
  fore: number,
): void {
  const scene = skeletonClone(rig);
  const chest = boneNamed(scene, 'chest');
  if (!chest) return;
  const frame = () => chest.getWorldQuaternion(new THREE.Quaternion());
  /** A world direction as the chest sees it: x is to the body's left. */
  const fromChest = (v: THREE.Vector3) => v.applyQuaternion(frame().invert());
  /** A turn between two of the chest's directions, in the world's frame. */
  const turnInChest = (from: THREE.Vector3, to: THREE.Vector3) =>
    frame()
      .multiply(new THREE.Quaternion().setFromUnitVectors(from, to))
      .multiply(frame().invert());
  /** `along`, leaning `lean` radians out, heading otherwise unchanged. */
  const leaning = (along: THREE.Vector3, lean: number, outward: number) => {
    const to = new THREE.Vector3(0, along.y, along.z)
      .normalize()
      .multiplyScalar(Math.cos(lean));
    to.x = outward * Math.sin(lean);
    return to;
  };
  for (const [side, outward] of [
    ['l', 1],
    ['r', -1],
  ] as const) {
    for (const [name, child, target] of [
      [`upperarm.${side}`, `lowerarm.${side}`, upper],
      [`lowerarm.${side}`, `hand.${side}`, fore],
    ] as const) {
      const bone = boneNamed(scene, name);
      const end = boneNamed(scene, child);
      if (!bone || !end) continue;
      turnKeys(
        scene,
        clip,
        name,
        bone,
        () => {
          const along = fromChest(
            end
              .getWorldPosition(new THREE.Vector3())
              .sub(bone.getWorldPosition(new THREE.Vector3())),
          ).normalize();
          const out = THREE.MathUtils.clamp(outward * along.x, -1, 1);
          return {along, lean: Math.asin(out)};
        },
        ({along, lean}, keys) => {
          const mean = keys.reduce((sum, k) => sum + k.lean, 0) / keys.length;
          const wanted =
            THREE.MathUtils.degToRad(target) + (lean - mean) * SWING_KEPT;
          return turnInChest(along, leaning(along, wanted, outward));
        },
      );
    }
    const hand = boneNamed(scene, `hand.${side}`);
    const slot = boneNamed(scene, `handslot.${side}`);
    if (!hand || !slot) continue;
    turnKeys(
      scene,
      clip,
      `hand.${side}`,
      hand,
      // A weapon runs up its slot's y.
      () =>
        fromChest(
          new THREE.Vector3(0, 1, 0).applyQuaternion(
            slot.getWorldQuaternion(new THREE.Quaternion()),
          ),
        ),
      along =>
        turnInChest(along, leaning(along, Math.asin(HAFT_LEAN), outward)),
    );
  }
}

/** A carried bow's slope: below zero, the leading limb is the low one. */
const BOW_SLOPE = -0.2;

/**
 * A copy of a relaxed clip for an archer, the bow carried at the side with
 * its limbs fore and aft. A bow runs along its slot's z, which these clips
 * hold across the body, so one limb would pass through it.
 */
export function trailBow(
  rig: THREE.Object3D,
  clip: THREE.AnimationClip,
): THREE.AnimationClip {
  const copy = clip.clone();
  const scene = skeletonClone(rig);
  const chest = boneNamed(scene, 'chest');
  const hand = boneNamed(scene, 'hand.l');
  const slot = boneNamed(scene, 'handslot.l');
  if (!chest || !hand || !slot) return copy;
  const frame = () => chest.getWorldQuaternion(new THREE.Quaternion());
  turnKeys(
    scene,
    copy,
    'hand.l',
    hand,
    () =>
      new THREE.Vector3(0, 0, 1)
        .applyQuaternion(slot.getWorldQuaternion(new THREE.Quaternion()))
        .applyQuaternion(frame().invert()),
    (along, keys) => {
      // One limb leads for the whole clip: whichever mostly led already.
      const way = Math.sign(keys.reduce((sum, k) => sum + k.z, 0)) || 1;
      const to = new THREE.Vector3(0, way * BOW_SLOPE, way).normalize();
      return frame()
        .multiply(new THREE.Quaternion().setFromUnitVectors(along, to))
        .multiply(frame().invert());
    },
  );
  return copy;
}

/** How high an ankle stands off the ground, in rig units. */
const ANKLE = 0.11;

/**
 * Keep a clip's feet out of the ground, in place: at every key where an
 * ankle would sink below its standing height, the shin swings up about the
 * knee, heading unchanged. The fall was drawn for the pack's stubby legs,
 * and folds a man's shins down through the floor.
 */
export function groundFeet(
  rig: THREE.Object3D,
  clip: THREE.AnimationClip,
): void {
  const scene = skeletonClone(rig);
  const at = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
  for (const side of ['l', 'r']) {
    const thigh = boneNamed(scene, `upperleg.${side}`);
    const shin = boneNamed(scene, `lowerleg.${side}`);
    const foot = boneNamed(scene, `foot.${side}`);
    if (!thigh || !shin || !foot) continue;
    turnKeys(
      scene,
      clip,
      `lowerleg.${side}`,
      shin,
      () => ({
        along: at(foot).sub(at(shin)),
        knee: at(shin).y,
        // Which way to lie, for a shin that points straight down.
        past: at(shin).sub(at(thigh)),
      }),
      ({along, knee, past}) => {
        if (knee + along.y >= ANKLE) return new THREE.Quaternion();
        const length = along.length();
        const drop = THREE.MathUtils.clamp(ANKLE - knee, -length, length);
        const level = new THREE.Vector3(along.x, 0, along.z);
        if (level.length() < length * 0.1) level.set(past.x, 0, past.z);
        level.normalize().multiplyScalar(Math.sqrt(length ** 2 - drop ** 2));
        return new THREE.Quaternion().setFromUnitVectors(
          along.clone().normalize(),
          level.setY(drop).normalize(),
        );
      },
    );
  }
}

/**
 * Rewrite one bone's rotation keys, in place. `read` is taken at every key
 * first, so `turn` can weigh one against them all; it returns the turn to
 * give that key, in the world's frame.
 */
function turnKeys<T>(
  scene: THREE.Object3D,
  clip: THREE.AnimationClip,
  name: string,
  bone: THREE.Object3D,
  read: () => T,
  turn: (at: T, all: readonly T[]) => THREE.Quaternion,
): void {
  const track = clip.tracks.find(
    t => bare(t.name) === bare(`${name}.quaternion`),
  );
  if (!track) return;
  const mixer = new THREE.AnimationMixer(scene);
  const action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  const pose = (time: number) => {
    action.time = time;
    mixer.update(0);
    scene.updateMatrixWorld(true);
    return read();
  };
  const keys = Array.from(track.times, pose);
  const values = Float32Array.from(track.values);
  keys.forEach((key, i) => {
    // Pose again: the turn is worked out against the live skeleton.
    pose(track.times[i]!);
    const world = turn(key, keys);
    // Into the frame of the bone's parent.
    const parent = bone.parent!.getWorldQuaternion(new THREE.Quaternion());
    parent
      .clone()
      .invert()
      .multiply(world)
      .multiply(parent)
      .multiply(bone.quaternion)
      .toArray(values, i * 4);
  });
  track.values = values;
  mixer.stopAllAction();
}
