/**
 * Global tunables. Per-thing numbers (hp, speeds, costs) live on their defs;
 * this file holds cross-cutting knobs so a balance pass is one screen.
 */
import type {Enum} from '../../shared/enum.ts';
import * as FarmSeason from './farmSeasonEnum.ts';
import * as GoodId from './goodIdEnum.ts';
import type {GoodAmounts} from './goods.ts';
import * as UnitClass from './unitClassEnum.ts';

type FarmSeason = Enum<typeof FarmSeason>;
type GoodId = Enum<typeof GoodId>;
type UnitClass = Enum<typeof UnitClass>;

export const TICKS_PER_SECOND = 20;
export const TICK_MS = 1000 / TICKS_PER_SECOND;

// Population economy: serfs staff every production building and become
// soldiers. The pool starts scarce on purpose — with hands to spare, build
// order is just a queue; when staffing one building means not staffing
// another, every placement is a decision. Growth comes from hiring (paid
// in silver), so expanding the village is itself an economic choice.
// 8 is the tested floor: at 6 the campaign AI falls to the raids and AI-vs-AI
// stalemates, even with the silver-first build order (see ai.ts).
export const START_SERFS = 8;
// The village armory holds a few old weapons so a rush can field defenders
// before the first raid without the full iron chain.
//
// One of each arm rather than two spears and a sword. The rack is a sample
// of the triangle now, not a levy of one corner of it: whichever way the
// opening is read, the weapon for it is on the peg and never two of
// anything.
//
// The bow is the odd one and worth naming as such. It cannot be spent the
// day the match opens — the archer waits on Archery and on a range — so it
// is not an opening defender the way the spear is. It is the one bowstave
// a village never has to cut, which is what makes the turn to archery a
// decision about a roof rather than about the forge, and it is why the bow
// playbooks changed with this number (defs/aiStrategies.ts).
export const START_STOCK: GoodAmounts = {
  [GoodId.wood]: 36,
  [GoodId.stone]: 15,
  // Wheat is for the scholars and the brewer now; the bread the opening's
  // defenders eat is already baked, the same way their spears are already
  // forged. Without it a Soldiery rush would have to stand up the whole
  // mill-and-bakery chain before it could field anyone at all.
  [GoodId.wheat]: 12,
  [GoodId.food]: 8,
  [GoodId.silver]: 20,
  [GoodId.spear]: 1,
  [GoodId.sword]: 1,
  [GoodId.bow]: 1,
  // The tool shed: one of each post's tool plus spares for the two the
  // opening leans on hardest, so the first village staffs itself exactly
  // as it did before tools existed — the squeeze is meant to arrive with
  // the SECOND woodcutter, not the first. Three hammers because a hammer
  // is a loan against a construction site (see TOOL_OF in buildings.ts):
  // three sites can rise at once, the fourth waits for a roof to top out.
  // Numbers are bakeoff-tuned like everything else in this block.
  [GoodId.axe]: 2,
  [GoodId.pickaxe]: 2,
  [GoodId.scythe]: 1,
  [GoodId.hammer]: 3,
  [GoodId.cauldron]: 1,
  [GoodId.rod]: 1,
};

/**
 * The miners' ration: how many loads one food buys at a mine.
 *
 * The Settlers rule, and the reason it is here: before this, food's only
 * consumer in the whole game was the barracks (`trains` in buildings.ts),
 * so the longest chain in the village — well, farm, mill, bakery, four
 * roofs and three residents — was a military supply line wearing an
 * economy's clothes. A mine that eats gives the bread chain a customer
 * that is not the army, and makes "another mine" a question about the
 * ovens rather than a free tap.
 *
 * Every mine, silver included, because silver is what hires the hands that
 * carry the bread: leaving it out would have left the one ore that pays
 * for the whole ramp outside the loop it is supposed to close.
 *
 * A mine with no ration idles rather than dying, and the way back is
 * always open — the fishery takes no input at all and its rod is the
 * Smith's one wood-only tool, so a village that has run its granary dry
 * can always fish its way back out. That is the same reasoning that keeps
 * the pickaxe off iron (see the Smith's recipes).
 */
