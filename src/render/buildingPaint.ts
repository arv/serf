import * as THREE from 'three';
import {paintedPixels} from './paintedTextures';
import {Painting, pick, random, rgb} from './paintKit';

/**
 * The painted surfaces of the village. A building's geometry says what color
 * each part is, as it always has, and also what it is made of; the surface's
 * painting is laid over that color as detail, so straw, grain and mortar
 * come from here and the color still comes from the part.
 */

/** What a part is made of: a layer of the sheet. */
export const Surface = {
  plain: 0,
  thatch: 1,
  /** Grain along u. */
  timber: 2,
  /** Boards along u, with the gaps between them. */
  planks: 3,
  plaster: 4,
  stone: 5,
  tile: 6,
  cloth: 7,
  paper: 8,
  /** The cut face of a thatch: straw seen end on, in courses. */
  straw: 9,
  /** Split-wood shingles in courses that climb along v. */
  shingle: 10,
  /** A single rock's face: mottled and split. */
  boulder: 11,
} as const;
export type Surface = (typeof Surface)[keyof typeof Surface];

/** How much of a building's unit square one repeat of each covers. */
export const SURFACE_SPAN: Record<Surface, number> = {
  [Surface.plain]: 1,
  [Surface.thatch]: 0.42,
  [Surface.timber]: 0.34,
  [Surface.planks]: 0.34,
  [Surface.plaster]: 0.55,
  [Surface.stone]: 0.3,
  [Surface.tile]: 0.4,
  [Surface.cloth]: 0.22,
  [Surface.paper]: 0.4,
  [Surface.straw]: 0.2,
  [Surface.shingle]: 0.34,
  [Surface.boulder]: 0.42,
};

/**
 * Give a geometry its surface: the `aSurface` and `aSurfaceUv` a
 * PaintedMaterial reads. Unless it already carries a layout, each corner is
 * projected along whichever axis its triangle faces most, or run along
 * `grain` where there is one.
 */
