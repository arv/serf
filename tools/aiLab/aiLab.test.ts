import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, expect, it} from 'vitest';
import {parseAdvice} from '../../src/ai/advice.ts';
import {POSTURE_KEYS, POSTURE_ORDER} from '../../src/ai/posture.ts';
import {Rng} from '../../src/shared/rng.ts';
import {
  AI_STRATEGIES,
  AI_STRATEGY_ORDER,
} from '../../src/sim/defs/aiStrategies.ts';
import * as AiStrategyId from '../../src/sim/defs/aiStrategyIdEnum.ts';
import type {Owner} from '../../src/sim/entities.ts';
import {parseArgs, parseStrategies} from './bakeoff.ts';
import {
  binomCdfHalf,
  compare,
  readRun,
  renderComparison,
  type ArmOutcomes,
} from './compare.ts';
import {
  buildEngine,
  describeSpec,
  parseEngineSpec,
  randomEngine,
  scriptEngine,
  type LabEngine,
} from './engines.ts';
import {
  queueAdvice,
  type PendingAdvice,
  digestOf,
  playMatch,
  type MatchConfig,
  type MatchRecord,
  type SeatStrategies,
} from './match.ts';
import {
  adviceOf,
  describeMutation,
  mutate,
  MUTABLE_KNOBS,
  MUTABLE_RANGES,
} from './mutate.ts';
import {
  renderMatchup,
  renderReport,
  verdict,
  type ReportHeader,
} from './report.ts';
import {
  fingerprintsOf,
  matchupOf,
  summarize,
  trialsForPrecision,
  wilson,
  type SeedRun,
} from './stats.ts';

/**
 * The harness measuring the harness.
 *
 * A bake-off is only worth running if it cannot manufacture a result, so
 * most of what is checked here is the absence of one: the same config
 * twice gives the same match, an unadvised arm gives exactly the coin
 * flip, and eight straight wins do not read as certainty.
 */

/** Small, bandit-free, short — the plumbing is what these exercise. */
function config(over: Partial<MatchConfig> = {}): MatchConfig {
  return {
    seed: 42,
    mapSize: 64,
    bandits: false,
    seats: [AiStrategyId.steward, AiStrategyId.steward],
    maxTicks: 4_000,
    advicePeriod: 500,
    adviceStagger: 200,
    engines: new Map<Owner, LabEngine>(),
    latencyTicks: 0,
    ...over,
  };
}

