import {describe, expect, it} from 'vitest';
import {tileIdx} from '../shared/grid.ts';
import * as CommandKind from './commandKindEnum.ts';
import type {SimCommand} from './commands.ts';
import {AI_STRATEGIES} from './defs/aiStrategies.ts';
import * as AiStrategyId from './defs/aiStrategyIdEnum.ts';
import * as BuildingTypeId from './defs/buildingTypeIdEnum.ts';
import * as DifficultyId from './defs/difficultyEnum.ts';
import * as UnitTypeId from './defs/unitTypeIdEnum.ts';
import {BANDIT} from './entities.ts';
import type {Building} from './entities.ts';
import {findPathToAdjacent, tileStepCost} from './path.ts';
import {
  AI_INTEL,
  AI_WAR,
  ALL_WAR_BEHAVIORS,
  AiBrain,
  cheapestRoad,
  doorstepOf,
} from './systems/ai.ts';
import {
  addBuiltHut,
  addSerf,
  addStorehouse,
  bareWorld,
  cmds,
} from './testUtils.ts';
import {tickWorld} from './tick.ts';
import type {Unit} from './units.ts';
import * as UnitTaskKind from './unitTaskKindEnum.ts';
import * as WarBehaviorId from './warBehaviorIdEnum.ts';
import type {World} from './world.ts';
import {placeBuiltBuilding, spawnUnit} from './world.ts';

/**
 * The war behaviors (warBehaviorIdEnum, AI_WAR): the reactive verbs that
 * make a seat visibly answer the match. What is under test is that each
 * verb fires when its situation holds, stands down when it does not, and
 * leaves the fingerprints warReport() promises — whether the verbs WIN is
 * the bake-off's question, not this file's.
 */

const BASE = 10;

function village(): World {
  const world = bareWorld(1, 3);
  addStorehouse(world, BASE, BASE, {});
  return world;
}

function knights(world: World, n: number, owner = 0, x = BASE - 2): Unit[] {
  const out: Unit[] = [];
  for (let i = 0; i < n; i++)
    out.push(spawnUnit(world, UnitTypeId.knight, owner, x + i * 0.1, BASE - 2));
  return out;
}

type Move = {
  kind: typeof CommandKind.moveUnits;
  unitIds: number[];
  x: number;
  y: number;
  attack?: true | 'half';
};
const moves = (commands: SimCommand[]): Move[] =>
  commands.filter(c => c.kind === CommandKind.moveUnits) as Move[];

describe('harassment sorties', () => {
  it('sends a walk-in-quiet party at a rival economy building', () => {
    const world = village();
    addBuiltHut(world, BASE + 8, BASE, false, 1);
    knights(world, 5); // above the steward's party of four, below its bar
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.steward],
      world.map.size,
    );
    world.tick = 1300; // past the steward's 1200-tick harass cooldown
    const sortie = moves(brain.decide(world)).find(m => m.attack === 'half');
    expect(sortie).toBeDefined();
    expect(sortie!.unitIds).toHaveLength(4);
    expect(brain.warReport().sorties).toBe(1);
  });

  it("leaves a fallen rival's village alone", () => {
    // The village a castle fell out from under. Losing the storehouse is
    // elimination (systems/victory.ts) and what stands afterwards is a
    // mill grinding for nobody: burning a shed there spends a party, the
    // harass cooldown and the walk, and buys back nothing. Every other
    // read of a rival already skips the dead; the sortie was the errand
    // still walking out to a village with no one left to feel it.
    const world = village();
    addBuiltHut(world, BASE + 8, BASE, false, 1);
    knights(world, 5);
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.steward],
      world.map.size,
    );
    world.tick = 1300;
    world.players[1]!.alive = false;
    expect(moves(brain.decide(world)).find(m => m.attack === 'half')).toBe(
      undefined,
    );
    expect(brain.warReport().sorties).toBe(0);
  });

  it("turns a sortie home when its target's lord falls mid-walk", () => {
    // Launched at a living rival and overtaken by somebody else's assault.
    // Counted a strike rather than a withdrawal: the errand ended because
    // what it was aimed at stopped mattering, not because the party broke.
    const world = village();
    addBuiltHut(world, BASE + 8, BASE, false, 1);
    knights(world, 5);
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.steward],
      world.map.size,
    );
    world.tick = 1300;
    expect(
      moves(brain.decide(world)).find(m => m.attack === 'half'),
    ).toBeDefined();
    world.players[1]!.alive = false;
    world.tick += 20;
    const home = moves(brain.decide(world)).find(
      m => m.attack === undefined && m.unitIds.length === 4,
    );
    expect(home).toBeDefined();
    expect(brain.warReport().sortieStrikes).toBe(1);
  });

  it('a personality without harass never harasses', () => {
    const world = village();
    addBuiltHut(world, BASE + 8, BASE, false, 1);
    knights(world, 6);
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.abbot],
      world.map.size,
    );
    world.tick = 5000;
    brain.decide(world);
    expect(brain.warReport().sorties).toBe(0);
  });

  it('pulls the party home the beat its target falls, and counts the strike', () => {
    const world = village();
    const hut = addBuiltHut(world, BASE + 8, BASE, false, 1);
    knights(world, 5);
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.steward],
      world.map.size,
    );
    world.tick = 1300;
    const party = moves(brain.decide(world)).find(m => m.attack === 'half')!;
    hut.dead = true;
    world.tick += 20;
    const home = moves(brain.decide(world)).find(
      m => m.attack === undefined && m.unitIds.length === party.unitIds.length,
    );
    expect(home).toBeDefined();
    expect(home!.unitIds).toEqual(party.unitIds);
    expect(brain.warReport().sortieStrikes).toBe(1);
    expect(brain.warReport().sortieWithdrawals).toBe(0);
  });

  it('never launches a party its own withdrawal gate would break at the door', () => {
    // The oscillation this pins: #launchSortie used to pick its target
    // blind, and #manageSortie read the defenders one beat later — so a
    // seat facing a garrisoned rival launched and recalled a party every
    // harass clock, a twenty-tick walk out the gate and back, all match.
    const world = village();
    const hut = addBuiltHut(world, BASE + 8, BASE, false, 1);
    knights(world, 5);
    // A defense the party of four cannot survive, standing at the hut in
    // the castle's own light.
    for (let i = 0; i < 8; i++)
      spawnUnit(
        world,
        UnitTypeId.knight,
        1,
        hut.x + 0.5,
        hut.y + 1.5 + i * 0.1,
      );
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.steward],
      world.map.size,
    );
    brain.setStancePolicy(false);
    world.tick = 1300;
    expect(
      moves(brain.decide(world)).find(m => m.attack === 'half'),
    ).toBeUndefined();
    expect(brain.warReport().sorties).toBe(0);
  });

  it('avenges the rival whose raid last reached the yard, not the nearest', () => {
    const world = village();
    addBuiltHut(world, BASE + 6, BASE, false, 1); // rival 1: nearer
    const grudgeHut = addBuiltHut(world, BASE + 9, BASE, false, 2);
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.steward],
      world.map.size,
    );
    // Rival 2 raids: three of theirs at the gates in one look.
    const raiders = knights(world, 3, 2, BASE + 2);
    world.tick = 100;
    brain.decide(world);
    for (const r of raiders) r.dead = true;
    // The next muster window: the sortie goes for the grudge's hut.
    knights(world, 5);
    world.tick = 1300;
    const sortie = moves(brain.decide(world)).find(m => m.attack === 'half');
    expect(sortie).toBeDefined();
    expect(sortie!.x).toBe(Math.floor(grudgeHut.x + grudgeHut.w / 2));
  });
});

