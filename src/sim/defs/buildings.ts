import type {Enum} from '../../shared/enum.ts';
import {
  HARVEST_SHARE,
  MINE_RATION_PER,
  REPAIR_COST_SHARE,
  farmSeasonAt,
  type HaulPriority,
} from './balance.ts';
import * as BuildingTypeIdNs from './buildingTypeIdEnum.ts';

export type BuildingTypeId = Enum<typeof BuildingTypeIdNs>;

const B = BuildingTypeIdNs;
import type {TileResourceKind} from '../map.ts';
// Straight from the enum module rather than through map.ts: map.ts imports
// buildingDef from here, and a namespace that arrives over a cycle is
// undefined at module-init time — which is exactly when these defs are
// built. An enum module imports nothing, so it can never be the far side
// of a cycle.
import * as TileResource from '../tileResourceEnum.ts';
import * as FarmSeason from './farmSeasonEnum.ts';
import * as GoodId from './goodIdEnum.ts';
import {type GoodAmounts, goodEntries, goodKeys} from './goods.ts';
import * as RecipeKindNs from './recipeKindEnum.ts';
import * as TechId from './techIdEnum.ts';
import * as UnitClass from './unitClassEnum.ts';
import * as UnitTypeId from './unitTypeIdEnum.ts';

type GoodId = Enum<typeof GoodId>;
type TechId = Enum<typeof TechId>;
type UnitClass = Enum<typeof UnitClass>;
type UnitTypeId = Enum<typeof UnitTypeId>;

export type RecipeKind = Enum<typeof RecipeKindNs>;

/**
 * Two recipe kinds cover every producer in the game:
 * - gather: a resident worker commutes to nearby resource tiles, works them,
 *   and carries the yield home into the building's output stock.
 * - convert: inputs from the building's input buffer become outputs over time
 *   (no worker commute; empty inputs = a pure timer, e.g. the well).
 */
export type Recipe =
  | {
      kind: RecipeKindNs.gather;
      resource: TileResourceKind;
      output: GoodId;
      /** Search radius (tiles from building center) for resource tiles. This
       * is also the placement rule: a gatherer may only be sited where the
       * worker it will house can already see something to work. */
      radius: number;
      /** Ticks spent working a tile before yielding 1 good. */
      workTicks: number;
      /**
       * The worker's ration: one `good` eaten for every `per` loads he
       * brings home, drawn from the building's input buffer like a
       * converter's ingredients (see MINE_RATION_PER for why the mines
       * eat at all).
       *
       * A trip that finds nothing still spends nothing: the ration is
       * charged when a load is won, not when a worker sets out, so a
       * seam walled in by its own rock cannot eat the granary.
       *
       * Absent on the surface gatherers — the woodcutter and the quarry
       * are where a starved village restarts from, and a village that
       * must eat to cut the wood that becomes the rod that catches the
       * fish has no way back at all.
       */
      ration?: {good: GoodId; per: number};
    }
  | {
      kind: RecipeKindNs.convert;
      inputs: GoodAmounts;
      outputs: GoodAmounts;
      durationTicks: number;
      /**
       * A crop: a batch only starts while the field stands ripe
       * (farmSeasonAt in balance.ts). The rest of the year it is being
       * sown, sleeps under the snow or is still coming up, and there is
       * nothing to bring in.
       */
      crop?: true;
    };