export function applySurface(
  geo: THREE.BufferGeometry,
  surface: Surface,
  grain?: THREE.Vector3,
): THREE.BufferGeometry {
  const at = geo.getAttribute('position');
  geo.setAttribute(
    'aSurface',
    new THREE.BufferAttribute(new Float32Array(at.count).fill(surface), 1),
  );
  if (geo.getAttribute('aSurfaceUv')) return geo;
  const span = SURFACE_SPAN[surface];
  const index = geo.getIndex();
  const corners = [0, 1, 2].map(() => new THREE.Vector3());
  const face = new THREE.Vector3();
  const edge = new THREE.Vector3();
  const u = new THREE.Vector3();
  const v = new THREE.Vector3();
  const uv = new Float32Array(at.count * 2);
  const total = index ? index.count : at.count;
  for (let i = 0; i + 2 < total; i += 3) {
    const ids = [0, 1, 2].map(k => (index ? index.getX(i + k) : i + k));
    for (let k = 0; k < 3; k++) corners[k]!.fromBufferAttribute(at, ids[k]!);
    face.subVectors(corners[1]!, corners[0]!);
    face.cross(edge.subVectors(corners[2]!, corners[0]!)).normalize();
    if (grain && Math.abs(face.dot(grain)) < 0.8) {
      u.copy(grain);
      v.crossVectors(face, grain).normalize();
    } else {
      const x = Math.abs(face.x);
      const y = Math.abs(face.y);
      const z = Math.abs(face.z);
      if (y >= x && y >= z) {
        u.set(1, 0, 0);
        v.set(0, 0, 1);
      } else if (x >= z) {
        u.set(0, 0, 1);
        v.set(0, 1, 0);
      } else {
        u.set(1, 0, 0);
        v.set(0, 1, 0);
      }
    }
    for (let k = 0; k < 3; k++) {
      uv[ids[k]! * 2] = corners[k]!.dot(u) / span;
      uv[ids[k]! * 2 + 1] = corners[k]!.dot(v) / span;
    }
  }
  geo.setAttribute('aSurfaceUv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

const PIXELS = 256;
type Paint = (art: Painting, next: () => number) => void;

const at = (next: () => number): [number, number] => [
  next() * PIXELS,
  next() * PIXELS,
];

function mottle(
  art: Painting,
  next: () => number,
  count: number,
  tones: number[],
  radius: number,
  alpha: number,
): void {
  const colors = tones.map(rgb);
  for (let i = 0; i < count; i++) {
    art.blot(...at(next), 3 + next() ** 2 * radius, pick(next, colors), alpha);
  }
}

function speckle(
  art: Painting,
  next: () => number,
  count: number,
  tones: number[],
): void {
  const colors = tones.map(rgb);
  for (let i = 0; i < count; i++) {
    art.disc(...at(next), 0.6 + next(), 0.6 + next(), pick(next, colors), 0.75);
  }
}

/** Straw lying down the slope (along v), in overlapping courses. */
const thatch: Paint = (art, next) => {
  const dark = [0x3b2710, 0x4e3517, 0x2a1b0a].map(rgb);
  const light = [0xb89152, 0xd2ae6c, 0x92703a, 0xe6c888].map(rgb);
  mottle(art, next, 90, [0x4a3216, 0xa8844a], 30, 0.45);
  const strands = (count: number, from: number, deep: number): void => {
    for (let i = 0; i < count; i++) {
      const x = next() * PIXELS;
      const y = from + next() * deep;
      const long = 12 + next() * 34;
      const slant = (next() - 0.5) * 9;
      art.blade(
        x,
        y,
        x + slant,
        y + long,
        1.1,
        2.6,
        pick(next, light),
        pick(next, dark),
        0.85,
        (next() - 0.5) * 6,
      );
    }
  };
  strands(1500, 0, PIXELS);
  // Each course ends in a ragged lip over the shadow it throws.
  const course = PIXELS / 3;
  for (let row = 0; row < 3; row++) {
    const y = row * course;
    for (let x = 0; x < PIXELS; x += 4) {
      art.blot(x, y - 5 + next() * 4, 9, rgb(0x140c04), 0.5);
    }
    for (let i = 0; i < 190; i++) {
      const x = next() * PIXELS;
      const long = 7 + next() * 17;
      art.blade(
        x,
        y + 3 + next() * 7,
        x + (next() - 0.5) * 7,
        y + 5 + long,
        1,
        2.4,
        pick(next, light),
        pick(next, light),
        0.95,
      );
    }
  }
};

const timber: Paint = (art, next) => {
  mottle(art, next, 70, [0x4a2f18, 0x9a7048], 40, 0.4);
  const tones = [0x2c1a0c, 0x442913, 0x9c744a, 0xb48c5c, 0x5a3a20].map(rgb);
  for (let i = 0; i < 520; i++) {
    const [x, y] = at(next);
    const long = 24 + next() * 90;
    art.blade(
      x,
      y,
      x + long,
      y + (next() - 0.5) * 5,
      0.8 + next() * 2.2,
      0.6,
      pick(next, tones),
      pick(next, tones),
      0.7,
      (next() - 0.5) * 7,
    );
  }
  for (let i = 0; i < 7; i++) {
    const [x, y] = at(next);
    art.disc(x, y, 7 + next() * 7, 3 + next() * 2, rgb(0x2a180a), 0.85);
    art.disc(x, y, 3, 1.5, rgb(0x120a04));
  }
};

const planks: Paint = (art, next) => {
  timber(art, next);
  const board = PIXELS / 6;
  for (let i = 0; i < 6; i++) {
    const y = i * board;
    // Each board its own shade, with a lit edge beside the dark gap.
    const shade = next() < 0.5 ? rgb(0x2a1808) : rgb(0xc29a68);
    for (let x = 0; x < PIXELS; x += 3) {
      art.blot(x, y + board / 2, board * 0.5, shade, 0.07);
    }
    art.blade(
      0,
      y + 1,
      PIXELS,
      y + 1,
      5,
      5,
      rgb(0x0e0703),
      rgb(0x0e0703),
      0.95,
    );
    art.blade(
      0,
      y + 5.5,
      PIXELS,
      y + 5.5,
      2,
      2,
      rgb(0xc8a272),
      rgb(0xc8a272),
      0.7,
    );
    const joint = next() * PIXELS;
    art.blade(
      joint,
      y + 3,
      joint,
      y + board - 1,
      3,
      3,
      rgb(0x140b04),
      rgb(0x140b04),
      0.85,
    );
    for (const dx of [-9, 9])
      art.disc(joint + dx, y + board * 0.5, 2.4, 2.4, rgb(0x1a120a));
  }
};

const plaster: Paint = (art, next) => {
  mottle(art, next, 150, [0x9c8a64, 0xe4d8b8, 0x7d6c4a], 42, 0.3);
  speckle(art, next, 1600, [0x6e5e40, 0xf0e6cc, 0x948260]);
  for (let i = 0; i < 16; i++) {
    let [x, y] = at(next);
    let heading = next() * Math.PI * 2;
    for (let k = 0; k < 5; k++) {
      heading += (next() - 0.5) * 1.4;
      const nx = x + Math.cos(heading) * 11;
      const ny = y + Math.sin(heading) * 11;
      art.blade(x, y, nx, ny, 1.4, 1, rgb(0x4c3e28), rgb(0x4c3e28), 0.6);
      x = nx;
      y = ny;
    }
  }
};

const stone: Paint = (art, next) => {
  // Mortar, then fitted blocks set in staggered courses.
  mottle(art, next, 80, [0x23201a, 0x4a463c], 30, 0.6);
  const rows = 5;
  const tall = PIXELS / rows;
  for (let row = 0; row < rows; row++) {
    for (let x = (row % 2) * 26; x < PIXELS + (row % 2) * 26;) {
      const wide = 38 + next() * 42;
      const y = row * tall + tall / 2 + (next() - 0.5) * 5;
      const tone = pick(
        next,
        [0x8a857a, 0x9c968a, 0x716c60, 0x847a68].map(rgb),
      );
      const thick = tall - 7 - next() * 5;
      const tilt = (next() - 0.5) * 6;
      const [from, to] = [x + thick * 0.28, x + wide - thick * 0.28];
      const shade = rgb(0x16130e);
      art.blade(
        from + 2,
        y - 4,
        to + 2,
        y - 4 + tilt,
        thick,
        thick,
        shade,
        shade,
        0.8,
      );
      // Strokes side by side square off the ends a single one would round.
      for (const off of [-0.2, 0, 0.2]) {
        const dy = off * thick;
        art.blade(
          from,
          y + dy,
          to,
          y + dy + tilt,
          thick * 0.62,
          thick * 0.62,
          tone,
        );
      }
      const lit = rgb(0xc8c1b0);
      const dim = rgb(0x2e2a20);
      art.blade(
        from,
        y + thick * 0.32,
        to,
        y + thick * 0.32 + tilt,
        3,
        3,
        lit,
        lit,
        0.6,
      );
      art.blade(
        from,
        y - thick * 0.3,
        to,
        y - thick * 0.3 + tilt,
        5,
        5,
        dim,
        dim,
        0.45,
      );
      art.blot(x + wide * (0.3 + next() * 0.4), y, thick * 0.6, dim, 0.3);
      x += wide;
    }
  }
  speckle(art, next, 1100, [0x2c2920, 0xc0baa8, 0x5c5848]);
};

const boulder: Paint = (art, next) => {
  mottle(art, next, 130, [0x45453c, 0x56554a, 0xa29e90, 0x847d68], 34, 0.55);
  // Splits, each with the light catching its lower lip.
  for (let i = 0; i < 34; i++) {
    let [x, y] = at(next);
    let heading = -Math.PI / 2 + (next() - 0.5) * 2.4;
    for (let k = 0; k < 6; k++) {
      heading += (next() - 0.5) * 1.1;
      const nx = x + Math.cos(heading) * 11;
      const ny = y + Math.sin(heading) * 11;
      const w = 3 - k * 0.4;
      const lip = rgb(0xb6b2a2);
      const gap = rgb(0x25251f);
      art.blade(x + 2, y - 2, nx + 2, ny - 2, w * 0.7, w * 0.6, lip, lip, 0.5);
      art.blade(x, y, nx, ny, w, w - 0.4, gap, gap, 0.8);
      x = nx;
      y = ny;
    }
  }
  speckle(art, next, 1500, [0x2f2f28, 0xbab8a8, 0x5e5d50, 0x6c7044]);
};

/** Rounded roof tiles in courses, each lapping the one below it. */
const tile: Paint = (art, next) => {
  mottle(art, next, 60, [0x30363e, 0x7a828c], 30, 0.4);
  const rows = 4;
  const cols = 6;
  const tall = PIXELS / rows;
  const wide = PIXELS / cols;
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const cx = col * wide + wide / 2;
      const cy = row * tall + tall * 0.42;
      const tone = pick(next, [0x78828e, 0x6a727c, 0x868c92].map(rgb));
      art.disc(cx, cy - 7, wide * 0.5, tall * 0.4, rgb(0x0c0e12), 0.85);
      art.disc(cx, cy, wide * 0.45, tall * 0.4, tone);
      art.blade(
        cx - wide * 0.12,
        cy - tall * 0.2,
        cx - wide * 0.12,
        cy + tall * 0.55,
        7,
        5,
        rgb(0xaab4c0),
        tone,
        0.7,
      );
      art.blade(
        cx + wide * 0.46,
        cy - tall * 0.3,
        cx + wide * 0.46,
        cy + tall * 0.55,
        5,
        5,
        rgb(0x14171c),
        rgb(0x14171c),
        0.8,
      );
    }
  }
  speckle(art, next, 700, [0x1a1e24, 0xa8aeb4, 0x4a5a3a]);
};