describe('outpost defense', () => {
  it('sends idle soldiers at a raider on a far building', () => {
    const world = village();
    const mine = addBuiltHut(world, BASE + 20, BASE, false, 0);
    spawnUnit(world, UnitTypeId.knight, 1, BASE + 21.5, BASE + 1.5);
    knights(world, 4);
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.steward],
      world.map.size,
    );
    world.tick = 500;
    const call = moves(brain.decide(world)).find(
      m => m.attack === true && m.x === Math.floor(mine.x + mine.w / 2),
    );
    expect(call).toBeDefined();
    expect(call!.unitIds.length).toBeLessThanOrEqual(3);
    expect(brain.warReport().outpostDefenses).toBe(1);
  });

  it('leaves a building inside the homeGuard belt to the homeGuard', () => {
    const world = village();
    addBuiltHut(world, BASE + 6, BASE, false, 0); // inside outpostRange
    spawnUnit(world, UnitTypeId.knight, 1, BASE + 7.5, BASE + 1.5);
    knights(world, 4);
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.warlord], // no fortify break to muddy it
      world.map.size,
    );
    world.tick = 500;
    brain.decide(world);
    expect(brain.warReport().outpostDefenses).toBe(0);
  });
});

describe('the losing march', () => {
  /** March twelve knights at a found castle, then gut the army. */
  function routedMarch(id: AiStrategyId.steward | AiStrategyId.warlord): {
    world: World;
    brain: AiBrain;
  } {
    const world = village();
    addStorehouse(world, BASE + 8, BASE, {}, 1);
    const army = knights(world, 12);
    const brain = new AiBrain(0, AI_STRATEGIES[id], world.map.size);
    // The retreat is the subject; the herald would hold the march it needs.
    brain.setWarBehaviors([WarBehaviorId.retreatMarch]);
    world.tick = 1500; // past dwell and every cooldown: the march fires
    const marched = moves(brain.decide(world)).some(
      m => m.unitIds.length === 12,
    );
    expect(marched).toBe(true);
    // The assault goes badly: eight fall, and a garrison stands revealed.
    for (const u of army.slice(0, 8)) u.dead = true;
    knights(world, 10, 1, BASE + 7);
    world.tick += 40;
    return {world, brain};
  }

  it('a steward turns home under a quarter odds at half strength', () => {
    const {world, brain} = routedMarch(AiStrategyId.steward);
    const survivors = moves(brain.decide(world)).find(
      m => m.attack === undefined && m.unitIds.length === 4,
    );
    expect(survivors).toBeDefined();
    expect(brain.warReport().marchRetreats).toBe(1);
  });

  it('a warlord never does', () => {
    const {world, brain} = routedMarch(AiStrategyId.warlord);
    brain.decide(world);
    expect(brain.warReport().marchRetreats).toBe(0);
  });

  it('men in the home yard do not get a vote on a rout in the field', () => {
    // "Under half the strength it left with" is about the column, and the
    // barracks keeps working while the column is away. Read off the whole
    // roster — as this once was — four survivors plus four fresh recruits
    // read as eight of twelve and the broken march marched on.
    const {world, brain} = routedMarch(AiStrategyId.steward);
    knights(world, 4); // the shift that finished while the assault died
    const survivors = moves(brain.decide(world)).find(
      m => m.attack === undefined && m.unitIds.length === 4,
    );
    expect(survivors).toBeDefined();
    expect(brain.warReport().marchRetreats).toBe(1);
  });
});