export interface BuildingDef {
  id: BuildingTypeId;
  name: string;
  w: number;
  h: number;
  /** Construction materials (delivered to the site before building starts). */
  cost: GoodAmounts;
  /**
   * What a repair is billed against, when `cost` cannot speak for the
   * building — the castle, which nobody paid to raise and which would
   * otherwise mend itself out of thin air. Everything else bills against
   * its own build cost (see REPAIR_COST_SHARE).
   */
  repairCost?: GoodAmounts;
  buildTicks: number;
  hp: number;
  /** How far this building reveals the map from its footprint edge, in
   * tiles. Read by both the server's visibility filter and the renderer's
   * fog, so the two cannot drift. */
  sight: number;
  storage?: boolean;
  /** Beds this building adds to its owner's population cap while it stands
   * (built only — a roof under construction houses nobody). */
  housing?: number;
  recipe?: Recipe;
  /** Player-selectable convert recipes (the weaponsmith's forge menu).
   * The building's recipeIndex picks the active one; options may be
   * individually tech-gated on top of the building's own unlock. */
  recipeOptions?: {
    recipe: Recipe & {kind: RecipeKindNs.convert};
    requiresTech?: TechId;
  }[];
  /** Resident worker spawned when construction completes (gather recipes). */
  workerKind?: UnitTypeId;
  /**
   * Ticks a hauler spends at this building collecting one good, before it
   * has anything in its hands. Undefined — every building but the well —
   * means a pickup is instant.
   *
   * The well's alternative to a resident: a bucket on a rope is not a job,
   * it is a thing you do when you want water. The cost does not vanish, it
   * moves — off the population cap and onto the haulage pool, and onto the
   * beat it is actually wanted rather than all day. A keeper cranking into
   * a full bucket was paying rent on nothing.
   */
  drawTicks?: number;
  /**
   * The tile that draw is worked from, as an offset from the footprint's
   * origin — one on the ring a walk to the building ends on. A hauler
   * fetching from here is sent to stand on it rather than on whichever
   * ring tile his path reached first (sim/arrival.ts findPathToSource),
   * and only falls back on the rest of the ring when it is shut or cut
   * off.
   *
   * The well's crank hangs off the +x end of its windlass
   * (render/assets.ts), so its man stands east of the shaft, and the
   * render steps him from there to the handle (render/sceneSync.ts). From
   * anywhere else on the ring that step is a walk round the well — or,
   * as it used to be, a slide straight through it.
   */
  drawFrom?: readonly [dx: number, dy: number];
  /** Digs into the hillside rather than standing on it: exempt from the
   * flat-ground placement rule, and sped up by mining research. */
  mine?: boolean;
  /**
   * Placement: requires open water within `radius` tiles of the footprint,
   * and turns the building to face it (Building.facing). Like `mine` it also
   * frees the footprint from the flat-ground rule — a bank is a slope by
   * definition, and a fishery that can only stand on a dead-level beach can
   * stand almost nowhere. Unlike `mine` it is a rule the sim enforces rather
   * than a fact about the building: the fishery converts, so the gather-radius
   * check that sites every other resource building cannot speak for it.
   */
  nearWater?: {radius: number};
  /** Site demand priority (construction defaults to 1; road paving uses 3). */
  sitePriority?: HaulPriority;
  /** Footprint does not block movement (road sites). */
  noBlock?: boolean;
  /** On completion: pave the tile to a stone road and remove the building. */
  isRoad?: boolean;
  /** Hidden from the build menu (system-placed). */
  systemOnly?: boolean;
  /**
   * Placeable without banking the price first: the site goes down empty
   * and rises as goods reach it.
   *
   * The sim has never asked a placement to be paid for — `placeBuilding`
   * checks the ground and the tech and nothing else — so this is not a
   * sim rule but the one both POLICIES read: the build menu's button
   * (ui/buildMenu.ts) and the AI's build order (systems/ai.ts). Stated
   * once because two copies of a rule drift, and a player and a lord
   * playing under different rules is the drift that matters here.
   *
   * Only the Monument sets it, and the reason is particular to it: its
   * price is a clock rather than a choice, and victory.ts is explicit
   * that a rival should be told the moment its site takes a first
   * delivery and get "the whole raising" to ride out and stop it. Banking
   * first collapsed that window — the site appeared with the goods
   * already in hand. Any other building placed on credit is a scaffold
   * standing idle on ground the plan needed.
   */
  raisedOnCredit?: boolean;
  /**
   * Multiplier on the model's rendered size, on top of the footprint-derived
   * scale (makeGlbBuilding). Render-only — the sim's footprint, placement
   * and blocking all still read w/h, so this changes what a building looks
   * like and nothing about what it does.
   *
   * For the handful the pack authors too squat to read at village zoom.
   * Costs overhang, since the scale is uniform and the base grows with the
   * roof: at 1.2 a 2x2 model spills about a fifth of a tile past each
   * side. Fine for the mines, which are cut into a hillside and sit alone
   * out at the rock; it would be wrong for anything that stands shoulder to
   * shoulder in the village.
   *
   * Under 1 it would do the opposite; nothing wants that today. Either way
   * it moves the decor placed around the model too (BUILDING_DECOR is in
   * the model's own unit square), so a piece with its own reason to be the
   * size it is has to be authored back up — see PIER_TILES in assets.ts,
   * which is how the fishery's jetty survives both this and a change of
   * footprint.
   */
  modelScale?: number;
  /** Must be researched before this building can be placed (an array
   * means any one of them suffices). */
  requiresTech?: TechId | TechId[];
  /** Military training (barracks): unit options with costs + duration. */
  trains?: {unit: UnitTypeId; cost: GoodAmounts; durationTicks: number}[];
  /**
   * Manned defence (the guard tower). The building pulls idle soldiers of
   * `unit` off the field — up to `capacity` of them — and shoots with their
   * own stats, sharpened by what the wall gives them: `rangeBonus` tiles of
   * extra reach for the height, and `damageMult` on the damage for shooting
   * down from cover at a man who cannot shoot back.
   *
   * The men are consumed into the building the way the barracks consumes a
   * recruit, rather than bound the way a hut binds its worker: there is no
   * unit left on the map to acquire, chase or kite, which is what makes a
   * garrison untouchable except by knocking the tower down. The cost of
   * that is that population has to count them explicitly (population.ts).
   */
  garrison?: {
    unit: UnitTypeId;
    capacity: number;
    damageMult: number;
    /** Tiles of reach the height adds, on top of the unit's own range. */
    rangeBonus: number;
    /**
     * The villagers who hold the wall until there are soldiers to hold it.
     *
     * A tower's archers sit at the far end of the longest chain in the game
     * — a research, a forge, a weapon, a course at the barracks — which is
     * well past when a rush arrives. The levy is the answer to that: stones
     * from the parapet, called for by hand and worth a fraction of a bow,
     * but standing on the day the masons come off the scaffold.
     *
     * Its own stats rather than the serf's, because a serf has no combat
     * block at all — a man with a rock is not a unit type, he is a job. Not
     * multiplied by `damageMult` and not lengthened by `rangeBonus` either:
     * the height is an archer's advantage to press, and leaning out to drop
     * a stone is not aiming.
     *
     * A tower holds one kind or the other, never both (see garrisonKind):
     * the first soldier to climb up sends the whole levy back down.
     */
    levy: {
      unit: UnitTypeId;
      class: UnitClass;
      damage: number;
      cooldownTicks: number;
      range: number;
    };
  };
}

/**
 * The Settlers rule, both ends of it: a producer stalls once its output
 * buffer is full, and a converter's standing demand tops its inputs up to
 * here and no further. Five rather than four gives every building one more
 * beat of slack before it stops — enough that a gatherer whose hauler is
 * a moment late keeps working, without turning a hut into a warehouse.
 */
export const OUTPUT_CAP = 5;
export const INPUT_CAP = 5;

const S = 20; // ticks per second, inlined to keep defs readable

