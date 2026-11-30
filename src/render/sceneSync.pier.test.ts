import * as THREE from 'three';
import {describe, expect, it, vi} from 'vitest';
import {
  ACTION,
  SAB_BYTES,
  SabReader,
  SabWriter,
  WORK,
  type UnitSnapshot,
} from '../protocol/sabLayout';
import {unitSnapshots} from '../protocol/snapshot.ts';
import {tileIdx} from '../shared/grid.ts';
import {BUILDING_DEFS} from '../sim/defs/buildings.ts';
import * as BuildingTypeId from '../sim/defs/buildingTypeIdEnum.ts';
import * as RecipeKind from '../sim/defs/recipeKindEnum.ts';
import {WATER_LEVEL} from '../sim/map';
import * as Terrain from '../sim/terrainEnum.ts';
import {bareWorld, staffBuilding} from '../sim/testUtils.ts';
import {tickWorld} from '../sim/tick.ts';
import {placeBuiltBuilding} from '../sim/world.ts';
import type {PierInfo} from './buildingSync';
import type {ViewBounds} from './cameraRig';
import {ROD_LINE_STRETCH} from './characters';
import type {HeightField} from './heightField';
import {DRILL_SECONDS, IceHoles} from './iceHoles';
import {PIER_SPOT_BACK} from './pierFit';
import type {OccluderBox} from './xrayOutline';

/** The rod tip over his feet in Fishing_Idle (the angler page reads 0.68
 * to 0.71). Hoisted, as the mock that reads it is. */
const {ROD_TIP_Y} = vi.hoisted(() => ({ROD_TIP_Y: 0.7}));

/**
 * The fisherman's trip along his deck. It is render-side — the sim parks
 * him on one adjacent tile for the whole twenty-second catch — so the
 * whole behaviour lives in update(), which normally needs the loaded GLB
 * wardrobe. Only the body is stubbed here: an empty clip library, which
 * every character call in the loop already tolerates (playAnimation and
 * setGaitSpeed no-op on a missing action, setWorkTool on a missing tool
 * anchor). The walk itself is pure arithmetic on the pier line and runs
 * exactly as it does in a match.
 *
 * Positions come back through positionOfInto — the channel picking reads —
 * so what is asserted is where the player's mouse would find him.
 *
 * The stub carries one box for a body. It is not there to be looked at:
 * the x-ray outline copies every mesh under a unit's root, and a wardrobe
 * with no meshes in it would leave the outline pass nothing to hang, so
 * the deck's exemption from it could be deleted with every test here
 * still green.
 *
 * And one rod, held still where Fishing_Idle holds it: the tip over the
 * point iceHoles cuts the hole at (LINE_AHEAD / LINE_RIGHT, with his right
 * on -x facing +z), at the pack rod's scale, with its float where the
 * asset hangs it. The real updateRodLine runs on it, so where the
 * float ends up is what a match would draw.
 */
vi.mock('./characters', async importOriginal => {
  const real = await importOriginal<typeof import('./characters')>();
  const {LINE_AHEAD, LINE_RIGHT} = await import('./iceHoles');
  return {
    ...real,
    makeCharacter: () => {
      const group = new THREE.Group();
      group.add(new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.85, 0.3)));
      const rod = new THREE.Object3D();
      rod.position.set(-LINE_RIGHT, ROD_TIP_Y, LINE_AHEAD);
      rod.scale.setScalar(0.36);
      const line = new THREE.Object3D();
      line.name = 'fishing_rod_line';
      const float = new THREE.Object3D();
      float.name = 'fishing_rod_floater';
      float.position.y = -1.5714;
      line.add(float);
      rod.add(line);
      group.add(rod);
      return {
        group,
        visual: {
          mixer: new THREE.AnimationMixer(group),
          actions: new Map(),
          current: null,
          gait: 0,
          gaitNat: {walk: 0, jog: 0},
          gaitSpeed: 0,
          ranged: false,
          toolKind: 0,
          rodLine: line,
        },
      };
    },
  };
});

