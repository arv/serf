import {describe, expect, it} from 'vitest';
import {tileIdx} from '../shared/grid.ts';
import * as CommandKind from '../sim/commandKindEnum.ts';
import {
  FALLOW_FROM,
  GROW_FROM,
  SOW_FROM,
  TICKS_PER_SECOND,
  YEAR_TICKS,
} from '../sim/defs/balance.ts';
import {BUILDING_DEFS, OUTPUT_CAP} from '../sim/defs/buildings.ts';
import * as BuildingTypeId from '../sim/defs/buildingTypeIdEnum.ts';
import * as GoodId from '../sim/defs/goodIdEnum.ts';
import * as TechId from '../sim/defs/techIdEnum.ts';
import {TECH_DEFS} from '../sim/defs/techs.ts';
import {UNIT_DEFS} from '../sim/defs/units.ts';
import * as UnitTypeId from '../sim/defs/unitTypeIdEnum.ts';
import {BANDIT} from '../sim/entities.ts';
import * as HaulPhase from '../sim/haulPhaseEnum.ts';
import {findResourceNear} from '../sim/map.ts';
import {populationOf} from '../sim/population.ts';
import {paidBuildTicks} from '../sim/systems/construction.ts';
import {bindWorker} from '../sim/systems/production.ts';
import {
  addBuiltHut,
  addResourceTile,
  addSerf,
  addStorehouse,
  bareWorld,
  cmds,
  staffBuilding,
} from '../sim/testUtils.ts';
import {tickWorld} from '../sim/tick.ts';
import * as TileResource from '../sim/tileResourceEnum.ts';
import type {Unit} from '../sim/units.ts';
import * as UnitTaskKind from '../sim/unitTaskKindEnum.ts';
import {
  destroyBuilding,
  placeBuiltBuilding,
  placeSite,
  spawnUnit,
  type World,
} from '../sim/world.ts';
import {ACTION, BUFF, WORK, type UnitSnapshot} from './sabLayout.ts';
import {
  snapBuilding,
  snapBuildings,
  snapPlayers,
  unitSnapshots,
} from './snapshot.ts';
import * as StaffingState from './staffingStateEnum.ts';

/**
 * The reach readout: what a gatherer's card says is left in the ground
 * around it. It has to mean exactly what the gather loop will hand its
 * worker — a number that counts a tree the worker may not touch is worse
 * than no number, because the hut then stands idle in front of it.
 */
/**
 * A study's bill on the wire. The panel counts an unstarted study in loads
 * carried in, so what it is told about the bill decides what it draws —
 * and the one state that must not read as "delivered" is the one where
 * nothing is known.
 */
describe('the study bill in a snapshot', () => {
  it('omits the bill when the Abbey holding it is gone', () => {
    const world = bareWorld();
    addStorehouse(world, 30, 30, {
      [GoodId.wheat]: 20,
      [GoodId.silver]: 20,
    });
    const abbey = placeBuiltBuilding(world, BuildingTypeId.abbey, 0, 24, 30);
    tickWorld(
      world,
      cmds({kind: CommandKind.research, tech: TechId.cobbledBoots}),
    );
    expect(snapPlayers(world)[0]!.techs.active?.needs).toEqual(
      TECH_DEFS[TechId.cobbledBoots].cost,
    );

    // The roof comes down mid-tick: researchSystem runs early and has not
    // dropped the order yet, so the study is still active and unstarted
    // with no Abbey to read a bill from.
    destroyBuilding(world, abbey);
    const active = snapPlayers(world)[0]!.techs.active;
    expect(active?.started).toBe(false);
    expect(active?.needs).toBeUndefined();
  });
});

describe('snapBuilding: resourceLeft', () => {
  it('sums the workable tiles inside the search square and nothing outside it', () => {
    const world = bareWorld();
    // A 2x2 hut at (30,30) searches from its center tile (31,31), 8 out.
    const hut = addBuiltHut(world, 30, 30, false);
    addResourceTile(world, 39, 31, TileResource.Wood, 6); // the far edge: in
    addResourceTile(world, 40, 31, TileResource.Wood, 6); // one past it: out
    addResourceTile(world, 33, 33, TileResource.Rock, 6); // in reach, wrong good
    addResourceTile(world, 33, 30, TileResource.Wood, 4);

    expect(snapBuilding(world, hut).resourceLeft).toBe(10);
  });

  it('falls to zero exactly when the gather search runs dry', () => {
    const world = bareWorld();
    const hut = addBuiltHut(world, 30, 30, false);
    addResourceTile(world, 33, 33, TileResource.Wood, 1);
    expect(snapBuilding(world, hut).resourceLeft).toBe(1);

    // Worked out: the same state a felled tile is left in mid-trip, before
    // depleteResourceTile clears the code.
    world.map.resourceAmt[33 + 33 * world.map.size] = 0;
    expect(snapBuilding(world, hut).resourceLeft).toBe(0);
    expect(findResourceNear(world.map, 31, 31, TileResource.Wood, 8)).toBe(-1);
  });

  it('counts only what the worker can walk to, and says how much is shut out', () => {
    // The readout the docstring above promises, made true. A quarry whose
    // last rock sat ringed by its own grove reported "in reach: 10" for
    // the eight minutes it stood dead, because the count walked the square
    // and never asked whether anything could be walked to. Ten loads and
    // no trips are different facts and the card has to carry both: nothing
    // reachable and nothing standing is a hut to sell, nothing reachable
    // with loads shut out is a grove to fell.
    const world = bareWorld();
    const hut = addBuiltHut(world, 30, 30, false);
    const size = world.map.size;
    addResourceTile(world, 35, 31, TileResource.Wood, 6); // open ground: countable
    addResourceTile(world, 27, 31, TileResource.Wood, 4); // sealed, below
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const i = tileIdx(27 + dx, 31 + dy, size);
        world.map.resource[i] = TileResource.Rock;
        world.map.resourceAmt[i] = 6;
        world.map.blocked[i] = 1;
      }
    }
    expect(snapBuilding(world, hut).resourceLeft).toBe(6);
    expect(snapBuilding(world, hut).resourceBlocked).toBe(4);

    // With the open grove gone the hut has no trips left in it at all, and
    // still must not read as worked out: the four loads are standing right
    // there, and felling one tree of the ring gives them back.
    world.map.resource[tileIdx(35, 31, size)] = TileResource.None;
    world.map.resourceAmt[tileIdx(35, 31, size)] = 0;
    world.map.blocked[tileIdx(35, 31, size)] = 0;
    expect(snapBuilding(world, hut).resourceLeft).toBe(0);
    expect(snapBuilding(world, hut).resourceBlocked).toBe(4);
  });

  it('says nothing is shut out when nothing is', () => {
    // Absent rather than zero: the roster ships on its serialized body
    // changing, so a field that is always there is always in the diff.
    const world = bareWorld();
    const hut = addBuiltHut(world, 30, 30, false);
    addResourceTile(world, 35, 31, TileResource.Wood, 6);
    expect(snapBuilding(world, hut).resourceBlocked).toBeUndefined();
  });

  it('is absent for buildings that work no land', () => {
    const world = bareWorld();
    const store = addStorehouse(world, 20, 20, {});
    expect(snapBuilding(world, store).resourceLeft).toBeUndefined();
  });
});

