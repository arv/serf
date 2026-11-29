import {describe, expect, it} from 'vitest';
import * as CommandKind from './commandKindEnum.ts';
import {checkInvariants} from './debug/invariants.ts';
import {
  FALLOW_FROM,
  GROW_FROM,
  SOW_FROM,
  YEAR_TICKS,
  farmSeasonAt,
  farmSeasonLeft,
} from './defs/balance.ts';
import {BUILDING_DEFS, buildingDef} from './defs/buildings.ts';
import * as BuildingTypeId from './defs/buildingTypeIdEnum.ts';
import * as FarmSeason from './defs/farmSeasonEnum.ts';
import * as GoodId from './defs/goodIdEnum.ts';
import * as TechId from './defs/techIdEnum.ts';
import * as UnitTypeId from './defs/unitTypeIdEnum.ts';
import type {Building} from './entities.ts';
import {autoForgeIndex, postToolWanted} from './systems/production.ts';
import {
  addSerf,
  addStorehouse,
  bareWorld,
  cmds,
  staffBuilding,
} from './testUtils.ts';
import {tickWorld} from './tick.ts';
import {destroyBuilding, placeBuiltBuilding, type World} from './world.ts';

const SOW = SOW_FROM * YEAR_TICKS;
const FALLOW = FALLOW_FROM * YEAR_TICKS;
const GROW = GROW_FROM * YEAR_TICKS;

/** A staffed farm that never runs dry and never fills up: what is left is
 * the season and the clock. Returns the wheat it cut in `ticks`. */
function farmFor(world: World, farm: Building, ticks: number): number {
  let cut = 0;
  for (let i = 0; i < ticks; i++) {
    farm.inputs[GoodId.water] = 5;
    tickWorld(world, []);
    cut += farm.stock[GoodId.wheat] ?? 0;
    farm.stock[GoodId.wheat] = 0;
  }
  return cut;
}

function staffedFarm(tick: number): {world: World; farm: Building} {
  const world = bareWorld();
  world.tick = tick;
  const farm = placeBuiltBuilding(world, BuildingTypeId.wheatFarm, 0, 30, 30);
  staffBuilding(world, farm);
  return {world, farm};
}

/** A staffed farm and a castle to carry its scythe home to — the only
 * scythe in the village, so wherever one turns up it is the farmer's. */
function farmAndCastle(tick: number): {
  world: World;
  farm: Building;
  castle: Building;
} {
  const {world, farm} = staffedFarm(tick);
  const castle = addStorehouse(world, 44, 30, {[GoodId.scythe]: 0});
  return {world, farm, castle};
}

describe("the field's year", () => {
  it('walks harvest, sow, fallow and grow, and starts again', () => {
    expect(farmSeasonAt(0)).toBe(FarmSeason.harvest);
    expect(farmSeasonAt(SOW - 1)).toBe(FarmSeason.harvest);
    expect(farmSeasonAt(SOW)).toBe(FarmSeason.sow);
    expect(farmSeasonAt(FALLOW - 1)).toBe(FarmSeason.sow);
    expect(farmSeasonAt(FALLOW)).toBe(FarmSeason.fallow);
    expect(farmSeasonAt(GROW - 1)).toBe(FarmSeason.fallow);
    expect(farmSeasonAt(GROW)).toBe(FarmSeason.grow);
    expect(farmSeasonAt(YEAR_TICKS - 1)).toBe(FarmSeason.grow);
    expect(farmSeasonAt(YEAR_TICKS)).toBe(FarmSeason.harvest);
  });

  it('says how long the season has left', () => {
    expect(farmSeasonLeft(0)).toBe(SOW);
    expect(farmSeasonLeft(SOW - 1)).toBe(1);
    expect(farmSeasonLeft(SOW)).toBe(FALLOW - SOW);
    expect(farmSeasonLeft(YEAR_TICKS - 1)).toBe(1);
    expect(farmSeasonLeft(YEAR_TICKS + 5)).toBe(SOW - 5);
  });
});

