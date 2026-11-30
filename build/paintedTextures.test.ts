import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {PAINTED, type PaintedName} from '../src/render/paintedTextures';
import {PAINTERS} from '../src/render/texturePainters';

const digest = (data: Uint8Array): string =>
  createHash('sha256').update(data).digest('hex').slice(0, 12);

const NAMES = Object.keys(PAINTERS) as PaintedName[];

describe('the textures painted ahead of time', () => {
  // The saved pictures are what players see: a painter changed without
  // baking again would change nothing on screen.
  it.each(NAMES)(
    'saved %s is what its painter paints now',
    {timeout: 60_000},
    name => {
      const {data, width, height} = PAINTERS[name]();
      expect({width, height}).toEqual({
        width: PAINTED[name].width,
        height: PAINTED[name].height,
      });
      expect(digest(data), 'out of date: run `pnpm bake:textures`').toBe(
        PAINTED[name].painted,
      );
    },
  );

  it.each(NAMES)('has %s on disk, named by what is in it', name => {
    const path = `public/textures/${PAINTED[name].file}`;
    expect(existsSync(path)).toBe(true);
    expect(PAINTED[name].file).toBe(
      `${name}-${digest(readFileSync(path))}.avif`,
    );
  });
});