/**
 * The hauler-starvation readout: when the oldest unclaimed pickup from
 * this building was booked. It has to mean "a load is here and nobody has
 * come" — a job with a serf already walking is being answered, and
 * counting it would alarm the card over ordinary churn. A stable tick
 * rather than an age, so a standing wait does not change the serialized
 * roster every frame (the churn postStructural's suppression exists to
 * stop).
 */
describe('snapBuilding: outWaitingSince', () => {
  it('reports the oldest unclaimed pickup, and only from this building', () => {
    const world = bareWorld();
    const hut = addBuiltHut(world, 30, 30, false);
    const store = addStorehouse(world, 20, 20, {});
    world.tick = 500;
    world.jobs.set(1, {
      id: 1,
      good: GoodId.wood,
      from: hut.id,
      to: store.id,
      owner: 0,
      priority: 3,
      createdTick: 260,
      phase: HaulPhase.open,
    });
    world.jobs.set(2, {
      id: 2,
      good: GoodId.wood,
      from: hut.id,
      to: store.id,
      owner: 0,
      priority: 3,
      createdTick: 100, // older, but claimed: a serf is on his way
      phase: HaulPhase.toPickup,
      serfId: 99,
    });
    expect(snapBuilding(world, hut).outWaitingSince).toBe(260);
    // Jobs TO a building are its suppliers' story, not its own.
    expect(snapBuilding(world, store).outWaitingSince).toBeUndefined();
  });

  it('holds still while the wait stands, so the roster body does too', () => {
    const world = bareWorld();
    const hut = addBuiltHut(world, 30, 30, false);
    const store = addStorehouse(world, 20, 20, {});
    world.tick = 500;
    world.jobs.set(1, {
      id: 1,
      good: GoodId.wood,
      from: hut.id,
      to: store.id,
      owner: 0,
      priority: 3,
      createdTick: 260,
      phase: HaulPhase.open,
    });
    const before = JSON.stringify(snapBuilding(world, hut));
    world.tick = 5000; // the wait ages; nothing about the jobs moved
    expect(JSON.stringify(snapBuilding(world, hut))).toBe(before);
  });

  it('is absent when every booked pickup has a hand walking', () => {
    const world = bareWorld();
    const hut = addBuiltHut(world, 30, 30, false);
    const store = addStorehouse(world, 20, 20, {});
    world.tick = 500;
    world.jobs.set(1, {
      id: 1,
      good: GoodId.wood,
      from: hut.id,
      to: store.id,
      owner: 0,
      priority: 3,
      createdTick: 100,
      phase: HaulPhase.toDropoff,
      serfId: 99,
    });
    expect(snapBuilding(world, hut).outWaitingSince).toBeUndefined();
  });
});

/**
 * The empty-buffer readout: what a post is standing still FOR. The card
 * prints a zero as "none", so this is the difference between a mine that
 * wants nothing and a mine whose miner has no bread — and the sim knew it
 * all along (Building.demandSince and the marks beside it), it simply
 * never reached the wire.
 *
 * The fixtures tick rather than write the clocks by hand: which demands a
 * post actually raises is the whole question here (an unmanned mine calls
 * for bread it has nobody to feed), so the answer has to come from
 * walkDemands rather than from the test's idea of it.
 */