describe('the farm follows the seasons', () => {
  it('cuts a whole year of wheat inside the harvest', () => {
    // Before the seasons a farm cut a sheaf every ten seconds, all year:
    // 48 a year. Only the harvest cuts now, so it has to cut those 48 in
    // it — the last may land a few seconds into the sowing.
    const {world, farm} = staffedFarm(0);
    const before = YEAR_TICKS / (10 * 20);
    expect(farmFor(world, farm, YEAR_TICKS)).toBe(before);
    expect(checkInvariants(world).violations).toEqual([]);
  });

  it('cuts nothing from the sowing to the end of the spring', () => {
    const {world, farm} = staffedFarm(SOW);
    expect(farmFor(world, farm, YEAR_TICKS - SOW)).toBe(0);
    expect(farm.prodTicksLeft).toBeUndefined();
  });

  it('finishes the sheaf it was cutting when the harvest ends', () => {
    const {world, farm} = staffedFarm(SOW - 1);
    farm.inputs[GoodId.water] = 1;
    tickWorld(world, []); // the last tick of the harvest starts one
    expect(farm.prodTicksLeft).toBeDefined();
    expect(farmFor(world, farm, 20 * 20)).toBe(1);
  });

  it('has the last sheaf in long before the farmer is sent off', () => {
    // The winter release (systems/staffing.ts) leaves no batch behind it
    // because none can still be running: the last one starts before the
    // sowing, the sowing outlasts it many times over, and every modifier
    // on a farm's clock (Irrigation, a festival) only shortens it.
    const recipe = BUILDING_DEFS[BuildingTypeId.wheatFarm].recipe!;
    if (!('durationTicks' in recipe)) throw new Error('the farm converts');
    expect(recipe.durationTicks * 4).toBeLessThan(FALLOW - SOW);
    const {world, farm} = staffedFarm(SOW - 1);
    farm.inputs[GoodId.water] = 1;
    farmFor(world, farm, FALLOW - SOW + 30); // across the first winter sweep
    expect(farm.prodTicksLeft).toBeUndefined();
    expect(farm.workerId).toBeUndefined();
  });

  it('sends the farmer off for the winter and his scythe to the castle, and calls both back at the thaw', () => {
    const {world, farm, castle} = farmAndCastle(FALLOW - 1);
    const farmer = world.units.get(farm.workerId!)!;
    farmFor(world, farm, 30); // across a staffing sweep
    // Back in the serf pool, and the scythe left the way any dismissed
    // man's tool is: on the shelf, never the rack.
    expect(farm.workerId).toBeUndefined();
    expect(farmer.kind).toBe(UnitTypeId.serf);
    expect(farmer.homeId).toBeUndefined();
    expect(farm.inputs[GoodId.scythe] ?? 0).toBe(0);
    // Nobody is called for while the field sleeps, and its scythe sleeps
    // in the castle rather than being hauled straight back.
    farmFor(world, farm, GROW - FALLOW - 30);
    expect(farm.workerId).toBeUndefined();
    expect(farm.recruitId).toBeUndefined();
    expect(castle.stock[GoodId.scythe]).toBe(1);
    expect(farm.stock[GoodId.scythe] ?? 0).toBe(0);
    expect(farm.inbound[GoodId.scythe] ?? 0).toBe(0);
    // With the thaw the field asks for it, and a hand walks over after it
    // and takes it down — all inside the spring, before the harvest opens.
    farmFor(world, farm, YEAR_TICKS - 1 - world.tick);
    expect(farmSeasonAt(world.tick)).toBe(FarmSeason.grow); // its last tick
    expect(farm.workerId).toBe(farmer.id);
    expect(farmer.kind).toBe(UnitTypeId.worker);
    expect(farm.inputs[GoodId.scythe] ?? 0).toBe(0);
    expect(castle.stock[GoodId.scythe] ?? 0).toBe(0);
    expect(checkInvariants(world).violations).toEqual([]);
  });

  it('leaves its scythe to the village when it burns in the winter', () => {
    // The harvest's raid kills the farmer and he drops the scythe where he
    // falls (killUnit). The winter's has no farmer to kill, and a scythe
    // waiting on the rack for the thaw burned with the roof.
    const {world, farm, castle} = farmAndCastle(FALLOW - 1);
    farmFor(world, farm, (GROW - FALLOW) / 2); // the dead of winter
    destroyBuilding(world, farm);
    tickWorld(world, []);
    expect(castle.stock[GoodId.scythe]).toBe(1);
    expect(checkInvariants(world).violations).toEqual([]);
  });

  it('frees its scythe for another farm when halted in the winter', () => {
    // A halted post calls nobody, so a scythe left on its rack for the
    // thaw stayed there until the farm was started again or sold.
    const {world, farm, castle} = farmAndCastle(FALLOW - 1);
    const other = placeBuiltBuilding(
      world,
      BuildingTypeId.wheatFarm,
      0,
      30,
      44,
    );
    farmFor(world, farm, 30); // the farmer is sent off
    tickWorld(
      world,
      cmds({
        kind: CommandKind.setBuildingPaused,
        buildingId: farm.id,
        paused: true,
      }),
    );
    farmFor(world, farm, YEAR_TICKS - world.tick);
    expect(farmSeasonAt(world.tick)).toBe(FarmSeason.harvest);
    expect(farm.workerId).toBeUndefined();
    expect(other.workerId).toBeDefined();
    expect(castle.stock[GoodId.scythe] ?? 0).toBe(0);
    expect(farm.inputs[GoodId.scythe] ?? 0).toBe(0);
    expect(checkInvariants(world).violations).toEqual([]);
  });

  it('sends home a scythe that reaches a sleeping field however it got there', () => {
    // A haul that set out before the snow and lands in it, or a recruit
    // who reached the door to find the field gone fallow: either way the
    // scythe is on the rack of a farm nobody will staff before the thaw.
    const world = bareWorld();
    world.tick = FALLOW;
    const farm = placeBuiltBuilding(world, BuildingTypeId.wheatFarm, 0, 30, 30);
    const castle = addStorehouse(world, 44, 30, {[GoodId.scythe]: 0});
    addSerf(world, 36, 32);
    farm.inputs[GoodId.scythe] = 1;
    for (let i = 0; i < GROW - FALLOW - 1; i++) tickWorld(world, []);
    expect(farm.inputs[GoodId.scythe] ?? 0).toBe(0);
    expect(castle.stock[GoodId.scythe]).toBe(1);
    expect(farm.recruitId).toBeUndefined();
    expect(checkInvariants(world).violations).toEqual([]);
  });

  it('asks for no scythe, nor the Smith to forge one, until the thaw', () => {
    // A scythe on its way home to the castle is on nobody's shelf, so a
    // field that counted as wanting one in the winter had the Smith forge
    // it a second, and the AI order it one (keepTheToolsComing).
    const world = bareWorld();
    world.tick = FALLOW;
    addStorehouse(world, 44, 30, {[GoodId.scythe]: 0});
    const farm = placeBuiltBuilding(world, BuildingTypeId.wheatFarm, 0, 30, 30);
    const smith = placeBuiltBuilding(
      world,
      BuildingTypeId.weaponsmith,
      0,
      30,
      44,
    );
    world.players[0]!.techs.researched.push(TechId.ironworking);
    const def = buildingDef(smith.type);
    expect(postToolWanted(world, farm)).toBeUndefined();
    expect(autoForgeIndex(world, smith, def)).toBeUndefined();
    world.tick = GROW;
    expect(postToolWanted(world, farm)).toBe(GoodId.scythe);
    const index = autoForgeIndex(world, smith, def);
    expect(index).toBeDefined();
    expect(def.recipeOptions![index!]!.recipe.outputs).toEqual({
      [GoodId.scythe]: 1,
    });
  });
});
