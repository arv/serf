import type {Enum} from '../../shared/enum.ts';
import {BUILDING_DEFS} from '../../sim/defs/buildings';
import * as BuildingTypeId from '../../sim/defs/buildingTypeIdEnum.ts';
import * as GoodId from '../../sim/defs/goodIdEnum.ts';
import * as RecipeKind from '../../sim/defs/recipeKindEnum.ts';
import {UNIT_DEFS} from '../../sim/defs/units';
import * as UnitTypeId from '../../sim/defs/unitTypeIdEnum.ts';
import type {BuildGroupLabel} from '../../ui/buildMenu';

type BuildingTypeId = Enum<typeof BuildingTypeId>;
type GoodId = Enum<typeof GoodId>;
type UnitTypeId = Enum<typeof UnitTypeId>;

/**
 * The one authored layer of the wiki: a sentence or two of flavor and
 * strategy per thing. These carry only what a table cannot.
 *
 * Where a sentence does want a number it reads it off the def rather than
 * spelling it out, because prose is exactly where a balance change goes
 * unnoticed: a description saying "ten beds" stays type-correct forever
 * after housing moves to twelve, and the guide would contradict the stats
 * card directly above it.
 *
 * Total Records on purpose: add a building, unit or good to the game and
 * this file refuses to compile until the wiki can say what it is. That is
 * the same completeness discipline BUILD_GROUPS keeps with its test, done
 * here by the type checker.
 */

/** What one turn of a building's fixed recipe yields. */
function yieldOf(building: BuildingTypeId, good: GoodId): number {
  const recipe = BUILDING_DEFS[building].recipe;
  return (
    (recipe?.kind === RecipeKind.convert ? recipe.outputs[good] : undefined) ??
    0
  );
}

/** What the Smith's recipe for `good` takes in `input`. */
function forgeCost(good: GoodId, input: GoodId): number {
  for (const option of BUILDING_DEFS[BuildingTypeId.weaponsmith]
    .recipeOptions ?? []) {
    if (option.recipe.outputs[good] !== undefined)
      return option.recipe.inputs[input] ?? 0;
  }
  return 0;
}

const BAKED = yieldOf(BuildingTypeId.bakery, GoodId.food);

/**
 * What each tab of the build ribbon is for, one sentence apiece.
 *
 * The guide groups the buildings exactly the way the ribbon does, and a
 * heading alone does not explain why a Silver Mine sits under Village or a
 * Gold Mine under Arms — the grouping is by what a building's output buys,
 * which is a rule a reader has to be told once. Keyed by BuildGroupLabel and
 * total, so a renamed or added tab cannot reach the guide unexplained.
 */
export const GROUP_DESC: Record<BuildGroupLabel, string> = {
  Village:
    'Homes, the two trades that raise them, and the Swordsmith that tools every other. With them go the Pagoda and the silver mine that pays for its research and for every hand you hire.',
  Food: 'The rice chain end to end, from the well that waters it to the oven. Two stand outside it: the fishery, which needs no chain at all, and the sake brewery, which bids against the mill for the same rice.',
  Arms: 'Iron out of the hillside, and the two yards that make soldiers of what the Swordsmith forges. The tower and the deep gold seam come later, when there is something worth defending and something worth gilding.',
};

