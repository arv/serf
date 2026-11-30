import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {Painting, pick, random, rgb, blend, type RGB} from './paintKit';

/**
 * The woods of the valley, in the manner of the early 3D strategy games:
 * gnarled trunks under rounded masses of leaves, each mass a few dozen cards
 * wearing a painted sprig. Light and shade are painted into the cards'
 * colors, deep underneath and bright on the crown, and every card is lit as
 * part of its mass rather than as the flat thing it is.
 *
 * Broadleaves, a raked black pine, cedar and bamboo; shrubs, dead snags and
 * a clump of reeds. Each is one geometry on one material, feet on y=0.
 * Trees, snags and reeds are exactly 1 tall and shrubs 1 across, which is
 * what the scatter system plants.
 *
 * A leafy one also carries, in `userData.shadow`, its shape in a fraction
 * of the triangles: that is what the shadow map is given to draw (see
 * ScatterMesh).
 */

// --- The sprig sheet -----------------------------------------------------

const SHEET = 512;
const CELL = SHEET / 2;

/** A quarter of the sheet, by its lower-left corner in uv. */
type Cell = readonly [number, number];
const LEAVES: Cell = [0, 0];
const NEEDLES: Cell = [0.5, 0];
const CANE_LEAVES: Cell = [0, 0.5];
const BARK: Cell = [0.5, 0.5];
/** A texel that is solid white, for everything that isn't a sprig. */
const SOLID: readonly [number, number] = [0.985, 0.985];

const CUTOUT = 0.45;

/** Leaf tones from shade to sun: cool in the dark, yellow in the light. */
function leafTone(light: number): RGB {
  return light < 0.5
    ? blend(rgb(0x5f7a68), rgb(0xb4c294), light * 2)
    : blend(rgb(0xb4c294), rgb(0xfffbd0), light * 2 - 1);
}

function paintSheet(): THREE.Texture {
  const art = new Painting(SHEET);
  const next = random(0x7ee5);
  const spot = (cx: number, cy: number, r: number): [number, number] => {
    const angle = next() * Math.PI * 2;
    const out = Math.sqrt(next()) * r;
    return [cx + Math.cos(angle) * out, cy + Math.sin(angle) * out];
  };
  const middle = (cell: Cell): [number, number] => [
    cell[0] * SHEET + CELL / 2,
    cell[1] * SHEET + CELL / 2,
  ];

  // A spray of broad leaves: dark ones first, the sunlit ones on top.
  {
    const [cx, cy] = middle(LEAVES);
    const count = 270;
    for (let i = 0; i < count; i++) {
      const [x, y] = spot(cx, cy, 104);
      const light = Math.min(1, (i / count) * 0.85 + next() * 0.3);
      const out = Math.atan2(y - cy, x - cx);
      const angle = out + (next() - 0.5) * 2.1;
      const long = 17 + next() * 14;
      art.leaf(
        x,
        y,
        long,
        long * (0.46 + next() * 0.12),
        angle,
        leafTone(light),
        leafTone(light * 0.55),
      );
    }
  }
  // Pine: fans of needles.
  {
    const [cx, cy] = middle(NEEDLES);
    for (let i = 0; i < 46; i++) {
      const [x, y] = spot(cx, cy, 82);
      const light = Math.min(1, (i / 46) * 0.8 + next() * 0.3);
      const spread = Math.PI / 2 + (next() - 0.5) * 1.8;
      for (let k = 0; k < 17; k++) {
        const angle = spread + (k / 16 - 0.5) * 2.5;
        const long = 24 + next() * 13;
        art.blade(
          x,
          y,
          x + Math.cos(angle) * long,
          y + Math.sin(angle) * long,
          3.2,
          0.8,
          leafTone(light * 0.5),
          leafTone(light),
        );
      }
    }
  }
  // Bamboo: long leaves hanging in bunches.
  {
    const [cx, cy] = middle(CANE_LEAVES);
    for (let i = 0; i < 44; i++) {
      const [x, y] = spot(cx, cy + 22, 74);
      const light = Math.min(1, (i / 44) * 0.8 + next() * 0.3);
      const angle = -Math.PI / 2 + (next() - 0.5) * 2.2;
      const long = 46 + next() * 30;
      art.leaf(
        x + Math.cos(angle) * long * 0.4,
        y + Math.sin(angle) * long * 0.4,
        long,
        11 + next() * 4,
        angle,
        leafTone(light),
        leafTone(light * 0.5),
      );
    }
  }
  // Bark: grain running up the trunk.
  {
    const x0 = BARK[0] * SHEET;
    const y0 = BARK[1] * SHEET;
    for (let y = y0; y < SHEET; y++) {
      for (let x = x0; x < SHEET; x++)
        art.px.set([0.68, 0.66, 0.62, 1], (y * SHEET + x) * 4);
    }
    for (let i = 0; i < 520; i++) {
      const x = x0 + 4 + next() * (CELL - 8);
      const y = y0 + next() * (CELL - 30);
      const long = 14 + next() * 60;
      const tone = pick(
        next,
        [0x2e2620, 0x4b4036, 0x73685a, 0xd8cdb6, 0xf2ead4].map(rgb),
      );
      art.blade(
        x,
        y,
        x + (next() - 0.5) * 9,
        Math.min(y + long, SHEET - 2),
        1.5 + next() * 4,
        1,
        tone,
        tone,
        0.75,
        (next() - 0.5) * 8,
      );
    }
    for (let y = SHEET - 20; y < SHEET; y++) {
      for (let x = SHEET - 20; x < SHEET; x++)
        art.px.set([1, 1, 1, 1], (y * SHEET + x) * 4);
    }
  }
  return art.texture({cutout: CUTOUT});
}