describe('snapBuilding: shortOf', () => {
  /** A castle holding nothing anyone is short of, so a demand raised in
   *  these fixtures stays one instead of being answered mid-test. */
  function shortWorld(): World {
    const world = bareWorld();
    addStorehouse(world, 20, 20, {
      [GoodId.axe]: 0,
      [GoodId.pickaxe]: 0,
      [GoodId.scythe]: 0,
      [GoodId.hammer]: 0,
      [GoodId.cauldron]: 0,
      [GoodId.rod]: 0,
    });
    return world;
  }
  /**
   * Long enough for a matcher pass to walk the demands, and then for the
   * wait to outlast the roster's patience — a shortage reaches the wire
   * only once it has stood (see SHORT_AFTER in snapshot.ts), so a fixture
   * that ticked a dozen times would prove nothing either way.
   */
  const settle = (world: World, ticks = 12 * TICKS_PER_SECOND) => {
    for (let i = 0; i < ticks; i++) tickWorld(world, []);
  };
  const mineIn = (world: World) =>
    placeBuiltBuilding(world, BuildingTypeId.ironMine, 0, 30, 30);
  function smithIn(world: World) {
    world.players[0]!.techs.researched.push(TechId.ironworking);
    const smith = placeBuiltBuilding(
      world,
      BuildingTypeId.weaponsmith,
      0,
      36,
      36,
    );
    staffBuilding(world, smith);
    // A standing order, so what it forges next is a fact rather than a
    // census: spears, which want iron and wood.
    smith.recipeIndex = 0;
    smith.inputs[GoodId.wood] = 5;
    return smith;
  }

  it('names the ration a mine is idling on, and when it started asking', () => {
    const world = shortWorld();
    const mine = mineIn(world);
    mine.inputs[GoodId.pickaxe] = 1; // peg filled
    staffBuilding(world, mine);
    settle(world);

    const snap = snapBuilding(world, mine);
    expect(snap.shortOf).toEqual([GoodId.food]);
    expect(snap.shortSince).toBe(mine.demandSince[GoodId.food]);
  });

  it('leaves the bread out of an empty mine: no miner, no meal', () => {
    // Logistics keeps a mine's pantry demand open whether or not anyone
    // stands in it, so both clocks run — but the post is stopped at the
    // peg, one gate earlier, and the card says the thing to act on.
    const world = shortWorld();
    const mine = mineIn(world);
    settle(world);
    expect(mine.demandSince[GoodId.food]).toBeDefined(); // the clock runs...

    expect(snapBuilding(world, mine).shortOf).toEqual([GoodId.pickaxe]); // ...unsaid
  });

  it('waits for the miner to be back at the shaft head', () => {
    // The ration is charged when a load is won, so a miner can be walking
    // ore home with an empty pantry behind him. Nothing is stopped yet,
    // and gatherStep does not ask the question until he is idle again.
    const world = shortWorld();
    const mine = mineIn(world);
    mine.inputs[GoodId.pickaxe] = 1;
    const miner = staffBuilding(world, mine);
    settle(world);
    expect(snapBuilding(world, mine).shortOf).toEqual([GoodId.food]);

    miner.task = {t: UnitTaskKind.gatherHome};
    expect(snapBuilding(world, mine).shortOf).toBeUndefined();
  });

  it('wants a hand at an empty oven before it wants flour', () => {
    // walkDemands keeps a converter's input marks open whether or not
    // anyone stands in it, but productionSystem stops at the worker check
    // before the ingredient gate — so the card names the peg alone, and
    // the tooltip that speaks for a peg is never handed a recipe's goods.
    const world = shortWorld();
    const bakery = placeBuiltBuilding(world, BuildingTypeId.bakery, 0, 30, 30);
    settle(world);
    expect(bakery.demandSince[GoodId.water]).toBeDefined(); // asked for...

    expect(snapBuilding(world, bakery).shortOf).toEqual([GoodId.cauldron]);
  });

  it('says nothing while there is a ration in the pantry', () => {
    const world = shortWorld();
    const mine = mineIn(world);
    mine.inputs[GoodId.pickaxe] = 1;
    staffBuilding(world, mine);
    mine.inputs[GoodId.food] = 1;
    settle(world);
    expect(snapBuilding(world, mine).shortOf).toBeUndefined();

    // ...nor while the ration already bought covers the next loads.
    mine.inputs[GoodId.food] = 0;
    mine.rationLeft = 2;
    expect(snapBuilding(world, mine).shortOf).toBeUndefined();
  });

  it('blames the shelf before the pantry when the shelf is full', () => {
    const world = shortWorld();
    const mine = mineIn(world);
    mine.inputs[GoodId.pickaxe] = 1;
    staffBuilding(world, mine);
    settle(world);
    // A gatherer at OUTPUT_CAP downs tools before its ration is ever
    // looked at (gatherStep), and the card says that with its own line.
    mine.stock[GoodId.iron] = OUTPUT_CAP;
    expect(snapBuilding(world, mine).shortOf).toBeUndefined();
  });

  it('blames the calendar, not the water, for a field out of its harvest', () => {
    const farmAt = (tick: number) => {
      const world = shortWorld();
      world.tick = tick;
      const farm = placeBuiltBuilding(
        world,
        BuildingTypeId.wheatFarm,
        0,
        30,
        30,
      );
      staffBuilding(world, farm);
      settle(world);
      return snapBuilding(world, farm).shortOf;
    };
    // In the harvest a dry rack is what stops the scythe...
    expect(farmAt(0)).toEqual([GoodId.water]);
    // ...but in the sowing nothing would be cut with the water anyway.
    expect(farmAt(SOW_FROM * YEAR_TICKS)).toBeUndefined();
  });

  it('names the ingredient a cold fire is asking for', () => {
    const world = shortWorld();
    const smith = smithIn(world);
    settle(world);
    expect(snapBuilding(world, smith).shortOf).toEqual([GoodId.iron]);

    // A batch on the fire is not a stall, whatever the buffer looks like.
    smith.prodTicksLeft = 40;
    expect(snapBuilding(world, smith).shortOf).toBeUndefined();
  });

  it('measures the shelf against the batch that is actually next', () => {
    // A queued order holds the fire ahead of the standing one
    // (pickForgeBatch), so a full spear shelf is not what stops a Smith
    // whose next batch is a pickaxe waiting on stone.
    const world = shortWorld();
    const smith = smithIn(world);
    smith.stock[GoodId.spear] = OUTPUT_CAP; // the standing order's shelf
    const PICKAXE = BUILDING_DEFS[
      BuildingTypeId.weaponsmith
    ].recipeOptions!.findIndex(
      o => (o.recipe.outputs[GoodId.pickaxe] ?? 0) > 0,
    );
    smith.forgeQueue = [{recipeIndex: PICKAXE, started: false}];
    settle(world);

    expect(snapBuilding(world, smith).shortOf).toEqual([GoodId.stone]);
  });

  it('is silent on a miner idling with ore in his arms', () => {
    // gatherStep's idle branch tries the walk home first and leaves him
    // idle-and-carrying when it fails, one gate before the ration is
    // looked at. What stops that post is the road, not the bread.
    const world = shortWorld();
    const mine = mineIn(world);
    mine.inputs[GoodId.pickaxe] = 1;
    const miner = staffBuilding(world, mine);
    settle(world);
    expect(snapBuilding(world, mine).shortOf).toEqual([GoodId.food]);

    miner.carrying = GoodId.iron;
    expect(snapBuilding(world, mine).shortOf).toBeUndefined();
  });

  it('passes over a queued order the fire would pass over', () => {
    // pickForgeBatch takes the first queued order that is BOTH unstarted
    // and stocked, so an unready one is stepped over rather than holding
    // the board. The shelf that matters is the one the spear would fill.
    const world = shortWorld();
    const smith = smithIn(world);
    smith.inputs[GoodId.iron] = 2; // the spear is ready...
    smith.stock[GoodId.spear] = OUTPUT_CAP; // ...and its shelf is full
    const opts = BUILDING_DEFS[BuildingTypeId.weaponsmith].recipeOptions!;
    const PICKAXE = opts.findIndex(
      o => (o.recipe.outputs[GoodId.pickaxe] ?? 0) > 0,
    );
    const SPEAR = opts.findIndex(
      o => (o.recipe.outputs[GoodId.spear] ?? 0) > 0,
    );
    smith.forgeQueue = [
      {recipeIndex: PICKAXE, started: false}, // wants stone it has not got
      {recipeIndex: SPEAR, started: false},
    ];
    settle(world);

    expect(snapBuilding(world, smith).shortOf).toBeUndefined();
  });

  it('names the empty buffer even when the shelf is full too', () => {
    // Stopped twice over: the spear shelf is full AND there is nothing to
    // forge with. convertStep never reaches the shelf — anyOptionReady
    // turns it back first — so the emptier blocker is the one to name.
    // Saying nothing here would be the exact silence this readout ends.
    const world = shortWorld();
    const smith = smithIn(world);
    smith.inputs[GoodId.wood] = 0; // no option on the menu is stocked
    smith.stock[GoodId.spear] = OUTPUT_CAP;
    settle(world);

    expect(snapBuilding(world, smith).shortOf).toEqual([
      GoodId.wood,
      GoodId.iron,
    ]);
  });

  it('does not mistake a repair bill for an ingredient', () => {
    // demandSince is one clock per good and the masons share it: a
    // damaged Smith ages its repair stone on the same key its recipe
    // would age a pickaxe's stone on. Only the production marks count.
    const world = shortWorld();
    const smith = smithIn(world);
    smith.hp = 40;
    smith.repairNeeds = {[GoodId.stone]: 3};
    settle(world);
    expect(smith.demandSince[GoodId.stone]).toBeDefined(); // the masons ask...

    expect(snapBuilding(world, smith).shortOf).toEqual([GoodId.iron]); // ...unsaid
  });

  it('is silent on a post the player stood down', () => {
    const world = shortWorld();
    const mine = mineIn(world);
    mine.inputs[GoodId.pickaxe] = 1;
    staffBuilding(world, mine);
    settle(world);
    mine.paused = true;
    expect(snapBuilding(world, mine).shortOf).toBeUndefined();
  });

  it('holds still while the wait stands, so the roster body does too', () => {
    const world = shortWorld();
    const mine = mineIn(world);
    mine.inputs[GoodId.pickaxe] = 1;
    staffBuilding(world, mine);
    settle(world);
    const before = JSON.stringify(snapBuilding(world, mine));
    world.tick = 9000; // the wait ages; nothing about the shortage moved
    expect(JSON.stringify(snapBuilding(world, mine))).toBe(before);
  });
});

