import type {Enum} from '../../shared/enum.ts';
import {
  atBuilding,
  findPathToSource,
  walkToBuilding,
  walkToSource,
} from '../arrival.ts';
import * as BuildingState from '../buildingStateEnum.ts';
import {
  DELIVERY_STAND,
  JOB_BLOCKED_BACKOFF,
  MATCHER_INTERVAL,
  cartFor,
  ABBEY_ALE_CAP,
  BARRACKS_ALE_CAP,
  EVAC_PRIORITY,
  HAUL_SHARE,
  RATION_STOCK,
  TICKS_PER_SECOND,
  type HaulPriority,
} from '../defs/balance.ts';
import {
  INPUT_CAP,
  TOOL_GOODS,
  TOOL_OF,
  buildingDef,
  convertRecipeOf,
  outputGoodsOf,
  rationOf,
} from '../defs/buildings.ts';
import * as BuildingTypeId from '../defs/buildingTypeIdEnum.ts';
import * as GoodId from '../defs/goodIdEnum.ts';
import {GOODS, goodEntries, goodKeys} from '../defs/goods.ts';
import * as ModifierKey from '../defs/modifierKeyEnum.ts';
import * as TechId from '../defs/techIdEnum.ts';
import {effectiveSpeed} from '../defs/units.ts';
import * as UnitTypeId from '../defs/unitTypeIdEnum.ts';
import * as DemandKind from '../demandKindEnum.ts';
import {
  centerOf,
  isPlayerOwner,
  type Building,
  type EntityId,
  type Owner,
} from '../entities.ts';
import * as GameEventKind from '../gameEventKindEnum.ts';
import * as HaulPhase from '../haulPhaseEnum.ts';
import {findPathToAdjacent} from '../path.ts';
import {getModifier} from '../techHelpers.ts';
import {cargoOf, type Unit} from '../units.ts';
import * as UnitTaskKind from '../unitTaskKindEnum.ts';
import {anyDelivered} from '../visibility.ts';
import {
  applyRepairMaterial,
  settleResearchBill,
  type HaulJob,
  type World,
} from '../world.ts';
import {forgeDemandRecipe} from './production.ts';
import {trainingDemand} from './training.ts';

type DemandKind = Enum<typeof DemandKind>;
type GoodId = Enum<typeof GoodId>;

/**
 * The heart of the game: goods physically live in building buffers and on
 * serfs. A periodic matcher turns demand into HaulJobs with reservations
 * booked immediately; idle serfs claim jobs; a reconcile pass self-heals any
 * inconsistency loudly instead of letting the economy deadlock silently.
 *
 * Reservation bookkeeping rules (THE invariants — see debug/invariants.ts):
 * - job open/toPickup: reservedOut[good]++ at from, inbound[good]++ at to.
 * - job toDropoff (good on serf): only inbound at to remains booked.
 * - Release goes through releaseSource/releaseDest — nowhere else.
 */

export function logisticsSystem(world: World): void {
  if (world.tick % MATCHER_INTERVAL === 0) {
    reconcile(world);
    rehomeCarriedGoods(world);
    match(world);
  }
  returnCarts(world);
  dispatch(world);
  progress(world);
}

// --- Reservation accounting (the only two functions that release) ----------

/** How many goods one walk of `job` moves: one, or a cart's load. */
export function loadOf(job: HaulJob): number {
  return job.count ?? 1;
}

function releaseSource(world: World, job: HaulJob): void {
  const from = world.buildings.get(job.from);
  if (from)
    from.reservedOut[job.good] = Math.max(
      0,
      (from.reservedOut[job.good] ?? 0) - loadOf(job),
    );
}

function releaseDest(world: World, job: HaulJob): void {
  const to = world.buildings.get(job.to);
  if (to)
    to.inbound[job.good] = Math.max(
      0,
      (to.inbound[job.good] ?? 0) - loadOf(job),
    );
}

/**
 * Cancel a job from any phase, releasing exactly the outstanding reservations.
 *
 * `keepCargo` spares whatever the serf is holding: the job dies but the
 * good stays in his hands, and the matcher hands it on later (see the
 * carried-good rule in match). Callers pass it when the carrier is alive
 * and merely reassigned — destroying a barrel because the player told
 * someone to walk elsewhere is not a rule, it is a bug.
 */
export function abortJob(
  world: World,
  job: HaulJob,
  reason: string,
  keepCargo = false,
): void {
  if (job.phase !== HaulPhase.toDropoff) releaseSource(world, job);
  releaseDest(world, job);
  const serf =
    job.serfId !== undefined ? world.units.get(job.serfId) : undefined;
  if (serf && !serf.dead) {
    if (serf.carrying !== undefined && !keepCargo) {
      // Nobody is left to carry it: the good is destroyed, ledgered so the
      // conservation check stays honest.
      world.ledger.consumed[serf.carrying] =
        (world.ledger.consumed[serf.carrying] ?? 0) + cargoOf(serf);
      serf.carrying = undefined;
      serf.carryCount = undefined;
    }
    serf.jobId = undefined;
    serf.path = null;
    serf.task = {t: UnitTaskKind.idle, until: world.tick};
  }
  world.jobs.delete(job.id);
  // The sim compiles for two hosts: Vite (where import.meta.env exists) and
  // plain Node on the server (where it does not). Reading it through a cast
  // keeps this dev-only warning honest in both without a shim.
  if ((import.meta as {env?: {DEV?: boolean}}).env?.DEV) {
    console.warn(
      `[logistics] job ${job.id} (${job.good} ${job.from}->${job.to}) aborted: ${reason}`,
    );
  }
}

/** A serf died or was reassigned: put its job back on the board. */
export function unassignJob(world: World, job: HaulJob): void {
  if (job.phase === HaulPhase.toDropoff) {
    // The good left the source already; without a carrier it is lost.
    abortJob(world, job, 'carrier lost while hauling');
    return;
  }
  job.phase = HaulPhase.open;
  job.serfId = undefined;
  // Half-wound is not wound: the next serf to take this job starts the draw
  // from the top rather than inheriting a dead one's progress.
  job.drawUntil = undefined;
  // The board holds single loads; whoever takes this next pairs them again
  // on whatever cart he can get (pairAtClaim).
  unbatch(world, job);
}

// --- Demand/supply matching ------------------------------------------------

interface Demand {
  building: Building;
  good: GoodId;
  want: number;
  priority: HaulPriority;
  since: number;
}

function availableOut(b: Building, good: GoodId): number {
  return (b.stock[good] ?? 0) - (b.reservedOut[good] ?? 0);
}

/** Demand suspended after repeated unreachable hauls (see dispatch). */
function suspended(world: World, b: Building, good: GoodId): boolean {
  return (b.demandBackoff?.[good] ?? 0) > world.tick;
}

/**
 * The goods whose clock the building being walked has a demand keeping
 * this pass, as DemandKind bits by GOOD_INDEX. One array for the whole sim:
 * match walks a building, settles its ages and zeroes this before it moves
 * on to the next, all without yielding, so no two buildings — and no two
 * worlds — ever see each other's marks in it.
 */
const heldNow: number[] = GOODS.map(() => 0);

function hold(good: GoodId, kind: DemandKind): void {
  const i = GOOD_INDEX[good];
  heldNow[i] = heldNow[i]! | kind;
}

/**
 * The marks a halted roof keeps as they stood: every demand its lever
 * stops being offered (the `paused` gates in walkDemands). Its bills and
 * its evacuation go on being offered, and are read like anyone's.
 */
const PAUSABLE =
  DemandKind.site |
  DemandKind.tool |
  DemandKind.input |
  DemandKind.ration |
  DemandKind.festival |
  DemandKind.cask |
  DemandKind.training;

/**
 * Decide, for each good, whether this building's FIFO clock goes on,
 * starts over or lapses — once a matcher pass, from what walkDemands just
 * held.
 *
 * An age must not outlive the demand that stamped it. The clock is kept
 * per (building, good) while the demands are not: an Abbey can owe a
 * repair in stone and a study in stone, and sip the festival's ale while a
 * study is billed in ale; a Smith can be mending with the wood it forges
 * from; a damaged woodcutter wants wood for its repair and has wood to
 * evacuate. So nobody who finishes with a demand can simply drop its
 * clock, and nobody has to ask who else is keeping it either: this pass
 * has just walked every demand the building has, and knows.
 *
 * - Held by nothing: it lapses. A settled bill, a met input, a post that
 *   took up its tool — whichever it was has nothing left to do but stop.
 * - Held by a demand that was holding it last pass: it goes on, whoever
 *   else has come or gone.
 * - Held only by demands that were not: it starts over, now. The matcher
 *   sees a building one tick in MATCHER_INTERVAL, and a clock whose last
 *   keeper ended in the ticks between and a new demand that opened in them
 *   would look, from here, like one demand that never stopped. The marks
 *   (Building.demandHeld) are what tell them apart: every standing demand
 *   is re-read here each pass, and a bill takes its own mark off the
 *   moment it settles or is called off (releaseDemandHold, world.ts), so a
 *   new bill of the same kind in the gap does not read as the old one.
 *
 * A halted roof keeps the marks its lever suppressed (PAUSABLE): halting a
 * workshop stops it being offered anything, not its place in the queue,
 * and a demand that comes back when the lever does comes back where it
 * stood.
 */
function settleAges(world: World, b: Building): void {
  for (let i = 0; i < GOODS.length; i++) {
    const good = GOODS[i]!;
    const kept = b.demandHeld?.[good];
    const was = kept ?? 0;
    let now = heldNow[i]!;
    heldNow[i] = 0;
    if (b.paused) now |= was & PAUSABLE;
    if (now === 0) {
      // Only delete a key that is actually there. `delete` on an absent
      // key is already a no-op, so this is the same clear — but it is
      // reached once per good per building per matcher pass, and deleting
      // from a building's demandSince is what tips that object into V8's
      // dictionary mode, which then taxes every read of it everywhere else
      // in the sim. The marks beside it are guarded the same way.
      if (b.demandSince[good] !== undefined) delete b.demandSince[good];
      if (kept !== undefined) delete b.demandHeld![good];
      continue;
    }
    if ((now & was) === 0 || b.demandSince[good] === undefined)
      b.demandSince[good] = world.tick;
    if (now !== kept) (b.demandHeld ??= {})[good] = now;
  }
}