describe('the wiped march', () => {
  /** The rival castle's tile, as the all-in march orders it. */
  const CASTLE = {x: BASE + 9, y: BASE + 1};
  const marchesOn = (commands: SimCommand[]): Move | undefined =>
    moves(commands).find(m => m.x === CASTLE.x && m.y === CASTLE.y);

  /** March `n` knights at a found castle and lose every one of them. */
  function wipedMarch(
    tier: DifficultyId.easy | DifficultyId.normal | DifficultyId.hard,
    n: number,
  ): {world: World; brain: AiBrain} {
    const world = village();
    addStorehouse(world, BASE + 8, BASE, {}, 1);
    const army = knights(world, n);
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.warlord],
      world.map.size,
      tier,
    );
    brain.setWarBehaviors([WarBehaviorId.wipedMarch]);
    world.tick = 1500; // past dwell and every cooldown: the march fires
    expect(marchesOn(brain.decide(world))?.unitIds.length).toBe(n);
    for (const u of army) u.dead = true;
    world.tick += 40;
    expect(marchesOn(brain.decide(world))).toBeUndefined();
    return {world, brain};
  }

  it('the same number does not march twice, and one more does', () => {
    // The played case (seed 55973911): three knights at a tower and an
    // army, every cooldown, for twenty thousand ticks. What died is the
    // lesson — the next march on that castle wants more than that.
    const {world, brain} = wipedMarch(DifficultyId.hard, 6);
    expect(brain.warReport().wipes).toBe(1);
    knights(world, 6);
    world.tick += 2000; // past the attack cooldown, short of impatience
    expect(marchesOn(brain.decide(world))).toBeUndefined();
    knights(world, 1, 0, BASE + 1);
    world.tick += 40;
    expect(marchesOn(brain.decide(world))?.unitIds.length).toBe(7);
  });

  it('outranks the growth-stall clamp that was feeding the men', () => {
    // An army that cannot grow past what already died is not "as big as
    // it is getting", it is known to be too small: the clamp that drops
    // the bar to whatever stands does not get to march it.
    const {world, brain} = wipedMarch(DifficultyId.hard, 6);
    knights(world, 3);
    world.tick += 6000; // past growthStallAfter, short of staleAfter
    expect(marchesOn(brain.decide(world))).toBeUndefined();
  });

  it('is a lesson about one castle, not about marching', () => {
    const {world, brain} = wipedMarch(DifficultyId.hard, 6);
    // The castle that wiped the march falls to someone else: nothing to
    // remember, and the next target is marched on at the bar.
    const castle = [...world.buildings.values()].find(b => b.owner === 1)!;
    castle.dead = true;
    addStorehouse(world, BASE, BASE + 8, {}, 2);
    knights(world, 6);
    world.tick += 2000;
    const next = moves(brain.decide(world)).find(
      m => m.x === BASE + 1 && m.y === BASE + 9,
    );
    expect(next?.unitIds.length).toBe(6);
  });

  it('a recruit standing in the yard is not a survivor of the march', () => {
    // The bug this file exists to keep out. The lesson used to be filed
    // off the seat's whole ROSTER — "no soldier of mine is alive" — and a
    // barracks does not stop while the column is away, so one man finishing
    // his training at home kept the count off zero and a march that lost
    // every man in the field recorded nothing. Played out on seed 42945388:
    // the lower-left seat marched six, five died, a spearman came off the
    // line, and it went back to the same castle with three men. Twice.
    const world = village();
    addStorehouse(world, BASE + 8, BASE, {}, 1);
    const party = knights(world, 6);
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.warlord],
      world.map.size,
      DifficultyId.hard,
    );
    brain.setWarBehaviors([WarBehaviorId.wipedMarch]);
    world.tick = 1500;
    expect(marchesOn(brain.decide(world))?.unitIds.length).toBe(6);
    // Every man who marched is dead — and the yard has a fresh one, who
    // was never on the march and cannot speak to how it went.
    for (const u of party) u.dead = true;
    knights(world, 1, 0, BASE + 1);
    world.tick += 40;
    expect(marchesOn(brain.decide(world))).toBeUndefined();
    expect(brain.warReport().wipes).toBe(1);
    // ...so six is now a number that has been tried. Six more wait.
    knights(world, 5);
    world.tick += 2000;
    expect(marchesOn(brain.decide(world))).toBeUndefined();
  });

  it('on normal the lesson is learned too; on easy it is not', () => {
    expect(wipedMarch(DifficultyId.normal, 6).brain.warReport().wipes).toBe(1);
    // Easy musters three higher, so it takes more men to get a march out.
    const {world, brain} = wipedMarch(DifficultyId.easy, 10);
    expect(brain.warReport().wipes).toBe(0);
    knights(world, 10);
    world.tick += 2000;
    expect(marchesOn(brain.decide(world))?.unitIds.length).toBe(10);
  });
});