export const BUILDING_DEFS: Record<BuildingTypeId, BuildingDef> = {
  [B.storehouse]: {
    id: B.storehouse,
    name: 'Castle',
    w: 3,
    h: 3,
    cost: {},
    // The keep costs nothing to raise (it is where you start) but masons
    // still want paying to patch it: a notional price, dearer than a
    // barracks, so mending 750 hp of wall is a real decision after a raid.
    repairCost: {[GoodId.wood]: 20, [GoodId.stone]: 12},
    buildTicks: 0,
    // Half again what any other wall carries: losing the keep is losing the
    // game, so a wave that slips past the army should cost dearly-mended
    // stone, not the campaign.
    hp: 750,
    sight: 9,
    storage: true,
    // The keep's own quarters. Ten beds is two spare on the eight serfs the
    // village starts with: enough to replace a loss or two, not enough to
    // grow on. Everything past that is a house you chose to build.
    housing: 10,
  },
  [B.banditCamp]: {
    id: B.banditCamp,
    name: 'Brigand Camp',
    w: 3,
    h: 3,
    cost: {},
    buildTicks: 0,
    hp: 600,
    sight: 5.5,
    // Worldgen's to place, nobody else's. The flag was missing, and the
    // sim's placement guard is `!systemOnly && !storage` — so a client that
    // sent `placeBuilding: 'banditCamp'` got six hundred hit points for
    // nothing. No UI ever offered it, which is why it went unnoticed; a
    // hand-edited command in a networked match is not bound by the UI.
    systemOnly: true,
  },
  [B.woodcutter]: {
    id: B.woodcutter,
    name: 'Woodcutter',
    w: 2,
    h: 2,
    cost: {[GoodId.wood]: 6},
    buildTicks: 15 * S,
    hp: 150,
    sight: 5.5,
    workerKind: UnitTypeId.worker,
    recipe: {
      kind: RecipeKindNs.gather,
      resource: TileResource.Wood,
      output: GoodId.wood,
      radius: 8,
      workTicks: 2.5 * S,
    },
  },
  [B.quarry]: {
    id: B.quarry,
    name: 'Quarry',
    w: 2,
    h: 2,
    cost: {[GoodId.wood]: 6},
    buildTicks: 15 * S,
    hp: 150,
    modelScale: 1.2,
    sight: 5.5,
    workerKind: UnitTypeId.worker,
    recipe: {
      kind: RecipeKindNs.gather,
      resource: TileResource.Rock,
      output: GoodId.stone,
      radius: 8,
      workTicks: 3 * S,
    },
  },
  [B.house]: {
    id: B.house,
    name: 'House',
    w: 2,
    h: 2,
    // Timber and a stone hearth — deliberately cheap. Housing is what the
    // whole plan grows through, so the choice a house asks for should be
    // "these six wood, now, instead of the mine" and not "this house or an
    // army". Priced above the well and below the woodcutter.
    cost: {[GoodId.wood]: 6, [GoodId.stone]: 2},
    buildTicks: 12 * S,
    hp: 120,
    sight: 5.5,
    housing: 10,
    // No resident and no recipe: like the abbey, the serf who raises it
    // walks away a serf again when the roof goes on.
  },
  [B.well]: {
    id: B.well,
    name: 'Well',
    w: 1,
    h: 1,
    cost: {[GoodId.wood]: 4},
    buildTicks: 8 * S,
    hp: 80,
    sight: 5.5,
    // No keeper. The two clocks are different things: durationTicks is the
    // shaft refilling — the well's own rate, and still what caps one well at
    // ten water a minute — and drawTicks is the hauler on the windlass. Only
    // the second costs anybody anything, and only when someone came for
    // water.
    //
    // Six seconds each, which is not a coincidence: a resident made ten
    // water a minute for one permanent hand, so a six-second draw at ten
    // water a minute costs the same hand's worth of haulage. The bill is
    // identical and the population slot is free. Below demand it costs
    // nothing at all, which the keeper never managed.
    recipe: {
      kind: RecipeKindNs.convert,
      inputs: {},
      outputs: {[GoodId.water]: 1},
      durationTicks: 6 * S,
    },
    drawTicks: 6 * S,
    drawFrom: [1, 0], // east of the shaft, at the crank
  },
  [B.wheatFarm]: {
    id: B.wheatFarm,
    name: 'Paddy Field',
    w: 3,
    h: 3,
    cost: {[GoodId.wood]: 8},
    buildTicks: 15 * S,
    hp: 100,
    sight: 5.5,
    workerKind: UnitTypeId.worker,
    // A sheaf every ten seconds, the year round — but only the harvest
    // cuts any, so the whole year's sheaves are cut inside it: one every
    // six. The same wheat a year, and none of it in the winter.
    recipe: {
      kind: RecipeKindNs.convert,
      inputs: {[GoodId.water]: 1},
      outputs: {[GoodId.wheat]: 1},
      durationTicks: Math.round(10 * S * HARVEST_SHARE),
      crop: true,
    },
  },
  [B.mill]: {
    id: B.mill,
    name: 'Rice Mill',
    w: 2,
    h: 2,
    cost: {[GoodId.wood]: 8, [GoodId.stone]: 4},
    buildTicks: 18 * S,
    hp: 150,
    sight: 5.5,
    // No resident: the wind does the grinding, the way it does in the
    // model. That is not only flavor — the chain adds two posts to a serf
    // pool the balance keeps deliberately lean, and paying two hands for
    // what used to be one farm's output is what made the campaign
    // unwinnable in testing. The bakery keeps its baker.
    // Grain in, flour out. Slower than the farm that feeds it on purpose:
    // one mill should serve two farms, so the chain is a shape rather than
    // a stack of one-to-ones.
    recipe: {
      kind: RecipeKindNs.convert,
      inputs: {[GoodId.wheat]: 1},
      outputs: {[GoodId.flour]: 1},
      durationTicks: 8 * S,
    },
  },
  [B.bakery]: {
    id: B.bakery,
    name: 'Bento Kitchen',
    w: 2,
    h: 2,
    cost: {[GoodId.wood]: 10, [GoodId.stone]: 6},
    buildTicks: 20 * S,
    hp: 160,
    sight: 5.5,
    workerKind: UnitTypeId.worker,
    // The well is already on every build order; making bread want water
    // ties the food chain to it rather than adding a parallel one.
    recipe: {
      kind: RecipeKindNs.convert,
      inputs: {[GoodId.flour]: 1, [GoodId.water]: 1},
      outputs: {[GoodId.food]: 2},
      durationTicks: 12 * S,
    },
  },
  [B.fishery]: {
    id: B.fishery,
    name: 'Fishery',
    // A hut and a hand, on a hut's worth of ground. It stood on 3x3 — the
    // barracks' and the castle's footprint — from the day it went in, and
    // drawn to that (makeGlbBuilding sizes a model by the short side of its
    // footprint) the hut came out wider than a family's house. Nothing
    // about it wanted the room either: the jetty is decor hanging off the
    // front, authored in tiles rather than in footprints (PIER_TILES in
    // assets.ts), so it runs the same planks to the same water from a 2x2.
    // What the extra ring did do was ask a shoreline for nine tiles of
    // buildable bank instead of four — a tax on the ragged shores, not on
    // the smooth ones.
    w: 2,
    h: 2,
    cost: {[GoodId.wood]: 12, [GoodId.stone]: 4},
    buildTicks: 20 * S,
    hp: 150,
    sight: 6.5,
    workerKind: UnitTypeId.worker,
    // The early food, and the slow one. Nothing goes in: no field, no well,
    // no flour — one hut and one hand, feeding the barracks the beat it is
    // finished, where the bread chain is a well, a farm, a mill and a bakery
    // before its first loaf. That is what the rate pays for. Three a minute
    // against the bakery's ten, and counting the hands the chain's upstream
    // needs it is still 3.0 food per minute per hand against bread's 3.5 —
    // so a village that has grown out of its opening wants ovens, and one
    // that has not wants a shore. Fish while you are poor, bake once you
    // are not.
    //
    // Twenty seconds and not twelve, which is where this started: at twelve
    // a fishery made 5.0 per hand and beat the whole chain outright, and
    // there is no scarcity to hold it back — a map carries four hundred-odd
    // legal shore sites against a thousand-odd field sites. Two huts would
    // have retired the bakery. (The 2x2 footprint bought a tenth more of
    // those shore sites again — 379 to 416 on seed 1, measured with
    // tools/modelLab/_pier.html — which loosens a scarcity that was never
    // holding the rate back anyway. What holds it back is the twenty
    // seconds.)
    //
    // (A hen yard stood beside these two for a while, wheat straight to
    // food. Cut: two food sources are a choice, three were a menu, and the
    // hens lost to the bakery on every number that mattered.)
    recipe: {
      kind: RecipeKindNs.convert,
      inputs: {},
      outputs: {[GoodId.food]: 1},
      durationTicks: 20 * S,
    },
    // Touching, not merely near: the pier is part of the building, and a
    // pier that stops three tiles short of the water is worse than none.
    nearWater: {radius: 1},
  },
  [B.brewery]: {
    id: B.brewery,
    name: 'Sake Brewery',
    requiresTech: TechId.brewing,
    w: 2,
    h: 2,
    // Twelve stone and no wood, from ten wood and four stone. The brewhouse
    // is the one roof in the village priced entirely in the good every yard
    // has too much of, and that is a measurement rather than a flavour.
    //
    // Driven alone on a peaceful map to 45k ticks, the Abbot — the seat
    // whose plan carries this step — has Brewing in by 23-31k and never
    // lays the brewery. Its castle shelf at every decision beat after
    // Brewing reads wood >= 8 on 0% of beats on all three seeds tried
    // (101, 108, 115), >= 6 on 0-3%, and a high-water mark of three to
    // seven planks; stone reads >= 12 on 100% of them. Two forges — one on
    // swords at a plank apiece, one on bowstaves at three — take every log
    // as it lands, and `holdTheGlutForge` (economyRules.ts) never trips on
    // the bow forge because the range drinks the shelf down to four or
    // five. Ground is not the blocker: the siting search finds a 2x2 six
    // tiles from the castle. Wood is, and a discount on it is not a fix —
    // at six planks the step would fire on one beat in thirty and on seed
    // 115 never.
    //
    // Twelve is the tower's stone bill: the other roof whose price is
    // quarried late, and a couple of minutes at one quarry for a human.
    // Brewing never opens before Irrigation, so this is never an opening
    // build bidding against the barracks' eight stone.
    //
    // Tried and rejected, so the next hand need not: a rule halting a
    // wood-eating forge for a starving build step (every seat in the deck
    // sits at wood zero all late game, so it would stand every anvil down
    // for every unmet wood step — the trade holdTheGlutForge's own note
    // refuses); reserving the shelf for the step the way the build order
    // does for a gatherer (reserving wood that never lands holds nothing);
    // and moving the step up the plan (the walker skips met steps, and the
    // forges are long built when Brewing lands, so priority never comes
    // into play).
    cost: {[GoodId.stone]: 12},
    buildTicks: 20 * S,
    hp: 160,
    sight: 5.5,
    workerKind: UnitTypeId.worker,
    // Twenty seconds, up from fifteen: sized to its market rather than its
    // model. Ale's sinks are the abbey's festival sip (1/min at full buff
    // uptime) and, with Ale Rations, the barracks cask (2-3/min at war
    // tempo) — at 3/min one brewery runs near full duty against both,
    // where the old 4/min filled its buffer and idled at a quarter duty
    // on a market the festival alone capped at 1/min. Wheat stays sane
    // too: 3/min is half a farm, alongside the mill's draw.
    recipe: {
      kind: RecipeKindNs.convert,
      inputs: {[GoodId.wheat]: 1, [GoodId.water]: 1},
      outputs: {[GoodId.ale]: 1},
      durationTicks: 20 * S,
    },
  },
  [B.ironMine]: {
    id: B.ironMine,
    name: 'Iron Mine',
    requiresTech: TechId.ironworking,
    w: 2,
    h: 2,
    cost: {[GoodId.wood]: 8, [GoodId.stone]: 4},
    buildTicks: 20 * S,
    hp: 180,
    modelScale: 1.2,
    sight: 5.5,
    workerKind: UnitTypeId.worker,
    recipe: {
      kind: RecipeKindNs.gather,
      resource: TileResource.IronDep,
      output: GoodId.iron,
      radius: 4,
      ration: {good: GoodId.food, per: MINE_RATION_PER},
      workTicks: 4 * S,
    },
    mine: true,
  },
  [B.silverMine]: {
    id: B.silverMine,
    name: 'Silver Mine',
    w: 2,
    h: 2,
    cost: {[GoodId.wood]: 8, [GoodId.stone]: 4},
    buildTicks: 20 * S,
    hp: 180,
    modelScale: 1.2,
    sight: 5.5,
    workerKind: UnitTypeId.worker,
    recipe: {
      kind: RecipeKindNs.gather,
      resource: TileResource.SilverDep,
      output: GoodId.silver,
      radius: 4,
      ration: {good: GoodId.food, per: MINE_RATION_PER},
      workTicks: 4 * S,
    },
    mine: true,
  },
  [B.goldMine]: {
    id: B.goldMine,
    name: 'Gold Mine',
    requiresTech: TechId.deepMining,
    w: 2,
    h: 2,
    cost: {[GoodId.wood]: 10, [GoodId.stone]: 6},
    buildTicks: 25 * S,
    hp: 180,
    modelScale: 1.2,
    sight: 5.5,
    workerKind: UnitTypeId.worker,
    recipe: {
      kind: RecipeKindNs.gather,
      resource: TileResource.GoldDep,
      output: GoodId.gold,
      radius: 4,
      ration: {good: GoodId.food, per: MINE_RATION_PER},
      workTicks: 5 * S,
    },
    mine: true,
  },
  [B.weaponsmith]: {
    // The type id keeps its old name on purpose: renaming it would churn
    // saves, every AI playbook, economyRules and the model table for the
    // sake of a display string. The building the player sees is the Smith.
    id: B.weaponsmith,
    name: 'Swordsmith',
    // No tech gate on the roof itself — the Smith is the village's only
    // source of tools, and nine of the ten posts need one (TOOL_OF), so
    // the building must be reachable from a standing start. What it can
    // forge is gated per recipe below; at t=0 that is fishing rods only.
    w: 2,
    h: 2,
    cost: {[GoodId.wood]: 10, [GoodId.stone]: 6},
    buildTicks: 20 * S,
    hp: 180,
    sight: 5.5,
    workerKind: UnitTypeId.worker,
    recipeOptions: [
      // Nine and thirteen for the two iron arms, nine for the bowstave: a
      // second off each weapon that costs ore and a second onto the one
      // that does not. The forge is the other half of the barracks' clock
      // below — a knight is a sword AND a course, so the two seconds land
      // on the same man — and the bow's is the only anvil time the bow line
      // spends at all, which is why a second there is worth as much as a
      // second at the butt.
      {
        recipe: {
          kind: RecipeKindNs.convert,
          inputs: {[GoodId.iron]: 1, [GoodId.wood]: 2},
          outputs: {[GoodId.spear]: 1},
          durationTicks: 9 * S,
        },
        requiresTech: TechId.ironworking,
      },
      {
        recipe: {
          kind: RecipeKindNs.convert,
          inputs: {[GoodId.iron]: 2, [GoodId.wood]: 1},
          outputs: {[GoodId.sword]: 1},
          durationTicks: 13 * S,
        },
        requiresTech: TechId.ironworking,
      },
      {
        recipe: {
          kind: RecipeKindNs.convert,
          inputs: {[GoodId.wood]: 3},
          outputs: {[GoodId.bow]: 1},
          durationTicks: 9 * S,
        },
        requiresTech: TechId.archery,
      },
      // The tools, appended after the weapons: indices 0/1/2 are quoted by
      // weaponMix, WEAPON_NAMES, COUNTER_PICK and forgeTheCounter, so the
      // arms must keep their seats. Iron-and-wood like the arms above; the
      // rod is the wood-only exception that keeps the shore reachable for
      // a village with no ore, the way the bow is the wood-only weapon.
      {
        recipe: {
          kind: RecipeKindNs.convert,
          inputs: {[GoodId.iron]: 1, [GoodId.wood]: 2},
          outputs: {[GoodId.axe]: 1},
          durationTicks: 8 * S,
        },
        requiresTech: TechId.ironworking,
      },
      {
        // The one tool that must not cost iron: every mine is staffed by a
        // pickaxe, so an iron pickaxe is a circle — lose your picks and no
        // ore ever flows again to forge the next one (measured: the AI
        // deadlocked exactly there). Wood and stone, like the buildings
        // the mines themselves are raised from.
        recipe: {
          kind: RecipeKindNs.convert,
          inputs: {[GoodId.wood]: 2, [GoodId.stone]: 1},
          outputs: {[GoodId.pickaxe]: 1},
          durationTicks: 8 * S,
        },
        requiresTech: TechId.ironworking,
      },
      {
        recipe: {
          kind: RecipeKindNs.convert,
          inputs: {[GoodId.iron]: 1, [GoodId.wood]: 2},
          outputs: {[GoodId.scythe]: 1},
          durationTicks: 8 * S,
        },
        requiresTech: TechId.ironworking,
      },
      {
        recipe: {
          kind: RecipeKindNs.convert,
          inputs: {[GoodId.iron]: 1, [GoodId.wood]: 1},
          outputs: {[GoodId.hammer]: 1},
          durationTicks: 6 * S,
        },
        requiresTech: TechId.ironworking,
      },
      {
        recipe: {
          kind: RecipeKindNs.convert,
          inputs: {[GoodId.iron]: 1, [GoodId.wood]: 1},
          outputs: {[GoodId.cauldron]: 1},
          durationTicks: 8 * S,
        },
        requiresTech: TechId.ironworking,
      },
      {
        recipe: {
          kind: RecipeKindNs.convert,
          inputs: {[GoodId.wood]: 3},
          outputs: {[GoodId.rod]: 1},
          durationTicks: 6 * S,
        },
      },
      // Last, so no tool's index moves. Not a post's tool: a sled is kept
      // at the castle and lent to a hauler for one winter walk (SLED_LOAD
      // in balance.ts). Wood only, and no study: a village that can build
      // a Smith can build a sled.
      {
        recipe: {
          kind: RecipeKindNs.convert,
          inputs: {[GoodId.wood]: 3},
          outputs: {[GoodId.sled]: 1},
          durationTicks: 6 * S,
        },
      },
      // And the summer's cart after it, for the same reason: half a sled's
      // load (BARROW_LOAD), so a wood less and a quicker job.
      {
        recipe: {
          kind: RecipeKindNs.convert,
          inputs: {[GoodId.wood]: 2},
          outputs: {[GoodId.wheelbarrow]: 1},
          durationTicks: 4 * S,
        },
      },
    ],
  },
  [B.abbey]: {
    id: B.abbey,
    name: 'Pagoda',
    w: 2,
    h: 2,
    cost: {[GoodId.wood]: 10, [GoodId.stone]: 4},
    buildTicks: 20 * S,
    hp: 160,
    sight: 5.5,
  },
  [B.barracks]: {
    id: B.barracks,
    name: 'Kendo Dojo',
    w: 3,
    h: 3,
    cost: {[GoodId.wood]: 12, [GoodId.stone]: 8},
    buildTicks: 25 * S,
    hp: 220,
    sight: 5.5,
    requiresTech: TechId.soldiery,
    // Steel only. The bow moved out to the Archery Range below, which is
    // what makes the hall a choice instead of a menu: a village that wants
    // both arms of the triangle now raises both roofs, and the two queues
    // run side by side rather than one behind the other.
    trains: [
      // Soldiers march on bread, not on raw grain: the barracks is the far
      // end of mill -> bakery, and wheat is a crop again.
      //
      // Fourteen for the knight, a second off what it was; the spearman's
      // ten is unchanged. The steel arms are the ones that pay for a mine,
      // a pickaxe and a ration of bread before their weapon is even on the
      // anvil, and the hall's clock is where that is answered without
      // touching a single duel: nothing here changes who beats whom, only
      // how fast the yard can put him in the field. The knight is the arm
      // that carries that bill twice over — two iron to the spear's one —
      // and the one the bow beats outright, so his course is where the
      // second belongs; the spearman is already the bow's own counter and
      // needed no help at the door. His shorter spear at the forge
      // (recipeOptions above) is the whole of what he gets, and it is the
      // ore half of his bill rather than the yard's.
      {
        unit: UnitTypeId.knight,
        cost: {[GoodId.food]: 3, [GoodId.sword]: 1},
        durationTicks: 14 * S,
      },
      {
        unit: UnitTypeId.spearman,
        cost: {[GoodId.food]: 2, [GoodId.spear]: 1},
        durationTicks: 10 * S,
      },
    ],
  },
  [B.archeryRange]: {
    id: B.archeryRange,
    name: 'Archery Range',
    // Three by three, the barracks' own footprint. It was two, on the
    // reasoning that a fenced lane, a shed for the staves and a butt at the
    // end of it is not a drill hall — but the model KayKit ships is the
    // second largest building in the pack (1.67 x 1.55 in its own units
    // against the barracks' 1.44 x 1.57; only the castle is bigger), and
    // makeGlbBuilding sizes every model off min(w,h). A range squeezed into
    // two tiles rendered a third smaller than the hall it stands beside, so
    // the yard read as a shed. The footprint the artist drew is the one the
    // sim now charges for: nine tiles of flat ground, and a wider thing to
    // shoot at.
    w: 3,
    h: 3,
    // Timber and a real course of stone — half a guard tower's twelve — for
    // the butt the yard shoots at and the footings the fence stands on. It
    // was two, a token, on the argument that the range sits between Archery
    // and the men who climb the tower and that charging it stone would
    // price the whole tower plan out of reach of the seat built around it
    // (the Fletcher digs no iron and quarries only once). Six is that
    // argument's other half: a nine-tile yard bought for one course of
    // masonry was the cheapest large footprint in the game, and a second
    // roof that costs a village nothing is not the choice the range was
    // added to be. The Fletcher's plan still lands — it quarries first,
    // ahead of everything but the axe, and the range is well down its
    // order — but the stone is now a queue the bow line waits in rather
    // than a rounding error.
    //
    // Measured on both halves of the change together, over two ranges of
    // 32 campaigns (tools/aiLab/balance.ts 32, and again at offset 200),
    // because that old note was a prediction about this seat and predictions
    // about seats are decided in the aggregate or not at all: the Fletcher
    // reads 27/32 against 26 on the first range and 30/32 against 30 on the
    // second, and the Abbot — the other playbook that raises a range — 29
    // against 27 and 30 against 29. Noise either way by that file's own
    // rule, which is the finding: six stone does not cost the seat built
    // around the bow its map.
    //
    // Those four pairs were read on the tree this branch cut from, before
    // main's fishery footprint and its one-of-each armory landed under it,
    // and they are left as they were read rather than quietly restated
    // against a game they were not read on. What the merged tree says is
    // recorded where it was measured — the whole-sweep totals in
    // sellForTheWoodcutter's own note (economyRules.ts), which is the run
    // that had to be redone anyway.
    cost: {[GoodId.wood]: 10, [GoodId.stone]: 6},
    // Faster up than the barracks' twenty-five seconds, for the same reason
    // it is cheaper: it is the second roof on the military line, not the
    // first, and a second gate that also costs a barracks' worth of waiting
    // would read as a toll rather than a choice.
    buildTicks: 18 * S,
    // Still under the barracks' 220, but only just. It was 150, and the
    // argument for the gap was that a fence and a shed are not a drill hall
    // — a raid that walks past the wall can burn the bows off the plan, and
    // that risk is what paid for the range's speed. The building it is now
    // is not that building: same nine tiles as the hall, six stone of
    // masonry in the butt and the footings. Twenty short is the fence and
    // the open yard still costing something; seventy was the shed the range
    // has stopped being.
    //
    // The speed it was supposed to pay for is still bought, by the build
    // clock above and the ten-second archer below. Softness was never the
    // load-bearing half of that trade: what makes the range a decision is
    // that it is a second roof and a second bill, not that a raider can
    // knock it over in fewer swings than the hall beside it.
    hp: 200,
    sight: 5.5,
    // Archery rather than Soldiery: the tech that unlocks the archer unlocks
    // the roof he is trained under, so the bow is still one research, not
    // two. What it now also costs is a building.
    requiresTech: TechId.archery,
    trains: [
      // Ten seconds against the twelve the mixed hall charged for the same
      // man. The dedicated butt is still what the extra roof buys — a plan
      // that commits to the bow trains it faster than the barracks ever
      // did, so the range is a trade rather than a tax — but the edge is a
      // sixth now rather than a quarter. It was nine, and nine put the
      // cheapest soldier in the game through the fastest door as well: the
      // bow is the one arm whose bill carries no iron (3 wood at the
      // Smith), so its course is the only place the bow line can be priced
      // without reaching into the ore economy it never touches. The second
      // added here is the one handed back to the knight at the barracks
      // below and to the spear and the sword at the forge — the gap between
      // the two roots closes from both ends rather than by making anyone
      // slower on his own. The barracks' spearman keeps his printed ten: he
      // is the bow's own counter, and his second is spent on the forge's
      // spear alone.
      //
      // The bill itself is unchanged — two bread and a bow, exactly what
      // the barracks charged.
      {
        unit: UnitTypeId.archer,
        cost: {[GoodId.food]: 2, [GoodId.bow]: 1},
        durationTicks: 10 * S,
      },
    ],
  },
  [B.guardTower]: {
    id: B.guardTower,
    name: 'Watchtower',
    // Stone where the barracks is timber, and dearer in it: a tower is the
    // one building whose whole substance is the wall itself.
    w: 2,
    h: 2,
    cost: {[GoodId.wood]: 6, [GoodId.stone]: 12},
    buildTicks: 20 * S,
    hp: 260,
    // A tower is built to be looked out of. Short of the castle's nine,
    // well past the five and a half every workshop sees.
    sight: 8,
    // Ungated. It was Soldiery's, on the reasoning that raising a tower is
    // the decision to defend a line and may stand empty while the archers
    // who will man it are still a research away — but Soldiery is one of
    // two warfare roots now, and a village that opens on the bow was being
    // asked to buy the OTHER arm's research to raise a wall its own arm
    // mans. Left as it was, the one thing crossing between the two lines
    // was the tower.
    //
    // Nothing is given away by opening it. The tower is expensive in the
    // material a young village has least of (12 stone against the
    // barracks' 8), and what stands in it before there are archers is the
    // levy: villagers with stones off the parapet, at about a quarter of
    // two bowmen's output. A tower raised on turn one is a quarry's worth
    // of stone spent on that, and the men in it are hands not carrying
    // anything.
    // Half again the damage and two tiles further than the same archer
    // standing in the field. Deliberately short of doubling either: two men
    // in a tower already beat two men on the grass by being unkillable
    // while it stands, and a tower that also hit like four of them made
    // fielding an army the wrong move.
    garrison: {
      unit: UnitTypeId.archer,
      capacity: 2,
      damageMult: 1.5,
      rangeBonus: 2,
      // Four on a slow clock and a short reach — about a quarter of what
      // the same two men do with bows. Enough that a raider arrives at the
      // castle already hurt, never enough to be worth calling instead of
      // training the archers.
      //
      // `light` rather than `ranged`: it is a rock and not a bow, and the
      // light column is the one that does not flinch at the bandits every
      // early wave is made of.
      levy: {
        unit: UnitTypeId.serf,
        class: UnitClass.light,
        damage: 4,
        cooldownTicks: 30,
        range: 4,
      },
    },
  },
  [B.monument]: {
    id: B.monument,
    name: 'Monument',
    // Three by three, the castle's own footprint and the barracks': this is
    // the largest thing a village ever raises on purpose, and the ground it
    // takes is part of the price.
    w: 3,
    h: 3,
    // Gold for the gilding, stone for the pedestal — and bread, because a
    // price paid only in gold is not a price. Gold's one other sink is a
    // single warfare tech, so a gold-only monument would be bought with a
    // resource nothing else wants: every nugget mined would go to it and
    // the cost would be a clock, not a choice. The loaves are what make it
    // hurt, now that the mines eat them too (MINE_RATION_PER) — every one
    // laid in the plinth is one not in a shaft or a barracks.
    //
    // Ten, halved from twenty, because twenty was not the cost it reads
    // as. Tracking a mason's shelf: 30 stone banked by tick 15k, 12 gold
    // by 33k, and then nothing but waiting on the twentieth loaf until
    // 42.8k — its larder sits between nought and six for forty thousand
    // ticks, because its own mines eat the rations. The bread was not a
    // price among three, it was the only price, and it bought a delay
    // rather than a decision. Halved it still hurts and no longer decides
    // alone.
    cost: {[GoodId.gold]: 12, [GoodId.stone]: 30, [GoodId.food]: 10},
    // The longest raising in the game by a factor of three. The build is
    // the point: a monument that goes up in a barracks' twenty-five seconds
    // is a purchase, and this has to be a thing rivals can see coming and
    // ride out to stop.
    buildTicks: 90 * S,
    // Deliberately soft for what it costs — nearer a barracks than the
    // castle's 750. Expensive to raise and cheap to break is what forces a
    // garrison onto the ground it stands on; a monument that defends itself
    // is a timer nobody can contest.
    hp: 240,
    // It watches, but it is not a watchtower: the workshop default rather
    // than the tower's 8. Nothing about this building is supposed to be an
    // eye on the ground it stands on.
    sight: 5.5,
    requiresTech: TechId.deepMining,
    // Laid empty and gilded as the carts arrive — see `raisedOnCredit`.
    // Measured before it was: the mason banked 30 stone by tick 15k and 12
    // gold by 33k, then waited on the twentieth loaf until 42.8k and laid
    // the site twelve ticks later. The bread was the whole gap, and the
    // raising nobody could see coming was the cost of it.
    raisedOnCredit: true,
    // No ground rule: it stands wherever its owner can find nine flat
    // tiles. It used to be pinned within four tiles of a gold seam, on the
    // reasoning that a monument ought to be a claim on contested ground —
    // but the contest is already in the price. Worldgen deals gold once and
    // never at home — in a rival valley it is the middle, under the bandit
    // camp, equidistant from every start (map.ts, mapFairness.test.ts); in
    // solo it is the classic ring twelve to eighteen tiles off a base that
    // sits at the centre itself — so the twelve gold in `cost` are a haul
    // wherever the plinth goes up. Pinning the SITE to the seam as well
    // only decided where the plinth stood, and on a rival map it decided it
    // the one way that made the win unplayable — a 240-hp building, raised
    // over ninety seconds, announced to every rival on its first delivery
    // (visibility.ts), standing on the ground furthest from anyone's
    // soldiers.
  },
  [B.roadSite]: {
    id: B.roadSite,
    name: 'Road',
    w: 1,
    h: 1,
    cost: {[GoodId.stone]: 1},
    buildTicks: 2 * S,
    hp: 1,
    sight: 5.5,
    sitePriority: 3,
    noBlock: true,
    isRoad: true,
    systemOnly: true,
  },
  [B.salvage]: {
    id: B.salvage,
    name: 'Salvage',
    // What a demolition leaves behind: the goods the building held and
    // half its materials, piled on the ground where it stood, waiting for
    // serfs to cart them home (the sale spawns it — see sellBuilding in
    // tick.ts — and logistics evacuates its whole stock). Nominal 1x1:
    // the sale stamps the wreck's real footprint onto the record, so the
    // ground stays occupied — and unbuildable — exactly until the last
    // good leaves and the pile clears itself.
    w: 1,
    h: 1,
    cost: {},
    buildTicks: 0,
    // Enough that a stray arrow doesn't torch the pile, little enough
    // that razing it deliberately is trivial. Combat never targets it on
    // its own (ankle-high goods are not a structure — see
    // nearestEnemyBuilding and the raid's pickTarget).
    hp: 60,
    sight: 0,
    // Piles are ankle-high; carriers step over them.
    noBlock: true,
    systemOnly: true,
  },
};