function match(world: World): void {
  const demands: DemandFull[] = [];
  // Evacuation targets resolve per producer owner; cache the lookup — it
  // used to be a full building scan inside the loop.
  const storehouses = new Map<Owner, Building | undefined>();
  const storehouseOf = (owner: Owner): Building | undefined => {
    if (!storehouses.has(owner))
      storehouses.set(owner, findStorehouse(world, owner));
    return storehouses.get(owner);
  };

  for (const b of world.buildings.values()) {
    if (b.dead || !isPlayerOwner(b.owner)) continue;
    const first = demands.length;
    walkDemands(world, b, demands, storehouseOf);
    settleAges(world, b);
    // Only now is it known whether each clock went on or started over, so
    // only now can this building's demands read their age. Every one of
    // them ages off the building just walked — an evacuation's age is kept
    // by the producer it is pinned to, and that is this building too.
    for (let i = first; i < demands.length; i++) {
      const d = demands[i]!;
      d.since = (d.pinnedSource ?? d.building).demandSince[d.good]!;
    }
  }

  // Priority first, then FIFO by demand age.
  demands.sort(
    (a, z) =>
      a.priority - z.priority ||
      a.since - z.since ||
      a.building.id - z.building.id ||
      GOOD_INDEX[a.good] - GOOD_INDEX[z.good],
  );

  for (const d of demands) {
    let want = d.want;
    // Reuse the matched source while it still has availability: only this
    // loop's own reservations change during the iterations, so a rescan
    // would return the same winner until it is exhausted.
    let source: Building | undefined;
    while (want > 0) {
      if (source === undefined || availableOut(source, d.good) <= 0) {
        source = d.pinnedSource ?? nearestSupply(world, d.building, d.good);
        if (!source || availableOut(source, d.good) <= 0) break;
      }
      createJob(
        world,
        d.good,
        source.id,
        d.building.id,
        d.priority,
        d.repair,
        d.research,
      );
      want--;
    }
  }
}

/**
 * Put every demand this building has on the board, and hold each good
 * whose FIFO clock one of them is keeping — offered this pass or not. A
 * demand the backoff has suspended is still standing in its queue, and so
 * is a bill whose last loads are all on the road: it is not settled until
 * they are through the door.
 */
function walkDemands(
  world: World,
  b: Building,
  demands: DemandFull[],
  storehouseOf: (owner: Owner) => Building | undefined,
): void {
  const def = buildingDef(b.type);

  if (b.state === BuildingState.site) {
    if (!b.siteNeeds || b.paused) return;
    for (const good of GOODS) {
      const want = (b.siteNeeds[good] ?? 0) - (b.inbound[good] ?? 0);
      if (want <= 0) continue;
      hold(good, DemandKind.site);
      if (!suspended(world, b, good)) demands.push(demandOf(b, good, want, 1));
    }
    // The post's tool is pre-ordered while the walls rise (priority 2 —
    // the planks matter more), so the axe usually lands with the last
    // load and the builder walks straight onto the post. Never a gate
    // on construction itself: a site missing its tool still tops out,
    // it just opens unstaffed.
    const siteTool = TOOL_OF[b.type];
    if (siteTool !== undefined) {
      const want = 1 - (b.inputs[siteTool] ?? 0) - (b.inbound[siteTool] ?? 0);
      if (want > 0) {
        hold(siteTool, DemandKind.tool);
        if (!suspended(world, b, siteTool))
          demands.push(demandOf(b, siteTool, want, 2));
      }
    }
    return;
  }

  if (b.state !== BuildingState.built) return;

  // An ordered repair calls for its materials at construction priority:
  // a wall being patched under fire is not a lesser errand than the mill's
  // next sack of wheat. Deliberately outside the `paused` gate — halting a
  // workshop stops it working, it does not stop the masons.
  if (b.repairNeeds) {
    for (const good of goodKeys(b.repairNeeds)) {
      const owed = b.repairNeeds[good] ?? 0;
      if (owed <= 0) continue;
      hold(good, DemandKind.repair);
      const want = owed - (b.inbound[good] ?? 0);
      if (want > 0 && !suspended(world, b, good)) {
        demands.push({...demandOf(b, good, want, 1), repair: true});
      }
    }
  }

  // A study's bill rides at tier 2, with a post's inputs and the
  // barracks' bread — NOT at tier 1 with the walls going up.
  //
  // Tier 1 was the first cut and it measured worse. A study is fourteen
  // loads at the outside, and at tier 1 those loads take four hands in
  // seven off the site queue for as long as they last (HAUL_SHARE) — so
  // the seats whose playbooks research most are the ones whose roofs
  // then stop going up. It shows through the fog: pooling the archetype
  // reads of archetypePersonality.test.ts over its twenty-four seeds,
  // where `booming` means an army of one or none behind ten standing
  // buildings, the abbot is read as booming 0.092 of the time at tier 1
  // against the warlord's 0.084 — the research playbook and the war one,
  // indistinguishable — and 0.172 against 0.092 at tier 2. The rival's
  // buildings the scouts actually see move with it, 8.89 to 9.10.
  //
  // Which is the whole argument for the tier: a village must not stop
  // building because it is studying. The study waits behind the walls
  // instead, and waits with the mill's wheat rather than in front of it.
  //
  // Deliberately outside the `paused` gate, exactly as a repair is —
  // halting an Abbey stops it sipping ale at festivals, it does not call
  // off the study the village is already paying for.
  if (b.researchNeeds) {
    for (const good of goodKeys(b.researchNeeds)) {
      const owed = b.researchNeeds[good] ?? 0;
      // A line of the bill settled while the rest is still on the road —
      // the four ale are in and the six silver are not — keeps nothing:
      // the Abbey's other standing demand is ale for its festivals, and
      // a study's age left on that key would put the next barrel at the
      // head of the tier-2 queue on the strength of when the STUDY was
      // ordered. A line still owed holds even with every load of it
      // walking, which is what covers the loads in transit.
      if (owed <= 0) continue;
      hold(good, DemandKind.research);
      const want = owed - (b.inbound[good] ?? 0);
      if (want > 0 && !suspended(world, b, good)) {
        demands.push({...demandOf(b, good, want, 2), research: true});
      }
    }
  }

  // Convert recipes demand their input goods (priority 2). A Smith's
  // demand follows what it will actually forge next — the queue head,
  // else the standing order, else auto's pick — so a forge queued onto
  // bows does not sit calling for iron (and an auto Smith with every
  // tool gap covered calls for nothing at all).
  // A halted post raises no demand, so resolving what it would forge is
  // work for an answer the next line throws away — and at a Smith that
  // answer costs a census of the whole village (autoForgeIndex).
  const convert = b.paused
    ? undefined
    : def.recipeOptions
      ? forgeDemandRecipe(world, b, def)
      : convertRecipeOf(def, b);
  if (convert && !b.paused) {
    for (const good of goodKeys(convert.inputs)) {
      const want = INPUT_CAP - (b.inputs[good] ?? 0) - (b.inbound[good] ?? 0);
      if (want <= 0) continue;
      hold(good, DemandKind.input);
      if (!suspended(world, b, good)) demands.push(demandOf(b, good, want, 2));
    }
  }

  // A mine keeps its pantry stocked (priority 2, with the mill's wheat
  // and the smith's iron). A short cap on purpose — RATION_STOCK, not
  // INPUT_CAP: three mines each hoarding five loaves would hold a whole
  // bakery's output as inventory, and the loaf that matters is the one
  // already in the shaft when the last one is eaten.
  const ration = b.paused ? undefined : rationOf(def);
  if (ration) {
    const want =
      RATION_STOCK -
      (b.inputs[ration.good] ?? 0) -
      (b.inbound[ration.good] ?? 0);
    if (want > 0) {
      hold(ration.good, DemandKind.ration);
      if (!suspended(world, b, ration.good))
        demands.push(demandOf(b, ration.good, want, 2));
    }
  }

  // A tool-gated post standing open calls for its tool (priority 2) —
  // the demand staffing waits on. One at a time, and none while a live
  // worker holds the post (his tool was consumed when he took it up).
  const postTool = TOOL_OF[b.type];
  if (postTool !== undefined && !b.paused) {
    const w =
      b.workerId !== undefined ? world.units.get(b.workerId) : undefined;
    const manned = w !== undefined && !w.dead;
    const want = manned
      ? 0
      : 1 - (b.inputs[postTool] ?? 0) - (b.inbound[postTool] ?? 0);
    if (want > 0) {
      hold(postTool, DemandKind.tool);
      if (!suspended(world, b, postTool))
        demands.push(demandOf(b, postTool, want, 2));
    }
  }

  // Festivals: the abbey sips ale.
  if (
    b.type === BuildingTypeId.abbey &&
    !b.paused &&
    world.players[b.owner]?.techs.researched.includes(TechId.festivals)
  ) {
    const want =
      ABBEY_ALE_CAP -
      (b.inputs[GoodId.ale] ?? 0) -
      (b.inbound[GoodId.ale] ?? 0);
    if (want > 0) {
      hold(GoodId.ale, DemandKind.festival);
      demands.push(demandOf(b, GoodId.ale, want, 2));
    }
  }

  // Ale Rations: the barracks keeps its cask topped up. Standing demand
  // like the abbey's, not per-order like the training goods below — the
  // drink speeds whatever trains next, so it should be waiting when the
  // recruit walks in rather than racing him to the door.
  if (
    def.trains &&
    !b.paused &&
    world.players[b.owner]?.techs.researched.includes(TechId.aleRations)
  ) {
    const want =
      BARRACKS_ALE_CAP -
      (b.inputs[GoodId.ale] ?? 0) -
      (b.inbound[GoodId.ale] ?? 0);
    if (want > 0) {
      hold(GoodId.ale, DemandKind.cask);
      demands.push(demandOf(b, GoodId.ale, want, 2));
    }
  }

  // Training queues demand their wheat + weapons (priority 2).
  if (def.trains && !b.paused && b.trainQueue && b.trainQueue.length > 0) {
    const need = trainingDemand(b);
    for (const [good, n] of goodEntries(need)) {
      const want = n - (b.inputs[good] ?? 0) - (b.inbound[good] ?? 0);
      if (want <= 0) continue;
      hold(good, DemandKind.training);
      demands.push(demandOf(b, good, want, 2));
    }
  }

  // Producers evacuate their outputs to the storehouse — modeled as a
  // demand *by the storehouse*, pinned to the supplier. Priority 3 for
  // all but silver, which rides at 2 (EVAC_PRIORITY): a hire is paid
  // from the castle's shelf, not the mine's.
  if (!def.storage) {
    // Every good the building can ever emit — a smith switched off
    // bowmaking still ships its leftover bows. Plus any tool on the
    // shelf that production would never name: the hammer a topped-out
    // site returned, the axe a dismissed woodcutter left behind. Those
    // ride home from ANY building, recipe or not — a finished house is
    // no producer, but the hammer that raised it still wants hauling.
    const evac = new Set<GoodId>(
      def.recipe || def.recipeOptions ? outputGoodsOf(def) : [],
    );
    for (const tool of TOOL_GOODS) {
      if ((b.stock[tool] ?? 0) > 0) evac.add(tool);
    }
    // A salvage pile ships everything it holds — the whole point of the
    // wreck is that its goods go home on someone's shoulders (or into a
    // nearby site, which pulls from it as a supply directly).
    if (b.type === BuildingTypeId.salvage) {
      for (const good of goodKeys(b.stock)) {
        if ((b.stock[good] ?? 0) > 0) evac.add(good);
      }
    }
    for (const good of evac) {
      const surplus = availableOut(b, good);
      if (surplus <= 0) continue;
      // Held with no storehouse to take it too: the surplus is still
      // waiting, and the castle that comes up next should find it first.
      hold(good, DemandKind.evac);
      const storehouse = storehouseOf(b.owner);
      if (storehouse && storehouse.id !== b.id) {
        demands.push(
          demandOf(storehouse, good, surplus, EVAC_PRIORITY[good], b),
        );
      }
    }
  }
}

