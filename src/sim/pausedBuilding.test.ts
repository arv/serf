import {describe, expect, it} from 'vitest';
import * as BuildingState from './buildingStateEnum.ts';
import * as CommandKind from './commandKindEnum.ts';
import {checkInvariants} from './debug/invariants.ts';
import {buildingDef} from './defs/buildings.ts';
import * as BuildingTypeId from './defs/buildingTypeIdEnum.ts';
import * as GoodId from './defs/goodIdEnum.ts';
import * as TechId from './defs/techIdEnum.ts';
import * as UnitTypeId from './defs/unitTypeIdEnum.ts';
import type {Building} from './entities.ts';
import {autoForgeIndex} from './systems/production.ts';
import {
  addBuiltHut,
  addSerf,
  addSite,
  addStorehouse,
  bareWorld,
  cmds,
  staffBuilding,
} from './testUtils.ts';
import {tickWorld} from './tick.ts';
import * as UnitTaskKind from './unitTaskKindEnum.ts';
import {placeBuiltBuilding, placeSite, type World} from './world.ts';

function run(world: World, ticks: number): void {
  for (let i = 0; i < ticks; i++) tickWorld(world, []);
}

function pause(b: Building, paused: boolean) {
  return {
    kind: CommandKind.setBuildingPaused,
    buildingId: b.id,
    paused,
  } as const;
}

/**
 * The pause lever: a halted building neither works its recipe nor calls for
 * inputs — the fix for a weaponsmith quietly eating the village's wood — and
 * it hands its worker back to the pool, which is the fix for a village that
 * has spent its last hand on a post. Everything resumes on unpause.
 */