/**
 * The health byte. It is a fraction of the unit's OWN full health, which is
 * not his kind's: armour research musters a knight at 180 against a base of
 * 120, and dividing by the kind saturated the byte at full until he was down
 * to what an unarmoured man starts with — a third of him gone with nothing
 * to show for it, on the bar over his head and on the card that names him.
 */
describe('unitSnapshots: health', () => {
  const snapOf = (world: World, id: number): UnitSnapshot => {
    for (const snap of unitSnapshots(world)) if (snap.id === id) return snap;
    throw new Error(`unit ${id} is not in the snapshot`);
  };

  it('measures a wound against the unit’s own maximum, not its kind’s', () => {
    const world = bareWorld();
    const knight = spawnUnit(world, UnitTypeId.knight, 0, 30.5, 30.5);
    // Mail Armor and Gilded Arms, as the barracks hands him out.
    knight.hp = knight.maxHp = 180;
    expect(knight.maxHp).toBeGreaterThan(UNIT_DEFS[UnitTypeId.knight].hp);
    expect(snapOf(world, knight.id).hpPct).toBe(255);
    expect(snapOf(world, knight.id).maxHp).toBe(180);

    knight.hp = 170; // one blow
    expect(snapOf(world, knight.id).hpPct).toBe(Math.round((170 / 180) * 255));
    expect(snapOf(world, knight.id).hpPct).toBeLessThan(255);
    // Against the kind's 120 this same man read past full, and clamped to it.
    expect(
      Math.round((170 / UNIT_DEFS[UnitTypeId.knight].hp) * 255),
    ).toBeGreaterThan(255);
  });

  it('reads full for a unit carrying only its kind’s number', () => {
    const world = bareWorld();
    const serf = spawnUnit(world, UnitTypeId.serf, 0, 30.5, 30.5);
    expect(snapOf(world, serf.id).hpPct).toBe(255);
    expect(snapOf(world, serf.id).maxHp).toBe(UNIT_DEFS[UnitTypeId.serf].hp);
    serf.hp -= 1;
    expect(snapOf(world, serf.id).hpPct).toBeLessThan(255);
  });
});