/** good -> position in GOODS, so the sort comparator avoids indexOf scans. */
const GOOD_INDEX = Object.fromEntries(GOODS.map((g, i) => [g, i])) as Record<
  GoodId,
  number
>;

interface DemandFull extends Demand {
  pinnedSource?: Building;
  /** Booked by an ordered repair — the mark rides onto the jobs it makes. */
  repair?: true;
  /** Booked by a study's bill — same idea, and the same reason: a load
   * whose bill is gone must let go of the good rather than stack it in an
   * Abbey that has no shelf anything ever leaves. */
  research?: true;
}

function demandOf(
  building: Building,
  good: GoodId,
  want: number,
  priority: HaulPriority,
  pinnedSource?: Building,
): DemandFull {
  // FIFO age: the *demanding pair* tracks when it first went unmet — for
  // an evacuation, the pair on the source building. `since` is read in by
  // match once settleAges has decided whether that clock goes on.
  return {building, good, want, priority, since: 0, pinnedSource};
}

function findStorehouse(world: World, owner: Owner): Building | undefined {
  for (const b of world.buildings.values()) {
    if (
      !b.dead &&
      b.state === BuildingState.built &&
      buildingDef(b.type).storage &&
      b.owner === owner
    ) {
      return b;
    }
  }
  return undefined;
}

function nearestSupply(
  world: World,
  sink: Building,
  good: GoodId,
): Building | undefined {
  const c = centerOf(sink);
  let best: Building | undefined;
  let bestDist = Infinity;
  for (const b of world.buildings.values()) {
    if (
      b.dead ||
      b.id === sink.id ||
      b.state !== BuildingState.built ||
      b.owner !== sink.owner
    )
      continue;
    if (availableOut(b, good) <= 0) continue;
    const bc = centerOf(b);
    const dist = Math.abs(bc.x - c.x) + Math.abs(bc.y - c.y);
    if (dist < bestDist) {
      bestDist = dist;
      best = b;
    }
  }
  return best;
}

/**
 * Carts of kind `good` on `owner`'s castle shelf that no walk is counting
 * on. A walk of more than one load is lent the season's cart from the
 * moment a man takes it (pairAtClaim) until he takes the cart off the shelf
 * (a change of season splits the rest, splitCartLoads); once the cart is in
 * his hands, or his loads are, the walk draws on the shelf no longer.
 *
 * A cart in a man's hands is not spare, whatever he is hauling with it: it
 * is not on the shelf for anyone else to take. Counting it lent it to a
 * second walk, and counting the shelf without the lends let a hauler at the
 * door take a cart a booked walk was coming for — one barrow counted on by
 * two walks either way, and the walk left without it split back into
 * single loads, sometimes after the walk to the castle for it.
 */
export function spareCarts(world: World, owner: Owner, good: GoodId): number {
  const castle = findStorehouse(world, owner);
  if (!castle) return 0;
  let spare = castle.stock[good] ?? 0;
  if (good !== cartFor(world.tick)?.good) return spare; // never lent
  for (const job of world.jobs.values()) {
    if (
      job.owner !== owner ||
      loadOf(job) <= 1 ||
      job.phase === HaulPhase.toDropoff
    )
      continue;
    const hauler =
      job.serfId === undefined ? undefined : world.units.get(job.serfId);
    if (hauler?.cart !== good) spare--;
  }
  return spare;
}

/** `other` moves the same good as `job` from the same door to the same
 * door, on the same bill: a load that could ride on `job`'s cart. */
function sameWalk(job: HaulJob, other: HaulJob): boolean {
  return (
    other.id !== job.id &&
    other.from === job.from &&
    other.to === job.to &&
    other.good === job.good &&
    other.repair === job.repair &&
    other.research === job.research
  );
}

/**
 * A man has just been given `job`. If he has the season's cart in hand, or
 * there is one on the castle shelf for him (spareCarts), the other loads
 * waiting on the board along the same walk ride with his, up to the cart's
 * load. Their reservations carry over, so the source and the destination
 * are owed exactly what they were, in fewer walks.
 *
 * Paired as the walk starts, not as the loads are booked. Booking lent the
 * cart to a walk that could wait a long while for a man, and it sat on the
 * shelf, spoken for, while the men who were free walked one load at a time.
 * Paired here, a cart leaves the shelf only with a man setting out with
 * it, and the loads paired are all those waiting when he does — however
 * long they have waited, which is longest when the village is short of
 * hands and the cart is worth most.
 */
function pairAtClaim(world: World, job: HaulJob, serf: Unit): void {
  const cart = cartFor(world.tick);
  if (!cart || loadOf(job) >= cart.load) return;
  if (serf.cart !== cart.good && spareCarts(world, job.owner, cart.good) <= 0)
    return;
  // Deleting from a Map while iterating it is defined: the loop never
  // revisits an entry and never sees one removed ahead of it.
  for (const other of world.jobs.values()) {
    if (
      other.phase !== HaulPhase.open ||
      !sameWalk(job, other) ||
      loadOf(job) + loadOf(other) > cart.load
    )
      continue;
    job.count = loadOf(job) + loadOf(other);
    world.jobs.delete(other.id);
    if (loadOf(job) >= cart.load) return;
  }
}

/** A walk of more than one load needs the season's cart in the hauler's
 * hands. */
function needsCart(world: World, job: HaulJob, unit: Unit): boolean {
  return loadOf(job) > 1 && unit.cart !== cartFor(world.tick)?.good;
}

/**
 * Send a man just given a walk of several loads to the castle for a cart
 * first, if he has not the season's in hand: the carts are kept there.
 * With none on the shelf the walk is split back into single loads and he
 * goes straight for the first.
 */
function fetchCartFirst(world: World, job: HaulJob, serf: Unit): void {
  if (!needsCart(world, job, serf)) return;
  const want = cartFor(world.tick)?.good;
  const castle = findStorehouse(world, job.owner);
  if (want === undefined || !castle || (castle.stock[want] ?? 0) <= 0) {
    unbatch(world, job);
    return;
  }
  if (atBuilding(serf, castle)) {
    // Takes it on the spot: progress only looks again once his walk to the
    // source has ended, which would send him all the way there and back.
    takeCart(castle, serf, want);
    return;
  }
  if (!walkToBuilding(world.map, serf, castle)) unbatch(world, job);
}

/** At the castle door: one left over from another season goes back on
 * the shelf and the season's comes off it. */
function takeCart(castle: Building, serf: Unit, want: GoodId): void {
  if (serf.cart !== undefined)
    castle.stock[serf.cart] = (castle.stock[serf.cart] ?? 0) + 1;
  castle.stock[want] = (castle.stock[want] ?? 0) - 1;
  serf.cart = want;
}

/** Split a walk of several loads back into walks of one: the same goods
 * spoken for, by more jobs, nothing reserved or released. */
function unbatch(world: World, job: HaulJob): void {
  const extra = loadOf(job) - 1;
  if (extra <= 0) return;
  job.count = undefined;
  // A hauler already winding at a well was given a bucket's time per load
  // (progress); the loads leaving the walk take their time with them.
  if (job.drawUntil !== undefined) {
    const draw = world.buildings.get(job.from)?.type;
    const per = draw === undefined ? undefined : buildingDef(draw).drawTicks;
    if (per !== undefined) job.drawUntil -= per * extra;
  }
  for (let i = 0; i < extra; i++) {
    world.jobs.set(world.nextJobId, {
      id: world.nextJobId,
      good: job.good,
      from: job.from,
      to: job.to,
      owner: job.owner,
      priority: job.priority,
      createdTick: job.createdTick,
      phase: HaulPhase.open,
      ...(job.repair ? {repair: true as const} : {}),
      ...(job.research ? {research: true as const} : {}),
    });
    world.nextJobId++;
  }
}

/** Ticks a man walking a cart home is left alone by the wander pass. */
const CART_HOME_TICKS = 2000;
/** The longest wait returnCarts honours before walking a cart home: a
 * doorstep stand, or the backoff after a walk home found no way. */
const CART_RETRY_TICKS = Math.max(DELIVERY_STAND, JOB_BLOCKED_BACKOFF);

/**
 * Carts go back to the castle between hauls. A man holding one with no
 * haul to use it on walks it home and sets it on the shelf, where the
 * next walk that wants one will find it. A haul given him on the way he
 * takes, cart and all.
 */