// --- Geometry --------------------------------------------------------------

type Vec3 = [number, number, number];

/** What a mass of leaves is colored, underneath, at its side and on top. */
interface Greens {
  deep: THREE.Color;
  mid: THREE.Color;
  sun: THREE.Color;
}

function greens(deep: number, mid: number, sun: number): Greens {
  return {
    deep: new THREE.Color(deep),
    mid: new THREE.Color(mid),
    sun: new THREE.Color(sun),
  };
}

const OAK = greens(0x112110, 0x3f6022, 0x98b040);
const OLIVE = greens(0x1b240f, 0x566020, 0xaca844);
const SHADE = greens(0x0b1a13, 0x274722, 0x688532);
const PINE = greens(0x0b1c18, 0x264933, 0x668a50);
const CEDAR = greens(0x0d1f16, 0x294a2c, 0x6a8740);
const BAMBOO = greens(0x1d2d12, 0x4c6a24, 0x9fac48);
const SHRUB = greens(0x10200f, 0x31501f, 0x77903a);
const BARK_BROWN = new THREE.Color(0x6e503a);
const BARK_DARK = new THREE.Color(0x4a3a30);
const BARK_DEAD = new THREE.Color(0x8a7a66);
const CANE = new THREE.Color(0x8fa044);
const CANE_JOINT = new THREE.Color(0x4a5222);

class Builder {
  #position: number[] = [];
  #normal: number[] = [];
  #uv: number[] = [];
  #color: number[] = [];
  #index: number[] = [];
  /** The same shape in a few solids, for the shadow it casts. */
  #shade: THREE.BufferGeometry[] = [];
  readonly next: () => number;

  constructor(seed: number) {
    this.next = random(seed);
  }

  vertex(
    p: THREE.Vector3,
    n: THREE.Vector3,
    u: number,
    v: number,
    c: THREE.Color,
  ): number {
    this.#position.push(p.x, p.y, p.z);
    this.#normal.push(n.x, n.y, n.z);
    this.#uv.push(u, v);
    this.#color.push(c.r, c.g, c.b);
    return this.#position.length / 3 - 1;
  }