const {SceneSync} = await import('./sceneSync');

const flat = {at: () => 0} as unknown as HeightField;

/** A deck running due east out of the hut door at (30, 30), 1.6 long. */
const PIER: PierInfo = {
  bx: 30,
  bz: 30,
  baseX: 30,
  baseZ: 30,
  spotX: 31.6,
  spotZ: 30,
  yaw: Math.PI / 2, // +x
  deckY: 0.4,
  turn: 0,
  scale: 1,
};

function fisherman(action: number = ACTION.work): UnitSnapshot {
  return {
    id: 1,
    // Parked a tile back from the door, on the ground the path found —
    // never on the planks, which is the whole reason the render walks him.
    x: 29,
    y: 30.5,
    kind: 5,
    owner: 0,
    hpPct: 255,
    maxHp: 80,
    carrying: 0,
    action,
    workKind: WORK.fish,
  };
}

/** One parked fisherman, one pier, and a clock that advances in frames —
 * on a lake with `holes` cut in it, and drawn through `bounds`, if given. */
function rig(
  occluders: OccluderBox[] = [],
  holes?: IceHoles,
  bounds?: ViewBounds,
): {
  step: (frames: number, action?: number, at?: {x: number; y: number}) => void;
  where: () => {x: number; y: number};
  outlined: () => boolean;
  /** Where his float is drawn. */
  float: () => THREE.Vector3;
} {
  const sab = new SharedArrayBuffer(SAB_BYTES);
  const writer = new SabWriter(sab);
  const reader = new SabReader(sab);
  const scene = new THREE.Scene();
  const sync = new SceneSync(scene, reader, flat);
  sync.setPiers([PIER]);
  sync.setOccluders(occluders);
  if (holes) sync.setIceHoles(holes);
  let now = 0;
  // Twice, so the second publish has a predecessor to read "standing
  // still" from.
  writer.publish([fisherman()], 0);
  reader.poll(now);
  writer.publish([fisherman()], 0);
  reader.poll(now);
  const out = {x: 0, y: 0};
  return {
    step(frames, action = ACTION.work, at) {
      for (let f = 0; f < frames; f++) {
        now += 1000 / 60;
        const u = fisherman(action);
        if (at) {
          u.x = at.x;
          u.y = at.y;
        }
        writer.publish([u], 0);
        reader.poll(now);
        sync.update(now, -1, undefined, false, bounds);
        // After the sync, as the match runs it (matchScreen).
        holes?.update();
      }
    },
    where() {
      sync.positionOfInto(1, now, out);
      return {x: out.x, y: out.y};
    },
    float() {
      return scene
        .getObjectByName('fishing_rod_floater')!
        .getWorldPosition(new THREE.Vector3());
    },
    /**
     * Is he wearing his outline? The pass hangs its two extra draws as
     * children of the mesh they copy, so a twin is a mesh under a mesh.
     */
    outlined() {
      const twins: THREE.Object3D[] = [];
      scene.traverse(o => {
        if (o instanceof THREE.Mesh && o.parent instanceof THREE.Mesh) {
          twins.push(o);
        }
      });
      expect(twins.length).toBeGreaterThan(0); // ...or nothing is observed
      return twins.every(t => t.visible);
    },
  };
}

/** How far off the deck's centre line he is drawn — off the planks. */
const drift = (p: {x: number; y: number}): number => Math.abs(p.y - PIER.baseZ);
/** How far along the deck from the door, negative while still ashore. */
const along = (p: {x: number; y: number}): number => p.x - PIER.baseX;