describe('the flanking march', () => {
  /** A castle thirty tiles east, with a tower on the straight road to it
   * — and a hut of ours beside each, so the seat has laid eyes on both. */
  const CASTLE = {x: 40, y: 12};
  const TOWER = {x: 28, y: 11, w: 2, h: 2};
  // An archer's range from the wall, plus the margin the planner keeps
  // past it: a waypoint has to clear the reach the brain plans against,
  // not merely the tower's own.
  const REACH = 5 + 2 + AI_WAR.flankMargin;
  function towered(
    tier: DifficultyId.normal | DifficultyId.hard,
    tower = true,
  ): {world: World; brain: AiBrain; army: Unit[]} {
    const world = village();
    addStorehouse(world, CASTLE.x, CASTLE.y, {}, 1);
    if (tower) {
      const t = placeBuiltBuilding(
        world,
        BuildingTypeId.guardTower,
        1,
        TOWER.x,
        TOWER.y,
      );
      t.garrison = 2;
      t.garrisonKind = UnitTypeId.archer;
    }
    addBuiltHut(world, 31, 15, false);
    addBuiltHut(world, 38, 16, false);
    const army = knights(world, 8, 0, BASE - 2);
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.warlord],
      world.map.size,
      tier,
    );
    brain.setWarBehaviors([WarBehaviorId.flankMarch]);
    world.tick = 1500;
    return {world, brain, army};
  }
  const towerDist = (x: number, y: number): number => {
    const px = Math.max(TOWER.x, Math.min(x + 0.5, TOWER.x + TOWER.w));
    const py = Math.max(TOWER.y, Math.min(y + 0.5, TOWER.y + TOWER.h));
    return Math.hypot(x + 0.5 - px, y + 0.5 - py);
  };
  const isCastle = (m: Move): boolean =>
    m.x === CASTLE.x + 1 && m.y === CASTLE.y + 1;

  it('walks round a known tower in legs, and only then at the castle', () => {
    const {world, brain, army} = towered(DifficultyId.hard);
    const legs: Move[] = [];
    for (let i = 0; i < 12; i++) {
      const order = moves(brain.decide(world)).find(
        m => m.unitIds.length === 8,
      );
      expect(order, `leg ${i}`).toBeDefined();
      legs.push(order!);
      if (isCastle(order!)) break;
      // The army walks the leg (teleported: the sim is not under test).
      for (const u of army) {
        u.x = order!.x + 0.5;
        u.y = order!.y + 0.5;
        u.task = {t: 1, until: world.tick};
      }
      world.tick += 40;
    }
    expect(legs.length).toBeGreaterThan(1);
    expect(isCastle(legs[legs.length - 1]!)).toBe(true);
    // Every waypoint stands outside the tower's arrows.
    for (const leg of legs.slice(0, -1))
      expect(towerDist(leg.x, leg.y)).toBeGreaterThan(REACH);
    expect(brain.warReport().flanked).toBe(1);
  });

  it('walks the column down the next leg, not the yard', () => {
    // The barracks keeps working while the column is away, and the next
    // leg is an order to the men who walked out — not to whoever happens
    // to be standing in the yard when it is given. Sweeping them in left
    // recruits the retreat rule and the wipe lesson do not count as
    // marchers walking on at the garrison after the column turned home,
    // and dragged the column's middle back towards the storehouse, which
    // is the thing "has it reached the waypoint" is measured on.
    const {world, brain, army} = towered(DifficultyId.hard);
    const first = moves(brain.decide(world)).find(m => m.unitIds.length === 8);
    expect(first).toBeDefined();
    for (const u of army) {
      u.x = first!.x + 0.5;
      u.y = first!.y + 0.5;
      u.task = {t: UnitTaskKind.idle, until: world.tick};
    }
    const yard = knights(world, 3); // the shift that finished behind them
    world.tick += 40;
    const next = moves(brain.decide(world)).find(m => m.unitIds.length >= 8);
    expect(next?.unitIds.length).toBe(8);
    for (const u of yard) expect(next?.unitIds).not.toContain(u.id);
  });

  it("plans in the sim's own metric: with no tower, the sim's road exactly", () => {
    // The planner's "is the shortest road under a tower" is only worth
    // asking of the road the army will actually walk — eight neighbours,
    // no corner cut past a blocked tile, √2 diagonals, the road under
    // each step — so with no danger it has to cost what path.ts's own
    // answer costs, obstacles and all.
    const world = village();
    const size = world.map.size;
    for (let y = 4; y < 20; y++) world.map.blocked[tileIdx(24, y, size)] = 1;
    for (let x = 12; x < 30; x++) world.map.pathLevel[tileIdx(x, 14, size)] = 2;
    const door = {x: 40, y: 12, w: 3, h: 3};
    const road = cheapestRoad(world.map, tileIdx(8, 8, size), door, null);
    const sim = findPathToAdjacent(world.map, 8, 8, 40, 12, 3, 3);
    expect(road).not.toBeNull();
    expect(sim).not.toBeNull();
    const costOf = (steps: number[], from: number): number => {
      let total = 0;
      let prev = from;
      for (const i of steps) {
        const dx = Math.abs((i % size) - (prev % size));
        const dy = Math.abs(Math.floor(i / size) - Math.floor(prev / size));
        total += (dx && dy ? Math.SQRT2 : 1) * tileStepCost(world.map, i);
        prev = i;
      }
      return total;
    };
    // The planner's road starts with its start tile; the sim's leaves it out.
    expect(costOf(road!.slice(1), road![0]!)).toBeCloseTo(
      costOf(sim!, tileIdx(8, 8, size)),
      9,
    );
  });

  it('marches straight when no tower stands on the road', () => {
    const {world, brain} = towered(DifficultyId.hard, false);
    const order = moves(brain.decide(world)).find(m => m.unitIds.length === 8);
    expect(order && isCastle(order)).toBe(true);
    expect(brain.warReport().flanked).toBe(0);
  });

  it('marches straight when the only road runs under the tower', () => {
    // A corridor one tile wide, the whole of it in the tower's reach: the
    // road with the arrows priced in is the same road, so there is nothing
    // to go round and no flank to count.
    const {world, brain} = (() => {
      const w = village();
      addStorehouse(w, CASTLE.x, CASTLE.y, {}, 1);
      const size = w.map.size;
      for (let y = 0; y < size; y++) {
        if (y === 15) continue;
        for (let x = 18; x < 39; x++) w.map.blocked[tileIdx(x, y, size)] = 1;
      }
      const t = placeBuiltBuilding(
        w,
        BuildingTypeId.guardTower,
        1,
        TOWER.x,
        TOWER.y,
      );
      t.garrison = 2;
      t.garrisonKind = UnitTypeId.archer;
      addBuiltHut(w, 31, 17, false);
      addBuiltHut(w, 38, 17, false);
      knights(w, 8, 0, BASE - 2);
      const b = new AiBrain(
        0,
        AI_STRATEGIES[AiStrategyId.warlord],
        w.map.size,
        DifficultyId.hard,
      );
      b.setWarBehaviors([WarBehaviorId.flankMarch]);
      w.tick = 1500;
      return {world: w, brain: b};
    })();
    const order = moves(brain.decide(world)).find(m => m.unitIds.length === 8);
    expect(order && isCastle(order)).toBe(true);
    expect(brain.warReport().flanked).toBe(0);
  });

  it("is hard's alone", () => {
    const {world, brain} = towered(DifficultyId.normal);
    const order = moves(brain.decide(world)).find(m => m.unitIds.length === 8);
    expect(order && isCastle(order)).toBe(true);
  });
});