const cloth: Paint = (art, next) => {
  for (let x = 0; x < PIXELS; x += 3) {
    art.blade(x, 0, x, PIXELS, 1.2, 1.2, rgb(0x6a6a6a), rgb(0x6a6a6a), 0.2);
  }
  for (let y = 0; y < PIXELS; y += 3) {
    art.blade(0, y, PIXELS, y, 1.2, 1.2, rgb(0xc8c8c8), rgb(0xc8c8c8), 0.16);
  }
  // Hanging folds.
  for (let i = 0; i < 6; i++) {
    const x = (i + 0.3 + next() * 0.4) * (PIXELS / 6);
    art.blade(
      x,
      0,
      x + (next() - 0.5) * 14,
      PIXELS,
      20,
      14,
      rgb(0x383838),
      rgb(0x383838),
      0.35,
    );
    art.blade(
      x + 15,
      0,
      x + 15,
      PIXELS,
      10,
      8,
      rgb(0xe0e0e0),
      rgb(0xe0e0e0),
      0.3,
    );
  }
  speckle(art, next, 500, [0x555555, 0xbbbbbb]);
};

const paper: Paint = (art, next) => {
  mottle(art, next, 90, [0xb89c62, 0xfff0c4], 40, 0.35);
  for (let i = 0; i < 260; i++) {
    const [x, y] = at(next);
    art.blade(
      x,
      y,
      x + (next() - 0.5) * 22,
      y + (next() - 0.5) * 22,
      0.9,
      0.7,
      rgb(0x9c8450),
      rgb(0x9c8450),
      0.35,
    );
  }
};

