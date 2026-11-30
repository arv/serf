import type {PlayerSnap} from '../protocol/messages';
import type {Enum} from '../shared/enum.ts';
import {AI_STRATEGIES} from '../sim/defs/aiStrategies.ts';
import {BUILDING_DEFS, type BuildingTypeId} from '../sim/defs/buildings';
import * as GoodId from '../sim/defs/goodIdEnum.ts';
import {TECH_DEFS, type TechId} from '../sim/defs/techs';
import * as UnitClass from '../sim/defs/unitClassEnum.ts';
import * as UnitTypeId from '../sim/defs/unitTypeIdEnum.ts';
import {isPlayerOwner} from '../sim/entities.ts';
import type {TileResourceKind} from '../sim/map.ts';
import * as TileResource from '../sim/tileResourceEnum.ts';

type GoodId = Enum<typeof GoodId>;
type UnitClass = Enum<typeof UnitClass>;
type UnitTypeId = Enum<typeof UnitTypeId>;

/**
 * Display-name helpers. Buildings and techs carry their names and
 * descriptions on their defs; units and goods have no display fields, so
 * their name maps live here.
 */

export function buildingName(type: BuildingTypeId): string {
  return BUILDING_DEFS[type].name;
}

export function techName(id: TechId): string {
  return TECH_DEFS[id].name;
}

export function techDesc(id: TechId): string {
  return TECH_DEFS[id].desc;
}

const UNIT_NAMES: Record<UnitTypeId, string> = {
  [UnitTypeId.serf]: 'Peasant',
  [UnitTypeId.worker]: 'Worker',
  [UnitTypeId.knight]: 'Samurai',
  [UnitTypeId.spearman]: 'Spear Ashigaru',
  [UnitTypeId.archer]: 'Yumi Archer',
  [UnitTypeId.bandit]: 'Brigand',
  [UnitTypeId.banditArcher]: 'Brigand Archer',
  [UnitTypeId.marauder]: 'Oni Brute',
};

export function unitName(unit: UnitTypeId): string {
  return UNIT_NAMES[unit];
}

/**
 * Plurals, spelled out rather than suffixed: the selection card names a
 * squad of one kind as what it is ("6 Spearmen"), and an -s on the end of
 * every name gets that one wrong. `n` of 1 gives the singular back, so the
 * caller can hand over whatever it happens to be holding.
 */
const UNIT_PLURALS: Record<UnitTypeId, string> = {
  [UnitTypeId.serf]: 'Peasants',
  [UnitTypeId.worker]: 'Workers',
  [UnitTypeId.knight]: 'Samurai',
  [UnitTypeId.spearman]: 'Spear Ashigaru',
  [UnitTypeId.archer]: 'Yumi Archers',
  [UnitTypeId.bandit]: 'Brigands',
  [UnitTypeId.banditArcher]: 'Brigand Archers',
  [UnitTypeId.marauder]: 'Oni Brutes',
};

export function unitNamePlural(unit: UnitTypeId, n: number): string {
  return n === 1 ? UNIT_NAMES[unit] : UNIT_PLURALS[unit];
}

/** The arm of the triangle a soldier fights in. */
const UNIT_CLASS_NAMES: Record<UnitClass, string> = {
  [UnitClass.heavy]: 'Heavy',
  [UnitClass.light]: 'Light',
  [UnitClass.ranged]: 'Ranged',
};

export function unitClassName(cls: UnitClass): string {
  return UNIT_CLASS_NAMES[cls];
}

const GOOD_NAMES: Record<GoodId, string> = {
  [GoodId.water]: 'Water',
  [GoodId.wheat]: 'Rice',
  [GoodId.wood]: 'Wood',
  [GoodId.stone]: 'Stone',
  [GoodId.iron]: 'Iron',
  [GoodId.silver]: 'Silver',
  [GoodId.gold]: 'Gold',
  [GoodId.sword]: 'Katana',
  [GoodId.spear]: 'Yari',
  [GoodId.bow]: 'Yumi',
  [GoodId.ale]: 'Sake',
  [GoodId.flour]: 'White Rice',
  [GoodId.food]: 'Food',
  [GoodId.axe]: 'Axe',
  [GoodId.pickaxe]: 'Pickaxe',
  [GoodId.scythe]: 'Sickle',
  [GoodId.hammer]: 'Hammer',
  [GoodId.cauldron]: 'Kettle',
  [GoodId.rod]: 'Fishing Rod',
  [GoodId.sled]: 'Sled',
  [GoodId.wheelbarrow]: 'Wheelbarrow',
};

export function goodName(good: GoodId): string {
  return GOOD_NAMES[good];
}

/**
 * Who a seat is, in the words the rest of the game already uses for them:
 * an AI by the playbook it was dealt — the same name its heralds announce
 * it under — a human rival by its number, and the raiders by the one name
 * they answer to.
 *
 * Only a spectator asks. A live match's cards are all your own things, so
 * nothing there ever prints a seat's name; a replay's cards may be
 * anybody's, and a card that does not say whose is a card about a village
 * the player cannot place.
 */
export function seatName(
  owner: number,
  players: readonly PlayerSnap[],
): string {
  if (!isPlayerOwner(owner)) return 'Brigands';
  const strategy = players.find(p => p.id === owner)?.strategy;
  // A seat with no playbook is a person: either an opponent in a recorded
  // multiplayer match, or — before the deal existed — an AI from an older
  // save. Numbered from one, the way the seats are counted out loud.
  if (strategy === undefined) return `Player ${owner + 1}`;
  const name = AI_STRATEGIES[strategy].name;
  // Two seats can hold the same playbook: ?bots=abbot,abbot names it
  // twice, and a lobby can pick it twice (the deal itself never repeats
  // one — four playbooks cover MAX_PLAYERS seats). The name alone then
  // points at two villages, and a card, a chip or a herald that says "The
  // Abbot" says nothing. The seat number tells them apart, counted the
  // same way a person's is above.
  const twins = players.some(p => p.id !== owner && p.strategy === strategy);
  return twins ? `${name} (seat ${owner + 1})` : name;
}

/**
 * What a seam is called on screen. Plural, because every sentence that
 * reaches for one is talking about ground rather than a single tile ("no
 * iron seams within 4 tiles").
 *
 * Here rather than beside its caller because it is the build tooltip's
 * word for what a gatherer has to reach, and a tooltip is not the only
 * place that will ever want it.
 */
export const RESOURCE_NAMES: Partial<Record<TileResourceKind, string>> = {
  [TileResource.Wood]: 'woods',
  [TileResource.Rock]: 'rock outcrops',
  [TileResource.IronDep]: 'iron seams',
  [TileResource.SilverDep]: 'silver seams',
  [TileResource.GoldDep]: 'gold seams',
};