describe('the yard before the wall', () => {
  /** A rival castle thirty tiles east, found (a hut of ours beside it),
   * and eight knights at home ready to march on it. */
  const CASTLE = {x: 40, y: 12};
  function readyToStorm(tier: DifficultyId.normal | DifficultyId.hard): {
    world: World;
    brain: AiBrain;
    army: Unit[];
    castle: Building;
  } {
    const world = village();
    const castle = addStorehouse(world, CASTLE.x, CASTLE.y, {}, 1);
    addBuiltHut(world, 38, 16, false);
    const army = knights(world, 8, 0, BASE - 2);
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.warlord],
      world.map.size,
      tier,
    );
    brain.setWarBehaviors([WarBehaviorId.clearYard]);
    world.tick = 1500;
    return {world, brain, army, castle};
  }
  const door = (world: World): {x: number; y: number} => {
    const i = doorstepOf(world.map.size, CASTLE);
    return {x: i % world.map.size, y: Math.floor(i / world.map.size)};
  };
  const isWall = (m: Move): boolean =>
    m.x === CASTLE.x + 1 && m.y === CASTLE.y + 1 && m.attack === undefined;
  /** The march has landed: every man stands at the doorstep. */
  function arrive(world: World, army: Unit[]): void {
    const at = door(world);
    for (const [i, u] of army.entries()) {
      u.x = at.x + 0.5 + (i % 4) * 0.3;
      u.y = at.y + 0.5 + Math.floor(i / 4) * 0.3;
      u.task = {t: UnitTaskKind.idle, until: world.tick};
    }
    world.tick += 40;
  }

  it('marches on the yard, not the wall', () => {
    const {world, brain} = readyToStorm(DifficultyId.hard);
    const order = moves(brain.decide(world)).find(m => m.unitIds.length === 8);
    expect(order).toMatchObject({attack: true, ...door(world)});
  });

  it('turns on the storehouse once nobody holds the yard', () => {
    const {world, brain, army} = readyToStorm(DifficultyId.hard);
    brain.decide(world);
    arrive(world, army);
    const raze = moves(brain.decide(world)).find(isWall);
    const byId = (a: number, b: number): number => a - b;
    expect(raze?.unitIds.slice().sort(byId)).toEqual(
      army.map(u => u.id).sort(byId),
    );
    expect(brain.warReport().yardFights).toBe(0);
  });

  it('turns off the wall the beat a real force stands in the yard', () => {
    const {world, brain, army, castle} = readyToStorm(DifficultyId.hard);
    brain.decide(world);
    arrive(world, army);
    for (const u of army)
      u.task = {t: UnitTaskKind.raid, buildingId: castle.id};
    for (let i = 0; i < 3; i++)
      spawnUnit(world, UnitTypeId.spearman, 1, CASTLE.x + 1 + i, CASTLE.y + 4);
    const order = moves(brain.decide(world)).find(m => m.unitIds.length === 8);
    expect(order).toMatchObject({attack: true, ...door(world)});
    expect(brain.warReport().yardFights).toBe(1);
  });

  it('a straggler is not a garrison: the raze goes on', () => {
    // The base race this pins: both armies at each other's storehouse and
    // one man of theirs left at home. Turning the whole column on him
    // handed the rival's raid the race.
    const {world, brain, army, castle} = readyToStorm(DifficultyId.hard);
    brain.decide(world);
    arrive(world, army);
    for (const u of army)
      u.task = {t: UnitTaskKind.raid, buildingId: castle.id};
    spawnUnit(world, UnitTypeId.spearman, 1, CASTLE.x + 1, CASTLE.y + 4);
    expect(moves(brain.decide(world))).toEqual([]);
    expect(brain.warReport().yardFights).toBe(0);
  });

  it('leaves a man walking out of the line to walk', () => {
    // A plain move under a storm is micro pulling the wounded back: sending
    // him straight at the storehouse again undoes the step on the beat it
    // was taken.
    const {world, brain, army} = readyToStorm(DifficultyId.hard);
    brain.decide(world);
    arrive(world, army);
    army[0]!.task = {t: UnitTaskKind.move};
    const raze = moves(brain.decide(world)).find(isWall);
    expect(raze?.unitIds).not.toContain(army[0]!.id);
    expect(raze?.unitIds.length).toBe(7);
  });

  it('a bandit camp is stormed as it always was', () => {
    const world = village();
    const camp = placeBuiltBuilding(
      world,
      BuildingTypeId.banditCamp,
      BANDIT,
      CASTLE.x,
      CASTLE.y,
    );
    addBuiltHut(world, 38, 16, false);
    knights(world, 8, 0, BASE - 2);
    // Nobody else left standing: the camp is the war (a Warlord passes a
    // camp over while a rival lives — see pickAttackTarget).
    for (const p of world.players) if (p.id !== 0) p.alive = false;
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.warlord],
      world.map.size,
      DifficultyId.hard,
    );
    brain.setWarBehaviors([WarBehaviorId.clearYard]);
    world.tick = 1500;
    const order = moves(brain.decide(world)).find(m => m.unitIds.length === 8);
    expect(order).toMatchObject({x: camp.x + 1, y: camp.y + 1});
    expect(order?.attack).toBeUndefined();
  });

  it("is hard's alone", () => {
    const {world, brain} = readyToStorm(DifficultyId.normal);
    const order = moves(brain.decide(world)).find(m => m.unitIds.length === 8);
    expect(order && isWall(order)).toBe(true);
  });
});