const straw: Paint = (art, next) => {
  mottle(art, next, 70, [0x4a3216, 0xa8844a], 24, 0.5);
  for (let i = 0; i < 1700; i++) {
    const [x, y] = at(next);
    art.disc(
      x,
      y,
      1.4 + next() * 1.8,
      1.2 + next() * 1.6,
      pick(next, [0x2c1c0a, 0xcaa662, 0x8a6830, 0xe4c684].map(rgb)),
      0.9,
    );
  }
  for (let row = 0; row < 3; row++) {
    const y = (row * PIXELS) / 3;
    art.blade(0, y, PIXELS, y, 9, 9, rgb(0x180e04), rgb(0x180e04), 0.75);
  }
};

/** Each course laps the one below it and throws a shadow down onto it. */
const shingle: Paint = (art, next) => {
  const rows = 5;
  const tall = PIXELS / rows;
  const tones = [0x9c6c3a, 0x7c5028, 0xb58650, 0x6a4220, 0x8c5e32].map(rgb);
  for (let row = 0; row < rows; row++) {
    const y = row * tall;
    for (let x = (row % 2) * 13; x < PIXELS + (row % 2) * 13;) {
      const wide = 24 + next() * 17;
      const cx = x + wide / 2;
      const drop = next() * 7;
      const tone = pick(next, tones);
      const dark = rgb(0x1c0e04);
      art.blade(
        cx,
        y + 6 - drop,
        cx,
        y + tall,
        wide + 4,
        wide + 4,
        dark,
        dark,
        0.85,
      );
      art.blade(cx, y + 14 - drop, cx, y + tall + 12, wide - 3, wide - 3, tone);
      for (let k = 0; k < 7; k++) {
        const gx = cx + (next() - 0.5) * (wide - 9);
        const grain = pick(next, [0x3a220e, 0xd8ac70, 0x5a3818].map(rgb));
        art.blade(
          gx,
          y + 8 + next() * 14,
          gx + (next() - 0.5) * 3,
          y + 22 + next() * 34,
          1.3,
          0.7,
          grain,
          grain,
          0.65,
        );
      }
      // The worn lower lip catches the light.
      const lip = rgb(0xe0b478);
      art.blade(
        cx - wide * 0.24,
        y + 8 - drop,
        cx + wide * 0.24,
        y + 8 - drop,
        2.6,
        2.6,
        lip,
        lip,
        0.7,
      );
      x += wide;
    }
  }
  speckle(art, next, 700, [0x241206, 0xcaa06a, 0x55602c]);
};

