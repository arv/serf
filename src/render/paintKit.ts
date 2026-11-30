import * as THREE from 'three';

/**
 * A small software painter for the textures the landscape is made of:
 * blades, leaves and stains laid into a buffer and handed to the GPU. It
 * needs no canvas, so what wears these loads anywhere, tests included, and
 * it is seeded, so a valley looks the same on every visit.
 *
 * Row 0 is the bottom of the picture, as texture coordinates have it.
 */

/** Red, green and blue in sRGB, 0..1. */
export type RGB = readonly [number, number, number];

export function rgb(hex: number): RGB {
  return [
    ((hex >> 16) & 255) / 255,
    ((hex >> 8) & 255) / 255,
    (hex & 255) / 255,
  ];
}

export function blend(a: RGB, b: RGB, t: number): RGB {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

/** Mulberry32: a deterministic stream of numbers in [0, 1). */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(next: () => number, from: readonly T[]): T {
  return from[(next() * from.length) | 0]!;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

const STEPS = 1 << 16;
/** sRGB to linear, looked up: detail() asks three times for every pixel,
 * twice over, and a power apiece is most of what it would cost. */
const LINEAR = Float64Array.from({length: STEPS + 1}, (_, i) => {
  const v = i / STEPS;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

const toLinear = (v: number): number => LINEAR[(clamp01(v) * STEPS + 0.5) | 0]!;

/** Math.hypot, without the care it takes over numbers far larger or smaller
 * than any in a picture, which costs it several times as long. */
const distance = (x: number, y: number): number => Math.sqrt(x * x + y * y);

export class Painting {
  /** Straight (not premultiplied) RGBA. */
  readonly px: Float32Array;
  /** Whether a mark leaving one edge comes back in at the other. */
  readonly wraps: boolean;
  readonly size: number;

  constructor(size: number, options: {base?: RGB; wraps?: boolean} = {}) {
    this.size = size;
    this.wraps = options.wraps ?? false;
    this.px = new Float32Array(size * size * 4);
    const base = options.base;
    if (base) {
      // One pixel, then copy what is laid so far onto what is not.
      this.px.set(base);
      this.px[3] = 1;
      for (let laid = 4; laid < this.px.length; laid *= 2) {
        this.px.copyWithin(laid, 0, laid);
      }
    }
  }

  #dab(x: number, y: number, color: RGB, alpha: number): void {
    const n = this.size;
    if (this.wraps) {
      x = ((x % n) + n) % n;
      y = ((y % n) + n) % n;
    } else if (x < 0 || y < 0 || x >= n || y >= n) return;
    const i = (y * n + x) * 4;
    const under = this.px[i + 3]! * (1 - alpha);
    const out = alpha + under;
    if (out <= 0) return;
    const px = this.px;
    px[i] = (color[0] * alpha + px[i]! * under) / out;
    px[i + 1] = (color[1] * alpha + px[i + 1]! * under) / out;
    px[i + 2] = (color[2] * alpha + px[i + 2]! * under) / out;
    px[i + 3] = out;
  }

  /** Visit each pixel of a box, at its center. */
  #over(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    visit: (x: number, y: number, cx: number, cy: number) => void,
  ): void {
    for (let y = Math.floor(y0); y <= Math.ceil(y1); y++) {
      for (let x = Math.floor(x0); x <= Math.ceil(x1); x++) {
        visit(x, y, x + 0.5, y + 0.5);
      }
    }
  }

  /**
   * A tapering stroke from a to b, bowed `bend` pixels to one side, its
   * color running from `from` to `to`: a blade of grass, a needle, a crack.
   */
  blade(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    width: number,
    tip: number,
    from: RGB,
    to: RGB = from,
    alpha = 1,
    bend = 0,
  ): void {
    const length = Math.hypot(bx - ax, by - ay) || 1;
    const mx = (ax + bx) / 2 - ((by - ay) / length) * bend;
    const my = (ay + by) / 2 + ((bx - ax) / length) * bend;
    const steps = bend === 0 ? 3 : 6;
    let px = ax;
    let py = ay;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const qx = (1 - t) ** 2 * ax + 2 * (1 - t) * t * mx + t * t * bx;
      const qy = (1 - t) ** 2 * ay + 2 * (1 - t) * t * my + t * t * by;
      const mid = (s - 0.5) / steps;
      const radius = (width + (tip - width) * mid) / 2;
      const color = blend(from, to, mid);
      const dx = qx - px;
      const dy = qy - py;
      const span = dx * dx + dy * dy || 1;
      const reach = radius + 1;
      const sx = px;
      const sy = py;
      this.#over(
        Math.min(px, qx) - reach,
        Math.min(py, qy) - reach,
        Math.max(px, qx) + reach,
        Math.max(py, qy) + reach,
        (x, y, cx, cy) => {
          const u = clamp01(((cx - sx) * dx + (cy - sy) * dy) / span);
          const d = distance(cx - sx - u * dx, cy - sy - u * dy);
          const cover = clamp01(radius - d + 0.5);
          if (cover > 0) this.#dab(x, y, color, cover * alpha);
        },
      );
      px = qx;
      py = qy;
    }
  }

  /** A pointed leaf, `angle` radians round from pointing right. */
  leaf(
    x: number,
    y: number,
    length: number,
    width: number,
    angle: number,
    color: RGB,
    rib: RGB = color,
  ): void {
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const reach = length / 2 + 1;
    this.#over(x - reach, y - reach, x + reach, y + reach, (ix, iy, cx, cy) => {
      const along = (cx - x) * cos + (cy - y) * sin;
      const across = -(cx - x) * sin + (cy - y) * cos;
      const t = (2 * along) / length;
      if (t < -1 || t > 1) return;
      const half = (width / 2) * (1 - t * t);
      const cover = clamp01(half - Math.abs(across) + 0.5);
      if (cover <= 0) return;
      // One half of the blade catches more light than the other.
      const tone: RGB =
        Math.abs(across) < 0.7
          ? rib
          : across > 0
            ? color
            : [color[0] * 0.84, color[1] * 0.86, color[2] * 0.88];
      this.#dab(ix, iy, tone, cover);
    });
  }

  /** A soft round stain, full at its middle. */
  blot(x: number, y: number, radius: number, color: RGB, alpha: number): void {
    this.#over(
      x - radius,
      y - radius,
      x + radius,
      y + radius,
      (ix, iy, cx, cy) => {
        const d = distance(cx - x, cy - y) / radius;
        if (d >= 1) return;
        const full = 1 - d * d;
        this.#dab(ix, iy, color, alpha * full * Math.sqrt(full));
      },
    );
  }

  /** A hard-edged ellipse. */
  disc(
    x: number,
    y: number,
    rx: number,
    ry: number,
    color: RGB,
    alpha = 1,
  ): void {
    this.#over(
      x - rx - 1,
      y - ry - 1,
      x + rx + 1,
      y + ry + 1,
      (ix, iy, cx, cy) => {
        const d = distance((cx - x) / rx, (cy - y) / ry);
        const cover = clamp01((1 - d) * Math.min(rx, ry) + 0.5);
        if (cover > 0) this.#dab(ix, iy, color, cover * alpha);
      },
    );
  }

  /** The picture as a texture of colors. */
  texture(options: {cutout?: number} = {}): THREE.DataTexture {
    const bytes = new Uint8Array(this.px.length);
    // Clear pixels take the average color, so a filtered edge never fringes
    // toward black.
    const mean = [0, 0, 0];
    let weight = 0;
    for (let i = 0; i < this.px.length; i += 4) {
      const a = this.px[i + 3]!;
      for (let k = 0; k < 3; k++) mean[k]! += this.px[i + k]! * a;
      weight += a;
    }
    for (let i = 0; i < this.px.length; i += 4) {
      const clear = this.px[i + 3]! < 0.004;
      for (let k = 0; k < 3; k++) {
        const v = clear ? mean[k]! / (weight || 1) : this.px[i + k]!;
        bytes[i + k] = Math.round(clamp01(v) * 255);
      }
      bytes[i + 3] = Math.round(clamp01(this.px[i + 3]!) * 255);
    }
    const texture = finished(bytes, this.size, this.wraps);
    texture.colorSpace = THREE.SRGBColorSpace;
    if (options.cutout !== undefined) {
      texture.mipmaps = coveredMips(bytes, this.size, options.cutout);
      texture.generateMipmaps = false;
    }
    return texture;
  }

  /**
   * The picture as detail to multiply over a color: each pixel against the
   * picture's own average, in linear light, stored at half scale so it can
   * brighten as well as darken. Over any color, the average comes out as
   * that color.
   */
  detail(): THREE.DataTexture {
    const n = this.size * this.size;
    const mean = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) mean[k]! += toLinear(this.px[i * 4 + k]!) / n;
    }
    const bytes = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) {
        const ratio = toLinear(this.px[i * 4 + k]!) / mean[k]!;
        bytes[i * 4 + k] = Math.round(clamp01(ratio / 2) * 255);
      }
      bytes[i * 4 + 3] = 255;
    }
    return finished(bytes, this.size, this.wraps);
  }
}

