/**
 * The big detail textures, painted ahead of time.
 *
 * Painting them when the game starts held the first screen up for about a
 * second. `pnpm bake:textures` runs the same painters on a developer's
 * machine and saves what they make under public/textures/; the game fetches
 * those beside the models, and the browser decodes them off the main thread.
 * One that cannot be had (a browser without AVIF, a missing file, a test) is
 * painted on the spot instead, when it is first wanted.
 *
 * The smaller cut-out textures (leaves, tufts) are still painted at start:
 * they take little time, and a lossy picture does their see-through edges
 * no good.
 */
import manifest from './paintedTextures.json';

export type PaintedName = keyof typeof manifest;

export const PAINTED = manifest;

const loaded = new Map<PaintedName, Uint8Array<ArrayBuffer>>();
let loading: Promise<void> | null = null;

/** A saved picture's pixels, or undefined if the painter has to be asked. */
export function paintedPixels(
  name: PaintedName,
): Uint8Array<ArrayBuffer> | undefined {
  return loaded.get(name);
}

/** Fetch the saved pictures, once per page. Never rejects: whatever fails to
 * arrive gets painted, and the next call tries for it again. */
export function loadPaintedTextures(): Promise<void> {
  // Nothing to decode a picture with outside a browser.
  if (typeof createImageBitmap !== 'function') return Promise.resolve();
  loading ??= Promise.all(
    (Object.keys(manifest) as PaintedName[]).map(load),
  ).then(all => {
    if (all.includes(false)) loading = null;
  });
  return loading;
}

async function load(name: PaintedName): Promise<boolean> {
  if (loaded.has(name)) return true;
  const {file, width, height} = manifest[name];
  try {
    const response = await fetch(`/textures/${file}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bitmap = await createImageBitmap(await response.blob(), {
      // The bytes as saved: no matching to the screen's colors.
      colorSpaceConversion: 'none',
      premultiplyAlpha: 'none',
    });
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', {willReadFrequently: true})!;
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const {data} = context.getImageData(0, 0, width, height);
    loaded.set(name, new Uint8Array(data.buffer));
    return true;
  } catch (err) {
    console.warn(`painting the ${name} texture here: ${String(err)}`);
    return false;
  }
}