describe('the homeGuard and the march', () => {
  /** March twelve knights out at a found castle, with the reactive verbs
   * off so the recall branch is the only thing left to speak. */
  function marchedOut(): {world: World; brain: AiBrain} {
    const world = village();
    addStorehouse(world, BASE + 8, BASE, {}, 1);
    knights(world, 12);
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.abbot], // homeGuard 14: the belt under test
      world.map.size,
    );
    brain.setWarBehaviors([]); // no herald hold, no retreat: the recall is the subject
    brain.setStancePolicy(false);
    world.tick = 1500;
    const marched = moves(brain.decide(world)).some(
      m => m.unitIds.length === 12,
    );
    expect(marched).toBe(true);
    return {world, brain};
  }

  it('a straggler at the gates does not recall the march', () => {
    // The oscillation this pins: any lone rival fighter inside the belt
    // used to yank the whole announced assault home — herald, march,
    // recall, re-herald, for as long as anyone's stray patrol wandered by.
    const {world, brain} = marchedOut();
    spawnUnit(world, UnitTypeId.knight, 1, BASE + 0.5, BASE + 1.5);
    world.tick += 500; // past the rally cooldown, well short of re-muster
    expect(
      moves(brain.decide(world)).find(
        m => m.attack === true && m.unitIds.length === 12,
      ),
    ).toBeUndefined();
  });

  it('a real force at the gates still does', () => {
    const {world, brain} = marchedOut();
    for (let i = 0; i < AI_INTEL.minSighting; i++)
      spawnUnit(world, UnitTypeId.knight, 1, BASE + 0.5, BASE + 1.5 + i * 0.2);
    world.tick += 500;
    const recall = moves(brain.decide(world)).find(
      m => m.attack === true && m.unitIds.length === 12,
    );
    expect(recall).toBeDefined();
    expect(recall!.y).toBe(BASE + 1 + 4); // home: the castle rally point
  });
});

