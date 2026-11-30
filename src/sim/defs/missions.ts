import type {Enum} from '../../shared/enum.ts';
import type {GoodAmounts} from './goods.ts';
import * as MissionIdNs from './missionIdEnum.ts';

export type MissionId = Enum<typeof MissionIdNs>;
import * as PlayerKind from '../playerKindEnum.ts';
import * as AiStrategyId from './aiStrategyIdEnum.ts';
import * as BuildingTypeId from './buildingTypeIdEnum.ts';
import * as GoodId from './goodIdEnum.ts';
import * as ObjectiveKindNs from './objectiveKindEnum.ts';
import * as TechId from './techIdEnum.ts';

type AiStrategyId = Enum<typeof AiStrategyId>;
type BuildingTypeId = Enum<typeof BuildingTypeId>;
type GoodId = Enum<typeof GoodId>;
type PlayerKind = Enum<typeof PlayerKind>;
type TechId = Enum<typeof TechId>;

export type ObjectiveKind = Enum<typeof ObjectiveKindNs>;

/**
 * The campaign: seven commissions that double as the tutorial. Each mission is
 * an authored map plus a recipe of overrides — start-stock and raid-clock
 * overrides, a few pre-built buildings — and a checklist of objectives the
 * sim itself judges (systems/objectives.ts, victory.ts).
 *
 * The maps are checked-in serf-map files (defs/maps/<id>.json), and they
 * are COMPOSED rather than rolled: each one is a recipe in
 * tools/mapAuthor/missions/, a valley shaped around the lesson its
 * mission teaches — the woods on one side of the town and the stone on
 * the other, the river the bread chain is built along, the one gap the
 * raid walks through. Rebuild them with tools/authorMissionMaps.ts, read
 * them back with tools/mapPreview.ts, and see defs/maps/README.md. The
 * files are NOT imported here — they're a quarter of a megabyte each, and
 * this table rides in every bundle that touches the sim: missionMaps.ts
 * holds the code-split doorway, and createWorldAsync fetches a map only
 * when its mission boots.
 *
 * Pure data, like the AI playbooks next door: the sim resolves a mission by
 * id on whichever host owns the world, so two hosts reading the same table
 * must see the same mission. Hints are NOT here — they speak presentation
 * language (which panel is open, what the cursor holds) and live with the
 * UI in src/ui/hints.ts. The sim knows whether you have won; only the UI
 * knows how to help you.
 */

/**
 * One win requirement. Every spec is a stateless predicate over the world —
 * a count, a stock level, a tech in the list, a camp razed. No counters and
 * no accumulators, so the only mission state the save carries is the latch
 * bits (World.objectivesDone).
 */
export type ObjectiveSpec =
  | {kind: ObjectiveKindNs.building; type: BuildingTypeId; count: number}
  | {kind: ObjectiveKindNs.stock; good: GoodId; amount: number}
  | {kind: ObjectiveKindNs.research; tech: TechId}
  | {kind: ObjectiveKindNs.population; count: number}
  | {kind: ObjectiveKindNs.soldiers; count: number}
  | {kind: ObjectiveKindNs.razeCamp};

/** A building already standing when the mission opens, looked for at
 * castle-origin + offset and spiralled outward from there until the ordinary
 * placement rules accept it (see placePrebuilt in world.ts). */
export interface PrebuiltSpec {
  type: BuildingTypeId;
  dx: number;
  dy: number;
}

export interface MissionDef {
  id: MissionId;
  title: string;
  /** The commission, read from the briefing card. */
  briefing: string;
  /** One line for the mission-select list. */
  tagline: string;
  /** Not the ground (that's the mission's map file, and these days not
   * even the ghost of it): the seed deals unnamed AI seats their
   * playbooks and starts the world's own rng — raid waves, and the corner
   * search a mission without a campSpot falls back on. The authored
   * ground lives at defs/maps/<id>.json, loaded on demand through
   * missionMaps.ts — the file owns the terrain, resources, heights, grid
   * size, and start positions. */
  seed: number;
  players: {kind: PlayerKind; strategy?: AiStrategyId}[];
  bandits: boolean;
  /** Bandit camp footprint origin (3×3), tried first — pinned so a map
   * tweak can't silently move the enemy the balance was proven against.
   * The classic seed-driven corner search stays behind it as the repair
   * for a tweak that blocked the spot. Bandit missions only. */
  campSpot?: {x: number; y: number};
  /** Overrides FIRST_RAID_TICK (bandit missions only). */
  firstRaidTick?: number;
  /** Overrides START_SERFS for the human seat. */
  startSerfs?: number;
  /** Overrides START_STOCK for the human seat. */
  startStock?: GoodAmounts;
  /** Granted to the human seat as already-researched. */
  startTechs?: TechId[];
  prebuilt?: PrebuiltSpec[];
  /** All must hold at once been-met (they latch) for the win. Empty list =
   * no checklist; the ordinary elimination rules decide the match. */
  objectives: {spec: ObjectiveSpec; label: string}[];
}