function returnCarts(world: World): void {
  for (const unit of world.units.values()) {
    if (unit.dead || unit.cart === undefined || unit.jobId !== undefined)
      continue;
    if (unit.task.t !== UnitTaskKind.idle) continue;
    const castle = findStorehouse(world, unit.owner);
    if (!castle) continue;
    if (atBuilding(unit, castle)) {
      castle.stock[unit.cart] = (castle.stock[unit.cart] ?? 0) + 1;
      unit.cart = undefined;
      unit.task = {t: UnitTaskKind.idle, until: world.tick};
      continue;
    }
    if (unit.task.until > world.tick) {
      if (unit.path !== null) continue; // on his way
      // Standing at the door he just served (DELIVERY_STAND), or waiting
      // out a walk home that found no way: not yet.
      if (unit.task.until - world.tick <= CART_RETRY_TICKS) continue;
    }
    unit.task = walkToBuilding(world.map, unit, castle)
      ? {t: UnitTaskKind.idle, until: world.tick + CART_HOME_TICKS}
      : // Walled off from the castle: no A* every tick for it.
        {t: UnitTaskKind.idle, until: world.tick + JOB_BLOCKED_BACKOFF};
  }
}

/**
 * A cart at the door takes what is waiting, not just what was booked: a
 * walk loads its good off the source's shelf up to the season's cart load
 * (cartFor: a sled in winter, a wheelbarrow from the thaw's end to the
 * first frost, none in the thaw), in this order:
 *
 * - the other walks the board has booked along this same route, from this
 *   door to the same destination — those not yet started, and those a serf
 *   is still walking to the door for, whom it stands down to take other
 *   work. Their walks never happen; their reservations carry over, so the
 *   destination gets exactly what it asked for, in one walk;
 * - then, on a walk home to the castle only, anything on the shelf nobody
 *   has claimed at all: the castle takes anything, where a mill or a site
 *   asked for a number and would be over-filled.
 *
 * A hauler without the season's cart takes one here if this door is the
 * castle's, where they are kept, and there is something to fold in. Returns
 * how many it added.
 */
function topUpCart(
  world: World,
  job: HaulJob,
  from: Building,
  hauler: Unit,
): number {
  const cart = cartFor(world.tick);
  if (!cart) return 0;
  // A well gives up a bucket per drawTicks, paid before he is handed the
  // walk's loads (progress); a load folded in after would skip its turn at
  // the windlass. Walks paired before pickup (pairAtClaim) still ride.
  if (buildingDef(from.type).drawTicks !== undefined) return 0;
  const castle = findStorehouse(world, job.owner);
  if (!castle) return 0;
  let room = cart.load - loadOf(job);
  if (room <= 0) return 0;
  const homeward = castle.id === job.to && from.id !== castle.id;
  const foldable = (other: HaulJob): boolean =>
    (other.phase === HaulPhase.open || other.phase === HaulPhase.toPickup) &&
    sameWalk(job, other) &&
    loadOf(other) <= room;
  if (hauler.cart !== cart.good) {
    // Carts are kept at the castle: a man at its door with empty hands can
    // take the season's, if the walk would use it and no booked walk is
    // coming for it (spareCarts).
    if (hauler.cart !== undefined || from.id !== castle.id) return 0;
    if (spareCarts(world, job.owner, cart.good) <= 0) return 0;
    let worth = false;
    for (const other of world.jobs.values()) {
      if (foldable(other)) {
        worth = true;
        break;
      }
    }
    if (!worth) return 0;
    castle.stock[cart.good] = (castle.stock[cart.good] ?? 0) - 1;
    hauler.cart = cart.good;
  }
  let added = 0;
  const take = (n: number): void => {
    from.stock[job.good] = (from.stock[job.good] ?? 0) - n;
    job.count = loadOf(job) + n;
    room -= n;
    added += n;
  };
  // Deleting from a Map while iterating it is defined: the loop never
  // revisits an entry and never sees one removed ahead of it.
  for (const other of world.jobs.values()) {
    if (room <= 0) break;
    if (!foldable(other)) continue;
    const n = loadOf(other);
    // Its claim on the shelf ends here; its claim on the destination's
    // door becomes this walk's, and inbound already counts it.
    from.reservedOut[job.good] = Math.max(
      0,
      (from.reservedOut[job.good] ?? 0) - n,
    );
    if (other.serfId !== undefined) {
      // He was on his way to the door for it: stood down, empty-handed,
      // for the board to give him something else.
      const walker = world.units.get(other.serfId);
      if (walker && walker.jobId === other.id) {
        walker.jobId = undefined;
        walker.path = null;
        walker.task = {t: UnitTaskKind.idle, until: world.tick};
      }
    }
    world.jobs.delete(other.id);
    take(n);
  }
  if (homeward) {
    const spare = Math.min(room, availableOut(from, job.good));
    if (spare > 0) {
      castle.inbound[job.good] = (castle.inbound[job.good] ?? 0) + spare;
      take(spare);
    }
  }
  return added;
}

function createJob(
  world: World,
  good: GoodId,
  from: EntityId,
  to: EntityId,
  priority: HaulPriority,
  repair?: true,
  research?: true,
): void {
  const source = world.buildings.get(from)!;
  const dest = world.buildings.get(to)!;
  source.reservedOut[good] = (source.reservedOut[good] ?? 0) + 1;
  dest.inbound[good] = (dest.inbound[good] ?? 0) + 1;
  // One load, one job: loads along the same walk go on a cart together
  // when a man sets out with them (pairAtClaim), not here.
  world.jobs.set(world.nextJobId, {
    id: world.nextJobId,
    good,
    from,
    to,
    // Source and dest share an owner by construction (nearestSupply and
    // evacuation both filter on it); the job carries it for dispatch.
    owner: dest.owner,
    priority,
    createdTick: world.tick,
    phase: HaulPhase.open,
    ...(repair ? {repair} : {}),
    ...(research ? {research} : {}),
  });
  world.nextJobId++;
}

// --- Orphaned cargo --------------------------------------------------------

/**
 * A serf holding a good with no job to explain it — his haul was cancelled
 * out from under him (a move order, say) but the good is real and already
 * out of its source building. Hand him a delivery straight into the
 * dropoff phase: whoever wants that good, else the storehouse. The job
 * machinery already copes with a `from` that no longer means anything —
 * reconcile only checks the source while the phase is still toPickup.
 */
function rehomeCarriedGoods(world: World): void {
  for (const serf of world.units.values()) {
    if (serf.dead || serf.jobId !== undefined || serf.carrying === undefined)
      continue;
    if (serf.kind !== UnitTypeId.serf || !isPlayerOwner(serf.owner)) continue;
    if (serf.task.t !== UnitTaskKind.idle) continue; // let him finish the walk he was sent on

    const good = serf.carrying;
    const cargo = cargoOf(serf);
    // A cart's worth goes home: whoever wants this good was asked about one
    // of it, and four set down at a door that has room for one is three
    // too many.
    const to =
      cargo > 1
        ? findStorehouse(world, serf.owner)
        : deliveryTargetFor(world, serf.owner, good);
    if (!to) continue; // no storehouse (eliminated) — he keeps holding it

    const path = findPathToAdjacent(
      world.map,
      Math.floor(serf.x),
      Math.floor(serf.y),
      to.x,
      to.y,
      to.w,
      to.h,
    );
    if (!path) continue; // walled off for now; try again next pass

    const job: HaulJob = {
      id: world.nextJobId++,
      good,
      // The good left its source long ago; nothing reads this once the
      // phase is toDropoff, and reconcile explicitly skips the check.
      from: to.id,
      to: to.id,
      owner: serf.owner,
      priority: 2,
      createdTick: world.tick,
      phase: HaulPhase.toDropoff,
      serfId: serf.id,
      ...(cargo > 1 ? {count: cargo} : {}),
      // Marked by the bill he is actually walking into, for the same
      // reason the matcher marks its own: if that bill is torn up while
      // he walks, reconcile has to stand him down holding the good rather
      // than let him set it down where nothing ships home.
      //
      // Which bill is deliveryTargetFor's own order of preference, asked
      // again here (nothing has moved in between, and `inbound` is only
      // incremented below): a roof mending and studying in the same good
      // took the load for its MASONS, and marking it as the study's meant
      // calling the study off called this repair load back too.
      ...((to.repairNeeds?.[good] ?? 0) > (to.inbound[good] ?? 0)
        ? {repair: true as const}
        : (to.researchNeeds?.[good] ?? 0) > (to.inbound[good] ?? 0)
          ? {research: true as const}
          : {}),
    };
    world.jobs.set(job.id, job);
    to.inbound[good] = (to.inbound[good] ?? 0) + cargo;
    serf.jobId = job.id;
    serf.path = path;
    serf.pathIdx = 0;
    serf.task = {t: UnitTaskKind.haul};
  }
}

/** Somebody who wants this good — a builder or consumer first, else home. */
function deliveryTargetFor(
  world: World,
  owner: Owner,
  good: GoodId,
): Building | undefined {
  const home = findStorehouse(world, owner);
  for (const b of world.buildings.values()) {
    if (b.dead || b.owner !== owner || b === home) continue;
    if (b.state === BuildingState.site) {
      if ((b.siteNeeds?.[good] ?? 0) > (b.inbound[good] ?? 0)) return b;
      continue;
    }
    if ((b.repairNeeds?.[good] ?? 0) > (b.inbound[good] ?? 0)) return b;
    if ((b.researchNeeds?.[good] ?? 0) > (b.inbound[good] ?? 0)) return b;
    const def = buildingDef(b.type);
    const convert = convertRecipeOf(def, b);
    const wantsInput =
      !b.paused &&
      ((convert?.inputs[good] ?? 0) > 0 ||
        (b.type === BuildingTypeId.abbey && good === GoodId.ale));
    if (
      wantsInput &&
      (b.inputs[good] ?? 0) + (b.inbound[good] ?? 0) < INPUT_CAP
    )
      return b;
    // A hungry mine takes the loaf off a passing hauler the same way,
    // against its own shorter cap — RATION_STOCK on the pantry it eats
    // from, never Building.stock, which is the shelf everywhere else here.
    if (
      !b.paused &&
      rationOf(def)?.good === good &&
      (b.inputs[good] ?? 0) + (b.inbound[good] ?? 0) < RATION_STOCK
    )
      return b;
  }
  return home;
}

