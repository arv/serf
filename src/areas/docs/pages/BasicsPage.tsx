import {For, type JSX} from 'solid-js';
import type {Enum} from '../../../shared/enum.ts';
import {
  ABBEY_ALE_CAP,
  ALE_TRAIN_SPEEDUP,
  BARRACKS_ALE_CAP,
  BUILDING_DAMAGE_MULT,
  FESTIVAL_DURATION,
  FESTIVAL_SPEEDUP,
  FORGE_QUEUE_CAP,
  HIRE_QUEUE_CAP,
  HIRE_SERF_COST,
  HIRE_SERF_TICKS,
  RAID_CAP,
  REPAIR_COST_SHARE,
  REPAIR_MEND_TICKS,
  START_SERFS,
  START_STOCK,
  TICKS_PER_SECOND,
  TRAIN_QUEUE_CAP,
  WORKER_RESPAWN_TICKS,
  firstRaidTickFor,
  raidIntervalFor,
} from '../../../sim/defs/balance';
import {BUILDING_DEFS} from '../../../sim/defs/buildings';
import * as BuildingTypeId from '../../../sim/defs/buildingTypeIdEnum.ts';
import * as UnitClass from '../../../sim/defs/unitClassEnum.ts';
import {unitClassName} from '../../../ui/names';
import {CostList, Section, Stat, Stats} from '../components';
import {fmtSecs} from '../data';
import {Prose} from '../prose';

type UnitClass = Enum<typeof UnitClass>;

/** The map the raid clock is quoted against — the size every other number
 * in balance.ts was tuned on, and what firstRaidTickFor scales from. */
const CLASSIC_MAP = 64;

const CLASSES: UnitClass[] = [
  UnitClass.heavy,
  UnitClass.light,
  UnitClass.ranged,
];

export function BasicsPage(): JSX.Element {
  return (
    <>
      <h1>Basics</h1>
      <p class="lede">
        The core numbers: what a village opens with, what people cost, and when
        the raiders come. Per-building and per-unit figures live on their own
        pages.
      </p>
      <Section title="Opening">
        <Stats>
          <Stat label="Peasants">{START_SERFS}</Stat>
          <Stat label="Beds">
            {BUILDING_DEFS[BuildingTypeId.storehouse].housing}, in the castle
          </Stat>
          <Stat label="Stock">
            <CostList amounts={START_STOCK} />
          </Stat>
        </Stats>
      </Section>
      <Section title="People">
        <Stats>
          <Stat label="A peasant costs">{HIRE_SERF_COST} silver</Stat>
          <Stat label="…and walks in after">{fmtSecs(HIRE_SERF_TICKS)}</Stat>
          <Stat label="Hires waiting at once">{HIRE_QUEUE_CAP}</Stat>
          <Stat label="A lost worker returns after">
            {fmtSecs(WORKER_RESPAWN_TICKS)}
          </Stat>
          <Stat label="Training queue">{TRAIN_QUEUE_CAP}</Stat>
          <Stat label="Swordsmith queue">{FORGE_QUEUE_CAP}</Stat>
        </Stats>
      </Section>
      {/* The one rule about construction that is not a per-building number,
          and the one players most often have backwards: the price in the
          build menu is the bill, not the entry fee. */}
      <Section title="Building">
        <Stats>
          <Stat label="Placing a site costs">
            nothing. Every building goes up on credit
          </Stat>
          <Stat label="The price in the build menu">
            is what finishes the building, hauled to the site as it is produced
          </Stat>
          <Stat label="A frame rises">
            as far as its bill has been delivered; the last tick of work waits
            on the last load
          </Stat>
          <Stat label="Every site borrows">
            1 hammer, handed back when the roof goes on
          </Stat>
        </Stats>
      </Section>
      <Section title="Raids">
        <p class="lede">
          <Prose
            text={
              `Quoted for the classic ${CLASSIC_MAP}-tile map. Both clocks stretch with ` +
              `the map, since every haul on a bigger one walks proportionally further.`
            }
          />
        </p>
        <Stats>
          <Stat label="First wave">
            {fmtSecs(firstRaidTickFor(CLASSIC_MAP))}
          </Stat>
          <Stat label="Then every">
            {fmtSecs(raidIntervalFor(CLASSIC_MAP))}
          </Stat>
          <Stat label="Raiders per wave, at most">{RAID_CAP}</Stat>
          <For each={CLASSES}>
            {cls => (
              <Stat
                label={`A ${unitClassName(cls).toLowerCase()} blow against a wall`}
              >
                ×{BUILDING_DAMAGE_MULT[cls]} of what it does to a man
              </Stat>
            )}
          </For>
        </Stats>
      </Section>
      <Section title="Repairs">
        <Stats>
          <Stat label="Materials">
            {REPAIR_COST_SHARE * 100}% of the build cost, scaled to the damage
          </Stat>
          <Stat label="A full rebuild's masonry">
            {fmtSecs(REPAIR_MEND_TICKS)}
          </Stat>
        </Stats>
      </Section>
      <Section title="Sake">
        <Stats>
          <Stat label="A matsuri lasts">{fmtSecs(FESTIVAL_DURATION)}</Stat>
          <Stat label="While it runs, everyone works and every soldier fights">
            ×{FESTIVAL_SPEEDUP} faster
          </Stat>
          <Stat label="The pagoda keeps">{ABBEY_ALE_CAP} sake</Stat>
          <Stat label="Each training hall's cask holds">
            {BARRACKS_ALE_CAP} sake
          </Stat>
          <Stat label="A soldier who drinks trains">
            ×{ALE_TRAIN_SPEEDUP} faster
          </Stat>
        </Stats>
      </Section>
      <Section title="Time">
        <p class="lede">
          The game keeps time in ticks, {TICKS_PER_SECOND} to the second. Every
          duration in this guide is given in seconds.
        </p>
      </Section>
    </>
  );
}