export const MINE_RATION_PER = 3;
/**
 * Loaves a mine keeps in its pantry — the input buffer a converter's
 * ingredients wait in, never the output shelf evacuation carts home (see
 * `deliver` in systems/logistics.ts). The size is the abbey's ale cap one
 * door over rather than the converters' INPUT_CAP of five.
 *
 * Small on purpose. Three mines each holding five would park a whole
 * bakery's minute of output as inventory in the hillside, where the
 * barracks and the abbey cannot reach it; two is about six loads of
 * runway at MINE_RATION_PER, which covers a hauler's round trip out to
 * the seam and back without turning the shaft into a granary. If the
 * sweep shows mines idling with bread on the board rather than none in
 * the world, this is the number that is wrong, not the ration.
 */
export const RATION_STOCK = 2;

// Logistics
export const MATCHER_INTERVAL = 5; // ticks between matcher/reconcile passes
export const JOB_BLOCKED_BACKOFF = 40; // ticks before retrying an unreachable job
/**
 * How long a serf who has just set a load down stays put before the
 * village's idle chatter may move him on.
 *
 * The doorstep is worth something. A man standing at a building takes that
 * building's own waiting load before anything else is dealt
 * (takeStandingJobs in systems/logistics.ts) — the trip that fixes bread
 * out to the mine and silver back in one crossing instead of two. But the
 * claim is measured in distance (atBuilding), so it is only his while he
 * is actually standing there.
 *
 * And he was not: logistics ends a delivery with `idle, until: world.tick`,
 * and wanderSystem — which runs LATER IN THE SAME TICK (see the order in
 * tick.ts) — reads that as already expired, because its guard is
 * `world.tick < until`. So a third of the time the man who had just set
 * the bread down strolled up to four tiles off before logistics next
 * looked at him, lost the doorstep, and went back into the ordinary tier
 * lottery — which deals a site's planks four hands in seven (HAUL_SHARE)
 * and sent him home empty past the silver he was standing on.
 *
 * What it holds off is WANDER, and only wander. The board still sees him
 * the whole time — `dispatch` and the recruitment sweep both key on
 * `task.t === idle` and never read this — so a village with work waiting
 * can still deal him away on the very next tick, and should: an idle hand
 * with a load to carry somewhere is not a hand being wasted. Standing him
 * down against the board as well would be a different bet entirely, paying
 * real idle ticks on every delivery in the hope that THIS door raises a
 * load in the next six, and there is no measurement here that buys it.
 * A stroll is noise and worth suppressing; an errand is not.
 *
 * So the width only earns anything in the case where nobody wants him yet:
 * with an empty board `dispatch` returns before it reaches him, and he
 * stands. MATCHER_INTERVAL + 1 is enough for one tick where the board is
 * both built and dealt (`match` runs on `tick % MATCHER_INTERVAL === 0`,
 * with `dispatch` right behind it in the same tick), so a load that has
 * appeared at his feet but has no job yet still finds him there. Six ticks
 * is 0.3s — no pause a player can see, and a serf who takes a beat on the
 * doorstep after setting something down reads better than one who turns
 * and jogs off.
 *
 * Only the dropoff sets it. A serf who lost his job some other way
 * (abortJob) has nothing in particular to be standing on.
 */
export const DELIVERY_STAND = MATCHER_INTERVAL + 1;
/**
 * The haul board's three tiers, and what each one is for: 1 is a site's
 * materials and an ordered repair's, 2 is a post's inputs and its tool (and
 * the barracks' bread and weapons), 3 is a producer's output going home.
 * Both sorts in systems/logistics.ts — the matcher's over demands and the
 * dispatcher's over open jobs — key on this before anything else.
 */
export type HaulPriority = 1 | 2 | 3;
/**
 * How the hands are shared between the tiers when more than one has work
 * waiting: the dispatcher (systems/logistics.ts) keeps the number of serfs
 * working each tier proportional to these, handing the next idle serf to
 * whichever tier is furthest below its share. A tier with nothing to carry
 * gives its share to the others, so a lone site's planks still get every
 * hand in the village.
 *
 * Shares, not ranks, because a rank starves: the old board served tier 3
 * only when 1 and 2 were both empty, and a mine at tier 2 never empties —
 * one load every four seconds — so on a seat with two or three free hands
 * the woodcutter's shelf sat full and reserved while every serf walked
 * past it for silver (measured: a far mine and a woodcutter, four hands,
 * five minutes — seven planks cut and two home under the rank; thirty-
 * eight cut and thirty-three home under the shares). With 4:2:1 and every
 * tier backed up, seven busy hands split 4/2/1 and the fourth already goes
 * to tier 3; with only 2 and 3 backed up, two hands split 1/1 and three
 * split 2/1. Lower priority means served less often, never not at all.
 *
 * Measured against the AI's own campaigns (pnpm balance, ranges 101 and
 * 1000, 32 seeds each): 236/256 wins against 242/256 under the rank, with
 * 6:2:1 at 238 and 6:3:1 at 240 — all inside what the aiLab README calls
 * noise, and no variant separable from another. 6:3:1 and 8:4:1 give wood
 * its first hand at the fourth, or never, which is the rank again at the
 * scale a player's village runs at; 4:2:1 is the one that moves planks
 * with two free hands.
 *
 * The matcher's own sort (which demand books scarce SUPPLY first) stays a
 * strict rank on purpose: that decides where the last plank goes, and a
 * site should always win it over the storehouse. This table decides only
 * who carries.
 */