const WARMONGER = {armyAttackSize: 4, attackCooldown: 300, prefersRivals: true};
/** The full-match fixture, and how deep it has to run. The two ticks it
 * turns on — the war's end unadvised and advised — belong to whichever seed
 * is pinned, so they are kept beside that pin at the end of this comment
 * rather than repeated up here. This sentence used to carry them and went
 * stale three re-seedings running, most recently reading 14_880 and 11_299
 * (seed 1's) while the pin was already elsewhere. A summary that restates
 * a number tracked below is a summary that will be wrong.
 *
 * It has to run this deep at all because the steward's growth knobs sit
 * behind its growthAfter research and its war knobs behind a mustered
 * army: the villages play identically for thousands of ticks whatever the
 * advice says — matchup.test.ts leans on the same fact.
 *
 * Seed and bound are both pure data, re-pinned whenever worldgen rolls
 * this fixture a different valley (seed 42 moved when the villager walk
 * slowed in replay v24, 24 when metal seams learned a fixed price, 5 when
 * the scenery margin came in and took the grid with it, 13 when the
 * camera came in and took another slice, 8 when every valley grew a
 * reserve silver seam — on 13 the advised and unadvised wars then ended
 * on the same tick, which asserts nothing — and 20 when the seats stopped
 * re-ordering a scout onto a walk he could not make, which on 8 left the
 * advised war ending 277 ticks LATER than the control; and the bound to
 * 18_500 when soldiers took up room and silver went home first (replay
 * 41 and 40): on 20 seat 0 now wins either way and later, and seat 1
 * marching at four still ends it 454 ticks sooner); and to 15 / 16_000 when
 * the mines started eating (replay 48) and the playbooks stopped gating the
 * bread chain behind the barracks — the ration slows every seat's ore, and
 * on 20 both wars then ran past 18_500 undecided. On 15 seat 0 took the
 * valley at 15_388 unadvised and seat 1 marching at four ended it at
 * 11_970; and to 1 when the fishery's footprint came down to 2x2 (replay
 * 55), which re-times every valley with a shore in it — on 15 the advised
 * war then ran 1_077 ticks LATER than the control, which asserts the
 * opposite of what it is here to assert. On 1 seat 1 wins either way, at
 * 14_880 unadvised and at 11_299 marching at four, so the bound again sits
 * above the slower of the two with room to spare; and to 20 when the load
 * home (replay 58) re-timed every haul in the game — on 1 the two wars
 * then ended on the SAME tick, 13_758 apiece, which is the one outcome
 * this fixture cannot use. On 20 seat 0 takes the valley at 13_910
 * unadvised and seat 1 marching at four ends it at 11_844.
 *
 * ...and to 11 when the armory went to one of each arm (START_STOCK in
 * sim/defs/balance.ts), which takes a spear off every opening and so
 * re-times every war again. That change and the load home were written
 * over each other: each re-seeded this fixture on its own branch — 20
 * above, and 13 on the armory's — and NEITHER pick survives the two
 * together. On 20 the control now runs to 25_283, far past this bound; on
 * 13 the advised war ends 909 ticks LATER than the control, which asserts
 * the opposite of what this test is for. On 11 seat 1 wins both ways, at
 * 19_874 unadvised and 16_276 marching at four.
 *
 * The bound went 16_000 -> 22_000 with it. 11 needs 20_000 of that; the
 * rest is margin bought on purpose. This fixture has now been re-seeded
 * four times and every one of them was a balance change re-timing a valley
 * into the ceiling or squeezing the gap between the two runs shut. 11 is
 * picked for having room on both counts — 2_126 ticks under the bound and
 * 3_598 between the runs — rather than for being the cheapest seed that
 * passes today. Seed 5 was the cheapest (14_985 and 14_104, inside the old
 * bound) and is exactly the thin margin that keeps bringing us back here.
 *
 * ...and to 1 when a study's goods had to be carried to the Abbey before
 * the books opened (systems/logistics.ts, systems/research.ts, with every
 * tech's clock cut to 0.6 to pay for the walk). Every seat's tech line now
 * waits on hauls, which re-times every war again: on 11 the two runs ended
 * on the SAME tick, 12_375 apiece — the one outcome this fixture cannot
 * use. Ten seeds were re-measured under the new rules; 1 is picked on the
 * same two counts as ever, seat 1 winning both ways at 16_561 unadvised
 * and 12_743 marching at four, which is 3_818 ticks of gap and 5_439 under
 * the bound. (8 inverted outright — the advised war ran 5_311 ticks LATER
 * — and 2, 10 and 11 tied.)
 *
 * ...and to 5 when the man on the doorstep kept it (replay 69): a serf
 * holds his spot for a few ticks after setting a load down instead of
 * being strolled off it, and a load is left on the board for the man
 * already walking to its source rather than dealt to whoever is idle
 * across the valley. Both re-time every haul, and the first moves the
 * random stream as well — wander draws once per eligible serf, and this
 * changes who is eligible on a given tick. On 1 the two runs then came out
 * IDENTICAL, 14_847 apiece and the same digest, which is the tie in its
 * purest form: the advice reached the brain and changed nothing at all.
 * Twelve seeds were re-measured; 5 is picked on the same two counts as
 * ever, seat 1 winning both ways at 16_645 unadvised and 11_268 marching
 * at four, which is 5_377 ticks of gap and 5_355 under the bound. (3 and 8
 * had the wider gaps and neither is usable here: 3 hands the valley to the
 * other seat when the advice lands, which is a different claim from the
 * one this test makes, and 8 leaves the control undecided past 30_000.
 * 4, 9 and 12 tied the way 1 did.)
 *
 * ...and back to 1 when the two arms' clocks were re-cut (replay 71): the
 * archer's course at the range, the knight's at the barracks, and the
 * bowstave, the spear and the sword at the Smith. Five durations, which
 * re-time every forge and every course and so every march behind them. On
 * 5 the advised war INVERTED — the advice ending the same war thousands of
 * ticks LATER, and handing the valley to the other seat besides — which is
 * the one reading this fixture cannot carry. Twelve seeds were
 * re-measured; 1 is picked on the same two counts as ever, seat 1 winning
 * both ways at 13_030 unadvised and 10_060 marching at four, which is
 * 2_970 ticks of gap and 8_970 under the bound. (9 is the only other seed
 * where seat 1 wins both ways, and its gap is 452 ticks — the thin margin
 * that keeps bringing us back here. 11 hands the valley to the other seat
 * when the advice lands, which is what 3 was rejected for last time; 4's
 * control runs past the bound; 3, 7 and 8 inverted the way 5 did, and 2,
 * 6, 10 and 12 tied.)
 *
 * Still 1 when the serfs got their knives (replay 72): a civilian answers
 * the man cutting him down, fights like a weak melee unit under an A
 * order, and takes up room in the separation pass while that order stands
 * — and a seat with nothing left to fight with sends the village in
 * (systems/ai.ts #lastStand). None of it reaches THIS fixture, which is a
 * narrower claim than "no seat ever arms a villager" — the stand is a seat
 * issuing exactly that order, and it fires in seven of ten steward-vs-
 * warlord matches with bandits on. What it wants is an enemy at the
 * storehouse of a seat with no soldier anywhere and no roof that could
 * train one, and two stewards on quiet ground never reach that shape:
 * this fixture runs with `bandits: false`, and the seat that loses here
 * loses with an army in the field. Every other way a villager is armed is
 * the player's, and no player plays this fixture. Re-measured on the merged sim rather than assumed,
 * since the clocks above moved in the same build: 13_030 and 10_060 again,
 * to the tick. (13 is the only other seed where seat 1 wins both ways,
 * at 15_345 and 12_608; 5 and 9 invert, 7's control never decides, and 2,
 * 4, 6, 10 and 12 tie.)
 *
 *
 * 8 since the lakes froze (replay 77). Both of seed 1's wars now run
 * through the first winter, the armies take the ice, and the control
 * ends at 10_257 — ahead of the advised war's 10_340, so 1 inverted. On
 * seed 8, seat 1 wins both ways, at 12_246 and 10_679. (14 holds too, at 13_931
 * and 13_321, and 4 by four ticks; 5 inverts, 2 and 11 change the winner,
 * 9's advised war never decides, 3 decides neither way, and 6, 7, 10, 12,
 * 13, 15 and 16 tie.)
 *
 * Still 8 when every unit took half again his hit points (replay 78).
 * Re-measured rather than assumed: the control now ends at 11_808 and the
 * advised war at 10_679 — the advised tick unchanged, the control 438
 * ticks sooner — so seat 1 still wins both ways, 1_129 ticks of gap and
 * 10_192 under the bound.
 *
 * 11 once winter reached the ground and its sleds came in on top of the
 * hit points (replay 79). On seed 8 the advised war now ends 22 ticks
 * after the control (11_031 against 11_009), so 8 inverted; on 11, seat 1
 * wins both ways, at 16_630 and 13_081. (5 and 20 hold too, at 13_248 /
 * 12_507 and 13_790 / 11_331; 1, 14 and 18 invert; 3 and 9 change the
 * winner; 2's advised war never decides; 4 and 7 go to seat 0; the rest
 * tie.)
 *
 * 8 again on the wheelbarrows' branch (replay 80), with a cart at any
 * door folding in the loads booked along its route: seed 11 now ties
 * (11_024 both ways), and on 8 seat 1 wins both ways, at 12_722 and
 * 11_382. (1, 5 and 20 hold too; 14 inverts by 15 ticks; 2 and 3 change
 * the winner or invert; 7 and 10 go to seat 0; 6 and 19 never decide; the
 * rest tie.)
 *
 * 20 since the field kept the seasons (replay 82): wheat comes in only
 * through the harvest, and the farmer goes off to haul for the winter. On
 * the build before the carts, 8 inverted outright (10_071 advised against
 * 10_056) and 20 was picked from thirty-two seeds at 16_445 and 11_044.
 * Re-measured once the carts were merged under it: 8 holds by only 159
 * ticks (11_087 and 10_928), the thin margin that keeps bringing us back
 * here, and 20 wins both ways for seat 1 at 14_055 unadvised and 11_246
 * marching at four — 2_809 ticks of gap and 7_945 under the bound.
 *
 * Still 20 when the scythe went home to the castle for the winter instead
 * of waiting on the farm's rack (replay 83). Re-measured rather than
 * assumed: seat 1 wins both ways, at 14_638 unadvised and 11_865 marching
 * at four — both runs some six hundred ticks later than before, and 2_773
 * ticks of gap and 7_362 under the bound.
 *
 * What is being asserted is that advice changes the war, not that any
 * particular map does. */
const FULL_MATCH_SEED = 20;
const FULL_MATCH_TICKS = 22_000;

describe('wilson intervals', () => {
  it('never reads a clean sweep as certainty', () => {
    const [lo, hi] = wilson(8, 8);
    expect(hi).toBe(1);
    // The naive interval would put this at [100%, 100%] and let eight
    // seeds settle the question.
    expect(lo).toBeLessThan(0.7);
  });

  it('brackets a coin flip symmetrically', () => {
    const [lo, hi] = wilson(50, 100);
    expect(lo).toBeCloseTo(0.404, 2);
    expect(hi).toBeCloseTo(0.596, 2);
  });

  it('knows nothing from nothing', () => {
    expect(wilson(0, 0)).toEqual([0, 1]);
  });

  it('prices the precision honestly', () => {
    expect(trialsForPrecision(0.05)).toBe(385);
    expect(trialsForPrecision(0.15)).toBe(43);
  });
});