/**
 * How many candidates a single job will ask the pathfinder about before it
 * gives up and backs off. One was the old behaviour and the bug: the
 * nearest man's bad luck became the job's. Three is enough to step over a
 * knot of stranded serfs — the case that motivated this was two — while
 * keeping the cost of a pass a small constant times the old one rather
 * than idle-count times job-count.
 */
const PATH_TRIES = 3;

/**
 * The walk a hauler still has in front of him before he is standing free
 * at his job's destination — the one measure the inbound census keeps (see
 * it, in dispatch, for what it is for). Undefined when the job's buildings
 * are already gone and reconcile has yet to kill it.
 *
 * `stride` converts a WAIT into the tiles the seat's own serfs cover in
 * that time; dispatch memoizes it per owner, because asking costs a walk
 * over every researched tech.
 */
function reachToDest(
  world: World,
  serf: Unit,
  job: HaulJob,
  stride: (owner: Owner) => number,
): number | undefined {
  const dest = world.buildings.get(job.to);
  if (!dest || dest.dead) return undefined;
  const dc = centerOf(dest);
  // Carrying: it is on his shoulders, so he arrives when he does.
  if (job.phase === HaulPhase.toDropoff)
    return Math.abs(serf.x - dc.x) + Math.abs(serf.y - dc.y);
  // Still fetching: the walk to the shelf he draws from, and then the walk
  // to the door with what he draws.
  const src = world.buildings.get(job.from);
  if (!src || src.dead) return undefined;
  const sc = centerOf(src);
  const reach =
    Math.abs(serf.x - sc.x) +
    Math.abs(serf.y - sc.y) +
    Math.abs(sc.x - dc.x) +
    Math.abs(sc.y - dc.y);
  // And the windlass, where there is one. A well gives its water up over
  // drawTicks and `progress` holds the hauler at the shaft for every tick
  // of it before the return leg starts — six seconds, which is most of ten
  // tiles of walking. Counted as pure movement he read as the soonest hand
  // to a door he would not reach for another two minutes, and withheld a
  // load there for the whole draw.
  const wait =
    job.drawUntil !== undefined
      ? Math.max(0, job.drawUntil - world.tick) // on the windlass now
      : (buildingDef(src.type).drawTicks ?? 0); // not there yet
  return wait > 0 ? reach + wait * stride(job.owner) : reach;
}

/**
 * One key per (destination, good), as `id * PULL_STRIDE + good`.
 *
 * Derived from the goods themselves rather than written down as a number
 * with room to spare. The key is only unique while every good id is under
 * the stride, and a good that broke that would not announce itself: two
 * different (building, good) pairs would quietly share one budget, and a
 * repair somewhere would pull the wrong loads for reasons nothing in the
 * logs could explain. A constant makes that a thing to remember when the
 * nineteenth good becomes the sixty-fourth; this makes it impossible.
 */
const PULL_STRIDE = Math.max(...GOODS) + 1;

/**
 * How many loads of each good an ordered repair may pull up to its own
 * tier, keyed by (destination, good). Null — the common case — when no
 * building anywhere is under repair, so a village at peace pays nothing
 * for this.
 *
 * The matcher books a repair's materials at construction priority and then
 * nets what it asks for against `inbound` (see match). Both halves are
 * right on their own and wrong together, which is what this repairs.
 *
 * Netting is right about QUANTITY: a load already walking in will feed the
 * repair when it lands, whatever it was sent for — deliver() puts any good
 * arriving at a building with an outstanding repairNeeds straight into the
 * walls. Booking a second load for a need already covered would just haul
 * a plank the village did not need moved.
 *
 * But netting silently threw the PRIORITY away with it, and at a
 * storehouse that is fatal. The storehouse is where every producer
 * evacuates to, so its `inbound` is permanently thick with priority-3
 * hauls; a repair ordered on it nets to `want <= 0` for every good, raises
 * no demand at all, and so never gets the tier-1 job that was the entire
 * point of ordering it. In one recorded match the castle was repaired at
 * 60% health with 14 open evacuation jobs standing against it, some 4,400
 * ticks old, and the order sat at "wants 3 wood, 2 stone" until the
 * building was destroyed 3,700 ticks later. Nothing was wrong with the
 * village's stores or its ground: the loads were there and nobody was
 * ever told to hurry.
 *
 * So the repair pulls rather than books. The loads already on their way
 * ride at its tier for as long as it needs them, which costs no extra
 * haulage and is exactly the urgency the player asked for. Bounded by what
 * the repair still wants, because beyond that the loads are ordinary
 * evacuation again and outranking a site's planks with them would be the
 * same mistake pointing the other way.
 */
function repairPull(world: World): Map<number, number> | null {
  let out: Map<number, number> | null = null;
  for (const b of world.buildings.values()) {
    if (b.dead || !b.repairNeeds) continue;
    for (const good of GOODS) {
      const want = b.repairNeeds[good] ?? 0;
      if (want <= 0) continue;
      out ??= new Map();
      out.set(b.id * PULL_STRIDE + good, want);
    }
  }
  return out;
}

/**
 * The tier this job actually rides in, spending a repair's pull if one is
 * standing for it.
 *
 * Spends: call it exactly once per job per pass, in a fixed order (hands in
 * flight, then the open queue oldest-first), or the tiers stop being a
 * function of the world and the sim stops being deterministic.
 *
 * A job already at tier 1 spends the pull too, and is why this does not
 * short-circuit on one. Away from the storehouse the netting works and the
 * matcher books the repair's own tier-1 haul; letting that job through
 * without spending would leave the whole pull unspent beside it, to be
 * handed to evacuation loads the mend has no use for.
 */
function tierOf(job: HaulJob, pull: Map<number, number> | null): HaulPriority {
  if (pull === null) return job.priority;
  const key = job.to * PULL_STRIDE + job.good;
  const left = pull.get(key);
  if (left === undefined || left <= 0) return job.priority;
  pull.set(key, left - 1);
  return 1;
}

// --- Serf claiming ---------------------------------------------------------

/**
 * The load home: an idle serf already standing at a building takes that
 * building's own open job before anything else is handed out. At, not in —
 * the test is atBuilding, a reach measured to the footprint, so the man on
 * the doorstep counts and nobody is ever inside the walls.
 *
 * This is the trip the village kept failing to make. A serf carries bread
 * to the mine, sets it down, and stands there with silver on the shelf at
 * his feet; the loop below then deals the oldest job of whichever tier is
 * short of hands, and hands it to whoever is nearest *it* — which is him,
 * because he is the only one free. So he walks back to the castle empty,
 * and the silver waits for somebody to walk out for it. Two crossings for
 * a load that was already in reach.
 *
 * Dealing these first is not a thumb on the scale for the tiers: the share
 * they split (HAUL_SHARE) rations *walks*, and a job picked up where the
 * man is standing costs none. He takes the building's most urgent load
 * first — for its own reason, not because the loop below would have
 * ordered them that way. It would not: it picks a tier by how far that
 * tier sits below its share of the hands before it sorts within one. Here
 * there is no walk to ration between them, so urgency is all that is left
 * to sort on.
 *
 * Deliberately a pass over the board rather than something progress() does
 * on the tick a delivery lands: a serf has to be genuinely idle for the
 * beat after a dropoff or he is invisible to the recruitment sweep, which
 * runs later in the same tick — and a site starved of its builder claims
 * the next hand to come free precisely there (systems/staffing.ts). So he
 * stands, is offered to the village first, and picks the load up on the
 * next pass if nobody wanted him.
 */
function takeStandingJobs(
  world: World,
  open: HaulJob[],
  idleByOwner: Map<Owner, Unit[]>,
): void {
  // Grouped by source: a building's jobs come up together, and the men
  // standing at it are found once for all of them rather than once each.
  const bySource = new Map<EntityId, HaulJob[]>();
  for (const job of open) {
    if (!idleByOwner.has(job.owner)) continue;
    let jobs = bySource.get(job.from);
    if (!jobs) bySource.set(job.from, (jobs = []));
    jobs.push(job);
  }

  for (const [from, jobs] of bySource) {
    const b = world.buildings.get(from);
    if (!b || b.dead) continue; // reconcile will clean it up
    // Source and destination share an owner by construction, so the
    // building's own is the job's — and it is the one a serf must match.
    const idle = idleByOwner.get(b.owner);
    if (!idle || idle.length === 0) continue;
    // Most urgent first, then the board's own FIFO. Not what the loop below
    // would have done with them: that picks a TIER by how far it sits below
    // its share of the hands and only then sorts within it, so an imbalanced
    // board deals a tier 3 load ahead of a tier 1 one by design. This is the
    // order that is right for a man already standing here — the building's
    // most urgent load first, since none of them costs him a walk.
    //
    // `job.priority`, deliberately, and not the effective tier a repair's
    // pull would give it (see repairPull). Two reasons, and the first is
    // that this sort is already a different discipline from the tiers: it
    // is a strict rank among the loads of ONE source, where the pull ranks
    // by DESTINATION, so all the pull could decide here is which of a
    // building's own loads leaves first — never whether the mend is served
    // at all. The main route below is where a repair takes its hands, and
    // it has the pull.
    //
    // The second is that the budget is per pass and spent, so honoring it
    // in two claiming routes means fixing an order between them and
    // keeping it fixed, for a reordering worth this little. If load-home
    // ever does want it, thread the same map through and spend it here
    // first — this route runs first — rather than growing a second budget.
    jobs.sort(
      (a, z) =>
        a.priority - z.priority || a.createdTick - z.createdTick || a.id - z.id,
    );
    // Whoever is standing here and still cannot reach the door — a man
    // sealed into a pocket at the wall. Remembered across this building's
    // jobs, because it is the same walk every time and asking twice only
    // spends the pathfinder (the dispatch loop keeps the same memo, for
    // the same reason).
    let refused: Set<number> | undefined;
    for (const job of jobs) {
      if (world.jobs.get(job.id) !== job) continue; // rode on another's cart
      // Reservations should make this hold; if they somehow do not, leave
      // the job on the board for reconcile rather than walk a man onto an
      // empty shelf.
      if ((b.stock[job.good] ?? 0) < 1) continue;
      // The first man standing here who can actually get to the door. Not
      // simply the first standing here: one sealed-in serf must not answer
      // for the building and send every load in it back to the ordinary
      // board, which is the bug PATH_TRIES records below in its own words
      // — the nearest man's bad luck becoming the job's.
      let serf: Unit | undefined;
      let path: number[] | null = null;
      let i = -1;
      for (let k = 0; k < idle.length; k++) {
        const cand = idle[k]!;
        if (refused?.has(cand.id) || !atBuilding(cand, b)) continue;
        // The same walk the dispatch loop below would hand him, and for a
        // man already on the ring the pathfinder returns it empty without
        // a search — so this costs nothing in the ordinary case, and he
        // goes through arrival like everybody else rather than drawing
        // from the shelf a tick early. (At the well it is the few steps
        // round to the crank, unless he is already standing at it.)
        path = findPathToSource(
          world.map,
          Math.floor(cand.x),
          Math.floor(cand.y),
          b,
        );
        if (path) {
          serf = cand;
          i = k;
          break;
        }
        (refused ??= new Set()).add(cand.id);
      }
      if (!serf || !path) break; // nobody left here who can reach it
      idle.splice(i, 1);
      job.phase = HaulPhase.toPickup;
      job.serfId = serf.id;
      // Claimed, so the unreachable tally starts over — and the backoff
      // with it. A man who can walk to this door is the standing answer to
      // the question the backoff was asking, and leaving the stamp on
      // would hide the job again if he were ever stood back down.
      job.blockedCount = 0;
      job.blockedUntil = undefined;
      serf.jobId = job.id;
      serf.path = path;
      serf.pathIdx = 0;
      serf.task = {t: UnitTaskKind.haul};
      pairAtClaim(world, job, serf);
      fetchCartFirst(world, job, serf);
      if (idle.length === 0) break;
    }
  }
}