export function buildingDef(id: BuildingTypeId): BuildingDef {
  return BUILDING_DEFS[id];
}

/**
 * The tool a serf must be handed before he will take up this post — held in
 * the building's input buffer like a barracks weapon, consumed when the
 * worker binds, handed back when he is dismissed (never when he dies).
 * Buildings absent here need none: the mill, well and abbey keep no resident,
 * and the Smith is deliberately toolless because it is the only source of
 * tools — gating it is the one thing that could hard-lock a village.
 *
 * The hammer is missing on purpose too: it is a loan, not a hire — every
 * construction site borrows one (siteNeeds) and returns it at completion
 * or while halted, so hammers cap how many buildings rise at once. See
 * placeSite/deliver/releaseIdlePosts.
 */
export const TOOL_OF: Partial<Record<BuildingTypeId, GoodId>> = {
  [B.woodcutter]: GoodId.axe,
  [B.quarry]: GoodId.pickaxe,
  [B.ironMine]: GoodId.pickaxe,
  [B.silverMine]: GoodId.pickaxe,
  [B.goldMine]: GoodId.pickaxe,
  [B.wheatFarm]: GoodId.scythe,
  [B.bakery]: GoodId.cauldron,
  [B.brewery]: GoodId.cauldron,
  [B.fishery]: GoodId.rod,
};