  triangle(a: number, b: number, c: number): void {
    this.#index.push(a, b, c);
  }

  /** One sprig: a square card facing `face`, lit as if it faced `lit`. */
  card(
    at: THREE.Vector3,
    face: THREE.Vector3,
    lit: THREE.Vector3,
    size: number,
    spin: number,
    cell: Cell,
    color: THREE.Color,
  ): void {
    const up =
      Math.abs(face.y) > 0.95
        ? new THREE.Vector3(1, 0, 0)
        : new THREE.Vector3(0, 1, 0);
    const right = up.cross(face).normalize().applyAxisAngle(face, spin);
    const over = face.clone().cross(right);
    const ids = (
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as const
    ).map(([a, b]) =>
      this.vertex(
        at
          .clone()
          .addScaledVector(right, (a * size) / 2)
          .addScaledVector(over, (b * size) / 2),
        lit,
        cell[0] + ((a + 1) / 2) * 0.5,
        cell[1] + ((b + 1) / 2) * 0.5,
        color,
      ),
    );
    this.triangle(ids[0]!, ids[1]!, ids[2]!);
    this.triangle(ids[0]!, ids[2]!, ids[3]!);
  }

  /** The color `height` up a mass, -1 underneath to 1 on the crown. */
  tone(greens: Greens, height: number): THREE.Color {
    const c = new THREE.Color();
    const ease = (a: number, b: number): number => {
      const t = Math.min(1, Math.max(0, (height - a) / (b - a)));
      return t * t * (3 - 2 * t);
    };
    if (height < 0.2) c.copy(greens.deep).lerp(greens.mid, ease(-0.5, 0.2));
    else c.copy(greens.mid).lerp(greens.sun, ease(0.2, 0.95));
    return c.multiplyScalar(0.82 + this.next() * 0.36);
  }

  /** Add a solid to the shape the shadow is cast from. */
  shade(solid: THREE.BufferGeometry): void {
    const bare = solid.index ? solid.toNonIndexed() : solid;
    bare.deleteAttribute('normal');
    bare.deleteAttribute('uv');
    this.#shade.push(bare);
    if (bare !== solid) solid.dispose();
  }