function dispatch(world: World): void {
  // Collect the open jobs, in two lists, because the two claiming routes
  // below do not mean the same thing by "blocked". The backoff records
  // that no idle serf could WALK to the source (see the failure path at
  // the foot of this function) — which is a fact about the ground between
  // here and there, and says nothing whatever about a man already standing
  // on the shelf. Hiding the load from him for JOB_BLOCKED_BACKOFF ticks
  // is how a serf ends up standing on goods doing nothing, which is the
  // one thing this whole file exists to prevent.
  const open: HaulJob[] = [];
  const standing: HaulJob[] = [];
  for (const job of world.jobs.values()) {
    if (job.phase !== HaulPhase.open) continue;
    standing.push(job);
    if (job.blockedUntil === undefined || world.tick >= job.blockedUntil)
      open.push(job);
  }
  if (standing.length === 0) return;

  // Idle serfs, bucketed by faction — a job is only ever offered to serfs of
  // its own owner.
  const idleByOwner = new Map<Owner, Unit[]>();
  for (const u of world.units.values()) {
    if (
      u.dead ||
      u.kind !== UnitTypeId.serf ||
      !isPlayerOwner(u.owner) ||
      u.jobId !== undefined
    )
      continue;
    // Walking under a player's move order is not idleness — leave them be
    // until they arrive (movement flips the task back to idle there). Nor
    // is a serf who is still holding something free: the pickup below
    // overwrites what he carries, which would destroy a real good with no
    // ledger entry to show for it. He owes that delivery first, and
    // rehomeCarriedGoods is what hands it to him.
    if (u.task.t === UnitTaskKind.idle && u.carrying === undefined) {
      let bucket = idleByOwner.get(u.owner);
      if (!bucket) idleByOwner.set(u.owner, (bucket = []));
      bucket.push(u);
    }
  }
  if (idleByOwner.size === 0) return;

  // The load home, before the board is dealt at all (see takeStandingJobs).
  takeStandingJobs(world, standing, idleByOwner);
  // ...which can have taken the last free hand. The check above no longer
  // covers the sort below, so it is asked again: the buckets survive, but
  // every man in them may have just walked off with a load.
  let anyIdle = false;
  for (const bucket of idleByOwner.values()) {
    if (bucket.length > 0) {
      anyIdle = true;
      break;
    }
  }
  if (!anyIdle) return;
  // Everything left is backed off: the standing route has had its look,
  // and the board has nothing it may deal this tick.
  if (open.length === 0) return;

  // Sort only once we know somebody can actually claim a job — this runs
  // every tick, and most ticks have no idle serfs. Oldest first; the tier is
  // chosen below, per hand, and this is the order within it.
  open.sort((a, z) => a.createdTick - z.createdTick || a.id - z.id);

  // Per owner: the open jobs of each tier in that order, and how many hands
  // each tier already has — every job a serf is walking for, pickup or
  // dropoff, counts as one. Rehomed cargo (a priority-2 delivery with no
  // pickup) counts like any other.
  //
  // The tier a job rides in is `tierOf`, not `job.priority`: an ordered
  // repair pulls the loads already walking its way up to its own tier
  // instead of booking new ones. Hands in flight are counted first, so
  // they spend the pull before the open queue sees it.
  const pull = repairPull(world);
  const queues = new Map<Owner, [HaulJob[], HaulJob[], HaulJob[]]>();
  const busy = new Map<Owner, [number, number, number]>();
  /**
   * Per building, how far off each man is who is already walking there on
   * another errand and will be free standing at it — a hauler whose load
   * lands at this very door, and whom `progress` then stands down idle
   * right there.
   *
   * The board could not see them, and that cost the village its cheapest
   * trip twice over. A serf carries the miners' bread out; while he is
   * still on the road the matcher raises the mine's silver, and this loop's
   * own dispatch — which only ever looks at men who are idle NOW — sends
   * the nearest idle hand across the map for it. The job is claimed by the
   * time the bread lands, so it is off the open board and out of reach of
   * the man standing on the shelf (takeStandingJobs deals open jobs only).
   * He walks home empty and the other man walks out. Two crossings for a
   * load a man was about to be standing on.
   *
   * So the claim goes to whoever has the least walk left to the SOURCE,
   * counting the men already walking there on another errand (a rank on
   * Manhattan distance, not a prediction of arrival — see where it is
   * spent, below). Preventing, not undoing: nobody is
   * pulled off a job he has claimed — the load is simply left on the board
   * for the man who is nearly there, and he takes it by the ordinary
   * standing-job route on the pass after he lands.
   *
   * The WHOLE errand counts, not just its last leg. A man still walking to
   * the storehouse to collect the bread is as surely bound for the mine as
   * one already carrying it — he just has the shelf to call at first — so
   * his reach is the walk to that shelf plus the walk here with it.
   * Counting only the dropoff leg left the window open for exactly as long
   * as a pickup takes, which is usually the longer half of the errand: the
   * silver was dealt while he fetched, and he arrived to a reserved shelf
   * and an empty board.
   *
   * What is NOT here is anyone who will not be a free pair of hands at
   * this door: a man coming to take up a post (UnitTaskKind.staff) stops
   * being a hand at all, and a plain move order says nothing about intent.
   * A man whose job DRAWS from this building is no exception to bother
   * stating — the key is his destination, so he is simply not in it.
   *
   * Distances, not the men: the comparison below only ever wanted a
   * number, and the anchor is the same building either way (this key is
   * that loop's `job.from`), so `centerOf` agrees and the work is done
   * once here instead of per job there.
   *
   * Gathered in the hands-in-flight pass rather than one of its own: this
   * runs every tick, and that pass already walks exactly the jobs with a
   * carrier on them, under exactly the owner filter this wants. Map order
   * is id order, the tie-break the whole sim reads by, so the census comes
   * out the same every run.
   */
  const inbound = new Map<EntityId, number[]>();
  /**
   * Tiles a serf of this seat covers in a tick — the bridge that puts a
   * WAIT on the same scale as the WALK either side of it, since the census
   * measures in tiles and one of the things in a hauler's way is a
   * windlass.
   *
   * The seat's own stride, boots and all (ModifierKey.serfSpeed, +15%),
   * because reading the raw 1.5 converts a wait into too FEW tiles for a
   * booted village — and too few tiles is too short a reach, which is the
   * side that withholds a load it should have dealt. Erring there is the
   * very fault the draw term exists to fix, in miniature.
   *
   * Lazily, per seat, and only ever asked where the source actually makes
   * a man wait: getModifier walks every researched tech (movementSystem
   * caches it per tick for that same reason), and the well is the only
   * building in the game with drawTicks, so a village without one never
   * pays for this at all.
   */
  const strides: number[] = [];
  const strideOf = (owner: Owner): number =>
    (strides[owner] ??=
      effectiveSpeed(
        UnitTypeId.serf,
        getModifier(world, owner, ModifierKey.serfSpeed),
      ) / TICKS_PER_SECOND);
  for (const job of world.jobs.values()) {
    if (job.serfId === undefined || !idleByOwner.has(job.owner)) continue;
    let b = busy.get(job.owner);
    if (!b) busy.set(job.owner, (b = [0, 0, 0]));
    b[tierOf(job, pull) - 1]!++;
    const serf = world.units.get(job.serfId);
    // Both halves of the link, because reconcile repairs a broken one on
    // its own pass rather than this one. A serf whose `jobId` has moved on
    // is no longer walking this errand, and counting him for it would book
    // a second slot beside the one his real errand already books.
    if (!serf || serf.dead || serf.jobId !== job.id) continue;
    const reach = reachToDest(world, serf, job, strideOf);
    if (reach === undefined) continue; // reconcile will kill the job
    let hands = inbound.get(job.to);
    if (!hands) inbound.set(job.to, (hands = []));
    hands.push(reach);
  }
  for (const job of open) {
    if (world.jobs.get(job.id) !== job) continue; // rode on another's cart
    // Taken by takeStandingJobs, which ran above — and counted in `busy`
    // just now, since it has a carrier. Skipping it here is also what
    // keeps it from spending the repair's pull a second time.
    if (job.phase !== HaulPhase.open) continue;
    if (!idleByOwner.has(job.owner)) continue;
    let q = queues.get(job.owner);
    if (!q) queues.set(job.owner, (q = [[], [], []]));
    q[tierOf(job, pull) - 1]!.push(job);
  }

  for (const [owner, idle] of idleByOwner) {
    const q = queues.get(owner);
    if (!q) continue;
    const hands = busy.get(owner) ?? [0, 0, 0];
    const next = [0, 0, 0];
    // Per source building, the serfs already found unable to reach it in
    // this pass. Cleared with the pass: the map changes and so do they.
    const unreachableBy = new Map<number, Set<number>>();
    while (idle.length > 0) {
      // The tier furthest below its share of the hands (HAUL_SHARE); on a
      // tie the more urgent one, tier 1 before 2 before 3, which is what
      // the ascending scan with a strict `>` gives. Shares are taken over
      // the tiers that still
      // have a job to give, and so are the hands already out for them: a
      // tier with nothing left is not in the sum, so its share falls to
      // whoever has work, and a lone site's six planks still take every
      // hand. The target counts the hand about to be given, so two hands
      // over shares 2:1 split one and one rather than both to the two.
      let shareSum = 0;
      let handsOut = 0;
      for (let t = 0; t < 3; t++) {
        if (next[t]! >= q[t]!.length) continue;
        shareSum += HAUL_SHARE[(t + 1) as HaulPriority];
        handsOut += hands[t]!;
      }
      if (shareSum === 0) break;
      let tier = -1;
      let bestDeficit = -Infinity;
      for (let t = 0; t < 3; t++) {
        if (next[t]! >= q[t]!.length) continue;
        const target =
          (HAUL_SHARE[(t + 1) as HaulPriority] / shareSum) * (handsOut + 1);
        const deficit = target - hands[t]!;
        if (deficit > bestDeficit) {
          bestDeficit = deficit;
          tier = t;
        }
      }
      const job = q[tier]![next[tier]!]!;
      next[tier]!++;
      if (world.jobs.get(job.id) !== job) continue; // rode on another's cart

      const from = world.buildings.get(job.from);
      if (!from) continue; // reconcile will clean it up

      // The nearest idle serf who can actually get there.
      //
      // Nearest alone was not enough. A serf who cannot path to the source
      // is not a candidate at all, and treating his predicament as the
      // job's fault is what turns one stranded man into a dead village: he
      // stays in the pool, is nearest again for the next job and the next,
      // and every one of them backs off four times and is finally aborted
      // as unreachable with a demand backoff on its destination. Two serfs
      // walled into a wheat farm's footprint stopped a village's haulage
      // outright this way, with the goods sitting in the castle and
      // twenty-five idle men who could all have walked there.
      //
      // So step outward: take the nearest, and if the ground says no, pass
      // him over and take the next.
      //
      // The stepping is bounded at PATH_TRIES, so this is not the same as
      // "blocked only when the source is truly unreachable": a job whose
      // PATH_TRIES nearest are all walled in still backs off while somebody
      // further out could have walked it. What keeps that from being the
      // old bug is the refusal memo below — the next job from the same
      // source skips the men already found wanting, so the search does
      // reach past them, just across jobs rather than within one. A source
      // that no idle serf can reach still lands on the backoff, which is
      // what it was written for.
      const c = centerOf(from);
      // Whoever has already failed to reach THIS source during this pass.
      // A building's jobs come up together and it is the same walk every
      // time, so asking twice only spends the pathfinder.
      let refused = unreachableBy.get(job.from);

      let serf: Unit | undefined;
      let path: number[] | null = null;
      let bestIdx = -1;
      for (let tries = 0; tries < PATH_TRIES; tries++) {
        bestIdx = -1;
        let bestDist = Infinity;
        for (let i = 0; i < idle.length; i++) {
          const s = idle[i]!;
          if (refused?.has(s.id)) continue;
          const dist = Math.abs(s.x - c.x) + Math.abs(s.y - c.y);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }
        if (bestIdx < 0) break; // everybody near has already been refused
        const cand = idle[bestIdx]!;
        path = findPathToSource(
          world.map,
          Math.floor(cand.x),
          Math.floor(cand.y),
          from,
        );
        if (path) {
          serf = cand;
          break;
        }
        if (!refused) unreachableBy.set(job.from, (refused = new Set()));
        refused.add(cand.id);
      }
      if (!path || !serf) {
        job.blockedUntil = world.tick + JOB_BLOCKED_BACKOFF;
        job.blockedCount = (job.blockedCount ?? 0) + 1;
        if (job.blockedCount >= 4) {
          // Persistently unreachable (a walled-in doorway, say): stop pinning
          // the source's stock and suspend this demand so other consumers —
          // like storehouse evacuation — can have the goods.
          const dest = world.buildings.get(job.to);
          if (dest) {
            dest.demandBackoff ??= {};
            dest.demandBackoff[job.good] = world.tick + 600;
          }
          abortJob(world, job, 'unreachable after repeated attempts');
        }
        continue;
      }
      // Somebody can walk to this door, whatever an older pass concluded.
      job.blockedCount = 0;

      // Is somebody already nearly here on another errand? Then the load
      // is his: leave it open, and he takes it from the doorstep on the
      // pass after he lands (takeStandingJobs). See the census above for
      // what this is worth and why it withholds rather than reassigns.
      //
      // Weighed against the man the scan actually settled on, which is why
      // it is asked down here rather than before the pathfinder. Up there
      // the only candidate to hand was the NEAREST idle serf, and he may
      // be sealed into a pocket at the wall — so a load could lose its
      // withholding to a man who was never going to carry it, and go out
      // with somebody further off than the carrier already walking here.
      // Down here the comparison is against the man who would take it.
      // The cost is a path for a load that ends up withheld, which is
      // bounded by the census being empty for every building nobody is
      // walking to.
      //
      // Manhattan on both sides, and deliberately nothing cleverer. It is
      // a rank, not a prediction: the pathfinder walks eight directions
      // over trails and roads that each carry their own step cost and
      // speed (path.ts, systems/movement.ts), so neither number is a time
      // and a man whose route detours or crosses slow ground can read
      // nearer than he will arrive. What matters is that BOTH sides are
      // measured the same way, which is the same discipline the candidate
      // scan below already keeps — it takes the nearest by this measure
      // and only then asks the pathfinder whether he can get there at all.
      // Pricing a real route here would cost a search per candidate per
      // job, which is the very expense PATH_TRIES exists to bound.
      //
      // A tie goes to the idle man: he can set off now.
      //
      // Bounded by nothing but that comparison, deliberately, and at every
      // tier: a load waits only while waiting is genuinely the faster way
      // to move it, and the moment it is not — the man dies, is recruited
      // off the road, or simply falls behind — the next pass deals it.
      const waiting = inbound.get(job.from);
      if (waiting !== undefined && waiting.length > 0) {
        const taker = Math.abs(serf.x - c.x) + Math.abs(serf.y - c.y);
        let soonestK = -1;
        let soonestReach = Infinity;
        for (let k = 0; k < waiting.length; k++) {
          const reach = waiting[k]!;
          if (reach < soonestReach) {
            soonestReach = reach;
            soonestK = k;
          }
        }
        if (soonestK >= 0 && soonestReach < taker) {
          waiting.splice(soonestK, 1); // one man, one load
          continue; // left on the board for him
        }
      }

      idle.splice(bestIdx, 1);
      hands[tier]!++;
      job.phase = HaulPhase.toPickup;
      job.serfId = serf.id;
      serf.jobId = job.id;
      serf.path = path;
      serf.pathIdx = 0;
      serf.task = {t: UnitTaskKind.haul};
      pairAtClaim(world, job, serf);
      fetchCartFirst(world, job, serf);
      // And he is bound for this job's destination now, so a load sourced
      // there LATER IN THIS SAME PASS can wait for him like any other
      // inbound hand. The census is built once, before the queue is dealt,
      // so without this the chain the whole mechanism is for — carry a
      // load in, take the next one out — was broken for any second load
      // the same pass happened to reach.
      const bound = reachToDest(world, serf, job, strideOf);
      if (bound !== undefined) {
        let hs = inbound.get(job.to);
        if (!hs) inbound.set(job.to, (hs = []));
        hs.push(bound);
      }
    }
  }
}