/** Every good that is a tool — the strip of GOODS the Smith serves the
 * village with. Order follows GOODS so iteration stays deterministic. */
export const TOOL_GOODS = [
  GoodId.axe,
  GoodId.pickaxe,
  GoodId.scythe,
  GoodId.hammer,
  GoodId.cauldron,
  GoodId.rod,
] as const satisfies readonly GoodId[];

/** setBuildingRecipe sentinel: no standing order — the Smith forges
 * whatever tool the village most lacks (see resolveForgeIndex). This is
 * also what a fresh Smith does: recipeIndex undefined means auto. */
export const AUTO_RECIPE = -1;

/** Room left in this building's garrison, counting the man already walking
 * in. Zero for everything that holds no garrison at all. */
export function garrisonRoom(
  def: BuildingDef,
  b: {garrison?: number; recruitId?: number},
): number {
  if (!def.garrison) return 0;
  return (
    def.garrison.capacity -
    (b.garrison ?? 0) -
    (b.recruitId !== undefined ? 1 : 0)
  );
}

/** The gather recipe, if this building works the land. Undefined for
 * converters and for buildings with no recipe at all. */
export function gatherRecipeOf(
  def: BuildingDef,
): (Recipe & {kind: RecipeKindNs.gather}) | undefined {
  return def.recipe?.kind === RecipeKindNs.gather ? def.recipe : undefined;
}