export const HAUL_SHARE: Readonly<Record<HaulPriority, number>> = {
  1: 4,
  2: 2,
  3: 1,
};
/**
 * The tier each good rides home at when a producer evacuates it to the
 * storehouse.
 *
 * Everything is 3, because for nearly every good the shelf it was made on
 * is as good as the castle's: a site pulls its planks from whichever
 * building has them nearest, and a mill's wheat is matched from the farm
 * directly. The load only has to go home eventually.
 *
 * Silver is the exception. A hire, a tech and a re-tooled post are all
 * debited from the STOREHOUSE's shelf (tick.ts, systems/ai.ts), so a load
 * of it sitting at the mine buys nothing at all — and on a busy board the
 * one that pays for the next hand was a priority-3 job among forty others,
 * behind every stone being carted home from a quarry nobody was waiting
 * on (docs/plan-ai-robustness.md, "What this does not fix"). At 2 it ranks
 * with the mill's wheat and the smith's iron, FIFO among them, and still
 * behind every site's materials.
 *
 * A tier is a share of the hands, not a claim on all of them (HAUL_SHARE):
 * a mine at 2 never stops producing, and under the old strict rank that
 * stream left wood at 3 with no hands at all. Now it leaves wood with one
 * in three.
 *
 * Never 1: nothing a producer makes should outrank the walls going up.
 */
export const EVAC_PRIORITY: Readonly<Record<GoodId, HaulPriority>> = {
  [GoodId.water]: 3,
  [GoodId.wheat]: 3,
  [GoodId.wood]: 3,
  [GoodId.stone]: 3,
  [GoodId.iron]: 3,
  [GoodId.silver]: 2,
  [GoodId.gold]: 3,
  [GoodId.sword]: 3,
  [GoodId.spear]: 3,
  [GoodId.bow]: 3,
  [GoodId.ale]: 3,
  [GoodId.flour]: 3,
  [GoodId.food]: 3,
  [GoodId.axe]: 3,
  [GoodId.pickaxe]: 3,
  [GoodId.scythe]: 3,
  [GoodId.hammer]: 3,
  [GoodId.cauldron]: 3,
  [GoodId.rod]: 3,
  [GoodId.sled]: 3,
  [GoodId.wheelbarrow]: 3,
};

// Trails
export const TRAILS_INTERVAL = 20; // ticks between trail passes
export const WEAR_DECAY = 0.98; // per pass multiplier
export const TRAIL_WEAR_THRESHOLD = 10; // wear to become a dirt trail
export const TRAIL_REVERT_WEAR = 0.75; // below this an unpaved trail reverts
export const REGROW_INTERVAL = 200; // tree regrowth cadence
export const WOOD_MAX_AMT = 6;

// Stone-road paving (Masonry)
export const PAVE_INTERVAL = 100; // ticks between paving scans
export const PAVE_WEAR_THRESHOLD = 20; // sustained wear before a trail is paved
export const MAX_CONCURRENT_PAVING = 4; // road sites in flight (never starves construction)

// Hiring
export const HIRE_SERF_COST = 4; // silver
/** Word has to reach the next village over and the recruit has to walk in. */
export const HIRE_SERF_TICKS = 8 * TICKS_PER_SECOND;
/** Paid-for hires that can be waiting at once. */
export const HIRE_QUEUE_CAP = 5;
/** Combat corpses linger this long so the death animation can play. */
export const CORPSE_TICKS = 30;

