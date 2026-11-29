import type {Enum} from '../../shared/enum.ts';
import {inBounds, tileCount, tileIdx, tileX, tileY} from '../../shared/grid.ts';
import {clamp, exactDist} from '../../shared/math.ts';
import * as BuildingState from '../buildingStateEnum.ts';
import {
  addGarrison,
  classHp,
  damageEquivalent,
  shouldCommit,
  type Force,
  tallyClass,
} from '../combatOdds.ts';
import * as CommandKind from '../commandKindEnum.ts';
import type {SimCommand} from '../commands.ts';
import {stanceWarKnobs, type StanceKnobs} from '../defs/aiPostures.ts';
import type {AiStrategy, BuildStep} from '../defs/aiStrategies.ts';
import {HIRE_QUEUE_CAP, HIRE_SERF_COST} from '../defs/balance.ts';
import * as BuildAnchor from '../defs/buildAnchorEnum.ts';
import {
  BUILDING_DEFS,
  BUILDING_TYPES,
  buildingDef,
  gatherOrigin,
  gatherRecipeOf,
  outputGoodsOf,
  repairBill,
} from '../defs/buildings.ts';
import * as BuildingTypeId from '../defs/buildingTypeIdEnum.ts';
import {
  applyDifficulty,
  difficultyOf,
  type DifficultyId,
  scaleDecisionInterval,
  scaleIntelTrust,
  scaleMinSighting,
  scaleStanceClock,
} from '../defs/difficulty.ts';
import * as GoodId from '../defs/goodIdEnum.ts';
import {goodEntries, type GoodAmounts} from '../defs/goods.ts';
import * as PostureId from '../defs/postureIdEnum.ts';
import * as TechIdNs from '../defs/techIdEnum.ts';
import {TECH_DEFS, type TechId} from '../defs/techs.ts';
import * as UnitClass from '../defs/unitClassEnum.ts';
import {UNIT_DEFS} from '../defs/units.ts';
import * as UnitTypeId from '../defs/unitTypeIdEnum.ts';
import {
  ALL_ECONOMY_RULES,
  runEconomyRules,
  type EconomyRuleId,
  type RuleContext,
} from '../economyRules.ts';
import {
  isPlayerOwner,
  type Building,
  type EntityId,
  type Owner,
} from '../entities.ts';
import * as HeraldNote from '../heraldNoteEnum.ts';
import {
  type GameMap,
  playMin,
  playMax,
  tileBlocks,
  type TileResourceKind,
} from '../map.ts';
import * as MatchState from '../matchStateEnum.ts';
import {findPath, nearestWalkable, shut, tileStepCost} from '../path.ts';
import {hasRoomToHire, plannedPopCapOf, populationOf} from '../population.ts';
import * as RulePhase from '../rulePhaseEnum.ts';
import {
  findSpot,
  nearestClaimableResource,
  nearestRivalStart,
} from '../siting.ts';
import * as Terrain from '../terrainEnum.ts';
import * as TileResource from '../tileResourceEnum.ts';
import {canTakeUpArms, cargoOf, fightOf, type Unit} from '../units.ts';
import * as UnitTaskKind from '../unitTaskKindEnum.ts';
import {SeatVision} from '../visibility.ts';
import * as WarBehaviorIdNs from '../warBehaviorIdEnum.ts';
import {campCorners, type World} from '../world.ts';

export type WarBehaviorId = Enum<typeof WarBehaviorIdNs>;

type BuildAnchor = Enum<typeof BuildAnchor>;
type BuildingTypeId = Enum<typeof BuildingTypeId>;
type GoodId = Enum<typeof GoodId>;
type UnitClass = Enum<typeof UnitClass>;
type UnitTypeId = Enum<typeof UnitTypeId>;

/**
 * The AI opponent's brain: a pure strategic layer that reads a World and
 * emits the same five command verbs a human does. It runs OUTSIDE the sim —
 * one brain per AI seat, called beside whichever host owns the world, so
 * the sim stays input-driven, rollback treats AI moves as remote inputs,
 * and thinking never blocks a tick.
 *
 * The brain is the machinery; WHAT it plays is a playbook it is handed
 * (defs/aiStrategies.ts): build order, research line, forge assignment,
 * what it trains, how big an army it wants and whether it defends. Every
 * AI seat is dealt a different one when the world is made, so three
 * computer opponents are three different games rather than one game three
 * times over.
 *
 * The 'steward' playbook is the original single strategy unchanged —
 * wants-vs-standing-counts build order, survival-floor hiring with a
 * research reserve, a fixed research queue, a sword-aware barracks queue,
 * rally-then-attack army logic — because the winnable-campaign regression
 * drives it.
 *
 * The brain plays under the same fog a human seat does. It keeps its own
 * SeatVision — the exact filter the server runs for humans (sync.ts) — and
 * anything that carries intelligence goes through it: an enemy building is
 * a target only on explored ground, a hostile at the gates only counts if
 * it stands in lit ground. What is NOT filtered is what the server ships
 * every human whole at init: terrain, heights and the natural resource
 * layout are public knowledge, so reading seams and shores off the map is
 * not a cheat. Finding the enemy therefore takes legwork, in two shapes:
 * while the muster builds, the fastest idle soldier tours the map's
 * landmarks (rival starts and camp seeds — public map lore) as a lone
 * scout; and a full muster with nothing on its map to march at sweeps the
 * dark ground itself.
 *
 * Scouting is also what a counter is made of. Every rival fighter seen in
 * lit ground goes into a per-rival intelligence picture, and once war has
 * an address the scout re-walks living rivals' doorsteps as that picture
 * goes stale. What it brings back bends production: smiths beyond the
 * first forge the weapon that beats the enemy's dominant class, and the
 * barracks trains its bearer first when it is at hand — hedges, both,
 * with the playbook's own line kept alongside. Vision and intel are
 * brain-local memory like the pacing fields: a host restart hands the
 * seat a darkened map and it simply scouts again.
 */

export const AI_PACING = {
  /** Ticks between one seat's decision beats. */
  decisionInterval: 20,
  /**
   * Seats to spread the beats of, so two brains never fire on the same
   * tick. The offset is `floor(playerId * interval / seatSlots)` rather
   * than a fixed stride, which is the same thing at the printed cadence —
   * four slots into twenty ticks is 0, 5, 10, 15, exactly the stride this
   * used to be — and keeps the guarantee when a difficulty tier moves the
   * interval (defs/difficulty.ts). A fixed stride does not: at an interval
   * of 10 it wraps, and seats 0 and 2 think on the same tick.
   *
   * Four because the world has start layouts for one through four seats.
   */
  seatSlots: 4,
  /**
   * Impatience: a muster bar that is never met is a game that never ends.
   * Two exhausted villages with the seams mined out can each sit below
   * their attack size forever — playbooks that muster at different sizes
   * made that reachable, where one shared size had every seat marching at
   * the same moment. After this long without a march the bar drops a
   * soldier every `stalePeriod`, to a floor of `staleFloor`. Set well past
   * a decided game (the campaign is normally over by tick 12k), so it only
   * ever touches a standoff.
   */
  staleAfter: 20_000,
  stalePeriod: 2_000,
  staleFloor: 3,
  /**
   * The other way a muster bar is never met: not two exhausted equals but
   * an army that has stopped growing and started dying. The impatience
   * ramp walks the bar down on a slow clock from `staleAfter`; an army
   * bleeding to raids can shrink faster than the bar falls and stay under
   * it forever — the bar chases the army down and never catches it. So
   * when no soldier has been added for this long, the army is as big as it
   * is getting: the bar drops to the force actually standing (never below
   * `staleFloor`, the smallest force the impatience ramp itself thinks
   * worth marching), and the seat fights with what it has rather than
   * waiting for soldiers that are no longer coming. Set well past any gap
   * a working barracks produces — a course is a few hundred ticks — so a
   * seat that is still training never sees it.
   */
  growthStallAfter: 4_000,
  /**
   * Past staleness lies desperation. The impatience rule walks the bar
   * down to `staleFloor`, but a war of mutual exhaustion can leave every
   * surviving seat unable to field even that — seed 42 under fog reaches
   * exactly there: one seat with two archers and no wood for a third bow,
   * the other with no army and no silver, forever. After this long without
   * a march the floor gives way too, and a seat sends whatever it has —
   * two archers razing an undefended castle end a game nothing else would.
   * It also outranks the combat prediction: a hold (#oddsSay) older than
   * this stops binding, or a seat whose scout dutifully keeps the enemy
   * garrison inside the intel trust window would renew its veto forever.
   */
  forlornAfter: 30_000,
} as const;

/**
 * The stall watchdog.
 *
 * A village can reach a state its playbook has no move for. The build order
 * is a one-shot list of placements, so once every step stands there is
 * nothing left to place; hiring wants silver; hauling wants a loose serf.
 * Seed 9 is the calibration case, and it is not the resource exhaustion it
 * looks like from outside: at t=40000 both seats hold FULL extractor huts
 * (every gatherer capped at OUTPUT_CAP, one of them sitting on more silver
 * than a hire costs) and have exactly zero free serfs, every hand having been
 * bound to a post or spent as a barracks recruit. Nothing hauls, so nothing
 * reaches the storehouse, so nothing can be bought, so no hand is ever
 * hired. Eighty thousand ticks of a village that is fully employed and
 * completely paralysed.
 *
 * No amount of tuning reaches that. What reaches it is noticing, so the
 * brain samples a handful of integers on a slow clock and calls the seat
 * stalled when none of them has moved across the whole window. The rules
 * that answer are all in sim/economyRules.ts.
 *
 * Nothing is gated on this reading any more, and the distinction that
 * decided it is worth keeping straight. `stalled` is an INFERENCE about a
 * village — nothing has moved in twelve minutes, so something must be
 * wrong — and it is the right gate for a rule that pays to GUESS. Every
 * rule shipped so far reads its dead end directly instead: the recovery
 * pair `freeCappedHauler` and `resumeDrainedPost` and the hold
 * `handsBeforeSoldiers` read hands under the playbook's survivalFloor, and
 * `resiteExtractor` — the last one that waited on the window — reads a
 * gatherer's radius with nothing left standing in it. None of those is a
 * guess wanting corroboration, and waiting for the window to corroborate
 * one costs fourteen thousand ticks past a grace period of twenty, which a
 * raided seat or a seat out of wood usually does not have. See those
 * rules' comments, the 2026-08-23 correction in
 * docs/plan-ai-robustness.md, and the 2026-09-01 one. (The
 * production-phase rules — tools, forges, the barracks queue — are
 * steering rather than rescue, and have never been gated on anything.)
 *
 * The watchdog itself stays: it is the reading a rule for a village that
 * has run out of ideas WITHOUT running out of anything nameable would want,
 * and `stallReport` is how the lab counts frozen matches instead of
 * inferring them from `undecided`.
 *
 * Brain-local memory like `#intel` and `#vision`: never serialized, and the
 * determinism story is unchanged because the window is a pure function of
 * ticks the brain has already seen and reaches the sim only through the
 * commands it was always allowed to send.
 */
export const AI_STALL = {
  /** Ticks between progress samples. A multiple of `decisionInterval`, so
   * the sample lands on a beat rather than near one — and of the stretched
   * interval an easy seat runs on (defs/difficulty.ts), which is 40. The
   * gate is elapsed-time rather than modulo, so a period that stopped
   * dividing an interval would only drift the sample onto the next beat;
   * it is a multiple because landing ON one is tidier, not because
   * anything breaks otherwise. */
  samplePeriod: 2_000,
  /**
   * Samples in the window. The shortest stall this can report is therefore
   * `(window - 1) * samplePeriod` = 14000 ticks of a village where not one
   * of the four scalars moved — about twelve minutes of game time, and
   * comfortably longer than any lull a live economy produces, since a
   * single haul landing moves the storehouse total.
   */
  window: 8,
  /**
   * Nothing before this reads as a stall. An opening is allowed to be slow
   * — the first woodcutter is not up yet and the pile has not moved — and a
   * decided game is normally over by tick 12k anyway, so the watchdog only
   * ever meets the standoffs.
   */
  graceUntil: 20_000,
} as const;

/**
 * The stance engine's clocks (see AiStrategy.stances and #updateStance).
 *
 * A stance is a mood, and a mood that flaps is no personality at all:
 * `hostileNear` flickers per beat as a raider walks in and out of a radius,
 * and every stance switch moves the pacing knobs the march and rally
 * cooldowns read. So wanted-stance is re-read on a slow clock, and a held
 * stance keeps its seat for at least `dwell` ticks — with one exception,
 * the fortify break-in, which fires the same beat hostiles reach the yard,
 * because danger is the one thing a mood must not be slow about. Reverting
 * OUT of fortify still waits out the clocks, so the army does not bounce
 * between the yard and the road while a raid dissolves.
 */
export const AI_STANCE = {
  /** Ticks between wanted-stance evaluations. */
  evalPeriod: 500,
  /** A switch holds at least this long (the break-in excepted). */
  dwell: 1000,
} as const;

/**
 * Which tick inside its interval a seat thinks on. Spread over the whole
 * interval rather than a fixed stride, so the "no two brains on one tick"
 * guarantee holds at any interval a difficulty tier sets — see
 * AI_PACING.seatSlots.
 */
export function beatOffset(playerId: number, interval: number): number {
  return Math.floor((playerId * interval) / AI_PACING.seatSlots) % interval;
}

/** The stance engine's three states. What each maps to lives in the
 * playbook (AiStrategy.stances); an unset opening means the printed
 * playbook itself. */
export const STANCE_OPENING = 0;
export const STANCE_FORTIFY = 1;
export const STANCE_FOUND = 2;
type StanceState =
  | typeof STANCE_OPENING
  | typeof STANCE_FORTIFY
  | typeof STANCE_FOUND;

/**
 * How battered a building has to be before a seat pays to mend it. Not every
 * scratch is worth a mason: the bill is charged per point of damage, so
 * repairing at the first arrow costs the same materials in the end and spends
 * the haulage pool in dribs.
 */
export const AI_REPAIR_BELOW = 0.7;

/**
 * The road, as the research queue sees it.
 *
 * A seat that has opened the reserve seam (economyRules.ts
 * `openReserveMine`) is carrying every load of silver twenty-odd tiles,
 * and at that length what the village most needs is not another
 * building — it is the walk to be shorter. Cobbled Boots is 15% off every
 * trip a serf makes for four wheat and two silver, and Masonry behind it
 * paves whatever the haulers have worn into a trail: another 35%,
 * permanent, and aimed by the traffic itself, so the road that gets
 * cobbled is precisely the long one.
 *
 * Both are in the tree already and every playbook lists the boots; what
 * the long haul changes is WHEN, and whether the paving behind them is
 * worth a slot at all. Off a long road, paving is the comfort the
 * abbot's own line calls it and it stays last. On one, it is the highest
 * return on the board.
 *
 * `longHaul` is measured storehouse to post as the crow flies, which is
 * the one reach here that is NOT manhattan, and deliberately: worldgen's
 * seam bands are euclidean, and this number's whole job is to fall
 * between them. The home band ends at seventeen and a mine on it stands
 * a tile or two further out again; the reserve keeps out to twenty-one
 * (map.ts HOME_SEAM_BAND, RESERVE_SEAM_KEEPOUT). Twenty says "the
 * reserve, or a home seam right at the rim of its band" and leaves the
 * posts every village has from its first minute — the larder's grove and
 * outcrop, eleven or twelve tiles out — alone. Read in manhattan the two
 * bands overlap and the trigger fires on the opening woodcutter, which
 * is a permanent reordering of every playbook wearing a situational
 * rule's clothes.
 */
export const AI_HAUL = {
  longHaul: 20,
  techs: [TechIdNs.cobbledBoots, TechIdNs.masonry] as readonly TechId[],
} as const;

/** How far from a target a defender still counts as defending it. The game's
 * longest leash is `acquireRadius * 1.6` = 12.8 tiles, so twelve covers
 * everything that would actually join the fight. */
const DEFENDER_RADIUS = 12;

export const AI_INTEL = {
  /** A sighting older than this says nothing about tomorrow's battle. */
  trustFor: 8_000,
  /** Walk a rival's doorstep again when its picture is older than this. */
  refreshAfter: 4_000,
  /** Fewer fighters than this in one look is an anecdote, not an army. */
  minSighting: 3,
  /**
   * How often the picture writes down how big the rival's army looked. A
   * decision beat lands every 20 ticks; sampling each one would fill the
   * series with the same number three hundred times over and say nothing
   * about trend. Twenty-five seconds apart, twelve deep, is twenty-five
   * minutes of history in a match that resolves in eleven — and it is
   * BOUNDED, which is the part that matters for a 120k-tick standoff.
   */
  samplePeriod: 500,
  seriesLen: 12,
  /**
   * "How many buildings did they have at minute five" — the one snapshot
   * worth branching on, because it is where a boomer and a rusher have
   * already parted ways. Twenty ticks a second, sixty seconds a minute.
   */
  earlyMark: 5 * 60 * 20,
  /** How close one of their soldiers has to come before we call it an
   * attack landing rather than a patrol. Same scale as the summary's
   * underAttack radius — this is the AI's own definition of "at my gates". */
  raidRadius: 12,
  /**
   * Each scout lost on a rival's errand — dead on the walk, or fled at
   * half blood — doubles that rival's refresh clock, up to this many
   * doublings; a completed read clears the debt. A doorstep behind a
   * garrison or a tower stays worth reading EVENTUALLY, which is why it
   * is a backoff and not the write-off #unreachable applies to discovery
   * goals — but walking a fresh soldier down the same lethal road every
   * `refreshAfter` is not intelligence work, it is tribute, and one seat
   * paid its whole barracks output that way across a match.
   */
  scoutBurnCap: 3,
} as const;

/**
 * One reading of whether the village is going anywhere. Four integers, all
 * of which a working economy moves within a couple of thousand ticks:
 * heads under the cap, finished buildings, sites under construction, and
 * the total goods in the storehouse — the last standing in for throughput,
 * because a single haul landing changes it.
 */
interface StallSample {
  pop: number;
  built: number;
  sites: number;
  stock: number;
}

/** One look at a rival's forces: when it was taken, and what stood there. */
interface Sighting {
  tick: number;
  counts: {heavy: number; light: number; ranged: number};
  total: number;
}

/** How big a rival's army looked at one moment, for the trend series. */
interface IntelSample {
  tick: number;
  total: number;
}

/**
 * What one seat has assembled about one rival.
 *
 * The roster is the change that matters. The picture used to be a single
 * snapshot — the largest group seen in one instant — and that is why a seat
 * marched believing the enemy had three soldiers: three is all a lone scout
 * ever lights at once, and the next three walking past the same corner
 * replaced the number rather than adding to it. A soldier is a soldier
 * though, and a lord who has watched six different men pass his watchtower
 * knows he faces six. So sightings accumulate by unit id, and a man leaves
 * the list only when the trust window closes over the last look at him.
 *
 * Not when he dies, which is the counter-intuitive part and the one thing
 * here that was chosen by measurement rather than by taste. Striking the
 * fallen off the roster is the honest-looking rule and it reads the valley
 * *worse*: over twelve unadvised matches, scored against the truth at 778
 * sample points on identical trajectories,
 *
 *     estimator                          believes   mean abs error   blind
 *     the old single snapshot               2.07         3.19        13.8%
 *     roster, striking the fallen off       1.69         3.44        32.9%
 *     roster, keeping them                  2.69         2.88        10.8%
 *     roster peak over the window           3.35         2.54         6.7%
 *
 * against a real army averaging 5.09. Striking the dead off is a *standing
 * army* estimate and the barracks refills faster than the trust window
 * closes, so it is wrong sooner than it is right. What the roster actually
 * measures is how much war a rival has shown itself able to field lately —
 * which is the question a posture wants answered anyway.
 *
 * Bounded on purpose (see #override): the roster is pruned to the trust
 * window every beat and the series is a twelve-entry ring, so a 120k-tick
 * standoff costs the same memory as the opening.
 */
interface RivalPicture {
  /**
   * Their castle's footprint origin, once this seat has actually laid eyes
   * on it; null until then.
   *
   * The one fact here that is not a tally, and the reason it is a fact at
   * all: the seats are dealt their start spots (seatStarts in world.ts),
   * so where a given rival lives is no longer something the source can be
   * read for. The spots themselves still are — they are a fixed table and
   * their plateaus are drawn on the terrain everyone is shipped — which is
   * why a search walks all of them (searchLandmarks). Which one is WHOSE
   * has to be found the way the player finds it: by standing somewhere it
   * can be seen from.
   */
  home: {x: number; y: number} | null;
  /** Soldiers seen and not yet written off, by unit id. */
  roster: Map<number, {tick: number; cls: UnitClass}>;
  /** How the roster has grown, oldest first, `seriesLen` deep. */
  series: IntelSample[];
  /** Last tick anything of theirs stood in our light. -1 = never. */
  seenTick: number;
  /**
   * Last tick the roster held a real force (`minSighting` or more), as
   * opposed to a straggler. This is the clock the re-scout reads, and the
   * distinction is the whole point: glimpsing one raider at the gates used
   * to reset the refresh timer as if the yard had been read, so a seat under
   * steady harassment never once looked at what was actually massing.
   */
  richSeenTick: number;
  /** Last tick a sample was taken, so the series keeps its spacing. */
  sampledTick: number;
  /** First-contact facts, all ticks, all -1 until they happen. */
  firstSoldierTick: number;
  firstAttackTick: number;
  /** Last tick a real force of theirs stood at our gates — the grudge's
   * clock, where firstAttackTick is the archetype's. -1 = never. */
  lastRaidTick: number;
  /** Their buildings on our explored ground when the fifth minute struck;
   * -1 before it does. */
  buildingsAtFive: number;
  /** Doorstep reads spent on them — diagnostics, so "the schedule never
   * fires" and "the schedule fires and does not help" cannot print the
   * same number (the lesson of the march gate). */
  reads: number;
}

/** One rival's picture, flattened for anything outside the brain. */
export interface IntelReport {
  owner: Owner;
  /** Their castle, or null while this seat has never found it. */
  home: {x: number; y: number} | null;
  /** Freshest observation of them, -1 if never seen. */
  tick: number;
  /** Soldiers of theirs currently on the roster. */
  total: number;
  /** The biggest the roster has been inside the trust window — the most
   * accurate single number this brain has about a rival's strength (see
   * RivalPicture's table), and the one a posture should read. */
  peak: number;
  counts: {heavy: number; light: number; ranged: number};
  firstSoldierTick: number;
  firstAttackTick: number;
  buildingsAtFive: number;
  /** Doorstep reads spent on this rival so far. */
  reads: number;
  /** Oldest kept sample and newest, so a reader can see the slope without
   * carrying the whole series: null until two samples exist. */
  trend: {fromTick: number; from: number; toTick: number; to: number} | null;
}

/**
 * The counter to each enemy class, straight off COUNTER_TABLE's rows: the
 * class that deals 1.5x INTO it, as the unit to train and the forge recipe
 * that arms one. (Ranged beats heavy, heavy beats light, light beats
 * ranged; recipeOptions order is [spear, sword, bow].)
 */
const COUNTER_PICK: Record<UnitClass, {unit: UnitTypeId; recipe: number}> = {
  [UnitClass.heavy]: {unit: UnitTypeId.archer, recipe: 2},
  [UnitClass.light]: {unit: UnitTypeId.knight, recipe: 1},
  [UnitClass.ranged]: {unit: UnitTypeId.spearman, recipe: 0},
};

const MILITARY = new Set<UnitTypeId>([
  UnitTypeId.knight,
  UnitTypeId.spearman,
  UnitTypeId.archer,
]);

/** Fewest soldiers that may be sent on a prediction alone. The impatience
 * ramp already treats three as the smallest force worth marching
 * (AI_PACING.staleFloor), and a good prediction should not be able to talk a
 * seat into emptying its yard. */
const MIN_SORTIE = 3;

/** Past this a weapon reaches rather than swings — the same line
 * systems/combat.ts draws when it decides who kites. A shooter can choose
 * its target without moving, which is the whole reason focus fire is a
 * shooter's verb. */
const MELEE_REACH = 2;

/** The war behaviors, spelled — the lab's `--war` flag and its traces. */
export const WAR_BEHAVIOR_KEYS: Readonly<Record<WarBehaviorId, string>> = {
  [WarBehaviorIdNs.harassSortie]: 'harassSortie',
  [WarBehaviorIdNs.grudge]: 'grudge',
  [WarBehaviorIdNs.defendOutpost]: 'defendOutpost',
  [WarBehaviorIdNs.retreatMarch]: 'retreatMarch',
  [WarBehaviorIdNs.scoutFlees]: 'scoutFlees',
  [WarBehaviorIdNs.heraldMarch]: 'heraldMarch',
  [WarBehaviorIdNs.focusFire]: 'focusFire',
  [WarBehaviorIdNs.withdrawWounded]: 'withdrawWounded',
  [WarBehaviorIdNs.wipedMarch]: 'wipedMarch',
  [WarBehaviorIdNs.flankMarch]: 'flankMarch',
  [WarBehaviorIdNs.lastStand]: 'lastStand',
  [WarBehaviorIdNs.clearYard]: 'clearYard',
};