/**
 * The HUD's head count has to be the sim's head count. The hire gate reads
 * populationOf; if the readout says fewer, the player sees 18/20 and a
 * castle that will not take their silver.
 */
describe('snapPlayers: pop', () => {
  it('counts a manned tower and a recruit under drill, like the hire gate', () => {
    const world = bareWorld();
    addStorehouse(world, 10, 10, {});
    for (let i = 0; i < 3; i++)
      spawnUnit(world, UnitTypeId.serf, 0, 20 + i, 20);
    // Two archers up the tower — consumed as units, held by the building.
    const tower = placeBuiltBuilding(
      world,
      BuildingTypeId.guardTower,
      0,
      30,
      30,
    );
    tower.garrison = 2;
    tower.garrisonKind = UnitTypeId.archer;
    tower.garrisonHp = [10, 10];
    // One recruit the barracks has started on, one order still waiting.
    const barracks = placeBuiltBuilding(
      world,
      BuildingTypeId.barracks,
      0,
      40,
      40,
    );
    barracks.trainQueue = [
      {unit: UnitTypeId.knight, ticksLeft: 100, started: true},
      {unit: UnitTypeId.knight, ticksLeft: 0, started: false},
    ];
    const [me] = snapPlayers(world);
    expect(me!.pop).toBe(3 + 2 + 1);
    expect(me!.pop).toBe(populationOf(world, 0));
  });
});

/**
 * The roster is the HUD's only account of the world's buildings — and of
 * the players, the stock, the techs and the selected building's card, all
 * of which ride the same structural frame. So a building this build cannot
 * describe must cost the roster that building and nothing else. Whole-frame
 * failure was the shape of a real freeze: a save carrying a building type
 * a later build had added threw out of the roster, took the frame with it,
 * and left every panel in the HUD showing its last value forever while the
 * units carried on walking about on the other channel.
 */
describe('snapBuildings: a building the definitions cannot describe', () => {
  it('leaves that one off the roster and still describes the rest', () => {
    const world = bareWorld();
    const home = addStorehouse(world, 10, 10, {});
    const hut = addBuiltHut(world, 30, 30, false);
    // A type no BUILDING_DEFS entry answers to — what a save written by a
    // build with one more building in it hands this one.
    const stranger = addBuiltHut(world, 40, 40, false);
    (stranger as {type: number}).type = 9999;

    const roster = snapBuildings(world);

    const byId = (a: number, z: number): number => a - z;
    expect(roster.map(b => b.id).sort(byId)).toEqual(
      [home.id, hut.id].sort(byId),
    );
    expect(roster.some(b => b.id === stranger.id)).toBe(false);
  });

  it('still counts the men an undescribed building holds', () => {
    const world = bareWorld();
    addStorehouse(world, 10, 10, {});
    // The shape a newer build's trainer arrives in: a type this one has no
    // entry for, holding a garrison and a recruit already under way.
    const stranger = addBuiltHut(world, 40, 40, false);
    (stranger as {type: number}).type = 9999;
    stranger.garrison = 2;
    stranger.trainQueue = [
      {unit: UnitTypeId.archer, ticksLeft: 10, started: true},
      {unit: UnitTypeId.archer, ticksLeft: 10, started: false},
    ];

    // Two up the roof and one on the drill floor: three heads, and the
    // sim's own populationOf counts every one of them. A readout that
    // dropped them with the building would sit under the gate the castle
    // is refusing hires against, which is the disagreement snapPlayers
    // exists to have already fixed.
    expect(snapPlayers(world)[0]!.pop).toBe(3);
  });
});

/**
 * The same hazard on the other channel. The unit pass reads one definition
 * for a site — whether the frame can rise under the builder's hands — and
 * the units ride the SAB, which has no per-row failure: a throw in the
 * generator costs every man on the map his position, not one row. So an
 * undescribable site is a builder who stands there, and nothing more.
 */
describe('unitSnapshots: a builder at a site nothing can describe', () => {
  it('keeps every man on the wire and stands the builder down', () => {
    const world = bareWorld();
    const site = placeSite(world, BuildingTypeId.woodcutter, 0, 30, 30);
    site.siteNeeds = {};
    site.inputs[GoodId.hammer] = 1;
    const builder = spawnUnit(world, UnitTypeId.worker, 0, 32, 30.5);
    bindWorker(site, builder);
    const passerby = spawnUnit(world, UnitTypeId.serf, 0, 20, 20);
    // A type no BUILDING_DEFS entry answers to — what a save written by a
    // build with one more building in it hands this one.
    (site as {type: number}).type = 9999;

    const snaps = [...unitSnapshots(world)];

    expect(snaps.map(s => s.id).sort((a, z) => a - z)).toEqual(
      [builder.id, passerby.id].sort((a, z) => a - z),
    );
    expect(snaps.find(s => s.id === builder.id)!.action).not.toBe(ACTION.work);
  });
});

