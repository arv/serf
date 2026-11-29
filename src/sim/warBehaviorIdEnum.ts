/**
 * The brain's war behaviors, as a JS enum module — the reactive verbs
 * (systems/ai.ts) that make a seat visibly answer the match: harassment
 * sorties, grudges, outpost defense, the losing march that turns home, the
 * scout that runs. Named so each can be ablated alone (`--war <ids>` in the
 * lab), exactly as the economy rules are: a behavior that pays and a
 * behavior that merely fires must be tellable apart, and a behavior whose
 * payoff is drama rather than win rate still owes proof that it does not
 * COST a rate.
 */
export const harassSortie = 1 as const;
export type harassSortie = typeof harassSortie;
export const grudge = 2 as const;
export type grudge = typeof grudge;
export const defendOutpost = 3 as const;
export type defendOutpost = typeof defendOutpost;
export const retreatMarch = 4 as const;
export type retreatMarch = typeof retreatMarch;
export const scoutFlees = 5 as const;
export type scoutFlees = typeof scoutFlees;
export const heraldMarch = 6 as const;
export type heraldMarch = typeof heraldMarch;
export const focusFire = 7 as const;
export type focusFire = typeof focusFire;
// 8 was withdrawWounded, micro's other half: pulling a man below a third
// of his health a step out of the line. Removed when it was measured on
// its own and cost `hard` seven points against `normal` (defs/difficulty.ts
// Difficulty.micro). Not reused, so an old lab trace still reads.
export const wipedMarch = 9 as const;
export type wipedMarch = typeof wipedMarch;
export const flankMarch = 10 as const;
export type flankMarch = typeof flankMarch;
export const lastStand = 11 as const;
export type lastStand = typeof lastStand;
export const clearYard = 12 as const;
export type clearYard = typeof clearYard;