// --- Job progression (pickup / dropoff on arrival) -------------------------

function progress(world: World): void {
  for (const unit of world.units.values()) {
    if (
      unit.dead ||
      unit.jobId === undefined ||
      unit.task.t !== UnitTaskKind.haul
    )
      continue;
    if (unit.path !== null) continue; // still walking

    const job = world.jobs.get(unit.jobId);
    if (!job) {
      unit.jobId = undefined;
      unit.task = {t: UnitTaskKind.idle, until: world.tick};
      continue;
    }

    if (job.phase === HaulPhase.toPickup) {
      const from = world.buildings.get(job.from);
      if (!from || from.dead) {
        abortJob(world, job, 'source vanished before pickup');
        continue;
      }
      // A walk of several loads starts at the castle, where the carts are:
      // one left over from another season goes back on the shelf there and
      // the season's comes off it.
      if (needsCart(world, job, unit)) {
        const want = cartFor(world.tick)?.good;
        const castle = findStorehouse(world, job.owner);
        if (want === undefined || !castle || (castle.stock[want] ?? 0) <= 0) {
          unbatch(world, job); // somebody took the last one first
        } else if (!atBuilding(unit, castle)) {
          if (!walkToBuilding(world.map, unit, castle)) unbatch(world, job);
          continue;
        } else {
          takeCart(castle, unit, want);
        }
      }
      // The walk ended, but did it arrive? A route lost to new construction
      // ends it short, and only a serf actually standing at the source may
      // draw from it — otherwise the good leaves the building by post.
      if (!atBuilding(unit, from)) {
        if (!walkToSource(world.map, unit, from)) {
          abortJob(world, job, 'no way back to the source');
        }
        continue;
      }
      const load = loadOf(job);
      if ((from.stock[job.good] ?? 0) < load) {
        // Reservation should prevent this; reconcile will warn. Retry later.
        abortJob(world, job, 'source out of stock at pickup');
        continue;
      }
      // Somewhere that has to be worked to give up its goods — the well and
      // its windlass. The serf stands at it for drawTicks before anything is
      // in its hands; the reservation is already held, so nothing else can
      // take the water it is winding up. (Held here, before the stock is
      // decremented, so a serf killed mid-draw loses the trip and not the
      // good.)
      const draw = buildingDef(from.type).drawTicks;
      if (draw !== undefined) {
        if (job.drawUntil === undefined) {
          // A bucket at a time, however many the cart holds.
          job.drawUntil = world.tick + draw * load;
          continue;
        }
        if (world.tick < job.drawUntil) continue;
      }
      from.stock[job.good] = (from.stock[job.good] ?? 0) - load;
      releaseSource(world, job);
      const taken = load + topUpCart(world, job, from, unit);
      unit.carrying = job.good;
      unit.carryCount = taken > 1 ? taken : undefined;
      job.phase = HaulPhase.toDropoff;

      const to = world.buildings.get(job.to);
      if (!to || to.dead) {
        abortJob(world, job, 'destination vanished at pickup');
        continue;
      }
      const path = findPathToAdjacent(
        world.map,
        Math.floor(unit.x),
        Math.floor(unit.y),
        to.x,
        to.y,
        to.w,
        to.h,
      );
      if (!path) {
        abortJob(world, job, 'no path to destination');
        continue;
      }
      unit.path = path;
      unit.pathIdx = 0;
    } else if (job.phase === HaulPhase.toDropoff) {
      const to = world.buildings.get(job.to);
      if (!to || to.dead) {
        abortJob(world, job, 'destination vanished before dropoff');
        continue;
      }
      // Same again at the other end: the good is on his shoulders, so it
      // arrives when he does. Cargo is kept on a give-up — he walks away
      // holding it, and rehomeCarriedGoods finds it a home from idle.
      if (!atBuilding(unit, to)) {
        if (!walkToBuilding(world.map, unit, to)) {
          abortJob(world, job, 'no way back to the destination', true);
        }
        continue;
      }
      // The reservation goes BEFORE the good does: he is standing at the
      // door, so this load is no longer on its way, and whatever deliver()
      // sets off — a bill settling, a study opening its books — sees the
      // building with the load inside rather than still on the road.
      // Nothing else deliver() looks at is a reservation.
      releaseDest(world, job);
      for (let i = loadOf(job); i > 0; i--) deliver(world, to, job.good);
      unit.carrying = undefined;
      unit.carryCount = undefined;
      unit.jobId = undefined;
      // Left standing where he set it down, for DELIVERY_STAND ticks: the
      // doorstep is a claim on this building's own waiting load
      // (takeStandingJobs), and wander runs later in this very tick and
      // would otherwise walk him off it. Still idle, so the recruitment
      // sweep and the board both see him this tick exactly as before —
      // `until` is read by wanderSystem alone for a serf.
      unit.task = {t: UnitTaskKind.idle, until: world.tick + DELIVERY_STAND};
      world.jobs.delete(job.id);
    }
  }
}