  /** A trunk, as far as its shadow cares: four flat sides a length. */
  shadeStem(path: Vec3[], radii: number[]): void {
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i + 1 < path.length; i++) {
      const from = new THREE.Vector3(...path[i]!);
      const along = new THREE.Vector3(...path[i + 1]!).sub(from);
      const length = along.length();
      const side = new THREE.CylinderGeometry(
        radii[i + 1]!,
        radii[i]!,
        length,
        4,
        1,
        true,
      );
      side.translate(0, length / 2, 0);
      side.applyQuaternion(
        new THREE.Quaternion().setFromUnitVectors(up, along.normalize()),
      );
      side.translate(from.x, from.y, from.z);
      this.shade(side);
    }
  }

  /** A dark solid heart, so a mass never shows daylight through itself. */
  heart(center: THREE.Vector3, radii: THREE.Vector3, greens: Greens): void {
    // Eight faces: nearly all of it is behind the sprigs.
    const ball = new THREE.OctahedronGeometry(1.2, 0);
    const points = ball.getAttribute('position');
    const color = greens.deep.clone().lerp(greens.mid, 0.35);
    for (let i = 0; i < points.count; i++) {
      const d = new THREE.Vector3().fromBufferAttribute(points, i);
      const lit = d.clone().divide(radii).normalize();
      const id = this.vertex(
        d.clone().multiply(radii).add(center),
        lit,
        SOLID[0],
        SOLID[1],
        d.y > 0.3 ? color : greens.deep,
      );
      if (i % 3 === 2) this.triangle(id - 2, id - 1, id);
    }
    ball.dispose();
  }

  /** A rounded mass of sprigs. */
  mass(
    center: Vec3,
    radius: number,
    squash: number,
    cards: number,
    size: number,
    greens: Greens,
    cell: Cell = LEAVES,
  ): void {
    const at = new THREE.Vector3(...center);
    const radii = new THREE.Vector3(radius, radius * squash, radius);
    this.heart(at, radii.clone().multiplyScalar(0.62), greens);
    // About as far out as the painted leaves reach.
    this.shade(
      new THREE.IcosahedronGeometry(1.08, 0)
        .scale(radii.x, radii.y, radii.z)
        .translate(at.x, at.y, at.z),
    );
    const golden = Math.PI * (3 - Math.sqrt(5));
    const turn = this.next() * 6.3;
    for (let i = 0; i < cards; i++) {
      // Spread evenly over everything but the very underside.
      const y = 1 - (i / Math.max(1, cards - 1)) * 1.55;
      const ring = Math.sqrt(Math.max(0, 1 - y * y));
      const a = i * golden + turn;
      const d = new THREE.Vector3(Math.cos(a) * ring, y, Math.sin(a) * ring);
      const where = d
        .clone()
        .multiply(radii)
        .multiplyScalar(0.72 + this.next() * 0.26)
        .add(at);
      const outward = d.clone().divide(radii).normalize();
      const face = outward
        .clone()
        .add(
          new THREE.Vector3(
            this.next() - 0.5,
            this.next() * 0.8,
            this.next() - 0.5,
          ),
        )
        .normalize();
      const lit = outward
        .clone()
        .add(new THREE.Vector3(0, 0.55, 0))
        .normalize();
      this.card(
        where,
        face,
        lit,
        size * (0.82 + this.next() * 0.36),
        this.next() * 6.3,
        cell,
        this.tone(greens, y),
      );
    }
  }

  /** A tapering, knotted length of trunk or branch along `path`. */
  limb(
    path: Vec3[],
    radii: number[],
    sides: number,
    color: THREE.Color,
    knots = 0.16,
    flare = 0,
  ): void {
    const points = path.map(p => new THREE.Vector3(...p));
    let side = new THREE.Vector3(1, 0, 0);
    const rings = points.map((p, i) => {
      const along = points[Math.min(i + 1, points.length - 1)]!.clone()
        .sub(points[Math.max(i - 1, 0)]!)
        .normalize();
      side = side.clone().addScaledVector(along, -side.dot(along)).normalize();
      const other = along.clone().cross(side);
      return Array.from({length: sides + 1}, (_, j) => {
        const a = ((j % sides) / sides) * Math.PI * 2;
        const out = side
          .clone()
          .multiplyScalar(Math.cos(a))
          .addScaledVector(other, Math.sin(a));
        let r = radii[i]! * (1 + Math.sin(a * 3 + i * 2.1) * knots);
        // Roots spread where the trunk meets the ground.
        if (i === 0 && flare > 0)
          r *= 1 + flare * (0.6 + 0.4 * Math.cos(a * 4));
        const shade = color.clone().multiplyScalar(i === 0 ? 0.65 : 1);
        return this.vertex(
          p.clone().addScaledVector(out, r),
          out,
          BARK[0] + 0.01 + (j / sides) * 0.44,
          BARK[1] + 0.01 + (i / Math.max(1, points.length - 1)) * 0.43,
          shade,
        );
      });
    });
    for (let i = 0; i + 1 < rings.length; i++) {
      for (let j = 0; j < sides; j++) {
        const a = rings[i]![j]!;
        const b = rings[i]![j + 1]!;
        const c = rings[i + 1]![j + 1]!;
        const d = rings[i + 1]![j]!;
        this.triangle(a, b, c);
        this.triangle(a, c, d);
      }
    }
  }

  /** A solid blade, base to tip: reeds are drawn, not painted. */
  blade(
    base: THREE.Vector3,
    bow: THREE.Vector3,
    tip: THREE.Vector3,
    width: number,
    from: THREE.Color,
    to: THREE.Color,
  ): void {
    const across = tip
      .clone()
      .sub(base)
      .cross(new THREE.Vector3(0, 0, 1))
      .normalize();
    if (across.lengthSq() < 0.5) across.set(1, 0, 0);
    const up = new THREE.Vector3(0, 1, 0);
    let last: [number, number] | null = null;
    for (let s = 0; s <= 3; s++) {
      const t = s / 3;
      const p = base
        .clone()
        .multiplyScalar((1 - t) ** 2)
        .addScaledVector(bow, 2 * (1 - t) * t)
        .addScaledVector(tip, t * t);
      const half = (width / 2) * (1 - t * 0.92);
      const color = from.clone().lerp(to, t);
      const pair: [number, number] = [
        this.vertex(
          p.clone().addScaledVector(across, -half),
          up,
          SOLID[0],
          SOLID[1],
          color,
        ),
        this.vertex(
          p.clone().addScaledVector(across, half),
          up,
          SOLID[0],
          SOLID[1],
          color,
        ),
      ];
      if (last) {
        this.triangle(last[0], last[1], pair[1]);
        this.triangle(last[0], pair[1], pair[0]);
      }
      last = pair;
    }
  }

  /** The finished geometry, feet at 0, scaled to 1 tall or 1 across. */
  finish(by: 'height' | 'span' = 'height'): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(this.#position, 3),
    );
    geo.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(this.#normal, 3),
    );
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.#uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.#color, 3));
    geo.setIndex(this.#index);
    geo.computeBoundingBox();
    const box = geo.boundingBox!;
    const floor = box.min.y;
    const size =
      by === 'height'
        ? box.max.y - box.min.y
        : Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
    const stand = (g: THREE.BufferGeometry): void => {
      g.translate(0, -floor, 0);
      g.scale(1 / size, 1 / size, 1 / size);
      g.computeBoundingBox();
    };
    stand(geo);
    if (this.#shade.length > 0) {
      const shadow = mergeGeometries(this.#shade);
      for (const solid of this.#shade) solid.dispose();
      stand(shadow);
      geo.userData.shadow = shadow;
    }
    return geo;
  }
}

// --- Species -------------------------------------------------------------

/** x, y, z, radius */
type Mass = [number, number, number, number];

/**
 * How finely a tree is built. The far one stands in the scenery ring, where
 * a stand is a few pixels a tree: fewer, bigger sprigs and no branches.
 */
interface Detail {
  cards: number;
  size: number;
  sides: number;
  branches: boolean;
}

const NEAR: Detail = {cards: 24, size: 1.08, sides: 5, branches: true};
const FAR: Detail = {cards: 9, size: 1.6, sides: 4, branches: false};

function broadleaf(
  detail: Detail,
  seed: number,
  lean: number,
  colors: Greens,
  crown: Mass[],
): THREE.BufferGeometry {
  const b = new Builder(seed);
  const trunk: Vec3[] = [
    [0, 0, 0],
    [lean * 0.75 + 0.025, 0.14, 0.02],
    [lean * 0.45 - 0.035, 0.31, -0.025],
    [lean, 0.48, 0.01],
  ];
  const girth = [0.082, 0.06, 0.055, 0.04];
  b.limb(trunk, girth, detail.sides, BARK_BROWN, 0.2, 0.85);
  b.shadeStem(trunk, girth);
  for (const [x, y, z, r] of crown) {
    if (detail.branches) {
      b.limb(
        [
          [lean * 0.7, 0.36, 0],
          [(lean + x) / 2 + 0.03, (0.4 + y) / 2, z / 2],
          [x * 0.9, y - r * 0.2, z * 0.9],
        ],
        [0.036, 0.024, 0.01],
        3,
        BARK_BROWN,
      );
    }
    b.mass([x, y, z], r, 0.74, detail.cards, r * detail.size, colors);
  }
  return b.finish();
}

function blackPine(detail: Detail): THREE.BufferGeometry {
  const b = new Builder(0x91e);
  const trunk: Vec3[] = [
    [0, 0, 0],
    [0.11, 0.2, 0],
    [-0.05, 0.42, 0.03],
    [0.08, 0.63, -0.02],
    [0, 0.86, 0],
  ];
  const girth = [0.07, 0.052, 0.044, 0.034, 0.018];
  b.limb(trunk, girth, detail.sides, BARK_DARK, 0.22, 0.7);
  b.shadeStem(trunk, girth);
  const pads: Mass[] = [
    [0.26, 0.46, 0.03, 0.2],
    [-0.25, 0.58, -0.06, 0.19],
    [0.2, 0.71, -0.07, 0.17],
    [-0.13, 0.81, 0.11, 0.16],
    [0.01, 0.93, 0, 0.17],
  ];
  for (const [x, y, z, r] of pads) {
    if (detail.branches) {
      b.limb(
        [
          [0, y - 0.09, 0],
          [x * 0.55, y - 0.03, z * 0.55],
          [x, y - 0.02, z],
        ],
        [0.026, 0.016, 0.008],
        3,
        BARK_DARK,
      );
    }
    // Needle clouds lie flat, the way the pruned pines of a garden do.
    b.mass(
      [x, y, z],
      r,
      0.38,
      Math.round(detail.cards * 0.8),
      r * detail.size * 1.05,
      PINE,
      NEEDLES,
    );
  }
  return b.finish();
}

function cedar(detail: Detail): THREE.BufferGeometry {
  const b = new Builder(0xcedd);
  b.limb(
    [
      [0, 0, 0],
      [0.01, 0.4, 0],
      [0, 0.82, 0],
    ],
    [0.062, 0.042, 0.016],
    detail.sides,
    BARK_DARK,
    0.14,
    0.6,
  );
  b.shadeStem(
    [
      [0, 0, 0],
      [0, 0.4, 0],
    ],
    [0.062, 0.042],
  );
  // The tiers throw one pointed shadow between them.
  b.shade(new THREE.ConeGeometry(0.32, 0.82, 7).translate(0, 0.6, 0));
  const tiers = 7;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const r = 0.27 - t * 0.2;
    const y = 0.24 + t * 0.7;
    b.heart(
      new THREE.Vector3(0, y + 0.02, 0),
      new THREE.Vector3(r * 0.55, 0.075, r * 0.55),
      CEDAR,
    );
    const around = Math.max(4, Math.round(detail.cards * 0.5 * (1 - t * 0.45)));
    for (let k = 0; k < around; k++) {
      const a = (k / around) * Math.PI * 2 + i * 0.9 + b.next() * 0.3;
      const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const at = out
        .clone()
        .multiplyScalar(r * 0.62)
        .setY(y + (b.next() - 0.5) * 0.04);
      const face = out.clone().multiplyScalar(0.55).setY(0.85).normalize();
      const lit = out.clone().multiplyScalar(0.65).setY(0.75).normalize();
      b.card(
        at,
        face,
        lit,
        (r + 0.07) * detail.size,
        a + Math.PI / 2,
        NEEDLES,
        b.tone(CEDAR, t * 0.8 - 0.1 + b.next() * 0.3),
      );
    }
  }
  b.mass([0, 0.97, 0], 0.06, 1.1, 6, 0.1, CEDAR, NEEDLES);
  return b.finish();
}