describe('the fisherman on his deck', () => {
  it('walks out along the planks instead of appearing at the tip', () => {
    const r = rig();
    r.step(1);
    expect(along(r.where())).toBeLessThan(0.2); // not teleported to the spot
    // He goes by way of the door: while he is off the deck the walk aims at
    // the landward end, so he never cuts the corner over open water.
    let worst = 0;
    for (let f = 0; f < 240; f++) {
      r.step(1);
      if (along(r.where()) > 0.05) worst = Math.max(worst, drift(r.where()));
    }
    expect(worst).toBeLessThan(0.05);
    expect(along(r.where())).toBeGreaterThan(1.4);
    expect(drift(r.where())).toBeLessThan(0.02);
  });

  it('shifts stand down the planks between casts', () => {
    const r = rig();
    r.step(240); // out to the tip, settled and fishing
    const first = along(r.where());
    expect(first).toBeGreaterThan(1.4);
    // PIER_PACE_HOLD is 6s, and the shift is a walk down the deck.
    r.step(60 * 8);
    const second = along(r.where());
    expect(second).toBeLessThan(first - 0.3);
    expect(drift(r.where())).toBeLessThan(0.02);
    // ...and back to the tip on the next hold.
    r.step(60 * 8);
    expect(along(r.where())).toBeGreaterThan(second + 0.3);
  });

  it('walks the catch back to the hut door and goes out again', () => {
    const r = rig();
    r.step(240);
    expect(along(r.where())).toBeGreaterThan(1.4);
    // The batch edge — one idle publish between two convert batches — is
    // the fish landed, and it turns him round.
    r.step(1, ACTION.idle);
    r.step(59);
    const back = r.where();
    expect(along(back)).toBeLessThan(1.2);
    expect(drift(back)).toBeLessThan(0.02); // in along the planks
    r.step(90);
    expect(along(r.where())).toBeLessThan(0.1); // at the door
    // The beat at the door, then back out.
    r.step(60 * 3);
    expect(along(r.where())).toBeGreaterThan(0.5);
  });

  it('holds the door for as long as the work flag stays down', () => {
    const r = rig();
    r.step(240);
    // The trip in is started by work going away and finished by it coming
    // back — not by the clock. Today's sim always has it back long before
    // he reaches the door (the catch is one tick in four hundred, pinned
    // below), so this is the rule rather than a scene from a match: a work
    // flag that DID stay down leaves him at his door instead of pacing out
    // to cast for nothing.
    r.step(300, ACTION.idle);
    expect(along(r.where())).toBeLessThan(0.1);
    r.step(300, ACTION.idle); // well past PIER_DROP_HOLD, still there
    expect(along(r.where())).toBeLessThan(0.1);
    r.step(180); // working again: the beat expires and he goes back out
    expect(along(r.where())).toBeGreaterThan(1.0);
  });

  it('retraces the deck when the sim takes him off post', () => {
    const r = rig();
    r.step(240);
    expect(along(r.where())).toBeGreaterThan(1.4);
    // The sim walks him inland — a new position every publish, so he reads
    // as moving and the post is gone. He has to come off along the deck
    // line, not slide sideways off it across open water.
    let worst = 0;
    for (let f = 1; f <= 40; f++) {
      r.step(1, ACTION.idle, {x: 29 - f * 0.03, y: 30.5 + f * 0.03});
      if (along(r.where()) > 0.2) worst = Math.max(worst, drift(r.where()));
    }
    // Dead on the line: the retrace is driven along the deck itself, so the
    // sim's own inland walk cannot drag him off the side of it.
    expect(worst).toBeLessThan(0.01);
    expect(along(r.where())).toBeLessThan(1.3); // and he did walk in
  });

  /**
   * A wall due north of the whole pier, so the line to the camera — which
   * runs +z with no camera set — crosses it from anywhere along the deck
   * and from the ground behind it alike. The deck is the only thing that
   * can be telling the two apart.
   */
  const WALL: OccluderBox = {
    minX: 25,
    maxX: 40,
    minZ: 32,
    maxZ: 34,
    baseY: 0,
    topY: 5,
  };

  it('wears no outline out on his own planks, and one back ashore', () => {
    const r = rig([WALL]);
    r.step(240); // out to the tip, fishing
    expect(along(r.where())).toBeGreaterThan(1.4);
    // At his post with the deck and its rails under him: he is at the
    // pier, not behind it, and a green edge round him says a wall is in
    // front of him when none is.
    expect(r.outlined()).toBe(false);

    // Off post and walked inland, well past the landward end and off the
    // deck line. Nothing about the wall has changed, so the ordinary path
    // has to still fire.
    for (let f = 1; f <= 200; f++) {
      r.step(1, ACTION.idle, {x: 29 - f * 0.01, y: 30.5});
    }
    expect(along(r.where())).toBeLessThan(-0.5);
    expect(r.outlined()).toBe(true);
  });
});

