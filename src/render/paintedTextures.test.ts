import {describe, expect, it, vi} from 'vitest';
import {
  loadPaintedTextures,
  PAINTED,
  paintedPixels,
  type PaintedName,
} from './paintedTextures';

// build/paintedTextures.test.ts holds the saved pictures to their painters;
// this is what the game does when one does not arrive.
describe('loadPaintedTextures', () => {
  it('leaves a picture it cannot have to the painter', async () => {
    const names = Object.keys(PAINTED) as PaintedName[];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetching = vi.fn(() => Promise.reject(new Error('offline')));
    vi.stubGlobal('createImageBitmap', () => {});
    vi.stubGlobal('fetch', fetching);
    try {
      await expect(loadPaintedTextures()).resolves.toBeUndefined();
      for (const name of names) expect(paintedPixels(name)).toBeUndefined();
      // And the next screen to ask tries again.
      await loadPaintedTextures();
      expect(fetching).toHaveBeenCalledTimes(names.length * 2);
    } finally {
      vi.unstubAllGlobals();
      warn.mockRestore();
    }
  });
});