/** A wrapping picture of detail from its bytes, as Painting.detail makes
 * one: for a picture that was painted earlier and saved. */
export function detailTexture(
  bytes: Uint8Array<ArrayBuffer>,
  size: number,
): THREE.DataTexture {
  return finished(bytes, size, true);
}

function finished(
  bytes: Uint8Array<ArrayBuffer>,
  size: number,
  wraps: boolean,
): THREE.DataTexture {
  const texture = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
  if (wraps) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
  }
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Mipmaps for cut-out foliage. Plain averaging thins leaves away with
 * distance, as ever fewer pixels clear the cut, so each level's alpha is
 * scaled until the same share of it survives as at full size.
 */
function coveredMips(
  bytes: Uint8Array,
  size: number,
  cutout: number,
): {data: Uint8Array<ArrayBuffer>; width: number; height: number}[] {
  const cut = cutout * 255;
  const share = (data: Uint8Array, gain: number): number => {
    let kept = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]! * gain > cut) kept++;
    return kept / (data.length / 4);
  };
  const full = share(bytes, 1);
  const levels = [{data: new Uint8Array(bytes), width: size, height: size}];
  let from = bytes;
  for (let n = size / 2; n >= 1; n /= 2) {
    const raw = new Uint8Array(n * n * 4);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const sum = [0, 0, 0];
        let alpha = 0;
        for (const [dx, dy] of [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ] as const) {
          const i = ((y * 2 + dy) * n * 2 + x * 2 + dx) * 4;
          const a = from[i + 3]! + 0.01;
          for (let k = 0; k < 3; k++) sum[k]! += from[i + k]! * a;
          alpha += a;
        }
        const o = (y * n + x) * 4;
        for (let k = 0; k < 3; k++) raw[o + k] = Math.round(sum[k]! / alpha);
        raw[o + 3] = Math.round(Math.min(255, alpha / 4));
      }
    }
    let lo = 0.2;
    let hi = 6;
    for (let step = 0; step < 14; step++) {
      const gain = (lo + hi) / 2;
      if (share(raw, gain) < full) lo = gain;
      else hi = gain;
    }
    const data = new Uint8Array(raw);
    for (let i = 3; i < data.length; i += 4) {
      data[i] = Math.min(255, Math.round(raw[i]! * hi));
    }
    levels.push({data, width: n, height: n});
    from = raw;
  }
  return levels;
}