export const ALL_WAR_BEHAVIORS: readonly WarBehaviorId[] = [
  WarBehaviorIdNs.harassSortie,
  WarBehaviorIdNs.grudge,
  WarBehaviorIdNs.defendOutpost,
  WarBehaviorIdNs.retreatMarch,
  WarBehaviorIdNs.scoutFlees,
  WarBehaviorIdNs.heraldMarch,
  WarBehaviorIdNs.focusFire,
  WarBehaviorIdNs.withdrawWounded,
  WarBehaviorIdNs.wipedMarch,
  WarBehaviorIdNs.flankMarch,
  WarBehaviorIdNs.lastStand,
  WarBehaviorIdNs.clearYard,
];

const WAR_BEHAVIOR_BY_KEY = new Map<string, WarBehaviorId>(
  ALL_WAR_BEHAVIORS.map(id => [WAR_BEHAVIOR_KEYS[id], id]),
);

export function warBehaviorFromKey(key: string): WarBehaviorId | undefined {
  return WAR_BEHAVIOR_BY_KEY.get(key);
}

/**
 * The war behaviors' constants, together so their scales can be read
 * against each other. Radii are manhattan, like every other reach here.
 */
export const AI_WAR = {
  /** A building this far from the castle is an outpost — the warlord's
   * gold mine is the archetype — and worth its own defenders when raiders
   * reach it. Past the homeGuard's largest radius, so the two rules never
   * argue over the same ground. */
  outpostRange: 16,
  /** How close a hostile has to stand to an outpost to call its defense. */
  outpostAlarm: 8,
  /** Ticks between outpost dispatches — one call per emergency, not one
   * per beat while the raider stands there. */
  outpostCooldown: 200,
  /** Soldiers sent to a called outpost, at most. */
  outpostParty: 3,
  /** A sortie breaks off below this expected-survivors percentage
   * (combatOdds.shouldCommit) — a small party has real routs to refuse,
   * which is the fight-picking the all-in march never needed. */
  sortieBreak: 50,
  /** A marched army under half its sent strength turns home below this
   * expected-survivors percentage — for the personalities that retreat. */
  retreatBreak: 25,
  /** How long a raid stays worth avenging: the grudge names the rival
   * whose force reached our yard most recently inside this window. */
  grudgeFor: 6_000,
  /**
   * Micro (Difficulty.micro), such as a brain can do it here. There is
   * exactly one order that names a target and one that moves people, so
   * this is focus fire and pulling the wounded out — no more.
   *
   * A soldier below this share of his kind's health is pulled out of the
   * line. Not lower: damage is flat, so he was worth his whole output
   * until the blow that would have killed him, and pulling him early
   * spends real damage to save him. Not higher either — combat power goes
   * roughly with the square of the headcount, so thinning the line is
   * paid for immediately and the man is only worth something later.
   */
  woundedBelow: 0.34,
  /** How far back a pulled soldier steps. Far enough to leave the
   * acquire radius that would drag him back in, no further: he is meant to
   * rejoin the next fight, not walk home. */
  withdrawStep: 7,
  /** Bows that must bear on the same man before focus fire is worth an
   * order. Two already both hit whatever is nearest; the gain starts where
   * the volley would otherwise be spread. */
  focusMin: 3,
  /**
   * The herald's telegraph: a full assault on a rival CASTLE is announced
   * this many ticks before the army moves — fifteen seconds a defender can
   * actually act on, which is the whole point of a warning. A deliberate
   * small tax on tempo, paid for drama; measured as a guardrail, and the
   * lead shrinks before the telegraph ever goes.
   */
  heraldLead: 300,
  /** Marches smaller than this go unannounced: a forlorn pair of archers
   * limping at a castle is not an assault worth a herald's breath. */
  heraldMin: 6,
  /**
   * The wiped march (`wipedMarch`, Difficulty.remembersWipes): how many
   * more men than the party that was wiped out the next march on the same
   * castle has to have. One is the whole lesson — "that many was not
   * enough" — and it compounds on its own, since a bigger party wiped out
   * in turn raises the bar again. The bar it raises outranks the
   * growth-stall clamp, which is the thing that was feeding the men: an
   * army that cannot grow past what already died is not "as big as it is
   * getting" so much as known to be too small, and the seed-55973911
   * warlord marched three knights at a tower-and-army every 300 ticks for
   * twenty thousand ticks on exactly that clamp, fifty-three of its
   * fifty-eight soldiers dying within twelve tiles of the tower. Only the
   * forlorn clock (AI_PACING.forlornAfter) outranks the lesson, as it
   * outranks every other hold: a seat that can never field the number
   * still marches in the end.
   */
  wipeLesson: 1,
  /**
   * The flanking march (`flankMarch`, Difficulty.flanksTowers): a march
   * that plans its own road to the castle, charging every tile a known
   * enemy tower can reach, and walks it in legs the way the scout walks
   * its two — because the sim's own pathfinder walks the shortest road,
   * and on the seed-55973911 valley the shortest road to the human's
   * castle ran under the tower that killed fifty-three of the warlord's
   * fifty-eight soldiers.
   *
   * `flankDanger` is what a step inside a tower's reach costs against a
   * step outside it, so a detour of that many tiles is preferred to one
   * tile under the arrows. `flankMargin` widens the reach the planner
   * respects by that many tiles past the tower's own. `flankLeg` is how
   * far ahead each waypoint is laid: short enough that the sim's shortest
   * road between two of them stays on the planned one, long enough that a
   * march is a handful of orders rather than a hundred. `flankArrive` is
   * how near the army's middle has to stand to a waypoint before the next
   * is laid.
   */
  flankDanger: 6,
  flankMargin: 1,
  flankLeg: 8,
  flankArrive: 3,
  /**
   * The last stand (`lastStand`): how close to the storehouse an enemy
   * has to stand before a seat with nothing left to fight him with sends
   * the village itself.
   *
   * The storehouse is the elimination token — lose the last one and the
   * seat is out (systems/victory.ts) — so this is measured from it and
   * kept tight. Wider than a soldier's acquire radius so the mob is sent
   * before the raiders are actually inside the yard, narrower than
   * homeGuard's widest, because a rival's patrol crossing the valley must
   * never read as the end of the world.
   */
  standRadius: 10,
  /**
   * How many villagers make a stand worth calling. Below this the mob is
   * not a mob, and the last thing a seat down to three haulers should do
   * is walk them one at a time into a knight: the odds (defs/units.ts
   * MILITIA) put four villagers on one bandit and seven on one knight, so
   * a handful short of that kill nobody and the seat loses its last hands
   * as well as its last buildings. It does not save the seat either way — but a village that
   * merely dies is a village that could still have been rebuilt from, and
   * this must not fire where there was anything left to rebuild with.
   */
  standMin: 6,
} as const;

/**
 * Where a seat lays its foundations, and where it has learned not to.
 *
 * A foundation is the one building the enemy can raze for free: it stands
 * at a fifth of its hp with nothing delivered, so soldiers already on the
 * ground take it down inside a beat, and the build order — which reads
 * standing counts and rebuilds losses — laid the next one on the same
 * tile the next beat. The seed-55973911 replay has forty-six of them on one
 * seam in two thousand ticks, and the same seat lost eighteen gold-mine
 * foundations to a rival's knights standing over the gold; not one plank
 * reached any of them, but every one sent a hauler down the road with
 * wood in his arms that was destroyed when the site died under him.
 *
 * So a razed foundation marks its ground, and the plan keeps off the mark
 * for a while. Outposts only — the seams and the shore — because the
 * castle yard is the ground the seat defends and rebuilds under fire on
 * purpose.
 */
export const AI_SITING = {
  /** How long a razed foundation keeps its ground off the plan. The grudge
   * window (AI_WAR.grudgeFor): long enough for the force that razed it to
   * have marched on, short enough that a seam nobody is standing over is
   * back on the list within the match. */
  razedFor: 6_000,
  /** Manhattan reach of a mark: past a soldier's acquire radius, so the
   * next site is not laid one tile outside the last one's ashes, in the
   * same men's reach. A mine's whole seam sits inside it. */
  razedRadius: 8,
} as const;

/**
 * How far ahead of its own storehouse a seat will peg out a foundation.
 *
 * A site is a bill, not a toll — nothing is spent to place one, and the
 * frame rises as the loads land (systems/construction.ts) — so the plan
 * COULD lay every step of itself on the first beat. It must not. Goods
 * hauled into a frame are spent: they cannot be pulled back out for a
 * hire, a repair or the step that actually mattered, and a village that
 * banks its whole shelf in half-raised walls is a village that has stopped
 * being able to change its mind. The old rule — pay in full or place
 * nothing — is right about that and wrong only at the margin, where a seat
 * one plank short stands idle for the twenty seconds it takes the last
 * load to come in, and then starts the builder's walk it could have
 * started already.
 *
 * So credit is the margin and nothing more: near enough to paid that what
 * the frame waits on is a load rather than an industry, one tab open at a
 * time, and never two in the same breath.
 */
/**
 * The goods no ungated roof can make: every building that puts one out
 * waits on a research (ale on Brewing, gold on Deep Mining, iron on
 * Ironworking). These are the goods a study can be priced in before the
 * village has any way to make them, which is the case the research
 * walker's supply guard exists for; the opening goods every plan makes
 * from the first beat are deliberately not here. Read off the defs rather
 * than listed, so a new gated producer joins by itself.
 */
const GATED_GOODS: ReadonlySet<GoodId> = (() => {
  const producers = new Map<GoodId, boolean[]>();
  for (const type of BUILDING_TYPES) {
    const def = BUILDING_DEFS[type];
    for (const g of outputGoodsOf(def)) {
      const gated = producers.get(g) ?? [];
      gated.push(def.requiresTech !== undefined);
      producers.set(g, gated);
    }
  }
  const out = new Set<GoodId>();
  for (const [g, gated] of producers) if (gated.every(Boolean)) out.add(g);
  return out;
})();

export const AI_CREDIT = {
  /**
   * The share of the bill the shelf must already cover, counted in units
   * of goods the way construction counts what it has been paid (see
   * `paidBuildTicks`).
   *
   * A tenth is what a seat may be short by, and the number is doing more
   * work than it looks. The prices in this game are small integers, so
   * nine tenths of a six-plank woodcutter or an eight-good house rounds
   * straight back to the whole bill: the huts a village opens with cannot
   * be borrowed for at all, and the plan's opening is the shape it always
   * was. What clears the bar is the big ticket — an abbey at thirteen of
   * fourteen, a tower at eleven of twelve, a Monument at fifty-six of
   * sixty-two — which is where waiting for the last load is genuinely
   * waste rather than prudence.
   *
   * Three quarters was tried and is a different game. It borrows for the
   * small stuff too, which lets every seat lay its next hut ten seconds
   * early, all match: the villages come up faster (+9 and +6 wins over two
   * 32-seed ranges) and the playbooks stop reading as themselves — the
   * warlord's first raid slips from minute 9 to minute 11 and its village
   * is fifteen buildings deep by minute ten instead of seven, so the seat
   * that is supposed to look like a rusher reads as a turtle
   * (ai/archetypePersonality.test.ts, which is the acceptance test for
   * exactly that). Speed bought by blurring the four openings into one is
   * not worth having.
   */
  paidShare: 0.9,
  /**
   * Frames of this seat's own that may already be standing when it opens a
   * tab. None: credit is for the village with nothing else going up, which
   * is the village it helps — the one whose builders are idle and whose
   * next step is a load away. A seat already raising something has
   * somewhere for every plank and every hammer it owns to go, and a
   * borrowed frame beside that one only splits the haulage between two
   * half-raised walls.
   *
   * Counting frames whose bill is already settled was tried and is the
   * loophole it sounds like: they stop owing goods the moment the last
   * load lands and start owing a builder and a hammer instead, so a seat
   * that could not raise the one frame it had would quietly open a second,
   * a third and a fourth tab while it waited. Road sites do not count —
   * the paving pass lays those, not the plan (systems/trails.ts).
   */
  openFrames: 0,
  /**
   * Ticks between two placements on credit — ten seconds, which is a hand
   * rather than a rule. A person short of planks reads the cost, decides
   * to peg the plan out anyway and finds the ground for it; that is
   * seconds of looking at the map, not the next beat. Without it a seat
   * whose frame tops out quickly opens the following tab on the beat
   * after, and a village built at that cadence is one nobody could play
   * against by hand.
   */
  cooldown: 200,
} as const;

/**
 * Is this bill within the seat's credit — `AI_CREDIT.paidShare` of it on
 * the shelf already, over and above the plan's reserve, and no line of it
 * at zero?
 *
 * The zero test is the rule the share only approximates. What the share
 * measures is a gap of a load or two; a good the shelf has none of is a
 * gap of an industry — a Monument with every stone and every loaf and not
 * one gold is waiting on a seam nobody has dug — and only the plan's own
 * ordering closes those. At a tenth the approximation is already enough
 * and the zero test cannot bind: the thinnest line in the whole price
 * table is that same Monument's gold at a fifth of its bill, so a missing
 * line fails the share first. It stays because it is the thing meant,
 * and a cheaper price table would need it.
 */
function withinCredit(
  cost: GoodAmounts,
  stock: GoodAmounts,
  held?: GoodAmounts,
): boolean {
  let total = 0;
  let covered = 0;
  for (const [good, n] of goodEntries(cost)) {
    if (n <= 0) continue;
    const free = (stock[good] ?? 0) - (held?.[good] ?? 0);
    if (free <= 0) return false;
    total += n;
    covered += Math.min(free, n);
  }
  return total > 0 && covered >= total * AI_CREDIT.paidShare;
}

const ANCHOR_RESOURCE: Partial<Record<BuildAnchor, TileResourceKind>> = {
  [BuildAnchor.wood]: TileResource.Wood,
  [BuildAnchor.rock]: TileResource.Rock,
  [BuildAnchor.iron]: TileResource.IronDep,
  [BuildAnchor.silver]: TileResource.SilverDep,
  [BuildAnchor.gold]: TileResource.GoldDep,
};

