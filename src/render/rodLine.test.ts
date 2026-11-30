import * as THREE from 'three';
import {describe, expect, it} from 'vitest';
import {
  type CharacterVisual,
  ROD_LINE_STRETCH,
  updateRodLine,
} from './characters';

/**
 * The fishing line hangs from the rod's tip, and the pack models it as a
 * rigid node — so it inherits every rotation the rod does and has to be
 * put back upright against whatever pose the clip struck.
 *
 * It used to be put back by a constant measured once, in the hand socket's
 * frame, off the Fishing_Idle pose. That is right for exactly one pose.
 * The fisherman does not drop the rod when he stops fishing — he paces the
 * deck and carries the catch to the hut still holding it, because
 * sceneSync only stows a tool for full hands — and on those clips the
 * constant was 56, 64 and 73 degrees out. The line stood up out of the rod
 * like a wire.
 *
 * So what is pinned here is the property, not a number: whatever the hand
 * is doing, the line ends up pointing at the ground.
 */

/** A line node under a parent turned `q`, plus the visual holding it. */
function rigged(q: THREE.Quaternion): {
  visual: CharacterVisual;
  line: THREE.Object3D;
} {
  // A stand-in for the rod's own hierarchy: an arm that the clip turns,
  // and the tip node the line hangs off.
  const arm = new THREE.Object3D();
  arm.quaternion.copy(q);
  const line = new THREE.Object3D();
  arm.add(line);
  const root = new THREE.Object3D();
  root.add(arm);
  root.updateMatrixWorld(true);
  return {visual: {rodLine: line} as CharacterVisual, line};
}

/** Which way the line's own hanging axis (its -y) ends up pointing. */
function hangsToward(line: THREE.Object3D): THREE.Vector3 {
  line.updateMatrixWorld(true);
  return new THREE.Vector3(0, -1, 0)
    .transformDirection(line.matrixWorld)
    .normalize();
}

const DOWN = new THREE.Vector3(0, -1, 0);

describe('updateRodLine', () => {
  it('hangs the line straight down whatever the hand is doing', () => {
    // A spread of poses standing in for the clips he holds the rod through
    // — fishing, walking, carrying — including ones that turn the tip past
    // the horizontal, which is where the baked constant failed worst.
    const poses: [name: string, euler: THREE.Euler][] = [
      ['neutral', new THREE.Euler(0, 0, 0)],
      ['fishing-ish', new THREE.Euler(0.66, 0, -0.55)],
      ['walking-ish', new THREE.Euler(-1.2, 0.9, 0.4)],
      ['carrying-ish', new THREE.Euler(1.1, -2.2, 1.3)],
      ['upside down', new THREE.Euler(Math.PI, 0, 0)],
    ];
    for (const [name, euler] of poses) {
      const q = new THREE.Quaternion().setFromEuler(euler);
      const {visual, line} = rigged(q);
      updateRodLine(visual);
      const lean = hangsToward(line).angleTo(DOWN);
      expect((lean * 180) / Math.PI, name).toBeLessThan(0.001);
    }
  });

  it('is unmoved by a yaw, which is what made the bug look bounded', () => {
    // Turning the man about the world's up axis genuinely does not disturb
    // plumb. That is why a constant looked sufficient — the reasoning was
    // right about yaw and silent about everything else.
    for (const yaw of [0, 1, 2, 3]) {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
      const {visual, line} = rigged(q);
      updateRodLine(visual);
      expect(hangsToward(line).angleTo(DOWN)).toBeLessThan(1e-6);
    }
  });

  it('does nothing when no rod is held', () => {
    const visual = {} as CharacterVisual;
    expect(() => updateRodLine(visual)).not.toThrow();
  });
});

/**
 * Let out to the water. The rod is a fixed length and the decks are not a
 * fixed height, so off most of them the float hangs short of the lake —
 * which through a hole in the ice reads as a line that never went in. Given
 * the water's height, the line is stretched until the float sits on it.
 */
describe('updateRodLine with the water under it', () => {
  /** The pack's rod at the game's scale, tip `tipY` up, the arm holding it
   * turned `q`: the line node with its float and hook where the asset puts
   * them (fishing_rod.gltf), in the line node's own units. */
  function tackled(
    q: THREE.Quaternion,
    tipY: number,
  ): {
    visual: CharacterVisual;
    line: THREE.Object3D;
    float: THREE.Object3D;
    hook: THREE.Object3D;
  } {
    const arm = new THREE.Object3D();
    arm.quaternion.copy(q);
    arm.position.y = tipY;
    arm.scale.setScalar(0.36);
    const line = new THREE.Object3D();
    line.name = 'fishing_rod_line';
    const float = new THREE.Object3D();
    float.name = 'fishing_rod_floater';
    float.position.y = -1.5714;
    const hook = new THREE.Object3D();
    hook.name = 'fishing_rod_hook';
    hook.position.y = -1.9414;
    line.add(float, hook);
    arm.add(line);
    const root = new THREE.Object3D();
    root.add(arm);
    root.updateMatrixWorld(true);
    return {visual: {rodLine: line} as CharacterVisual, line, float, hook};
  }

  const at = (o: THREE.Object3D): THREE.Vector3 =>
    o.getWorldPosition(new THREE.Vector3());
  /** How tall the node is drawn, against its own authored height. */
  const drawnScaleY = (o: THREE.Object3D): number =>
    o.getWorldScale(new THREE.Vector3()).y;

  const FISHING = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(0.66, 0, -0.55),
  );

  it('sets the float on the water, the hook under it, the line plumb', () => {
    for (const [tipY, water] of [
      [1.1, -0.3], // a low deck
      [1.6, -0.3], // a high one: the authored line would stop well short
    ] as const) {
      const {visual, line, float, hook} = tackled(FISHING, tipY);
      updateRodLine(visual, water);
      expect(at(float).y, `tip ${tipY}`).toBeCloseTo(water, 6);
      expect(at(hook).y).toBeLessThan(water);
      expect(hangsToward(line).angleTo(DOWN)).toBeLessThan(1e-6);
      // Straight under the tip.
      const tip = at(line);
      expect(Math.hypot(at(float).x - tip.x, at(float).z - tip.z)).toBeLessThan(
        1e-9,
      );
      // ...and the tackle is not stretched with the line.
      expect(drawnScaleY(float)).toBeCloseTo(0.36, 6);
      expect(drawnScaleY(hook)).toBeCloseTo(0.36, 6);
    }
  });

  it('holds still frame on frame, and goes back to its own length after', () => {
    const {visual, line, float} = tackled(FISHING, 1.3);
    updateRodLine(visual);
    const own = at(float).y;
    expect(line.scale.y).toBe(ROD_LINE_STRETCH);
    for (let f = 0; f < 5; f++) updateRodLine(visual, -0.3);
    expect(at(float).y).toBeCloseTo(-0.3, 6);
    // Out of the hole: the same rod as before he let it down.
    updateRodLine(visual);
    expect(line.scale.y).toBe(ROD_LINE_STRETCH);
    expect(at(float).y).toBeCloseTo(own, 6);
    expect(drawnScaleY(float)).toBeCloseTo(0.36, 6);
  });

  it('leaves the line alone with no water under the tip', () => {
    const {visual, line} = tackled(FISHING, 0.2);
    updateRodLine(visual, 0.5);
    expect(line.scale.y).toBe(ROD_LINE_STRETCH);
  });
});