/**
 * What this building feeds its worker, if anything: the ration on its
 * gather recipe. The one spelling of "does this post eat" — production
 * charges it, logistics stocks it, and the two must agree or a mine
 * calls for bread it will never swallow.
 */
export function rationOf(
  def: BuildingDef,
): {good: GoodId; per: number} | undefined {
  return gatherRecipeOf(def)?.ration;
}

/**
 * Whether this post wants its hand at `tick`. Every post does, always, but
 * a field in its winter: fallow under the snow there is nothing to cut,
 * sow or watch, so the farmer goes back to the serf pool for it (systems/
 * staffing.ts), his scythe to the castle, and the post calls both back
 * with the thaw. The spring is their walk home: back on the post before
 * the field is ripe, rather than recruited at the first sheaf against
 * every haul on the board.
 */
export function postInSeason(def: BuildingDef, tick: number): boolean {
  return (
    def.recipe?.kind !== RecipeKindNs.convert ||
    def.recipe.crop !== true ||
    farmSeasonAt(tick) !== FarmSeason.fallow
  );
}

/** The tile a gatherer searches outward from: its footprint center, floored.
 * Takes the origin rather than the building so a ghost under the cursor
 * measures its reach from exactly where the built hut would. */
export function gatherOrigin(
  def: BuildingDef,
  x: number,
  y: number,
): {x: number; y: number} {
  return {x: Math.floor(x + def.w / 2), y: Math.floor(y + def.h / 2)};
}