export const BUILDING_DESC: Record<BuildingTypeId, string> = {
  [BuildingTypeId.storehouse]: `Your castle. It holds every good, sleeps ${BUILDING_DEFS[BuildingTypeId.storehouse].housing}, and losing it loses the game. Nothing to raise, and real stone to mend.`,
  [BuildingTypeId.banditCamp]:
    'Where the raids muster. The map places it and no player can. Burn it down and the raids stop coming from it.',
  [BuildingTypeId.woodcutter]:
    'Its resident walks to nearby trees and carries the timber home, so site it against a forest rather than a view.',
  [BuildingTypeId.quarry]:
    'Works exposed rock into building stone. Like every gatherer, it needs something already in reach before it will go up.',
  [BuildingTypeId.house]: `${BUILDING_DEFS[BuildingTypeId.house].housing} more beds. Cheap on purpose, so the question is when rather than whether.`,
  [BuildingTypeId.well]:
    'A shaft and a windlass, with nobody posted to it. Whoever needs water comes and draws it.',
  [BuildingTypeId.wheatFarm]:
    'Water in, standing rice out, but only at harvest: the field is sown in the fall, sleeps under the snow and comes up green with the thaw. The summer brings in the whole year’s rice, so the winter lives on what went into the castle, and the farmer goes off to haul until the thaw. The mill and the sake brewery both draw on it, so one farm rarely stays enough.',
  [BuildingTypeId.mill]:
    'Pounds rice into white rice, and keeps no resident. Through the harvest it is slower than the farm feeding it, so the summer’s surplus goes to the castle and the mill eats it down through the winter, when no farm cuts anything.',
  [BuildingTypeId.bakery]: `White Rice and water in, ${BAKED} rice balls out. The far end of the rice chain, and the best food rate in the game once the chain stands.`,
  [BuildingTypeId.fishery]:
    'One hut, one hand, and a pier that has to touch water. Nothing goes in, and the food comes out slowly.',
  [BuildingTypeId.brewery]:
    'Rice and water into sake, for the Pagoda’s matsuri and for the casks at the dojo and the range. It wants Brewing studied first, and it is priced in stone rather than wood.',
  [BuildingTypeId.ironMine]:
    'Cut into the hillside over an iron seam. Ironworking gates it, and every Swordsmith recipe but the yumi and the fishing rod starts here.',
  [BuildingTypeId.silverMine]:
    'The treasury. Silver pays for recruits and for every study, and nothing gates the mine, so a village can dig for coin from the first minute.',
  [BuildingTypeId.goldMine]:
    'The deep seam, opened by Deep Mining. Its gold has two buyers and no others: the Monument, and Gilded Arms.',
  [BuildingTypeId.weaponsmith]:
    'The only place tools and weapons come from. The roof is ungated so no village can lock itself out of tools, and the recipes are gated one at a time instead.',
  [BuildingTypeId.abbey]:
    'Where research happens, and where delivered sake becomes a matsuri. A study’s goods are carried here before the books open, so keep it within reach of your peasants. No resident.',
  [BuildingTypeId.barracks]:
    'Rice, a forged weapon and a walking peasant make a samurai or an ashigaru. The rally flag on its door is where the finished ones march.',
  [BuildingTypeId.archeryRange]:
    'Rice, a yumi and a peasant make an archer, on a queue of its own. Yumi and steel muster side by side rather than one behind the other. Like the dojo, it flies a rally flag for the finished ones.',
  [BuildingTypeId.guardTower]: `${BUILDING_DEFS[BuildingTypeId.guardTower].garrison?.capacity ?? 0} archers on the roof, hitting harder and farther than the same number on the grass. Until one is free, the levy holds it with stones.`,
  [BuildingTypeId.roadSite]:
    'A single tile of paving, placed by the Masonry road pass rather than by hand. When it finishes, the trail beneath it is stone for good.',
  [BuildingTypeId.monument]:
    'The other way to win: finish it and the valley is yours without razing a thing. Raise it wherever you like — the gold in its price is dug and carted from the seam either way. Every rival is told the moment the first load lands, and a half-built one has a fifth of its finished hit points.',
  [BuildingTypeId.salvage]:
    'What a demolition leaves behind: half the materials and everything the building held, piled where it stood. Peasants cart it to the stores, or a nearby site draws on it directly.',
};