/**
 * The catch is read off the sim's own publish, so what that publish looks
 * like is load-bearing for everything above: no batch edge, no trip to the
 * door. Nothing else pins it, and it is the kind of shape a change to
 * production.ts could round off without anyone noticing the fisherman had
 * quietly stopped walking his fish in.
 */
describe('the tick the catch is read from', () => {
  it('is one non-work tick between two convert batches, and only that', () => {
    const world = bareWorld();
    // A shore along the footprint's north edge, which is what a fishery
    // needs to stand at all (chains.test.ts covers the placement rule).
    for (let tx = 25; tx < 40; tx++) {
      const i = tileIdx(tx, 29, world.map.size);
      world.map.terrain[i] = Terrain.Water;
      world.map.blocked[i] = 1;
    }
    const fishery = placeBuiltBuilding(
      world,
      BuildingTypeId.fishery,
      0,
      30,
      30,
    );
    const worker = staffBuilding(world, fishery);
    // Both the run length and what is asserted about it come off the def, so
    // a rebalance carries the test with it and only a change in SHAPE fails.
    // Three batches and change, however long a batch is.
    const recipe = BUILDING_DEFS[BuildingTypeId.fishery].recipe;
    expect(recipe?.kind).toBe(RecipeKind.convert); // ...a batch, not a gather
    const batch =
      recipe?.kind === RecipeKind.convert ? recipe.durationTicks : 0;
    expect(batch).toBeGreaterThan(0);
    const runs: {work: boolean; ticks: number}[] = [];
    for (let t = 0; t < batch * 3 + batch / 2; t++) {
      tickWorld(world, []);
      for (const s of unitSnapshots(world)) {
        if (s.id !== worker.id) continue;
        expect(s.workKind).toBe(WORK.fish); // ...and he never stops being a fisherman
        const work = s.action === ACTION.work;
        const last = runs.at(-1);
        if (last && last.work === work) last.ticks++;
        else runs.push({work, ticks: 1});
      }
    }
    // Work for the recipe's whole duration, one tick off, work again — so
    // three batches is work/idle/work/idle/work and a tail.
    expect(runs.length).toBeGreaterThan(4);
    for (const [i, run] of runs.entries()) {
      if (!run.work) expect(run.ticks).toBe(1);
      // The last run is cut off by the end of the loop, not by a batch.
      else if (i < runs.length - 1) expect(run.ticks).toBe(batch);
    }
  });
});

/** How far under the tip the float hangs on the line's own length: the
 * asset's depth for it, stretched ROD_LINE_STRETCH, at the rod's scale. */
const SHORT_DROP = 1.5714 * ROD_LINE_STRETCH * 0.36;

describe('the fisherman on open water', () => {
  it('fishes with the line at its own length', () => {
    const r = rig();
    r.step(240);
    expect(along(r.where())).toBeCloseTo(1.6, 1); // at his stand
    expect(r.float().y).toBeCloseTo(PIER.deckY + ROD_TIP_Y - SHORT_DROP, 3);
  });
});

/**
 * Winter. The lake under the deck is frozen, so the line has nothing to go
 * into until he has bored a hole where it falls (iceHoles.ts). The bed is a
 * metre under the waterline everywhere, which is lake enough to freeze.
 */