/** The active convert recipe: the fixed one, or the standing order the
 * building's recipeIndex names. Undefined for gatherers, storage — and for
 * a Smith on auto (recipeIndex unset), whose next recipe is not knowable
 * from the def alone; production and logistics resolve auto themselves. */
export function convertRecipeOf(
  def: BuildingDef,
  b?: {recipeIndex?: number},
): (Recipe & {kind: RecipeKindNs.convert}) | undefined {
  if (def.recipe?.kind === RecipeKindNs.convert) return def.recipe;
  if (b?.recipeIndex === undefined) return undefined;
  return def.recipeOptions?.[b.recipeIndex]?.recipe;
}

/**
 * What mending `missingHp` of this building costs: its build price (or the
 * notional `repairCost` for the ones nobody paid for), scaled by the share
 * of the building that is broken and by REPAIR_COST_SHARE, and rounded up
 * so no repair is ever free.
 *
 * Priced from the def alone, so the panel can quote the bill under the
 * cursor with exactly the arithmetic the sim will charge.
 */
export function repairBill(id: BuildingTypeId, missingHp: number): GoodAmounts {
  const def = buildingDef(id);
  const price = def.repairCost ?? def.cost;
  const share =
    Math.max(0, Math.min(1, missingHp / Math.max(def.hp, 1))) *
    REPAIR_COST_SHARE;
  const bill: GoodAmounts = {};
  for (const [good, n] of goodEntries(price)) {
    const owed = Math.ceil(n * share);
    if (owed > 0) bill[good] = owed;
  }
  return bill;
}