describe('the herald', () => {
  /** Twelve knights and a found rival castle: an assault worth announcing. */
  function assaultReady(): {world: World; brain: AiBrain} {
    const world = village();
    addStorehouse(world, BASE + 8, BASE, {}, 1);
    knights(world, 12);
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.steward],
      world.map.size,
    );
    world.tick = 1500;
    return {world, brain};
  }

  it('announces the assault, holds the lead, then marches', () => {
    const {world, brain} = assaultReady();
    const first = brain.decide(world);
    const heraldCmd = first.find(c => c.kind === CommandKind.herald);
    expect(heraldCmd).toBeDefined();
    expect(heraldCmd).toMatchObject({target: 1, count: 12});
    expect(moves(first)).toEqual([]); // the army stands while the words land
    expect(brain.warReport().heralds).toBe(1);
    // Inside the lead: still standing.
    world.tick += AI_WAR.heraldLead - 100;
    expect(moves(brain.decide(world)).some(m => m.unitIds.length === 12)).toBe(
      false,
    );
    // Past it: the march fires, once.
    world.tick += 200;
    expect(moves(brain.decide(world)).some(m => m.unitIds.length === 12)).toBe(
      true,
    );
    expect(brain.warReport().heralds).toBe(1);
  });

  it('only a rival castle is owed the courtesy — the dark is swept unannounced', () => {
    const world = village();
    // No rival buildings found: a full muster goes searching instead of
    // marching, and no herald sounds for it. (Camps take the same branch —
    // isPlayerOwner(target.owner) gates the announcement.)
    knights(world, 12);
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.steward],
      world.map.size,
    );
    world.tick = 1500;
    brain.decide(world);
    expect(brain.warReport().heralds).toBe(0);
  });
});

describe('the scout that runs', () => {
  it('flees at half blood, filing what it was sent for', () => {
    const world = village();
    knights(world, 3);
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.steward],
      world.map.size,
    );
    world.tick = 100;
    // Discovery appoints the fastest idle soldier and walks him out.
    const errand = moves(brain.decide(world)).find(m => m.unitIds.length === 1);
    expect(errand).toBeDefined();
    const scout = world.units.get(errand!.unitIds[0]!)!;
    scout.hp = 30; // under half of a knight's 120
    world.tick += 20;
    const flight = moves(brain.decide(world)).find(
      m => m.unitIds.length === 1 && m.unitIds[0] === scout.id,
    );
    expect(flight).toBeDefined();
    expect(flight!.attack).toBeUndefined();
    expect(brain.warReport().scoutFled).toBe(1);
  });
});