describe('the fisherman on a frozen lake', () => {
  const lakeBed = {at: () => -1} as unknown as HeightField;
  const frozenLake = (
    frozen = 1,
  ): {holes: IceHoles; frozen: {value: number}} => {
    const water = {
      frozen: {value: frozen},
      colors: {
        shallow: new THREE.Color(),
        mid: new THREE.Color(),
        deep: new THREE.Color(),
      },
    };
    return {
      holes: new IceHoles(new THREE.Scene(), lakeBed, water),
      frozen: water.frozen,
    };
  };
  /** The deck's tip, along it from the door. */
  const TIP = 1.6 + PIER_SPOT_BACK;

  it('bores a hole off the end of the deck before he fishes', () => {
    const {holes} = frozenLake();
    const r = rig([], holes);
    r.step(240); // out along the planks
    // Not at the fishing spot: at the very end, over the ice he is cutting.
    expect(along(r.where())).toBeGreaterThan(TIP - 0.1);
    expect(along(r.where())).toBeLessThan(TIP);
    expect(holes.holes).toHaveLength(1);
    const begun = holes.holes[0]!.progress;
    expect(begun).toBeGreaterThan(0);
    expect(begun).toBeLessThan(1);
    // The auger takes DRILL_SECONDS; then he steps back to his spot.
    r.step(60 * DRILL_SECONDS);
    expect(holes.holes[0]!.progress).toBe(1);
    r.step(60);
    expect(along(r.where())).toBeCloseTo(1.6, 1);
    expect(drift(r.where())).toBeLessThan(0.02);
  });

  it('fishes the hole and nothing else: no shifting down the planks', () => {
    const {holes} = frozenLake();
    const r = rig([], holes);
    r.step(240 + 60 * DRILL_SECONDS + 60);
    // Two whole pace holds (PIER_PACE_HOLD is 6s): in summer he would
    // have walked half a metre down the deck and back by now.
    for (let f = 0; f < 60 * 14; f += 30) {
      r.step(30);
      expect(along(r.where())).toBeCloseTo(1.6, 1);
    }
  });

  it('fishes it with his line in it, float on the water', () => {
    const {holes} = frozenLake();
    const r = rig([], holes);
    r.step(240 + 60 * DRILL_SECONDS + 60);
    const [hole] = holes.holes;
    const float = r.float();
    expect(float.y).toBeCloseTo(WATER_LEVEL, 3);
    expect(Math.hypot(float.x - hole!.x, float.z - hole!.z)).toBeLessThan(0.01);
    // ...and draws it back up to its own length when he turns for home
    // with the catch.
    r.step(1, ACTION.idle);
    r.step(2);
    expect(r.float().y).toBeCloseTo(PIER.deckY + ROD_TIP_Y - SHORT_DROP, 3);
  });

  it('keeps the line out of the ice while he is still boring', () => {
    const {holes} = frozenLake();
    const r = rig([], holes);
    r.step(240); // at the auger
    expect(holes.holes[0]!.progress).toBeLessThan(1);
    expect(r.float().y).toBeGreaterThan(WATER_LEVEL + 0.3);
  });

  it('lands no fish through ice he has not bored', () => {
    const {holes} = frozenLake();
    const r = rig([], holes);
    r.step(240); // at the auger
    // The batch edge — which in summer is a fish on the planks and turns
    // him for the door — goes by, and he keeps drilling.
    r.step(1, ACTION.idle);
    r.step(60);
    expect(along(r.where())).toBeGreaterThan(TIP - 0.1);
  });

  it('finds the hole already dug when nobody was watching', () => {
    const {holes} = frozenLake();
    // A view nowhere near the hut: he is off screen the whole time.
    const r = rig([], holes, {minX: 0, maxX: 5, minZ: 0, maxZ: 5});
    r.step(10);
    expect(holes.holes.map(h => h.progress)).toEqual([1]);
  });

  it('goes back to the summer round when the ice goes', () => {
    const {holes, frozen} = frozenLake();
    const r = rig([], holes);
    r.step(240 + 60 * DRILL_SECONDS + 60);
    expect(holes.holes).toHaveLength(1);
    frozen.value = 0;
    r.step(1);
    expect(holes.holes).toHaveLength(0); // the hole went with the ice
    // ...and the pace holds are back.
    r.step(60 * 8);
    expect(along(r.where())).toBeLessThan(1.6 - 0.3);
  });
});