export const MISSION_DEFS: Record<MissionId, MissionDef> = {
  [MissionIdNs.clearing]: {
    id: MissionIdNs.clearing,
    title: 'The Clearing',
    briefing:
      'The crown grants you a valley and six hands. Wood for the axe, ' +
      'stone for the hearth, and beds for the hands you hire. Put a roof ' +
      'over them, reeve, and lay in timber for what comes next.',
    tagline: 'Raise a camp: wood, stone, and beds.',
    // Nothing about the valley any more — see `seed` above. The ground is
    // authored (mapAuthor/missions/clearing.ts): a clearing with the
    // treeline west, the stone shoulder east, and the meadow south of the
    // keep left empty for the houses. The taught line wins it inside a
    // fifth of the 36k budget.
    seed: 106,
    players: [{kind: PlayerKind.human}],
    bandits: false,
    startSerfs: 6,
    // Below the default 36 wood / 8 serfs on purpose: the wood loop and the
    // hire button must be needed, not optional. With no raids the 8-serf
    // balance floor doesn't apply.
    // Tools for the two posts this mission teaches, and hammers for its
    // sites — the tool economy itself is mission 4's lesson, not this one's.
    //
    // The third pick and the bread are the seam's kit, not a third lesson.
    // `hard` scales this larder to 70% (scaleStartStock) and takes a hand
    // out of the yard, which leaves 17 silver against a checklist that
    // costs 24 — two hires short, with no way in the world to earn the
    // difference. The map answers that with a silver seam a valley
    // north-east (mapAuthor/missions/clearing.ts), and a seam is only an
    // answer if the village can work it: a mine binds a pick like the
    // quarry does, and a mine eats (MINE_RATION_PER). So the crown sends
    // a spare pick and a few loaves with the commission, the way it sends
    // the picks and the bread in mission 3.
    //
    // Priced at the tier that needs them rather than the printed game:
    // 3 picks and 8 food scale to 2 and 6 on `hard` — one pick for the
    // quarry and one for the shaft, and six loaves against the eight
    // loads two hires cost. On `normal` the purse still covers the
    // checklist outright and this is a larder nobody has to touch.
    startStock: {
      [GoodId.wood]: 20,
      [GoodId.stone]: 6,
      [GoodId.silver]: 24,
      [GoodId.food]: 8,
      [GoodId.axe]: 1,
      [GoodId.pickaxe]: 3,
      [GoodId.hammer]: 2,
    },
    objectives: [
      {
        spec: {
          kind: ObjectiveKindNs.building,
          type: BuildingTypeId.woodcutter,
          count: 1,
        },
        label: 'Raise a Woodcutter',
      },
      {
        spec: {
          kind: ObjectiveKindNs.building,
          type: BuildingTypeId.quarry,
          count: 1,
        },
        label: 'Raise a Quarry',
      },
      {
        spec: {
          kind: ObjectiveKindNs.building,
          type: BuildingTypeId.house,
          count: 1,
        },
        label: 'Raise a House',
      },
      // Eleven, one past the castle's ten beds: the house objective is
      // load-bearing (population is beds), not a checkbox. Five hires at
      // 4 silver each out of the 24 the mission opens with — or, at a tier
      // that opens the purse lighter, the last of them out of the hill.
      {
        spec: {kind: ObjectiveKindNs.population, count: 11},
        label: 'Grow the village to 11',
      },
      {
        spec: {kind: ObjectiveKindNs.stock, good: GoodId.wood, amount: 30},
        label: 'Lay in 30 wood at the Castle',
      },
    ],
  },

  [MissionIdNs.breadAndWater]: {
    id: MissionIdNs.breadAndWater,
    title: 'Rice and Water',
    briefing:
      'An army marches on its stomach, and yours does not exist yet. The ' +
      'crown sends you upriver to learn the other half of husbandry: ' +
      'water and rice, mill and oven. Learn to bake, reeve.',
    tagline: 'Stand up the food chain and fill the larder.',
    seed: 202,
    players: [{kind: PlayerKind.human}],
    bandits: false,
    startStock: {
      [GoodId.wood]: 40,
      [GoodId.stone]: 12,
      [GoodId.silver]: 12,
      [GoodId.axe]: 1,
      [GoodId.pickaxe]: 1,
      [GoodId.scythe]: 1,
      [GoodId.cauldron]: 1,
      [GoodId.hammer]: 2,
    },
    objectives: [
      {
        spec: {
          kind: ObjectiveKindNs.building,
          type: BuildingTypeId.well,
          count: 1,
        },
        label: 'Raise a Well',
      },
      {
        spec: {
          kind: ObjectiveKindNs.building,
          type: BuildingTypeId.wheatFarm,
          count: 1,
        },
        label: 'Raise a Paddy Field',
      },
      {
        spec: {
          kind: ObjectiveKindNs.building,
          type: BuildingTypeId.mill,
          count: 1,
        },
        label: 'Raise a Mill',
      },
      {
        spec: {
          kind: ObjectiveKindNs.building,
          type: BuildingTypeId.bakery,
          count: 1,
        },
        label: 'Raise a Bento Kitchen',
      },
      {
        spec: {kind: ObjectiveKindNs.stock, good: GoodId.food, amount: 12},
        label: 'Lay in 12 food at the Castle',
      },
    ],
  },

  [MissionIdNs.ledger]: {
    id: MissionIdNs.ledger,
    title: "The Pagoda's Ledger",
    briefing:
      'Learning costs silver, and silver comes out of a hill. The monk ' +
      'will sell you his letters. The hill will sell you nothing, so start ' +
      'digging. The crown expects yari it did not pay the smiths for.',
    tagline: 'Silver, scholarship, iron, and a working forge.',
    seed: 303,
    players: [{kind: PlayerKind.human}],
    bandits: false,
    startSerfs: 10,
    // Picks for both taught mines on top of the prebuilt camp's own kit —
    // and a larder to feed them. A mine eats (MINE_RATION_PER), and this
    // commission's prebuilt camp stops at the wheat farm mission 2 ended
    // on, so the crown sends the bread with the picks: enough to see both
    // shafts through the checklist. A reeve who dawdles past it already
    // knows what to do about it — the mill and the oven were the last
    // lesson, and the well and the field are already standing.
    startStock: {
      [GoodId.wood]: 50,
      [GoodId.stone]: 20,
      [GoodId.wheat]: 12,
      [GoodId.food]: 20,
      [GoodId.silver]: 10,
      [GoodId.axe]: 1,
      [GoodId.pickaxe]: 3,
      [GoodId.scythe]: 1,
      [GoodId.hammer]: 3,
    },
    // The player should not re-play missions 1-2: the camp they taught is
    // already standing.
    prebuilt: [
      {type: BuildingTypeId.woodcutter, dx: -6, dy: -2},
      {type: BuildingTypeId.quarry, dx: 6, dy: -3},
      {type: BuildingTypeId.house, dx: -5, dy: 4},
      {type: BuildingTypeId.well, dx: 5, dy: 4},
      {type: BuildingTypeId.wheatFarm, dx: 8, dy: 2},
    ],
    objectives: [
      {
        spec: {
          kind: ObjectiveKindNs.building,
          type: BuildingTypeId.abbey,
          count: 1,
        },
        label: 'Raise a Pagoda',
      },
      {
        spec: {
          kind: ObjectiveKindNs.building,
          type: BuildingTypeId.silverMine,
          count: 1,
        },
        label: 'Dig a Silver Mine',
      },
      // Forces Cobbled Boots first — the tree's prereq line teaches itself.
      {
        spec: {kind: ObjectiveKindNs.research, tech: TechId.ironworking},
        label: 'Research Ironworking',
      },
      {
        spec: {
          kind: ObjectiveKindNs.building,
          type: BuildingTypeId.ironMine,
          count: 1,
        },
        label: 'Dig an Iron Mine',
      },
      {
        spec: {
          kind: ObjectiveKindNs.building,
          type: BuildingTypeId.weaponsmith,
          count: 1,
        },
        label: 'Raise a Swordsmith',
      },
      {
        spec: {kind: ObjectiveKindNs.stock, good: GoodId.spear, amount: 4},
        label: 'Forge 4 yari',
      },
    ],
  },

  [MissionIdNs.hammerAndHaft]: {
    id: MissionIdNs.hammerAndHaft,
    title: 'Hammer and Haft',
    briefing:
      'The last reeve’s people left in the night and took every axe and ' +
      'pick with them. The huts still stand, woodcutter and quarry and ' +
      'field and oven, and a mine cut into the eastern hill. Not one of ' +
      'them will draw a soul until there is a tool on its peg. Raise a ' +
      'Swordsmith and put the valley back to work. You have one hammer of your ' +
      'own, so mind who you lend it to.',
    tagline: 'Bare racks. Forge the tools the valley works with.',
    // The ground is authored (mapAuthor/missions/hammerAndHaft.ts): a
    // closed bowl with the whole abandoned village on its floor, timber
    // and rock inside the opening sight, and the ore a short walk east in
    // the hill the briefing names — the shape this mission needs, since
    // every post the player is tooling up already stands on it.
    seed: 350,
    players: [{kind: PlayerKind.human}],
    bandits: false,
    // A village this size is six posts and the haulage between them.
    startSerfs: 12,
    // The bare rack, and the whole puzzle: no axe, no pickaxe, no scythe,
    // no cauldron, and exactly one hammer — the reeve's own. That hammer
    // is what raises the Smith (a site borrows one and gives it back at
    // topping-out), and the four iron is what the Smith has to work with
    // until the mine is manned. The pickaxe costs no iron on purpose
    // (buildings.ts says why), so the way out of a bare rack is always to
    // forge the pick first and let the hill pay for the rest.
    startStock: {
      [GoodId.wood]: 30,
      [GoodId.stone]: 15,
      [GoodId.iron]: 4,
      [GoodId.silver]: 6,
      [GoodId.hammer]: 1,
    },
    // Research was mission 3's lesson; the forge recipes it opened are
    // granted here so the tools themselves are the only puzzle.
    startTechs: [TechId.cobbledBoots, TechId.ironworking],
    // The predecessor's village, standing and idle. No Smith among them:
    // that is the one roof this mission is about.
    prebuilt: [
      {type: BuildingTypeId.woodcutter, dx: -6, dy: -2},
      {type: BuildingTypeId.quarry, dx: 5, dy: -6},
      {type: BuildingTypeId.house, dx: -5, dy: 4},
      {type: BuildingTypeId.well, dx: 4, dy: 4},
      {type: BuildingTypeId.wheatFarm, dx: 8, dy: 3},
      {type: BuildingTypeId.mill, dx: -3, dy: 7},
      {type: BuildingTypeId.bakery, dx: 2, dy: 7},
      {type: BuildingTypeId.ironMine, dx: 12, dy: -3},
    ],
    // Every line past the first is a post that cannot produce until its
    // tool hangs on the peg: the mine wants a pickaxe, the woodcutter an
    // axe, the field a scythe and the oven a cauldron. The checklist asks
    // for what those posts make rather than for the tools themselves,
    // because a forged tool is hauled to whichever post is calling for it
    // — it reaches the castle shelf only once nothing is waiting on it.
    objectives: [
      {
        spec: {
          kind: ObjectiveKindNs.building,
          type: BuildingTypeId.weaponsmith,
          count: 1,
        },
        label: 'Raise a Swordsmith',
      },
      {
        spec: {kind: ObjectiveKindNs.stock, good: GoodId.iron, amount: 12},
        label: 'Lay in 12 iron at the Castle',
      },
      {
        spec: {kind: ObjectiveKindNs.stock, good: GoodId.wood, amount: 45},
        label: 'Lay in 45 wood at the Castle',
      },
      {
        spec: {kind: ObjectiveKindNs.stock, good: GoodId.food, amount: 12},
        label: 'Lay in 12 food at the Castle',
      },
      // The one the auto-forge will never do for you: a hammer is wanted
      // by a site, so a village with nothing rising wants none, and the
      // fire goes cold. Three is a batch queued by hand at the forge menu
      // — two of them, since the hammer the mission opens with comes back
      // off the Smith's own site when the roof goes on. Three on the shelf
      // is three sites that can rise at once.
      {
        spec: {kind: ObjectiveKindNs.stock, good: GoodId.hammer, amount: 3},
        label: 'Lay in 3 hammers at the Castle',
      },
    ],
  },

  [MissionIdNs.levy]: {
    id: MissionIdNs.levy,
    title: 'The Levy',
    briefing:
      'Word from the pass: brigands have made camp in the wilds, and they ' +
      'know the road to your gate better than your levy knows its drill. ' +
      'The crown expects them gone. Raise the dojo, feed your ' +
      'soldiers, and answer for the valley.',
    tagline: 'Face the first raid, then take the camp.',
    // The raid's road is the map's whole argument now
    // (mapAuthor/missions/levy.ts): a rock spur off the western wall and
    // another off the northern hills, and one gap between them on the
    // diagonal to the camp. Everything that comes for the town walks it.
    seed: 406,
    players: [{kind: PlayerKind.human}],
    bandits: true,
    campSpot: {x: 43, y: 43},
    // Five minutes — the point of this mission IS the raid, arriving before
    // the player feels ready. (Default is nine.)
    firstRaidTick: 6000,
    startSerfs: 12,
    startStock: {
      [GoodId.wood]: 30,
      [GoodId.stone]: 15,
      [GoodId.food]: 10,
      [GoodId.iron]: 6,
      [GoodId.silver]: 25,
      [GoodId.spear]: 2,
      [GoodId.sword]: 1,
      // The standing camp's kit: every prebuilt post staffs itself while
      // the player worries about the raid, not about racks.
      [GoodId.axe]: 1,
      [GoodId.pickaxe]: 2,
      [GoodId.scythe]: 1,
      [GoodId.cauldron]: 1,
      [GoodId.hammer]: 2,
    },
    // Research was mission 3's lesson; here it is already done.
    startTechs: [TechId.soldiery, TechId.cobbledBoots, TechId.ironworking],
    prebuilt: [
      {type: BuildingTypeId.woodcutter, dx: -6, dy: -2},
      {type: BuildingTypeId.quarry, dx: 6, dy: -3},
      {type: BuildingTypeId.house, dx: -5, dy: 4},
      {type: BuildingTypeId.house, dx: -8, dy: 0},
      {type: BuildingTypeId.well, dx: 5, dy: 4},
      {type: BuildingTypeId.wheatFarm, dx: 8, dy: 2},
      {type: BuildingTypeId.mill, dx: -3, dy: 7},
      {type: BuildingTypeId.bakery, dx: 2, dy: 7},
      {type: BuildingTypeId.silverMine, dx: 0, dy: -8},
      {type: BuildingTypeId.abbey, dx: 8, dy: -1},
    ],
    objectives: [
      {
        spec: {
          kind: ObjectiveKindNs.building,
          type: BuildingTypeId.barracks,
          count: 1,
        },
        label: 'Raise a Kendo Dojo',
      },
      {
        spec: {kind: ObjectiveKindNs.soldiers, count: 6},
        label: 'Field 6 soldiers at once',
      },
      {spec: {kind: ObjectiveKindNs.razeCamp}, label: 'Raze the brigand camp'},
    ],
  },

  [MissionIdNs.holdTheValley]: {
    id: MissionIdNs.holdTheValley,
    title: 'Hold the Valley',
    briefing:
      'No more letters from the crown, and no more lessons. The valley is ' +
      'yours to keep or lose. The brigands will come in waves until their ' +
      'camp is ash, so see that your castle outlives it.',
    tagline: 'The full game, with no help and no headstart.',
    // The campaign's signature valley, and the only authored map that has
    // to hold a long game rather than teach one lesson: a firth west,
    // hill country east, and the beck with its two fords between the
    // valley and the bandits' heath (mapAuthor/missions/holdTheValley.ts).
    seed: 17,
    players: [{kind: PlayerKind.human}],
    bandits: true,
    campSpot: {x: 106, y: 106},
    objectives: [
      {spec: {kind: ObjectiveKindNs.razeCamp}, label: 'Raze the brigand camp'},
    ],
  },

  [MissionIdNs.gildedValley]: {
    id: MissionIdNs.gildedValley,
    title: 'The Gilded Valley',
    briefing:
      'There is gold at the far end of this valley, and the crown has ' +
      'tired of being told about camps. Dig it, gild a monument with it, ' +
      'and finish it — raise it where you please. The brigands will hear ' +
      'the first cartload land, and so will everyone else. Raze them or ' +
      'outwork them, reeve. The commission is the stone.',
    tagline: 'Win by finishing a Monument, not by razing a camp.',
    // The ground is the argument (mapAuthor/missions/gildedValley.ts): the
    // town's own trades are all within a dozen tiles, and the gold knap is
    // out at the far south-east with a levelled shelf beside it. The only
    // long haul on the map is the one this mission is about — the gold
    // itself, whichever end of that road the plinth goes up on. The shelf
    // is an offer now rather than the rule it was drawn for: the Monument
    // has no ground rule any more (defs/buildings.ts), so raising it out
    // there trades the carts' road for the soldiers'.
    seed: 507,
    players: [{kind: PlayerKind.human}],
    bandits: true,
    // Off the town-to-knap diagonal on purpose: the raiders' road crosses
    // the builders' road, but the camp is not a gate on it. Razing it is a
    // way to buy quiet, not the way to win.
    //
    // Forty-four tiles out, the same march the Levy and Hold the Valley
    // ask for, and deliberately equidistant from the keep (43.9) and the
    // shelf above the seam (44.0) — the raiders threaten the haul and the
    // town alike. A nearer camp is not a harder mission but a broken one: the
    // guards' reach covers the ground the town wants to work, and serfs
    // walk into it and die by the dozen long before the first wave.
    campSpot: {x: 112, y: 52},
    // No raid-clock override: the default is already the longest peace in
    // the game (FIRST_RAID_TICK scaled to the 96-tile playfield, so about
    // fifteen minutes), and this mission is long by design — the clock
    // should not be the thing that makes it so. An earlier draft set
    // 10_800 here under the impression it was granting the full nine
    // minutes; it was taking away six.
    startSerfs: 14,
    startStock: {
      [GoodId.wood]: 40,
      [GoodId.stone]: 25,
      [GoodId.food]: 14,
      [GoodId.iron]: 8,
      [GoodId.silver]: 30,
      [GoodId.spear]: 3,
      [GoodId.sword]: 1,
      // The standing town's kit, plus the spare picks the two mines this
      // commission asks for want: the prebuilt quarry and silver mine hold
      // one each, the Iron Mine a player digs for Deep Mining takes a
      // third, and the Gold Mine — the whole point of the map — takes a
      // fourth. Short of that the mine stands finished and unstaffed, and
      // the Monument waits forever on twelve gold that never comes.
      [GoodId.axe]: 1,
      [GoodId.pickaxe]: 4,
      [GoodId.scythe]: 1,
      [GoodId.cauldron]: 1,
      [GoodId.rod]: 1,
      [GoodId.hammer]: 3,
    },
    // Everything the earlier commissions taught, already learned. What is
    // NOT granted is Deep Mining: opening the gold is the first thing this
    // mission asks for, and it is on the checklist below.
    startTechs: [
      TechId.soldiery,
      TechId.cobbledBoots,
      TechId.ironworking,
      TechId.archery,
    ],
    // A working town, so the player's whole attention is on the far end of
    // the valley rather than on re-teaching the bread chain.
    prebuilt: [
      {type: BuildingTypeId.woodcutter, dx: -8, dy: -2},
      {type: BuildingTypeId.quarry, dx: -2, dy: -9},
      {type: BuildingTypeId.house, dx: -5, dy: 5},
      {type: BuildingTypeId.house, dx: -8, dy: 2},
      {type: BuildingTypeId.well, dx: 4, dy: 5},
      {type: BuildingTypeId.wheatFarm, dx: 7, dy: 3},
      {type: BuildingTypeId.mill, dx: -2, dy: 8},
      {type: BuildingTypeId.bakery, dx: 3, dy: 8},
      {type: BuildingTypeId.silverMine, dx: -7, dy: -13},
      {type: BuildingTypeId.abbey, dx: 6, dy: -3},
      {type: BuildingTypeId.barracks, dx: -4, dy: -5},
      {type: BuildingTypeId.weaponsmith, dx: 2, dy: -6},
    ],
    // Three lines, and they are the three steps of the economic win: open
    // the seam, work it, finish the thing it is for. The Monument's own
    // completion also ends the match outright (systems/victory.ts), so the
    // last line is belt and braces — but it is the line that says what the
    // commission IS, and a checklist that stopped at "mine some gold"
    // would read like the crown lost interest.
    objectives: [
      {
        spec: {kind: ObjectiveKindNs.research, tech: TechId.deepMining},
        label: 'Research Deep Mining',
      },
      {
        spec: {
          kind: ObjectiveKindNs.building,
          type: BuildingTypeId.goldMine,
          count: 1,
        },
        label: 'Cut a Gold Mine into the knap',
      },
      {
        spec: {
          kind: ObjectiveKindNs.building,
          type: BuildingTypeId.monument,
          count: 1,
        },
        label: 'Raise the Monument',
      },
    ],
  },
  [MissionIdNs.rivalBanner]: {
    id: MissionIdNs.rivalBanner,
    title: 'The Rival Banner',
    briefing:
      'A rival reeve claims the far end of the valley. Two banners, one ' +
      'charter, and the crown does not care which of you it honors. The ' +
      'brigands in the middle care even less. Last banner standing.',
    tagline: 'Bonus: your first rival. Last banner standing.',
    // The one map that has to be FAIR, so it is the one authored as a half
    // and mirrored: every landform, stand and seam is laid against the
    // north-western banner and repeated at its half-turn about the middle
    // of the grid, the valley's own grain included
    // (mapAuthor/missions/rivalBanner.ts — missionMaps.test.ts holds it to
    // exact symmetry). The camp sits on the line the two are equidistant
    // from, which is why its footprint is off-centre.
    seed: 12,
    players: [
      {kind: PlayerKind.human},
      {kind: PlayerKind.ai, strategy: AiStrategyId.steward},
    ],
    bandits: true,
    campSpot: {x: 76, y: 73},
    // No checklist: the ordinary last-faction-standing rules decide it.
    objectives: [],
  },
};

