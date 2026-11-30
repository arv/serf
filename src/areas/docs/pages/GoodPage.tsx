import {For, Show, type JSX} from 'solid-js';
import {
  BARROW_LOAD,
  FESTIVAL_SPEEDUP,
  SLED_LOAD,
} from '../../../sim/defs/balance.ts';
import * as BuildingTypeId from '../../../sim/defs/buildingTypeIdEnum.ts';
import * as GoodIdNs from '../../../sim/defs/goodIdEnum.ts';
import type {GoodId} from '../../../sim/defs/goods';
import * as TechId from '../../../sim/defs/techIdEnum.ts';
import {GoodIcon} from '../../../ui/icons';
import {buildingName, goodName, techName, unitName} from '../../../ui/names';
import {DocLink, Section} from '../components';
import {
  CONSUMED_BY,
  HIRE_SERF_COST,
  PRODUCED_BY,
  fmtRecipeRate,
  startStockOf,
  type ConsumerRef,
} from '../data';
import {GOOD_DESC} from '../descriptions';
import {Prose} from '../prose';
import {buildingHref, goodHref, techHref, unitHref} from '../routes';

// `entry`, not `ref`: ref is a reserved prop in Solid (element forwarding),
// and a component that borrows the name never receives the value.
function ConsumerLine(props: {entry: ConsumerRef}): JSX.Element {
  const r = props.entry;
  switch (r.kind) {
    case 'recipe':
      return (
        <li>
          An ingredient at the{' '}
          <DocLink href={buildingHref(r.building)}>
            {buildingName(r.building)}
          </DocLink>
          <Show when={r.requiresTech}>
            {tech => (
              <>
                {' '}
                (with{' '}
                <DocLink href={techHref(tech())}>{techName(tech())}</DocLink>)
              </>
            )}
          </Show>
        </li>
      );
    case 'construction':
      return (
        <li>
          Building material for the{' '}
          <DocLink href={buildingHref(r.building)}>
            {buildingName(r.building)}
          </DocLink>
        </li>
      );
    case 'repair':
      return (
        <li>
          Mends the{' '}
          <DocLink href={buildingHref(r.building)}>
            {buildingName(r.building)}
          </DocLink>
        </li>
      );
    case 'training':
      return (
        <li>
          Spent training a{' '}
          <DocLink href={unitHref(r.unit)}>{unitName(r.unit)}</DocLink> at the{' '}
          <DocLink href={buildingHref(r.building)}>
            {buildingName(r.building)}
          </DocLink>
        </li>
      );
    case 'tech':
      return (
        <li>
          Pays for the{' '}
          <DocLink href={techHref(r.tech)}>{techName(r.tech)}</DocLink> research
        </li>
      );
    case 'tool':
      return (
        <li>
          The tool that staffs the{' '}
          <DocLink href={buildingHref(r.building)}>
            {buildingName(r.building)}
          </DocLink>
        </li>
      );
    case 'weapon':
      return (
        <li>
          The weapon a{' '}
          <DocLink href={unitHref(r.unit)}>{unitName(r.unit)}</DocLink> is
          trained with
        </li>
      );
    case 'festival':
      return (
        <li>
          Drunk at the{' '}
          <DocLink href={buildingHref(BuildingTypeId.abbey)}>
            {buildingName(BuildingTypeId.abbey)}
          </DocLink>{' '}
          to hold a matsuri. Everyone works, and every soldier and tower fights
          ×{FESTIVAL_SPEEDUP} faster while it runs, once{' '}
          <DocLink href={techHref(TechId.festivals)}>
            {techName(TechId.festivals)}
          </DocLink>{' '}
          is researched
        </li>
      );
    case 'ration':
      return (
        <li>
          Kept in the casks at the{' '}
          <DocLink href={buildingHref(BuildingTypeId.barracks)}>
            {buildingName(BuildingTypeId.barracks)}
          </DocLink>{' '}
          and the{' '}
          <DocLink href={buildingHref(BuildingTypeId.archeryRange)}>
            {buildingName(BuildingTypeId.archeryRange)}
          </DocLink>{' '}
          once{' '}
          <DocLink href={techHref(TechId.aleRations)}>
            {techName(TechId.aleRations)}
          </DocLink>{' '}
          is researched, and each recruit drinks one and trains faster
        </li>
      );
    case 'hire':
      return <li>Hires a peasant ({HIRE_SERF_COST} silver each)</li>;
    case 'siteLoan':
      return (
        <li>
          Loaned to every construction site, and handed back at the topping-out
        </li>
      );
    case 'cartLoan':
      return r.good === GoodIdNs.sled ? (
        <li>
          Lent from the castle to a winter haul, which then moves up to{' '}
          {SLED_LOAD} of a good in one walk instead of one
        </li>
      ) : (
        <li>
          Lent from the castle to a haul outside winter and the thaw, which then
          moves up to {BARROW_LOAD} of a good in one walk instead of one
        </li>
      );
  }
}

export function GoodPage(props: {id: GoodId}): JSX.Element {
  const producers = PRODUCED_BY.get(props.id) ?? [];
  const consumers = CONSUMED_BY.get(props.id) ?? [];
  const start = startStockOf(props.id);
  return (
    <>
      <p class="crumb">
        <DocLink href="/docs/goods">Goods</DocLink>
      </p>
      <h1>
        <GoodIcon good={props.id} size={26} decorative /> {goodName(props.id)}
      </h1>
      <p class="lede">
        <Prose text={GOOD_DESC[props.id]} self={goodHref(props.id)} />
      </p>
      <Section title="Produced by">
        <Show
          when={producers.length > 0}
          fallback={<p class="lede">No building makes this.</p>}
        >
          <ul class="refs">
            <For each={producers}>
              {p => (
                <li>
                  <DocLink href={buildingHref(p.building)}>
                    {buildingName(p.building)}
                  </DocLink>{' '}
                  · {fmtRecipeRate(p.amount, p.durationTicks, p.crop)}
                  <Show when={p.via === 'forge'}> · on the forge menu</Show>
                  <Show when={p.requiresTech}>
                    {tech => (
                      <>
                        {' '}
                        · needs{' '}
                        <DocLink href={techHref(tech())}>
                          {techName(tech())}
                        </DocLink>
                      </>
                    )}
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Section>
      <Section title="Used by">
        <Show
          when={consumers.length > 0}
          fallback={<p class="lede">Nothing takes this.</p>}
        >
          <ul class="refs">
            <For each={consumers}>{c => <ConsumerLine entry={c} />}</For>
          </ul>
        </Show>
      </Section>
      <Show when={start > 0}>
        <Section title="Starting stock">
          <p class="lede">
            <Prose
              text={`The village opens with ${start} in the castle store.`}
            />
          </p>
        </Section>
      </Show>
    </>
  );
}