/** Every good this building can ever emit — evacuation must keep hauling
 * a weapon the smith no longer forges. */
export function outputGoodsOf(def: BuildingDef): GoodId[] {
  if (def.recipe) {
    return def.recipe.kind === RecipeKindNs.gather
      ? [def.recipe.output]
      : goodKeys(def.recipe.outputs);
  }
  const out = new Set<GoodId>();
  for (const opt of def.recipeOptions ?? []) {
    for (const g of goodKeys(opt.recipe.outputs)) out.add(g);
  }
  return [...out];
}

/** Every building, in id order — BUILDING_DEFS' own enumeration order. */
export const BUILDING_TYPES: readonly BuildingTypeId[] = [
  B.storehouse,
  B.banditCamp,
  B.woodcutter,
  B.quarry,
  B.house,
  B.well,
  B.wheatFarm,
  B.mill,
  B.bakery,
  B.fishery,
  B.brewery,
  B.ironMine,
  B.silverMine,
  B.goldMine,
  B.weaponsmith,
  B.abbey,
  B.barracks,
  B.archeryRange,
  B.guardTower,
  B.roadSite,
  B.salvage,
  B.monument,
];

/** The spelling of each id, for docs URLs and the strategist's prompt. */
export const BUILDING_KEYS: Readonly<Record<BuildingTypeId, string>> = {
  [B.storehouse]: 'storehouse',
  [B.banditCamp]: 'banditCamp',
  [B.woodcutter]: 'woodcutter',
  [B.quarry]: 'quarry',
  [B.house]: 'house',
  [B.well]: 'well',
  [B.wheatFarm]: 'wheatFarm',
  [B.mill]: 'mill',
  [B.bakery]: 'bakery',
  [B.fishery]: 'fishery',
  [B.brewery]: 'brewery',
  [B.ironMine]: 'ironMine',
  [B.silverMine]: 'silverMine',
  [B.goldMine]: 'goldMine',
  [B.weaponsmith]: 'weaponsmith',
  [B.abbey]: 'abbey',
  [B.barracks]: 'barracks',
  [B.archeryRange]: 'archeryRange',
  [B.guardTower]: 'guardTower',
  [B.roadSite]: 'roadSite',
  [B.salvage]: 'salvage',
  [B.monument]: 'monument',
};

const BUILDING_BY_KEY = new Map<string, BuildingTypeId>(
  BUILDING_TYPES.map(b => [BUILDING_KEYS[b], b]),
);

/** The id a spelling names, or undefined — the read side of BUILDING_KEYS. */
export function buildingFromKey(key: string): BuildingTypeId | undefined {
  return BUILDING_BY_KEY.get(key);
}