function bamboo(detail: Detail): THREE.BufferGeometry {
  const b = new Builder(0xba3b);
  const canes: [number, number, number][] = [
    // x, z, height
    [-0.15, 0.05, 0.9],
    [0.02, -0.1, 1],
    [0.16, 0.07, 0.8],
    [0, 0.14, 0.66],
    [-0.07, -0.04, 0.74],
  ];
  for (const [i, [x, z, h]] of canes.entries()) {
    const lean = 1.4 + (i % 2) * 0.25;
    const tip: Vec3 = [x * lean, h, z * lean];
    const mid: Vec3 = [x * 1.1, h * 0.55, z * 1.1];
    b.limb(
      [[x, 0, z], mid, tip],
      [0.021, 0.018, 0.01],
      Math.min(5, detail.sides),
      CANE,
      0.02,
    );
    if (detail.branches) {
      for (let j = 1; j < 6; j++) {
        const t = j / 6;
        const px = x * (1 + (lean - 1) * t * t);
        const pz = z * (1 + (lean - 1) * t * t);
        b.limb(
          [
            [px, h * t, pz],
            [px, h * t + 0.012, pz],
          ],
          [0.025, 0.025],
          5,
          CANE_JOINT,
          0,
        );
      }
    }
    for (const t of [0.62, 0.9]) {
      const sway = 1 + (lean - 1) * t * t;
      b.shade(
        new THREE.OctahedronGeometry(1, 0)
          .scale(0.11, h * 0.17, 0.11)
          .translate(x * sway, h * t, z * sway),
      );
    }
    const sprays = detail.branches ? 13 : 5;
    for (let j = 0; j < sprays; j++) {
      const t = 0.42 + (j / sprays) * 0.58;
      const a = j * 2.4 + i * 1.3;
      const at = new THREE.Vector3(
        x * (1 + (lean - 1) * t * t) + Math.cos(a) * 0.075,
        h * t + 0.02,
        z * (1 + (lean - 1) * t * t) + Math.sin(a) * 0.075,
      );
      const out = new THREE.Vector3(Math.cos(a), 0.45, Math.sin(a)).normalize();
      const lit = out.clone().setY(1).normalize();
      b.card(
        at,
        out,
        lit,
        detail.branches ? 0.21 : 0.31,
        (b.next() - 0.5) * 0.7,
        CANE_LEAVES,
        b.tone(BAMBOO, t * 1.5 - 0.7),
      );
    }
  }
  return b.finish();
}

