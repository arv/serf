import {paintSurfaces, SURFACE_SHEET} from './buildingPaint';
import {
  paintGrass,
  paintSoil,
  paintStone,
  GROUND_PIXELS,
  STONE_PIXELS,
} from './groundTexture';
import type {PaintedName} from './paintedTextures';

/** A picture as it goes to the GPU: RGBA bytes, a row at a time. */
export interface Picture {
  data: Uint8Array;
  width: number;
  height: number;
}

const square = (size: number, data: unknown): Picture => ({
  data: data as Uint8Array,
  width: size,
  height: size,
});

/**
 * Every texture that is painted ahead of time, and what paints it. The
 * baker (tools/textures/bake.mjs) saves what these return, and a test holds
 * the saved pictures to it.
 */
export const PAINTERS: Record<PaintedName, () => Picture> = {
  grass: () => square(GROUND_PIXELS, paintGrass().detail().image.data),
  soil: () => square(GROUND_PIXELS, paintSoil().detail().image.data),
  stone: () => square(STONE_PIXELS, paintStone().detail().image.data),
  surfaces: () => ({data: paintSurfaces(), ...SURFACE_SHEET}),
};