function deliver(world: World, to: Building, good: GoodId): void {
  if (to.state === BuildingState.site && to.siteNeeds) {
    if ((to.siteNeeds[good] ?? 0) === 0 && TOOL_OF[to.type] === good) {
      // The post's pre-ordered tool: not a construction material — it
      // waits in the rack for the builder-turned-worker (construction
      // completion / staffing consume it from there).
      to.inputs[good] = (to.inputs[good] ?? 0) + 1;
      return;
    }
    const committed = anyDelivered(to);
    to.siteNeeds[good] = Math.max(0, (to.siteNeeds[good] ?? 0) - 1);
    // The load that commits a monument is the one that puts it on every
    // rival's map (visibility.ts), and a mark on a map nobody happens to
    // be looking at is not a warning. Say so out loud, once.
    if (to.type === BuildingTypeId.monument && !committed && anyDelivered(to)) {
      world.pendingEvents.push({
        kind: GameEventKind.monumentRising,
        owner: to.owner,
      });
    }
    if (good === GoodId.hammer) {
      // Borrowed, not consumed: the hammer survives in the site's hands
      // and goes back on the shelf at completion. Losing the site is the
      // only way to lose it.
      to.inputs[GoodId.hammer] = (to.inputs[GoodId.hammer] ?? 0) + 1;
      return;
    }
    world.ledger.consumed[good] = (world.ledger.consumed[good] ?? 0) + 1;
    return;
  }
  if ((to.repairNeeds?.[good] ?? 0) > 0) {
    // A repair material goes to the masons where it lands, never onto the
    // shelf: it buys its hp now and the walls climb over the next ticks.
    applyRepairMaterial(world, to, good);
    return;
  }
  if ((to.researchNeeds?.[good] ?? 0) > 0) {
    // A study's load is spent at the threshold — into the books, not onto
    // a shelf.
    //
    // BELOW the repair and ABOVE the ale, and both places are the tiers
    // written out: an Abbey can owe an ordered repair and a study in the
    // same stone, and the board ranks the masons first (the repair pull
    // even drags the loads already walking up to their tier). Taking that
    // stone into the books at the door would undo the whole of it. The
    // festival's ale is the other way about — while a bill for Festivals
    // or Ale Rations is open, the barrel coming through the door is the
    // one the scholars asked for and the party waits its turn.
    to.researchNeeds![good] = (to.researchNeeds![good] ?? 0) - 1;
    world.ledger.consumed[good] = (world.ledger.consumed[good] ?? 0) + 1;
    // The last load opens the books on this tick rather than the next —
    // researchSystem has already run by the time a hauler reaches the door
    // (see settleResearchBill for the order and what the gap looks like).
    if (
      goodKeys(to.researchNeeds!).every(g => (to.researchNeeds![g] ?? 0) <= 0)
    )
      settleResearchBill(world, to);
    return;
  }
  const def = buildingDef(to.type);
  if (TOOL_OF[to.type] === good) {
    // The post's tool hangs in the rack until a recruit takes it up.
    to.inputs[good] = (to.inputs[good] ?? 0) + 1;
  } else if (
    def.recipeOptions
      ? def.recipeOptions.some(o => (o.recipe.inputs[good] ?? 0) > 0)
      : (convertRecipeOf(def, to)?.inputs[good] ?? 0) > 0
  ) {
    // Any recipe on the Smith's menu keeps its ingredients: iron that
    // arrives after the queue switched to bows stays in the buffer for
    // the next iron batch instead of bouncing home off the output shelf.
    to.inputs[good] = (to.inputs[good] ?? 0) + 1;
  } else if (to.type === BuildingTypeId.abbey && good === GoodId.ale) {
    to.inputs[GoodId.ale] = (to.inputs[GoodId.ale] ?? 0) + 1;
  } else if (rationOf(def)?.good === good) {
    // The miners' bread waits in the buffer, not on the output shelf —
    // the shelf is what evacuation carts home, and a mine that shipped
    // its own dinner back to the castle would never eat.
    to.inputs[good] = (to.inputs[good] ?? 0) + 1;
  } else if (def.trains) {
    // Training ingredients live in the input buffer too.
    to.inputs[good] = (to.inputs[good] ?? 0) + 1;
  } else {
    to.stock[good] = (to.stock[good] ?? 0) + 1;
  }
}

// --- Reconcile: validate every live job, repair loudly ---------------------

function reconcile(world: World): void {
  // Direct Map iteration is safe here: abortJob only deletes entries, and
  // JS Maps tolerate deletion mid-iteration. unassignJob can add the single
  // loads it splits a walk into; the loop reaches them later in this same
  // pass and checks them like any other job on the board.
  for (const job of world.jobs.values()) {
    const from = world.buildings.get(job.from);
    const to = world.buildings.get(job.to);
    if (!to || to.dead) {
      abortJob(world, job, 'reconcile: destination gone');
      continue;
    }
    if (job.phase !== HaulPhase.toDropoff && (!from || from.dead)) {
      abortJob(world, job, 'reconcile: source gone');
      continue;
    }
    if (job.phase !== HaulPhase.open) {
      const serf =
        job.serfId !== undefined ? world.units.get(job.serfId) : undefined;
      if (!serf || serf.dead) {
        unassignJob(world, job);
        continue;
      }
      if (serf.jobId !== job.id) {
        abortJob(world, job, 'reconcile: serf link broken');
        continue;
      }
      if (job.phase === HaulPhase.toDropoff && serf.carrying !== job.good) {
        abortJob(world, job, 'reconcile: carried good mismatch');
        continue;
      }
    }
    // A repair haul with nothing left to mend — the building settled the
    // last of the bill out of its own stores while this one was walking.
    // The plank stays in his hands; logistics finds it another home.
    if (job.repair && (to.repairNeeds?.[job.good] ?? 0) === 0) {
      abortJob(world, job, 'reconcile: repair no longer needs good', true);
      continue;
    }
    // A study haul whose bill is gone — the order was dropped with the
    // Abbey, or the debug lever finished it. The good stays in his hands:
    // an Abbey has no shelf that anything ever leaves from, so a load left
    // there would be a load out of the world.
    if (job.research && (to.researchNeeds?.[job.good] ?? 0) === 0) {
      abortJob(world, job, 'reconcile: study no longer needs good', true);
      continue;
    }
    // Sites whose need for this good vanished (e.g. completed early or
    // over-provisioned): cancel surplus inbound jobs. The post's own
    // pre-ordered tool is exempt — it was never in siteNeeds to begin
    // with, and the post wants it however far along the walls are.
    if (
      to.state === BuildingState.site &&
      to.siteNeeds &&
      (to.siteNeeds[job.good] ?? 0) === 0 &&
      TOOL_OF[to.type] !== job.good
    ) {
      abortJob(world, job, 'reconcile: site no longer needs good');
      continue;
    }
    // Producers whose output evaporated (shouldn't happen — reservations).
    if (
      job.phase === HaulPhase.open &&
      from &&
      (from.stock[job.good] ?? 0) < (from.reservedOut[job.good] ?? 0)
    ) {
      abortJob(world, job, 'reconcile: source stock below reservation');
    }
  }
}

/**
 * The season's cart has changed — the sleds put away for the thaw, the
 * barrows for the snow — and every walk of several loads that nobody has
 * yet picked up becomes walks of one again; whoever takes them next pairs
 * them on the new season's cart (pairAtClaim). A serf already hauling a
 * load home finishes the walk he is on. Nothing is reserved or released
 * here: the same goods are spoken for, by more jobs.
 */
export function splitCartLoads(world: World): void {
  const batched = [...world.jobs.values()].filter(
    job => loadOf(job) > 1 && job.phase !== HaulPhase.toDropoff,
  );
  for (const job of batched) unbatch(world, job);
}

export {availableOut, findStorehouse};