function woods(detail: Detail): THREE.BufferGeometry[] {
  return [
    broadleaf(detail, 1, 0.05, OAK, [
      [0.02, 0.84, 0, 0.23],
      [-0.23, 0.66, 0.08, 0.19],
      [0.25, 0.68, -0.05, 0.19],
      [0.05, 0.62, 0.21, 0.16],
      [-0.07, 0.65, -0.21, 0.17],
    ]),
    broadleaf(detail, 2, -0.08, SHADE, [
      [-0.3, 0.62, 0.02, 0.21],
      [0.25, 0.65, 0.03, 0.22],
      [-0.04, 0.78, -0.06, 0.25],
      [0, 0.58, 0.23, 0.17],
      [0.03, 0.95, 0.04, 0.15],
    ]),
    broadleaf(detail, 3, 0.09, OLIVE, [
      [0.14, 0.9, 0.02, 0.18],
      [-0.12, 0.76, 0.1, 0.21],
      [0.24, 0.65, -0.1, 0.18],
      [-0.2, 0.57, -0.1, 0.15],
      [0.07, 0.7, 0.17, 0.17],
    ]),
    blackPine(detail),
    cedar(detail),
    bamboo(detail),
  ];
}

function shrub(
  seed: number,
  masses: Mass[],
  colors: Greens,
): THREE.BufferGeometry {
  const b = new Builder(seed);
  for (const [x, y, z, r] of masses) {
    b.mass([x, y, z], r, 0.68, 13, r * 1.05, colors);
  }
  return b.finish('span');
}