describe('pausing a building', () => {
  it('a paused weaponsmith stops converting, stops demanding wood, and sends its worker home', () => {
    const world = bareWorld();
    const sh = addStorehouse(world, 30, 30, {
      [GoodId.wood]: 12,
      [GoodId.iron]: 6,
    });
    const smith = placeBuiltBuilding(
      world,
      BuildingTypeId.weaponsmith,
      0,
      36,
      30,
    );
    smith.recipeIndex = 0; // pinned on spears (default is auto)
    staffBuilding(world, smith);
    const worker = world.units.get(smith.workerId!)!;
    addSerf(world, 33, 33);

    tickWorld(
      world,
      cmds({
        kind: CommandKind.setBuildingPaused,
        buildingId: smith.id,
        paused: true,
      }),
    );
    // The post empties on the order itself: the hand is loose again.
    expect(smith.workerId).toBeUndefined();
    expect(worker.kind).toBe(UnitTypeId.serf);
    run(world, 1200);

    // Nothing hauled in, nothing forged: the piles are untouched.
    expect(sh.stock[GoodId.wood]).toBe(12);
    expect(sh.stock[GoodId.iron]).toBe(6);
    expect(smith.inputs[GoodId.wood] ?? 0).toBe(0);
    expect(smith.stock[GoodId.spear] ?? 0).toBe(0);
    // ...and nobody was quietly walked back into the post.
    expect(smith.workerId).toBeUndefined();
    expect(checkInvariants(world).violations).toEqual([]);

    // Unpause: a worker is recruited, materials flow and spears come out.
    tickWorld(
      world,
      cmds({
        kind: CommandKind.setBuildingPaused,
        buildingId: smith.id,
        paused: false,
      }),
    );
    let guard = 0;
    while ((smith.stock[GoodId.spear] ?? 0) === 0 && guard++ < 4000)
      tickWorld(world, []);
    expect(smith.workerId).toBeDefined();
    expect(smith.stock[GoodId.spear] ?? 0).toBeGreaterThan(0);
    expect(sh.stock[GoodId.wood]).toBeLessThan(12);
  });

  it('a paused site gets no materials, no builder and no progress', () => {
    const world = bareWorld();
    addStorehouse(world, 30, 30, {[GoodId.wood]: 20});
    const site = addSite(world, 36, 30);
    for (let i = 0; i < 3; i++) addSerf(world, 32, 33 + i);
    tickWorld(
      world,
      cmds({
        kind: CommandKind.setBuildingPaused,
        buildingId: site.id,
        paused: true,
      }),
    );
    run(world, 800);
    expect(site.state).toBe(BuildingState.site);
    expect(site.buildProgress ?? 0).toBe(0);
    expect(site.workerId).toBeUndefined();

    tickWorld(
      world,
      cmds({
        kind: CommandKind.setBuildingPaused,
        buildingId: site.id,
        paused: false,
      }),
    );
    let guard = 0;
    while (site.state !== BuildingState.built && guard++ < 6000)
      tickWorld(world, []);
    expect(site.state).toBe(BuildingState.built);
  });

  it('a paused guard-tower site stays paused — the garrison exemption is for built towers', () => {
    // The tower is the one post whose BUILT form ignores pause for soldiers
    // (halting stands down only the levy). Its site must not inherit that
    // door: staffing used to keep summoning and binding a builder to the
    // paused scaffold, silently undoing the order while construction never
    // advanced — one hand stood bound doing nothing.
    const world = bareWorld();
    addStorehouse(world, 30, 30, {[GoodId.wood]: 20, [GoodId.stone]: 20});
    const site = placeSite(world, BuildingTypeId.guardTower, 0, 36, 30);
    for (let i = 0; i < 3; i++) addSerf(world, 32, 33 + i);

    // Let the village supply the scaffold and put a builder on it — the
    // builder gate only opens once the site is nearly delivered, so a pause
    // ordered any earlier never met the bug.
    let guard = 0;
    while (site.workerId === undefined && guard++ < 6000) tickWorld(world, []);
    expect(site.workerId).toBeDefined();

    tickWorld(
      world,
      cmds({
        kind: CommandKind.setBuildingPaused,
        buildingId: site.id,
        paused: true,
      }),
    );
    expect(site.workerId).toBeUndefined(); // the order released the hand
    run(world, 800);
    expect(site.state).toBe(BuildingState.site);
    // ...and nobody was quietly summoned and walked back onto the scaffold.
    expect(site.workerId).toBeUndefined();
    expect(site.recruitId).toBeUndefined();
    expect(checkInvariants(world).violations).toEqual([]);

    tickWorld(
      world,
      cmds({
        kind: CommandKind.setBuildingPaused,
        buildingId: site.id,
        paused: false,
      }),
    );
    guard = 0;
    while (site.state !== BuildingState.built && guard++ < 8000)
      tickWorld(world, []);
    expect(site.state).toBe(BuildingState.built);
  });

  /**
   * A halted post's tool goes home, staffed or not. Halting a staffed post
   * always freed it — the resident leaves it on the shelf (unbindWorker)
   * and evacuation carries it to the castle. An unstaffed one that already
   * had its tool on the rack kept it: the recruit walking over was turned
   * away at the door, a halted post calls nobody else, and nothing moved
   * a rack tool to the shelf. Neither the tool demand nor the Smith's
   * census counts a halted post, so the axe was out of the economy until
   * the post was started again or sold.
   */
  it('an unstaffed post halted with its tool on the rack sends the tool home for the next post', () => {
    const world = bareWorld();
    const castle = addStorehouse(world, 30, 30, {[GoodId.axe]: 0});
    const hut = addBuiltHut(world, 44, 44, false);
    hut.inputs[GoodId.axe] = 1; // delivered ahead of the hand who takes it up
    const serf = addSerf(world, 33, 34);

    // Halted with the recruit on his way to take the axe down.
    let guard = 0;
    while (serf.task.t !== UnitTaskKind.staff && guard++ < 100)
      tickWorld(world, []);
    expect(serf.task.t).toBe(UnitTaskKind.staff);
    tickWorld(world, cmds(pause(hut, true)));
    run(world, 1200);

    expect(hut.workerId).toBeUndefined();
    expect(hut.inputs[GoodId.axe] ?? 0).toBe(0);
    expect(hut.stock[GoodId.axe] ?? 0).toBe(0);
    expect(castle.stock[GoodId.axe]).toBe(1);
    expect(checkInvariants(world).violations).toEqual([]);

    // ...where it is free for the next woodcutter like any other axe.
    const next = addBuiltHut(world, 36, 40, false);
    guard = 0;
    while (next.workerId === undefined && guard++ < 2000) tickWorld(world, []);
    expect(next.workerId).toBe(serf.id);
    expect(castle.stock[GoodId.axe]).toBe(0);
    expect(hut.workerId).toBeUndefined();
    expect(checkInvariants(world).violations).toEqual([]);
  });

  it('a tool already on the road when the post is halted goes home too', () => {
    // Why the rule is a sweep and not only part of the order: the axe a
    // hauler is carrying when the halt lands is still set down on the
    // rack at the door.
    const world = bareWorld();
    const castle = addStorehouse(world, 30, 30, {[GoodId.axe]: 1});
    const hut = addBuiltHut(world, 44, 44, false);
    const serf = addSerf(world, 33, 34);

    let guard = 0;
    while (
      !(
        serf.carrying === GoodId.axe &&
        world.jobs.get(serf.jobId!)?.to === hut.id
      ) &&
      guard++ < 1000
    )
      tickWorld(world, []);
    expect(serf.carrying).toBe(GoodId.axe);
    tickWorld(world, cmds(pause(hut, true)));
    run(world, 1500);

    expect(hut.workerId).toBeUndefined();
    expect(hut.inputs[GoodId.axe] ?? 0).toBe(0);
    expect(hut.stock[GoodId.axe] ?? 0).toBe(0);
    expect(castle.stock[GoodId.axe]).toBe(1);
    expect(checkInvariants(world).violations).toEqual([]);
  });

  it('started again, the post calls its tool back and is manned', () => {
    const world = bareWorld();
    const castle = addStorehouse(world, 30, 30, {[GoodId.axe]: 0});
    const hut = addBuiltHut(world, 44, 44, false);
    hut.inputs[GoodId.axe] = 1;
    const serf = addSerf(world, 33, 34);
    tickWorld(world, cmds(pause(hut, true)));
    let guard = 0;
    while ((castle.stock[GoodId.axe] ?? 0) === 0 && guard++ < 2000)
      tickWorld(world, []);
    expect(castle.stock[GoodId.axe]).toBe(1);

    // The ordinary tool demand fetches it back, and the hand follows it.
    tickWorld(world, cmds(pause(hut, false)));
    guard = 0;
    while (hut.workerId === undefined && guard++ < 2000) tickWorld(world, []);
    expect(hut.workerId).toBe(serf.id);
    expect(castle.stock[GoodId.axe]).toBe(0);
    expect(hut.inputs[GoodId.axe] ?? 0).toBe(0); // in the woodcutter's hands
    expect(checkInvariants(world).violations).toEqual([]);
  });

  /**
   * A site pre-orders its post's tool while the walls rise, and the axe
   * waits on its rack for the builder who will take the post up. A halted
   * site raised no demand and evacuated nothing, so that axe stood on the
   * scaffold for as long as the halt did — counted by no census, reachable
   * by no other post. It goes the way a halted post's does now.
   */
  it('a halted site sends its post tool on to an open post', () => {
    const world = bareWorld();
    addStorehouse(world, 30, 30, {[GoodId.axe]: 0});
    const site = addSite(world, 44, 44);
    site.inputs[GoodId.axe] = 1; // pre-ordered, landed with the planks
    const hut = addBuiltHut(world, 36, 40, false);
    const serf = addSerf(world, 33, 34);
    tickWorld(world, cmds(pause(site, true)));

    let guard = 0;
    while (hut.workerId === undefined && guard++ < 2000) tickWorld(world, []);
    expect(hut.workerId).toBe(serf.id);
    expect(site.inputs[GoodId.axe] ?? 0).toBe(0);
    expect(site.stock[GoodId.axe] ?? 0).toBe(0);
    expect(site.state).toBe(BuildingState.site);
    expect(checkInvariants(world).violations).toEqual([]);
  });

  it("the Smith's census counts a halted site's shelved tool as free", () => {
    // Between the sweep shelving it and the matcher booking it, the axe
    // sits on the site's shelf, unreserved. A census that read only built
    // shelves saw the open woodcutter's gap through that window (and for
    // good with no castle to evacuate to), and an auto Smith with iron and
    // wood to hand would start a second axe.
    const world = bareWorld();
    world.players[0]!.techs.researched.push(TechId.ironworking);
    addStorehouse(world, 30, 30, {[GoodId.axe]: 0});
    const smith = placeBuiltBuilding(
      world,
      BuildingTypeId.weaponsmith,
      0,
      20,
      30,
    );
    const def = buildingDef(smith.type);
    const axe = def.recipeOptions!.findIndex(
      o => (o.recipe.outputs[GoodId.axe] ?? 0) > 0,
    );
    addBuiltHut(world, 36, 40, false); // open, and short an axe
    const site = addSite(world, 44, 44);
    site.inputs[GoodId.axe] = 1;
    expect(autoForgeIndex(world, smith, def)).toBe(axe); // racked: not free

    tickWorld(world, cmds(pause(site, true)));
    let guard = 0;
    while ((site.stock[GoodId.axe] ?? 0) === 0 && guard++ < 100)
      tickWorld(world, []);
    expect(site.stock[GoodId.axe]).toBe(1);
    expect(site.reservedOut[GoodId.axe] ?? 0).toBe(0);
    expect(autoForgeIndex(world, smith, def)).toBeUndefined();
  });

  it('started again, the site orders its post tool back', () => {
    const world = bareWorld();
    const castle = addStorehouse(world, 30, 30, {[GoodId.axe]: 0});
    const site = addSite(world, 44, 44);
    site.inputs[GoodId.axe] = 1;
    addSerf(world, 33, 34);
    tickWorld(world, cmds(pause(site, true)));
    let guard = 0;
    while ((castle.stock[GoodId.axe] ?? 0) === 0 && guard++ < 2000)
      tickWorld(world, []);
    expect(castle.stock[GoodId.axe]).toBe(1);
    expect(site.inputs[GoodId.axe] ?? 0).toBe(0);

    // The site's own tool demand (walkDemands) fetches it back. No wood in
    // the castle, so the frame cannot top out and take it up meanwhile.
    tickWorld(world, cmds(pause(site, false)));
    guard = 0;
    while ((site.inputs[GoodId.axe] ?? 0) === 0 && guard++ < 2000)
      tickWorld(world, []);
    expect(site.inputs[GoodId.axe]).toBe(1);
    expect(castle.stock[GoodId.axe]).toBe(0);
    expect(site.state).toBe(BuildingState.site);
    expect(checkInvariants(world).violations).toEqual([]);
  });

  /**
   * The borrowed hammer goes back too. A frame borrows one to rise with,
   * and the seat's hammers are what cap how many frames rise at once — so
   * a halted frame that kept its hammer held a place in that cap for as
   * long as it stood halted. Halting is the lever for "give me the hands
   * back, something else must get built", and it gave the hands back and
   * not the hammer: with every hammer out, the next frame could not rise.
   */
  it('a halted site lends its hammer to the next frame', () => {
    const world = bareWorld();
    addStorehouse(world, 30, 30, {[GoodId.hammer]: 0, [GoodId.wood]: 20});
    const halted = addSite(world, 44, 44);
    halted.siteNeeds![GoodId.hammer] = 0; // borrowed, in the frame's hands
    halted.inputs[GoodId.hammer] = 1;
    const next = addSite(world, 36, 40);
    for (let i = 0; i < 3; i++) addSerf(world, 33, 34 + i);
    tickWorld(world, cmds(pause(halted, true)));

    let guard = 0;
    while (next.state !== BuildingState.built && guard++ < 6000)
      tickWorld(world, []);
    expect(next.state).toBe(BuildingState.built);
    // ...and the halted frame owes it again, for when it is started.
    expect(halted.state).toBe(BuildingState.site);
    expect(halted.siteNeeds![GoodId.hammer]).toBe(1);
    expect(halted.inputs[GoodId.hammer] ?? 0).toBe(0);
    expect(halted.stock[GoodId.hammer] ?? 0).toBe(0);
    expect(checkInvariants(world).violations).toEqual([]);
  });

  it('a hammer already on the road when the site is halted goes home too', () => {
    // Why the hammer rides on the sweep and not only on the order: one in
    // a hauler's hands when the halt lands is still set down in the
    // frame's (deliver), and comes off the bill there.
    const world = bareWorld();
    const castle = addStorehouse(world, 30, 30, {
      [GoodId.hammer]: 1,
      [GoodId.axe]: 0,
    });
    const site = addSite(world, 44, 44);
    const serf = addSerf(world, 33, 34);
    let guard = 0;
    while (serf.carrying !== GoodId.hammer && guard++ < 1000)
      tickWorld(world, []);
    expect(world.jobs.get(serf.jobId!)?.to).toBe(site.id);
    tickWorld(world, cmds(pause(site, true)));
    run(world, 1500);

    expect(site.siteNeeds![GoodId.hammer]).toBe(1);
    expect(site.inputs[GoodId.hammer] ?? 0).toBe(0);
    expect(site.stock[GoodId.hammer] ?? 0).toBe(0);
    expect(castle.stock[GoodId.hammer]).toBe(1);
    expect(checkInvariants(world).violations).toEqual([]);
  });

  it('started again, the site borrows a hammer back and tops out', () => {
    const world = bareWorld();
    const castle = addStorehouse(world, 30, 30, {
      [GoodId.hammer]: 0,
      [GoodId.wood]: 20,
    });
    const site = addSite(world, 44, 44);
    site.siteNeeds![GoodId.hammer] = 0;
    site.inputs[GoodId.hammer] = 1;
    for (let i = 0; i < 3; i++) addSerf(world, 33, 34 + i);
    tickWorld(world, cmds(pause(site, true)));
    let guard = 0;
    while ((castle.stock[GoodId.hammer] ?? 0) === 0 && guard++ < 2000)
      tickWorld(world, []);
    expect(castle.stock[GoodId.hammer]).toBe(1);
    expect(site.siteNeeds![GoodId.hammer]).toBe(1);

    tickWorld(world, cmds(pause(site, false)));
    guard = 0;
    while (site.state !== BuildingState.built && guard++ < 6000)
      tickWorld(world, []);
    expect(site.state).toBe(BuildingState.built);
    // Topped out, it hands the hammer back as every frame does.
    guard = 0;
    while ((castle.stock[GoodId.hammer] ?? 0) === 0 && guard++ < 2000)
      tickWorld(world, []);
    expect(castle.stock[GoodId.hammer]).toBe(1);
    expect(checkInvariants(world).violations).toEqual([]);
  });

  it('a halted site takes no load a hauler is re-homing', () => {
    // A load whose errand fell through looks for whoever wants it
    // (deliveryTargetFor). A halted frame calls for nothing, and must not
    // be found that way either — least of all for a hammer, which its
    // rack would only send straight back out.
    const world = bareWorld();
    const castle = addStorehouse(world, 30, 30, {[GoodId.wood]: 0});
    const site = addSite(world, 44, 44);
    tickWorld(world, cmds(pause(site, true)));
    const serf = addSerf(world, 42, 42);
    serf.carrying = GoodId.wood;

    let guard = 0;
    while (serf.carrying !== undefined && guard++ < 2000) tickWorld(world, []);
    expect(serf.carrying).toBeUndefined();
    expect(castle.stock[GoodId.wood]).toBe(1);
    expect(site.siteNeeds![GoodId.wood]).toBe(6);
  });

  it('a rival cannot pause your buildings', () => {
    const world = bareWorld(1, 2);
    addStorehouse(world, 30, 30, {[GoodId.wood]: 0});
    const smith = placeBuiltBuilding(
      world,
      BuildingTypeId.weaponsmith,
      0,
      36,
      30,
    );
    smith.recipeIndex = 0; // pinned on spears (default is auto)
    tickWorld(world, [
      {
        playerId: 1,
        cmd: {
          kind: CommandKind.setBuildingPaused,
          buildingId: smith.id,
          paused: true,
        },
      },
    ]);
    expect(smith.paused).toBeUndefined();
  });
});