/**
 * The festival mark rides the unit, not the seat: a rival's research is
 * redacted on the wire, and the mark's whole job is telling a player that
 * the men marching on them have been drinking.
 */
describe('unitSnapshots: the festival mark', () => {
  const snapOf = (world: World, id: number): UnitSnapshot => {
    for (const snap of unitSnapshots(world)) if (snap.id === id) return snap;
    throw new Error(`unit ${id} is not in the snapshot`);
  };

  it('marks every living unit whose owner holds a festival, and nobody else', () => {
    const world = bareWorld(1, 2);
    world.players[0]!.techs.festivalTicksLeft = 100;
    const knight = spawnUnit(world, UnitTypeId.knight, 0, 30.5, 30.5);
    const archer = spawnUnit(world, UnitTypeId.archer, 0, 32.5, 30.5);
    // A serf of the same seat works faster under it, and wears it too.
    const serf = spawnUnit(world, UnitTypeId.serf, 0, 34.5, 30.5);
    // A rival's soldier with no festival, and a bandit, who has no seat.
    const rival = spawnUnit(world, UnitTypeId.spearman, 1, 40.5, 30.5);
    const bandit = spawnUnit(world, UnitTypeId.bandit, BANDIT, 50.5, 50.5);
    expect(snapOf(world, knight.id).buffs).toBe(BUFF.festival);
    expect(snapOf(world, archer.id).buffs).toBe(BUFF.festival);
    expect(snapOf(world, serf.id).buffs).toBe(BUFF.festival);
    expect(snapOf(world, rival.id).buffs).toBe(0);
    expect(snapOf(world, bandit.id).buffs).toBe(0);
  });

  it('lifts the mark when the festival lapses', () => {
    const world = bareWorld();
    world.players[0]!.techs.festivalTicksLeft = 100;
    const knight = spawnUnit(world, UnitTypeId.knight, 0, 30.5, 30.5);
    expect(snapOf(world, knight.id).buffs).toBe(BUFF.festival);
    world.players[0]!.techs.festivalTicksLeft = 0;
    expect(snapOf(world, knight.id).buffs).toBe(0);
  });
});

/**
 * The forge's clock on the wire. The card draws a bar off this number, so
 * the one thing it must never do is go backwards under a player who is
 * watching it — which is exactly what measuring a running batch against
 * today's recipe length does the moment a speed tech lands.
 */
describe('snapBuilding: prodProgress01', () => {
  /** A staffed smith with a spear's ingredients on the shelf. */
  const smithOnSpears = (world: World) => {
    const smith = placeBuiltBuilding(
      world,
      BuildingTypeId.weaponsmith,
      0,
      30,
      30,
    );
    smith.recipeIndex = 0; // pinned on spears (default is auto)
    staffBuilding(world, smith);
    smith.inputs[GoodId.iron] = 1;
    smith.inputs[GoodId.wood] = 2;
    return smith;
  };

  it('is absent while the fire is cold and climbs once it is lit', () => {
    const world = bareWorld();
    const smith = smithOnSpears(world);
    expect(snapBuilding(world, smith).prodProgress01).toBeUndefined();
    tickWorld(world, cmds()); // the batch takes the fire
    const lit = snapBuilding(world, smith).prodProgress01;
    expect(lit).toBeDefined();
    for (let i = 0; i < 20; i++) tickWorld(world, cmds());
    expect(snapBuilding(world, smith).prodProgress01!).toBeGreaterThan(lit!);
  });

  it('never steps backwards when a speed tech lands mid-batch', () => {
    const world = bareWorld();
    const smith = smithOnSpears(world);
    for (let i = 0; i < 60; i++) tickWorld(world, cmds());
    const before = snapBuilding(world, smith).prodProgress01!;
    expect(before).toBeGreaterThan(0);
    // Bellows shortens what a NEW batch takes; the one on the fire keeps
    // the clock it was given, so the bar must keep climbing from where it
    // stood rather than dropping to meet a shorter yardstick.
    world.players[0]!.techs.researched.push(
      TechId.cobbledBoots,
      TechId.ironworking,
      TechId.bellows,
    );
    expect(snapBuilding(world, smith).prodProgress01!).toBeGreaterThanOrEqual(
      before,
    );
    tickWorld(world, cmds());
    expect(snapBuilding(world, smith).prodProgress01!).toBeGreaterThan(before);
  });
});