/** A bare, twisted snag. */
function deadTree(seed: number, lean: number): THREE.BufferGeometry {
  const b = new Builder(seed);
  b.limb(
    [
      [0, 0, 0],
      [lean, 0.28, 0.02],
      [-lean * 0.4, 0.55, -0.02],
      [lean * 0.8, 0.8, 0],
      [lean * 0.3, 1, 0.02],
    ],
    [0.075, 0.048, 0.038, 0.022, 0.005],
    6,
    BARK_DEAD,
    0.26,
    0.8,
  );
  const boughs: [number, number, number, number][] = [
    // from height, x, rise, z
    [0.42, 0.28, 0.2, 0.08],
    [0.55, -0.3, 0.17, -0.06],
    [0.7, 0.2, 0.2, -0.14],
    [0.8, -0.18, 0.12, 0.12],
  ];
  for (const [y, x, rise, z] of boughs) {
    b.limb(
      [
        [0, y, 0],
        [x * 0.6, y + rise * 0.35, z * 0.6],
        [x * 0.75, y + rise * 0.8, z],
        [x, y + rise, z * 1.2],
      ],
      [0.026, 0.017, 0.011, 0.003],
      4,
      BARK_DEAD,
      0.2,
    );
  }
  return b.finish();
}

/** Thin reeds standing in a knot, a few carrying seed heads. */
function reeds(): THREE.BufferGeometry {
  const b = new Builder(0x4eed);
  const root = new THREE.Color(0x1e2e14);
  const tips = [0x8a9a42, 0x6f8a36, 0xa89a50].map(c => new THREE.Color(c));
  for (let i = 0; i < 26; i++) {
    const a = b.next() * Math.PI * 2;
    const out = b.next() * 0.2;
    const base = new THREE.Vector3(Math.cos(a) * out, 0, Math.sin(a) * out);
    const h = 0.45 + b.next() * 0.55;
    const drift = new THREE.Vector3(
      (b.next() - 0.5) * 0.5,
      0,
      (b.next() - 0.5) * 0.5,
    );
    const bow = base
      .clone()
      .addScaledVector(drift, 0.25)
      .setY(h * 0.75);
    const tip = base.clone().add(drift).setY(h);
    b.blade(base, bow, tip, 0.034, root, pick(b.next, tips));
    if (i % 7 === 0) {
      b.limb(
        [
          [bow.x, h * 0.86, bow.z],
          [bow.x, h * 1.0, bow.z],
        ],
        [0.022, 0.016],
        4,
        BARK_BROWN,
        0,
      );
    }
  }
  return b.finish();
}

