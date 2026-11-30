import type {Enum} from '../shared/enum.ts';
import * as GoodId from '../sim/defs/goodIdEnum.ts';

type GoodId = Enum<typeof GoodId>;
/**
 * The game palette — the Warcraft/Settlers key: bright saturated meadow,
 * clear water, high warm sun, gentle blue haze. Every color in the game
 * comes from this file so the scene stays in key. (Values are
 * pre-tone-mapping; the renderer applies ACES filmic.)
 *
 * One export per color rather than one object holding all of them: a mesh
 * paints with two or three of these, and naming them at the import is both
 * the shorter read at the point of use and an honest list of what a file
 * puts on the screen.
 */

// ——— World ———

/** Base meadow green (ground planes, wardrobe fitting room). */
export const grass = 0x587a2e;
/** Olive meadow patches. */
export const grassDry = 0x857c3c;
export const water = 0x1c444a;
export const waterShore = 0x3a5f54;
/** The middle of the lake. */
export const waterDeep = 0x0b1d2b;
/** Worn dirt. */
export const earthTrail = 0x7a5d3a;
/** Pavers. */
export const stoneRoad = 0x716c61;

// ——— Terrain painting: meadow hue range + bank/bed tones ———

/** Deep, damp meadow. */
export const grassLush = 0x35531d;
export const grassOlive = 0x4a5b22;
/** Sun-dried patches. */
export const grassGold = 0x66592a;
/** Trodden ground around buildings. */
export const trampledEarth = 0x62492a;
/** Bare patches the meadow has worn through to. */
export const soil = 0x57411f;
/** Mossy waterline. */
export const bankMoss = 0x233620;
export const riverbed = 0x1b2b24;

// ——— Scatter ———

/** Bright young stalk. */
export const stalk = 0xa8c94f;
export const stalkOld = 0x7fa03c;
/** Rich tuft green. */
export const leaf = 0x3f6a2a;
export const leafDark = 0x1f4420;
/** Warm grey. */
export const rock = 0x706f62;
export const rockDark = 0x4d4d43;
/** Mountain caps. */
export const peakSnow = 0xedf2f4;
export const ironOre = 0x7a5c4f;
export const silverOre = 0xb9c0c8;
export const goldOre = 0xd4a93c;

// ——— Architecture — warm timber, pale plaster, cloth accents ———

/** Pale plaster walls. */
export const paper = 0xefe3cc;
/** Dark timber. */
export const wood = 0x4a3220;
export const woodLight = 0x7d5a35;
/** Banners / accents. */
export const vermillion = 0xbf4342;
/** Cloth. */
export const indigo = 0x30437a;
/** Glowing lanterns — a window with a fire behind it, the light on the
 * stone around it. Deeper and more saturated than the light reads on
 * screen: the renderer grades ACES filmic at 1.32 exposure, which walks a
 * bright warm colour toward white, and the paler amber this started at
 * (0xffc46b) came out of it as cream. */
export const lantern = 0xffb23c;

// ——— Atmosphere ———

/** Hemisphere sky. */
export const skyLight = 0xbfcdea;
/** Green bounce light. */
export const groundBounce = 0x75704a;
/** How strong the sky's light is, and the summer sun with its warm color.
 * The renderer lights the scene with these and the seasons return to them. */
export const skyStrength = 1.25;
export const sunLight = 0xffe6bd;
export const sunStrength = 2.95;
export const background = 0x1b1d24;
/** Distant pale haze. */
export const fog = 0x9aa6a4;

// ——— Verdicts ———

/**
 * Green for a placement that will work — or for ground that still has
 * something on it — red for one that will not. Apart from the world colors
 * above on purpose: those are the key the scene is painted in, and these
 * two are feedback painted over it, in no key at all.
 */
export const verdictGood = 0x7fbf6a;
export const verdictBad = 0xd45252;

/** Color of a good when carried on a serf's shoulders (and in UI accents). */
export const goodColors: Record<GoodId, number> = {
  [GoodId.water]: 0x5a8ab0,
  [GoodId.wheat]: 0xd9b12e,
  [GoodId.wood]: 0x8fae4f,
  [GoodId.stone]: 0x8d8577,
  [GoodId.iron]: 0x6e6259,
  [GoodId.silver]: 0xb9c0c8,
  [GoodId.gold]: 0xd4a93c,
  [GoodId.sword]: 0xd8dde3,
  [GoodId.spear]: 0xb08d57,
  [GoodId.bow]: 0x3a2418,
  [GoodId.ale]: 0xe4d29a,
  [GoodId.flour]: 0xd2b061,
  [GoodId.food]: 0xf4efe0,
  [GoodId.axe]: 0xb87f4a,
  [GoodId.pickaxe]: 0x84796e,
  [GoodId.scythe]: 0xc2b089,
  [GoodId.hammer]: 0x9a8d80,
  [GoodId.cauldron]: 0xb0763f,
  [GoodId.rod]: 0xa08a5f,
  [GoodId.sled]: 0x8a6238,
  [GoodId.wheelbarrow]: 0x9c7445,
};