describe("unitSnapshots: the farmer's year", () => {
  const snapOf = (world: World, id: number): UnitSnapshot => {
    for (const snap of unitSnapshots(world)) if (snap.id === id) return snap;
    throw new Error(`unit ${id} is not in the snapshot`);
  };
  const farmAt = (tick: number) => {
    const world = bareWorld();
    world.tick = tick;
    const farm = placeBuiltBuilding(world, BuildingTypeId.wheatFarm, 0, 30, 30);
    const farmer = staffBuilding(world, farm);
    return {world, farm, farmer};
  };

  it('mows while a sheaf is being cut, and stands while the farm is dry', () => {
    const {world, farm, farmer} = farmAt(0);
    expect(snapOf(world, farmer.id).workKind).toBe(WORK.mow);
    expect(snapOf(world, farmer.id).action).toBe(ACTION.idle);
    farm.prodTicksLeft = 50;
    expect(snapOf(world, farmer.id).action).toBe(ACTION.work);
  });

  it('sows down his lanes through the fall, batch or none', () => {
    const {world, farm, farmer} = farmAt(SOW_FROM * YEAR_TICKS);
    expect(snapOf(world, farmer.id).workKind).toBe(WORK.sow);
    expect(snapOf(world, farmer.id).action).toBe(ACTION.work);
    farm.paused = true;
    expect(snapOf(world, farmer.id).action).toBe(ACTION.idle);
  });

  it('asks for nobody while the field lies fallow', () => {
    const {world, farm} = farmAt(FALLOW_FROM * YEAR_TICKS);
    farm.workerId = undefined;
    expect(snapBuilding(world, farm).staffing).toBeUndefined();
    // ...nor for his scythe, which the castle's card would otherwise count
    // as a tool the village lacks all winter.
    expect(snapPlayers(world)[0]!.toolWants).toEqual({});
    world.tick = GROW_FROM * YEAR_TICKS;
    expect(snapBuilding(world, farm).staffing).toBe(StaffingState.needed);
    expect(snapPlayers(world)[0]!.toolWants).toEqual({[GoodId.scythe]: 1});
  });
});

/**
 * Which way a working man is turned. The renderer can only face a unit by
 * the ground it covered, so anyone who stops to work keeps the yaw he
 * walked up in — and a builder whose road reached his site from the far
 * side hammered the entire house up with his back to it. The sim publishes
 * the bearing to the work in the same bytes a fight uses.
 */
describe('unitSnapshots: which way a worker faces', () => {
  const snapOf = (world: World, id: number): UnitSnapshot => {
    for (const snap of unitSnapshots(world)) if (snap.id === id) return snap;
    throw new Error(`unit ${id} is not in the snapshot`);
  };

  /**
   * A site with every load in, its borrowed hammer in hand, and a builder
   * parked east of the frame. The hammer goes into `inputs` and comes out
   * of `siteNeeds` together, the way a delivery leaves it
   * (systems/logistics.ts deliver) — the frame cannot rise without it.
   */
  const builderEastOfHisSite = (world: World): Unit => {
    const site = placeSite(world, BuildingTypeId.woodcutter, 0, 30, 30);
    site.siteNeeds = {}; // every load delivered: he is hammering, not waiting
    site.inputs[GoodId.hammer] = 1;
    const builder = spawnUnit(
      world,
      UnitTypeId.worker,
      0,
      site.x + site.w + 0.5,
      site.y + site.h / 2,
    );
    bindWorker(site, builder);
    return builder;
  };

  it('turns a hammering builder toward the frame he is raising', () => {
    const world = bareWorld();
    const builder = builderEastOfHisSite(world);
    const snap = snapOf(world, builder.id);
    expect(snap.action).toBe(ACTION.work);
    expect(snap.workKind).toBe(WORK.hammer);
    // The site is due WEST of him: atan2(-1, 0) is three quarters of a turn
    // in the renderer's convention (yaw 0 faces +y), so 3 * 256 / 4.
    expect(snap.facing).toBe(192);
    // ...and the range byte off zero is what tells the renderer the bearing
    // means something this publish.
    expect(snap.targetDist).toBeGreaterThan(0);
  });

  it('turns a builder raising the part of the frame that is paid for', () => {
    // A site rises as far as its deliveries have bought (systems/
    // construction.ts), so a builder with a bill still open is working, not
    // waiting: the sim is adding ticks to this frame. Reading "a good is
    // still owed" as "idle" — the all-or-nothing rule from before sites
    // rose incrementally — stood him at the wall through the whole
    // part-paid stretch of every build, hammer down and, because the work
    // bearing rides on this same action, facing whichever way he walked up.
    const world = bareWorld();
    const builder = builderEastOfHisSite(world);
    const site = world.buildings.get(builder.homeId!)!;
    const def = BUILDING_DEFS[site.type];
    site.siteNeeds = {[GoodId.wood]: 1}; // one load short of the bill
    expect(paidBuildTicks(site, def)).toBeGreaterThan(0); // ...and rising
    const snap = snapOf(world, builder.id);
    expect(snap.action).toBe(ACTION.work);
    expect(snap.workKind).toBe(WORK.hammer);
    expect(snap.facing).toBe(192);
    expect(snap.targetDist).toBeGreaterThan(0);
  });

  it('leaves a builder with nothing bought yet facing where he likes', () => {
    const world = bareWorld();
    const builder = builderEastOfHisSite(world);
    const site = world.buildings.get(builder.homeId!)!;
    // The whole bill outstanding: the frame has bought no height at all, so
    // there is nothing for him to raise and he stands as he pleases.
    site.siteNeeds = {...BUILDING_DEFS[site.type].cost};
    const snap = snapOf(world, builder.id);
    expect(snap.action).not.toBe(ACTION.work);
    expect(snap.facing).toBe(0);
    expect(snap.targetDist).toBe(0);
  });

  it('leaves a builder at a frame already raised to what it paid for', () => {
    const world = bareWorld();
    const builder = builderEastOfHisSite(world);
    const site = world.buildings.get(builder.homeId!)!;
    const def = BUILDING_DEFS[site.type];
    site.siteNeeds = {[GoodId.wood]: 1};
    // Every bought tick already in the frame: the next one waits on the
    // next load, and so does he.
    site.buildProgress = paidBuildTicks(site, def);
    expect(snapOf(world, builder.id).action).not.toBe(ACTION.work);
  });

  it('leaves a builder whose hammer has not arrived standing', () => {
    // The tool is a precondition, not a share of the bill: the sim adds no
    // tick without it, so neither does the man swing.
    const world = bareWorld();
    const builder = builderEastOfHisSite(world);
    const site = world.buildings.get(builder.homeId!)!;
    site.inputs[GoodId.hammer] = 0;
    expect(snapOf(world, builder.id).action).not.toBe(ACTION.work);
  });

  it('leaves a builder at a halted site standing', () => {
    const world = bareWorld();
    const builder = builderEastOfHisSite(world);
    world.buildings.get(builder.homeId!)!.paused = true;
    expect(snapOf(world, builder.id).action).not.toBe(ACTION.work);
  });

  it('shows the man swinging while the sim raises a part-paid frame', () => {
    // The same rule down the real path, since the cases above set the
    // site's books by hand: half a woodcutter's planks on the shelf and
    // the hammer beside them, and nothing else touched. The village hauls
    // what it has, a builder is recruited to the bought work and the frame
    // climbs toward half height with three planks still owed — and that is
    // the stretch the renderer used to stand him through.
    const world = bareWorld();
    addStorehouse(world, 34, 30, {[GoodId.wood]: 3, [GoodId.hammer]: 1});
    addSerf(world, 34, 32);
    addSerf(world, 35, 32);
    const site = placeSite(world, BuildingTypeId.woodcutter, 0, 30, 30);
    const def = BUILDING_DEFS[site.type];
    let ticks = 0;
    while ((site.buildProgress ?? 0) === 0 && ticks++ < def.buildTicks * 4) {
      tickWorld(world, []);
    }
    expect(site.buildProgress).toBeGreaterThan(0); // the frame is going up...
    expect(site.siteNeeds?.[GoodId.wood]).toBeGreaterThan(0); // ...still owed
    const snap = snapOf(world, site.workerId!);
    expect(snap.action).toBe(ACTION.work);
    expect(snap.workKind).toBe(WORK.hammer);
    expect(snap.targetDist).toBeGreaterThan(0); // turned to the frame, not off it
  });

  it('turns a gatherer toward the tile he is working, not his hut', () => {
    const world = bareWorld();
    const hut = addBuiltHut(world, 30, 30);
    const worker = world.units.get(hut.workerId!)!;
    // Standing north of a tree with the hut somewhere else entirely.
    const tree = tileIdx(40, 41, world.map.size);
    addResourceTile(world, 40, 41);
    worker.x = 40.5;
    worker.y = 40.5;
    worker.task = {t: UnitTaskKind.gatherWork, tile: tree, until: 999};
    const snap = snapOf(world, worker.id);
    expect(snap.action).toBe(ACTION.work);
    // Due south of him: yaw 0 in this convention, and the range byte is
    // what separates that from "nothing to face".
    expect(snap.facing).toBe(0);
    expect(snap.targetDist).toBe(8); // one tile, in eighth-tiles
  });
});