// Repairs
/**
 * A repair's material bill, as a share of what the building cost to raise
 * (scaled by how much of it is broken). Half, to pair with the sell refund:
 * tearing a ruin down and building it again gets you half the cost back and
 * pays the whole cost, so mending is always the cheaper road — as it should
 * be, since it also keeps the ground, the worker and the deliveries.
 */
export const REPAIR_COST_SHARE = 0.5;
/**
 * How long the masonry itself takes: the ticks a mend runs for if it has to
 * put a building back up from nothing. A repair charges this pro rata, so
 * patching a scratch is quick and rebuilding a wall the raiders nearly took
 * down is not. Materials still have to be carried in first — this is the
 * work that happens after they land, and the two overlap.
 *
 * Ten seconds, a little under the shortest build timer: mending is the fast
 * road as well as the cheap one, but it is no longer free of the clock, so a
 * building caught halfway through a mend by the next wave is a real risk to
 * plan around.
 */
export const REPAIR_MEND_TICKS = 10 * TICKS_PER_SECOND;

// Festivals (ale -> the village works faster, and its soldiers fight faster)
export const FESTIVAL_DURATION = 60 * TICKS_PER_SECOND;
export const ABBEY_ALE_CAP = 2;
/**
 * What a festival is worth, as a multiplier on two clocks at once: every
 * post's batch (ModifierKey.workSpeed) and every soldier's and tower's
 * recovery between blows (ModifierKey.fightSpeed, systems/combat.ts). One
 * number for both on purpose. Ale used to buy the economy alone, and the
 * economy is not what decides a match here — the campaigns end around the
 * twentieth minute and aggression takes them (tools/aiLab/README.md), so a
 * line that paid out in work speed was a line no playbook had reason to
 * carry. Reaching the field is what makes brewing a path rather than a
 * comfort: a village that keeps the barrels coming fights a quarter faster
 * for as long as they come, and stops the moment they stop.
 */
export const FESTIVAL_SPEEDUP = 1.25;

// Ale Rations (ale -> faster training at the barracks)
export const BARRACKS_ALE_CAP = 2;
/** Divides the training duration when a soldier drinks (never a gate: no
 * ale in the cask just means the course runs at normal speed). */
export const ALE_TRAIN_SPEEDUP = 1.25;

// Combat
/**
 * What a soldier's blow is worth against a wall, as a share of what it does
 * to a man, by the arm that swings it. Weapons are scaled for duels and
 * stone does not bleed, so every siege — raiders chewing the village and
 * armies razing the camp alike — runs slower than a fight, buying the
 * defenders a beat to answer before a building comes down.
 *
 * Melee at three quarters; the bow at half, because an arrow does less to
 * masonry than a shoulder does and ten archers were leveling the castle in
 * the time it takes to march home. Archers still pull real weight in a
 * siege — half is a discount, not a dismissal — but an army that wants
 * walls down fast brings men who can put their backs into it.
 */
export const BUILDING_DAMAGE_MULT: Record<UnitClass, number> = {
  [UnitClass.heavy]: 0.75,
  [UnitClass.light]: 0.75,
  [UnitClass.ranged]: 0.5,
};

// Raids — paced for the population economy's slower ramp (staffing every
// building and mustering an army both consume people). Stretched by a fifth
// when housing became a gate on that ramp: the castle sleeps ten, so the
// first raid now has to wait out a house as well as a barracks. At the old
// seven minutes every playbook met the first wave a squad short and the
// campaign stopped being winnable.
//
// Stretched again, by a further eighth, when the mines started eating
// (MINE_RATION_PER). Same reason as the housing stretch and measured the
// same way: the ration puts the whole bread chain in front of the ore, and
// across three seed ranges of the balance sweep the median winning tick
// rose 13.4% — 17.3k to 19.6k, measured BEFORE this stretch and with the
// clock still at 540, which is the slowdown the stretch is answering and
// not a number the shipped build produces — while the first wave went on
// arriving at exactly the tick it always had. Deaths across the deck more
// than doubled on the range that had not been tuned against. (With the
// stretch in, the median settles at 20.1k, +16.4% on the baseline: the
// game is longer still, because a later first raid is itself part of why
// it runs on.) 540 -> 610 gives the
// slower ramp back the same share of peace it had before, and nothing
// else about the raid moves: the CAP, the roster and the between-waves
// interval are all as they were, so what is being answered here is the
// economy's new opening and not the war.
export const FIRST_RAID_TICK = 610 * TICKS_PER_SECOND; // ~10.2 minutes of peace on the classic 64 map
export const RAID_INTERVAL = 180 * TICKS_PER_SECOND;
export const RAID_CAP = 8;