export const UNIT_DESC: Record<UnitTypeId, string> = {
  [UnitTypeId.serf]:
    'Hauls every good, raises every building, and takes whatever post the village needs next. Order him to attack (A) and he fights at about a fifth of a raider’s output, and takes up room on the field for as long as that order stands.',
  [UnitTypeId.worker]:
    'A peasant who took a post. He lives at his building and works its trade, and the trade stops with the building.',
  [UnitTypeId.knight]:
    'The heavy line. Slow, armored, and the unit that walks through ashigaru.',
  [UnitTypeId.spearman]:
    'Fast and cheap, first to any fight, and the counter to archers. Melts against samurai.',
  [UnitTypeId.archer]: `Range ${UNIT_DEFS[UnitTypeId.archer].combat?.range ?? 0}, and the pick of a tower garrison. Kites samurai, and dies to anything light that reaches it.`,
  [UnitTypeId.bandit]:
    'The raiders’ line infantry. Light, quick, and fond of buildings that cannot fight back.',
  [UnitTypeId.banditArcher]:
    'The raiders’ yumi. Softer than yours, but a wave of them still outranges a village with no answer.',
  [UnitTypeId.marauder]:
    'The raiders’ heavy, near enough a samurai, and the sign a late wave means it. Bring yumi and walls, because yari are the wrong answer to armor.',
};

export const GOOD_DESC: Record<GoodId, string> = {
  [GoodId.water]: 'Drawn at the well. Rice, sake and the farm all start here.',
  [GoodId.wheat]:
    'The crop, cut only at harvest: what the winter grinds and brews is what the summer put by. It grinds into white rice and it brews into sake.',
  [GoodId.wood]:
    'Timber from the woodcutter. The first cost of nearly every roof, and the whole of a yumi.',
  [GoodId.stone]: 'Quarried rock. Walls, towers, millstones and roads.',
  [GoodId.iron]:
    'Ore out of the iron mine. The Swordsmith turns it into every serious weapon and most tools.',
  [GoodId.silver]:
    'The coin. It hires peasants and funds every study, and it is the one good every plan runs short of.',
  [GoodId.gold]:
    'The deep metal. It pays for the Monument and for Gilded Arms, and for nothing else.',
  [GoodId.sword]: `The samurai’s weapon, ${forgeCost(GoodId.sword, GoodId.iron)} iron to a haft. No katana, no samurai.`,
  [GoodId.spear]:
    'The ashigaru’s arm. Iron and wood, and the cheapest way to put a soldier in the field.',
  [GoodId.bow]: `${forgeCost(GoodId.bow, GoodId.wood)} wood and no iron, once Archery is read. The weapon a poor village can still field.`,
  [GoodId.ale]:
    'Brewed from rice and water. The Pagoda drinks it as matsuri, and with Sake Rations the dojo and the range drink it as faster training.',
  [GoodId.flour]:
    'Hulled and polished, halfway to the table. Only the bento kitchen wants it.',
  [GoodId.food]:
    'What soldiers train on and the village fights for. Baked at the oven, or pulled off the shore.',
  [GoodId.axe]:
    'The woodcutter’s tool. No axe in store, no new woodcutter staffed.',
  [GoodId.pickaxe]:
    'The digging tool, for the quarry and every mine. Wood and stone, never iron, so losing every pick can never lock the mines shut for good.',
  [GoodId.scythe]:
    'The farmer’s tool. One per farm, handed back if the post is ever dismissed. It spends the winter in the castle while the field lies fallow, and goes back out with the thaw.',
  [GoodId.hammer]:
    'The builder’s tool, loaned rather than owned. Every site borrows one and returns it at the topping-out, or when it is paused, so hammers cap how many roofs rise at once.',
  [GoodId.cauldron]: 'The tool of the bento kitchen and the sake brewery both.',
  [GoodId.rod]:
    'The fisher’s rod. Wood only, so the shore stays reachable for a village with no ore.',
  [GoodId.sled]:
    'Winter’s cart, kept at the castle. While the snow lies a peasant who takes one hauls four of a good in a single walk; without one he carries one in his arms. Put away for the thaw. Wood only.',
  [GoodId.wheelbarrow]:
    'The cart for the rest of the year, kept at the castle beside the sleds. From the thaw’s end to the first hard frost a peasant who takes one hauls two of a good in a single walk. Useless in the snow and in the thaw. One wood.',
};