describe('unitSnapshots: a villager with a knife', () => {
  const snapOf = (world: World, id: number): UnitSnapshot => {
    for (const snap of unitSnapshots(world)) if (snap.id === id) return snap;
    throw new Error(`unit ${id} is not in the snapshot`);
  };

  it('publishes the reflex as a fight, facing the man striking him', () => {
    const world = bareWorld();
    const serf = spawnUnit(world, UnitTypeId.serf, 0, 30.5, 30.5);
    const bandit = spawnUnit(world, UnitTypeId.bandit, BANDIT, 31.5, 30.5);
    // What retaliation leaves on him (systems/combat.ts landBlow): an
    // unordered civilian answering the man already cutting him down.
    serf.targetId = bandit.id;
    serf.targetIsBuilding = false;
    const snap = snapOf(world, serf.id);
    expect(snap.action).toBe(ACTION.fight);
    // Due east: a quarter turn in the renderer's convention (yaw 0 is +y).
    expect(snap.facing).toBe(64);
    expect(snap.targetDist).toBe(8); // one tile, in eighth-tiles
  });

  it('publishes an A-ordered villager hacking at a wall', () => {
    const world = bareWorld();
    const serf = spawnUnit(world, UnitTypeId.serf, 0, 30.5, 30.5);
    const camp = placeBuiltBuilding(
      world,
      BuildingTypeId.banditCamp,
      BANDIT,
      31,
      30,
    );
    serf.task = {t: UnitTaskKind.raid, buildingId: camp.id};
    serf.targetId = camp.id;
    serf.targetIsBuilding = true;
    const snap = snapOf(world, serf.id);
    expect(snap.action).toBe(ACTION.fight);
    expect(snap.targetDist).toBeGreaterThan(0);
  });

  it('leaves a hauler with no fight on facing whatever he likes', () => {
    const world = bareWorld();
    const serf = spawnUnit(world, UnitTypeId.serf, 0, 30.5, 30.5);
    spawnUnit(world, UnitTypeId.bandit, BANDIT, 31.5, 30.5);
    const snap = snapOf(world, serf.id);
    expect(snap.action).not.toBe(ACTION.fight);
    expect(snap.targetDist).toBe(0);
  });

  it('drops the bearing once his target is out of his reach', () => {
    const world = bareWorld();
    const serf = spawnUnit(world, UnitTypeId.serf, 0, 30.5, 30.5);
    const bandit = spawnUnit(world, UnitTypeId.bandit, BANDIT, 36.5, 30.5);
    serf.targetId = bandit.id; // a target he cannot reach is not a fight
    serf.targetIsBuilding = false;
    const snap = snapOf(world, serf.id);
    expect(snap.action).not.toBe(ACTION.fight);
    expect(snap.targetDist).toBe(0);
  });
});