/**
 * The peace period, scaled to the map being played. The minutes above
 * were tuned against 64-tile commutes; every haul on a bigger map walks
 * proportionally further, the economy ramps proportionally slower, and a
 * raid clock that ignored that made every playbook meet the first wave a
 * squad short again (measured: 8 of 9 seeds unwinnable at 96 on the flat
 * clock). Linear in the map side, exact integer math, and exactly
 * FIRST_RAID_TICK at 64. Mission overrides bypass this — a mission's
 * pinned clock is tuned against its pinned world.
 */
export function firstRaidTickFor(mapSize: number): number {
  return Math.floor((FIRST_RAID_TICK * mapSize) / 64);
}

/**
 * The between-waves clock, scaled the same way and for the same reason:
 * on a bigger map the defender's whole answer to a wave — the march home,
 * the rebuild, the next batch through the barracks — walks proportionally
 * further, while a flat 3-minute respawn kept the classic pressure. The
 * raiders' own longer march absorbs some of it, but the interval starts
 * counting at SPAWN, so back-to-back waves overlapped harder at 96 than
 * 64 ever saw. Exactly RAID_INTERVAL at 64.
 */
export function raidIntervalFor(mapSize: number): number {
  return Math.floor((RAID_INTERVAL * mapSize) / 64);
}

// Training
export const TRAIN_QUEUE_CAP = 5;
/** Forge orders (Smith queue) waiting at once — trainQueue's twin. */
export const FORGE_QUEUE_CAP = 5;

/**
 * Waypoints one unit may hold behind the order it is walking (Unit.orders).
 * Generous: a patrol drawn around a whole valley is a dozen clicks, and
 * the cap exists so a hostile frame cannot pile a million legs onto one
 * man — a queued leg costs nothing until it is walked, so the number is a
 * ceiling on memory, not on play.
 */
export const WAYPOINT_QUEUE_CAP = 32;

// Lost resident workers respawn after a mourning period.
export const WORKER_RESPAWN_TICKS = 15 * TICKS_PER_SECOND;

/**
 * PROTOTYPE: the year, and the part of it the lakes will bear a man.
 *
 * A year is eight minutes, its last quarter winter; the look of it is
 * render/seasons.ts, which turns on the same shares. The ice is hard for
 * the whole of winter proper — from the moment the snow has finished
 * coming to the moment it starts to go — and holds a few seconds into the
 * thaw, which is as long as it still looks like ice.
 *
 * A function of the tick and nothing else, so it costs no state: nothing
 * to save, nothing to hash, and every seat and every replay agree on it.
 */
export const YEAR_TICKS = 480 * TICKS_PER_SECOND;
export const ICE_FROM = 0.75;
export const ICE_UNTIL = 0.9;
export const ICE_GRACE_TICKS = 8 * TICKS_PER_SECOND;

export function iceBears(tick: number): boolean {
  const into = tick % YEAR_TICKS;
  return (
    into >= ICE_FROM * YEAR_TICKS &&
    into < ICE_UNTIL * YEAR_TICKS + ICE_GRACE_TICKS
  );
}

/**
 * PROTOTYPE: the field's year, on the same clock as the ice.
 *
 * Winter wheat, the only kind a field that sleeps under snow can grow. As
 * shares of the year:
 *
 *   harvest  0.0 to 0.6  ripe; the scythe goes in. The match opens here.
 *   sow      0.6 to 0.7  the stubble turned and the seed broadcast, ahead
 *                        of the snow (which starts to fall at 0.65 and
 *                        lies from about 0.7: render/seasons.ts).
 *   fallow   0.7 to 0.9  asleep under it. Winter proper is 0.75 to 0.9.
 *   grow     0.9 to 1.0  the thaw: up green, and gold by the time it ends.
 *
 * Only the harvest makes wheat. The farm does not lose a sheaf by it,
 * though: the harvest brings in the whole year's (HARVEST_SHARE, and the
 * wheat farm's recipe in defs/buildings.ts), so the village is fed the
 * same across a year and has to carry the winter on what it put by.
 *
 * The ice's bargain too: a function of the tick and nothing else.
 */