export class AiBrain {
  readonly playerId: Owner;
  readonly strategy: AiStrategy;
  /**
   * The tier this seat plays at (defs/difficulty.ts), or undefined for the
   * printed game. Dealt onto the seat when the world was made, so it rides
   * the save and a resumed match exactly as the playbook does — an
   * opponent that got easier across a reload would be a bug of the same
   * kind as one that changed its opening.
   */
  readonly difficulty: DifficultyId | undefined;
  /**
   * The printed playbook with the tier already applied — the source for the
   * three knobs no stance and no advice can move (`harass`, `retreats`,
   * `scoutRefreshAfter`), which are therefore the same every beat and worth
   * computing once. Everything a stance or advice CAN move is tiered inside
   * decide() instead, over the composed result; see applyDifficulty for why
   * the order matters.
   */
  readonly #tiered: AiStrategy;
  /** Ticks between this seat's decision beats — the printed cadence,
   * stretched by the tier (defs/difficulty.ts). Fixed for the seat's life,
   * so it is resolved once here rather than on every tick. */
  readonly #decisionInterval: number;
  /**
   * The intel and stance clocks this seat runs on — AI_INTEL.trustFor and
   * `minSighting`, and the stance engine's evaluation and dwell periods —
   * with the tier applied. Fixed for the seat's life, so they are resolved
   * once here rather than read through a helper on every beat.
   *
   * Memory and mood, never vision: what the seat's people can SEE is the
   * same at every setting (see Difficulty.intelTrustPct).
   */
  readonly #intelTrust: number;
  readonly #minSighting: number;
  readonly #stanceEval: number;
  readonly #stanceDwell: number;
  /** Whether this seat micros its soldiers (Difficulty.micro). Gates the
   * two war behaviours that need it, on top of the lab's own `--war`
   * ablation, so a tier without micro runs the pre-micro brain exactly. */
  readonly #micro: boolean;
  /** Whether this seat learns from a march that was wiped out
   * (Difficulty.remembersWipes, off on easy): gates `wipedMarch` the way
   * `#micro` gates the two micro verbs. */
  readonly #remembersWipes: boolean;
  /** Whether this seat marches around the towers it knows of
   * (Difficulty.flanksTowers): gates `flankMarch` the same way. */
  readonly #flanksTowers: boolean;
  /** Whether this seat fights a castle's yard before it razes the
   * storehouse (Difficulty.clearsYard): gates `clearYard` the same way. */
  readonly #clearsYard: boolean;
  #lastAttackTick = 0;
  #lastRallyTick = 0;
  #attacking = false;
  /** The growth-stall clamp's whole memory (AI_PACING.growthStallAfter):
   * how many soldiers stood at the last beat, and the last tick the count
   * grew. A march restamps the clock too — the survivors get the same
   * grace to grow again before the bar drops to whatever walked home. */
  #lastArmyCount = 0;
  #armyGrewTick = 0;
  /** Diagnostics for the march gate: how often it was asked, and how often
   * it said no. A gate that never fires and a gate that fires without
   * helping produce the same win rate, and telling them apart is the whole
   * difference between "tune it" and "the estimate never arrives". */
  #oddsAsked = 0;
  #oddsVetoed = 0;
  #oddsBlind = 0;
  #oddsCamps = 0;
  /**
   * Knobs laid over the playbook — the advice seam's dial (src/ai/,
   * tools/aiLab). Worker memory only, never serialized: the world's
   * determinism story is untouched because overrides reach the sim solely
   * through the commands this brain already emits, and a reloaded save
   * simply runs the printed playbook until the next advice lands. Advice
   * merges over the stance too — the lab's whole-match steering outranks
   * the seat's own moods.
   */
  #override: Partial<AiStrategy> | null = null;
  /**
   * The stance engine's whole memory (AiStrategy.stances, AI_STANCE):
   * which of the three states the seat is in, since when, and when the
   * wanted stance is next re-read. Brain-local like everything else here —
   * a reloaded save re-enters the opening and re-finds the rival within an
   * eval period, which is the same story vision and intel already tell.
   */
  #stanceState: StanceState = STANCE_OPENING;
  #stanceSince = 0;
  #stanceEvalDue = 0;
  /** Diagnostics: switches made, so the lab's fingerprints can tell a seat
   * that lived one mood from a seat that swung with the match. */
  #stanceSwitches = 0;
  /** The lab's ablation handle (`--stances off`): false pins the seat to
   * its printed playbook, which is the pre-stance-engine null. */
  #stancePolicy = true;
  /**
   * Which war behaviors this seat runs (warBehaviorIdEnum, AI_WAR). Every
   * behavior by default, which is what ships; the lab narrows it to ablate
   * one at a time (`--war <ids>`), and an empty set is the pre-reactive
   * brain. Brain-local like every other field here.
   */
  #warBehaviors: ReadonlySet<WarBehaviorId> = new Set(ALL_WAR_BEHAVIORS);
  /** The harassment party out right now, or null: who was sent, at what,
   * since when, and how much blood it left with — the withdrawal reads
   * all four. */
  #sortie: {
    ids: EntityId[];
    targetId: EntityId;
    since: number;
    sentHp: number;
  } | null = null;
  /** Tick of the last sortie LAUNCH — the harass cooldown's clock. */
  #lastSortieTick = 0;
  /** Tick of the last outpost dispatch (AI_WAR.outpostCooldown). */
  #lastOutpostTick = 0;
  /**
   * The tick from which this seat may lay another foundation it cannot yet
   * pay for (AI_CREDIT.cooldown). Zero, so the first tab is open from the
   * first beat — the pacing is between borrowings, not before the first
   * one.
   *
   * Brain-local like every other clock here: a reloaded save may open one
   * tab a few seconds sooner than an uninterrupted match would have, which
   * is the same latitude #razed and #lastOutpostTick already take.
   */
  #creditDue = 0;
  /** This seat's foundations as of the last beat, by id: what a beat
   * compares the world against to learn that one was razed (AI_SITING). */
  #foundations = new Map<EntityId, {x: number; y: number}>();
  /** Ground a foundation of this seat's was razed on, and until when the
   * plan keeps off it. Brain-local like everything else here: a reloaded
   * save lays one more foundation there and learns again. */
  #razed: {x: number; y: number; until: number}[] = [];
  /** Tick the standing herald went out, -1 when none is pending — the
   * march it announced holds until AI_WAR.heraldLead has passed. */
  #heraldTick = -1;
  /** Soldiers the last all-in march left with, and what it marched at —
   * what the retreat compares the survivors and the garrison against. */
  #marchedCount = 0;
  #marchTargetId: EntityId = -1;
  /**
   * WHO left on it — the party, by id, and the thing both the retreat and
   * the wipe lesson actually have to count.
   *
   * Both used to read `army`, the seat's whole standing roster, and a
   * roster is not a march: the barracks keeps working while the men are
   * away, so a recruit who finished training in the yard three hundred
   * ticks after the column left counted as a survivor of a fight he never
   * walked to. That is not a corner case, it is the ordinary run of a
   * siege — measured on the seed-42945388 valley, the lower-left seat
   * marched six men, five of them died, one recruit came off the line at
   * t=14989, and because the roster never touched zero the wipe was never
   * recorded. So the bar never rose, and the seat marched three men at the
   * same castle twice more, into fifteen archers the second time.
   *
   * Ids rather than a count, because the question is which men, not how
   * many: `world.units` answers "is this one still standing" and nothing
   * else can distinguish the party from the yard.
   */
  #marchParty: EntityId[] = [];
  /**
   * The last march that was wiped out: what it marched at and how many it
   * left with (`wipedMarch`, AI_WAR.wipeLesson). The next march on that
   * castle wants more men than that, whatever the muster bar and its
   * clamps would settle for. Brain-local like everything else here.
   */
  #wiped: {targetId: EntityId; sent: number} | null = null;
  #wipes = 0;
  /** The flanking march's current waypoint as a tile index, or -1 while
   * the army is walking straight at its target (`flankMarch`). */
  #marchLeg = -1;
  #flanked = 0;
  /** Beats on which a storming column was turned off the storehouse to
   * fight the men who came to hold the yard (`clearYard`). */
  #yardFights = 0;
  /** War fingerprints, for warReport(): when the first all-in march left,
   * and how often each behavior actually spoke. A behavior that never
   * fires and one that fires without paying print the same win rate, and
   * telling them apart is the whole reason these exist. */
  #firstMarchTick = -1;
  #sorties = 0;
  #sortieStrikes = 0;
  #sortieWithdrawals = 0;
  #outpostDefenses = 0;
  #marchRetreats = 0;
  #scoutFled = 0;
  /** Micro's fingerprints: men pulled out of a line, and focus orders
   * given. Same reason every other verb keeps a counter — a behavior that
   * never fires and one that fires without paying read identically in a
   * win rate. */
  #withdrawn = 0;
  #focused = 0;
  #heralds = 0;
  /**
   * The last stand (`lastStand`): whether the village is out there now,
   * and how many times it has been called. Counted on the beat the stand
   * STARTS rather than per order, the way a herald is — the mob is
   * re-aimed every beat it survives, and a count that rose with the
   * re-aiming would report one defeat as thirty.
   */
  #standing = false;
  #lastStands = 0;
  /** What this seat has actually observed — the same filter humans play
   * under. Recomputed at every decision beat, remembered between them. */
  #vision: SeatVision;
  /** The lone scout out walking the landmarks, -1 when nobody is. */
  #scoutId = -1;
  /** Where the scout is currently headed, -1 when it has no goal. */
  #scoutGoal = -1;
  /** The leg of the approach last ordered (gate or watch tile), -1 none.
   * Ordered again while standing still = the walk failed; move on. */
  #scoutLeg = -1;
  /** Where the full-muster sweep is headed, -1 when it is not out. */
  #sweepGoal = -1;
  /** Goals a search stood down in front of, or died on the way to — an
   * unexplored island or a walled-off valley never lights up, and without
   * this the search would re-pick the same impossible tile forever. */
  #unreachable = new Set<number>();
  /** What scouting has assembled about each rival: a running roster of the
   * soldiers seen, a trend series over it, and the first-contact facts.
   * This is what the counter-forging and the archetype read. */
  #intel = new Map<Owner, RivalPicture>();
  /** Minute five happens once; the building count it takes is stamped on
   * every rival's picture at the first beat past it. */
  #earlyMarkTaken = false;
  /** When each rival's doorstep was last read — or the read failed — by
   * owner. Kept apart from the sightings on purpose: a walk that saw
   * nothing must reset the clock without erasing what an earlier look
   * actually saw, or a failed errand would blind the counter-forging to
   * a picture that is still inside its trust window. */
  #intelAttempt = new Map<Owner, number>();
  /** The rival whose doorstep the scout is walking to read, -1 when the
   * scout is on discovery (or home). */
  #scoutIntel: Owner = -1;
  /** Consecutive scouts a rival's errand has cost — dead or fled with the
   * read unfinished — and not yet redeemed by a completed one. The number
   * of doublings that rival's refresh clock is owed; #burnScout caps it
   * at AI_INTEL.scoutBurnCap as it counts, so a long war never grows the
   * number past what the clock can spend. See that constant for why it is
   * a backoff and not a write-off. Bounded by the seat count, like
   * #intelAttempt. */
  #scoutsLost = new Map<Owner, number>();
  /**
   * Per tower: the tick its levy may stand down, set forward every beat an
   * enemy is still in sight of it.
   *
   * The hold is the whole point. Threat is read per beat and a raider walks
   * in and out of a radius constantly, so calling and standing down on the
   * raw reading would flap — and each flap marches the villagers down the
   * stairs and walks a fresh pair back up, which costs more haulage than
   * leaving them there ever would. Keyed by building id, and stale entries
   * cost a number apiece: a razed tower's is never read again.
   */
  #levyHold = new Map<EntityId, number>();
  /**
   * The stall watchdog's rolling window (AI_STALL): one packed sample per
   * `samplePeriod`, oldest first. Brain-local like everything above it.
   */
  #progress: StallSample[] = [];
  /** Tick the next sample is due. */
  #sampleDue: number = AI_STALL.samplePeriod;
  /** Beats this seat has read as stalled, and recovery orders sent. Both
   * for the lab: a watchdog that never fires and one that fires without
   * helping produce the same undecided count, and telling them apart is
   * the difference between "tune it" and "it never saw the stall". */
  #stalledBeats = 0;
  #recoveries = 0;
  /**
   * Which economy rules this seat runs (sim/economyRules.ts). Every rule
   * less whatever the playbook declines (`AiStrategy.skipsRules`, set in
   * the constructor); the lab narrows it further to ablate one rule at a
   * time, and an empty set turns the layer off entirely. Brain-local like
   * every other field here.
   */
  #rules: ReadonlySet<EconomyRuleId> = new Set(ALL_ECONOMY_RULES);

  /**
   * Run only these rules. The lab's ablation handle; the game never calls
   * it, so a shipped seat runs the table less its own `skipsRules`.
   *
   * Replaces rather than intersects, and deliberately: a sweep asking what
   * one rule is worth has to get that rule, not that rule minus whatever
   * the seated playbook dislikes, or the arms of the ablation would each
   * mean something different depending on who sat down.
   */
  setEconomyRules(ids: readonly EconomyRuleId[]): void {
    this.#rules = new Set(ids);
  }

  /** Turn the stance engine off (the lab's `--stances off`); the game never
   * calls it, so a shipped seat always plays its moods. */
  setStancePolicy(on: boolean): void {
    this.#stancePolicy = on;
  }

  /** Run only these war behaviors. The lab's ablation handle; the game
   * never calls it, so a shipped seat always runs the whole set. */
  setWarBehaviors(ids: readonly WarBehaviorId[]): void {
    this.#warBehaviors = new Set(ids);
  }

  constructor(
    playerId: Owner,
    strategy: AiStrategy,
    mapSize: number,
    difficulty?: DifficultyId,
  ) {
    this.playerId = playerId;
    this.strategy = strategy;
    this.difficulty = difficulty;
    this.#tiered = applyDifficulty(strategy, difficulty);
    // The playbook's own opt-outs. Read off `strategy` rather than
    // `#tiered` because a difficulty tier tunes numbers, not which rules a
    // seat believes in — an easy Warlord declines exactly what a hard one
    // does.
    const skips = strategy.skipsRules;
    if (skips?.length)
      this.#rules = new Set(
        ALL_ECONOMY_RULES.filter(id => !skips.includes(id)),
      );
    this.#decisionInterval = scaleDecisionInterval(
      AI_PACING.decisionInterval,
      difficulty,
    );
    this.#intelTrust = scaleIntelTrust(AI_INTEL.trustFor, difficulty);
    this.#minSighting = scaleMinSighting(AI_INTEL.minSighting, difficulty);
    this.#micro = difficultyOf(difficulty).micro;
    this.#remembersWipes = difficultyOf(difficulty).remembersWipes;
    this.#flanksTowers = difficultyOf(difficulty).flanksTowers;
    this.#clearsYard = difficultyOf(difficulty).clearsYard;
    this.#stanceEval = scaleStanceClock(AI_STANCE.evalPeriod, difficulty);
    this.#stanceDwell = scaleStanceClock(AI_STANCE.dwell, difficulty);
    this.#vision = new SeatVision(mapSize);
  }

  /** Lay advice over the playbook (null clears it). The caller vouches for
   * the values — parseAdvice in src/ai/advice.ts is the gate. */
  setOverride(override: Partial<AiStrategy> | null): void {
    this.#override = override;
  }

  /**
   * What this seat has observed, for the seat summary (src/ai/summary.ts)
   * — an advisor must know exactly what the brain knows, no more. As of
   * the last decision beat, so at most one beat stale; read-only by
   * convention.
   */
  get vision(): SeatVision {
    return this.#vision;
  }

  /** Copies of the current intel pictures, freshness included: the summary
   * shows the model stale sightings AS stale rather than hiding them. */
  /** Read by the lab so a null measurement is diagnosable rather than merely
   * disappointing: a gate that never fires and a gate that fires without
   * helping print the same win rate. */
  oddsReport(): {asked: number; vetoed: number; blind: number; camps: number} {
    return {
      asked: this.#oddsAsked,
      vetoed: this.#oddsVetoed,
      blind: this.#oddsBlind,
      camps: this.#oddsCamps,
    };
  }

  /** What the stall watchdog saw, for the same reason oddsReport() exists:
   * the harness counts stalls instead of inferring them from `undecided`. */
  stallReport(): {beats: number; recoveries: number; stalled: boolean} {
    return {
      beats: this.#stalledBeats,
      recoveries: this.#recoveries,
      stalled: this.#windowIsFlat(),
    };
  }

  /** Where the stance engine stands, for the lab's fingerprints and the
   * tests: the state, spelled; the tick it was entered; switches so far. */
  stanceReport(): {
    state: 'opening' | 'fortify' | 'found';
    since: number;
    switches: number;
  } {
    const names = ['opening', 'fortify', 'found'] as const;
    return {
      state: names[this.#stanceState],
      since: this.#stanceSince,
      switches: this.#stanceSwitches,
    };
  }

  /**
   * The seat's war fingerprints — how this personality actually played,
   * in counts the lab can put side by side: when it first marched in
   * force, how often it harassed and how those sorties ended, what it
   * defended, when it turned back, when its scout ran, how many moods it
   * wore. Same reason oddsReport() exists: the difference between "the
   * behavior never fires" and "it fires and buys nothing" is invisible in
   * a win rate.
   */
  warReport(): {
    firstMarchTick: number;
    sorties: number;
    sortieStrikes: number;
    sortieWithdrawals: number;
    outpostDefenses: number;
    marchRetreats: number;
    scoutFled: number;
    heralds: number;
    stanceSwitches: number;
    withdrawn: number;
    focused: number;
    wipes: number;
    flanked: number;
    lastStands: number;
    yardFights: number;
  } {
    return {
      firstMarchTick: this.#firstMarchTick,
      sorties: this.#sorties,
      sortieStrikes: this.#sortieStrikes,
      sortieWithdrawals: this.#sortieWithdrawals,
      outpostDefenses: this.#outpostDefenses,
      marchRetreats: this.#marchRetreats,
      scoutFled: this.#scoutFled,
      heralds: this.#heralds,
      stanceSwitches: this.#stanceSwitches,
      withdrawn: this.#withdrawn,
      focused: this.#focused,
      wipes: this.#wipes,
      flanked: this.#flanked,
      lastStands: this.#lastStands,
      yardFights: this.#yardFights,
    };
  }

  intelReport(): IntelReport[] {
    return [...this.#intel].map(([owner, pic]) => {
      const muster = rosterMuster(pic);
      const first = pic.series[0];
      const last = pic.series[pic.series.length - 1];
      let peak = muster.total;
      for (const s of pic.series) if (s.total > peak) peak = s.total;
      return {
        owner,
        home: pic.home,
        tick: pic.seenTick,
        total: muster.total,
        peak,
        counts: muster.counts,
        firstSoldierTick: pic.firstSoldierTick,
        firstAttackTick: pic.firstAttackTick,
        buildingsAtFive: pic.buildingsAtFive,
        reads: pic.reads,
        trend:
          first && last && first !== last
            ? {
                fromTick: first.tick,
                from: first.total,
                toTick: last.tick,
                to: last.total,
              }
            : null,
      };
    });
  }

  /**
   * Learn from the foundations that did not survive since the last beat:
   * a site of this seat's that is gone without ever having been built was
   * razed (nothing else removes a site — the seat sells only built
   * extractors), and its ground is marked for AI_SITING.razedFor. Then
   * take stock of the foundations standing now, for the next beat to read.
   *
   * Outpost foundations only — the gatherers and the fishery, the
   * buildings the playbooks anchor on a seam or the shore — because those
   * are the only steps that read the marks. A house razed in the castle
   * yard during a siege is the yard's business (see AI_SITING), and a
   * mark from it would keep the next woodcutter off a grove at the door
   * for no reason the mark was made for.
   */
  #noteRazed(world: World, mine: Building[]): void {
    const now = world.tick;
    for (const [id, at] of this.#foundations) {
      const b = world.buildings.get(id);
      if (b && !b.dead) continue; // still standing, built or not
      this.#razed.push({x: at.x, y: at.y, until: now + AI_SITING.razedFor});
    }
    this.#foundations.clear();
    for (const b of mine) {
      if (b.state !== BuildingState.site) continue;
      const def = BUILDING_DEFS[b.type];
      if (!gatherRecipeOf(def) && !def.nearWater) continue;
      this.#foundations.set(b.id, {x: b.x, y: b.y});
    }
    if (this.#razed.length > 0)
      this.#razed = this.#razed.filter(r => r.until > now);
  }

  /** Is this tile inside the mark of a razed foundation (AI_SITING)? */
  #razedNear(x: number, y: number): boolean {
    return this.#razed.some(
      r => Math.abs(r.x - x) + Math.abs(r.y - y) <= AI_SITING.razedRadius,
    );
  }

  /**
   * Is `tick` one of this seat's decision beats? (Seats stagger so two
   * brains never fire on the same tick — an invariant that survives a
   * stretched interval and is why a tier may only ever stretch it; see
   * Difficulty.decisionIntervalPct.)
   */
  shouldDecide(tick: number): boolean {
    const interval = this.#decisionInterval;
    return tick % interval === beatOffset(this.playerId, interval);
  }

  /** Read the world, emit this beat's commands. Pure apart from the brain's
   * own pacing memory. */
  decide(world: World): SimCommand[] {
    const p = world.players[this.playerId];
    if (!p || !p.alive || world.outcome.state !== MatchState.playing) return [];
    this.#vision.recompute(world, this.playerId);
    const commands: SimCommand[] = [];
    const mine = ownedBuildings(world, this.playerId);
    const sh = mine.find(
      b =>
        b.type === BuildingTypeId.storehouse && b.state === BuildingState.built,
    );
    // Watching comes before the castle check, and before every decision
    // below reads the picture: a seat about to lose its last storehouse has
    // no orders left to give, but what it can see is still worth filing.
    this.#observeRivals(world, sh ? sh.x + 1 : -1, sh ? sh.y + 1 : -1);
    if (!sh) return commands; // one tick from elimination; nothing to do
    const baseX = sh.x + 1;
    const baseY = sh.y + 1;
    this.#noteRazed(world, mine);

    // --- The stance, then the strategy it colors -----------------------------
    // Four layers, later over earlier. The printed playbook is the seat's
    // identity, the stance is its mood (war knobs only — see
    // aiPostures.ts), and advice through the seam outranks both, so the
    // lab's steering still measures what it always measured. The
    // difficulty tier then scales whatever came out — a TRANSFORM rather
    // than a fourth object merged in among them, because the five knobs a
    // stance sets are the five a tier most wants to move, and a tier
    // merged under the stance would be erased by the seat's next mood
    // while one merged over it would leave the stance engine mute (see
    // applyDifficulty).
    this.#updateStance(world, baseX, baseY);
    const s: AiStrategy = applyDifficulty(
      {
        ...this.strategy,
        ...this.#stanceKnobs(),
        ...this.#override,
      },
      this.difficulty,
    );
    const stock = sh.stock;
    const techs = p.techs;
    const researched = (id: TechId): boolean => techs.researched.includes(id);
    // Standing OR planned: the build order reads this to decide whether a
    // step's prerequisite is on the way, and a scaffold is on the way.
    const has = (type: BuildingTypeId): boolean =>
      mine.some(b => b.type === type);
    // Standing, and only standing. The distinction is not academic: the sim
    // asks for a BUILT abbey before it will take a research order (see
    // canResearch), so a seat that read a scaffold as an abbey filed the
    // same order every beat from the moment it laid the foundation until
    // the roof went on, and the sim dropped every one of them. In a
    // four-seat match that was 174 of 618 recorded commands — no gameplay
    // cost, since an order refused before any resource moves changes
    // nothing, but a decision beat spent on a command that cannot land, and
    // a replay log mostly made of it.
    const hasBuilt = (type: BuildingTypeId): boolean =>
      mine.some(b => b.type === type && b.state === BuildingState.built);
    const countOf = (type: BuildingTypeId): number =>
      mine.filter(b => b.type === type).length;

    // --- The walls ------------------------------------------------------------
    // Before the build order and well before the army: whether villagers are
    // holding a tower is a question about the next few seconds, and it is
    // answered by what can be seen right now rather than by anything the rest
    // of this method decides. It picks first, too — the men it means to put on
    // a wall are named here and left out of the march below, because a tower
    // opened for an archer the army marches away in the same beat is a tower
    // opened for nobody, and an empty running tower calls villagers up.
    const manning = this.#manTowers(world, mine, commands);

    // --- The stall watchdog (AI_STALL) ---------------------------------------
    // Sampled first so the reading below is this beat's, and so a seat that
    // is going somewhere pays one comparison of four integers and nothing
    // else. `stalled` is false for every healthy game, which is what makes
    // the rest of this method byte-identical to what it always was.
    this.#sampleProgress(world, mine, stock);
    const stalled = world.tick > AI_STALL.graceUntil && this.#windowIsFlat();
    if (stalled) this.#stalledBeats++;

    // --- Build order: desired counts vs standing counts (rebuilds losses) ---
    // Housing is in here, as steps like any other: a playbook decides for
    // itself when in the plan it stops to raise a roof. Ordering matters —
    // an opening that lays a house before the woodcutter spends the whole
    // starting woodpile on beds it has nobody to fill, and never recovers.
    let placed = false;
    /**
     * What the plan is saving up for: the cost of the first unmet GATHERER
     * the shelf cannot yet cover. Steps below it may spend what is over
     * this, and nothing else.
     *
     * Skipping past an unaffordable step reads a priority list as a
     * shopping list, and on the one class of step that makes the materials
     * everything else is priced in, that is a trap rather than a
     * convenience. Every playbook opens woodcutter (6 wood), quarry (6),
     * and puts the well (4) seventh — so a seat holding four or five
     * planks buys the well, and the next four go the same way. Harmless
     * while the logs keep coming, and unrecoverable the moment they stop:
     * a seat that has just sold a worked-out woodcutter (see
     * `resiteExtractor`) holds exactly the scrap that was meant to raise
     * its replacement, and spends it one step down on something that
     * cannot cut a log. The producers are why the ordering invariant
     * holds at all — wood and stone are the only goods any step is priced
     * in, and the woodcutter and quarry that make them are the first two
     * steps of all four plans, ahead of every consumer.
     *
     * Deliberately not every step. Held for the plan's whole list, this
     * reserve is measurably a different game rather than a better one:
     * over three `pnpm balance` ranges it scores 405/512 against the same
     * 405/512, while a seat saving for a twelve-stone tower stops laying
     * the roofs and farms below it (the abbot's village drops from 20.1
     * heads to 17.3). The plans were tuned with the leapfrog in them, and
     * only the producer half of it is a bug.
     *
     * Bounded to ONE step, and only one with ground under it, because the
     * alternative failure is worse than the one it fixes: a village saving
     * forever for something it can never place builds nothing at all. A
     * step with no site (`spotFor` null) is not saved for, and whatever
     * the seat cannot pay for after that is skipped exactly as before.
     */
    let held: GoodAmounts | undefined;
    /** Frames of this seat's own already going up (AI_CREDIT.openFrames).
     * The paving pass's road sites are not the plan's and do not count. */
    const frames = mine.filter(
      b => b.state === BuildingState.site && !BUILDING_DEFS[b.type].isRoad,
    ).length;
    /**
     * May the plan run a little ahead of the shelf, for this bill? The
     * three clauses of AI_CREDIT, cheapest first: the pacing clock, the
     * frames already standing, then the bill itself.
     *
     * A function rather than a value because the last clause is per-step,
     * and because `held` — the reserve struck against an earlier step of
     * this same list — is what a later step must borrow over and above.
     */
    const onCredit = (cost: GoodAmounts): boolean =>
      world.tick >= this.#creditDue &&
      frames <= AI_CREDIT.openFrames &&
      withinCredit(cost, stock, held);
    /**
     * The one foundation this beat would lay on credit, with the ground it
     * would lay it on — held back to the end of the beat rather than placed
     * where it is found. See "Credit" below for why it waits.
     */
    let creditPick: {type: BuildingTypeId; x: number; y: number} | null = null;
    const razedNear = (x: number, y: number): boolean => this.#razedNear(x, y);
    /**
     * Where the war is, for the one kind of step that is built to look at
     * it (`spotFor`): the nearest hostile stronghold this seat has actually
     * found — a rival castle or a bandit camp, the same set and the same
     * fog rule the army marches on, and the two addresses every attack this
     * village ever sees comes from.
     *
     * Never the seat's own march target: that one obeys the playbook's
     * taste for rivals over camps, and a wall does not get to be picky
     * about who is coming.
     *
     * A seat whose scout is still out has found nothing yet, and the towers
     * gate on archery rather than on the search, so this cannot simply wait
     * for one: it falls back to the nearest living rival's dealt corner
     * (siting.ts `nearestRivalStart`), which is what the build order
     * already reads to decide whose ground a seam is on — public plateaus,
     * not an address anybody scouted. On a valley with no rivals at all
     * (the campaign) there is nothing left to answer, and the site is
     * picked by nearness alone, exactly as it always was.
     *
     * Asked at most once a beat, and only on a beat that is actually
     * placing a tower.
     */
    let threat: {x: number; y: number} | null | undefined;
    const facing = (): {x: number; y: number} | null => {
      if (threat === undefined) {
        const t = pickAttackTarget(
          world,
          this.#vision,
          this.playerId,
          baseX,
          baseY,
          false,
        );
        threat = t
          ? {x: t.x + t.w / 2, y: t.y + t.h / 2}
          : nearestRivalStart(world, this.playerId, baseX, baseY);
      }
      return threat;
    };
    for (const step of s.build) {
      if (step.after && !researched(step.after)) continue;
      if (step.needs && !has(step.needs)) continue;
      const desired =
        step.more && researched(step.more.after) ? step.more.count : step.count;
      if (countOf(step.type) >= desired) continue;
      const def = BUILDING_DEFS[step.type];
      // Price before ground. Both tests are pure reads and the step that
      // wins is still the first one that is BOTH affordable and placeable,
      // so the beat plays out identically — but spotFor is a spiral search
      // over the play area (and, anchored, a resource or shore scan before
      // that), and a broke seat used to pay it for every unmet step on the
      // list, every beat, only to throw the answer away. The reserve costs
      // that search back at most once a beat: on the first gatherer the
      // shelf cannot cover, to find out whether there is ground to save for.
      // The Monument is not on credit in the sense below it. Credit is a
      // margin and a clock — nine tenths of the bill banked
      // (AI_CREDIT.paidShare), one tab at a time — for a village that
      // would otherwise stand idle waiting on the last load. A building
      // flagged `raisedOnCredit` (defs/buildings.ts) has no price gate on
      // its PLACEMENT at all: the site goes down empty and is gilded as
      // the carts arrive, because victory.ts means to tell a rival the
      // moment a plinth takes its first delivery and give them the whole
      // raising to ride out and stop it. Banking nine tenths first
      // collapses that window nearly as far as banking all of it did.
      //
      // So the two do not compose — a flagged step skips this check
      // outright rather than taking the credit path, which also keeps it
      // clear of `openFrames`: a seat with a frame already up would never
      // reach the plinth, and the Mason always has a frame up.
      if (!def.raisedOnCredit && !affordable(def.cost, stock, held)) {
        // Two questions about a step the shelf cannot pay for, and one
        // search between them. Is it the plan's first choice that credit
        // could cover, and is it the gatherer the reserve is struck
        // against? Both need the same answer — is there ground for it —
        // and the search that answers it is the expensive part of this
        // loop, so it is asked once and both take it.
        const wantsCredit = !creditPick && onCredit(def.cost);
        const wantsReserve = !held && gatherRecipeOf(def) !== undefined;
        if (wantsCredit || wantsReserve) {
          const where = spotFor(
            world,
            this.playerId,
            step,
            baseX,
            baseY,
            razedNear,
            facing,
          );
          if (where) {
            if (wantsCredit) creditPick = {type: step.type, ...where};
            if (wantsReserve) held = def.cost;
          }
        }
        continue;
      }
      const spot = spotFor(
        world,
        this.playerId,
        step,
        baseX,
        baseY,
        razedNear,
        facing,
      );
      if (!spot) continue;
      commands.push({
        kind: CommandKind.placeBuilding,
        building: step.type,
        x: spot.x,
        y: spot.y,
      });
      placed = true;
      break; // one placement per decision to keep hauling focused
    }

    // --- Housing: the roofs the plan did not foresee -------------------------
    // A build order names a fixed number of houses, but a match that runs
    // long fills them: every soldier the barracks turns out is another head
    // under the cap, and a seat that hits it stops replacing its dead. This
    // is the standing top-up — only on a beat the plan had nothing to place,
    // and only once the village is nearly full, so it never competes with
    // the opening. Sites count toward the planned cap, so it lays one house
    // at a time rather than four on the beat the last bed fills.
    const roofCost = BUILDING_DEFS[BuildingTypeId.house].cost;
    // The reserve binds here too: an unplanned roof is the last thing that
    // should jump the queue in front of the plan's own next step.
    const roofPaid = affordable(roofCost, stock, held);
    if (
      !placed &&
      countOf(BuildingTypeId.house) < s.houseLimit &&
      plannedPopCapOf(world, this.playerId) -
        populationOf(world, this.playerId) <
        s.housingHeadroom &&
      // Credit reaches the top-up on the same terms as a planned step — it
      // is a building like any other and opens the same single tab — but
      // the plan's own steps were offered it first, so a pick already made
      // above stands.
      (roofPaid || (!creditPick && onCredit(roofCost)))
    ) {
      const spot = findSpot(world, BuildingTypeId.house, baseX, baseY);
      if (spot && roofPaid) {
        commands.push({
          kind: CommandKind.placeBuilding,
          building: BuildingTypeId.house,
          x: spot.x,
          y: spot.y,
        });
        placed = true; // one foundation a beat, rules below included
      } else if (spot) {
        creditPick = {type: BuildingTypeId.house, ...spot};
      }
    }

    // --- Repairs: patch what the raiders left standing -----------------------
    // Mending is half the price of raising the building again and it keeps
    // the post staffed, so the worst-hurt building gets the order — but only
    // when the bill is already on the shelf. A repair ordered against an
    // empty storehouse would pin the haulage pool to a wall while the
    // village waits for stone it hasn't quarried yet.
    //
    // The build order's reserve does NOT bind here, on that same
    // half-price arithmetic: a hut already standing is cheaper to keep
    // than the one being saved for is to raise, and the seat's own
    // woodcutter is usually the thing on fire.
    let worst: Building | undefined;
    for (const b of mine) {
      if (
        b.state !== BuildingState.built ||
        b.repairNeeds ||
        b.repairPending !== undefined
      )
        continue;
      const max = BUILDING_DEFS[b.type].hp;
      if (b.hp >= max * AI_REPAIR_BELOW) continue;
      if (!worst || b.hp / max < worst.hp / BUILDING_DEFS[worst.type].hp)
        worst = b;
    }
    if (worst) {
      const bill = repairBill(
        worst.type,
        BUILDING_DEFS[worst.type].hp - worst.hp,
      );
      if (affordable(bill, stock)) {
        commands.push({
          kind: CommandKind.setBuildingRepair,
          buildingId: worst.id,
          repair: true,
        });
      }
    }

    // --- Population: keep loose serfs around ---------------------------------
    let serfCount = 0;
    // Soldiers ride along in the same sweep: garrisonIsEnough needs the
    // count and a scan of its own per beat would be the whole cost of it.
    let soldierCount = 0;
    // And what the seat's hands are holding, for the same reason and in
    // the same pass: a good in transit has already left the building it
    // came from (logistics decrements the source's stock at pickup and
    // parks the load on the serf), so a rule that adds up buildings alone
    // reads a village mid-haul as poorer than it is.
    const carried: GoodAmounts = {};
    for (const u of world.units.values()) {
      if (u.dead || u.owner !== this.playerId) continue;
      if (u.kind === UnitTypeId.serf) serfCount++;
      else if (UNIT_DEFS[u.kind].combat) soldierCount++;
      if (u.carrying !== undefined) {
        carried[u.carrying] = (carried[u.carrying] ?? 0) + cargoOf(u);
      }
    }
    const researchPending = s.researchOrder.some(
      id => !techs.researched.includes(id),
    );
    // The two free stall rules, and the reason they come first: neither
    // destroys anything, both are undone the moment the seat moves again,
    // and both undo a hold the playbook only ever meant as pacing.
    //
    // Release the hoarded silver — a reserve kept for a tech the seat can
    // no longer afford is silver held back from the one purchase that could
    // restart it. And ignore the growth gate: `growthAfter` defers hiring
    // behind a tech a stalled seat may never reach, which turns a pacing
    // choice into a life sentence.
    const growing =
      s.growthAfter === null || researched(s.growthAfter) || stalled;
    const reserve = stalled ? 0 : s.researchReserve;
    // Even the panic floor cannot conjure a bed. Asking anyway is harmless —
    // the sim refuses it — but a seat that knows it is full spends the beat
    // on the housing rule above instead of on an order that goes nowhere.
    // A hire the sim would refuse is not a hire. Beds are only half of it:
    // `applyCommand` also turns one away when the storehouse's queue is
    // already HIRE_QUEUE_CAP deep, and the guard below has to know whether
    // four silver is actually leaving the shelf — a flag that says "ordered"
    // where the sim says "refused" holds back research for a hire that never
    // happens. Same predicate on both branches, so this only ever suppresses
    // an order that would have been a no-op.
    const room =
      hasRoomToHire(world, this.playerId) &&
      (sh.hireQueue ?? 0) < HIRE_QUEUE_CAP;
    // Whether this beat has already spent four silver on a hand. The
    // research guard below reads it, because commands are applied in the
    // order they are pushed and a hire pushed here is money the shelf still
    // shows but no longer has.
    let hiring = false;
    if (
      room &&
      serfCount < s.survivalFloor &&
      (stock[GoodId.silver] ?? 0) >= HIRE_SERF_COST
    ) {
      commands.push({kind: CommandKind.hireSerf});
      hiring = true;
    } else if (
      room &&
      growing &&
      serfCount < s.serfTarget &&
      (stock[GoodId.silver] ?? 0) >=
        HIRE_SERF_COST + (researchPending ? reserve : 0)
    ) {
      commands.push({kind: CommandKind.hireSerf});
      hiring = true;
    }

    // --- Breaking the stall: the rules that cost something -------------------
    // Mostly reached only by a seat the window says has not moved in twelve
    // minutes. `freeCappedHauler` is the exception now (and
    // `resumeDrainedPost`, which has to be able to undo it), for the reason
    // its own comment gives: a village short of hands beside a capped post
    // is not an inference the watchdog has to draw, it is the dead end
    // itself, and a seat is routinely razed or the match over before a
    // fourteen-thousand-tick window can confirm what is already true.
    // Everything above this line is still the game as it was played before
    // the watchdog existed, and so is everything below it for a seat that
    // has its people.
    const ruleCtx: RuleContext = {
      world,
      owner: this.playerId,
      mine: sortedById(mine),
      stock,
      serfCount,
      soldierCount,
      carried,
      stalled,
      placed,
      strategy: s,
      researched,
      counter: this.#counterPlan(world),
      razedNear,
    };
    if (this.#rules.size > 0) {
      const recovery = runEconomyRules(
        ruleCtx,
        this.#rules,
        RulePhase.recovery,
      );
      commands.push(...recovery.commands);
      this.#recoveries += recovery.fired.length;
    }

    // --- Research queue ------------------------------------------------------
    // First in the playbook's order that is neither done nor blocked: a line
    // that names a tech ahead of its prereq skips past it rather than
    // stalling the whole queue on an order the sim will refuse.
    if (!techs.active) {
      const open = (id: TechId): boolean =>
        !techs.researched.includes(id) &&
        TECH_DEFS[id].prereqs.every(pre => techs.researched.includes(pre));
      // The road jumps the queue while one is being walked (AI_HAUL). The
      // playbook is still the seat's identity — this is the one insertion
      // the ground makes, and it goes quiet the moment both road techs are
      // in or the long post is gone.
      //
      // It jumps only when the shelf can pay for it TODAY, which the
      // printed line pointedly does not have to: the queue's own rule is
      // to name the first eligible tech and then wait until it can afford
      // that one, and a seat waiting on eight stone for a tech its
      // playbook never asked for would be a plan held hostage by an
      // optimization. Unaffordable, the road simply waits for a beat when
      // it is not, and the plan runs meanwhile.
      const paidToday = (id: TechId): boolean =>
        goodEntries(TECH_DEFS[id].cost).every(
          ([good, n]) => (stock[good] ?? 0) >= n,
        );
      const road = this.#longHaul(mine, baseX, baseY)
        ? AI_HAUL.techs.find(id => open(id) && paidToday(id))
        : undefined;
      // A study whose bill names a good the village has none of and no
      // roof for is skipped, not held — for the goods a research gates
      // (GATED_GOODS: ale, gold, iron) and only those. The queue's own rule
      // — name the first eligible tech, then wait to afford it — is right
      // for a bill the village is working towards and a deadlock for one
      // it is not: Festivals costs two ale, and an Abbot with Brewing in
      // and no brewery up sat on it forever, with Masonry behind it never
      // reached; Gilded Arms costs four gold and did the same to anything
      // a plan put behind it before the gold mine stood.
      //
      // Only the gated goods, because the ungated ones are what every plan
      // opens on, and for those "nobody makes it" is a raid, not a plan: a
      // Fletcher whose one farm the first wave razed had wheat at zero for
      // a beat or two, and a guard over every good skipped Soldiery for
      // Ironworking on that beat — a tech its plan puts last, for a reason
      // — and took eleven thousand ticks longer to win the map (seed 108).
      // Waiting on a field that is about to be rebuilt is the right call;
      // waiting on a brewery that will never be placed is not, and the
      // tech gate is what tells the two apart.
      //
      // "A roof for it" is read off the plan, not only off the ground: a
      // good is coming if any roof of the seat's makes it — standing or
      // pegged out, `mine` includes scaffolds — or if a step of the build
      // order whose gate is open would raise one. The Warlord lays its
      // iron mines the beat Ironworking lands, but on a seed where the
      // wood for them is a load short that beat, Deep Mining read as a
      // bill nobody could pay and the walker skipped past the iron line
      // to the ale line — Irrigation and Brewing in the middle of a
      // campaign — and took the map 5,800 ticks later (seed 115). The
      // plan said the mines were coming, and the plan was right. A step
      // still behind its research is not counted: a brewery gated on a
      // Brewing nobody has bought is not a brewery coming. Festivals then
      // waits on the brewery the Abbot's plan promises, and the wait ends
      // by itself — nothing calls for a barrel before Festivals is in
      // (systems/logistics.ts), so the first ale evacuates to the shelf.
      const made = new Set<GoodId>();
      for (const b of mine)
        for (const g of outputGoodsOf(BUILDING_DEFS[b.type])) made.add(g);
      for (const step of s.build) {
        if (step.after && !researched(step.after)) continue;
        for (const g of outputGoodsOf(BUILDING_DEFS[step.type])) made.add(g);
      }
      const sourced = (id: TechId): boolean =>
        goodEntries(TECH_DEFS[id].cost).every(
          ([good, n]) =>
            n <= 0 ||
            !GATED_GOODS.has(good) ||
            (stock[good] ?? 0) > 0 ||
            made.has(good),
        );
      const next = road ?? s.researchOrder.find(id => open(id) && sourced(id));
      if (next && hasBuilt(BuildingTypeId.abbey)) {
        const cost = TECH_DEFS[next].cost;
        // A study is bought on the credit a frame is pegged out on:
        // AI_CREDIT.paidShare of the bill already on the shelf and no line
        // of it at zero (withinCredit, above). One rule for both bills —
        // which matters because the sim itself has no opinion: it takes a
        // research order the storehouse cannot cover exactly as it takes a
        // site nobody can pay for (tick.ts), so where the shelf binds is a
        // policy, and a lord holding two of them is a lord playing two
        // games. The prices make the margin the big tickets only: a tenth
        // of a six-good Cobbled Boots rounds back to the whole bill, while
        // Archery at thirteen of fourteen and Soldiery at eleven of twelve
        // clear the bar.
        //
        // It is bought at a price and the price is recorded here rather
        // than discovered again. Dealt four-seat valleys, 90_000 ticks
        // each — what is decided, and what is standing when it is:
        //
        //   whole shelf   24/24 decided, mean 21_696, 856 people, 351 soldiers, 307 techs
        //   paidShare 0.9 21/24 decided, mean 23_670, 802 people, 279 soldiers, 299 techs
        //   full credit   11/12 decided, mean 25_222, 334 people, 108 soldiers, 189 techs (12 seeds)
        //
        // So the margin costs a fifth of the army and three valleys in
        // twenty-four that never finish, and it buys no research at all —
        // 299 techs against 307. What it buys is the warlord reading as a
        // warlord. Pooled over the twenty-four seeds of
        // ai/archetypePersonality.test.ts — the acceptance test for
        // whether a seat can tell who it is playing — the warlord is read
        // as a rusher 0.053 of the time with the margin and 0.004 without
        // it, and that test asserts the read happens at all. At 0.004 it
        // is two sightings in five hundred, which is a pass mark resting
        // on a coin; at 0.053 it is six and twenty, and it is above the
        // 0.032 the warlord managed before studies were carried anywhere.
        // Its village is seen seven and nine tenths buildings deep against
        // seven. Waiting for the last load was quietly flattening the four
        // openings into one, and telling them apart is what the deck is
        // for.
        //
        // Only the rusher read is worth citing. The mirror of it — the
        // abbot reading calmer — was measured over five pools and removed
        // from that test as a coin flip; it inverts on main too. It moves
        // the same way here (the abbot booms 0.145 against the warlord's
        // 0.070 with the margin) and that is worth no more than the pool
        // it was drawn from.
        //
        // The margin and nothing past it. FULL credit is a different
        // animal: a bill is a standing demand, holding its place on the
        // haul board by the tick it was written (FIFO by demand age), so a
        // bill for goods the village does not have yet takes every one of
        // them as it appears — ahead of the mill's wheat, the forge's iron,
        // the barracks' bread — and a seat that orders on credit has one
        // standing all match. On seed 42 that game runs past 150_000 ticks
        // with three seats standing and eight PEOPLE between them, against
        // 29_422 on the whole shelf. Requiring only the SILVER in hand and
        // the rest on credit was tried too and is not the fix.
        //
        // No openFrames or cooldown beside the share, unlike the build
        // order's tab: the sim allows one study at a time, so the seat
        // cannot open a second, nor the next until this one is learned.
        //
        // Hands first, when there are barely any. Every tech is priced in
        // silver and so is a hire, and the panic branch above only fires on
        // the beat the shelf already holds the four — so a seat rebuilding
        // after a raid could spend its way past the hire forever, three
        // silver at a time, and never notice. Below the floor a tech waits
        // until the NEXT hire is still affordable after it, counting the one
        // this beat may already have ordered: `stock` is the shelf as
        // logistics last left it, and a hireSerf pushed above is applied
        // first, so ten silver against a six-silver tech is four for the
        // hand, six for the tech, and nothing at all for the hand after.
        // Above the floor this is the reserve's job and the reserve keeps
        // it: the guard cannot fire on a seat with its people. Nor on one
        // with nowhere to put them — silver held back for a hire there is no
        // bed for is silver held back for nothing, so a full village
        // researches.
        //
        // The sum reads today's shelf against a bill the study will draw
        // down over the next minute rather than this tick, which makes it a
        // forecast now rather than an account. It is the right forecast: an
        // ordered study calls for its silver until it has it, so coin
        // promised to the Abbey is coin the next hire will not see either
        // way, only later.
        const leavesHireMoney =
          serfCount >= s.survivalFloor ||
          !room ||
          (stock[GoodId.silver] ?? 0) -
            (hiring ? HIRE_SERF_COST : 0) -
            (cost[GoodId.silver] ?? 0) >=
            HIRE_SERF_COST;
        const ok = withinCredit(cost, stock);
        if (ok && leavesHireMoney)
          commands.push({kind: CommandKind.research, tech: next});
      }
    }

    // --- War production: forges and the barracks queue ----------------------
    // Both are rules now (sim/economyRules.ts) and fire here rather than
    // earlier, because command order inside a tick is load-bearing: research
    // above spends the same shelf these orders draw on.
    if (this.#rules.size > 0) {
      commands.push(
        ...runEconomyRules(ruleCtx, this.#rules, RulePhase.production).commands,
      );
    }

    // --- Credit: the foundation the shelf cannot quite pay for ---------------
    // Last of everything that lays a building, and deliberately so. A
    // borrowed frame is the least urgent thing a beat can do: it is worth
    // laying only because the loads for it are nearly in, which is exactly
    // what makes it the thing to drop when anything else wants the ground,
    // the haulage or the goods. So the plan's own paid steps go first, the
    // roof top-up after them, and every rule — the rescues especially,
    // which spend the shelf on a mine the seat is about to need and stand
    // down on a beat that already sited something (`ctx.placed`) — gets its
    // say before this does.
    //
    // One foundation a beat still holds: any placement at all above, from a
    // rule or from the plan, and the tab stays shut until the next beat.
    if (
      creditPick &&
      !commands.some(c => c.kind === CommandKind.placeBuilding)
    ) {
      commands.push({
        kind: CommandKind.placeBuilding,
        building: creditPick.type,
        x: creditPick.x,
        y: creditPick.y,
      });
      this.#creditDue = world.tick + AI_CREDIT.cooldown;
    }

    // --- Army: rally at home until strong, then march ------------------------
    const army = [...world.units.values()].filter(
      u =>
        !u.dead &&
        u.owner === this.playerId &&
        MILITARY.has(u.kind) &&
        !manning.has(u.id),
    );
    const target = pickAttackTarget(
      world,
      this.#vision,
      this.playerId,
      baseX,
      baseY,
      s.prefersRivals,
    );

    // --- The war behaviors (AI_WAR, warBehaviorIdEnum) -----------------------
    // The sortie's fate is settled before anything re-orders its people; a
    // routed march goes home and spends the whole beat doing it; a raided
    // outpost calls its defenders. Each is its own ablatable verb.
    // `spokenFor` is this beat's claim board: a unit ordered out by one
    // verb must not be re-ordered home by the garrison rally in the same
    // beat — tasks only change when commands apply, so "idle" cannot be
    // trusted between two pushes.
    const spokenFor = new Set<EntityId>();
    this.#manageSortie(world, commands, baseX, baseY);
    if (this.#retreatIfRouted(world, commands, baseX, baseY)) {
      return commands;
    }
    this.#followMarch(world, army, commands);
    this.#clearYard(world, army, commands);
    this.#defendOutposts(world, mine, army, commands, baseX, baseY, spokenFor);
    // The last of the answers and the only one that spends people who are
    // not soldiers. After every verb that could still order an army,
    // because it only speaks when there is no army left to order.
    this.#lastStand(world, mine, commands, baseX, baseY);
    // Micro, last of the reactive verbs and only where the tier grants it:
    // both read the fight as it stands, so they want every earlier verb's
    // orders already on the board.
    this.#withdrawWounded(world, army, commands, baseX, baseY, spokenFor);
    this.#focusFire(world, army, commands, spokenFor);
    const rallyReady = world.tick - this.#lastRallyTick > s.rallyCooldown;
    const idleFor = world.tick - this.#lastAttackTick;
    const cooled = idleFor > s.attackCooldown;
    if (army.length > this.#lastArmyCount) this.#armyGrewTick = world.tick;
    this.#lastArmyCount = army.length;
    this.#noteWipe(world);
    // The bar, with the growth-stall clamp over the impatience ramp: an
    // army that has stopped growing is as big as it is getting, so waiting
    // for the playbook's full size only feeds soldiers to the raids one at
    // a time (see AI_PACING.growthStallAfter).
    // A seat that holds ground prints a bar that means what it says: none
    // of the three erosions below apply to it. See AiStrategy.holdsGround
    // for why this cannot be a number — impatience walks any bar down to
    // one soldier eventually, which is right for every seat whose plan ends
    // at a rival's castle and wrong for the one whose plan is a clock.
    let bar = s.holdsGround
      ? s.armyAttackSize
      : mustersNeeded(s.armyAttackSize, idleFor);
    if (
      !s.holdsGround &&
      world.tick - this.#armyGrewTick > AI_PACING.growthStallAfter
    ) {
      bar = Math.min(bar, Math.max(army.length, AI_PACING.staleFloor));
    }
    // ...and the wiped march's lesson over both (AI_WAR.wipeLesson): the
    // number that just died at this castle is not a number to march again.
    // The forlorn clock is the one thing that outranks it, as it outranks
    // the odds hold below.
    const wipedBar =
      target && idleFor <= AI_PACING.forlornAfter
        ? this.#wipedBarFor(target)
        : 0;
    bar = Math.max(bar, wipedBar);
    const headcountReady = army.length >= bar && cooled;
    /**
     * What the combat prediction says about the fight at the end of this
     * march — true go, false hold, null no opinion (the knob is off, the
     * target is a camp, or nothing has been seen of its defenders).
     *
     * Measured on this valley, the prediction is worth far more as a trigger
     * than as a brake. Instrumenting the gate over four seeds found the army
     * averaging 19.6 soldiers at the moment it marched against 6.5 real
     * defenders, with the model reading a median 99% of our own force
     * expected to survive: there was simply no bad fight to refuse. The
     * seat's flaw was never that it attacked badly, it was that it attacked
     * far too late — the same thing the posture sweeps found when `siege`,
     * which marches sooner and commits harder, beat the printed playbook by
     * eighteen points. So a favourable reading now *starts* a march the
     * headcount bar would still be waiting on, and an unfavourable one holds
     * one the bar would have allowed.
     */
    const odds = this.#oddsSay(world, army, target, s.marchConfidence);
    // Past the forlorn line even a hold expires. #oddsSay's bargain — a
    // seat that never likes its odds still eventually marches on the
    // forlorn floor — used to lean on the defenders' picture going stale
    // and the gate going blind, and a working scout makes sure it never
    // does: it re-reads the rival's yard on the refresh clock, so the
    // garrison stays inside the trust window and the veto renews itself
    // forever. The clock, not the picture, is what breaks the standoff.
    // ...and for a holding seat the odds never speak at all: a favourable
    // reading only ever STARTS a march the headcount bar was still waiting
    // on, which is the one thing this seat must not do.
    const heeded = s.holdsGround
      ? null
      : idleFor > AI_PACING.forlornAfter
        ? null
        : odds;
    // A holding seat never musters, full stop — not "musters at a bar it is
    // unlikely to reach". Leaving the printed bar honest was not enough:
    // measured, a Mason with a healthy economy simply grew past its own 16,
    // marched once, and razed the camp in 27 of 32 campaigns without ever
    // laying a monument. `armyAttackSize` on such a seat describes the
    // garrison it wants standing, and CLAMP (defs/difficulty.ts) caps every
    // playbook's bar at 16 anyway, so there is no number that means never.
    const mustered =
      !s.holdsGround &&
      (heeded === null
        ? headcountReady
        : heeded && cooled && army.length >= Math.max(MIN_SORTIE, wipedBar));
    // A hold has to reach the sweep as well: falling through to it would send
    // the army walking into unexplored ground instead, which is the one
    // outcome worse than the march it just refused. Only an actual hold
    // suppresses the sweep — a muster with no target found yet still goes
    // looking, which is how the map gets read.
    const vetoed = heeded === false;
    // Bookkeeping on the lone scout: a dead one gives up its post, and one
    // that outlived its purpose is called home before it wanders into a
    // camp's guards. A discovery goal that killed its scout is written off
    // — whatever killed it, walking a second soldier down the same road
    // alone is not intelligence work, it is tribute. A rival's doorstep is
    // not: that ground stays worth reading, so only its clock is stamped
    // and the next round goes in knowing more.
    const scout =
      this.#scoutId >= 0 ? world.units.get(this.#scoutId) : undefined;
    const staleRival = this.#staleRival(world);
    if (this.#scoutId >= 0 && (!scout || scout.dead)) {
      if (this.#scoutGoal >= 0 && this.#scoutIntel < 0)
        this.#unreachable.add(this.#scoutGoal);
      if (this.#scoutIntel >= 0) {
        this.#stampIntel(world, this.#scoutIntel);
        this.#burnScout(this.#scoutIntel);
      }
      this.#clearScout();
    } else if (
      scout &&
      this.#warOn(WarBehaviorIdNs.scoutFlees) &&
      isSpent(scout)
    ) {
      // Half his blood is answer enough: file whatever the errand was for
      // and run — the same safe-latitude step the recall below takes,
      // because the way home from a watch point can path right past the
      // guards that did this. A dead scout feeds the tower that killed
      // him; one that runs gets to be a scout again. Either way the errand
      // cost blood with the read unfinished, and the backoff counts it.
      //
      // "Gets to be a scout again" means LATER, and the pick below is what
      // enforces it: while he is still under half he is passed over, or the
      // very beat that stood him down re-drafts him and the flight is a
      // command that never happens.
      if (this.#scoutIntel >= 0) {
        this.#stampIntel(world, this.#scoutIntel);
        this.#burnScout(this.#scoutIntel);
      }
      commands.push(this.#stepNorth(world, scout, baseX, baseY));
      this.#clearScout();
      this.#scoutFled++;
    } else if (scout && target && this.#scoutIntel < 0 && staleRival < 0) {
      // Not straight home: the way home from a camp's watch point can be
      // pathfound right past its guards (the same detour hazard the gate
      // legs exist for — see scoutLeg). Step due north first; the garrison
      // rally collects the scout from that safe latitude soon enough.
      commands.push(this.#stepNorth(world, scout, baseX, baseY));
      this.#clearScout();
    }

    if (target && mustered && !vetoed) {
      // The herald's hold: a full assault on a rival CASTLE is announced
      // AI_WAR.heraldLead ticks before the army moves. The warning is the
      // drama the fog otherwise swallows — the player hears the horn, looks
      // up, and has fifteen seconds to be somewhere. Camps are stormed
      // unannounced (bandits get no courtesies), and so are forlorn scraps
      // under heraldMin. The hold expires rather than re-arming: once the
      // lead has passed, the march fires on the next beat the bar holds.
      const announced =
        this.#warOn(WarBehaviorIdNs.heraldMarch) &&
        isPlayerOwner(target.owner) &&
        army.length >= AI_WAR.heraldMin;
      if (announced && this.#heraldTick < 0) {
        this.#heraldTick = world.tick;
        this.#heralds++;
        const grudge = this.#grudge(world);
        commands.push({
          kind: CommandKind.herald,
          target: target.owner,
          note:
            grudge === target.owner
              ? HeraldNote.retribution
              : army.length >= 12
                ? HeraldNote.finalAssault
                : HeraldNote.marchComing,
          count: army.length,
        });
        return commands; // the army stands while the words land
      }
      if (announced && world.tick - this.#heraldTick < AI_WAR.heraldLead) {
        return commands; // the telegraph is still in the air
      }
      this.#heraldTick = -1;
      this.#attacking = true;
      this.#sweepGoal = -1;
      this.#lastAttackTick = world.tick;
      this.#armyGrewTick = world.tick;
      // The all-in march absorbs any sortie still out — one war at a time —
      // and stamps what the retreat rule will later compare against.
      this.#sortie = null;
      this.#marchedCount = army.length;
      this.#marchParty = army.map(u => u.id);
      this.#marchTargetId = target.id;
      if (this.#firstMarchTick < 0) this.#firstMarchTick = world.tick;
      this.#marchLeg = -1;
      this.#orderMarch(world, army, target, commands);
    } else if (
      s.homeGuard > 0 &&
      army.length > 0 &&
      rallyReady &&
      hostileNear(
        world,
        this.#vision,
        this.playerId,
        baseX,
        baseY,
        s.homeGuard,
        // A march already out is not abandoned for a straggler. The recall
        // reads any lone fighter while the army is home — chasing off a
        // scout is what a homeGuard is for — but yanking an announced
        // assault back costs the whole attack, and a rival's stray patrol
        // at the gates was doing exactly that on every march: herald,
        // march, recall, re-herald, for as long as anyone wandered by.
        // Mid-march the alarm wants a real force, and minSighting is
        // already where the intel draws that line.
        this.#attacking ? this.#minSighting : 1,
      )
    ) {
      // Someone is at the gates and the muster is not ready: everyone home,
      // including whoever is still out on the last march. Checked after the
      // attack branch on purpose — a full muster marches anyway, or a
      // lingering raider could pin the army at home for the whole game.
      // And ahead of the searches: defense outranks exploration.
      this.#attacking = false;
      this.#marchParty = []; // the march is over: everyone is coming home
      this.#sortie = null; // the recall takes the harassers home too
      this.#heraldTick = -1; // an announced march the defense preempted
      this.#clearScout();
      this.#sweepGoal = -1;
      this.#lastRallyTick = world.tick;
      commands.push({
        kind: CommandKind.moveUnits,
        unitIds: army.map(u => u.id),
        attack: true,
        x: baseX,
        y: baseY + 4,
      });
    } else if (mustered && !vetoed) {
      // A full muster and nothing on the map to march at: the army becomes
      // the search party. Head for the nearest dark landmark (then any dark
      // ground); sight lights it up on approach, the goal is re-picked when
      // it does, and the moment a camp or a castle turns up the branch
      // above takes over. Marching in force on purpose — this is the
      // fallback for the seeds and standoffs the lone scout missed, and
      // whatever is hiding out there has already killed or outlasted him.
      // In force, but not to the last man: see SWEEP_GARRISON.
      this.#clearScout();
      this.#sortie = null; // the full muster absorbs the harassers
      // The castle is never left empty for it: the nearest few soldiers stay
      // as a garrison and the rest are the party. Ties break on id, so the
      // split is as deterministic as everything else here.
      const byHome = [...army].sort(
        (a, z) =>
          exactDist(a.x - baseX, a.y - baseY) -
            exactDist(z.x - baseX, z.y - baseY) || a.id - z.id,
      );
      const held = Math.min(SWEEP_GARRISON, Math.floor(army.length / 2));
      const garrison = byHome.slice(0, held);
      const party = byHome.slice(held);
      const arrived = party.every(u => u.task.t === UnitTaskKind.idle);
      if (
        this.#sweepGoal >= 0 &&
        arrived &&
        !this.#vision.explored[this.#sweepGoal]
      ) {
        // Stood down short of the goal and it never lit up: not reachable.
        this.#unreachable.add(this.#sweepGoal);
        this.#sweepGoal = -1;
      }
      if (
        (this.#sweepGoal < 0 || this.#vision.explored[this.#sweepGoal]) &&
        party.length > 0
      ) {
        // From the party's own position, not home: the sweep walks the
        // frontier tile to tile instead of ping-ponging across the base.
        const from = party[0]!;
        this.#sweepGoal = nextSearchGoal(
          world,
          this.#vision,
          this.#unreachable,
          from.x,
          from.y,
        );
        if (this.#sweepGoal >= 0) {
          const at = approachPoint(this.#sweepGoal, world.map.size);
          commands.push({
            kind: CommandKind.moveUnits,
            unitIds: party.map(u => u.id),
            attack: true,
            x: at.x,
            y: at.y,
          });
          // Whoever is holding the castle should be standing at it, not
          // wherever the last march happened to end — so the ones still out
          // are called in with the same beat. Only those: re-ordering a
          // soldier already at his post just restarts his walk.
          const strays = garrison.filter(
            u => exactDist(u.x - baseX, u.y - baseY) > GARRISON_POST,
          );
          if (strays.length > 0) {
            commands.push({
              kind: CommandKind.moveUnits,
              unitIds: strays.map(u => u.id),
              attack: true,
              x: baseX,
              y: baseY + 4,
            });
          }
        }
      }
    } else {
      // --- Scouting: one soldier keeps looking while the muster builds ---------
      // Two jobs share the scout. Discovery: while no target is known, tour
      // the landmarks and the frontier — the campaign's clock demands the
      // camp be found before the muster stands, or the army loses the race
      // home against the first raid wave. Intelligence: once war has an
      // address, what matters is what stands there — the scout re-walks
      // living rivals' doorsteps as their picture goes stale, and the
      // counter-forging above reads what it brings back.
      // An errand already in flight is always serviced, stale clock or not.
      // The clock is what STARTS a walk, and a successful walk stops it: a
      // yard with a real force in it refreshes the rival's picture the
      // moment the scout lights it (#observeRivals runs well above this),
      // so on the beat he finally sees what he was sent to see, nothing is
      // stale any more. Gating the whole branch on staleness alone left
      // that scout standing at the enemy's gate for as long as the
      // garrison stayed visible — the read never filed, the errand never
      // retired, and the muster a soldier short of what it counted on.
      if (
        (!target || staleRival >= 0 || this.#scoutGoal >= 0) &&
        army.length > 0
      ) {
        if (this.#scoutId < 0) {
          // A soldier under half his blood is passed over on a seat that
          // flees its scouts: he is the man the flee branch just stood
          // down (or one the war left in the same state), and re-drafting
          // him puts the errand straight back on the unit that could not
          // finish the last one. It also made the flight itself a fiction
          // — flee, re-draft, flee, one of each per beat, and the soldier
          // never moved. Seats without the behavior are untouched:
          // they never stand a scout down for wounds in the first place.
          const flees = this.#warOn(WarBehaviorIdNs.scoutFlees);
          const idle = army.filter(
            u => u.task.t === UnitTaskKind.idle && !(flees && isSpent(u)),
          );
          const pick = idle.sort(
            (a, z) =>
              UNIT_DEFS[z.kind].speed - UNIT_DEFS[a.kind].speed || a.id - z.id,
          )[0];
          if (pick) {
            this.#scoutId = pick.id;
            this.#clearScoutGoal();
          }
        }
        const su =
          this.#scoutId >= 0 ? world.units.get(this.#scoutId) : undefined;
        if (su) {
          let fresh = false;
          // Retire the goal once it is answered. Discovery is done when the
          // ground lights up — or the moment a target turns up, since
          // finding one was the point. An intel run is done when the scout
          // has stood close enough to read the yard; explored is no bar
          // there, a doorstep is re-read precisely because it was seen
          // before.
          if (this.#scoutIntel >= 0) {
            const gx = tileX(this.#scoutGoal, world.map.size) + 0.5;
            const gy = tileY(this.#scoutGoal, world.map.size) + 0.5;
            // Read against the scout's own sight circle rather than a
            // number of its own, because the errand ends where the brain
            // sends it: the watch point is WATCH_FROM tiles out, chosen so
            // the yard sits just inside that circle. A tighter bar than the
            // walk it orders is a goal that can never be answered — the
            // scout stamps nothing, the doorstep stays stale, and scoutLeg
            // walks him gate-to-watch-point-to-gate for the rest of the
            // match while the picture he was sent for never updates.
            if (exactDist(su.x - gx, su.y - gy) <= UNIT_DEFS[su.kind].sight) {
              this.#stampIntel(world, this.#scoutIntel);
              // A read that came back paid the road's toll off: the next
              // walk goes on the ordinary clock again.
              this.#scoutsLost.delete(this.#scoutIntel);
              this.#clearScoutGoal();
            }
          } else if (
            this.#scoutGoal >= 0 &&
            ((target && staleRival < 0) ||
              this.#vision.explored[this.#scoutGoal])
          ) {
            // A target retires a search only when the search had nothing
            // else to answer. Two errands share this goal: pure discovery,
            // which a found target genuinely ends, and the fallback below
            // — the walk a STALE RIVAL gets when its castle has never been
            // found, which is the only way that rival's clock is ever read.
            // Retiring the second one on `target` alone made it a goal
            // that could not survive the beat it was taken on: cleared
            // here, re-picked twelve lines down, and so `fresh` every beat
            // forever. That is what disarmed the stuck-walk guard below,
            // whose whole trigger is being ordered to the same leg twice —
            // and with it disarmed, a leg that lands on unwalkable ground
            // (the sim drops an order it cannot path) was re-issued every
            // beat at a scout who never took a step, for as long as the
            // rival stayed stale.
            this.#clearScoutGoal();
          }
          // The next objective: discovery while no target is known, else
          // the stalest living rival's doorstep.
          if (this.#scoutGoal < 0) {
            if (!target) {
              this.#scoutGoal = nextSearchGoal(
                world,
                this.#vision,
                this.#unreachable,
                su.x,
                su.y,
              );
            }
            // The clock as it reads NOW, not as it read when the beat
            // opened: a read stamped a few lines above may have answered
            // the very rival that was stale then, and handing the scout
            // straight back the errand he just finished is how he ends up
            // living at the enemy's gate — never recalled, because the
            // recall wants an errand that is over.
            const nextRival =
              this.#scoutGoal < 0 ? this.#staleRival(world) : -1;
            if (this.#scoutGoal < 0 && nextRival >= 0) {
              const door = this.#rivalDoorstep(world, nextRival);
              if (door >= 0) {
                this.#scoutGoal = door;
                this.#scoutIntel = nextRival;
              } else {
                // Their castle has never been found, so there is no yard to
                // re-read — only ground left to look at. Search, exactly as
                // a seat with no target at all does; the walk that finds
                // them is what turns the stale clock into an address.
                this.#scoutGoal = nextSearchGoal(
                  world,
                  this.#vision,
                  this.#unreachable,
                  su.x,
                  su.y,
                );
                // Nothing left unlit either: call it read, or the scout
                // would ask again every beat forever.
                if (this.#scoutGoal < 0) this.#stampIntel(world, nextRival);
              }
            }
            this.#scoutLeg = -1;
            fresh = this.#scoutGoal >= 0;
            if (!fresh) this.#scoutId = -1; // nothing left worth walking to
          }
          if (
            this.#scoutGoal >= 0 &&
            (fresh || su.task.t === UnitTaskKind.idle)
          ) {
            const at = scoutLeg(this.#scoutGoal, su.x, su.y, world.map.size);
            const leg = tileIdx(at.x, at.y, world.map.size);
            if (!fresh && leg === this.#scoutLeg) {
              // Ordered there already and the walk has ended short: the way
              // is shut. A discovery goal is written off for good; a
              // doorstep merely waits out its clock and is tried again.
              if (this.#scoutIntel < 0) this.#unreachable.add(this.#scoutGoal);
              else this.#stampIntel(world, this.#scoutIntel);
              this.#clearScoutGoal();
            } else {
              this.#scoutLeg = leg;
              commands.push({
                kind: CommandKind.moveUnits,
                unitIds: [su.id],
                x: at.x,
                y: at.y,
              });
            }
          }
        }
      }
      // --- Harassment: a small party at their economy while the muster builds
      // Only while the muster is genuinely building: once the impatience
      // ramp has started walking the bar down (a game that ought to be
      // ending), every hand belongs to the muster. Without this gate the
      // fletcher-abbot pairing bled three archers at a time into the
      // towers forever — 14 of 96 matches undecided at the 120k horizon,
      // a standoff the ramp exists to break and harassment was quietly
      // re-feeding.
      if (bar >= s.armyAttackSize) {
        this.#launchSortie(world, army, commands, baseX, baseY, spokenFor);
      }
      if (!this.#attacking && army.length > 0 && rallyReady) {
        // Garrison duty: stand by the storehouse so auto-acquire covers it.
        this.#lastRallyTick = world.tick;
        const idle = army.filter(
          u =>
            u.task.t === UnitTaskKind.idle &&
            u.id !== this.#scoutId &&
            !spokenFor.has(u.id) &&
            !this.#sortie?.ids.includes(u.id),
        );
        if (idle.length > 0) {
          commands.push({
            kind: CommandKind.moveUnits,
            unitIds: idle.map(u => u.id),
            x: baseX,
            y: baseY + 4,
          });
        }
      }
    }

    return commands;
  }

  /**
   * Advance the stance engine (AiStrategy.stances, AI_STANCE): the fortify
   * break-in on any beat, the wanted-stance read on the slow clock, and the
   * dwell that keeps a mood from flapping. State only — what the stance
   * means in knobs is #stanceKnobs' business.
   */
  #updateStance(world: World, baseX: number, baseY: number): void {
    // The TIERED cascade: a difficulty may move when this seat stops
    // opening and starts prosecuting the war (foundAfterArmy). Everything
    // else about the cascade — which posture each state wears, whether a
    // raid breaks the mood — is the playbook's own at every setting.
    const st = this.#tiered.stances;
    const tick = world.tick;
    const underAttack = (): boolean =>
      hostileNear(
        world,
        this.#vision,
        this.playerId,
        baseX,
        baseY,
        AI_INTEL.raidRadius,
      );
    // The break-in: danger is the one thing a mood must not be slow about.
    // Same-beat, every beat — but only INTO fortify; the way back out goes
    // through the clocks below.
    if (
      st.underAttackBreak &&
      this.#stanceState !== STANCE_FORTIFY &&
      underAttack()
    ) {
      this.#stanceState = STANCE_FORTIFY;
      this.#stanceSince = tick;
      this.#stanceSwitches++;
      return;
    }
    if (tick < this.#stanceEvalDue) return;
    this.#stanceEvalDue = tick + this.#stanceEval;
    if (tick - this.#stanceSince < this.#stanceDwell) return;
    const want: StanceState =
      st.underAttackBreak && underAttack()
        ? STANCE_FORTIFY
        : rivalCastleFound(world, this.#vision, this.playerId) &&
            this.#armyCount(world) >= (st.foundAfterArmy ?? 0)
          ? STANCE_FOUND
          : STANCE_OPENING;
    if (want === this.#stanceState) return;
    this.#stanceState = want;
    this.#stanceSince = tick;
    this.#stanceSwitches++;
  }

  /** The war knobs the current stance lays over the playbook, or null for
   * "the printed line as written" — an unset opening, or the lab running
   * `--stances off`. */
  #stanceKnobs(): StanceKnobs | null {
    if (!this.#stancePolicy) return null;
    const st = this.#tiered.stances;
    const pick =
      this.#stanceState === STANCE_FORTIFY
        ? {posture: PostureId.fortify}
        : this.#stanceState === STANCE_FOUND
          ? st.found
          : st.opening;
    return pick ? stanceWarKnobs(pick) : null;
  }

  /**
   * Is a post of this seat's out in the country — far enough from the
   * storehouse that the walk, rather than the digging, is what its output
   * costs (AI_HAUL.longHaul)?
   *
   * Any gatherer counts, in any state: a scaffold twenty tiles out is a
   * road being walked with stone on it, which is the same argument for
   * boots as the mine that will stand there. What it is really asking
   * about is the reserve seam — nothing else in a plan is routinely that
   * far from home.
   */
  #longHaul(mine: readonly Building[], baseX: number, baseY: number): boolean {
    for (const b of mine) {
      const def = BUILDING_DEFS[b.type];
      if (!gatherRecipeOf(def)) continue;
      const c = gatherOrigin(def, b.x, b.y);
      if (exactDist(c.x - baseX, c.y - baseY) >= AI_HAUL.longHaul) return true;
    }
    return false;
  }

  /** Soldiers standing, tower garrisons included — the stance gate's count,
   * not a muster (the march does its own arithmetic). */
  #armyCount(world: World): number {
    let n = 0;
    for (const u of world.units.values()) {
      if (!u.dead && u.owner === this.playerId && MILITARY.has(u.kind)) n++;
    }
    return n;
  }

  /**
   * Take this window's reading, on `samplePeriod` ticks and not before —
   * the scalars are cheap but the point of a slow clock is that a village
   * gets time to look different.
   */
  #sampleProgress(world: World, mine: Building[], stock: GoodAmounts): void {
    if (world.tick < this.#sampleDue) return;
    this.#sampleDue = world.tick + AI_STALL.samplePeriod;
    let built = 0;
    let sites = 0;
    for (const b of mine) {
      if (b.state === BuildingState.built) built++;
      else if (b.state === BuildingState.site) sites++;
    }
    let total = 0;
    for (const [, n] of goodEntries(stock)) total += n;
    this.#progress.push({
      pop: populationOf(world, this.playerId),
      built,
      sites,
      stock: total,
    });
    if (this.#progress.length > AI_STALL.window) this.#progress.shift();
  }

  /** Has nothing moved across the whole window? A window not yet full is
   * not evidence of anything, so it reads as fine. */
  #windowIsFlat(): boolean {
    if (this.#progress.length < AI_STALL.window) return false;
    const first = this.#progress[0]!;
    return this.#progress.every(
      x =>
        x.pop === first.pop &&
        x.built === first.built &&
        x.sites === first.sites &&
        x.stock === first.stock,
    );
  }

  /**
   * The scout's way out: a step due north, or home when north is a wall.
   *
   * Both the flee and the recall want the same thing — off the watch point
   * without pathing back past the guards that stand between it and the
   * castle — and GATE_NORTH tiles due north is that step. But the point is
   * arithmetic on the scout's own position, and arithmetic does not read
   * terrain: north of a mountain range it lands inside the rock, or in a
   * pocket the walk cannot reach, and `applyMoveUnits` drops an order it
   * cannot path. A dropped order is not a slow retreat, it is no retreat:
   * the scout stands exactly where he was, on the ground that was hurting
   * him, until something else happens to name him.
   *
   * That is a whole replay's worth of a scout frozen mid-map, so the step
   * is checked before it is ordered and falls back to the garrison rally —
   * the tile the seat's own soldiers stand on, which the scout walked out
   * from and can therefore walk back to. Costing one A* on the beat a
   * scout stands down, which happens once per scout rather than per beat
   * now that the pick passes over the wounded.
   */
  #stepNorth(
    world: World,
    scout: Unit,
    baseX: number,
    baseY: number,
  ): SimCommand {
    const x = Math.floor(scout.x);
    const y = Math.max(0, Math.floor(scout.y) - GATE_NORTH);
    const north =
      !world.map.blocked[tileIdx(x, y, world.map.size)] &&
      findPath(world.map, Math.floor(scout.x), Math.floor(scout.y), x, y) !==
        null;
    return {
      kind: CommandKind.moveUnits,
      unitIds: [scout.id],
      x: north ? x : baseX,
      y: north ? y : baseY + 4,
    };
  }

  /** The scout stands down entirely. */
  #clearScout(): void {
    this.#scoutId = -1;
    this.#clearScoutGoal();
  }

  /** The scout keeps its post but its current errand is over. */
  #clearScoutGoal(): void {
    this.#scoutGoal = -1;
    this.#scoutLeg = -1;
    this.#scoutIntel = -1;
  }

  /**
   * Is the fight at the end of this march one we would win?
   *
   * The march used to be decided by headcount alone, which cannot tell seven
   * spearmen walking onto seven archers (a rout in our favour) from seven
   * walking onto seven knights (a rout the other way). combatOdds.ts does the
   * comparison; this supplies the two forces and honours the appetite the
   * playbook set.
   *
   * Deliberately generous about ignorance. Three cases commit without asking:
   * the knob is off (the Mason alone, and `heeded` below discards its
   * reading anyway), the target is a bandit camp (no sighting machinery
   * watches BANDIT at all — see #observeRivals — and camps are the early
   * game's whole agenda), and nothing is known about the defenders. The
   * gate is a brake on fights we can see going badly, not a general
   * reluctance.
   *
   * Refusing costs nothing permanent: #lastAttackTick is stamped only by the
   * march itself, so mustersNeeded keeps grinding the bar down — and past
   * AI_PACING.forlornAfter, decide() stops heeding a hold altogether, so a
   * seat that never likes its odds still marches on the forlorn floor. That
   * used to be left to the picture going stale, and a working scout never
   * lets it: the yard is re-read on the refresh clock, the defenders stay
   * inside the trust window, and the veto renews itself forever.
   */
  #oddsSay(
    world: World,
    army: Unit[],
    target: Building | undefined,
    marchConfidence: number,
  ): boolean | null {
    if (target === undefined) return null;
    if (marchConfidence <= 0) return null;
    this.#oddsAsked++;
    if (target.type === BuildingTypeId.banditCamp) {
      this.#oddsCamps++;
      return null;
    }

    const mine: Force = {heavy: 0, light: 0, ranged: 0, hp: 0};
    for (const u of army) {
      const cls = UNIT_DEFS[u.kind].combat?.class;
      if (cls === undefined) continue;
      if (cls === UnitClass.heavy) mine.heavy++;
      else if (cls === UnitClass.light) mine.light++;
      else mine.ranged++;
      mine.hp += u.hp; // live hp: armour research and old wounds both count
    }
    if (mine.hp <= 0) return null;

    const defenders = this.#defendersAt(world, target);
    if (defenders === null) {
      this.#oddsBlind++;
      return null;
    }
    const commit = shouldCommit(mine, defenders, marchConfidence);
    if (!commit) this.#oddsVetoed++;
    return commit;
  }

  /**
   * Start the towers when something is coming, and stand them down after.
   *
   * A tower's archers arrive late — a research, a forge and a course at the
   * barracks after the stone goes down — and a raid does not wait for them.
   * A running tower calls villagers up in the meantime, so this is the whole
   * of manning it: start it when something hostile comes into sight and halt
   * it again once the ground has been quiet, which puts the villagers back
   * to work on its own.
   *
   * Soldiers are on the same lever now — halting a tower empties the roof
   * whoever is on it — so the quiet-ground halt is held back from a tower
   * its soldiers hold. Standing them down would trade a wall the raiders
   * cannot shoot back at for two men in the open, every time the ground
   * went quiet, and start them walking back up the moment it did not.
   */
  #manTowers(
    world: World,
    mine: readonly Building[],
    commands: SimCommand[],
  ): Set<EntityId> {
    // The men the walls are spending this beat, named rather than counted:
    // the army pool below leaves them out, so a tower is never opened for an
    // archer the same beat marches away. Since halting now empties the roof,
    // "is there a man for this wall" is a decision the seat has to make — the
    // sim no longer walks archers into a stood-down tower behind its back.
    const claimed = new Set<EntityId>();
    // Soldiers standing loose, gathered once per kind (in id order, as every
    // scan here is) and drawn from as towers take them.
    const idleOf = new Map<UnitTypeId, EntityId[]>();
    const loose = (kind: UnitTypeId): EntityId[] => {
      let pool = idleOf.get(kind);
      if (!pool) {
        pool = [];
        for (const u of world.units.values()) {
          if (u.dead || u.owner !== this.playerId || u.kind !== kind) continue;
          if (u.task.t !== UnitTaskKind.idle || claimed.has(u.id)) continue;
          // The standing scout is not loose, whatever his task says between
          // legs: the scouting branch orders him by id rather than out of
          // the army pool, so a wall that claimed him would be opened for a
          // man walked off the map in the same beat.
          if (u.id === this.#scoutId) continue;
          pool.push(u.id);
        }
        idleOf.set(kind, pool);
      }
      return pool;
    };
    for (const b of mine) {
      if (b.state !== BuildingState.built) continue;
      if (!BUILDING_DEFS[b.type].garrison) continue;
      const bx = b.x + b.w / 2;
      const by = b.y + b.h / 2;
      // Under attack, and for LEVY_HOLD after the attacker leaves. The only
      // thing a siege changes is that the tower is never stood down: it is
      // held by whoever the village can put on it, and the levy is who it
      // has when there is no soldier to spare.
      //
      // It used to change more than that — a tower with something hostile
      // in sight took the villager levy and nothing else, because the whole
      // branch bailed out here before a soldier could be claimed. Which had
      // it exactly backwards. The levy throws rocks for 4 damage on a
      // 30-tick clock, about a quarter of what the same two men do with
      // bows, and it is meant to hold the wall UNTIL archers exist, not
      // instead of them. So a seat with archers standing in the yard
      // answered a raid with stones, kept answering it with stones for
      // thirty seconds after the raiders left, and sent the archers to the
      // field. Now the walk-an-archer-up rule below runs in a siege exactly
      // as it does on quiet ground, and the levy is the fallback it was
      // written to be.
      //
      // What this costs is real and deliberate: a man claimed for a wall is
      // a man left out of the march (see `claimed`), so a besieged seat
      // fields a smaller army while it is besieged.
      const hostile = hostileNear(
        world,
        this.#vision,
        this.playerId,
        bx,
        by,
        AI_INTEL.raidRadius,
      );
      if (hostile) this.#levyHold.set(b.id, world.tick + LEVY_HOLD);
      const besieged = hostile || world.tick < (this.#levyHold.get(b.id) ?? 0);
      if (!besieged) this.#levyHold.delete(b.id);
      // Halting is the whole stand-down: it stops the tower calling anyone
      // else up and sends whoever is on it back down. Which is why a tower
      // the soldiers hold is left running on quiet ground — the villagers it
      // would give back are already back, and the men it would give back
      // belong on that wall.
      const rule = BUILDING_DEFS[b.type].garrison!;
      // Room for a soldier, which is not room on the roof: a soldier at the
      // door relieves the whole levy rather than queueing behind it (see
      // wantedKinds in staffing), so a tower full of villagers has room for
      // every place it holds. Reading it as full was a seat that stood its
      // levy down on quiet ground with an archer standing idle who could
      // have taken the wall.
      const room =
        b.garrisonKind === rule.levy.unit
          ? rule.capacity
          : rule.capacity - (b.garrison ?? 0);
      if (b.garrison && b.garrisonKind !== rule.levy.unit && room <= 0)
        continue;
      // A soldier already walking to this tower is spoken for, and he stops
      // counting as loose the moment staffing claims him. Halting on the
      // beat in between would turn him away at the door he is nearly at —
      // and he would go idle, be seen loose at the next beat, and be walked
      // over again. So a tower with a soldier on the way is left alone.
      const walking =
        b.recruitId !== undefined ? world.units.get(b.recruitId) : undefined;
      if (
        walking &&
        !walking.dead &&
        walking.kind === rule.unit &&
        walking.task.t === UnitTaskKind.staff &&
        walking.task.buildingId === b.id
      ) {
        // Claimed as well as left alone: `army` takes military units whatever
        // their task, so a march order this beat would overwrite his walk and
        // leave the tower running and empty — which on quiet ground is a
        // tower that calls villagers up instead.
        claimed.add(walking.id);
        continue;
      }
      // Short of soldiers, and there are some standing about: run it and let
      // them climb. An archer on a wall shoots harder and cannot be shot
      // back at, and the village loses no hands by it — so a seat mans its
      // towers in peacetime with soldiers, and only ever with villagers
      // while something hostile is in sight.
      // Nobody is claimed for a door that cannot be reached. Staffing sets
      // this hold when it fails to path to a post, and while it stands no
      // recruit is dispatched — so men held back for this wall would be men
      // held out of the army for a walk that is never going to start.
      const reachable = (b.staffBackoffUntil ?? 0) <= world.tick;
      const pool = reachable ? loose(rule.unit) : [];
      const spare = Math.min(room, pool.length);
      if (spare > 0) {
        // Taken off the pool and out of the army: these are the men this
        // wall is for. Staffing picks who actually walks (nearest first);
        // what matters here is that the army is that many men short.
        for (const id of pool.splice(0, spare)) claimed.add(id);
        if (b.paused)
          commands.push({
            kind: CommandKind.setBuildingPaused,
            buildingId: b.id,
            paused: false,
          });
        continue;
      }
      if (b.garrison && b.garrisonKind !== rule.levy.unit) continue;
      // No soldier to spare. On quiet ground that is the stand-down — the
      // villagers go back to their errands. Under siege it is the opposite
      // order: run the tower and let them climb, because a wall held by
      // anyone beats a wall held by nobody while there is something out
      // there to shoot at.
      if (besieged) {
        if (b.paused)
          commands.push({
            kind: CommandKind.setBuildingPaused,
            buildingId: b.id,
            paused: false,
          });
        continue;
      }
      if (!b.paused)
        commands.push({
          kind: CommandKind.setBuildingPaused,
          buildingId: b.id,
          paused: true,
        });
    }
    return claimed;
  }

  /**
   * Who is standing at the target, or null when we have no idea.
   *
   * Preferred reading is what the seat can see around the target right now —
   * live, and it catches a garrison the stored sighting never watched. The
   * radius is the game's own longest leash, `acquireRadius * 1.6` for the
   * widest-eyed unit, so it covers everything that would join the fight.
   *
   * Failing that, the last trustworthy look at the target's owner, which is
   * the whole army rather than this castle's garrison — an overestimate, but
   * the alternative is marching blind. Past its trust window it is not
   * evidence and we say so by returning null.
   */
  #defendersAt(world: World, target: Building): Force | null {
    const cx = target.x + target.w / 2;
    const cy = target.y + target.h / 2;
    const seen: Force = {heavy: 0, light: 0, ranged: 0, hp: 0};
    for (const u of world.units.values()) {
      if (u.dead || u.owner === this.playerId) continue;
      const cls = UNIT_DEFS[u.kind].combat?.class;
      if (cls === undefined) continue;
      if (!this.#vision.canSee(u.x, u.y)) continue;
      if (Math.abs(u.x - cx) + Math.abs(u.y - cy) > DEFENDER_RADIUS) continue;
      tallyClass(seen, cls);
      seen.hp += u.hp;
    }
    // Towers hold ground the way soldiers do, and a captain who cannot see
    // that marches his army under the walls counting only the men in front
    // of them. Sighted and standing only — the intel fallback below is a
    // roster of people, so a tower nobody has laid eyes on is missed, which
    // errs toward marching like the rest of this estimate.
    for (const b of world.buildings.values()) {
      if (
        b.dead ||
        b.state !== BuildingState.built ||
        b.owner === this.playerId
      )
        continue;
      const rule = buildingDef(b.type).garrison;
      if (!rule || !b.garrison) continue;
      const bx = b.x + b.w / 2;
      const by = b.y + b.h / 2;
      if (!this.#vision.canSee(bx, by)) continue;
      if (Math.abs(bx - cx) + Math.abs(by - cy) > DEFENDER_RADIUS) continue;
      if (b.garrisonKind === rule.levy.unit) {
        // Villagers with stones still hold ground, and a captain who reads
        // a levied tower as an empty one marches under a wall that is
        // hitting him. Priced at what the rock is worth beside a weapon.
        const {class: cls, damage, cooldownTicks} = rule.levy;
        addGarrison(
          seen,
          cls,
          b.garrison,
          damageEquivalent(cls, damage, cooldownTicks),
          b.hp,
        );
      } else {
        const cls = UNIT_DEFS[rule.unit].combat?.class;
        if (cls) addGarrison(seen, cls, b.garrison, rule.damageMult, b.hp);
      }
    }
    if (seen.hp > 0) return seen;

    const pic = this.#intel.get(target.owner);
    if (
      !pic ||
      pic.seenTick < 0 ||
      world.tick - pic.seenTick > this.#intelTrust
    )
      return null;
    const {heavy, light, ranged} = rosterMuster(pic).counts;
    if (heavy + light + ranged === 0) return null;
    return {
      heavy,
      light,
      ranged,
      // Counts only — a scout cannot read armour research, so base hp it is.
      hp:
        heavy * classHp(UnitClass.heavy) +
        light * classHp(UnitClass.light) +
        ranged * classHp(UnitClass.ranged),
    };
  }

  #warOn(id: WarBehaviorId): boolean {
    return this.#warBehaviors.has(id);
  }

  /** A party as a Force, for the odds arithmetic. Live hp: armour research
   * and old wounds both count, exactly as the march gate counts them. */
  #forceOf(units: readonly Unit[]): Force {
    const f: Force = {heavy: 0, light: 0, ranged: 0, hp: 0};
    for (const u of units) {
      const cls = UNIT_DEFS[u.kind].combat?.class;
      if (cls === undefined) continue;
      tallyClass(f, cls);
      f.hp += u.hp;
    }
    return f;
  }

  /**
   * The rival most recently at our gates in force, or -1 — who a sortie
   * avenges. Reads the clock #observeRivals stamps: a raid is `minSighting`
   * of them at once inside the gate radius, and the memory of it holds for
   * AI_WAR.grudgeFor. Raid an AI and its next sortie comes back at YOU.
   */
  #grudge(world: World): Owner {
    if (!this.#warOn(WarBehaviorIdNs.grudge)) return -1;
    let best: Owner = -1;
    let bestTick = -1;
    for (const [owner, pic] of this.#intel) {
      if (pic.lastRaidTick < 0) continue;
      if (world.tick - pic.lastRaidTick > AI_WAR.grudgeFor) continue;
      if (!world.players[owner]?.alive) continue;
      if (
        pic.lastRaidTick > bestTick ||
        (pic.lastRaidTick === bestTick && owner < best)
      ) {
        bestTick = pic.lastRaidTick;
        best = owner;
      }
    }
    return best;
  }

  /**
   * Settle the standing sortie's fate: home when the target has fallen
   * (a strike), and home when the party has bled to half, outstayed its
   * welcome, or reads the yard as a rout (a withdrawal). The pull-back is
   * a PLAIN move — flee without reengaging, the same promise the launch's
   * attack:'half' made on the way out. A party wiped to the last man
   * simply ends; there is nobody left to order.
   *
   * Home too when the target's OWNER has fallen while the party was
   * walking. `pickHarassTarget` will not choose a dead seat's farm, but a
   * sortie launched at a living one and overtaken by somebody else's
   * assault would otherwise go on and burn a shed in a village that is
   * already out of the game. Counted as a strike: the errand is over
   * because the thing it was aimed at stopped mattering, which is the
   * same ending as the target falling and not a party that broke.
   */
  #manageSortie(
    world: World,
    commands: SimCommand[],
    baseX: number,
    baseY: number,
  ): void {
    const st = this.#sortie;
    if (!st) return;
    const alive: Unit[] = [];
    for (const id of st.ids) {
      const u = world.units.get(id);
      if (u && !u.dead) alive.push(u);
    }
    if (alive.length === 0) {
      this.#sortie = null;
      return;
    }
    const maxAge = this.#tiered.harass?.maxAge ?? 800;
    const target = world.buildings.get(st.targetId);
    const struck =
      !target || target.dead || !world.players[target.owner]?.alive;
    let breaking = false;
    if (!struck) {
      let hpNow = 0;
      for (const u of alive) hpNow += u.hp;
      if (hpNow * 2 < st.sentHp || world.tick - st.since > maxAge) {
        breaking = true;
      } else {
        const defenders = this.#defendersAt(world, target);
        breaking =
          defenders !== null &&
          !shouldCommit(this.#forceOf(alive), defenders, AI_WAR.sortieBreak);
      }
    }
    if (!struck && !breaking) return;
    commands.push({
      kind: CommandKind.moveUnits,
      unitIds: alive.map(u => u.id),
      x: baseX,
      y: baseY + 4,
    });
    if (struck) this.#sortieStrikes++;
    else this.#sortieWithdrawals++;
    this.#sortie = null;
  }

  /**
   * Send a small party at a rival's economy while the muster builds — the
   * harassment that makes a personality legible through fog long before
   * the one big march. Only from the not-mustered beat, so it can never
   * fight the all-in; only idle hands, so it never strips a wall or the
   * scout; and never the whole army — at least one soldier stays, and the
   * muster bar above this window is the real reserve (a party this rule
   * spends is a party the bar makes the barracks replace).
   */
  #launchSortie(
    world: World,
    army: Unit[],
    commands: SimCommand[],
    baseX: number,
    baseY: number,
    spokenFor: Set<EntityId>,
  ): void {
    if (!this.#warOn(WarBehaviorIdNs.harassSortie)) return;
    const cfg = this.#tiered.harass;
    if (!cfg || this.#sortie) return;
    if (world.tick - this.#lastSortieTick <= cfg.cooldown) return;
    if (army.length <= cfg.size) return;
    const target = pickHarassTarget(
      world,
      this.#vision,
      this.playerId,
      baseX,
      baseY,
      this.#grudge(world),
    );
    if (!target) return;
    const cx = target.x + target.w / 2;
    const cy = target.y + target.h / 2;
    const party = army
      .filter(
        u =>
          u.task.t === UnitTaskKind.idle &&
          u.id !== this.#scoutId &&
          !spokenFor.has(u.id),
      )
      .sort(
        (a, z) =>
          Math.abs(a.x - cx) +
            Math.abs(a.y - cy) -
            (Math.abs(z.x - cx) + Math.abs(z.y - cy)) || a.id - z.id,
      )
      .slice(0, cfg.size);
    if (party.length < cfg.size) return;
    // The withdrawal's own gate, read at the door. #manageSortie breaks a
    // party the beat the defenders' odds say rout, so a launch that fails
    // that reading today is a twenty-tick walk out the gate and back —
    // and with the cooldown spent on it, a seat facing a garrisoned rival
    // did exactly that on every harass clock for a whole match. Launching
    // into ignorance is unchanged: no defenders seen means go, the same
    // generosity the march gate (#oddsSay) extends to the dark.
    const defenders = this.#defendersAt(world, target);
    if (
      defenders !== null &&
      !shouldCommit(this.#forceOf(party), defenders, AI_WAR.sortieBreak)
    )
      return;
    commands.push({
      kind: CommandKind.moveUnits,
      unitIds: party.map(u => u.id),
      attack: 'half',
      x: Math.floor(cx),
      y: Math.floor(cy),
    });
    let sentHp = 0;
    for (const u of party) {
      sentHp += u.hp;
      spokenFor.add(u.id);
    }
    this.#sortie = {
      ids: party.map(u => u.id),
      targetId: target.id,
      since: world.tick,
      sentHp,
    };
    this.#lastSortieTick = world.tick;
    this.#sorties++;
  }

  /**
   * A raided outpost calls its defenders. The homeGuard already answers
   * for the castle; this is for the buildings past its reach — the gold
   * mine in the middle of the map most of all — which used to burn while
   * the army stood in the yard watching. One call per emergency
   * (AI_WAR.outpostCooldown), never during a march, and never the last
   * men at home.
   */
  /**
   * Pull the wounded out of the line — the cheaper half of micro, and the
   * half this sim pays best for.
   *
   * `strikeUnit` reads the attacker's PRINTED damage and never his
   * remaining health, and nothing heals a soldier. So a man at a sliver
   * was contributing everything a fresh man contributes right up to the
   * blow that ends him, and a man pulled out keeps that for the next
   * fight. What it costs is the line he leaves, immediately — which is why
   * the threshold sits low (AI_WAR.woundedBelow) and why this is measured
   * rather than assumed.
   *
   * A plain move order is the disengage: combatSystem drops the target of
   * anything on one before it looks at targets at all.
   */
  #withdrawWounded(
    world: World,
    army: Unit[],
    commands: SimCommand[],
    baseX: number,
    baseY: number,
    spokenFor: Set<EntityId>,
  ): void {
    if (!this.#micro || !this.#warOn(WarBehaviorIdNs.withdrawWounded)) return;
    const hurt: EntityId[] = [];
    for (const u of army) {
      if (spokenFor.has(u.id)) continue;
      // Only men actually in a fight: a unit with no target is not losing
      // blood this beat, and ordering it about would only break whatever
      // the rest of the brain had planned for it.
      if (u.targetId === undefined) continue;
      if (u.hp >= UNIT_DEFS[u.kind].hp * AI_WAR.woundedBelow) continue;
      hurt.push(u.id);
    }
    if (hurt.length === 0) return;
    // Never the whole line: a squad that all steps back at once has not
    // withdrawn its wounded, it has fled, and the fight it leaves is one
    // the survivors were still winning.
    if (hurt.length * 2 > army.length) return;
    for (const id of hurt) spokenFor.add(id);
    // One step toward home, not home itself. The step is what leaves the
    // acquire radius; the walk home would take him out of the war.
    const first = world.units.get(hurt[0]!);
    if (!first) return;
    const dx = baseX - first.x;
    const dy = baseY - first.y;
    const len = Math.max(1, exactDist(dx, dy));
    commands.push({
      kind: CommandKind.moveUnits,
      unitIds: hurt,
      // Clamped: a step back from a fight near an edge would otherwise
      // name ground the map does not have.
      x: clamp(
        Math.round(first.x + (dx / len) * AI_WAR.withdrawStep),
        0,
        world.map.size - 1,
      ),
      y: clamp(
        Math.round(first.y + (dy / len) * AI_WAR.withdrawStep),
        0,
        world.map.size - 1,
      ),
    });
    this.#withdrawn += hurt.length;
  }

  /**
   * Focus fire — archers only, on the enemy nearest to dying that they can
   * already hit, and never a step taken for it.
   *
   * Every clause there is load-bearing, and the first cut of this verb had
   * none of them. It focused the whole squad and let them walk to the
   * target, which measured WORSE than no micro at all (60.8% to 57.7%
   * against `normal`, on both seed ranges). The reason is what a melee
   * line is: a spearman is already hitting the man in front of him, and
   * an order naming someone else takes him off that fight to walk — so
   * "concentrate the damage" bought a hole in the line and spent the
   * damage it was concentrating.
   *
   * A bow has the one property that makes the choice free: it can pick
   * WHO to shoot without moving, because everything inside its range is
   * equally reachable. So the verb is archers, choosing among what is
   * already in reach, and the choice is the wounded one — flat damage
   * means a man at a sliver still hits full force, so finishing him
   * removes a whole bow from the other side where spreading the volley
   * removes none.
   *
   * And it does not follow. A target that walks out of range is left to
   * the sim, which re-acquires; chasing a fleeing man is how archers end
   * up in front of the line they were shooting over.
   */
  #focusFire(
    world: World,
    army: Unit[],
    commands: SimCommand[],
    spokenFor: Set<EntityId>,
  ): void {
    if (!this.#micro || !this.#warOn(WarBehaviorIdNs.focusFire)) return;
    const archers: Unit[] = [];
    for (const u of army) {
      if (spokenFor.has(u.id)) continue;
      const c = UNIT_DEFS[u.kind].combat;
      // The sim's own test for a shooter (systems/combat.ts kiting).
      if (c && c.range > MELEE_REACH) archers.push(u);
    }
    if (archers.length < AI_WAR.focusMin) return;

    // Who can hit whom, right now. Nothing outside a bow's range is a
    // candidate, which is what keeps this from ever becoming an order to
    // walk somewhere.
    const shooters = new Map<EntityId, Unit[]>();
    for (const u of archers) {
      const range = UNIT_DEFS[u.kind].combat!.range;
      for (const other of world.units.values()) {
        if (other.dead || other.owner === this.playerId) continue;
        if (!UNIT_DEFS[other.kind].combat) continue;
        if (exactDist(other.x - u.x, other.y - u.y) > range) continue;
        const list = shooters.get(other.id);
        if (list) list.push(u);
        else shooters.set(other.id, [u]);
      }
    }

    // The nearest to dying that enough bows can reach. Ties by id, so two
    // hosts reading the same field choose the same man.
    let best: Unit | undefined;
    let bestOn: Unit[] = [];
    for (const [id, on] of shooters) {
      if (on.length < AI_WAR.focusMin) continue;
      const t = world.units.get(id);
      if (!t) continue;
      if (!best || t.hp < best.hp || (t.hp === best.hp && t.id < best.id)) {
        best = t;
        bestOn = on;
      }
    }
    if (!best) return;

    // Everyone already on him is an order nobody needs.
    const switching = bestOn.filter(u => u.targetId !== best.id);
    if (switching.length === 0) return;
    for (const u of switching) spokenFor.add(u.id);
    commands.push({
      kind: CommandKind.focusTarget,
      unitIds: switching.map(u => u.id),
      targetId: best.id,
    });
    this.#focused++;
  }

  #defendOutposts(
    world: World,
    mine: readonly Building[],
    army: Unit[],
    commands: SimCommand[],
    baseX: number,
    baseY: number,
    spokenFor: Set<EntityId>,
  ): void {
    if (!this.#warOn(WarBehaviorIdNs.defendOutpost)) return;
    if (this.#attacking) return; // the march outranks a shed
    if (world.tick - this.#lastOutpostTick <= AI_WAR.outpostCooldown) return;
    if (army.length <= SWEEP_GARRISON) return;
    for (const b of mine) {
      const bx = b.x + b.w / 2;
      const by = b.y + b.h / 2;
      if (Math.abs(bx - baseX) + Math.abs(by - baseY) <= AI_WAR.outpostRange)
        continue;
      if (
        !hostileNear(
          world,
          this.#vision,
          this.playerId,
          bx,
          by,
          AI_WAR.outpostAlarm,
        )
      )
        continue;
      // Already answered: soldiers standing close are its guard, and a
      // second call before the first arrives would drain the yard.
      let guards = 0;
      for (const u of army) {
        if (Math.abs(u.x - bx) + Math.abs(u.y - by) <= DEFENDER_RADIUS)
          guards++;
      }
      if (guards >= 2) continue;
      const party = army
        .filter(
          u =>
            u.task.t === UnitTaskKind.idle &&
            u.id !== this.#scoutId &&
            !spokenFor.has(u.id) &&
            !this.#sortie?.ids.includes(u.id),
        )
        .sort(
          (a, z) =>
            Math.abs(a.x - bx) +
              Math.abs(a.y - by) -
              (Math.abs(z.x - bx) + Math.abs(z.y - by)) || a.id - z.id,
        )
        .slice(0, AI_WAR.outpostParty);
      if (party.length === 0) return;
      commands.push({
        kind: CommandKind.moveUnits,
        unitIds: party.map(u => u.id),
        attack: true,
        x: Math.floor(bx),
        y: Math.floor(by),
      });
      for (const u of party) spokenFor.add(u.id);
      this.#lastOutpostTick = world.tick;
      this.#outpostDefenses++;
      return; // one call per beat
    }
  }

  /**
   * Every soldier this seat still has, wherever he is standing: the
   * fighting men on the map, plus the ones inside its own towers, who are
   * a garrison COUNT rather than units (staffing.ts consumes the man the
   * way the barracks consumes a recruit) and so appear in no unit scan at
   * all. The villager levy is not counted — stones are what a tower throws
   * when it has no soldier, which is the case this number exists to find.
   *
   * Not `army`: that pool is what the march may spend, and it leaves out
   * the men #manTowers claimed for a wall this beat. A soldier walking up
   * to a tower is still a soldier the seat has, and reading him as gone
   * would call the war lost with the archers still shooting.
   */
  #soldiersLeft(world: World, mine: readonly Building[]): number {
    let n = this.#armyCount(world);
    for (const b of mine) {
      if (b.dead || b.state !== BuildingState.built || !b.garrison) continue;
      const rule = BUILDING_DEFS[b.type].garrison;
      if (!rule || b.garrisonKind === rule.levy.unit) continue;
      n += b.garrison;
    }
    return n;
  }

  /**
   * The last stand (`lastStand`): when the war is lost, the village fights.
   *
   * Everything this seat has to fight with is gone — no soldier standing,
   * no roof left that could train one — and an enemy is at the storehouse,
   * which is the building the seat is eliminated by losing. There is no
   * order left that improves its position: the army it would rally is
   * dead, the barracks it would muster from is rubble, and the ten minutes
   * it would take to rebuild either are ten minutes it does not have. So
   * it spends the only thing it still owns. The villagers go in with their
   * knives (defs/units.ts MILITIA), which is about a fifth of a raider's
   * output each: four of them for one dead bandit and seven for one dead
   * knight, and the stand fires on any armed enemy at the door. A bad
   * trade at either price, and the only one on the table.
   *
   * Deliberately narrow, because the cost of a false positive is the whole
   * economy: every gate below has to hold at once, and the moment one stops
   * holding the stand is over and the survivors go back to work (staffing
   * re-posts an idle serf like any other). It is not a defensive verb — the
   * homeGuard rally is, and it runs long before this can — it is what
   * happens when the defensive verbs have nobody left to call.
   *
   * Not tier-gated. Every other reactive verb that is, is a SKILL a better
   * seat has (micro, remembering a wipe, flanking a tower); dying badly is
   * not a skill, and an easy seat's villagers are as entitled to it.
   *
   * What it measures, on ten seeds of steward-vs-warlord with bandits:
   * it fires in seven of them, always on the seat that goes on to lose,
   * once or twice a match (the gates lapse when the raiders are killed or
   * wander off, and hold again when the next wave arrives). Ablated
   * against itself over the same ten, the winner is the same seat in all
   * ten — what changes is how long the end takes, usually shortening it,
   * because villagers fed to knights are villagers not hauling. That is
   * the bargain this verb is: it buys drama with a losing seat's last
   * minutes and never with a win.
   *
   * The mob is re-aimed at the nearest enemy every beat, but only the men
   * not already charging are re-ordered: a fresh attack-move on a villager
   * mid-swing would drop the fight he is in and re-path him. Villagers
   * whose charge ended — they arrived, or what they were sent at died —
   * are idle again, and the next beat sends them at whoever is nearest
   * now. Workers included, pulled off their posts by the order itself
   * (tick.ts orderMove unbinds them): a seat about to be eliminated has no
   * use for a mill.
   */
  #lastStand(
    world: World,
    mine: readonly Building[],
    commands: SimCommand[],
    baseX: number,
    baseY: number,
  ): void {
    // Who is at the gates, and who the mob is aimed at: one scan, because
    // they are the same question. The nearest enemy FIGHTER inside the
    // stand's radius that this seat can see — `fightOf`, not `combat`, so
    // an enemy village sent in under an A order counts. That is not a
    // hypothetical now: the same change that gave this seat a knife gave
    // one to the rival's serfs, and a gate reading soldiers only would
    // watch a mob of villagers take the storehouse without ever calling
    // the stand. (The army-strength arithmetic elsewhere is untouched and
    // still counts soldiers: a villager is not a soldier, he is only,
    // here, a man who is attacking.)
    //
    // Nearest rather than weakest: a villager's reach is one tile and his
    // acquire radius four, so anything further than the man in front of
    // him is a distinction he cannot act on.
    let mark: Unit | undefined;
    if (this.#warOn(WarBehaviorIdNs.lastStand)) {
      let best = Infinity;
      for (const u of world.units.values()) {
        if (u.dead || u.owner === this.playerId) continue;
        if (fightOf(u) === undefined) continue;
        if (!this.#vision.canSee(u.x, u.y)) continue;
        const d = Math.abs(u.x - baseX) + Math.abs(u.y - baseY);
        if (d > AI_WAR.standRadius) continue;
        if (d < best || (d === best && (!mark || u.id < mark.id))) {
          best = d;
          mark = u;
        }
      }
    }
    const lost =
      mark !== undefined &&
      // Nobody left to fight with...
      this.#soldiersLeft(world, mine) === 0 &&
      // ...and nothing left to make one with. A standing roof that trains
      // soldiers is a way back, however slow, and a seat with a way back
      // is not out of options — it is merely losing.
      !mine.some(
        b =>
          b.state === BuildingState.built &&
          BUILDING_DEFS[b.type].trains?.some(o => MILITARY.has(o.unit)),
      );
    if (!lost || !mark) {
      this.#standing = false;
      return;
    }
    const at = mark;
    // Who is left. Everyone who can hold a knife — see canTakeUpArms; the
    // tower levy is a garrison count rather than units, so nobody standing
    // a wall is in here to be walked off it.
    const mob = [...world.units.values()].filter(
      u => !u.dead && u.owner === this.playerId && canTakeUpArms(u),
    );
    if (mob.length < AI_WAR.standMin) {
      this.#standing = false;
      return;
    }
    if (!this.#standing) {
      this.#standing = true;
      this.#lastStands++;
    }
    const charging = mob.filter(
      u =>
        u.task.t !== UnitTaskKind.attackMove && u.task.t !== UnitTaskKind.raid,
    );
    if (charging.length === 0) return;
    commands.push({
      kind: CommandKind.moveUnits,
      unitIds: charging.map(u => u.id),
      attack: true,
      x: Math.floor(at.x),
      y: Math.floor(at.y),
    });
  }

  /**
   * The next leg of the all-in march: straight at the castle, or — for a
   * seat that flanks (`flankMarch`, Difficulty.flanksTowers) with a known
   * tower on the shortest road — the next waypoint of a road that keeps
   * out of the towers' reach where the ground allows (`#planLeg`).
   */
  #orderMarch(
    world: World,
    army: Unit[],
    target: Building,
    commands: SimCommand[],
  ): void {
    const leg =
      this.#flanksTowers && this.#warOn(WarBehaviorIdNs.flankMarch)
        ? this.#planLeg(world, army, target)
        : -1;
    if (leg >= 0) {
      if (this.#marchLeg < 0) this.#flanked++;
      this.#marchLeg = leg;
      const size = world.map.size;
      commands.push({
        kind: CommandKind.moveUnits,
        unitIds: army.map(u => u.id),
        x: tileX(leg, size),
        y: tileY(leg, size),
      });
      return;
    }
    this.#marchLeg = -1;
    this.#marchStraight(world, army, target, commands);
  }

  /**
   * The last leg, straight at the target: an assault on the storehouse —
   * or, for a seat that clears the yard first (`clearYard`), an
   * attack-move to the doorstep its garrison stands on, with the raze
   * left to `#clearYard` once nobody holds that ground.
   */
  #marchStraight(
    world: World,
    army: Unit[],
    target: Building,
    commands: SimCommand[],
  ): void {
    if (this.#clearing(target)) {
      commands.push(this.#toTheYard(world, army, target));
      return;
    }
    commands.push({
      kind: CommandKind.moveUnits,
      unitIds: army.map(u => u.id),
      x: target.x + 1,
      y: target.y + 1,
    });
  }

  /**
   * Is this a march that clears the yard before it razes the storehouse
   * (`clearYard`, Difficulty.clearsYard)?
   *
   * The march used to be an assault on the storehouse and nothing else,
   * and an assault is a promise the sim keeps to the letter: a man sent at
   * a building swings at the building, and turns on a defender only when
   * one is physically standing in his way (combat.ts fightTheWall) —
   * retaliation hands a target only to a man who has none. So the column
   * walked in through the garrison's arrows and stood at the wall taking
   * them, and the archers in it spent their bows on masonry while the
   * archers on the other side spent theirs on the men. Defending was worth
   * far more than marching for exactly that reason: across a valley of
   * equal seats the side that marched first lost, and the side that held
   * its yard walked out after the survivors and won.
   *
   * A player does not attack that way; he attack-moves in, kills whoever
   * stands in the yard, and then burns the building. That is all this is,
   * and it uses nothing a player does not have — the attack-move order,
   * and the seat's own eyes on the yard (`#yardHeld`).
   *
   * Rival castles only. A bandit camp's guards hold their post
   * (combat.ts GUARD_LEASH) and the assault already fights through them
   * on the wall rule, and no tier measurement watches a camp.
   */
  #clearing(target: Building): boolean {
    return (
      this.#clearsYard &&
      this.#warOn(WarBehaviorIdNs.clearYard) &&
      isPlayerOwner(target.owner)
    );
  }

  /** An attack-move to the doorstep the target's garrison stands on. */
  #toTheYard(
    world: World,
    units: readonly Unit[],
    target: Building,
  ): SimCommand {
    const size = world.map.size;
    const door = doorstepOf(size, target);
    return {
      kind: CommandKind.moveUnits,
      unitIds: units.map(u => u.id),
      attack: true,
      x: tileX(door, size),
      y: tileY(door, size),
    };
  }

  /**
   * Does somebody hold the target's yard — a real force of fighters, of
   * anyone's but ours, standing within DEFENDER_RADIUS of it where this
   * seat can see them?
   *
   * A real force is `minSighting` of them, the seat's own line between an
   * army and an anecdote, and not one man. The case that drew it: two
   * seats marching on each other at once, both columns at the other's
   * storehouse and one rival spearman left at home. Turning the whole
   * column on him handed the rival's raid the race for the other wall.
   *
   * `fightOf`, not `combat`, for the reason the last stand gives it: a
   * village sent in under an attack order is somebody holding the yard.
   */
  #yardHeld(world: World, target: Building): boolean {
    const cx = target.x + target.w / 2;
    const cy = target.y + target.h / 2;
    let seen = 0;
    for (const u of world.units.values()) {
      if (u.dead || u.owner === this.playerId) continue;
      if (fightOf(u) === undefined) continue;
      if (Math.abs(u.x - cx) + Math.abs(u.y - cy) > DEFENDER_RADIUS) continue;
      if (!this.#vision.canSee(u.x, u.y)) continue;
      if (++seen >= this.#minSighting) return true;
    }
    return false;
  }

  /**
   * Each beat of a march that clears the yard, once it is past its last
   * flanking leg: while somebody holds the yard, men swinging at the
   * storehouse are turned on them; once nobody does, the men in the yard
   * are turned on the storehouse.
   *
   * Only those whose orders disagree with the yard are re-ordered — a
   * fresh order on a man already doing the right thing re-plans his walk
   * and drops his swing. And never a man on a plain move: under this march
   * that is micro stepping a wounded man out of the line
   * (`#withdrawWounded`), and sending him at the wall again undoes the
   * step on the beat it was taken. He goes idle a step later and is
   * picked up then. Men still walking in are left to the attack-move: an
   * assault ordered from across the valley is the walk under the arrows
   * this verb exists to stop.
   */
  #clearYard(world: World, army: Unit[], commands: SimCommand[]): void {
    if (!this.#attacking || this.#marchLeg >= 0) return;
    const target = world.buildings.get(this.#marchTargetId);
    if (!target || target.dead || !this.#clearing(target)) return;
    const onMarch = new Set(this.#marchParty);
    const column = army.filter(u => onMarch.has(u.id));
    if (column.length === 0) return;
    if (this.#yardHeld(world, target)) {
      const walling = column.filter(u => u.task.t === UnitTaskKind.raid);
      if (walling.length === 0) return;
      commands.push(this.#toTheYard(world, walling, target));
      this.#yardFights++;
      return;
    }
    const cx = target.x + target.w / 2;
    const cy = target.y + target.h / 2;
    const free = column.filter(
      u =>
        !(u.task.t === UnitTaskKind.raid && u.task.buildingId === target.id) &&
        u.task.t !== UnitTaskKind.move &&
        Math.abs(u.x - cx) + Math.abs(u.y - cy) <= DEFENDER_RADIUS,
    );
    if (free.length === 0) return;
    commands.push({
      kind: CommandKind.moveUnits,
      unitIds: free.map(u => u.id),
      x: target.x + 1,
      y: target.y + 1,
    });
  }

  /**
   * Walk the flanking march leg by leg: once the column's middle stands at
   * the waypoint (AI_WAR.flankArrive), or the whole column has stopped
   * walking, the next leg is planned from where it stands. A column that
   * stopped short of its waypoint has found the way shut, and marches
   * straight at the castle rather than being ordered at the same wall
   * every beat.
   *
   * The COLUMN, not the roster: `#marchParty` is who walked out, and the
   * barracks does not stop while they are away. Ordering the whole army
   * down the next leg swept the yard's fresh recruits out with it — men
   * the retreat rule and the wipe lesson then read as never having
   * marched, so a rout turned the survivors home and left the recruits
   * walking on at the garrison alone. It also read the legs wrong on the
   * way there: soldiers standing at the storehouse drag the middle back
   * home, so "the middle stands at the waypoint" stopped being true of
   * anybody, and the flank collapsed into a straight march at the wall.
   */
  #followMarch(world: World, army: Unit[], commands: SimCommand[]): void {
    if (!this.#attacking || this.#marchLeg < 0 || army.length === 0) return;
    const onMarch = new Set(this.#marchParty);
    const column = army.filter(u => onMarch.has(u.id));
    if (column.length === 0) return;
    const target = world.buildings.get(this.#marchTargetId);
    if (!target || target.dead) {
      this.#marchLeg = -1;
      return;
    }
    const size = world.map.size;
    const lx = tileX(this.#marchLeg, size) + 0.5;
    const ly = tileY(this.#marchLeg, size) + 0.5;
    let cx = 0;
    let cy = 0;
    for (const u of column) {
      cx += u.x;
      cy += u.y;
    }
    cx /= column.length;
    cy /= column.length;
    const near = Math.abs(cx - lx) + Math.abs(cy - ly) <= AI_WAR.flankArrive;
    const halted = column.every(u => u.task.t === UnitTaskKind.idle);
    if (!near && !halted) return;
    if (near) {
      this.#orderMarch(world, column, target, commands);
      return;
    }
    this.#marchLeg = -1;
    this.#marchStraight(world, column, target, commands);
  }

  /**
   * Plan the flanking march's next waypoint, as a tile index, or -1 for
   * "straight at the castle": no known tower stands on the shortest road,
   * the ground allows no road at all, or what is left of the planned one
   * is short enough to walk in a piece.
   *
   * The road is the cheapest one from the army's middle to the castle's
   * door over the walkable map, a step inside a known enemy tower's reach
   * costing AI_WAR.flankDanger more than a step outside it (`#dangerOf`).
   * Only where that road differs from the shortest is there anything to
   * walk around; where it does, the waypoint is laid AI_WAR.flankLeg tiles
   * down it, and the castle itself once the rest is under two legs.
   *
   * Towers count when the seat has laid eyes on them (explored ground),
   * built or not manned: an empty tower calls its levy up the moment a
   * hostile is in sight of it, and reading it as harmless marches under it.
   */
  #planLeg(world: World, army: Unit[], target: Building): number {
    const danger = this.#dangerOf(world);
    if (!danger) return -1;
    let cx = 0;
    let cy = 0;
    for (const u of army) {
      cx += u.x;
      cy += u.y;
    }
    const start = nearestWalkable(
      world.map,
      Math.floor(cx / army.length),
      Math.floor(cy / army.length),
    );
    if (start < 0) return -1;
    const direct = cheapestRoad(world.map, start, target, null);
    if (!direct) return -1;
    if (!direct.some(i => danger[i] === 1)) return -1; // nothing to go round
    const road = cheapestRoad(world.map, start, target, danger);
    if (!road) return -1;
    // The same road with the arrows priced in is a road with nothing to go
    // round — the danger is unavoidable, or the detour not worth its
    // length — and a march that walks it in legs is straight with extra
    // orders, counted as a flank it never made.
    if (road.length === direct.length && road.every((i, k) => i === direct[k]))
      return -1;
    if (road.length <= AI_WAR.flankLeg * 2) return -1;
    return road[AI_WAR.flankLeg]!;
  }

  /**
   * Every tile a known enemy tower can reach, as a grid of ones, or null
   * when the seat knows of no tower at all — the cheap answer for the
   * marches that have nothing to go round.
   */
  #dangerOf(world: World): Uint8Array | null {
    const size = world.map.size;
    let grid: Uint8Array | null = null;
    for (const b of world.buildings.values()) {
      if (b.dead || b.owner === this.playerId) continue;
      if (b.state !== BuildingState.built) continue;
      const rule = buildingDef(b.type).garrison;
      if (!rule) continue;
      if (!this.#vision.hasExplored(b.x + b.w / 2, b.y + b.h / 2)) continue;
      const combat = UNIT_DEFS[rule.unit].combat;
      if (!combat) continue;
      const reach = combat.range + rule.rangeBonus + AI_WAR.flankMargin;
      grid ??= new Uint8Array(tileCount(size));
      const r = Math.ceil(reach);
      for (let ty = b.y - r; ty < b.y + b.h + r; ty++) {
        for (let tx = b.x - r; tx < b.x + b.w + r; tx++) {
          if (!inBounds(tx, ty, size)) continue;
          // Tile center to the footprint, the way the tower's own acquire
          // measures a unit standing on it.
          const px = Math.max(b.x, Math.min(tx + 0.5, b.x + b.w));
          const py = Math.max(b.y, Math.min(ty + 0.5, b.y + b.h));
          const dx = tx + 0.5 - px;
          const dy = ty + 0.5 - py;
          if (dx * dx + dy * dy <= reach * reach)
            grid[tileIdx(tx, ty, size)] = 1;
        }
      }
    }
    return grid;
  }

  /**
   * Learn from a march that was wiped out: the army marched, every man of
   * it is dead, and the castle it marched on still stands. What is
   * remembered is the number that was not enough (`#wiped`), read back by
   * `#wipedBarFor`. A march the retreat rule brought home is not a wipe —
   * the survivors are the lesson there — and neither is one whose target
   * fell, whatever it cost.
   *
   * "Every man of it" means the party that walked, which is what
   * `#marchParty` is for. Read off the whole roster, as this used to be,
   * the lesson was unlearnable by anything with a working barracks: one
   * recruit finishing at home kept the count off zero and the march that
   * had just lost every man in the field filed nothing.
   *
   * Normal and hard (Difficulty.remembersWipes), and a war behaviour so
   * the lab can ablate it. Easy plays the pre-lesson brain exactly: the
   * clamp lowers the bar to what stands, and what stands marches.
   */
  #noteWipe(world: World): void {
    if (!this.#attacking || this.#marchedCount === 0) return;
    if (this.#marchSurvivors(world).length > 0) return;
    const target = world.buildings.get(this.#marchTargetId);
    const stands = target !== undefined && !target.dead;
    if (
      stands &&
      this.#remembersWipes &&
      this.#warOn(WarBehaviorIdNs.wipedMarch)
    ) {
      this.#wiped = {targetId: this.#marchTargetId, sent: this.#marchedCount};
      this.#wipes++;
    }
    // The march is over either way: nobody is left to be on it.
    this.#attacking = false;
    this.#marchedCount = 0;
    this.#marchParty = [];
  }

  /** Who is still standing of the party that marched — the march itself,
   * with the yard's recruits left out of it. */
  #marchSurvivors(world: World): Unit[] {
    const alive: Unit[] = [];
    for (const id of this.#marchParty) {
      const u = world.units.get(id);
      if (u && !u.dead) alive.push(u);
    }
    return alive;
  }

  /** The muster the wiped march's lesson asks for against this target, or
   * zero where there is no lesson (AI_WAR.wipeLesson). */
  #wipedBarFor(target: Building): number {
    if (!this.#wiped || this.#wiped.targetId !== target.id) return 0;
    return this.#wiped.sent + AI_WAR.wipeLesson;
  }

  /**
   * The losing march turns home — for the personalities that retreat.
   * Under half the strength it left with, against a garrison the odds
   * read as a rout (AI_WAR.retreatBreak), the army walks — a plain move,
   * so it does not die fighting backwards — and the attack cooldown
   * restarts so the survivors regroup instead of instantly re-marching.
   * The warlord and the fletcher never take this branch, and that refusal
   * is as much their character as the retreat is the steward's.
   *
   * "Half the strength it left with" is measured on the party that left
   * (`#marchParty`), for the reason the wipe lesson is: the barracks does
   * not stop while the column is away, and reading the whole roster let
   * men standing in the home yard vote on a rout they were nowhere near.
   * Three of six dead is a broken march whether or not a fresh spearman
   * happened to finish that minute — and it is the men in the field, not
   * the ones at home, who are then ordered out of it.
   */
  #retreatIfRouted(
    world: World,
    commands: SimCommand[],
    baseX: number,
    baseY: number,
  ): boolean {
    if (!this.#warOn(WarBehaviorIdNs.retreatMarch)) return false;
    if (!this.#tiered.retreats || !this.#attacking) return false;
    const party = this.#marchSurvivors(world);
    if (party.length === 0 || this.#marchedCount === 0) return false;
    if (party.length * 2 >= this.#marchedCount) return false;
    const target = world.buildings.get(this.#marchTargetId);
    if (!target || target.dead) return false; // the target fell: that is a win
    const defenders = this.#defendersAt(world, target);
    if (!defenders) return false;
    if (shouldCommit(this.#forceOf(party), defenders, AI_WAR.retreatBreak))
      return false;
    commands.push({
      kind: CommandKind.moveUnits,
      unitIds: party.map(u => u.id),
      x: baseX,
      y: baseY + 4,
    });
    this.#attacking = false;
    this.#marchParty = [];
    this.#lastAttackTick = world.tick;
    this.#armyGrewTick = world.tick;
    this.#marchRetreats++;
    return true;
  }

  /**
   * Passive intelligence: every rival fighter standing in lit ground this
   * beat is a data point, and they accumulate.
   *
   * Each man seen goes on his owner's roster under his own id, so two looks
   * at two different patrols add up instead of overwriting each other, and
   * entries age out with the trust window (see RivalPicture for why the
   * fallen are not struck off sooner).
   *
   * Also where the branchable facts get stamped: when their first soldier
   * appeared at all, when one of them first reached our gates, and what
   * their village looked like at minute five. Those three are the shape of
   * an opening, and an opening is what an archetype is (src/ai/archetype.ts).
   *
   * `baseX/baseY` are the castle, or -1 when this seat has none — a seat one
   * tick from elimination still watches, it just cannot say whether anything
   * is at a gate it no longer owns.
   */
  #observeRivals(world: World, baseX: number, baseY: number): void {
    const tick = world.tick;
    const atGate = new Map<Owner, number>();
    for (const u of world.units.values()) {
      if (u.owner === this.playerId || !isPlayerOwner(u.owner)) continue;
      const cls = UNIT_DEFS[u.kind].combat?.class;
      if (!cls) continue;
      if (!this.#vision.canSee(u.x, u.y)) continue;
      if (u.dead) continue; // a corpse is not a garrison
      const pic = this.#pictureOf(u.owner);
      pic.roster.set(u.id, {tick, cls});
      pic.seenTick = tick;
      if (pic.firstSoldierTick < 0) pic.firstSoldierTick = tick;
      if (
        baseX >= 0 &&
        Math.abs(u.x - baseX) + Math.abs(u.y - baseY) <= AI_INTEL.raidRadius
      ) {
        atGate.set(u.owner, (atGate.get(u.owner) ?? 0) + 1);
      }
    }
    // Whose castle is whose, learned the only way left to learn it: by
    // having stood somewhere it can be seen from. The spots are public and
    // a search walks all of them (searchLandmarks); the pairing is not, and
    // this is where a scout's walk turns one into the other.
    //
    // Skipped once every living rival has been placed — the answer never
    // changes, and this is the one loop over every building on the map that
    // would otherwise run on every beat of every seat for the whole match.
    // First castle seen and no correction after: a village that is razed and
    // rebuilt elsewhere leaves the address stale, which is exactly what the
    // fixed table used to do, and the scout sent there learns as much by
    // finding rubble.
    if (this.#unplacedRival(world)) {
      for (const b of world.buildings.values()) {
        if (b.dead || b.type !== BuildingTypeId.storehouse) continue;
        if (b.owner === this.playerId || !isPlayerOwner(b.owner)) continue;
        if (this.#intel.get(b.owner)?.home) continue;
        // canSee, not hasExplored: ground walked past once is not a
        // standing look at what is on it, and a castle raised after the
        // scout left would otherwise place itself for free.
        if (!this.#vision.canSee(b.x + b.w / 2, b.y + b.h / 2)) continue;
        this.#pictureOf(b.owner).home = {x: b.x, y: b.y};
      }
    }

    // A raid, not a caller. Every playbook walks a lone scout past a rival's
    // castle in the first four minutes, so "one of theirs came near" fired at
    // minute four against a warlord and against an abbot alike and separated
    // nothing. A force at the gate is `minSighting` of them at once — the
    // first stamps the archetype's fact, and every one restamps the
    // grudge's clock (#grudge).
    for (const [owner, n] of atGate) {
      if (n < this.#minSighting) continue;
      const pic = this.#pictureOf(owner);
      if (pic.firstAttackTick < 0) pic.firstAttackTick = tick;
      pic.lastRaidTick = tick;
    }

    for (const pic of this.#intel.values()) {
      for (const [id, seen] of pic.roster) {
        if (tick - seen.tick > this.#intelTrust) pic.roster.delete(id);
      }
      if (pic.seenTick === tick && pic.roster.size >= this.#minSighting) {
        pic.richSeenTick = tick;
      }
      if (tick - pic.sampledTick >= AI_INTEL.samplePeriod) {
        pic.sampledTick = tick;
        pic.series.push({tick, total: pic.roster.size});
        if (pic.series.length > AI_INTEL.seriesLen) pic.series.shift();
      }
    }

    if (!this.#earlyMarkTaken && tick >= AI_INTEL.earlyMark) {
      this.#earlyMarkTaken = true;
      const counts = new Map<Owner, number>();
      for (const b of world.buildings.values()) {
        if (b.dead || b.owner === this.playerId || !isPlayerOwner(b.owner))
          continue;
        // Goods on the ground, not development — see the same exclusion
        // in summary.ts's building counts.
        if (b.type === BuildingTypeId.salvage) continue;
        if (!this.#vision.hasExplored(b.x + b.w / 2, b.y + b.h / 2)) continue;
        counts.set(b.owner, (counts.get(b.owner) ?? 0) + 1);
      }
      // Every living rival gets the stamp, seen or not: "we have found
      // nothing of theirs by minute five" is itself the loudest fact about
      // a village, and leaving it unknown would read as no evidence.
      for (const p of world.players) {
        if (p.id === this.playerId || !p.alive || !isPlayerOwner(p.id))
          continue;
        this.#pictureOf(p.id).buildingsAtFive = counts.get(p.id) ?? 0;
      }
    }
  }

  /** Is there a living rival whose castle this seat has never found? The
   * gate on the building sweep above — once the answer is no, it never
   * becomes yes again. */
  #unplacedRival(world: World): boolean {
    for (const p of world.players) {
      if (p.id === this.playerId || !p.alive || !isPlayerOwner(p.id)) continue;
      if (!this.#intel.get(p.id)?.home) return true;
    }
    return false;
  }

  /**
   * Where a rival's garrison stands — or -1 while this seat has never found
   * their castle, which is a real answer and not a missing one: an address
   * this brain has not earned is an address it does not get. The caller
   * treats it as "go and look" (see the scout block in decide).
   */
  #rivalDoorstep(world: World, owner: Owner): number {
    const home = this.#intel.get(owner)?.home;
    return home ? doorstepOf(world.map.size, home) : -1;
  }

  /** This rival's picture, opened on first contact. */
  #pictureOf(owner: Owner): RivalPicture {
    let pic = this.#intel.get(owner);
    if (!pic) {
      pic = {
        home: null,
        roster: new Map(),
        series: [],
        seenTick: -1,
        richSeenTick: -1,
        sampledTick: -1,
        firstSoldierTick: -1,
        firstAttackTick: -1,
        lastRaidTick: -1,
        buildingsAtFive: -1,
        reads: 0,
      };
      this.#intel.set(owner, pic);
    }
    return pic;
  }

  /**
   * The living rival whose picture is stalest and past due, or -1. The clock
   * reads whichever is newer of the last look at a real force and the last
   * doorstep read, and a seat never heard of ranks stalest of all.
   *
   * A *real* force, not any glimpse: `refreshAfter` was all but dead before,
   * because a single raider wandering into the light reset it. A lone
   * straggler is not a look at an army, so it no longer buys the seat four
   * thousand ticks of confidence it has not earned.
   */
  #staleRival(world: World): Owner {
    let best: Owner = -1;
    let bestTick = Infinity;
    for (const p of world.players) {
      if (p.id === this.playerId || !p.alive) continue;
      const seen = this.#intel.get(p.id)?.richSeenTick ?? -1;
      const last = Math.max(
        seen >= 0 ? seen : -Infinity,
        this.#intelAttempt.get(p.id) ?? -Infinity,
      );
      // The playbook's own curiosity, where it names one: an obsessive
      // scout meets you early, an insular one late — a first-contact
      // fingerprint the fog cannot hide. Stretched by a doubling per
      // scout that errand has cost (#scoutsLost, capped as it counts):
      // a doorstep that keeps killing its readers is re-read on a longer
      // and longer clock instead of on schedule, soldier after soldier.
      // The shift stays on the small factor — shifting refreshAfter
      // itself would drop the arithmetic into 32-bit land for a clock a
      // playbook is free to configure large.
      const refreshAfter =
        this.#tiered.scoutRefreshAfter ?? AI_INTEL.refreshAfter;
      const stretched = refreshAfter * (1 << (this.#scoutsLost.get(p.id) ?? 0));
      if (world.tick - last <= stretched) continue;
      if (last < bestTick) {
        bestTick = last;
        best = p.id;
      }
    }
    return best;
  }

  /** Mark a rival's doorstep as read this beat — even when nothing stood
   * there, an empty yard is an answer, and the clock must reset or the
   * scout would bounce straight back. Only the clock: whatever an earlier
   * look actually saw stays on file until its trust window closes. */
  #stampIntel(world: World, owner: Owner): void {
    this.#intelAttempt.set(owner, world.tick);
    this.#pictureOf(owner).reads++;
  }

  /** One more scout this rival's errand has cost — the doorstep's clock
   * doubles again (#staleRival), until a completed read clears the debt.
   * Capped here, at the counting, so the stored number always means what
   * the clock can actually spend. */
  #burnScout(owner: Owner): void {
    this.#scoutsLost.set(
      owner,
      Math.min(AI_INTEL.scoutBurnCap, (this.#scoutsLost.get(owner) ?? 0) + 1),
    );
  }

  /**
   * What to build against what scouting has seen: the counter (per
   * COUNTER_PICK) to the dominant class in the freshest trustworthy
   * sighting of a living rival. Ties in the sighting break toward the
   * scarier read — heavy first, then ranged — and null means the map has
   * shown nothing worth retooling for, so the playbook stands as written.
   */
  #counterPlan(world: World): {unit: UnitTypeId; recipe: number} | null {
    let best: Sighting | undefined;
    let bestOwner: Owner = -1;
    for (const [owner, pic] of this.#intel) {
      if (!world.players[owner]?.alive) continue;
      if (pic.seenTick < 0 || world.tick - pic.seenTick > this.#intelTrust)
        continue;
      const muster = rosterMuster(pic);
      if (muster.total < this.#minSighting) continue;
      const s: Sighting = {
        tick: pic.seenTick,
        counts: muster.counts,
        total: muster.total,
      };
      if (
        !best ||
        s.tick > best.tick ||
        (s.tick === best.tick && owner < bestOwner)
      ) {
        best = s;
        bestOwner = owner;
      }
    }
    if (!best) return null;
    const {heavy, light, ranged} = best.counts;
    const dominant: UnitClass =
      heavy >= light && heavy >= ranged
        ? UnitClass.heavy
        : ranged >= light
          ? UnitClass.ranged
          : UnitClass.light;
    return COUNTER_PICK[dominant];
  }
}

/** The army a roster adds up to: every soldier still on the list, by class.
 * Entries past the trust window are pruned as they are written, so what is
 * here is what the seat still believes is standing. */
function rosterMuster(pic: RivalPicture): {
  counts: Sighting['counts'];
  total: number;
} {
  const counts = {heavy: 0, light: 0, ranged: 0};
  for (const seen of pic.roster.values()) tallyClass(counts, seen.cls);
  return {counts, total: pic.roster.size};
}

/** The muster this beat asks for: the playbook's size, less one soldier for
 * every `stalePeriod` the army has stood idle past `staleAfter` — down to
 * `staleFloor`, and past `forlornAfter` down to a single soldier. */
export function mustersNeeded(armyAttackSize: number, idleFor: number): number {
  const {staleAfter, stalePeriod, staleFloor, forlornAfter} = AI_PACING;
  if (idleFor <= staleAfter) return armyAttackSize;
  const impatience = Math.floor((idleFor - staleAfter) / stalePeriod) + 1;
  const floor = idleFor > forlornAfter ? 1 : staleFloor;
  return Math.max(floor, armyAttackSize - impatience);
}

/**
 * The cheapest road from a tile to the door of a building — any tile
 * touching its footprint — in the sim's own movement model, with a step
 * onto a tile the `danger` grid marks costing AI_WAR.flankDanger more (or
 * every step plain, with no grid). The road comes back as tile indices
 * from the start to the door, or null when there is none.
 *
 * The model is path.ts's exactly: eight neighbours, no cutting a corner
 * past a blocked tile, a diagonal step √2 long, every step weighted by
 * the road under it (`tileStepCost`) — so that with no danger grid this
 * finds the road the army's own `moveUnits` would walk, and the planner's
 * "is the shortest road under a tower" is asked of the shortest road the
 * sim means. A brain-side search rather than path.ts's because the sim's
 * answers only ever that road, and this one is asked what it costs in
 * arrows. Ties go to the lower index, so two hosts plan the same road;
 * the play area is under twenty-five thousand tiles and a march plans a
 * handful of legs, so a plain binary heap is enough.
 */
export function cheapestRoad(
  map: GameMap,
  start: number,
  door: {x: number; y: number; w: number; h: number},
  danger: Uint8Array | null,
): number[] | null {
  const size = map.size;
  const cost = new Float64Array(tileCount(size)).fill(-1);
  const parent = new Int32Array(tileCount(size)).fill(-1);
  const atDoor = (x: number, y: number): boolean =>
    x >= door.x - 1 &&
    x <= door.x + door.w &&
    y >= door.y - 1 &&
    y <= door.y + door.h;
  // A binary heap of (cost, idx) pairs, ordered by cost then index.
  const heap: number[] = [];
  const less = (a: number, b: number): boolean =>
    heap[a * 2]! < heap[b * 2]! ||
    (heap[a * 2] === heap[b * 2] && heap[a * 2 + 1]! < heap[b * 2 + 1]!);
  const swap = (a: number, b: number): void => {
    [heap[a * 2], heap[b * 2]] = [heap[b * 2]!, heap[a * 2]!];
    [heap[a * 2 + 1], heap[b * 2 + 1]] = [heap[b * 2 + 1]!, heap[a * 2 + 1]!];
  };
  const push = (c: number, i: number): void => {
    heap.push(c, i);
    let k = heap.length / 2 - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (!less(k, p)) break;
      swap(k, p);
      k = p;
    }
  };
  const pop = (): [number, number] => {
    const c = heap[0]!;
    const i = heap[1]!;
    const li = heap.pop()!; // the pair is (cost, idx): idx comes off first
    const lc = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = lc;
      heap[1] = li;
      let k = 0;
      const n = heap.length / 2;
      for (;;) {
        const l = k * 2 + 1;
        const r = l + 1;
        let m = k;
        if (l < n && less(l, m)) m = l;
        if (r < n && less(r, m)) m = r;
        if (m === k) break;
        swap(k, m);
        k = m;
      }
    }
    return [c, i];
  };
  cost[start] = 0;
  push(0, start);
  while (heap.length > 0) {
    const [c, i] = pop();
    if (c > cost[i]!) continue; // a stale entry, already relaxed cheaper
    const x = tileX(i, size);
    const y = tileY(i, size);
    if (atDoor(x, y)) {
      const road: number[] = [];
      for (let k = i; k >= 0; k = parent[k]!) road.push(k);
      return road.reverse();
    }
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (!inBounds(nx, ny, size)) continue;
        const n = tileIdx(nx, ny, size);
        // The pathfinder's own test, ice and all: a road weighed here has
        // to be one the march can take, and in winter that is the lake.
        if (shut(map, n)) continue;
        if (
          dx !== 0 &&
          dy !== 0 &&
          (shut(map, tileIdx(x + dx, y, size)) ||
            shut(map, tileIdx(x, y + dy, size)))
        )
          continue;
        const stepLen = dx !== 0 && dy !== 0 ? Math.SQRT2 : 1;
        const step =
          stepLen * tileStepCost(map, n) +
          (danger && danger[n] === 1 ? AI_WAR.flankDanger : 0);
        const nc = c + step;
        const known = cost[n]!;
        if (known >= 0 && known <= nc) continue;
        cost[n] = nc;
        parent[n] = i;
        push(nc, n);
      }
    }
  }
  return null;
}

/**
 * Is every line of this cost sitting in the storehouse — over and above
 * anything a step ahead of this one in the plan is saving for?
 *
 * `held` is the build order's reserve (see the loop in `decide`). Absent, or
 * empty, this is the plain "can the shelf pay for it" it has always been.
 */
function affordable(
  cost: GoodAmounts,
  stock: GoodAmounts,
  held?: GoodAmounts,
): boolean {
  return goodEntries(cost).every(
    ([good, n]) => (stock[good] ?? 0) - (held?.[good] ?? 0) >= n,
  );
}

function ownedBuildings(world: World, owner: Owner): Building[] {
  return [...world.buildings.values()].filter(
    b => !b.dead && b.owner === owner,
  );
}

/** By id, so two hosts pick the same building out of a set. Insertion order
 * is already deterministic, but the recovery rules pick ONE building out of
 * a whole village and an explicit tie-break is cheaper than trusting that. */
function sortedById(buildings: Building[]): Building[] {
  return [...buildings].sort((a, z) => a.id - z.id);
}

/**
 * Where a build step wants to stand: at the base, or at its seam — the
 * nearest seam on the seat's own side of the valley (siting.ts
 * `nearestClaimableResource`), never a living rival's — and, away from
 * the base, never on ground a foundation of this seat's was just razed on
 * (`razedNear`, AI_SITING). Null is "not this beat", and the build order
 * moves on down the list.
 *
 * A building that FIGHTS is sited facing the war as well (`facing`, and
 * siting.ts `findSpot`): a tower is the only thing in the deck whose whole
 * job is which side of the village it stands on, and a garrison is what
 * tells the two apart — the granary does not care where the bandits live.
 * `facing` is asked only for those, because the answer costs a sweep of
 * the map's buildings.
 */
function spotFor(
  world: World,
  owner: Owner,
  step: BuildStep,
  baseX: number,
  baseY: number,
  razedNear: (x: number, y: number) => boolean,
  facing: () => {x: number; y: number} | null,
): {x: number; y: number} | null {
  const toward = BUILDING_DEFS[step.type].garrison ? facing() : null;
  if (step.anchor === BuildAnchor.base)
    return findSpot(world, step.type, baseX, baseY, step.radius, toward);
  const size = world.map.size;
  const outpost = (
    spot: {x: number; y: number} | null,
  ): {x: number; y: number} | null =>
    spot && razedNear(spot.x, spot.y) ? null : spot;
  // The shore is terrain, not a resource seam, so it gets its own search.
  // A map with no water near home simply never places the step, and the
  // brain moves on down the list — which is the right answer, not a stall.
  if (step.anchor === BuildAnchor.water) {
    const shore = nearestWater(world, baseX, baseY);
    if (shore < 0) return null;
    return outpost(
      findSpot(
        world,
        step.type,
        tileX(shore, size),
        tileY(shore, size),
        step.radius,
        toward,
      ),
    );
  }
  const code = ANCHOR_RESOURCE[step.anchor];
  if (code === undefined) return null; // the keep anchor sites off the castle, not a seam
  const tile = nearestClaimableResource(world, owner, code, baseX, baseY);
  if (tile < 0) return null;
  return outpost(
    findSpot(
      world,
      step.type,
      tileX(tile, size),
      tileY(tile, size),
      step.radius,
      toward,
    ),
  );
}

/**
 * Nearest open water to a point — the fishery's anchor. Only water with at
 * least one walkable bank tile counts: the strip of sea behind a mountain
 * rim (or an un-chopped border forest) is real water no fishery could ever
 * stand beside, and anchoring on it sent the build step spiraling around
 * ground with no legal site.
 */
function nearestWater(world: World, cx: number, cy: number): number {
  const map = world.map;
  const size = map.size;
  const lo = playMin(map);
  const hi = playMax(map);
  let best = -1;
  let bestDist = Infinity;
  // Play-area rows only: the margin's sea is scenery no pier can reach,
  // and the scan has no business paying for it.
  for (let y = lo; y < hi; y++) {
    for (let x = lo; x < hi; x++) {
      const i = y * size + x;
      if (map.terrain[i] !== Terrain.Water) continue;
      let banked = false;
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ] as const) {
        if (nx < lo || ny < lo || nx >= hi || ny >= hi) continue;
        const n = ny * size + nx;
        if (!tileBlocks(map.terrain[n]!, map.resource[n]!)) {
          banked = true;
          break;
        }
      }
      if (!banked) continue;
      const d = Math.abs(x - cx) + Math.abs(y - cy);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
  }
  return best;
}

/** Nearest tile with a given resource to a point. */

/** Are `min` enemy fighters — rival soldiers or raiders — this close to
 * home? Only ones the seat can actually see: a unit is intelligence of the
 * moment, and a raider in dark ground is exactly what fog is supposed to
 * hide. The village lights its own surroundings densely, so in practice
 * this fires a step later than the omniscient version did, not never.
 * `min` defaults to one — any fighter at all — and callers that must not
 * flinch at a straggler raise it (the mid-march homeGuard reads it at
 * AI_INTEL.minSighting, the same line the raid clock draws between an
 * anecdote and an army). */
export function hostileNear(
  world: World,
  vision: SeatVision,
  owner: Owner,
  bx: number,
  by: number,
  radius: number,
  min = 1,
): boolean {
  let seen = 0;
  for (const u of world.units.values()) {
    if (u.dead || u.owner === owner) continue;
    if (!UNIT_DEFS[u.kind].combat) continue;
    if (!vision.canSee(u.x, u.y)) continue;
    if (Math.abs(u.x - bx) + Math.abs(u.y - by) <= radius && ++seen >= min)
      return true;
  }
  return false;
}

/**
 * Has a living rival's castle been found — standing on explored ground?
 * The stance engine's discovery gate, and the same predicate the lab's
 * summary uses for a rival's `found` flag: a castle is a fact only once
 * the seat has walked somewhere it can be seen from.
 */
export function rivalCastleFound(
  world: World,
  vision: SeatVision,
  owner: Owner,
): boolean {
  for (const b of world.buildings.values()) {
    if (b.dead || b.owner === owner) continue;
    if (!isPlayerOwner(b.owner) || !buildingDef(b.type).storage) continue;
    if (!vision.hasExplored(b.x + b.w / 2, b.y + b.h / 2)) continue;
    return true;
  }
  return false;
}

/**
 * What the army marches on: the nearest rival storehouse or bandit camp
 * (razing the camp stops the raids; razing a storehouse eliminates the
 * rival). Ties break on the lower building id. A playbook that prefers
 * rivals ignores the camps entirely while any rival castle stands.
 *
 * Only buildings on explored ground are candidates — the same rule the
 * server applies to humans (a building, once seen, is remembered; camps and
 * castles stand from tick 0, so explored ground and seen-at-some-point are
 * the same thing for them). An unexplored map means no target at all, and
 * the brain goes scouting instead.
 *
 * A rivals-first playbook with living rivals it has not yet FOUND returns
 * no target rather than a camp: the omniscient brain always knew where the
 * castles stood and so never marched on a camp while one was up, and
 * settling for camps now would quietly rewrite that playbook's character.
 * Keep looking is the answer, not lower the standards.
 */
export function pickAttackTarget(
  world: World,
  vision: SeatVision,
  owner: Owner,
  bx: number,
  by: number,
  prefersRivals: boolean,
): Building | undefined {
  let best: Building | undefined;
  let bestDist = Infinity;
  let bestRank = Infinity;
  for (const b of world.buildings.values()) {
    if (b.dead || b.owner === owner) continue;
    const isCamp = b.type === BuildingTypeId.banditCamp;
    const isRivalStore = isPlayerOwner(b.owner) && buildingDef(b.type).storage;
    if (!isCamp && !isRivalStore) continue;
    if (!vision.hasExplored(b.x + b.w / 2, b.y + b.h / 2)) continue;
    const d = Math.abs(b.x + 1 - bx) + Math.abs(b.y + 1 - by);
    // Rank first, distance second: without a preference every candidate
    // ranks the same and this is plain nearest-first.
    const rank = prefersRivals && !isRivalStore ? 1 : 0;
    const better =
      best === undefined ||
      rank < bestRank ||
      (rank === bestRank &&
        (d < bestDist || (d === bestDist && b.id < best.id)));
    if (better) {
      bestDist = d;
      bestRank = rank;
      best = b;
    }
  }
  if (best && prefersRivals && best.type === BuildingTypeId.banditCamp) {
    const rivalStands = world.players.some(p => p.id !== owner && p.alive);
    if (rivalStands) return undefined;
  }
  return best;
}

/**
 * What a sortie burns: the nearest rival building that is NOT their castle,
 * on explored ground — the woodcutter, the farm, the mine; the economy the
 * fog was hiding and the scout lit up. The castle is the all-in march's
 * job, and camps are the army's; a harassment party that walked into
 * either would be a march wearing a sortie's name. A grudge outranks
 * distance: the rival whose raid most recently reached our yard is hit
 * first, however much nearer someone else's farm stands. Ties break on
 * the lower building id, so two hosts harass identically.
 *
 * A LIVING rival's, and that clause is the whole of what a fallen village
 * is worth. Losing the storehouse is elimination (systems/victory.ts), and
 * what it leaves behind is a mill that still grinds for nobody and serfs
 * hauling to a castle that is gone: the seat is out of the game and its
 * yard cannot put it back in. Burning a farm there costs a party, the
 * harass cooldown and the walk, and buys nothing that was not already
 * won. Every other read of a rival already draws this line — the intel
 * roster, the counter-plan and the march's own camp/castle preference all
 * skip the dead — and the sortie was the one errand still walking out to
 * a village with no one left to feel it.
 */
export function pickHarassTarget(
  world: World,
  vision: SeatVision,
  owner: Owner,
  bx: number,
  by: number,
  grudge: Owner,
): Building | undefined {
  let best: Building | undefined;
  let bestDist = Infinity;
  let bestRank = Infinity;
  for (const b of world.buildings.values()) {
    if (b.dead || b.owner === owner || !isPlayerOwner(b.owner)) continue;
    if (!world.players[b.owner]?.alive) continue;
    if (buildingDef(b.type).storage) continue;
    if (!vision.hasExplored(b.x + b.w / 2, b.y + b.h / 2)) continue;
    const d = Math.abs(b.x + b.w / 2 - bx) + Math.abs(b.y + b.h / 2 - by);
    const rank = grudge >= 0 && b.owner === grudge ? 0 : 1;
    const better =
      best === undefined ||
      rank < bestRank ||
      (rank === bestRank &&
        (d < bestDist || (d === bestDist && b.id < best.id)));
    if (better) {
      bestDist = d;
      bestRank = rank;
      best = b;
    }
  }
  return best;
}

/**
 * Where on this map an enemy worth finding could be standing. Not vision —
 * map lore: castles stand on the world's start spots (world.starts, the
 * shuffled start table), and worldgen seeds bandit camps at the middle and
 * the far corners (world.ts). A human learns both in one game; the scout
 * still has to walk there and look.
 */
function searchLandmarks(world: World): [number, number][] {
  const size = world.map.size;
  const pts: [number, number][] = [];
  // Rival doorsteps (the seat's own start is explored from tick 0 and
  // drops out on its own). Storehouses are 3x3, so +1 is the center.
  for (const {x: sx, y: sy} of world.starts) pts.push([sx + 1, sy + 1]);
  // Camp seeds: the middle, then the corners — the very spots worldgen
  // seeds from (campCorners), at their 3x3 centers.
  pts.push([size / 2, size / 2]);
  for (const [cx, cy] of campCorners(world.map.play, playMin(world.map)))
    pts.push([cx + 1, cy + 1]);
  return pts;
}

/**
 * The next place a search should walk to: the nearest unexplored landmark,
 * and once those are all lit, the nearest tile this seat has never observed
 * at all (camps get pushed off their seed by lakes and mountains, so the
 * frontier crawl stays as the exhaustive fallback). Terrain and the
 * resource layout are public knowledge (the init frame ships them whole to
 * every human), so steering around water and standing ore is fair play —
 * it is only what MOVES and what was BUILT that hides behind the fog.
 * Ties break on the lower tile index, so two hosts search identically.
 */
export function nextSearchGoal(
  world: World,
  vision: SeatVision,
  skip: ReadonlySet<number>,
  cx: number,
  cy: number,
): number {
  let best = -1;
  let bestDist = Infinity;
  for (const [px, py] of searchLandmarks(world)) {
    const i = tileIdx(px, py, world.map.size);
    if (vision.explored[i] || skip.has(i)) continue;
    if (tileBlocks(world.map.terrain[i]!, world.map.resource[i]!)) continue;
    const d = Math.abs(px - cx) + Math.abs(py - cy);
    if (d < bestDist || (d === bestDist && i < best)) {
      bestDist = d;
      best = i;
    }
  }
  if (best >= 0) return best;
  return nearestUnexplored(world, vision, skip, cx, cy);
}

/**
 * Search goals are watched from a respectful distance: the mover needs the
 * spot inside its sight circle (6.5 tiles for every soldier), not under its
 * boots. Walking a scout onto a bandit camp wakes the guards — and worse,
 * tows them off their post: a chased guard snaps back on its leash to
 * whichever side of the camp the chase ended on, and a guard re-posted on
 * the village side stands squarely in the corridor the muster will later
 * march down, where it shreds the column piecemeal. So goals are observed
 * from six tiles DUE NORTH, and that is no arbitrary compass point: camp
 * guards muster on the south face (worldgen posts them at the camp's foot)
 * and rival garrisons stand south of their castles, the same lore that
 * puts the landmarks themselves at corners and starts. Six north keeps the
 * watcher just past the guards' reach while the goal sits inside sight.
 */
const WATCH_FROM = 6;

export function approachPoint(
  goal: number,
  size: number,
): {x: number; y: number} {
  return {x: tileX(goal, size), y: Math.max(0, tileY(goal, size) - WATCH_FROM)};
}

/**
 * Where a castle's garrison stands: four tiles south of its door, and the
 * very spot a brain rallies its own army to. Walking a scout there is how a
 * seat learns what a rival's army is made of.
 *
 * Pure geometry on a castle someone has already found — the knowing is the
 * brain's (RivalPicture.home), and this only says where to stand once it
 * knows.
 */
export function doorstepOf(
  size: number,
  castle: {x: number; y: number},
): number {
  return tileIdx(castle.x + 1, Math.min(size - 1, castle.y + 5), size);
}

/**
 * A lone scout does not trust the watch point alone: a cross-map walk is
 * pathfound around forests and lakes, and a detour on a long lateral leg
 * can graze the goal close enough to start the very chase the watch point
 * exists to avoid. So the scout travels in two legs — first to a gate well
 * north of the goal, then a short straight descent to the watch point.
 * The descent is short enough that its detours stay honest — which is why
 * the descent is only issued from INSIDE the gate band: a scout merely
 * somewhere north of it would get one long move whose path is free to
 * wander exactly as far as the two-leg route forbids.
 */
const GATE_NORTH = 13;

/**
 * Soldiers the search party leaves standing at the castle.
 *
 * The sweep is speculative; the raid clock is not. A party that takes every
 * soldier to the far corner of the map leaves nobody at home to lose the
 * race back with — and the recall cannot cover for it, because a seat only
 * sees raiders once they are already at the gates. Small enough that the
 * rest still march in the force the fallback is meant to march in.
 */
const SWEEP_GARRISON = 3;

/** How far from the castle a garrison soldier still counts as at his post. */
const GARRISON_POST = 6;

/**
 * How long after the last enemy is seen near a tower the levy keeps holding
 * it. Generous on purpose: a raid is a series of arrivals rather than one,
 * and standing the villagers down between two waves buys a few seconds of
 * hauling at the price of an empty wall when the second one lands. Coming
 * back down is cheap; being late back up is not.
 */
export const LEVY_HOLD = 30 * 20;

/**
 * Under half his blood — the bar `scoutFlees` stands a scout down at, and
 * the same bar the pick passes him over on afterwards. One predicate so
 * the two can never drift apart: a threshold that only one of them read
 * would put the errand straight back on the man who just ran from it.
 */
function isSpent(u: Unit): boolean {
  return u.hp * 2 < UNIT_DEFS[u.kind].hp;
}

export function scoutLeg(
  goal: number,
  sx: number,
  sy: number,
  size: number,
): {x: number; y: number} {
  const gx = tileX(goal, size);
  const gy = tileY(goal, size);
  const gateY = Math.max(0, gy - GATE_NORTH);
  const atGate = Math.abs(sx - gx) <= 3 && Math.abs(sy - gateY) <= 2;
  if (atGate) return approachPoint(goal, size);
  return {x: gx, y: gateY};
}

/**
 * The frontier crawl: the nearest tile this seat has never observed that
 * an army could plausibly stand on.
 */
export function nearestUnexplored(
  world: World,
  vision: SeatVision,
  skip: ReadonlySet<number>,
  cx: number,
  cy: number,
): number {
  const size = world.map.size;
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < tileCount(size); i++) {
    if (vision.explored[i] || skip.has(i)) continue;
    if (tileBlocks(world.map.terrain[i]!, world.map.resource[i]!)) continue;
    const d = Math.abs(tileX(i, size) - cx) + Math.abs(tileY(i, size) - cy);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}