/** In layer order: the color each starts from, and its strokes. */
const PAINTINGS: [number, Paint | null][] = [
  [0xffffff, null],
  [0x7c5c2e, thatch],
  [0x6e4a2a, timber],
  [0x705030, planks],
  [0xc4b490, plaster],
  [0x38342b, stone],
  [0x505862, tile],
  [0x909090, cloth],
  [0xdcc488, paper],
  [0x7a5a2a, straw],
  [0x845a30, shingle],
  [0x77766a, boulder],
];

/** The surfaces saved as one picture: each a square, one under the next. */
export const SURFACE_SHEET = {
  width: PIXELS,
  height: PIXELS * PAINTINGS.length,
};

/** Every surface as detail, in layer order. */
export function paintSurfaces(): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(PIXELS * PIXELS * 4 * PAINTINGS.length);
  for (const [layer, [base, strokes]] of PAINTINGS.entries()) {
    const art = new Painting(PIXELS, {base: rgb(base), wraps: true});
    strokes?.(art, random(0xb11d + layer));
    const detail = art.detail();
    bytes.set(detail.image.data as Uint8Array, layer * PIXELS * PIXELS * 4);
    detail.dispose();
  }
  return bytes;
}

let sheet: THREE.DataArrayTexture | null = null;

/** The surfaces, one to a layer: the saved picture of them when that has
 * been fetched, or else painted on first use. */
function surfaceSheet(): THREE.DataArrayTexture {
  if (sheet) return sheet;
  const bytes = paintedPixels('surfaces') ?? paintSurfaces();
  sheet = new THREE.DataArrayTexture(bytes, PIXELS, PIXELS, PAINTINGS.length);
  sheet.wrapS = THREE.RepeatWrapping;
  sheet.wrapT = THREE.RepeatWrapping;
  sheet.magFilter = THREE.LinearFilter;
  sheet.minFilter = THREE.LinearMipmapLinearFilter;
  sheet.generateMipmaps = true;
  sheet.anisotropy = 8;
  sheet.needsUpdate = true;
  return sheet;
}

/**
 * A Lambert material that paints each triangle with its surface, read from
 * the geometry's `aSurface` and `aSurfaceUv`. The shader is patched from the
 * class, so the copies a construction site makes keep their paint.
 */
export class PaintedMaterial extends THREE.MeshLambertMaterial {
  override onBeforeCompile(
    shader: THREE.WebGLProgramParametersWithUniforms,
  ): void {
    shader.uniforms.uSurfaces = {value: surfaceSheet()};
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aSurface;\nattribute vec2 aSurfaceUv;\nvarying float vSurface;\nvarying vec2 vSurfaceUv;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvSurface = aSurface;\nvSurfaceUv = aSurfaceUv;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nprecision highp sampler2DArray;\nuniform sampler2DArray uSurfaces;\nvarying float vSurface;\nvarying vec2 vSurfaceUv;',
      )
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\ndiffuseColor.rgb *= texture(uSurfaces, vec3(vSurfaceUv, floor(vSurface + 0.5))).rgb * 2.0;',
      );
  }

  override customProgramCacheKey(): string {
    return 'painted-building';
  }
}