export const SOW_FROM = 0.6;
export const FALLOW_FROM = 0.7;
export const GROW_FROM = ICE_UNTIL;
/** The share of the year a field stands ripe. */
export const HARVEST_SHARE = SOW_FROM;

/** Where each season of the field's year ends, as a share of the year, in
 * the order the year walks them. */
const FARM_YEAR: readonly {season: FarmSeason; until: number}[] = [
  {season: FarmSeason.harvest, until: SOW_FROM},
  {season: FarmSeason.sow, until: FALLOW_FROM},
  {season: FarmSeason.fallow, until: GROW_FROM},
  {season: FarmSeason.grow, until: 1},
];

/** The field's season at `tick`. */
export function farmSeasonAt(tick: number): FarmSeason {
  return farmYearAt(tick).season;
}

/** Ticks until the field's season at `tick` gives way to the next. */
export function farmSeasonLeft(tick: number): number {
  return Math.ceil(farmYearAt(tick).until * YEAR_TICKS - (tick % YEAR_TICKS));
}

function farmYearAt(tick: number): (typeof FARM_YEAR)[number] {
  const into = tick % YEAR_TICKS;
  for (const step of FARM_YEAR) if (into < step.until * YEAR_TICKS) return step;
  return FARM_YEAR[FARM_YEAR.length - 1]!;
}

/**
 * PROTOTYPE: winter on the ground. While the snow lies whole — from the
 * moment it has finished coming until the thaw begins — everyone walks
 * slower, and a serf hauls by sled. Not in the thaw: slush is no ground
 * for a runner, and the sleds go home with the first of it.
 *
 * The snow covers everything, roads included: SNOW_SPEED is the pace on
 * grass, trail, paving and ice alike. A summer road network is worth
 * nothing in winter, and a sled runs anywhere the snow lies. It slows
 * soldiers and raiders with the rest; nobody is excused.
 *
 * A sled is what the season gives back: SLED_LOAD of one good from one
 * door to another in a single walk. Sleds are forged at the Smith from
 * wood, kept at the castle and lent one to a walk, so the village's sled
 * count is how many haulers can go four-up at once. Summer is when a
 * village gathers and winter is when it moves what it gathered.
 */
export const WINTER_UNTIL = ICE_UNTIL;
export const SNOW_SPEED = 0.8;
export const SLED_LOAD = 4;
/**
 * How many sleds the AI keeps (stockTheCarts in economyRules.ts). A player
 * orders his own at the Smith: auto never makes one, so a village has
 * exactly the sleds somebody asked for.
 */
export const SLED_STOCK = 3;

/**
 * The rest of the year's cart: a wheelbarrow takes BARROW_LOAD of one good
 * in a walk, the way a sled takes SLED_LOAD, from the end of the thaw to
 * the first hard frost — the three quarters of the year with no snow on
 * the ground. Cheaper than a sled (two wood to its three) and half the
 * load. Kept, lent, fetched and brought back exactly as the sleds are,
 * from the same castle. BARROW_STOCK is the AI's, as SLED_STOCK is.
 */
export const BARROW_LOAD = 2;
export const BARROW_STOCK = 3;

/** A cart: the good a walk of more than one load borrows, and how many it
 * takes. */
export interface Cart {
  readonly good: GoodId;
  readonly load: number;
}
const SLED: Cart = {good: GoodId.sled, load: SLED_LOAD};
const BARROW: Cart = {good: GoodId.wheelbarrow, load: BARROW_LOAD};

/**
 * The cart the season gives at `tick`: a sled while the snow lies, a
 * wheelbarrow while it does not, and nothing in the thaw — slush is no
 * ground for a runner and mud none for a wheel, so from WINTER_UNTIL to the
 * year's end every load is its own walk.
 */
export function cartFor(tick: number): Cart | undefined {
  if (isWinter(tick)) return SLED;
  return tick % YEAR_TICKS < ICE_FROM * YEAR_TICKS ? BARROW : undefined;
}

/** The goods that are carts, in the order the castle parks them. */
export const CART_GOODS: readonly GoodId[] = [GoodId.sled, GoodId.wheelbarrow];

export function isWinter(tick: number): boolean {
  const into = tick % YEAR_TICKS;
  return into >= ICE_FROM * YEAR_TICKS && into < WINTER_UNTIL * YEAR_TICKS;
}