/** Campaign order; mission k unlocks when k-1 is complete (UI-enforced). */
export const MISSION_ORDER: MissionId[] = [
  MissionIdNs.clearing,
  MissionIdNs.breadAndWater,
  MissionIdNs.ledger,
  MissionIdNs.hammerAndHaft,
  MissionIdNs.levy,
  MissionIdNs.holdTheValley,
  MissionIdNs.gildedValley,
  MissionIdNs.rivalBanner,
];

/** The mission after this one, for the end card's Continue button. */
export function nextMissionId(id: MissionId): MissionId | undefined {
  return MISSION_ORDER[MISSION_ORDER.indexOf(id) + 1];
}

/**
 * One mission id, or undefined. The gate for anything a player can write —
 * a URL is hand-editable and must not name a mission that does not exist.
 * `Object.hasOwn`, because MISSION_DEFS['constructor'] is truthy through
 * the prototype (same rule as parseStrategyId).
 */
export function parseMissionId(raw: unknown): MissionId | undefined {
  if (typeof raw === 'string') return MISSION_BY_KEY.get(raw);
  // ...or the id, for the same reason parseStrategyId takes one: a replay's
  // config head is the WorldConfig as it stood, while ?mission and a save's
  // metadata head are words a person reads.
  return typeof raw === 'number' && Object.hasOwn(MISSION_KEYS, raw)
    ? (raw as MissionId)
    : undefined;
}

/**
 * The spelling of each mission id. The id is a number inside the sim, but
 * it is a word everywhere a person meets it — the ?mission parameter, a
 * save file's metadata head — and those are formats, not internals.
 */
export const MISSION_KEYS: Readonly<Record<MissionId, string>> = {
  [MissionIdNs.clearing]: 'clearing',
  [MissionIdNs.breadAndWater]: 'breadAndWater',
  [MissionIdNs.ledger]: 'ledger',
  [MissionIdNs.hammerAndHaft]: 'hammerAndHaft',
  [MissionIdNs.levy]: 'levy',
  [MissionIdNs.holdTheValley]: 'holdTheValley',
  [MissionIdNs.gildedValley]: 'gildedValley',
  [MissionIdNs.rivalBanner]: 'rivalBanner',
};

const MISSION_BY_KEY = new Map<string, MissionId>(
  MISSION_ORDER.map(id => [MISSION_KEYS[id], id]),
);