describe('engine specs', () => {
  it('reads every accepted form', () => {
    expect(parseEngineSpec('none')).toEqual({kind: 'none'});
    expect(parseEngineSpec('random')).toEqual({kind: 'random', seed: 1});
    expect(parseEngineSpec('random:7')).toEqual({kind: 'random', seed: 7});
    expect(parseEngineSpec('script:{"homeGuard":9}')).toEqual({
      kind: 'script',
      reply: {homeGuard: 9},
    });
  });

  it('labels the posture arms apart — the ablation lives in this text', () => {
    // The persisted label is how an archived JSONL says which arm a run
    // was: plain posture never reads the opponent, posture-reads does,
    // and a run filed under the wrong text is indistinguishable from its
    // own null when re-read later.
    expect(describeSpec({kind: 'posture'})).toBe(
      'posture (rule-based, no model)',
    );
    expect(describeSpec({kind: 'postureReads'})).toContain('opponent');
    expect(describeSpec({kind: 'posture'})).not.toContain('opponent');
    // One archive names an arm twice — the report header via describeSpec,
    // each advised[] JSONL line via engine.label — and both spellings must
    // be the same word or the file disagrees with itself.
    for (const kind of ['posture', 'postureReads'] as const) {
      expect(buildEngine({kind}, 0)?.label).toBe(describeSpec({kind}));
    }
  });

  it('refuses what it cannot run rather than guessing', () => {
    expect(() => parseEngineSpec('qwen2.5')).toThrow(/unrecognized/);
    expect(() => parseEngineSpec('script:not json')).toThrow(/could not parse/);
  });

  it('names every engine it accepts when it refuses one', () => {
    // The refusal is the CLI's only documentation at the moment someone
    // needs it, so an engine missing from the list is an engine nobody
    // finds. Asserted against the real table so a new stance cannot be
    // added without appearing here.
    let message = '';
    try {
      parseEngineSpec('qwen2.5');
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    for (const name of [
      'none',
      'random',
      'posture',
      'posture-reads',
      'script',
    ]) {
      expect(message, `refusal should mention ${name}`).toContain(name);
    }
    // The stances by their KEYS — a refusal that prints the numeric ids
    // documents nothing (the very bug this line once let through).
    for (const id of POSTURE_ORDER) expect(message).toContain(POSTURE_KEYS[id]);
  });

  it('builds nothing for the unadvised control', () => {
    expect(buildEngine({kind: 'none'}, 1)).toBeNull();
  });
});

describe('the advice queue', () => {
  /** Only dueTick and the label matter here; the rest is ballast. */
  const entry = (dueTick: number, label: number): PendingAdvice => ({
    dueTick,
    playerId: 0,
    override: {serfTarget: label},
    consult: {playerId: 0, tick: 0, ms: 0, replyChars: 0},
  });
  const order = (q: PendingAdvice[]): number[] =>
    q.map(e => e.override.serfTarget!);

  it('keeps the queue ordered by when advice lands', () => {
    // A caller handing consultations different delays: a slow one lands
    // after a fast one asked later. Drained from the front, an appended
    // queue would hold the fast advice back behind the slow one.
    const q: PendingAdvice[] = [];
    queueAdvice(q, entry(100, 1)); // slow: 5s of thinking
    queueAdvice(q, entry(54, 2)); // fast: asked later, due sooner
    expect(q.map(e => e.dueTick)).toEqual([54, 100]);
    expect(order(q)).toEqual([2, 1]);
  });

  it('leaves ties in the order they were asked', () => {
    // Every fixed --latency puts the whole sweep here, so this is the path
    // every recorded run took: identical delays must not be reshuffled.
    const q: PendingAdvice[] = [];
    for (const n of [1, 2, 3, 4]) queueAdvice(q, entry(40, n));
    expect(order(q)).toEqual([1, 2, 3, 4]);
  });

  it('orders an arbitrary arrival sequence, ties intact', () => {
    const q: PendingAdvice[] = [];
    const arrivals: [number, number][] = [
      [30, 1],
      [10, 2],
      [30, 3],
      [20, 4],
      [10, 5],
    ];
    for (const [due, label] of arrivals) queueAdvice(q, entry(due, label));
    expect(q.map(e => e.dueTick)).toEqual([10, 10, 20, 30, 30]);
    expect(order(q)).toEqual([2, 5, 4, 1, 3]);
  });
});

/** random and script never read the summary, and these tests exercise the
 * dice and the validator alone — no world, no summary to take. */
const NO_SUMMARY =
  null as unknown as import('../../src/ai/summary.ts').AiWorldSummary;

describe('the random baseline', () => {
  it('replays exactly, so a noise floor is reproducible', () => {
    const a = randomEngine(99);
    const b = randomEngine(99);
    const c = randomEngine(100);
    const roll = (e: LabEngine): string[] => {
      const out: string[] = [];
      for (let i = 0; i < 5; i++) out.push(e.advise(NO_SUMMARY));
      return out;
    };
    expect(roll(a)).toEqual(roll(b));
    expect(roll(randomEngine(99))).not.toEqual(roll(c));
  });

  it('only ever rolls advice the validator would keep unchanged', () => {
    // The point of the baseline is that it differs from a judged advisor in
    // judgment alone — never in whether the reply survives the gate, and
    // never by being clamped into a different value than it asked for.
    const engine = randomEngine(7);
    for (let i = 0; i < 200; i++) {
      const raw = engine.advise(NO_SUMMARY);
      const advice = parseAdvice(raw);
      expect(advice, raw).not.toBeNull();
      const asked = JSON.parse(raw) as Record<string, unknown>;
      for (const [key, value] of Object.entries(advice!)) {
        expect(value, `${key} in ${raw}`).toEqual(asked[key]);
      }
    }
  });
});

describe('a headless match', () => {
  it('replays tick for tick, so a sweep measures the model and not itself', async () => {
    const engines = new Map<Owner, LabEngine>([[0, scriptEngine(WARMONGER)]]);
    const first = await playMatch(config({engines}));
    const second = await playMatch(
      config({
        engines: new Map<Owner, LabEngine>([[0, scriptEngine(WARMONGER)]]),
      }),
    );
    expect(digestOf(second)).toBe(digestOf(first));
  });

  it('plays a handed-in playbook, and plays the printed one identically', async () => {
    // The search seam, end to end. Two halves, and both matter: a
    // candidate has to reach the field, and handing a seat back its own
    // printed numbers has to change nothing — otherwise the seam itself
    // is a treatment and every candidate is measured against a perturbed
    // control.
    const control = await playMatch(config());
    const restated = await playMatch(
      config({
        seats: [AI_STRATEGIES[AiStrategyId.steward], AiStrategyId.steward],
      }),
    );
    expect(digestOf(restated)).toBe(digestOf(control));

    // researchReserve rather than serfTarget: this fixture is 4,000 ticks
    // and the growth knobs sit behind growthAfter research, so a serf
    // target moved here would assert nothing. Silver held back from
    // hiring bites on the opening beats.
    const changed = await playMatch(
      config({
        seats: [
          {...AI_STRATEGIES[AiStrategyId.steward], researchReserve: 0},
          AiStrategyId.steward,
        ],
      }),
    );
    expect(digestOf(changed)).not.toBe(digestOf(control));
  });

  it('plays a different war than unadvised — but only if the advice lands in time', async () => {
    // Advise seat 1: the seat whose march the advice moves on this fixture.
    // It musters at four instead of seven, marches earlier, and wins the
    // war it would have won anyway — sooner. Which seat the advice reaches
    // matters, and is itself the kind of truth the bake-off's mirrored arms
    // exist to average out.
    const control = await playMatch(
      config({seed: FULL_MATCH_SEED, maxTicks: FULL_MATCH_TICKS}),
    );
    const advised = await playMatch(
      config({
        seed: FULL_MATCH_SEED,
        engines: new Map<Owner, LabEngine>([[1, scriptEngine(WARMONGER)]]),
        maxTicks: FULL_MATCH_TICKS,
      }),
    );
    // Same advice, held up past the end of the match: latency must be a
    // real delay in the sim, so advice that never lands is a perfect
    // no-op — tick for tick the control, not merely a similar game.
    const tooLate = await playMatch(
      config({
        seed: FULL_MATCH_SEED,
        engines: new Map<Owner, LabEngine>([[1, scriptEngine(WARMONGER)]]),
        maxTicks: FULL_MATCH_TICKS,
        latencyTicks: FULL_MATCH_TICKS * 2,
      }),
    );
    expect(control.advised).toEqual([]);
    expect(advised.advised).toEqual([
      {playerId: 1, engine: expect.any(String)},
    ]);
    // Marching at four instead of seven ends the same war sooner — for the
    // seat that marched, in this valley, by winning it sooner.
    expect(advised.decided).toBe(true);
    expect(advised.ticks).toBeLessThan(control.ticks);
    expect(digestOf(advised)).not.toBe(digestOf(control));
    expect(digestOf(tooLate)).toBe(digestOf(control));
    // And the records say why: consultations ran, advice was sent, but
    // none of it ever reached the brain.
    expect(tooLate.adviceApplied['1']).toBe(1);
    expect(tooLate.consults.every(c => c.appliedTick === undefined)).toBe(true);
  }, 60_000);

  it('runs the real validator over every reply', async () => {
    const record = await playMatch(
      config({
        engines: new Map<Owner, LabEngine>([[0, scriptEngine(WARMONGER)]]),
        trace: true,
      }),
    );
    expect(record.consults.length).toBeGreaterThan(3);
    const first = record.consults[0]!;
    expect(first.reply).toBe(JSON.stringify(WARMONGER));
    expect(first.parsed).toBe(true);
    expect(first.knobs).toBe(3);
    // Standing advice repeated verbatim costs one message, not one a turn.
    expect(record.adviceApplied['0']).toBe(1);
  });

  it('makes advice wait out the inference it would really have cost', async () => {
    const latencyTicks = 700;
    const record = await playMatch(
      config({
        engines: new Map<Owner, LabEngine>([[0, scriptEngine(WARMONGER)]]),
        latencyTicks,
      }),
    );
    const applied = record.consults.filter(c => c.appliedTick !== undefined);
    expect(applied.length).toBe(1);
    expect(applied[0]!.appliedTick).toBe(applied[0]!.tick + latencyTicks);

    const instant = await playMatch(
      config({
        engines: new Map<Owner, LabEngine>([[0, scriptEngine(WARMONGER)]]),
      }),
    );
    const now = instant.consults.filter(c => c.appliedTick !== undefined);
    expect(now[0]!.appliedTick).toBe(now[0]!.tick);
  });

  it('scores an engine that cannot hold the format without letting it steer', async () => {
    // The model era's three-strikes babysitting is gone with the model: a
    // deterministic engine that emits prose emits it every consultation,
    // and every one is counted — but none of it reaches a brain, because
    // parseAdvice is still the gate.
    const broken: LabEngine = {
      label: 'broken',
      advise: () => 'Sure! Here is my advice: attack now.',
    };
    const record = await playMatch(
      config({
        engines: new Map<Owner, LabEngine>([[0, broken]]),
        advicePeriod: 400,
      }),
    );
    expect(record.consults.length).toBeGreaterThan(3);
    expect(record.consults.every(c => c.parsed === false)).toBe(true);
    expect(record.adviceApplied['0']).toBeUndefined();
  });

  it('seats a different playbook per side, and says which sat where', async () => {
    const straight = await playMatch(
      config({seats: [AiStrategyId.steward, AiStrategyId.warlord]}),
    );
    const swapped = await playMatch(
      config({seats: [AiStrategyId.warlord, AiStrategyId.steward]}),
    );
    const mirror = await playMatch(
      config({seats: [AiStrategyId.steward, AiStrategyId.steward]}),
    );
    expect(straight.strategies).toEqual([
      AiStrategyId.steward,
      AiStrategyId.warlord,
    ]);
    expect(swapped.strategies).toEqual([
      AiStrategyId.warlord,
      AiStrategyId.steward,
    ]);

    // The bug this seat type exists to prevent, asserted rather than
    // trusted. A candidate goes into seat 1 and NOTHING in this call names
    // warlord a second time — the record's lineage is read off the
    // candidate's own `id`. Under the old two-field config the caller had
    // to write the id again in a parallel array, and twice it wrote the
    // wrong one, so the match played a warlord and the evidence said
    // steward.
    const candidate = await playMatch(
      config({
        seats: [
          AiStrategyId.steward,
          {...AI_STRATEGIES[AiStrategyId.warlord], researchReserve: 0},
        ],
      }),
    );
    expect(candidate.strategies).toEqual([
      AiStrategyId.steward,
      AiStrategyId.warlord,
    ]);
    // And it is the CANDIDATE that played, not the printed warlord the id
    // names — otherwise the assertion above would pass for a config that
    // quietly ignored the object.
    expect(digestOf(candidate)).not.toBe(digestOf(straight));
    // Three genuinely different games on one seed — the swap is not a
    // relabelling of the same match, which is the whole reason the seating
    // mirror is worth playing.
    expect(digestOf(straight)).not.toBe(digestOf(swapped));
    expect(digestOf(straight)).not.toBe(digestOf(mirror));
  });

  it('leaves a standing worth reading', async () => {
    const record = await playMatch(config({maxTicks: 2_000}));
    expect(record.decided).toBe(false);
    expect(record.winner).toBeNull();
    for (const seat of record.standings) {
      expect(seat.castleStanding).toBe(true);
      expect(seat.buildings).toBeGreaterThan(0);
      expect(seat.pop).toBeGreaterThan(0);
    }
  });
});

/** A decided match, fabricated — the aggregation is what is under test. */
function fake(
  seed: number,
  winner: Owner | null,
  decided = true,
  strategies: SeatStrategies = [AiStrategyId.steward, AiStrategyId.steward],
): MatchRecord {
  return {
    seed,
    mapSize: 64,
    bandits: false,
    strategies,
    advised: [],
    ticks: 10_000,
    decided,
    winner,
    standings: [],
    stalls: [],
    war: [],
    consults: [],
    adviceApplied: {},
    failures: [],
    wallMs: 1,
    digest: `fake-${seed}-${String(winner)}`,
  };
}

function mirrored(
  results: [Owner | null, Owner | null][],
  control: (Owner | null)[],
): SeedRun[] {
  return results.map(([a, b], i) => ({
    seed: i + 1,
    layouts: [
      {
        layout: 0 as const,
        control: fake(i + 1, control[i] ?? null),
        arms: [
          {advisedSeat: 0 as Owner, record: fake(i + 1, a)},
          {advisedSeat: 1 as Owner, record: fake(i + 1, b)},
        ],
      },
    ],
  }));
}

/**
 * The playbook mirror: one seed, two seatings, nobody advised. `wins` names
 * the SEAT that won each seating, and playbook A sits at seat 0 in seating
 * 0 and at seat 1 in seating 1.
 */
function seated(
  wins: [Owner | null, Owner | null][],
  decided: [boolean, boolean][] = [],
): SeedRun[] {
  const A: SeatStrategies = [AiStrategyId.steward, AiStrategyId.warlord];
  const B: SeatStrategies = [AiStrategyId.warlord, AiStrategyId.steward];
  return wins.map(([w0, w1], i) => ({
    seed: i + 1,
    layouts: [
      {
        layout: 0 as const,
        control: fake(i + 1, w0, decided[i]?.[0] ?? true, A),
        arms: [],
      },
      {
        layout: 1 as const,
        control: fake(i + 1, w1, decided[i]?.[1] ?? true, B),
        arms: [],
      },
    ],
  }));
}

describe('aggregation', () => {
  it('cancels the valley’s seat bias by construction', () => {
    // Seat 0 wins every match regardless of who was advised — a maximally
    // lopsided map with advice that does nothing. The mirror must read
    // that as exactly 50%.
    const report = summarize(
      mirrored(
        [
          [0, 0],
          [0, 0],
          [0, 0],
        ],
        [0, 0, 0],
      ),
      1,
    );
    expect(report.advised.wins).toBe(3);
    expect(report.advised.trials).toBe(6);
    expect(report.advised.rate).toBe(0.5);
    expect(report.flips.unchanged).toBe(6);
  });

  it('counts a flip by its direction, not just its existence', () => {
    // Control says seat 1 wins both seeds. Advising seat 0 turns the first
    // one over (toward); advising seat 1 leaves it as it was.
    const report = summarize(
      mirrored(
        [
          [0, 1],
          [1, 1],
        ],
        [1, 1],
      ),
      1,
    );
    expect(report.flips.toward).toBe(1);
    expect(report.flips.away).toBe(0);
    expect(report.flips.unchanged).toBe(3);
    // Seed 1 both arms, seed 2's seat-1 arm — the seat-0 arm of seed 2 is
    // the one trial the advised side lost.
    expect(report.advised.wins).toBe(3);
  });

  it('keeps undecided matches out of the rate instead of awarding them', () => {
    const runs = mirrored(
      [
        [0, 1],
        [0, 1],
      ],
      [0, 0],
    );
    runs[0]!.layouts[0]!.arms[0]!.record = fake(1, null, false);
    const report = summarize(runs, 1);
    expect(report.undecided).toBe(1);
    expect(report.advised.trials).toBe(3);
  });

  it('separates an engine that broke from one with nothing to say', () => {
    const runs = mirrored([[0, 1]], [0]);
    runs[0]!.layouts[0]!.arms[0]!.record.consults = [
      {
        playerId: 0,
        tick: 1,
        ms: 10,
        replyChars: 5,
        parsed: false,
      },
      {
        playerId: 0,
        tick: 2,
        ms: 20,
        replyChars: 2,
        parsed: true,
        knobs: 0,
      },
      {
        playerId: 0,
        tick: 3,
        ms: 30,
        replyChars: 0,
        error: 'engine threw',
      },
    ];
    const {health} = summarize(runs, 1);
    expect(health.consultations).toBe(3);
    expect(health.parseFailures).toBe(1);
    expect(health.emptyAdvice).toBe(1);
    expect(health.errors).toBe(1);
  });
});

describe('the fingerprints', () => {
  const war = (
    playerId: Owner,
    over: Partial<MatchRecord['war'][number]> = {},
  ): MatchRecord['war'][number] => ({
    playerId,
    firstMarchTick: -1,
    sorties: 0,
    sortieStrikes: 0,
    sortieWithdrawals: 0,
    outpostDefenses: 0,
    marchRetreats: 0,
    withdrawn: 0,
    focused: 0,
    scoutFled: 0,
    heralds: 0,
    stanceSwitches: 0,
    wipes: 0,
    flanked: 0,
    lastStands: 0,
    yardFights: 0,
    ...over,
  });

  it('pools each playbook’s conduct over the unadvised sample', () => {
    const runs = seated([
      [0, 1],
      [0, 1],
    ]);
    // Seating 0: steward at seat 0, warlord at seat 1 — and mirrored.
    for (const run of runs) {
      for (const layout of run.layouts) {
        const stewardSeat =
          layout.control!.strategies[0] === AiStrategyId.steward ? 0 : 1;
        layout.control!.war = [
          war(stewardSeat as Owner, {sorties: 4, firstMarchTick: 16_000}),
          war((1 - stewardSeat) as Owner, {
            sorties: 1,
            firstMarchTick: 13_000,
            heralds: 1,
          }),
        ];
      }
    }
    const prints = fingerprintsOf(runs);
    const steward = prints.find(f => f.strategy === AiStrategyId.steward)!;
    const warlord = prints.find(f => f.strategy === AiStrategyId.warlord)!;
    // Four seats each: two seeds, two seatings, one unadvised match apiece.
    expect(steward.seats).toBe(4);
    expect(warlord.seats).toBe(4);
    expect(steward.sorties).toBe(4);
    expect(warlord.sorties).toBe(1);
    expect(steward.medianFirstMarch).toBe(16_000);
    expect(warlord.medianFirstMarch).toBe(13_000);
    expect(warlord.heralds).toBe(1);
  });

  it('a seat that never marched reads as —, not as tick zero', () => {
    const runs = mirrored([[0, 1]], [0]);
    runs[0]!.layouts[0]!.control!.war = [war(0), war(1)];
    const prints = fingerprintsOf(runs);
    expect(prints[0]!.medianFirstMarch).toBe(-1);
  });
});

describe('the playbook matchup', () => {
  it('says nothing when both seats ran the same playbook', () => {
    expect(matchupOf(mirrored([[0, 1]], [0]))).toBeNull();
    expect(summarize(mirrored([[0, 1]], [0]), 1).playbooks).toBeNull();
  });

  it('cancels the valley’s seat bias by swapping the playbooks', () => {
    // Seat 0 wins every match whoever is sitting in it — a maximally
    // lopsided map with two evenly matched playbooks. The seating mirror
    // has to read that as exactly 50%, and as no evidence at all.
    const m = matchupOf(
      seated([
        [0, 0],
        [0, 0],
        [0, 0],
      ]),
    )!;
    expect(m.a).toBe(AiStrategyId.steward);
    expect(m.rate.rate).toBe(0.5);
    expect(m.rate.trials).toBe(6);
    expect(m.paired).toMatchObject({bothA: 0, bothB: 0, split: 3, p: 1});
    // And it prints the bias rather than hiding it: A won every seating it
    // played from seat 0 and none from seat 1.
    expect(m.bySeat).toEqual([
      {seat: 0, wins: 3, trials: 3},
      {seat: 1, wins: 0, trials: 3},
    ]);
  });

  it('scores a playbook that wins from either seat', () => {
    // A takes both seatings on every seed: seat 0 in seating 0, seat 1 in
    // seating 1. Ten seeds all one way is p ≈ 0.002.
    const runs = seated(
      Array.from({length: 10}, () => [0, 1] as [Owner, Owner]),
    );
    const m = matchupOf(runs)!;
    expect(m.rate.rate).toBe(1);
    expect(m.paired.bothA).toBe(10);
    expect(m.paired.p).toBeLessThan(0.05);
    expect(renderMatchup(m).join('\n')).toContain(
      'steward is the better playbook',
    );
  });

  it('holds back a seed whose seatings did not both decide', () => {
    const m = matchupOf(
      seated(
        [
          [0, 1],
          [0, null],
        ],
        [
          [true, true],
          [true, false],
        ],
      ),
    )!;
    expect(m.rate.trials).toBe(3); // the undecided seating is not scored
    expect(m.paired.bothA).toBe(1);
    expect(m.paired.unresolved).toBe(1);
  });

  it('awards a mutual annihilation to nobody', () => {
    // Decided, but with no castle left on either side. Scoring "A did not
    // win" as a B win would hand every draw to whichever playbook happens
    // to be named second.
    const m = matchupOf(seated([[null, null]]))!;
    expect(m.rate.trials).toBe(0);
    expect(m.paired).toMatchObject({bothA: 0, bothB: 0, unresolved: 1});
  });

  it('counts one unadvised match per seating, however many were played', () => {
    // `--engine none` plays a seating's control and both its arms as the
    // identical match. Counting all three would treble the sample without
    // adding an observation — the fastest way to manufacture significance.
    const runs = seated([[0, 1]]);
    for (const layout of runs[0]!.layouts) {
      layout.arms = [
        {advisedSeat: 0 as Owner, record: layout.control!},
        {advisedSeat: 1 as Owner, record: layout.control!},
      ];
    }
    expect(matchupOf(runs)!.rate.trials).toBe(2);
  });

  it('falls back to an unadvised arm when the control was skipped', () => {
    const runs = seated([[0, 1]]);
    for (const layout of runs[0]!.layouts) {
      layout.arms = [{advisedSeat: 0 as Owner, record: layout.control!}];
      layout.control = null;
    }
    expect(matchupOf(runs)!.rate.trials).toBe(2);
  });

  it('will not score an advised match as a playbook trial', () => {
    const runs = seated([[0, 1]]);
    for (const layout of runs[0]!.layouts) {
      layout.arms = [
        {
          advisedSeat: 0 as Owner,
          record: {...layout.control!, advised: [{playerId: 0, engine: 'x'}]},
        },
      ];
      layout.control = null;
    }
    // Advice on one side makes it "A plus a model vs B" — a third question.
    expect(matchupOf(runs)).toBeNull();
  });
});

describe('the verdict', () => {
  const header: ReportHeader = {
    engine: 'test',
    seeds: '1-3',
    seedCount: 3,
    mapSize: 64,
    bandits: false,
    strategies: [AiStrategyId.steward, AiStrategyId.steward],
    advicePeriod: 1800,
    latency: 0,
    maxTicks: 120_000,
    control: true,
  };

  it('refuses to call a straddling interval a result', () => {
    const report = summarize(
      mirrored(
        [
          [0, 1],
          [0, 1],
          [1, 0],
        ],
        [0, 0, 0],
      ),
      1,
    );
    // Four wins from six trials is 67% — the kind of number a three-seed
    // run produces constantly and which means nothing at all.
    expect(report.advised.wins).toBe(4);
    expect(verdict(report).join(' ')).toMatch(/not significant/);
    expect(renderReport(header, report)).toContain('ADVISED WIN RATE');
  });

  it('says so when the whole interval clears the bar', () => {
    const results: [Owner, Owner][] = Array.from({length: 40}, () => [0, 1]);
    const report = summarize(mirrored(results, Array<Owner>(40).fill(0)), 1);
    expect(report.advised.trials).toBe(80);
    expect(verdict(report).join(' ')).toMatch(/HELPS/);
  });

  it('says so just as plainly when the advice is making things worse', () => {
    const results: [Owner, Owner][] = Array.from({length: 40}, () => [1, 0]);
    const report = summarize(mirrored(results, Array<Owner>(40).fill(0)), 1);
    expect(verdict(report).join(' ')).toMatch(/HURTS/);
  });
});

describe('paired comparison', () => {
  const run = (label: string, entries: [string, boolean][]): ArmOutcomes => ({
    label,
    outcomes: new Map(entries),
  });
  const tmp = mkdtempSync(join(tmpdir(), 'ailab-'));

  it('computes the exact binomial tail it claims to', () => {
    expect(binomCdfHalf(-1, 10)).toBe(0);
    expect(binomCdfHalf(10, 10)).toBe(1);
    expect(binomCdfHalf(5, 10)).toBeCloseTo(0.623, 3);
    // The classic: 1 discordant win against 9 — p = 2 * P(X <= 1 | B(10, ½)).
    expect(2 * binomCdfHalf(1, 10)).toBeCloseTo(0.0215, 3);
    // Log-space keeps big n finite where naive factorials overflow.
    expect(binomCdfHalf(200, 400)).toBeCloseTo(0.52, 1);
  });

  it('scores only the discordant pairs', () => {
    const a = run('a', [
      ['1:0', true],
      ['1:1', true],
      ['2:0', true],
      ['2:1', false],
    ]);
    const b = run('b', [
      ['1:0', true],
      ['1:1', false],
      ['2:0', false],
      ['2:1', false],
    ]);
    const c = compare(a, b);
    expect(c.paired).toBe(4);
    expect(c.aOnly).toBe(2);
    expect(c.bOnly).toBe(0);
    expect(c.p).toBeCloseTo(0.5, 5); // 2 * P(X <= 0 | B(2, ½))
    expect(renderComparison(c)).toContain('not significant');
  });

  it('keeps an asymmetric run’s two seatings apart', () => {
    // Both seatings of a seed advise seat 0, so a bare seed:seat key would
    // have the second overwrite the first and halve the paired set.
    const lines = [
      {
        kind: 'arm',
        seed: 1,
        advisedSeat: 0,
        layout: 0,
        decided: true,
        winner: 0,
      },
      {
        kind: 'arm',
        seed: 1,
        advisedSeat: 0,
        layout: 1,
        decided: true,
        winner: 1,
      },
    ];
    writeFileSync(
      `${tmp}/seatings.jsonl`,
      lines.map(l => JSON.stringify(l)).join('\n'),
    );
    // No layout at all is what a run recorded before seatings looks like,
    // and it has to keep landing on the bare key.
    writeFileSync(
      `${tmp}/legacy.jsonl`,
      JSON.stringify({
        kind: 'arm',
        seed: 1,
        advisedSeat: 0,
        decided: true,
        winner: 0,
      }),
    );
    const seatings = readRun(`${tmp}/seatings.jsonl`);
    expect([...seatings.outcomes.keys()].sort()).toEqual(['1:0', '1:0:1']);
    expect(compare(seatings, readRun(`${tmp}/legacy.jsonl`)).paired).toBe(1);
  });

  it('drops trials only one run played, and says so', () => {
    const a = run('a', [
      ['1:0', true],
      ['9:0', true],
    ]);
    const b = run('b', [['1:0', false]]);
    const c = compare(a, b);
    expect(c.paired).toBe(1);
    expect(c.unpaired).toBe(1);
    expect(renderComparison(c)).toContain('1 unpaired');
  });

  it('calls a run that never disagreed what it is: no evidence', () => {
    const a = run('a', [
      ['1:0', true],
      ['1:1', false],
    ]);
    const b = run('b', [
      ['1:0', true],
      ['1:1', false],
    ]);
    const c = compare(a, b);
    expect(c.p).toBe(1);
    expect(renderComparison(c)).toContain('never disagreed');
  });

  it('declares a winner only past the conventional bar', () => {
    // Nine discordant pairs, all falling A's way: p ≈ 0.004.
    const entries = Array.from({length: 9}, (_, i) => `${i}:0`);
    const a = run(
      'a',
      entries.map(k => [k, true] as [string, boolean]),
    );
    const b = run(
      'b',
      entries.map(k => [k, false] as [string, boolean]),
    );
    const c = compare(a, b);
    expect(c.p).toBeLessThan(0.05);
    expect(renderComparison(c)).toContain('A is better');
  });
});

describe('the mutation space', () => {
  const playbooks = AI_STRATEGY_ORDER.map(id => AI_STRATEGIES[id]);

  it('replays exactly, so a generation can be re-run after the fact', () => {
    const a = mutate(AI_STRATEGIES[AiStrategyId.steward], new Rng(7), {
      knobs: 3,
    });
    const b = mutate(AI_STRATEGIES[AiStrategyId.steward], new Rng(7), {
      knobs: 3,
    });
    const c = mutate(AI_STRATEGIES[AiStrategyId.steward], new Rng(8), {
      knobs: 3,
    });
    expect(b.changes).toEqual(a.changes);
    expect(b.strategy).toEqual(a.strategy);
    expect(c.changes).not.toEqual(a.changes);
  });

  it('leaves every mutant sayable as advice the shipped validator keeps', () => {
    // The whole reason the space is the advice whitelist: a mutant has to
    // survive parseAdvice UNCHANGED, or it is not deliverable through
    // AiSeats.applyAdvice and a search would need sim plumbing of its own.
    const rng = new Rng(11);
    for (const base of playbooks) {
      let current = base;
      for (let i = 0; i < 200; i++) {
        current = mutate(current, rng, {knobs: 2}).strategy;
        const advice = adviceOf(current);
        expect(
          parseAdvice(JSON.stringify(advice)),
          JSON.stringify(advice),
        ).toEqual(advice);
      }
    }
  });

  it('stays inside the ranges advice.ts enforces, however long the walk', () => {
    const rng = new Rng(3);
    let current = AI_STRATEGIES[AiStrategyId.warlord];
    for (let i = 0; i < 500; i++) {
      current = mutate(current, rng, {knobs: 4, step: 0.9}).strategy;
      for (const [knob, [lo, hi]] of Object.entries(MUTABLE_RANGES)) {
        const v = current[knob as keyof typeof current] as number;
        expect(v, knob).toBeGreaterThanOrEqual(lo);
        expect(v, knob).toBeLessThanOrEqual(hi);
        expect(Number.isInteger(v), knob).toBe(true);
      }
      // A barracks trains somebody and a forge makes something: the two
      // list knobs have floors that are not expressible as a range.
      expect(current.trainPreference.length).toBeGreaterThan(0);
      expect(current.weaponMix.length).toBeGreaterThan(0);
      expect(current.weaponMix.length).toBeLessThanOrEqual(3);
      expect(new Set(current.trainPreference).size).toBe(
        current.trainPreference.length,
      );
    }
  });

  it('never touches the opening', () => {
    // Build-order and research-order mutation is a separate, riskier
    // experiment. Reference identity, not deep equality: nothing here may
    // so much as copy the arrays, or a later change could quietly start
    // editing them.
    const rng = new Rng(5);
    let current = AI_STRATEGIES[AiStrategyId.abbot];
    for (let i = 0; i < 50; i++)
      current = mutate(current, rng, {knobs: 5}).strategy;
    expect(current.build).toBe(AI_STRATEGIES[AiStrategyId.abbot].build);
    expect(current.researchOrder).toBe(
      AI_STRATEGIES[AiStrategyId.abbot].researchOrder,
    );
    expect(current.survivalFloor).toBe(
      AI_STRATEGIES[AiStrategyId.abbot].survivalFloor,
    );
    expect(current.growthAfter).toBe(
      AI_STRATEGIES[AiStrategyId.abbot].growthAfter,
    );
  });

  it('turns the number of knobs it was asked for, and always at least one', () => {
    const rng = new Rng(13);
    for (let i = 0; i < 100; i++) {
      const one = mutate(AI_STRATEGIES[AiStrategyId.fletcher], rng);
      expect(one.changes).toHaveLength(1);
      expect(
        mutate(AI_STRATEGIES[AiStrategyId.fletcher], rng, {knobs: 3}).changes,
      ).toHaveLength(3);
    }
  });

  it('moves a knob pinned at its boundary instead of wasting the mutation', () => {
    // The Mason holds marchConfidence at 0, the bottom of its range — the
    // gate never speaks for a seat that does not march. A step "down" from
    // there has to become a step up, or a knob pinned at a bound would
    // burn every mutation it was dealt.
    const rng = new Rng(2);
    let moved = 0;
    for (let i = 0; i < 60; i++) {
      const m = mutate(AI_STRATEGIES[AiStrategyId.mason], rng, {
        frozen: MUTABLE_KNOBS.filter(k => k !== 'marchConfidence'),
      });
      expect(m.changes).toHaveLength(1);
      expect(m.strategy.marchConfidence).toBeGreaterThan(0);
      moved++;
    }
    expect(moved).toBe(60);
  });

  it('leaves frozen knobs alone', () => {
    const rng = new Rng(17);
    for (let i = 0; i < 100; i++) {
      const m = mutate(AI_STRATEGIES[AiStrategyId.steward], rng, {
        knobs: 4,
        frozen: ['armyAttackSize', 'prefersRivals'],
      });
      expect(m.strategy.armyAttackSize).toBe(
        AI_STRATEGIES[AiStrategyId.steward].armyAttackSize,
      );
      expect(m.strategy.prefersRivals).toBe(
        AI_STRATEGIES[AiStrategyId.steward].prefersRivals,
      );
      expect(m.changes.some(c => c.knob === 'armyAttackSize')).toBe(false);
    }
  });

  it('rides the seam that already exists, no sim plumbing required', async () => {
    // The end of the claim the whole space is designed around: a mutant is
    // advice, so the harness can play one today by handing its knobs to the
    // advice path — no new AiStrategyId, no change under src/sim.
    const mutant = mutate(AI_STRATEGIES[AiStrategyId.steward], new Rng(29), {
      knobs: 6,
    });
    const record = await playMatch(
      config({
        engines: new Map<Owner, LabEngine>([
          [1, scriptEngine(adviceOf(mutant.strategy))],
        ]),
      }),
    );
    expect(record.consults.every(c => c.parsed === true)).toBe(true);
    expect(record.adviceApplied['1']).toBe(1);
  });

  it('says what it changed, in terms a run log can be read by', () => {
    const m = mutate(AI_STRATEGIES[AiStrategyId.steward], new Rng(23), {
      knobs: 2,
    });
    const line = describeMutation(m);
    for (const c of m.changes) expect(line).toContain(c.knob);
    expect(line).toContain('→');
  });
});

describe('the command line', () => {
  it('defaults to the game as shipped', () => {
    const opts = parseArgs([]);
    expect(opts.mapSize).toBe(96);
    expect(opts.bandits).toBe(true);
    expect(opts.advicePeriod).toBe(1800); // simWorker's cadence, not the tests'
    expect(opts.spec).toEqual({kind: 'random', seed: 1});
    expect(opts.control).toBe(true);
  });

  it('reads seed ranges, lists and mixtures', () => {
    expect(parseArgs(['--seeds', '3-6']).seeds).toEqual([3, 4, 5, 6]);
    expect(parseArgs(['--seeds', '1,4,9']).seeds).toEqual([1, 4, 9]);
    expect(parseArgs(['--seeds', '1-3,10']).seeds).toEqual([1, 2, 3, 10]);
    expect(() => parseArgs(['--seeds', '6-3'])).toThrow(/backwards/);
  });

  it('takes latency as a non-negative number of ticks, nothing else', () => {
    expect(parseArgs(['--latency', '120']).latency).toBe(120);
    expect(parseArgs(['--latency', '0']).latency).toBe(0);
    // 'measured' died with the model: a synchronous engine has no wall
    // clock worth pricing in, so the flag takes ticks alone now.
    expect(() => parseArgs(['--latency', 'measured'])).toThrow(/number/);
    expect(() => parseArgs(['--latency', 'soon'])).toThrow(/number/);
    // Negative delay would only be clamped to zero downstream — refused
    // here instead, so the flag never silently means something else.
    expect(() => parseArgs(['--latency', '-5'])).toThrow(/non-negative/);
  });

  it('arms the match watchdog with a sane ceiling', () => {
    expect(parseArgs([]).matchTimeoutMs).toBe(600_000);
    expect(parseArgs(['--match-timeout-ms', '30000']).matchTimeoutMs).toBe(
      30_000,
    );
    expect(() => parseArgs(['--match-timeout-ms', '0'])).toThrow(/positive/);
    expect(() => parseArgs(['--match-timeout-ms', '-5'])).toThrow(/positive/);
  });

  it('will not silently swallow a flag that wanted a value', () => {
    expect(() => parseArgs(['--seeds', '--trace'])).toThrow(/wants a value/);
  });

  it('reads one playbook for both seats, or one per seat', () => {
    // The bare form is what every recorded run in the README used, so it
    // has to keep meaning what it meant.
    expect(parseArgs([]).strategies).toEqual([
      AiStrategyId.steward,
      AiStrategyId.steward,
    ]);
    expect(parseStrategies('warlord')).toEqual([
      AiStrategyId.warlord,
      AiStrategyId.warlord,
    ]);
    expect(parseStrategies('steward:warlord')).toEqual([
      AiStrategyId.steward,
      AiStrategyId.warlord,
    ]);
    expect(parseStrategies(' abbot : fletcher ')).toEqual([
      AiStrategyId.abbot,
      AiStrategyId.fletcher,
    ]);
  });

  it('refuses a playbook it does not have rather than quietly seating the steward', () => {
    // The old cast let "stewart" through as an AiStrategyId, and strategyOf
    // turned it into the steward — a typo that measured the default
    // playbook against itself and reported the name you asked for.
    expect(() => parseStrategies('stewart')).toThrow(/does not know/);
    expect(() => parseStrategies('steward:wizard')).toThrow(/does not know/);
    expect(() => parseStrategies('a:b:c')).toThrow(/wants/);
  });

  it('reads --jobs as a count or as max, and refuses nonsense', () => {
    expect(parseArgs([]).jobs).toBe(1);
    expect(parseArgs(['--jobs', '4']).jobs).toBe(4);
    expect(parseArgs(['--jobs', 'max']).jobs).toBeGreaterThanOrEqual(1);
    expect(() => parseArgs(['--jobs', '0'])).toThrow(/positive integer/);
    expect(() => parseArgs(['--jobs', '2.5'])).toThrow(/positive integer/);
  });
});