export function makeJapaneseTrees(): {
  geometries: THREE.BufferGeometry[];
  /** The same species built lighter, for the scenery ring. */
  farGeometries: THREE.BufferGeometry[];
  bushes: THREE.BufferGeometry[];
  deadTrees: THREE.BufferGeometry[];
  reed: THREE.BufferGeometry;
  material: THREE.Material;
} {
  const material = new THREE.MeshLambertMaterial({
    map: paintSheet(),
    vertexColors: true,
    alphaTest: CUTOUT,
    side: THREE.DoubleSide,
  });
  // A card is lit as part of its mass from either side: three would turn
  // the normal over on the back face and leave half of every tree dark.
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal = normalize(vNormal);',
    );
  };
  material.customProgramCacheKey = () => 'painted-leaves';
  return {
    geometries: woods(NEAR),
    farGeometries: woods(FAR),
    bushes: [
      shrub(
        11,
        [
          [0, 0.2, 0, 0.32],
          [0.27, 0.14, 0.1, 0.22],
          [-0.23, 0.13, -0.12, 0.23],
        ],
        SHRUB,
      ),
      shrub(
        12,
        [
          [-0.14, 0.16, 0, 0.27],
          [0.2, 0.2, -0.04, 0.29],
          [0.04, 0.1, 0.24, 0.18],
        ],
        SHADE,
      ),
      shrub(
        13,
        [
          [0, 0.15, 0, 0.3],
          [0.1, 0.34, 0, 0.18],
        ],
        OLIVE,
      ),
    ],
    deadTrees: [deadTree(21, 0.09), deadTree(22, -0.12)],
    reed: reeds(),
    material,
  };
}