describe('the last stand', () => {
  /**
   * A seat at the end of its rope: a storehouse, a village of serfs, no
   * soldier standing, no roof that could train one, and a raider in the
   * yard. Every gate the verb reads, held at once.
   */
  function doomed(serfs = 8): {world: World; brain: AiBrain; raider: Unit} {
    const world = village();
    for (let i = 0; i < serfs; i++)
      addSerf(world, BASE + 2 + (i % 4), BASE + 2);
    const raider = spawnUnit(world, UnitTypeId.bandit, BANDIT, BASE - 1, BASE);
    const brain = new AiBrain(
      0,
      AI_STRATEGIES[AiStrategyId.steward],
      world.map.size,
    );
    world.tick = 8000;
    return {world, brain, raider};
  }

  /** The order the stand gives: an attack-move naming villagers. */
  const standOf = (commands: SimCommand[], world: World): Move | undefined =>
    moves(commands).find(
      m =>
        m.attack === true &&
        m.unitIds.length > 0 &&
        m.unitIds.every(id => world.units.get(id)?.kind === UnitTypeId.serf),
    );

  it('sends the village at the raider when there is nothing else left', () => {
    const {world, brain, raider} = doomed();
    const stand = standOf(brain.decide(world), world);
    expect(stand).toBeDefined();
    expect(stand!.unitIds).toHaveLength(8);
    expect(stand!.x).toBe(Math.floor(raider.x));
    expect(stand!.y).toBe(Math.floor(raider.y));
    expect(brain.warReport().lastStands).toBe(1);
  });

  it('counts one stand, however many beats it is re-aimed over', () => {
    const {world, brain} = doomed();
    const first = standOf(brain.decide(world), world);
    expect(first).toBeDefined();
    // Apply it, so the mob is genuinely charging on the next beat.
    tickWorld(world, cmds(first!));
    expect(
      first!.unitIds.every(
        id => world.units.get(id)!.task.t === UnitTaskKind.attackMove,
      ),
    ).toBe(true);
    world.tick += 200;
    // Nobody new to send: the men already charging are left to their fight.
    expect(standOf(brain.decide(world), world)).toBeUndefined();
    expect(brain.warReport().lastStands).toBe(1);
  });

  it('holds its hand while one soldier still stands', () => {
    const {world, brain} = doomed();
    knights(world, 1, 0, BASE + 3);
    expect(standOf(brain.decide(world), world)).toBeUndefined();
    expect(brain.warReport().lastStands).toBe(0);
  });

  it('holds its hand for a soldier the walls just claimed', () => {
    // #manTowers takes an idle archer for the wall, and the march pool
    // leaves him out — but a man walking up to a tower is a man the seat
    // still has. Reading the pool as "no soldier" called the war lost
    // with an archer standing in the yard.
    const {world, brain} = doomed();
    placeBuiltBuilding(world, BuildingTypeId.guardTower, 0, BASE + 4, BASE + 4);
    spawnUnit(world, UnitTypeId.archer, 0, BASE + 4.5, BASE + 6.5);
    // The claim is silent — #manTowers adds him to its set and staffing
    // walks him up on its own — so what this asserts is the outcome: no
    // stand while he is alive. Against the march pool alone it fires.
    expect(standOf(brain.decide(world), world)).toBeUndefined();
    expect(brain.warReport().lastStands).toBe(0);
  });

  it('holds its hand for the archers already on the wall', () => {
    // A garrison is a count rather than units (staffing consumes the man),
    // so no unit scan can see these two at all.
    const {world, brain} = doomed();
    const tower = placeBuiltBuilding(
      world,
      BuildingTypeId.guardTower,
      0,
      BASE + 4,
      BASE + 4,
    );
    tower.garrison = 2;
    tower.garrisonKind = UnitTypeId.archer;
    expect(standOf(brain.decide(world), world)).toBeUndefined();
    expect(brain.warReport().lastStands).toBe(0);
  });

  it('stands anyway for a tower held by the levy — stones are not soldiers', () => {
    const {world, brain} = doomed();
    const tower = placeBuiltBuilding(
      world,
      BuildingTypeId.guardTower,
      0,
      BASE + 4,
      BASE + 4,
    );
    tower.garrison = 2;
    tower.garrisonKind = UnitTypeId.serf; // the levy the tower falls back on
    expect(standOf(brain.decide(world), world)).toBeDefined();
    expect(brain.warReport().lastStands).toBe(1);
  });

  it('holds its hand while a barracks could bring the army back', () => {
    const {world, brain} = doomed();
    placeBuiltBuilding(world, BuildingTypeId.barracks, 0, BASE + 6, BASE + 6);
    expect(standOf(brain.decide(world), world)).toBeUndefined();
    expect(brain.warReport().lastStands).toBe(0);
  });

  it('holds its hand with nobody at the gates', () => {
    const {world, brain, raider} = doomed();
    raider.dead = true;
    expect(standOf(brain.decide(world), world)).toBeUndefined();
    expect(brain.warReport().lastStands).toBe(0);
  });

  it('holds its hand when the village is too small to be a mob', () => {
    const {world, brain} = doomed(AI_WAR.standMin - 1);
    expect(standOf(brain.decide(world), world)).toBeUndefined();
    expect(brain.warReport().lastStands).toBe(0);
  });

  it('answers an enemy VILLAGE at the gates, not just enemy soldiers', () => {
    // The same change that gave this seat a knife gave one to the rival's
    // serfs. A gate that looked for soldiers would watch a mob of armed
    // villagers take the storehouse without ever calling the stand.
    const {world, brain, raider} = doomed();
    raider.dead = true; // no soldier anywhere near the base
    const mob = [];
    for (let i = 0; i < 3; i++) {
      const u = spawnUnit(world, UnitTypeId.serf, 1, BASE - 1 + i * 0.2, BASE);
      u.task = {t: UnitTaskKind.attackMove, destX: BASE, destY: BASE};
      mob.push(u);
    }
    const stand = standOf(brain.decide(world), world);
    expect(stand).toBeDefined();
    expect(stand!.x).toBe(Math.floor(mob[0]!.x));
    expect(brain.warReport().lastStands).toBe(1);
  });

  it('ignores an enemy village that is merely walking past', () => {
    // Armed is the test, not owned by a rival: a hauler on an errand is
    // not an attack, whatever else is true of the valley.
    const {world, brain, raider} = doomed();
    raider.dead = true;
    for (let i = 0; i < 3; i++)
      spawnUnit(world, UnitTypeId.serf, 1, BASE - 1 + i * 0.2, BASE);
    expect(standOf(brain.decide(world), world)).toBeUndefined();
    expect(brain.warReport().lastStands).toBe(0);
  });

  it('is silent for a seat the behavior is ablated on', () => {
    const {world, brain} = doomed();
    brain.setWarBehaviors(
      ALL_WAR_BEHAVIORS.filter(id => id !== WarBehaviorId.lastStand),
    );
    expect(standOf(brain.decide(world), world)).toBeUndefined();
    expect(brain.warReport().lastStands).toBe(0);
  });
});
