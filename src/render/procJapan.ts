import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import type {Enum} from '../shared/enum.ts';
import {hash2} from '../shared/math';
import * as BuildingTypeId from '../sim/defs/buildingTypeIdEnum.ts';
import {
  applySurface,
  PaintedMaterial,
  Surface,
  SURFACE_SPAN,
} from './buildingPaint';
import {GROUND_ANCHOR, GROUND_FIT, type GroundFitMode} from './groundFit';
import {lantern} from './palette';
import {CROP_SHOOTS, CROP_WHEAT} from './procBuildings';

/**
 * The village, in feudal Japan: every building in the game, modelled here.
 *
 * Authored in the template's unit square (footprint ±0.5, feet on y=0, front
 * toward +z), which `normalize` in assets.ts leaves alone because every
 * builder pins its own bounds to that square (see Kit.finish).
 *
 * Each building is one vertex-coloured mesh plus, in a second material
 * group, whatever flies the owner's colour: noren curtains, nobori banners
 * and ridge caps. That is the same two-slot material array the loader's
 * team split produces, so makeGlbBuilding paints it like any other.
 *
 * After the early 3D strategy games: warm timber, shingle and thatch under
 * deep eaves and curved ridge beams. Every part also carries what it is made
 * of, and is drawn with that surface's painting (buildingPaint.ts).
 */

type BuildingTypeId = Enum<typeof BuildingTypeId>;

const C = {
  plaster: 0xb7a176,
  plasterShade: 0x99865f,
  darkWood: 0x452c1a,
  wood: 0x6d4829,
  woodLight: 0x8f673e,
  /** Upright boarding: gable ends and plank walls. */
  boards: 0x76532f,
  /** Curved ridge timbers and rails, the brightest wood on a building. */
  ridgeWood: 0xb0682a,
  shingle: 0xa96a30,
  shingleGold: 0xc8922c,
  shingleCharred: 0x42342c,
  shingleEdge: 0x66401f,
  /** The grey tile of a storehouse's lattice wall. */
  tile: 0x565c62,
  thatch: 0x8c6630,
  thatchDark: 0x553c1a,
  thatchCut: 0xa07f3e,
  stone: 0x777062,
  stoneDark: 0x4f493d,
  rock: 0x6c6658,
  rockDark: 0x4a453a,
  rampart: 0x6a6c5e,
  quoin: 0xb2aa94,
  /** The carved blocks that cap a ridge. */
  carved: 0x86848c,
  moss: 0x3c4a20,
  clay: 0x8c5c3c,
  sand: 0xa8936a,
  vermilion: 0x962c1c,
  lacquer: 0x9a3220,
  gold: 0xd0a030,
  horn: 0xded0ae,
  shoji: 0xdcc470,
  soil: 0x4c3520,
  mud: 0x35261a,
  water: 0x2c5256,
  waterLight: 0x557e78,
  rice: 0x7f9f2b,
  riceGold: 0xc89c30,
  straw: 0xa88a48,
  black: 0x120c07,
  iron: 0x3c3f45,
  steel: 0xcdd4da,
  cedar: 0x56662a,
  /** Stone freshly sawn from the face, paler than anything weathered. */
  cutStone: 0xaea48a,
  /** The litter of chips on a quarry floor. */
  chips: 0x7e7666,
  // Each mine's own rock, and the ore showing in it.
  rust: 0x7a4a31,
  rustDark: 0x4c3026,
  paleRock: 0x8d939c,
  paleRockDark: 0x61666f,
  ochre: 0x93703a,
  ochreDark: 0x624628,
  silverOre: 0xc3cfdc,
  silverBar: 0xaab6c4,
  goldOre: 0xf4bc30,
  charcoal: 0x231d19,
  flame: 0xe4701a,
  /** The thick white plaster of a storehouse. */
  limewash: 0xd3cab2,
  /** The eating house's red-brown shingles and its paper lanterns. */
  shingleRed: 0x93472c,
  paperRed: 0xcf3a22,
} as const;

/** What a part of each color is made of; the rest is left unpainted. */
const MADE_OF = new Map<number, Surface>(
  (
    [
      [Surface.thatch, [C.thatch, C.thatchDark, C.straw, C.cedar]],
      [Surface.straw, [C.thatchCut]],
      [
        Surface.timber,
        [C.darkWood, C.wood, C.ridgeWood, C.shingleEdge, C.lacquer],
      ],
      [Surface.planks, [C.woodLight, C.boards]],
      [
        Surface.plaster,
        [
          C.plaster,
          C.plasterShade,
          C.limewash,
          C.clay,
          C.soil,
          C.mud,
          C.sand,
          C.cutStone,
        ],
      ],
      [
        Surface.boulder,
        [
          C.chips,
          C.rust,
          C.rustDark,
          C.paleRock,
          C.paleRockDark,
          C.ochre,
          C.ochreDark,
        ],
      ],
      [
        Surface.stone,
        [
          C.stone,
          C.stoneDark,
          C.rock,
          C.rockDark,
          C.rampart,
          C.quoin,
          C.carved,
          C.moss,
        ],
      ],
      [
        Surface.shingle,
        [C.shingle, C.shingleGold, C.shingleCharred, C.shingleRed],
      ],
      [Surface.tile, [C.tile]],
      [Surface.cloth, [C.vermilion]],
      [Surface.paper, [C.shoji]],
    ] as const
  ).flatMap(([surface, colors]) =>
    colors.map(color => [color, surface] as const),
  ),
);

const surfaceOf = (color: number): Surface =>
  MADE_OF.get(color) ?? Surface.plain;

/** The team slot's colour before makeGlbBuilding gives it an owner's. */
const UNOWNED = 0x6f6a63;

const solidMaterial = new PaintedMaterial({
  vertexColors: true,
  side: THREE.DoubleSide,
  // Cast from the far faces only, or the thin double-sided roof sheets
  // shadow themselves and the whole village goes black.
  shadowSide: THREE.BackSide,
});
const unownedMaterial = new PaintedMaterial({
  vertexColors: true,
  side: THREE.DoubleSide,
});

type Vec3 = [number, number, number];

/** Collects painted geometry and bakes it into as few meshes as it can. */
class Kit {
  readonly group = new THREE.Group();
  #solid: THREE.BufferGeometry[] = [];
  #team: THREE.BufferGeometry[] = [];

  /** `grain` is the way a timber or board runs, for its painting. */
  add(geo: THREE.BufferGeometry, color: number, grain?: THREE.Vector3): void {
    this.#solid.push(paint(geo, color, surfaceOf(color), grain));
  }

  addTeam(geo: THREE.BufferGeometry, grain?: THREE.Vector3): void {
    this.#team.push(paint(geo, UNOWNED, Surface.cloth, grain));
  }

  /** A box standing on `y`, centered on x/z. */
  box(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    color: number | 'team',
    ry = 0,
    along?: Vec3,
  ): void {
    const geo = new THREE.BoxGeometry(w, h, d);
    geo.rotateY(ry);
    geo.translate(x, y + h / 2, z);
    // Grain runs the longest way unless told otherwise.
    const longest: Vec3 =
      along ?? (h >= w && h >= d ? [0, 1, 0] : w >= d ? [1, 0, 0] : [0, 0, 1]);
    const grain = new THREE.Vector3(...longest);
    if (!along) grain.applyAxisAngle(new THREE.Vector3(0, 1, 0), ry);
    if (color === 'team') this.addTeam(geo, grain);
    else this.add(geo, color, grain);
  }

  /** An upright cylinder (or cone, or frustum) standing on `y`. */
  cyl(
    top: number,
    bottom: number,
    h: number,
    x: number,
    y: number,
    z: number,
    color: number,
    sides = 8,
  ): void {
    const geo = new THREE.CylinderGeometry(top, bottom, h, sides);
    geo.translate(x, y + h / 2, z);
    this.add(geo, color, new THREE.Vector3(0, 1, 0));
  }

  /** A square-section timber from one point to another. */
  beam(a: Vec3, b: Vec3, t: number, color: number | 'team'): void {
    const from = new THREE.Vector3(...a);
    const to = new THREE.Vector3(...b);
    const len = from.distanceTo(to);
    if (len < 1e-4) return;
    const geo = new THREE.BoxGeometry(len, t, t);
    const grain = to.clone().sub(from).normalize();
    geo.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(1, 0, 0),
        grain,
      ),
    );
    const mid = from.add(to).multiplyScalar(0.5);
    geo.translate(mid.x, mid.y, mid.z);
    if (color === 'team') this.addTeam(geo, grain);
    else this.add(geo, color, grain);
  }

  /**
   * A skin over rows of points, smooth-shaded, whose painting is laid out
   * by `uv`, in template units.
   */
  skin(
    rows: Vec3[][],
    uv: (row: number, col: number) => [number, number],
    color: number | 'team',
    surface: Surface = color === 'team' ? Surface.cloth : surfaceOf(color),
  ): void {
    const position: number[] = [];
    const coords: number[] = [];
    const index: number[] = [];
    const across = rows[0]!.length;
    for (const [i, row] of rows.entries()) {
      for (const [j, p] of row.entries()) {
        position.push(...p);
        const [u, v] = uv(i, j);
        coords.push(u / SURFACE_SPAN[surface], v / SURFACE_SPAN[surface]);
      }
    }
    for (let i = 0; i + 1 < rows.length; i++) {
      for (let j = 0; j + 1 < across; j++) {
        const a = i * across + j;
        const b = a + across;
        index.push(a, b, b + 1, a, b + 1, a + 1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geo.setAttribute('aSurfaceUv', new THREE.Float32BufferAttribute(coords, 2));
    geo.setIndex(index);
    geo.computeVertexNormals();
    if (color === 'team') {
      this.#team.push(paint(geo, UNOWNED, surface, undefined));
    } else this.#solid.push(paint(geo, color, surface, undefined));
  }

  /**
   * A round timber, horn or roll swept along `path`. `radius` gives its half
   * width, or half width and half height, at each point of it.
   */
  tube(
    path: Vec3[],
    radius: (i: number) => number | [number, number],
    color: number | 'team',
    sides = 7,
  ): void {
    const points = path.map(p => new THREE.Vector3(...p));
    const lengths = [0];
    for (let i = 1; i < points.length; i++) {
      lengths.push(lengths[i - 1]! + points[i]!.distanceTo(points[i - 1]!));
    }
    const rows = points.map((p, i): Vec3[] => {
      const along = points[Math.min(i + 1, points.length - 1)]!.clone()
        .sub(points[Math.max(i - 1, 0)]!)
        .normalize();
      const side = new THREE.Vector3(0, 1, 0).cross(along);
      if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
      side.normalize();
      const up = along.clone().cross(side);
      const r = radius(i);
      const [rx, ry] = typeof r === 'number' ? [r, r] : r;
      return Array.from({length: sides + 1}, (_, j): Vec3 => {
        const a = (j / sides) * Math.PI * 2;
        const at = p
          .clone()
          .addScaledVector(side, Math.cos(a) * rx)
          .addScaledVector(up, Math.sin(a) * ry);
        return [at.x, at.y, at.z];
      });
    });
    this.skin(rows, (i, j) => [lengths[i]!, j * 0.03], color);
  }

  /** A craggy boulder: a squashed, turned ball with every corner knocked
   * in or out, flat-faced. */
  rock(
    r: number,
    x: number,
    y: number,
    z: number,
    squash: number,
    color: number = C.rock,
  ): THREE.BufferGeometry {
    const geo = new THREE.IcosahedronGeometry(r, 1);
    const seed = Math.round(x * 97) * 31 + Math.round(z * 89);
    const at = geo.getAttribute('position');
    const p = new THREE.Vector3();
    for (let i = 0; i < at.count; i++) {
      p.fromBufferAttribute(at, i);
      // Keyed by direction, so the corners faces share move together.
      const key =
        Math.round((p.x / r) * 17) * 73 +
        Math.round((p.y / r) * 19) * 37 +
        Math.round((p.z / r) * 23);
      p.multiplyScalar(0.8 + hash2(key, seed) * 0.4);
      at.setXYZ(i, p.x, p.y, p.z);
    }
    geo.rotateY(hash2(Math.round(x * 97), Math.round(z * 89)) * Math.PI);
    geo.scale(1, squash, 1);
    geo.translate(x, y, z);
    // Never below the ground: normalize would lift the whole model.
    for (let i = 0; i < at.count; i++) at.setY(i, Math.max(0, at.getY(i)));
    geo.computeVertexNormals();
    this.#solid.push(paint(geo, color, Surface.boulder, undefined));
    return geo;
  }

  /**
   * A split pillar of stone standing on `y`: faceted, flat-faced, its head
   * broken off at a slant. `taper` is the head's width against the foot's.
   */
  shard(
    r: number,
    h: number,
    x: number,
    y: number,
    z: number,
    color: number,
    taper = 0.35,
    lean: [number, number] = [0, 0],
    sides = 5,
  ): THREE.BufferGeometry {
    const round = new THREE.CylinderGeometry(r * taper, r, h, sides, 3);
    const seed = Math.round(x * 97) * 31 + Math.round(z * 89);
    round.rotateY(hash2(Math.round(x * 97), Math.round(z * 89)) * Math.PI);
    const at = round.getAttribute('position');
    const p = new THREE.Vector3();
    for (let i = 0; i < at.count; i++) {
      p.fromBufferAttribute(at, i);
      const up = p.y / h + 0.5;
      // Keyed by place, so the corners faces share move together.
      const key =
        Math.round((p.x / r) * 17) * 73 +
        Math.round(up * 19) * 37 +
        Math.round((p.z / r) * 23);
      const knock = 0.84 + hash2(key, seed) * 0.32;
      const head = up > 0.99 ? (hash2(key, seed + 5) - 0.6) * r * 1.1 : 0;
      at.setXYZ(
        i,
        p.x * knock + lean[0] * up * h + x,
        Math.max(0, p.y + h / 2 + head + y),
        p.z * knock + lean[1] * up * h + z,
      );
    }
    const geo = round.toNonIndexed();
    geo.computeVertexNormals();
    this.#solid.push(paint(geo, color, Surface.boulder, undefined));
    return geo;
  }

  /** What `build` adds, turned by `angle` about the upright through
   * (x, z). */
  turned(x: number, z: number, angle: number, build: () => void): void {
    const solid = this.#solid.length;
    const team = this.#team.length;
    build();
    const turn = new THREE.Matrix4()
      .makeTranslation(x, 0, z)
      .multiply(new THREE.Matrix4().makeRotationY(angle))
      .multiply(new THREE.Matrix4().makeTranslation(-x, 0, -z));
    for (const geo of this.#solid.slice(solid)) geo.applyMatrix4(turn);
    for (const geo of this.#team.slice(team)) geo.applyMatrix4(turn);
  }

  /** What `build` adds, as a mesh of its own in the yard that stands on the
   * ground under its own middle ('foot') or lies on it ('drape'). */
  yard(fit: GroundFitMode, build: () => void): void {
    this.flush();
    build();
    const mesh = this.flush();
    if (mesh) mesh.userData[GROUND_FIT] = fit;
  }

  /** A named empty other systems find the model's working parts by. */
  mark(name: string, x: number, y: number, z: number): void {
    const m = new THREE.Group();
    m.name = name;
    m.position.set(x, y, z);
    this.group.add(m);
  }

  /** Bake what has been collected into one mesh, and start a new batch. */
  flush(name?: string): THREE.Mesh | null {
    const parts = [...this.#solid, ...this.#team];
    if (parts.length === 0) return null;
    const solidCount = this.#solid.reduce(
      (n, g) => n + g.getAttribute('position').count,
      0,
    );
    const teamCount = this.#team.reduce(
      (n, g) => n + g.getAttribute('position').count,
      0,
    );
    const geo = mergeGeometries(parts);
    let material: THREE.Material | THREE.Material[] = solidMaterial;
    if (teamCount > 0) {
      geo.addGroup(0, solidCount, 0);
      geo.addGroup(solidCount, teamCount, 1);
      material = [solidMaterial, unownedMaterial];
    }
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (name !== undefined) mesh.name = name;
    this.group.add(mesh);
    this.#solid = [];
    this.#team = [];
    return mesh;
  }

  /**
   * Bake the last batch and pin the bounds to the unit square with two
   * zero-area triangles at opposite corners, so `normalize` neither
   * rescales nor recenters what was authored.
   */
  finish(): THREE.Group {
    const pin = new THREE.BufferGeometry();
    const p = [-0.5, 0, -0.5, -0.5, 0, -0.5, -0.5, 0, -0.5];
    const q = [0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, 0.5];
    pin.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([...p, ...q], 3),
    );
    pin.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(
        Array.from({length: 18}, () => 0),
        3,
      ),
    );
    this.add(pin, C.soil);
    this.flush();
    return this.group;
  }
}

/**
 * Non-indexed, with a flat vertex colour and a surface: the one mergeable
 * shape. A geometry bringing its own `aSurfaceUv` keeps it.
 */
function paint(
  source: THREE.BufferGeometry,
  color: number,
  surface: Surface,
  grain: THREE.Vector3 | undefined,
): THREE.BufferGeometry {
  const geo = source.index ? source.toNonIndexed() : source;
  geo.clearGroups();
  geo.deleteAttribute('uv');
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  const n = geo.getAttribute('position').count;
  const c = new THREE.Color(color);
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  applySurface(geo, surface, grain);
  return geo;
}

interface RoofSpec {
  /** Eave footprint. */
  w: number;
  d: number;
  /** Eave height and the climb from there to the ridge. */
  y: number;
  rise: number;
  /** Half-length of the ridge along x; 0 makes a pyramid. */
  ridge: number;
  x?: number;
  z?: number;
  /** How far the corners kick up. */
  lift?: number;
  color?: number;
  /** The strip along the ridge and its end crests, usually the owner's. */
  cap?: number | 'team';
  thatch?: boolean;
  /** What the corners of a shingle roof turn up into. */
  tip?: number;
  /** The lip and hip rolls of a roof that is not thatch. */
  trim?: number;
}

/**
 * The roof that makes the building: hipped, in split shingles whose slopes
 * sag concave and whose corners sweep up into horns, or in deep thatch that
 * swells and hangs ragged at the eaves.
 */
function roof(k: Kit, s: RoofSpec): void {
  const x = s.x ?? 0;
  const z = s.z ?? 0;
  const thatch = s.thatch === true;
  const lift = s.lift ?? (thatch ? 0.015 : 0.06);
  const color = s.color ?? (thatch ? C.thatch : C.shingle);
  const hw = s.w / 2;
  const hd = s.d / 2;
  const r = s.ridge;
  const bend = thatch ? 0.9 : 1.45;
  const swell = thatch ? 0.032 : 0;
  const depth = thatch ? 0.058 : 0.026;

  // The four slopes, each running from an eave edge up to its ridge span,
  // and the way each one looks.
  const faces: {
    eave: [Vec3, Vec3];
    top: [Vec3, Vec3];
    out: [number, number];
  }[] = [
    {
      eave: [
        [-hw, 0, hd],
        [hw, 0, hd],
      ],
      top: [
        [-r, 0, 0],
        [r, 0, 0],
      ],
      out: [0, 1],
    },
    {
      eave: [
        [hw, 0, -hd],
        [-hw, 0, -hd],
      ],
      top: [
        [r, 0, 0],
        [-r, 0, 0],
      ],
      out: [0, -1],
    },
    {
      eave: [
        [hw, 0, hd],
        [hw, 0, -hd],
      ],
      top: [
        [r, 0, 0],
        [r, 0, 0],
      ],
      out: [1, 0],
    },
    {
      eave: [
        [-hw, 0, -hd],
        [-hw, 0, hd],
      ],
      top: [
        [-r, 0, 0],
        [-r, 0, 0],
      ],
      out: [-1, 0],
    },
  ];
  type Face = (typeof faces)[number];
  const point = (f: Face, u: number, v: number, raise = 0): Vec3 => {
    const [a, b] = f.eave;
    const [c, d] = f.top;
    const ex = a[0] + (b[0] - a[0]) * u;
    const ez = a[2] + (b[2] - a[2]) * u;
    const rx = c[0] + (d[0] - c[0]) * u;
    const rz = c[2] + (d[2] - c[2]) * u;
    const sweep = lift * Math.abs(2 * u - 1) ** 3 * (1 - v) ** 2;
    const bulge = Math.sin(Math.PI * v) * swell;
    // Thatch lies a little lumpy; its edges stay true, so faces still meet.
    const lump =
      thatch && u > 0.01 && u < 0.99 && v < 0.99
        ? (hash2(
            Math.round(ex * 173 + v * 29),
            Math.round(ez * 131 + f.out[0]),
          ) -
            0.5) *
          0.016
        : 0;
    return [
      x + ex + (rx - ex) * v + f.out[0] * (bulge + lump),
      s.y + s.rise * v ** bend + sweep + raise + lump * 0.6,
      z + ez + (rz - ez) * v + f.out[1] * (bulge + lump),
    ];
  };

  const COLS = 10;
  const ROWS = 6;
  for (const [fi, f] of faces.entries()) {
    const along = fi < 2 ? s.w : s.d;
    const slope = Math.hypot(fi < 2 ? hd : hw - r, s.rise);
    const grid = (raise: number): Vec3[][] =>
      Array.from({length: COLS + 1}, (_, i) =>
        Array.from({length: ROWS + 1}, (_, j) =>
          point(f, i / COLS, j / ROWS, raise),
        ),
      );
    const uv = (i: number, j: number): [number, number] => [
      (i / COLS) * along + fi * 0.13,
      (j / ROWS) * slope,
    ];
    const over = grid(0);
    const under = grid(-depth);
    k.skin(over, uv, color);
    k.skin(under, uv, thatch ? C.thatchDark : C.darkWood);
    // The thick edge along the eave.
    k.skin(
      over.map((row, i): Vec3[] => [row[0]!, under[i]![0]!]),
      (i, j) => [(i / COLS) * along, j * depth],
      thatch ? C.thatchDark : C.shingleEdge,
      thatch ? Surface.straw : Surface.timber,
    );
    if (thatch) {
      // Ragged straw hanging all along it.
      const count = Math.max(4, Math.round(along / 0.026));
      for (let n = 0; n < count; n++) {
        const u = (n + 0.5) / count;
        const roll = hash2(n * 7 + fi, Math.round((s.y + s.w) * 311));
        const half = 0.62 / count;
        const a = point(f, Math.max(0, u - half), 0, 0.008);
        const b = point(f, Math.min(1, u + half), 0, 0.008);
        const mid = point(f, u, 0);
        const out = 0.006 + roll * 0.018;
        const tip: Vec3 = [
          mid[0] + f.out[0] * out,
          mid[1] - 0.022 - roll * 0.036,
          mid[2] + f.out[1] * out,
        ];
        k.skin(
          [
            [a, b],
            [tip, tip],
          ],
          (i, j) => [u * along + j * 0.03, i * 0.05],
          n % 3 === 0 ? C.thatchDark : color,
          Surface.thatch,
        );
      }
    } else {
      // A bright lip, and the rafter ends poking out under it.
      k.tube(
        Array.from({length: COLS + 1}, (_, i) => point(f, i / COLS, 0, 0.004)),
        () => 0.011,
        s.trim ?? C.ridgeWood,
        5,
      );
      const rafters = Math.max(3, Math.round(along / 0.085));
      for (let n = 1; n < rafters; n++) {
        const [px, py, pz] = point(f, n / rafters, 0, -depth - 0.012);
        k.beam(
          [px - f.out[0] * 0.006, py, pz - f.out[1] * 0.006],
          [px - f.out[0] * 0.07, py + 0.014, pz - f.out[1] * 0.07],
          0.022,
          C.wood,
        );
      }
    }
    // The hip rolling up this face's starting corner.
    const hip = Array.from({length: ROWS + 1}, (_, j) =>
      point(f, 0, j / ROWS, 0.01),
    );
    k.tube(
      hip,
      j => (thatch ? 0.03 : 0.021) - j * 0.001,
      thatch ? C.thatchDark : (s.trim ?? C.ridgeWood),
      6,
    );
    if (!thatch) {
      const [cx, cy, cz] = hip[0]!;
      const reach = Math.hypot(cx - x, cz - z) || 1;
      const [ox, oz] = [(cx - x) / reach, (cz - z) / reach];
      k.tube(
        [
          [cx - ox * 0.01, cy, cz - oz * 0.01],
          [cx + ox * 0.045, cy + 0.018, cz + oz * 0.045],
          [cx + ox * 0.066, cy + 0.07, cz + oz * 0.066],
        ],
        i => [0.019, 0.013, 0.003][i]!,
        s.tip ?? s.trim ?? C.ridgeWood,
        6,
      );
    }
  }
  const top = s.y + s.rise;
  if (r > 0) ridgeBeam(k, x, z, r, top, thatch, s.cap);
  else {
    if (s.cap === 'team') {
      k.tube(
        [
          [x, top - 0.012, z],
          [x, top + 0.016, z],
        ],
        () => 0.036,
        'team',
        8,
      );
    }
    k.cyl(0.012, 0.03, 0.055, x, top + 0.012, z, C.gold, 7);
  }
}

/**
 * A great curved timber lashed along a ridge, its ends sweeping up past the
 * roof into carved blocks, the owner's crest on each.
 */
function ridgeBeam(
  k: Kit,
  x: number,
  z: number,
  r: number,
  top: number,
  thatch: boolean,
  cap: number | 'team' | undefined,
): void {
  const N = 10;
  const past = thatch ? 0.075 : 0.055;
  const sweep = thatch ? 0.052 : 0.038;
  const scale = Math.min(1, Math.max(0.62, (r + past) / 0.2));
  const thick = (thatch ? 0.038 : 0.029) * scale;
  const end = (n: number): number => (2 * n) / N - 1;
  const path = Array.from({length: N + 1}, (_, n): Vec3 => [
    x + end(n) * (r + past),
    top + 0.012 + end(n) ** 2 * sweep,
    z,
  ]);
  k.tube(
    path,
    n => {
      const swell = 1 + 0.25 * end(n) ** 2;
      return [thick * swell, thick * 0.84 * swell];
    },
    C.ridgeWood,
    8,
  );
  if (cap !== undefined) {
    k.tube(
      path.slice(1, -1).map(([px, py, pz]): Vec3 => [px, py + thick * 0.8, pz]),
      () => [thick * 0.62, thick * 0.4],
      cap,
      6,
    );
  }
  const size = thick * 2.4;
  for (const n of [0, N]) {
    const [px, py] = path[n]!;
    k.box(size * 0.8, size, size, px, py - size / 2, z, C.carved);
    if (cap === 'team') {
      const disc = new THREE.CylinderGeometry(
        size * 0.32,
        size * 0.32,
        0.01,
        10,
      );
      disc.rotateZ(Math.PI / 2);
      disc.translate(px + Math.sign(end(n)) * (size * 0.4 + 0.004), py, z);
      k.addTeam(disc);
    }
  }
  for (const n of [3, 7]) {
    const [px, py] = path[n]!;
    k.box(0.016, thick * 2.15, thick * 2.35, px, py - thick, z, C.darkWood);
  }
}

interface GableSpec {
  /** Across the gable, eave to eave. */
  w: number;
  /** Along the ridge, which runs toward the front. */
  d: number;
  /** Eave height and the climb from there to the ridge. */
  y: number;
  rise: number;
  x?: number;
  z?: number;
  color?: number;
  trim?: number;
  cap?: number | 'team';
  thatch?: boolean;
  /** What closes the two ends under the slopes. */
  wall: number;
}

/**
 * A two-sloped roof with a gable at each end: steep, sagging a little, its
 * eaves kicking up toward the ends. Turn it (Kit.turned) to run the ridge
 * across.
 */
function gableRoof(k: Kit, s: GableSpec): void {
  const x = s.x ?? 0;
  const z = s.z ?? 0;
  const thatch = s.thatch === true;
  const color = s.color ?? (thatch ? C.thatch : C.shingle);
  const trim = s.trim ?? (thatch ? C.thatchDark : C.ridgeWood);
  const hw = s.w / 2;
  const hd = s.d / 2;
  const bend = thatch ? 0.94 : 1.3;
  const depth = thatch ? 0.058 : 0.028;
  const lift = thatch ? 0.014 : 0.045;
  const COLS = 10;
  const ROWS = 7;
  const point = (side: number, u: number, v: number, raise = 0): Vec3 => {
    const sweep = lift * Math.abs(2 * u - 1) ** 3 * (1 - v) ** 2;
    const lump =
      thatch && u > 0.01 && u < 0.99 && v < 0.99
        ? (hash2(Math.round(u * 173 + v * 29), side + 5) - 0.5) * 0.016
        : 0;
    return [
      x + side * (hw * (1 - v) + lump),
      s.y + s.rise * v ** bend + sweep + raise + lump * 0.6,
      z - hd + s.d * u,
    ];
  };
  const slope = Math.hypot(hw, s.rise);
  for (const side of [-1, 1]) {
    const grid = (raise: number): Vec3[][] =>
      Array.from({length: COLS + 1}, (_, i) =>
        Array.from({length: ROWS + 1}, (_, j) =>
          point(side, i / COLS, j / ROWS, raise),
        ),
      );
    const uv = (i: number, j: number): [number, number] => [
      (i / COLS) * s.d + side * 0.11,
      (j / ROWS) * slope,
    ];
    const over = grid(0);
    const under = grid(-depth);
    k.skin(over, uv, color);
    k.skin(under, uv, thatch ? C.thatchDark : C.darkWood);
    k.skin(
      over.map((row, i): Vec3[] => [row[0]!, under[i]![0]!]),
      (i, j) => [(i / COLS) * s.d, j * depth],
      thatch ? C.thatchDark : C.shingleEdge,
      thatch ? Surface.straw : Surface.timber,
    );
    // The thick edge, or bargeboard, up each end.
    for (const u of [0, 1]) {
      k.tube(
        Array.from({length: ROWS + 1}, (_, j) =>
          point(side, u, j / ROWS, thatch ? -0.015 : 0.004),
        ),
        () => (thatch ? 0.036 : 0.022),
        trim,
        6,
      );
    }
    if (thatch) {
      const count = Math.max(4, Math.round(s.d / 0.026));
      for (let n = 0; n < count; n++) {
        const u = (n + 0.5) / count;
        const roll = hash2(n * 7 + side + 2, Math.round((s.y + s.d) * 311));
        const half = 0.62 / count;
        const a = point(side, Math.max(0, u - half), 0, 0.008);
        const b = point(side, Math.min(1, u + half), 0, 0.008);
        const mid = point(side, u, 0);
        const tip: Vec3 = [
          mid[0] + side * (0.006 + roll * 0.014),
          mid[1] - 0.022 - roll * 0.036,
          mid[2],
        ];
        k.skin(
          [
            [a, b],
            [tip, tip],
          ],
          (i, j) => [u * s.d + j * 0.03, i * 0.05],
          n % 3 === 0 ? C.thatchDark : color,
          Surface.thatch,
        );
      }
    } else {
      k.tube(
        Array.from({length: COLS + 1}, (_, i) =>
          point(side, i / COLS, 0, 0.004),
        ),
        () => 0.012,
        trim,
        5,
      );
    }
  }
  // The end walls, cut to the sag of the slopes above them.
  for (const end of [-1, 1]) {
    const at = z + end * (hd - 0.045);
    const rows = Array.from({length: ROWS + 1}, (_, j): Vec3[] => {
      const v = j / ROWS;
      const half = hw * (1 - v) * 0.94;
      const y = s.y + s.rise * v ** bend - depth * 0.6;
      return [
        [x - half, y, at],
        [x + half, y, at],
      ];
    });
    k.skin(
      rows,
      (i, j) => [j * s.w * (1 - i / ROWS), (i / ROWS) * s.rise],
      s.wall,
    );
    k.beam(
      [x - hw * 0.9, s.y + 0.012, at + end * 0.008],
      [x + hw * 0.9, s.y + 0.012, at + end * 0.008],
      0.028,
      C.darkWood,
    );
  }
  k.turned(x, z, Math.PI / 2, () =>
    ridgeBeam(k, x, z, hd - 0.04, s.y + s.rise, thatch, s.cap),
  );
}

interface HallSpec {
  w: number;
  d: number;
  h: number;
  x?: number;
  y?: number;
  z?: number;
  wall?: number;
  /** Front openings: x offsets from the hall's centre. */
  doors?: number[];
  windows?: number[];
}

/**
 * A timber-framed hall: boulders under the corners, aged plaster over a
 * boarded skirt, dark posts and rails, lattice screens in the openings.
 */
function hall(k: Kit, s: HallSpec): void {
  const x = s.x ?? 0;
  const y = s.y ?? 0;
  const z = s.z ?? 0;
  k.box(s.w + 0.05, 0.05, s.d + 0.05, x, y, z, C.stoneDark);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      k.rock(
        0.034,
        x + sx * (s.w / 2 + 0.018),
        y + 0.022,
        z + sz * (s.d / 2 + 0.018),
        0.7,
        C.stone,
      );
    }
  }
  const base = y + 0.05;
  const wall = s.wall ?? C.plaster;
  const upright: Vec3 = [0, 1, 0];
  const boarded = wall === C.woodLight;
  k.box(
    s.w,
    s.h,
    s.d,
    x,
    base,
    z,
    boarded ? C.boards : wall,
    0,
    boarded ? upright : undefined,
  );
  const skirted = wall === C.plaster || wall === C.plasterShade;
  const posts = Math.max(2, Math.round(s.w / 0.2) + 1);
  for (const side of [-1, 1]) {
    if (skirted) {
      const h = s.h * 0.34;
      k.box(
        s.w,
        h,
        0.008,
        x,
        base,
        z + (side * s.d) / 2,
        C.woodLight,
        0,
        upright,
      );
      k.box(
        0.008,
        h,
        s.d,
        x + (side * s.w) / 2,
        base,
        z,
        C.woodLight,
        0,
        upright,
      );
    }
    for (let i = 0; i < posts; i++) {
      const corner = i === 0 || i === posts - 1;
      const t = corner ? 0.046 : 0.03;
      const px = x - s.w / 2 + (s.w * i) / (posts - 1);
      k.box(t, s.h, t, px, base, z + (side * s.d) / 2, C.darkWood);
    }
    k.box(0.032, s.h, 0.032, x + (side * s.w) / 2, base, z, C.darkWood);
  }
  for (const h of [0, s.h * 0.34, s.h * 0.74, s.h - 0.03]) {
    k.box(
      s.w + 0.026,
      0.028,
      s.d + 0.026,
      x,
      base + h,
      z,
      C.darkWood,
      0,
      [1, 0, 0],
    );
  }
  const front = z + s.d / 2;
  for (const dx of s.doors ?? []) {
    const dh = s.h * 0.72;
    k.box(0.17, dh, 0.014, x + dx, base, front + 0.004, C.black);
    lattice(k, x + dx - 0.042, base + 0.004, front + 0.01, 0.074, dh - 0.016);
  }
  for (const wx of s.windows ?? []) {
    lattice(k, x + wx, base + s.h * 0.39, front + 0.007, 0.112, s.h * 0.31);
  }
}

/** A split curtain in the owner's colour, hung over a doorway. */
function noren(k: Kit, x: number, y: number, z: number, w = 0.2): void {
  k.box(w + 0.04, 0.018, 0.018, x, y, z, C.darkWood);
  for (let i = 0; i < 3; i++) {
    k.box(
      w / 3 - 0.008,
      0.095,
      0.008,
      x + ((i - 1) * w) / 3,
      y - 0.095,
      z,
      'team',
    );
  }
}

/** A nobori: the tall narrow war banner, in the owner's colour. */
function nobori(k: Kit, x: number, z: number, h: number): void {
  k.cyl(0.01, 0.012, h, x, 0, z, C.darkWood, 5);
  k.beam([x, h - 0.02, z], [x + 0.11, h - 0.02, z], 0.012, C.darkWood);
  k.box(0.1, h * 0.62, 0.008, x + 0.062, h * 0.36 - 0.02, z, 'team');
  k.box(0.045, 0.045, 0.014, x + 0.062, h * 0.68, z, C.shoji);
}

/** A stone lantern. */
function toro(k: Kit, x: number, z: number): void {
  k.cyl(0.035, 0.045, 0.025, x, 0, z, C.stoneDark, 6);
  k.cyl(0.016, 0.018, 0.09, x, 0.025, z, C.stone, 6);
  k.box(0.065, 0.045, 0.065, x, 0.115, z, C.stone);
  k.box(0.035, 0.026, 0.072, x, 0.125, z, lantern);
  k.cyl(0.012, 0.065, 0.035, x, 0.16, z, C.stoneDark, 4);
}

/** A sake or water cask with its rope bands. */
function cask(k: Kit, x: number, y: number, z: number, r = 0.055): void {
  k.cyl(r, r * 0.86, r * 1.9, x, y, z, C.straw, 10);
  for (const at of [0.3, 1.3]) {
    k.cyl(r * 1.06, r * 1.04, r * 0.2, x, y + r * at, z, C.darkWood, 10);
  }
  k.cyl(r * 0.9, r * 0.9, 0.008, x, y + r * 1.9, z, C.woodLight, 10);
}

/** A tied straw rice bale (tawara), lying along x. */
function bale(k: Kit, x: number, y: number, z: number, ry = 0): void {
  const r = 0.042;
  const parts: [number, number, number][] = [
    [r, 0.14, C.straw],
    [r * 1.06, 0.014, C.thatchDark],
  ];
  for (const [radius, len, color] of parts) {
    const offsets = len > 0.1 ? [0] : [-0.04, 0.04];
    for (const o of offsets) {
      const geo = new THREE.CylinderGeometry(radius, radius, len, 8);
      geo.rotateZ(Math.PI / 2);
      geo.translate(o, 0, 0);
      geo.rotateY(ry);
      geo.translate(x, y + r, z);
      k.add(geo, color);
    }
  }
}

/** Windows that light while a course runs (see procTraining's rig). */
function trainingWindows(
  k: Kit,
  panes: {x: number; y: number; z: number; w: number; h: number}[],
): void {
  for (const [i, p] of panes.entries()) {
    const pane = new THREE.Mesh(
      new THREE.PlaneGeometry(p.w, p.h),
      new THREE.MeshBasicMaterial({
        color: lantern,
        transparent: true,
        depthWrite: false,
      }),
    );
    pane.name = 'windowPane';
    pane.position.set(p.x, p.y, p.z);
    pane.userData.seed = hash2(i + 1, 71);
    pane.visible = false;
    k.group.add(pane);
  }
}

/** Split logs stacked end-out, five to the pile. */
function logPile(k: Kit, x: number, z: number): void {
  const logs = [
    [-0.055, 0.028],
    [0, 0.028],
    [0.055, 0.028],
    [-0.027, 0.074],
    [0.027, 0.074],
  ] as const;
  for (const [i, [dx, y]] of logs.entries()) {
    const log = new THREE.CylinderGeometry(0.027, 0.027, 0.11, 7);
    log.rotateX(Math.PI / 2);
    log.translate(x + dx, y, z + (i % 2) * 0.008);
    k.add(log, i % 2 ? C.wood : C.ridgeWood, new THREE.Vector3(0, 0, 1));
  }
}

/** A railed gallery round a storey of the keep. */
function balcony(k: Kit, w: number, d: number, y: number, z: number): void {
  k.box(w, 0.018, d, 0, y, z, C.woodLight, 0, [1, 0, 0]);
  const [x, near, far] = [w / 2 - 0.012, z + d / 2 - 0.012, z - d / 2 + 0.012];
  railing(
    k,
    [
      [-x, near, x, near],
      [-x, far, x, far],
      [-x, far, -x, near],
      [x, far, x, near],
    ],
    y + 0.018,
    0.058,
  );
}

// --- The buildings ------------------------------------------------------

/** The lord's keep: three diminishing storeys on a battered stone base. */
function castle(k: Kit): void {
  // The ishigaki: a battered wall of fitted stone, its corners striped.
  const plinth = new THREE.CylinderGeometry(0.5, 0.65, 0.34, 4);
  plinth.rotateY(Math.PI / 4);
  plinth.translate(0, 0.17, -0.02);
  k.add(plinth, C.rampart);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (let n = 0; n < 7; n++) {
        const half = (0.65 - 0.15 * ((n + 0.5) / 7)) * Math.SQRT1_2 - 0.012;
        k.box(
          0.068,
          0.0486,
          0.068,
          sx * half,
          n * 0.0486,
          sz * half - 0.02,
          n % 2 ? C.quoin : C.stoneDark,
        );
      }
    }
  }
  // A timber coping round the top of the wall.
  const rim = 0.5 * Math.SQRT1_2;
  for (const side of [-1, 1]) {
    const edge = side * rim;
    k.beam(
      [-rim, 0.345, edge - 0.02],
      [rim, 0.345, edge - 0.02],
      0.036,
      C.ridgeWood,
    );
    k.beam(
      [edge, 0.345, -rim - 0.02],
      [edge, 0.345, rim - 0.02],
      0.036,
      C.ridgeWood,
    );
  }
  // The gate stair, up the face of the wall and over its coping to the sill
  // of the door. Each step is solid back into the keep, so none hangs.
  const SILL = 0.34 + 0.05;
  const STEPS = 8;
  const DOOR = -0.02 + 0.56 / 2;
  const [foot, top] = [0.535, 0.356];
  for (let i = 0; i < STEPS; i++) {
    const front = foot + ((top - foot) * i) / (STEPS - 1);
    k.box(
      0.24,
      (SILL * (i + 1)) / STEPS,
      front - DOOR,
      0,
      0,
      (front + DOOR) / 2,
      i % 2 ? C.stone : C.stoneDark,
    );
    // The worn pale nose of the tread, which is what reads as a step.
    const rise = (SILL * (i + 1)) / STEPS;
    k.box(0.226, 0.013, 0.02, 0, rise - 0.009, front - 0.006, C.cutStone);
  }
  for (const side of [-1, 1]) {
    k.beam(
      [side * 0.142, 0.05, foot + 0.006],
      [side * 0.142, SILL + 0.028, top - 0.012],
      0.042,
      C.quoin,
    );
    k.beam(
      [side * 0.142, SILL + 0.028, top - 0.012],
      [side * 0.142, SILL + 0.028, DOOR],
      0.042,
      C.quoin,
    );
    k.box(0.05, 0.09, 0.05, side * 0.142, 0, foot + 0.006, C.stoneDark);
  }
  hall(k, {
    w: 0.66,
    d: 0.56,
    h: 0.27,
    y: 0.34,
    z: -0.02,
    doors: [0],
    windows: [-0.22, 0.22],
  });
  noren(k, 0, 0.58, 0.29, 0.22);
  roof(k, {
    w: 0.9,
    d: 0.8,
    y: 0.65,
    rise: 0.17,
    ridge: 0.2,
    z: -0.02,
    lift: 0.08,
    cap: 'team',
    tip: C.horn,
  });
  hall(k, {
    w: 0.46,
    d: 0.38,
    h: 0.23,
    y: 0.74,
    z: -0.02,
    windows: [-0.12, 0, 0.12],
  });
  balcony(k, 0.57, 0.49, 0.772, -0.02);
  roof(k, {
    w: 0.68,
    d: 0.58,
    y: 1.01,
    rise: 0.15,
    ridge: 0.15,
    z: -0.02,
    lift: 0.075,
    cap: 'team',
    tip: C.horn,
  });
  balcony(k, 0.39, 0.35, 1.128, -0.02);
  hall(k, {w: 0.28, d: 0.24, h: 0.2, y: 1.1, z: -0.02, windows: [-0.07, 0.07]});
  roof(k, {
    w: 0.48,
    d: 0.42,
    y: 1.34,
    rise: 0.2,
    ridge: 0.12,
    z: -0.02,
    lift: 0.07,
    cap: 'team',
    tip: C.horn,
  });
  // Golden shachihoko at the ridge ends.
  for (const side of [-1, 1]) {
    k.beam(
      [side * 0.13, 1.56, -0.02],
      [side * 0.1, 1.68, -0.02],
      0.038,
      C.gold,
    );
    k.beam([side * 0.1, 1.68, -0.02], [side * 0.15, 1.7, -0.02], 0.024, C.gold);
  }
  nobori(k, -0.52, 0.44, 0.72);
  nobori(k, 0.4, 0.46, 0.72);
  toro(k, -0.225, 0.52);
  toro(k, 0.225, 0.52);
  trainingWindows(k, [
    {x: -0.22, y: 0.52, z: 0.29, w: 0.1, h: 0.08},
    {x: 0.22, y: 0.52, z: 0.29, w: 0.1, h: 0.08},
    {x: 0, y: 0.9, z: 0.2, w: 0.1, h: 0.07},
  ]);
}

/** The brigands' stockade: sharpened stakes round a dark watch hut. */
function banditCamp(k: Kit): void {
  for (let i = 0; i < 44; i++) {
    const a = (i / 44) * Math.PI * 2;
    // The gap at the front is the gate.
    if (Math.abs(a - Math.PI / 2) < 0.34) continue;
    const px = Math.cos(a) * 0.47;
    const pz = Math.sin(a) * 0.47;
    const h = 0.25 + hash2(i, 11) * 0.09;
    k.cyl(0.026, 0.03, h, px, 0, pz, i % 2 ? C.wood : C.darkWood, 6);
    k.cyl(0, 0.026, 0.06, px, h, pz, C.woodLight, 6);
  }
  for (const side of [-1, 1]) {
    k.cyl(0.035, 0.04, 0.58, side * 0.18, 0, 0.44, C.darkWood, 7);
  }
  k.box(0.46, 0.05, 0.05, 0, 0.5, 0.44, C.black);
  // The lookout: a black hut on stilts.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      k.beam(
        [sx * 0.2, 0, sz * 0.17 - 0.1],
        [sx * 0.14, 0.52, sz * 0.12 - 0.1],
        0.045,
        C.darkWood,
      );
    }
  }
  hall(k, {
    w: 0.36,
    d: 0.3,
    h: 0.22,
    y: 0.48,
    z: -0.1,
    wall: C.wood,
    windows: [-0.08, 0.08],
  });
  roof(k, {
    w: 0.6,
    d: 0.54,
    y: 0.76,
    rise: 0.24,
    ridge: 0.1,
    z: -0.1,
    color: C.shingleCharred,
    cap: C.vermilion,
    tip: C.horn,
  });
  // Torn blood-red banners.
  for (const side of [-1, 1]) {
    k.cyl(0.012, 0.012, 0.78, side * 0.3, 0, 0.37, C.black, 5);
    k.box(0.11, 0.3, 0.008, side * 0.3 + 0.062, 0.44, 0.37, C.vermilion);
    k.box(0.04, 0.09, 0.008, side * 0.3 + 0.03, 0.36, 0.37, C.vermilion);
  }
  // A fire pit and its stones.
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    k.rock(
      0.03,
      0.2 + Math.cos(a) * 0.06,
      0.012,
      0.19 + Math.sin(a) * 0.06,
      0.7,
      C.stoneDark,
    );
  }
  k.cyl(0, 0.045, 0.08, 0.2, 0.01, 0.19, lantern, 6);
}

/** The great thatch's lines: gables front and back, in template units. */
const HUT_ROOF = {
  front: 0.235,
  back: -0.395,
  half: 0.455,
  eave: 0.285,
  ridge: 0.815,
  /** How much higher the ridge stands at its ends than in its middle. */
  sweep: 0.085,
  thick: 0.075,
} as const;

function hutRidge(z: number): number {
  const mid = (HUT_ROOF.front + HUT_ROOF.back) / 2;
  const along = (2 * (z - mid)) / (HUT_ROOF.front - HUT_ROOF.back);
  return HUT_ROOF.ridge + HUT_ROOF.sweep * along * along;
}

/**
 * A point on the thatch: `t` from eave to ridge, on one side (±1). `under`
 * gives the matching point of its inner face. The slope swells outward, as
 * a deep thatch does, and lies a little lumpy.
 */
function hutSlope(t: number, z: number, side: number, under = false): Vec3 {
  const r = HUT_ROOF;
  const half = r.half - (under ? 0.06 : 0);
  const top = hutRidge(z) - (under ? r.thick : 0);
  const low = r.eave - (under ? 0.006 : 0);
  const swell = Math.sin(Math.PI * t) * (under ? 0.032 : 0.046);
  const lump =
    under || t > 0.97
      ? 0
      : (hash2(Math.round(z * 211) + side * 7, Math.round(t * 97)) - 0.5) *
        0.022;
  return [
    side * (half * (1 - t) + swell + lump),
    low + (top - low) * t ** 0.92 + lump * 0.6,
    z,
  ];
}

/** The hut's roof: a deep shaggy thatch with a gable at each end. */
function hutThatchRoof(k: Kit): void {
  const r = HUT_ROOF;
  const NZ = 12;
  const NT = 8;
  const depths = Array.from(
    {length: NZ + 1},
    (_, i) => r.back + ((r.front - r.back) * i) / NZ,
  );
  const rises = Array.from({length: NT + 1}, (_, j) => j / NT);
  // About how far up the slope `t` is, for laying the straw.
  const climb = (t: number): number => t * 0.74;
  for (const side of [-1, 1]) {
    k.skin(
      depths.map(z => rises.map(t => hutSlope(t, z, side))),
      (i, j) => [depths[i]! + (side > 0 ? 0.17 : 0), climb(rises[j]!)],
      C.thatch,
      Surface.thatch,
    );
    k.skin(
      depths.map(z => rises.map(t => hutSlope(t, z, side, true))),
      (i, j) => [depths[i]!, climb(rises[j]!)],
      C.thatchDark,
      Surface.thatch,
    );
    // The cut face along the eave, and at both gables.
    k.skin(
      depths.map(z => [hutSlope(0, z, side), hutSlope(0, z, side, true)]),
      (i, j) => [depths[i]!, j * 0.06],
      C.thatchDark,
      Surface.straw,
    );
    for (const z of [r.front, r.back]) {
      k.skin(
        rises.map(t => [hutSlope(t, z, side), hutSlope(t, z, side, true)]),
        (i, j) => [climb(rises[i]!), j * r.thick],
        C.thatchCut,
        Surface.straw,
      );
    }
  }
  // Ragged straw hanging from the eaves, and bristling off the gables.
  const tuft = (a: Vec3, b: Vec3, tip: Vec3, color: number): void => {
    k.skin(
      [
        [a, b],
        [tip, tip],
      ],
      (i, j) => [a[2] + a[1] + j * 0.03, i * 0.05],
      color,
      Surface.thatch,
    );
  };
  for (const side of [-1, 1]) {
    for (const [row, t] of [0, 0.07].entries()) {
      const count = 30;
      for (let n = 0; n <= count; n++) {
        const z = r.back + ((r.front - r.back) * n) / count;
        const roll = hash2(n * 3 + row, side * 11 + 40);
        const [x, y] = hutSlope(t, z, side);
        tuft(
          [x, y + 0.008, z - 0.018],
          [x, y + 0.008, z + 0.018],
          [
            x + side * (0.008 + roll * 0.018),
            y - 0.022 - roll * 0.042,
            z + (roll - 0.5) * 0.03,
          ],
          (n + row) % 3 === 0 ? C.thatchDark : C.thatch,
        );
      }
    }
    for (const [z, way] of [
      [r.front, 1],
      [r.back, -1],
    ] as const) {
      for (let n = 0; n < 17; n++) {
        const t = n / 18;
        const roll = hash2(n + 5, side * 13 + way);
        const [x, y] = hutSlope(t + 0.03, z, side);
        tuft(
          hutSlope(t, z, side),
          hutSlope(t + 0.065, z, side),
          [
            x + side * 0.012,
            y - 0.018 - roll * 0.02,
            z + way * (0.014 + roll * 0.026),
          ],
          n % 3 === 0 ? C.thatchDark : C.thatch,
        );
      }
    }
  }
}

/** The great curved ridge timber and its carved end blocks. */
function hutRidgeBeam(k: Kit): void {
  const r = HUT_ROOF;
  const from = r.back - 0.06;
  const to = r.front + 0.075;
  const SEGMENTS = 18;
  const SIDES = 9;
  const line = (n: number): Vec3 => {
    const z = from + ((to - from) * n) / SEGMENTS;
    const inside = Math.min(r.front, Math.max(r.back, z));
    // Past the gables the ends keep climbing.
    const over = Math.abs(z - inside);
    return [0, hutRidge(inside) + 0.022 + over * 0.55, z];
  };
  const rows = Array.from({length: SEGMENTS + 1}, (_, n) => {
    const [, y, z] = line(n);
    // Thicker toward the ends, waisted in the middle.
    const swell = 1 + 0.22 * Math.abs((2 * n) / SEGMENTS - 1) ** 2;
    return Array.from({length: SIDES + 1}, (_, j): Vec3 => {
      const a = (j / SIDES) * Math.PI * 2;
      return [Math.cos(a) * 0.045 * swell, y + Math.sin(a) * 0.036 * swell, z];
    });
  });
  k.skin(
    rows,
    (i, j) => [(i / SEGMENTS) * (to - from), j * 0.03],
    C.ridgeWood,
    Surface.timber,
  );
  for (const n of [0, SEGMENTS]) {
    const [, y, z] = line(n);
    k.box(0.108, 0.104, 0.092, 0, y - 0.052, z, C.carved);
    // The owner's crest, on the three faces that show.
    const faces: [Vec3, Vec3][] = [
      [
        [0, y, z + (n === 0 ? -0.048 : 0.048)],
        [Math.PI / 2, 0, 0],
      ],
      [
        [0.056, y, z],
        [0, 0, Math.PI / 2],
      ],
      [
        [-0.056, y, z],
        [0, 0, Math.PI / 2],
      ],
    ];
    for (const [at, turn] of faces) {
      for (const [radius, deep, team] of [
        [0.033, 0.01, true],
        [0.012, 0.016, false],
      ] as const) {
        const disc = new THREE.CylinderGeometry(radius, radius, deep, 10);
        disc.rotateX(turn[0]);
        disc.rotateZ(turn[2]);
        disc.translate(...at);
        if (team) k.addTeam(disc);
        else k.add(disc, C.darkWood);
      }
    }
  }
  // Rope lashings hold the timber to the ridge.
  for (const n of [4, 7, 11, 14]) {
    const [, y, z] = line(n);
    k.box(0.104, 0.084, 0.018, 0, y - 0.044, z, C.darkWood, 0, [1, 0, 0]);
  }
}

/** A lattice screen in a wall: warm paper behind a grid of dark slats. */
function lattice(
  k: Kit,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
): void {
  k.box(w, h, 0.012, x, y, z, C.shoji);
  for (let i = 0; i <= 5; i++) {
    k.box(0.008, h, 0.012, x - w / 2 + (w * i) / 5, y, z + 0.007, C.darkWood);
  }
  for (const at of [0, 0.34, 0.67, 1]) {
    k.box(w + 0.012, 0.01, 0.012, x, y + h * at - 0.005, z + 0.008, C.darkWood);
  }
}

/** A post-and-rail fence along each run, as [x0, z0, x1, z1], on `y`. */
function railing(
  k: Kit,
  runs: [number, number, number, number][],
  y: number,
  height = 0.118,
  post: number = C.wood,
): void {
  for (const [x0, z0, x1, z1] of runs) {
    const posts = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 0.12));
    for (let i = 0; i <= posts; i++) {
      const end = i === 0 || i === posts;
      const t = end ? 0.028 : 0.017;
      k.box(
        t,
        end ? height + 0.03 : height,
        t,
        x0 + ((x1 - x0) * i) / posts,
        y,
        z0 + ((z1 - z0) * i) / posts,
        post,
      );
    }
    k.beam([x0, y + height, z0], [x1, y + height, z1], 0.021, C.ridgeWood);
    k.beam(
      [x0, y + height * 0.52, z0],
      [x1, y + height * 0.52, z1],
      0.013,
      post,
    );
  }
}

/** Three treads from a deck's front edge, at `z` and height `y`, down to
 * the ground, between two strings and their rails. */
function stairs(k: Kit, x: number, z: number, y: number, w: number): void {
  for (let i = 0; i < 3; i++) {
    k.box(
      w - 0.022,
      0.022,
      0.052,
      x,
      y * (0.56 - i * 0.25),
      z + 0.025 + i * 0.05,
      C.woodLight,
      0,
      [1, 0, 0],
    );
  }
  for (const side of [-1, 1]) {
    const px = x + (side * w) / 2;
    k.beam([px, y - 0.02, z], [px, 0.012, z + 0.153], 0.026, C.wood);
    k.box(0.026, 0.12, 0.026, px, 0, z + 0.145, C.wood);
    k.beam(
      [px, y + 0.118, z - 0.015],
      [px, 0.122, z + 0.145],
      0.02,
      C.ridgeWood,
    );
  }
}

/**
 * A peasant's hut: a timber house raised on a railed plank deck, with
 * stairs to the door, all of it crouched under a huge thatch.
 */
function house(k: Kit): void {
  // Stilts on footing stones, dark beneath.
  k.box(0.74, 0.055, 0.62, 0, 0.012, -0.04, C.black);
  for (const x of [-0.39, -0.14, 0.14, 0.39]) {
    for (const z of [-0.37, -0.04, 0.29]) {
      k.rock(0.04, x, 0.014, z, 0.62, C.stone);
      k.box(0.036, 0.075, 0.036, x, 0.02, z, C.darkWood);
    }
  }
  const deck = 0.122;
  k.box(0.84, 0.03, 0.72, 0, deck - 0.03, -0.035, C.woodLight, 0, [0, 0, 1]);
  for (const z of [-0.397, 0.327]) {
    k.beam([-0.425, deck - 0.018, z], [0.425, deck - 0.018, z], 0.03, C.wood);
  }
  for (const x of [-0.42, 0.42]) {
    k.beam([x, deck - 0.018, -0.397], [x, deck - 0.018, 0.327], 0.03, C.wood);
  }
  // The railing, open at the front for the stairs.
  railing(
    k,
    [
      [-0.405, -0.38, -0.405, 0.31],
      [0.405, -0.38, 0.405, 0.31],
      [-0.405, -0.38, 0.405, -0.38],
      [-0.405, 0.31, -0.14, 0.31],
      [0.14, 0.31, 0.405, 0.31],
    ],
    deck,
  );
  stairs(k, 0, 0.325, deck, 0.272);

  // The house itself: aged plaster in a dark frame.
  const front = 0.12;
  const back = -0.26;
  const top = 0.365;
  k.box(0.56, top - deck, front - back, 0, deck, (front + back) / 2, C.plaster);
  for (const x of [-0.282, -0.093, 0.093, 0.282]) {
    for (const z of [front, back]) {
      k.box(0.032, top - deck, 0.032, x, deck, z, C.darkWood);
    }
  }
  for (const x of [-0.282, 0.282]) {
    k.box(0.032, top - deck, 0.032, x, deck, (front + back) / 2, C.darkWood);
  }
  for (const y of [deck, top - 0.028]) {
    k.box(
      0.596,
      0.028,
      front - back + 0.034,
      0,
      y,
      (front + back) / 2,
      C.darkWood,
      0,
      [1, 0, 0],
    );
  }
  for (const x of [-0.188, 0.188]) {
    k.box(
      0.16,
      0.07,
      0.014,
      x,
      deck + 0.02,
      front + 0.008,
      C.woodLight,
      0,
      [0, 1, 0],
    );
    lattice(k, x, deck + 0.1, front + 0.006, 0.145, 0.108);
  }
  // The doorway, its screen slid half back, under the owner's curtain.
  k.box(0.152, 0.2, 0.012, 0, deck, front + 0.006, C.black);
  lattice(k, -0.042, deck + 0.004, front + 0.012, 0.062, 0.186);
  noren(k, 0, 0.338, front + 0.034, 0.16);
  for (const x of [-0.29, 0.29]) {
    k.box(0.012, 0.09, 0.14, x, 0.205, -0.07, C.shoji);
    for (let i = 0; i <= 4; i++) {
      k.box(0.018, 0.09, 0.008, x, 0.205, -0.14 + i * 0.035, C.darkWood);
    }
  }

  // Both gable ends, filled in under the thatch and framed.
  for (const z of [front, back]) {
    const heights = Array.from({length: 25}, (_, i) => i / 24)
      .map(t => hutSlope(t, z, 1, true))
      .filter(p => p[1] >= top);
    // Boards stand upright: their painted run, u, goes up the wall.
    k.skin(
      heights.map(([x, y]): Vec3[] => [
        [-x, y, z],
        [x, y, z],
      ]),
      (i, j) => [heights[i]![1], heights[i]![0] * (j * 2 - 1)],
      C.boards,
      Surface.planks,
    );
    const peak = hutRidge(z) - HUT_ROOF.thick;
    const face = z + (z === front ? 0.008 : -0.008);
    k.beam([0, top, face], [0, peak, face], 0.034, C.darkWood);
    k.beam(
      [-0.25, top + 0.008, face],
      [0.25, top + 0.008, face],
      0.034,
      C.darkWood,
    );
    k.beam([-0.16, 0.5, face], [0.16, 0.5, face], 0.026, C.darkWood);
    for (const s of [-1, 1]) {
      k.beam([s * 0.17, top, face], [0, 0.505, face], 0.022, C.darkWood);
    }
  }
  lattice(k, 0, 0.535, front + 0.012, 0.09, 0.062);
  // Purlin ends carrying the front overhang.
  for (const s of [-1, 1]) {
    const [x, y] = hutSlope(0.4, HUT_ROOF.front, s, true);
    for (const [radius, length, color] of [
      [0.021, 0.16, C.ridgeWood],
      [0.012, 0.166, C.darkWood],
    ] as const) {
      const log = new THREE.CylinderGeometry(radius, radius, length, 8);
      log.rotateX(Math.PI / 2);
      log.translate(x - s * 0.026, y - 0.022, HUT_ROOF.front - 0.05);
      k.add(log, color, new THREE.Vector3(0, 0, 1));
    }
  }

  hutThatchRoof(k);
  hutRidgeBeam(k);

  // Split firewood by the stairs.
  logPile(k, -0.365, 0.425);
  // The rain barrel: dark staves, iron hoops, still water.
  k.cyl(0.05, 0.043, 0.098, 0.35, 0, 0.42, C.wood, 11);
  for (const y of [0.014, 0.072]) {
    k.cyl(0.0525, 0.05, 0.012, 0.35, y, 0.42, C.black, 11);
  }
  k.cyl(0.043, 0.043, 0.004, 0.35, 0.096, 0.42, C.water, 11);
}

/** An open timber shed with a saw bench; the cut logs stack to the right. */
function woodcutter(k: Kit): void {
  hall(k, {
    w: 0.4,
    d: 0.34,
    h: 0.25,
    x: -0.2,
    z: -0.2,
    wall: C.woodLight,
    doors: [0],
  });
  roof(k, {
    w: 0.62,
    d: 0.54,
    y: 0.31,
    rise: 0.25,
    ridge: 0.15,
    x: -0.2,
    z: -0.2,
    thatch: true,
    cap: 'team',
  });
  noren(k, -0.2, 0.26, -0.015, 0.18);
  // The lean-to over the bench.
  for (const [px, pz] of [
    [0.12, -0.34],
    [0.44, -0.34],
    [0.12, -0.06],
    [0.44, -0.06],
  ] as const) {
    k.box(0.032, 0.27, 0.032, px, 0, pz, C.darkWood);
  }
  roof(k, {
    w: 0.48,
    d: 0.42,
    y: 0.28,
    rise: 0.13,
    ridge: 0.1,
    x: 0.28,
    z: -0.2,
  });
  k.beam([0.18, 0.09, -0.2], [0.4, 0.09, -0.2], 0.055, C.woodLight);
  for (const px of [0.21, 0.37]) {
    k.box(0.03, 0.07, 0.1, px, 0, -0.2, C.darkWood);
  }
  logPile(k, 0.28, -0.32);
  // The chopping stump and the axe bit left in it.
  k.cyl(0.06, 0.072, 0.075, -0.2, 0, 0.26, C.wood, 9);
  k.cyl(0.052, 0.052, 0.008, -0.2, 0.075, 0.26, C.woodLight, 9);
  k.beam([-0.19, 0.08, 0.26], [-0.1, 0.18, 0.28], 0.018, C.woodLight);
  k.box(0.06, 0.035, 0.02, -0.19, 0.075, 0.26, C.iron);
}

// --- The diggings -------------------------------------------------------
//
// The quarry and the three mines. Each has a shape of its own, because from
// the village view the outline tells them apart long before the color does.
// buildingSync stacks what each has dug on spots just inside its front edge
// (MINE_SPOTS, and the quarry's at [-0.1, 0.52]), so those stay open.

/**
 * Ore showing in a face of stone: a crooked seam and a fleck or two, lying
 * flat on the widest of the faces that look toward the front.
 */
function oreVeins(
  k: Kit,
  stone: THREE.BufferGeometry,
  color: number,
  count: number,
  size = 1,
): void {
  const toward = new THREE.Vector3(0.1, 0.35, 0.93).normalize();
  const at = stone.getAttribute('position');
  const faces: {corners: THREE.Vector3[]; area: number}[] = [];
  const middle = new THREE.Vector3();
  stone.computeBoundingBox();
  stone.boundingBox!.getCenter(middle);
  for (let i = 0; i + 2 < at.count; i += 3) {
    const corners = [0, 1, 2].map(n =>
      new THREE.Vector3().fromBufferAttribute(at, i + n),
    );
    const [a, b, c] = corners as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const across = b.clone().sub(a).cross(c.clone().sub(a));
    const area = across.length() / 2;
    if (area < 1e-5) continue;
    const out = a.clone().add(b).add(c).divideScalar(3).sub(middle);
    const normal = across.normalize();
    if (normal.dot(out) < 0) normal.negate();
    if (normal.dot(toward) > 0.5) faces.push({corners, area});
  }
  faces.sort((p, q) => q.area - p.area);
  const roll = (n: number): number =>
    hash2(Math.round(middle.x * 211) + n, Math.round(middle.z * 193) + 7);
  for (const [n, {corners}] of faces.slice(0, count).entries()) {
    const [a, b, c] = corners as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    if (normal.dot(toward) < 0) normal.negate();
    /** A point inside the face, by its weights on the corners, a hair proud. */
    const on = (u: number, v: number): THREE.Vector3 =>
      a
        .clone()
        .multiplyScalar(1 - u - v)
        .addScaledVector(b, u)
        .addScaledVector(c, v)
        .addScaledVector(normal, 0.0025);
    // From near one corner across to the far side, wandering a little.
    const wander = (roll(n + 5) - 0.5) * 0.08;
    const seam = [
      on(0.06, 0.1),
      on(0.2 + wander, 0.2 - wander),
      on(0.3 - wander, 0.38 + wander),
      on(0.46, 0.46),
    ];
    const half = 0.0055 * size;
    const rows = seam.map((p, i): Vec3[] => {
      const run = seam[Math.min(i + 1, 3)]!.clone().sub(
        seam[Math.max(i - 1, 0)]!,
      );
      const side = normal.clone().cross(run).normalize();
      const wide = half * (i === 0 || i === 3 ? 0.15 : 1);
      return [
        p.clone().addScaledVector(side, wide).toArray(),
        p.clone().addScaledVector(side, -wide).toArray(),
      ];
    });
    k.skin(rows, (i, j) => [i * 0.03, j * 0.01], color);
    // A fleck beside the seam.
    const spot = on(0.3 + roll(n + 13) * 0.2, 0.16);
    const along = b.clone().sub(a).normalize();
    const side = normal.clone().cross(along).normalize();
    const reach = 0.011 * size;
    const point = (x: number, y: number): Vec3 =>
      spot
        .clone()
        .addScaledVector(along, x * reach)
        .addScaledVector(side, y * reach * 0.6)
        .toArray();
    k.skin(
      [
        [point(-1, 0), point(0, 1)],
        [point(0, -1), point(1, 0)],
      ],
      (i, j) => [i * 0.02, j * 0.02],
      color,
    );
  }
}

/** Broken stone lying about: small rocks, each [x, z, radius]. */
function rubble(
  k: Kit,
  spots: [number, number, number][],
  color: number,
): void {
  for (const [x, z, r] of spots) k.rock(r, x, r * 0.45, z, 0.7, color);
}

/** Cast bars stacked on the ground: `rows` along z, narrowing as it rises. */
function ingots(k: Kit, x: number, y: number, z: number, color: number): void {
  for (let tier = 0; tier < 3; tier++) {
    for (let i = 0; i < 3 - tier; i++) {
      const bar = new THREE.CylinderGeometry(0.021, 0.028, 0.095, 4);
      bar.rotateY(Math.PI / 4);
      bar.scale(1, 1, 0.7);
      bar.rotateX(Math.PI / 2);
      bar.translate(
        x + (i - (2 - tier) / 2) * 0.044,
        y + 0.016 + tier * 0.027,
        z,
      );
      k.add(bar, color);
    }
  }
}

/** A trodden floor of earth or chips, lying on the ground. */
function apron(
  k: Kit,
  x: number,
  z: number,
  rx: number,
  rz: number,
  color: number,
  y = 0.01,
): void {
  const N = 18;
  const edge = Array.from({length: N + 1}, (_, i): Vec3 => {
    const a = (i / N) * Math.PI * 2;
    const ragged = 0.84 + hash2(i % N, Math.round(x * 53 + z * 31)) * 0.16;
    return [x + Math.cos(a) * rx * ragged, y, z - Math.sin(a) * rz * ragged];
  });
  const middle = edge.map((): Vec3 => [x, y + 0.004, z]);
  k.skin([edge, middle], (i, j) => [edge[j]![0] + i * 0.2, edge[j]![2]], color);
}

/** Chips and grit strewn over a patch of the yard. */
function litter(
  k: Kit,
  x: number,
  z: number,
  rx: number,
  rz: number,
  count: number,
  color: number,
): void {
  for (let i = 0; i < count; i++) {
    const a = hash2(i, count) * Math.PI * 2;
    const out = Math.sqrt(hash2(i, count + 7));
    const s = 0.012 + hash2(i, count + 13) * 0.018;
    k.box(
      s,
      s * 0.55,
      s * 0.75,
      x + Math.cos(a) * rx * out,
      0.004,
      z + Math.sin(a) * rz * out,
      color,
      i * 1.7,
    );
  }
}

/** A torch on a post: an iron basket and its fire. */
function torch(k: Kit, x: number, z: number, h = 0.22): void {
  k.box(0.022, h, 0.022, x, 0, z, C.darkWood);
  k.cyl(0.035, 0.018, 0.035, x, h, z, C.iron, 6);
  k.cyl(0.004, 0.028, 0.075, x, h + 0.03, z, C.flame, 5);
  k.cyl(0.002, 0.012, 0.045, x + 0.012, h + 0.035, z, C.goldOre, 4);
}

/** A sawn block, longest along x before it is turned by `ry`. */
function ashlar(
  k: Kit,
  x: number,
  y: number,
  z: number,
  ry = 0,
  w = 0.12,
): void {
  k.box(w, 0.062, 0.075, x, y, z, C.cutStone, ry);
}

/**
 * The quarry: a working face cut back in steps, pale where the stone is
 * fresh, inside a ring of weathered pillars, with a derrick to lift the
 * blocks out and a sledge to drag them off.
 */
function quarry(k: Kit): void {
  const CZ = -0.06;
  const FROM = Math.PI * 0.84;
  const TO = Math.PI * 2.16;
  // Three benches, each a step lower and a step further in.
  const benches = [
    {rx: 0.4, rz: 0.32, h: 0.31, blocks: 13, color: C.rockDark, lip: C.rock},
    {
      rx: 0.32,
      rz: 0.245,
      h: 0.19,
      blocks: 12,
      color: C.rock,
      lip: C.paleRock,
    },
    {
      rx: 0.24,
      rz: 0.17,
      h: 0.09,
      blocks: 10,
      color: C.paleRock,
      lip: C.cutStone,
    },
  ] as const;
  for (const [b, bench] of benches.entries()) {
    for (let i = 0; i < bench.blocks; i++) {
      const a = FROM + ((TO - FROM) * (i + 0.5)) / bench.blocks;
      const [cos, sin] = [Math.cos(a), Math.sin(a)];
      const tx = -sin * bench.rx;
      const tz = cos * bench.rz;
      const turn = Math.atan2(-tz, tx);
      const long = (Math.hypot(tx, tz) * (TO - FROM)) / bench.blocks;
      const roll = hash2(b * 17 + i, 5);
      // Highest at the back, falling away toward the way in.
      const back = 0.5 + 0.5 * Math.max(0, -sin);
      // Here and there a block has already come out of the step.
      const taken = b > 0 && hash2(b * 29 + i, 11) < 0.2;
      const h = bench.h * back * (0.82 + roll * 0.34) * (taken ? 0.45 : 1);
      const x = cos * bench.rx;
      const z = CZ + sin * bench.rz;
      k.box(long * 1.03, h, 0.082, x, 0, z, bench.color, turn, [1, 0, 0]);
      // The lip of the step, fresh where it has just been worked.
      const lip = taken ? C.cutStone : bench.lip;
      k.box(long * 0.93, 0.016, 0.088, x, h, z, lip, turn);
    }
  }
  // The weathered pillars standing round the cut.
  const pillars: [number, number, number][] = [
    // angle in half turns, height, radius
    [0.93, 0.27, 0.05],
    [1.07, 0.39, 0.056],
    [1.2, 0.34, 0.048],
    [1.31, 0.5, 0.062],
    [1.44, 0.42, 0.052],
    [1.56, 0.56, 0.06],
    [1.69, 0.4, 0.05],
    [1.8, 0.48, 0.058],
    [1.93, 0.33, 0.05],
    [2.06, 0.24, 0.046],
  ];
  for (const [i, [turns, h, r]] of pillars.entries()) {
    const a = turns * Math.PI;
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    const x = cos * 0.405;
    const z = CZ + sin * 0.34;
    k.shard(r, h, x, 0, z, i % 3 === 1 ? C.rock : C.rockDark, 0.22, [
      cos * 0.07,
      sin * 0.05,
    ]);
    k.rock(r * 0.8, x * 0.97, 0.05, z + 0.03, 0.75, C.rockDark);
  }
  // Blocks split free on the pit floor.
  ashlar(k, -0.09, 0, -0.1, 0.25);
  ashlar(k, -0.07, 0.062, -0.11, -0.12, 0.09);
  ashlar(k, 0.075, 0, -0.07, -0.5, 0.1);
  // The wedges still in the block they are splitting.
  for (const dx of [-0.03, 0, 0.03]) {
    k.box(0.012, 0.028, 0.018, 0.075 + dx, 0.062, -0.07 + dx * 0.5, C.iron);
  }

  // The derrick: a mast on two raking legs, its jib out over the cut.
  const head: Vec3 = [0.29, 0.62, 0.15];
  const jib: Vec3 = [0.02, 0.52, 0.01];
  k.beam([0.29, 0, 0.15], head, 0.038, C.wood);
  k.beam([0.43, 0, 0.02], [0.296, 0.55, 0.146], 0.026, C.darkWood);
  k.beam([0.43, 0, 0.29], [0.296, 0.55, 0.154], 0.026, C.darkWood);
  k.beam([0.285, 0.13, 0.148], jib, 0.03, C.wood);
  k.beam(head, jib, 0.007, C.straw);
  k.beam([jib[0], jib[1], jib[2]], [jib[0], 0.13, jib[2]], 0.009, C.straw);
  for (const side of [-1, 1]) {
    k.beam(
      [jib[0], 0.13, jib[2]],
      [jib[0] + side * 0.05, 0.062, jib[2]],
      0.009,
      C.straw,
    );
  }
  ashlar(k, jib[0], 0, jib[2], 0.35, 0.13);
  // The windlass that winds it.
  for (const z of [0.115, 0.225]) {
    k.box(0.03, 0.12, 0.024, 0.355, 0, z, C.darkWood);
  }
  const drum = new THREE.CylinderGeometry(0.036, 0.036, 0.1, 9);
  drum.rotateX(Math.PI / 2);
  drum.translate(0.355, 0.095, 0.17);
  k.add(drum, C.thatchCut);
  k.beam([0.355, 0.095, 0.225], [0.355, 0.165, 0.255], 0.016, C.darkWood);
  k.beam([0.355, 0.125, 0.17], [0.292, 0.61, 0.15], 0.007, C.straw);
  // The owner's pennant at the masthead.
  k.beam(head, [0.29, 0.76, 0.15], 0.016, C.darkWood);
  k.box(0.13, 0.065, 0.008, 0.362, 0.685, 0.15, 'team');
  torch(k, -0.155, 0.16);
  torch(k, 0.17, 0.14);
  nobori(k, -0.474, 0.02, 0.42);

  // The stonecutter's shelter, and the block under the chisel.
  for (const x of [-0.425, -0.225]) {
    for (const z of [0.22, 0.38]) {
      k.box(0.024, 0.2, 0.024, x, 0, z, C.darkWood);
    }
  }
  const sheet = (lift: number): Vec3[][] =>
    [-0.465, -0.185].map((x): Vec3[] => [
      [x, 0.29 + lift, 0.18],
      [x, 0.235 + lift, 0.3],
      [x, 0.19 + lift, 0.43],
    ]);
  const shingled = (i: number, j: number): [number, number] => [
    i * 0.28,
    (2 - j) * 0.135,
  ];
  k.skin(sheet(0), shingled, C.thatchDark);
  k.skin(sheet(-0.022), shingled, C.darkWood);
  k.beam([-0.468, 0.29, 0.18], [-0.182, 0.29, 0.18], 0.032, 'team');
  k.beam([-0.468, 0.188, 0.43], [-0.182, 0.188, 0.43], 0.022, C.ridgeWood);
  for (const x of [-0.465, -0.325, -0.185]) {
    k.beam([x, 0.298, 0.18], [x, 0.243, 0.3], 0.016, C.darkWood);
    k.beam([x, 0.243, 0.3], [x, 0.198, 0.43], 0.016, C.darkWood);
  }
  ashlar(k, -0.325, 0, 0.31, 0.1, 0.14);
  k.box(0.02, 0.012, 0.07, -0.305, 0.062, 0.32, C.iron, 0.5);

  k.yard('drape', () => {
    apron(k, 0, -0.03, 0.32, 0.27, C.chips);
    litter(k, 0, 0.03, 0.36, 0.4, 46, C.cutStone);
  });
  // The sledge on its rollers, a block lashed down, headed out.
  k.yard('foot', () => {
    for (const z of [0.25, 0.33, 0.43]) {
      const roller = new THREE.CylinderGeometry(0.021, 0.021, 0.19, 8);
      roller.rotateZ(Math.PI / 2);
      roller.translate(0.135, 0.021, z);
      k.add(roller, C.woodLight, new THREE.Vector3(1, 0, 0));
    }
    for (const x of [0.085, 0.185]) {
      k.box(0.028, 0.026, 0.25, x, 0.042, 0.34, C.darkWood);
      k.beam([x, 0.056, 0.45], [x, 0.11, 0.48], 0.024, C.darkWood);
    }
    k.box(0.14, 0.095, 0.17, 0.135, 0.068, 0.33, C.cutStone);
    k.box(0.152, 0.101, 0.012, 0.135, 0.067, 0.29, C.straw);
    k.box(0.152, 0.101, 0.012, 0.135, 0.067, 0.37, C.straw);
  });
  k.yard('foot', () => {
    ashlar(k, 0.37, 0, 0.39, 0.12);
    ashlar(k, 0.375, 0, 0.458, 0.02);
    ashlar(k, 0.37, 0.062, 0.43, -0.2);
  });
  k.mark(GROUND_ANCHOR, 0, 0, 0.3);
}

/**
 * The iron mine: a blocky rust-red outcrop with an iron-strapped adit in
 * it, and beside that the tall smoke-black house where the ore is smelted.
 */
function ironMine(k: Kit): void {
  const blocks: [number, number, number, number, number][] = [
    // x, z, radius, height, color
    [-0.27, -0.24, 0.17, 0.52, C.rust],
    [-0.06, -0.3, 0.15, 0.4, C.rustDark],
    [-0.36, -0.03, 0.11, 0.31, C.rustDark],
    [-0.05, -0.07, 0.1, 0.29, C.rust],
    [-0.19, -0.1, 0.15, 0.37, C.rustDark],
    [0.04, -0.37, 0.095, 0.24, C.rust],
  ];
  for (const [i, [x, z, r, h, color]] of blocks.entries()) {
    const stone = k.shard(r, h, x, 0, z, color, 0.68, [0.04, -0.02], 6);
    oreVeins(k, stone, C.iron, i === 0 ? 4 : 2, 1.2);
  }
  rubble(
    k,
    [
      [-0.4, 0.1, 0.07],
      [-0.32, 0.13, 0.045],
      [-0.01, 0.07, 0.055],
      [-0.4, -0.16, 0.075],
      [0.07, -0.18, 0.06],
    ],
    C.rustDark,
  );

  // The adit: squared timbers, strapped and bolted.
  k.box(0.17, 0.21, 0.13, -0.19, 0, 0.045, C.black);
  for (const side of [-1, 1]) {
    const x = -0.19 + side * 0.108;
    k.box(0.054, 0.23, 0.07, x, 0, 0.105, C.darkWood);
    for (const y of [0.045, 0.17]) {
      k.box(0.064, 0.022, 0.08, x, y, 0.105, C.iron);
    }
    k.beam([x, 0.18, 0.13], [-0.19 + side * 0.05, 0.235, 0.13], 0.024, C.wood);
  }
  k.box(0.32, 0.058, 0.085, -0.19, 0.23, 0.105, C.wood);
  for (let i = 0; i < 5; i++) {
    k.box(0.016, 0.016, 0.012, -0.31 + i * 0.06, 0.251, 0.152, C.iron);
  }

  // The smelting house: a steep charred roof on posts, louvred at the peak.
  for (const x of [0.115, 0.385]) {
    for (const z of [-0.37, -0.02]) {
      k.box(0.038, 0.3, 0.038, x, 0, z, C.darkWood);
    }
  }
  k.box(0.27, 0.2, 0.024, 0.25, 0.05, -0.37, C.boards, 0, [0, 1, 0]);
  const smokeRoof = {
    color: C.shingleCharred,
    trim: C.darkWood,
    tip: C.iron,
    x: 0.25,
    z: -0.195,
  } as const;
  roof(k, {
    ...smokeRoof,
    w: 0.38,
    d: 0.47,
    y: 0.31,
    rise: 0.28,
    ridge: 0.075,
    lift: 0.045,
  });
  k.box(0.13, 0.085, 0.1, 0.25, 0.545, -0.195, C.black);
  for (const x of [-0.05, 0, 0.05]) {
    k.box(0.014, 0.085, 0.108, 0.25 + x, 0.545, -0.195, C.darkWood);
  }
  roof(k, {
    ...smokeRoof,
    w: 0.24,
    d: 0.22,
    y: 0.625,
    rise: 0.11,
    ridge: 0.065,
    lift: 0.04,
    cap: 'team',
  });
  // The clay furnace, long and low, burning along its top.
  k.box(0.13, 0.13, 0.26, 0.25, 0, -0.12, C.clay);
  k.box(0.05, 0.022, 0.22, 0.25, 0.125, -0.12, C.flame);
  for (let i = 0; i < 4; i++) {
    const z = -0.19 + i * 0.05;
    const tall = 0.05 + (i % 2) * 0.03;
    k.cyl(0.002, 0.022, tall, 0.25, 0.14, z, C.flame, 4);
    k.cyl(0.001, 0.011, tall * 0.6, 0.262, 0.14, z + 0.012, C.goldOre, 4);
  }
  k.box(0.075, 0.075, 0.016, 0.25, 0.015, 0.015, C.black);
  k.box(0.05, 0.04, 0.02, 0.25, 0.022, 0.017, C.flame);
  // The foot bellows on either side, piped into it.
  for (const side of [-1, 1]) {
    const x = 0.25 + side * 0.13;
    k.box(0.07, 0.075, 0.18, x, 0, -0.14, C.woodLight, 0, [0, 0, 1]);
    k.box(0.08, 0.016, 0.1, x, 0.075 + (side > 0 ? 0.022 : 0), -0.12, C.wood);
    k.beam(
      [x - side * 0.03, 0.05, -0.14],
      [0.25 + side * 0.055, 0.05, -0.14],
      0.022,
      C.iron,
    );
  }

  k.yard('drape', () => {
    litter(k, 0.2, 0.18, 0.2, 0.16, 26, C.charcoal);
    litter(k, -0.18, 0.28, 0.24, 0.17, 18, C.rust);
  });
  // The charcoal heap that feeds the fire.
  k.yard('foot', () => {
    for (const [x, y, z, r] of [
      [0.39, 0.035, 0.3, 0.068],
      [0.43, 0.03, 0.23, 0.05],
      [0.34, 0.025, 0.25, 0.045],
      [0.39, 0.085, 0.28, 0.042],
    ] as const) {
      k.rock(r, x, y, z, 0.75, C.charcoal);
    }
  });
  // Iron as it comes out: black blooms and the bars hammered from them.
  k.yard('foot', () => {
    k.box(0.17, 0.02, 0.12, 0.34, 0, 0.43, C.darkWood, 0, [1, 0, 0]);
    ingots(k, 0.34, 0.02, 0.43, C.iron);
    k.rock(0.046, 0.22, 0.03, 0.435, 0.7, C.iron);
  });
  k.mark(GROUND_ANCHOR, 0, 0, 0.3);
}

/**
 * The silver mine: pale columns of stone, and a shaft sunk in front of
 * them under a tiled well house, with troughs to wash what comes up.
 */
function silverMine(k: Kit): void {
  const columns: [number, number, number, number][] = [
    // x, z, radius, height
    [-0.35, -0.22, 0.085, 0.5],
    [-0.22, -0.31, 0.095, 0.68],
    [-0.08, -0.36, 0.082, 0.55],
    [-0.27, -0.13, 0.082, 0.37],
    [-0.13, -0.21, 0.082, 0.45],
    [0.05, -0.32, 0.078, 0.33],
    [-0.39, -0.05, 0.07, 0.24],
    [-0.38, -0.37, 0.078, 0.34],
    [0.17, -0.38, 0.075, 0.43],
    [-0.15, -0.07, 0.068, 0.19],
    [0.31, -0.34, 0.078, 0.23],
    [-0.01, -0.18, 0.062, 0.21],
  ];
  const veined = new Set([1, 3, 4, 6, 9, 11]);
  for (const [i, [x, z, r, h]] of columns.entries()) {
    const color = i % 3 === 0 ? C.paleRockDark : C.paleRock;
    const stone = k.shard(r, h, x, 0, z, color, 0.9, [0, 0], 6);
    if (veined.has(i)) oreVeins(k, stone, C.silverOre, i === 4 ? 4 : 3);
  }
  rubble(
    k,
    [
      [-0.42, 0.07, 0.062],
      [-0.24, 0.02, 0.05],
      [-0.07, -0.03, 0.04],
      [0.41, -0.25, 0.062],
    ],
    C.paleRockDark,
  );
  // A seam breaking out at the foot of the cliff.
  for (const [x, z, r, lean] of [
    [-0.31, 0.04, 0.03, -0.3],
    [-0.27, 0.06, 0.022, 0.25],
    [-0.34, 0.07, 0.018, -0.6],
  ] as const) {
    k.shard(r, r * 4.2, x, 0, z, C.silverOre, 0.06, [lean * 0.4, 0.1]);
  }

  // The shaft: a stone collar round a black hole.
  const [sx, sz] = [0.19, -0.02];
  k.box(0.2, 0.012, 0.2, sx, 0.074, sz, C.black);
  for (const side of [-1, 1]) {
    k.box(0.27, 0.1, 0.05, sx, 0, sz + side * 0.11, C.quoin);
    k.box(0.05, 0.1, 0.17, sx + side * 0.11, 0, sz, C.quoin);
  }
  // The windlass over it, and the bucket coming up full.
  for (const side of [-1, 1]) {
    k.box(0.03, 0.27, 0.03, sx + side * 0.12, 0, sz, C.wood);
  }
  const drum = new THREE.CylinderGeometry(0.034, 0.034, 0.21, 9);
  drum.rotateZ(Math.PI / 2);
  drum.translate(sx, 0.255, sz);
  k.add(drum, C.thatchCut, new THREE.Vector3(1, 0, 0));
  k.beam([sx + 0.14, 0.255, sz], [sx + 0.14, 0.19, sz + 0.05], 0.016, C.iron);
  k.beam(
    [sx - 0.02, 0.24, sz + 0.03],
    [sx - 0.02, 0.17, sz + 0.03],
    0.007,
    C.straw,
  );
  k.cyl(0.042, 0.034, 0.062, sx - 0.02, 0.108, sz + 0.03, C.woodLight, 9);
  k.rock(0.032, sx - 0.02, 0.173, sz + 0.03, 0.6, C.silverOre);
  // The well house: four posts and two tiers of grey tile to a point.
  for (const ex of [-1, 1]) {
    for (const ez of [-1, 1]) {
      k.box(0.032, 0.4, 0.032, sx + ex * 0.135, 0, sz + ez * 0.14, C.darkWood);
    }
  }
  for (const ez of [-1, 1]) {
    k.box(0.3, 0.03, 0.026, sx, 0.355, sz + ez * 0.14, C.darkWood);
  }
  noren(k, sx, 0.385, sz + 0.162, 0.19);
  const tiles = {
    color: C.tile,
    trim: C.charcoal,
    tip: C.quoin,
    x: sx,
    z: sz,
  } as const;
  roof(k, {
    ...tiles,
    w: 0.43,
    d: 0.43,
    y: 0.4,
    rise: 0.13,
    ridge: 0,
    lift: 0.05,
  });
  k.box(0.15, 0.1, 0.15, sx, 0.49, sz, C.plaster);
  for (const ex of [-1, 1]) {
    for (const ez of [-1, 1]) {
      k.box(
        0.022,
        0.1,
        0.022,
        sx + ex * 0.075,
        0.49,
        sz + ez * 0.075,
        C.darkWood,
      );
    }
  }
  roof(k, {
    ...tiles,
    w: 0.29,
    d: 0.29,
    y: 0.585,
    rise: 0.18,
    ridge: 0,
    lift: 0.045,
    cap: 'team',
  });

  k.yard('drape', () => {
    litter(k, -0.02, 0.2, 0.34, 0.22, 34, C.paleRock);
  });
  // The washing troughs, stepping down from the shaft.
  k.yard('foot', () => {
    const troughs: [number, number, number][] = [
      // x, z, height of the water
      [0.385, 0.18, 0.14],
      [0.395, 0.3, 0.095],
      [0.385, 0.42, 0.05],
    ];
    for (const [x, z, y] of troughs) {
      const along: Vec3 = [0, 0, 1];
      k.box(0.13, 0.014, 0.12, x, y - 0.03, z, C.wood, 0, along);
      for (const side of [-1, 1]) {
        const wall = x + side * 0.063;
        k.box(0.018, 0.05, 0.12, wall, y - 0.03, z, C.woodLight, 0, along);
        const end = z + side * 0.056;
        k.box(0.126, 0.044, 0.012, x, y - 0.03, end, C.wood, 0, [1, 0, 0]);
      }
      k.box(0.108, 0.006, 0.1, x, y - 0.002, z, C.water);
      for (const side of [-1, 1]) {
        k.box(0.022, y - 0.025, 0.022, x + side * 0.055, 0, z, C.darkWood);
      }
    }
    for (const [, z, y] of troughs.slice(1)) {
      k.beam(
        [0.39, y + 0.055, z - 0.068],
        [0.39, y + 0.012, z - 0.045],
        0.03,
        C.waterLight,
      );
    }
    k.box(0.12, 0.008, 0.05, 0.385, 0.004, 0.47, C.water);
  });
  // The bright bars, laid out on a bench.
  k.yard('foot', () => {
    for (const x of [-0.44, -0.31]) {
      k.box(0.022, 0.058, 0.09, x, 0, 0.43, C.darkWood);
    }
    k.box(0.18, 0.02, 0.12, -0.375, 0.058, 0.43, C.darkWood, 0, [1, 0, 0]);
    ingots(k, -0.375, 0.078, 0.43, C.silverBar);
  });
  k.mark(GROUND_ANCHOR, 0, 0, 0.3);
}

/**
 * The gold mine: a round ochre hill with the metal running through it, a
 * red lacquer gate under gilt shingles at its mouth, and a wheel that
 * lifts water to the sluice.
 */
function goldMine(k: Kit): void {
  const domes: [number, number, number, number, number, number][] = [
    // x, y, z, radius, squash, color
    [-0.18, 0.13, -0.22, 0.23, 1.15, C.ochre],
    [0.09, 0.1, -0.27, 0.19, 1.05, C.ochreDark],
    [-0.33, 0.07, -0.01, 0.12, 0.95, C.ochreDark],
    [-0.04, 0.33, -0.26, 0.15, 0.95, C.ochreDark],
    [-0.33, 0.1, -0.27, 0.14, 1.1, C.ochre],
    [0.09, 0.07, -0.08, 0.12, 0.9, C.ochre],
    [0.29, 0.07, -0.29, 0.14, 0.9, C.ochre],
  ];
  const veined = new Set([0, 2, 3, 4, 5]);
  for (const [i, [x, y, z, r, squash, color]] of domes.entries()) {
    const stone = k.rock(r * 0.88, x, y, z, squash, color);
    if (veined.has(i)) oreVeins(k, stone, C.goldOre, i === 0 ? 5 : 2, 1.15);
  }
  k.rock(0.11, -0.2, 0.37, -0.24, 0.35, C.moss);
  rubble(
    k,
    [
      [-0.42, 0.13, 0.058],
      [0.04, 0.05, 0.05],
      [-0.4, -0.14, 0.07],
      [0.42, -0.18, 0.06],
    ],
    C.ochreDark,
  );

  // The gate over the mouth: red pillars, two crossbeams, gilt above.
  const gx = -0.15;
  k.box(0.19, 0.25, 0.1, gx, 0, 0.045, C.black);
  for (const side of [-1, 1]) {
    const x = gx + side * 0.13;
    k.cyl(0.042, 0.048, 0.03, x, 0, 0.12, C.stone, 10);
    k.cyl(0.03, 0.034, 0.34, x, 0.025, 0.12, C.vermilion, 10);
    k.cyl(0.036, 0.036, 0.025, x, 0.08, 0.12, C.gold, 10);
    // A paper lantern either side of the way in.
    k.beam([x, 0.27, 0.12], [x + side * 0.055, 0.27, 0.17], 0.012, C.darkWood);
    k.cyl(0.026, 0.026, 0.06, x + side * 0.055, 0.19, 0.17, C.shoji, 8);
    for (const y of [0.185, 0.25]) {
      k.cyl(0.018, 0.018, 0.012, x + side * 0.055, y, 0.17, C.black, 8);
    }
  }
  k.box(0.32, 0.036, 0.046, gx, 0.265, 0.12, C.vermilion);
  k.box(0.38, 0.052, 0.062, gx, 0.35, 0.12, C.vermilion);
  k.box(0.07, 0.055, 0.016, gx, 0.299, 0.155, C.gold);
  noren(k, gx, 0.262, 0.15, 0.17);
  roof(k, {
    w: 0.46,
    d: 0.22,
    y: 0.41,
    rise: 0.13,
    ridge: 0.11,
    x: gx,
    z: 0.1,
    lift: 0.055,
    color: C.shingleGold,
    tip: C.gold,
    cap: 'team',
  });
  // Gilt finials standing on the ridge.
  for (const side of [-1, 1]) {
    k.tube(
      [
        [gx + side * 0.13, 0.57, 0.1],
        [gx + side * 0.175, 0.62, 0.1],
        [gx + side * 0.145, 0.67, 0.1],
      ],
      i => [0.028, 0.018, 0.004][i]!,
      C.gold,
      6,
    );
  }

  // The wheel and the flume that feeds it: the water comes off the hill,
  // over the top of the wheel and on down to the sluice.
  const [wx, wy, wz] = [0.28, 0.21, 0.04];
  const R = 0.165;
  const SPOKES = 8;
  k.turned(wx, wz, Math.PI / 2, () => {
    for (const z of [wz - 0.035, wz + 0.035]) {
      for (let i = 0; i < SPOKES; i++) {
        const a = (i / SPOKES) * Math.PI * 2;
        const b = ((i + 1) / SPOKES) * Math.PI * 2;
        const rim = (t: number): Vec3 => [
          wx + Math.cos(t) * R,
          wy + Math.sin(t) * R,
          z,
        ];
        k.beam(rim(a), rim(b), 0.024, C.wood);
        k.beam([wx, wy, z], rim(a), 0.016, C.darkWood);
      }
    }
    for (let i = 0; i < SPOKES * 2; i++) {
      const a = (i / (SPOKES * 2)) * Math.PI * 2;
      const paddle = new THREE.BoxGeometry(0.048, 0.012, 0.085);
      paddle.rotateZ(a);
      paddle.translate(wx + Math.cos(a) * R, wy + Math.sin(a) * R, wz);
      k.add(paddle, C.woodLight);
    }
    const axle = new THREE.CylinderGeometry(0.028, 0.028, 0.15, 8);
    axle.rotateX(Math.PI / 2);
    axle.translate(wx, wy, wz);
    k.add(axle, C.gold);
    for (const z of [wz - 0.068, wz + 0.068]) {
      for (const side of [-1, 1]) {
        k.beam([wx + side * 0.085, 0, z], [wx, wy, z], 0.024, C.darkWood);
      }
    }
  });
  k.box(0.15, 0.012, 0.34, wx, 0.002, wz, C.water);
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    const r = 0.022 + hash2(i, 51) * 0.012;
    const z = wz + Math.sin(a) * 0.175;
    k.rock(r, wx + Math.cos(a) * 0.09, r * 0.5, z, 0.7, C.stoneDark);
  }
  const spring: Vec3 = [wx - 0.04, 0.52, -0.31];
  const spout: Vec3 = [wx, 0.43, -0.09];
  const raised = (p: Vec3, dy: number): Vec3 => [p[0], p[1] + dy, p[2]];
  k.beam(spring, spout, 0.05, C.woodLight);
  k.beam(raised(spring, 0.027), raised(spout, 0.027), 0.026, C.waterLight);
  k.beam(raised(spout, 0.022), [wx, wy + R, wz - 0.02], 0.026, C.waterLight);
  // The post it rests on, just behind the wheel.
  k.box(0.024, 0.445, 0.024, wx - 0.011, 0, -0.16, C.darkWood);

  k.yard('drape', () => {
    litter(k, -0.1, 0.27, 0.28, 0.17, 24, C.ochre);
    k.box(0.1, 0.006, 0.08, 0.3, 0.012, 0.23, C.water);
  });
  // The long sluice, its bars catching what is heavy.
  k.yard('foot', () => {
    const top: Vec3 = [0.3, 0.115, 0.235];
    const foot: Vec3 = [0.38, 0.035, 0.455];
    const along = (t: number, dx = 0, dy = 0): Vec3 => [
      top[0] + (foot[0] - top[0]) * t + dx,
      top[1] + (foot[1] - top[1]) * t + dy,
      top[2] + (foot[2] - top[2]) * t,
    ];
    for (const dx of [-0.058, 0.058]) {
      k.beam(along(0, dx, 0.018), along(1, dx, 0.018), 0.022, C.wood);
    }
    k.beam(along(0), along(1), 0.014, C.woodLight);
    for (const dx of [-0.032, 0, 0.032]) {
      k.beam(along(0, dx, 0.003), along(1, dx, 0.003), 0.026, C.waterLight);
    }
    for (let i = 1; i < 6; i++) {
      k.beam(
        along(i / 6, -0.05, 0.016),
        along(i / 6, 0.05, 0.016),
        0.014,
        C.darkWood,
      );
      k.box(
        0.018,
        0.012,
        0.014,
        ...along(i / 6 - 0.04, ((i % 3) - 1) * 0.026, 0.014),
        C.goldOre,
      );
    }
    for (const t of [0.1, 0.9]) {
      const [x, y, z] = along(t);
      k.box(0.1, 0.022, 0.026, x, y - 0.03, z, C.darkWood);
      k.box(0.022, Math.max(0.01, y - 0.03), 0.022, x, 0, z, C.darkWood);
    }
  });
  // The strongbox, lid back, heaped.
  k.yard('foot', () => {
    const [x, z] = [-0.39, 0.43];
    k.box(0.15, 0.075, 0.1, x, 0, z, C.lacquer, 0, [1, 0, 0]);
    for (const dx of [-0.055, 0.055]) {
      k.box(0.022, 0.082, 0.108, x + dx, 0, z, C.gold);
    }
    k.beam([x, 0.075, z - 0.055], [x, 0.165, z - 0.085], 0.02, C.lacquer);
    k.box(0.15, 0.095, 0.018, x, 0.07, z - 0.072, C.lacquer, 0, [1, 0, 0]);
    for (const [dx, dy, dz, r] of [
      [-0.035, 0.08, 0, 0.032],
      [0.03, 0.08, 0.01, 0.034],
      [0, 0.1, -0.012, 0.03],
    ] as const) {
      k.rock(r, x + dx, dy, z + dz, 0.75, C.goldOre);
    }
    ingots(k, -0.24, 0, 0.448, C.goldOre);
  });
  k.mark(GROUND_ANCHOR, 0, 0, 0.3);
}

/**
 * The village well. The crank and its grip sit where sceneSync stands the
 * serf who draws from it, high enough that his arm (TARGET_HEIGHT) reaches
 * the handle the whole way round.
 */
function well(k: Kit): void {
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    k.box(
      0.14,
      0.2,
      0.08,
      Math.cos(a) * 0.23,
      0,
      Math.sin(a) * 0.23,
      i % 2 ? C.stone : C.stoneDark,
      -a + Math.PI / 2,
    );
  }
  k.cyl(0.2, 0.2, 0.01, 0, 0.12, 0, C.water, 14);
  for (const side of [-1, 1]) {
    k.box(0.07, 0.95, 0.07, side * 0.32, 0, 0, C.darkWood);
  }
  roof(k, {w: 0.94, d: 0.74, y: 0.92, rise: 0.24, ridge: 0.22, cap: 'team'});
  k.flush();
  const part = (geo: THREE.BufferGeometry): THREE.Mesh => {
    const grain = new THREE.Vector3(0, 1, 0);
    const m = new THREE.Mesh(
      paint(geo, C.woodLight, Surface.timber, grain),
      solidMaterial,
    );
    m.castShadow = true;
    return m;
  };
  const crank = new THREE.Group();
  crank.name = 'wellCrank';
  const axle = part(new THREE.CylinderGeometry(0.037, 0.037, 0.84, 8));
  axle.rotation.z = Math.PI / 2;
  crank.add(axle);
  const arm = part(new THREE.BoxGeometry(0.065, 0.16, 0.048));
  arm.position.set(0.39, -0.067, 0);
  crank.add(arm);
  const grip = part(new THREE.CylinderGeometry(0.029, 0.029, 0.16, 6));
  grip.name = 'wellGrip';
  grip.rotation.z = Math.PI / 2;
  grip.position.set(0.465, -0.12, 0);
  crank.add(grip);
  crank.position.set(0, 0.63, 0);
  k.group.add(crank);
}

// The paddy's walk: harvest lanes between the rows of rice, authored into
// the model as marks buildingSync reads.
const ROWS_FRONT = [-0.04, 0.12, 0.28];
const ROWS_BACK = [-0.22, -0.38];
const MOW_LANES = [0.36, 0.2, 0.04, -0.12];
const MOW_TURN_X = 0.38;
const PAD_TOP = 0.02;

/** One transplanted clump: a fan of blades with heavy ears nodding over. */
/** A tuft of rice: ripe, with its heavy ears, or the young green one that
 * stands inside it, a size smaller all round. */
function riceClump(
  k: Kit,
  x: number,
  z: number,
  n: number,
  young = false,
): void {
  const size = young ? 0.78 : 1;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + hash2(n, 3) * 6;
    const reach = (0.022 + hash2(n, i + 7) * 0.016) * size;
    const h = (0.065 + hash2(n, i + 13) * 0.03) * size;
    const tip: Vec3 = [
      x + Math.cos(a) * reach,
      PAD_TOP + h,
      z + Math.sin(a) * reach,
    ];
    k.beam([x, PAD_TOP, z], tip, 0.009, C.rice);
    if (i % 2 === 0 && !young) {
      k.beam(
        tip,
        [
          tip[0] + Math.cos(a) * 0.022,
          tip[1] - 0.018,
          tip[2] + Math.sin(a) * 0.022,
        ],
        0.016,
        C.riceGold,
      );
    }
  }
}

/**
 * The rice paddy: flooded beds of standing rice between earthen bunds the
 * farmer walks, with the drying rack and the field hut at the back.
 */
function ricePaddy(k: Kit): void {
  k.box(0.99, PAD_TOP * 0.6, 0.99, 0, 0, 0, C.mud);
  const bed = (x0: number, x1: number, z: number): void => {
    const w = x1 - x0 + 0.05;
    const cx = (x0 + x1) / 2;
    // The sheet of water, with a pale streak of sky lying on it.
    k.box(w, 0.006, 0.112, cx, PAD_TOP * 0.6, z, C.water);
    k.box(
      w * 0.55,
      0.002,
      0.012,
      cx - w * 0.1,
      PAD_TOP * 0.6 + 0.006,
      z + 0.034,
      C.waterLight,
    );
    const count = Math.round((x1 - x0) / 0.082);
    for (let i = 0; i <= count; i++) {
      const n = Math.round((z + 1) * 100) * 31 + i;
      tufts.push([
        x0 + ((x1 - x0) * i) / count,
        z + (hash2(n, 37) - 0.5) * 0.02,
        n,
      ]);
    }
  };
  /** Where each tuft of rice stands, and the number it is drawn from. */
  const tufts: [number, number, number][] = [];
  for (const z of ROWS_FRONT) bed(-0.33, 0.33, z);
  for (const z of ROWS_BACK) bed(-0.03, 0.33, z);
  // The bunds: raised earth between the beds, grassed along the top.
  for (const z of MOW_LANES) {
    k.box(0.9, 0.018, 0.045, 0, 0, z, C.soil);
  }
  k.box(0.42, 0.018, 0.045, 0.18, 0, -0.3, C.soil);
  for (const side of [-1, 1]) {
    k.box(0.07, 0.026, 0.99, side * 0.455, 0, 0, C.soil);
  }
  k.box(0.99, 0.026, 0.05, 0, 0, -0.47, C.soil);
  for (const x of [-0.46, -0.24, 0.24, 0.46]) {
    k.box(0.07, 0.026, 0.04, x, 0, 0.47, C.soil);
  }
  const plot = k.flush();
  if (plot) plot.userData[GROUND_FIT] = 'drape';
  // The crop, apart from the plot so that the seasons can sink it into the
  // water and bring it up again (buildingSync#cropFrame).
  for (const [name, young] of [
    [CROP_WHEAT, false],
    [CROP_SHOOTS, true],
  ] as const) {
    for (const [x, z, n] of tufts) riceClump(k, x, z, n, young);
    const crop = k.flush(name)!;
    crop.userData[GROUND_FIT] = 'drape';
    crop.geometry.computeBoundingBox();
    // How far down is gone: to the top of its tallest blade.
    crop.userData.rise = crop.geometry.boundingBox!.max.y;
  }

  // The field hut.
  hall(k, {
    w: 0.28,
    d: 0.22,
    h: 0.15,
    x: -0.28,
    z: -0.33,
    wall: C.woodLight,
    doors: [0],
  });
  roof(k, {
    w: 0.44,
    d: 0.34,
    y: 0.22,
    rise: 0.19,
    ridge: 0.1,
    x: -0.28,
    z: -0.33,
    thatch: true,
    cap: 'team',
  });
  // Sheaves drying on the rack along the east bund.
  for (const z of [-0.4, -0.18, 0.04]) {
    k.box(0.022, 0.17, 0.022, 0.46, 0, z, C.darkWood);
  }
  k.beam([0.46, 0.155, -0.42], [0.46, 0.155, 0.06], 0.018, C.wood);
  for (let i = 0; i < 9; i++) {
    const z = -0.39 + i * 0.052;
    k.cyl(0.012, 0.032, 0.085, 0.46, 0.075, z, C.riceGold, 6);
  }
  nobori(k, -0.47, 0.42, 0.36);
  k.flush();
  k.mark(GROUND_ANCHOR, -0.28, 0, -0.22);
  k.mark('mowGate', 0, PAD_TOP, 0.5);
  let i = 0;
  for (const [li, z] of MOW_LANES.entries()) {
    const xs =
      li % 2 === 0 ? [-MOW_TURN_X, MOW_TURN_X] : [MOW_TURN_X, -MOW_TURN_X];
    for (const x of xs) k.mark(`mowPath${i++}`, x, PAD_TOP, z);
  }
}

// --- The workshops ------------------------------------------------------
//
// Four trades that must not be taken for one another: a steep-gabled mill
// on its wheel, a low L of an eating house, a tall white brewing
// storehouse, and a smithy under a crooked chimney.

/** The rice mill: a steep-thatched mill house on stilts, a loft hoist out
 * of its gable, and a wheel fed by a flume. */
function riceMill(k: Kit): void {
  const [x, z] = [-0.21, -0.15];
  k.box(0.4, 0.075, 0.42, x, 0, z, C.black);
  for (const sx of [-1, 0, 1]) {
    for (const sz of [-1, 1]) {
      k.cyl(0.022, 0.027, 0.095, x + sx * 0.2, 0, z + sz * 0.21, C.darkWood, 7);
    }
  }
  k.box(0.46, 0.028, 0.48, x, 0.085, z, C.wood, 0, [1, 0, 0]);
  k.box(0.36, 0.19, 0.4, x, 0.11, z, C.boards, 0, [0, 1, 0]);
  gableRoof(k, {
    w: 0.52,
    d: 0.5,
    y: 0.23,
    rise: 0.5,
    x,
    z,
    thatch: true,
    cap: 'team',
    wall: C.boards,
  });
  const front = z + 0.215;
  k.box(0.14, 0.2, 0.016, x, 0.11, front, C.black);
  noren(k, x, 0.305, front + 0.016, 0.15);
  lattice(k, x, 0.4, front + 0.012, 0.11, 0.085);
  // The hoist: a beam out under the peak, its rope on a bale on the deck.
  k.beam([x, 0.585, front - 0.02], [x, 0.585, front + 0.14], 0.03, C.wood);
  k.beam([x, 0.5, front], [x, 0.58, front + 0.09], 0.018, C.darkWood);
  const hook = front + 0.11;
  k.beam([x, 0.575, hook], [x, 0.19, hook], 0.009, C.thatchCut);
  bale(k, x, 0.111, hook, 0.15);
  // The loading deck and its steps.
  k.box(0.46, 0.024, 0.17, x, 0.087, 0.14, C.woodLight, 0, [1, 0, 0]);
  for (const dx of [-0.21, 0, 0.21]) {
    k.box(0.03, 0.09, 0.03, x + dx, 0, 0.205, C.darkWood);
  }
  stairs(k, -0.31, 0.22, 0.11, 0.14);
  bale(k, -0.04, 0.111, 0.12, 0.05);
  bale(k, -0.04, 0.111, 0.19, 0.05);
  bale(k, -0.04, 0.186, 0.155, 0.05);
  // The mortar and the long mallet that hulls by hand.
  k.cyl(0.062, 0.05, 0.1, 0.02, 0, 0.37, C.wood, 10);
  k.cyl(0.05, 0.05, 0.006, 0.02, 0.1, 0.37, C.thatchCut, 10);
  k.beam([0.045, 0.1, 0.37], [0.14, 0.23, 0.42], 0.018, C.woodLight);
  k.box(0.045, 0.045, 0.09, 0.04, 0.085, 0.37, C.darkWood, 0.5);

  // The race, banked with stone. The water runs from the back to the
  // front, and the wheel stands along it.
  const WX = 0.275;
  k.box(0.18, 0.016, 0.8, WX, 0, -0.04, C.water);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 9; i++) {
      const r = 0.032 + hash2(i, side + 3) * 0.016;
      k.rock(r, WX + side * 0.12, r * 0.5, -0.4 + i * 0.092, 0.7, C.stone);
    }
  }
  // The flume that pours onto the top of the wheel, on its two trestles.
  const high: Vec3 = [WX, 0.6, -0.43];
  const spout: Vec3 = [WX, 0.52, -0.15];
  const lifted = (p: Vec3, dx: number, dy: number): Vec3 => [
    p[0] + dx,
    p[1] + dy,
    p[2],
  ];
  k.beam(high, spout, 0.07, C.wood);
  for (const dx of [-0.043, 0.043]) {
    k.beam(lifted(high, dx, 0.04), lifted(spout, dx, 0.04), 0.018, C.woodLight);
  }
  k.beam(lifted(high, 0, 0.038), lifted(spout, 0, 0.038), 0.048, C.waterLight);
  k.beam(lifted(spout, 0, 0.032), [WX, 0.462, -0.045], 0.04, C.waterLight);
  for (const pz of [-0.4, -0.27]) {
    // Up into the flume's underside, so it rests on them.
    const t = (pz - high[2]) / (spout[2] - high[2]);
    const y = high[1] + (spout[1] - high[1]) * t - 0.04;
    for (const dx of [-0.07, 0.07]) {
      k.beam([WX + dx, 0, pz], [WX + dx * 0.55, y, pz], 0.024, C.darkWood);
    }
    k.beam([WX - 0.05, y, pz], [WX + 0.05, y, pz], 0.024, C.darkWood);
  }
  // The axle, from the mill wall through the hub to its outer bearing.
  k.beam([-0.04, 0.25, 0], [0.39, 0.25, 0], 0.032, C.darkWood);
  k.box(0.036, 0.275, 0.05, 0.39, 0, 0, C.darkWood);
  k.flush();

  // The wheel, hub-centred in its own x/y plane so it spins about z, and
  // turned a quarter so that plane runs along the race.
  const wheel = new Kit();
  const R = 0.19;
  const SPOKES = 10;
  const rim = (i: number, r: number, at: number): Vec3 => {
    const a = (i / SPOKES) * Math.PI * 2;
    return [Math.cos(a) * r, Math.sin(a) * r, at];
  };
  for (const at of [-0.04, 0.04]) {
    for (let i = 0; i < SPOKES; i++) {
      wheel.beam(rim(i, R, at), rim(i + 1, R, at), 0.028, C.wood);
      wheel.beam([0, 0, at], rim(i, R, at), 0.018, C.darkWood);
    }
  }
  for (let i = 0; i < SPOKES; i++) {
    const a = (i / SPOKES) * Math.PI * 2;
    const paddle = new THREE.BoxGeometry(0.06, 0.016, 0.115);
    paddle.rotateZ(a);
    paddle.translate(...rim(i, R, 0));
    wheel.add(paddle, C.woodLight);
  }
  const hub = new THREE.CylinderGeometry(0.04, 0.04, 0.13, 8);
  hub.rotateX(Math.PI / 2);
  wheel.add(hub, C.darkWood);
  wheel.flush();
  wheel.group.name = 'millFan';
  const bearing = new THREE.Group();
  bearing.position.set(WX, 0.25, 0);
  // A turning +z of the wheel is then +x of the building: its top runs the
  // way the water does.
  bearing.rotation.y = Math.PI / 2;
  bearing.add(wheel.group);
  k.group.add(bearing);
}

/** A red paper lantern hung by its cord from (x, y, z). */
function chochin(k: Kit, x: number, y: number, z: number): void {
  k.box(0.006, 0.025, 0.006, x, y - 0.025, z, C.black);
  const paper = new THREE.SphereGeometry(0.028, 9, 6);
  paper.scale(1, 1.15, 1);
  paper.translate(x, y - 0.058, z);
  k.add(paper, C.paperRed);
  for (const at of [-0.092, -0.029]) {
    k.cyl(0.017, 0.017, 0.008, x, y + at, z, C.black, 8);
  }
}

/** A great paper umbrella over the benches, in the owner's colour. */
function parasol(k: Kit, x: number, z: number, h: number, r: number): void {
  k.cyl(0.009, 0.011, h, x, 0, z, C.darkWood, 6);
  const shade = new THREE.CylinderGeometry(0.012, r, 0.075, 16, 1, true);
  shade.translate(x, h - 0.03, z);
  k.addTeam(shade);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    k.beam(
      [x, h + 0.012, z],
      [x + Math.cos(a) * r, h - 0.065, z + Math.sin(a) * r],
      0.007,
      C.darkWood,
    );
  }
  k.cyl(0.004, 0.02, 0.035, x, h, z, C.gold, 8);
}

/** The bento kitchen: a low L of an eating house round a plank terrace,
 * hung with red lanterns, with its stove in the open. */
function kitchen(k: Kit): void {
  const DECK = 0.072;
  k.box(0.9, 0.05, 0.62, 0, 0, -0.11, C.black);
  k.box(0.92, 0.024, 0.64, 0, DECK - 0.024, -0.11, C.woodLight, 0, [0, 0, 1]);
  for (let i = 0; i <= 6; i++) {
    k.box(0.032, 0.056, 0.032, -0.44 + i * 0.1467, 0, 0.19, C.darkWood);
  }
  // The long back wing, open across its front to serve from.
  hall(k, {w: 0.72, d: 0.2, h: 0.23, x: 0.02, y: DECK, z: -0.29});
  const face = -0.185;
  k.box(0.34, 0.13, 0.02, 0.12, DECK + 0.11, face + 0.004, C.black);
  k.box(0.38, 0.022, 0.07, 0.12, DECK + 0.1, face + 0.03, C.ridgeWood);
  noren(k, 0.12, DECK + 0.265, face + 0.035, 0.3);
  // Bento boxes stacked on the counter.
  for (const [bx, tiers] of [
    [0.01, 3],
    [0.09, 2],
    [0.2, 4],
  ] as const) {
    for (let i = 0; i < tiers; i++) {
      const y = DECK + 0.122 + i * 0.022;
      k.box(0.05, 0.018, 0.042, bx, y, face + 0.035, C.lacquer);
      k.box(0.052, 0.004, 0.044, bx, y + 0.018, face + 0.035, C.black);
    }
  }
  // The short wing running forward on the left.
  hall(k, {
    w: 0.2,
    d: 0.3,
    h: 0.23,
    x: -0.29,
    y: DECK,
    z: -0.04,
    windows: [0],
  });
  const tiles = {color: C.shingleRed, trim: C.lacquer, tip: C.gold} as const;
  roof(k, {
    ...tiles,
    w: 0.828,
    d: 0.34,
    y: 0.39,
    rise: 0.19,
    ridge: 0.27,
    x: 0.02,
    z: -0.28,
    cap: 'team',
  });
  k.turned(-0.29, -0.04, Math.PI / 2, () =>
    roof(k, {
      ...tiles,
      w: 0.48,
      d: 0.32,
      y: 0.37,
      rise: 0.16,
      ridge: 0.14,
      x: -0.29,
      z: -0.04,
      cap: 'team',
    }),
  );
  for (let i = 0; i < 5; i++) {
    chochin(k, -0.08 + i * 0.1, 0.378, -0.12);
  }
  chochin(k, -0.38, 0.358, 0.19);
  chochin(k, -0.2, 0.358, 0.19);
  railing(
    k,
    [
      [-0.445, 0.195, -0.16, 0.195],
      [-0.445, 0.14, -0.445, 0.195],
    ],
    DECK,
    0.085,
    C.lacquer,
  );
  stairs(k, -0.04, 0.21, DECK, 0.2);

  // The clay stove, its two pots, and the chimney behind it.
  k.box(0.2, 0.11, 0.13, 0.3, DECK, -0.04, C.clay);
  for (const px of [0.25, 0.355]) {
    k.box(0.05, 0.045, 0.014, px, DECK + 0.02, 0.028, C.black);
    k.box(0.03, 0.022, 0.018, px, DECK + 0.022, 0.029, C.flame);
    k.cyl(0.047, 0.038, 0.055, px, DECK + 0.11, -0.04, C.iron, 10);
    k.cyl(0.05, 0.05, 0.014, px, DECK + 0.165, -0.04, C.woodLight, 10);
    k.box(0.07, 0.016, 0.016, px, DECK + 0.179, -0.04, C.darkWood);
  }
  k.box(0.08, 0.6, 0.08, 0.43, DECK, -0.12, C.plasterShade);
  k.box(0.095, 0.03, 0.095, 0.43, DECK + 0.6, -0.12, C.stoneDark);
  for (const dx of [-0.028, 0.028]) {
    k.box(0.018, 0.04, 0.018, 0.43 + dx, DECK + 0.63, -0.12, C.stoneDark);
  }
  k.box(0.1, 0.018, 0.1, 0.43, DECK + 0.67, -0.12, C.charcoal);
  k.mark('smokeFlue', 0.43, DECK + 0.71, -0.12);
  cask(k, 0.39, DECK, 0.12, 0.045);
  bale(k, 0.19, DECK, 0.14, 0.2);

  // Guests' benches under the great umbrella.
  k.yard('foot', () => {
    parasol(k, 0.32, 0.335, 0.4, 0.16);
    for (const [bx, bz] of [
      [0.22, 0.36],
      [0.36, 0.44],
    ] as const) {
      k.box(0.13, 0.016, 0.075, bx, 0.062, bz, C.vermilion);
      for (const side of [-1, 1]) {
        k.box(0.016, 0.062, 0.062, bx + side * 0.05, 0, bz, C.darkWood);
      }
    }
    k.box(0.04, 0.03, 0.035, 0.22, 0.078, 0.36, C.lacquer);
  });
  k.mark(GROUND_ANCHOR, 0, 0, 0.2);
}

/** A vat as tall as a brewer, bound in rope, the mash working in it. */
function vat(k: Kit, x: number, z: number, r: number, h: number): void {
  k.cyl(r, r * 0.86, h, x, 0, z, C.woodLight, 14);
  for (const at of [0.12, 0.2, 0.52, 0.86]) {
    const wide = r * (0.875 + at * 0.14);
    k.cyl(wide + 0.006, wide + 0.004, 0.02, x, h * at, z, C.thatchDark, 14);
  }
  k.cyl(r * 1.04, r * 1.04, 0.016, x, h - 0.006, z, C.darkWood, 14);
  k.cyl(r * 0.9, r * 0.9, 0.006, x, h + 0.007, z, C.limewash, 14);
}

/** The sake brewery: a tall white storehouse with a lattice-tiled skirt, a
 * low press house beside it, and the great vats out in the yard. */
function sakeBrewery(k: Kit): void {
  const [x, z] = [-0.2, -0.22];
  const tiles = {color: C.tile, trim: C.charcoal} as const;
  k.box(0.46, 0.05, 0.42, x, 0, z, C.stoneDark);
  k.box(0.42, 0.52, 0.38, x, 0.05, z, C.limewash);
  // The namako skirt: dark tiles, their joints raised in white lattice.
  k.box(0.432, 0.19, 0.392, x, 0.05, z, C.tile);
  const front = z + 0.196;
  for (let i = 0; i < 5; i++) {
    const a = x - 0.215 + i * 0.086;
    k.beam([a, 0.055, front], [a + 0.086, 0.235, front], 0.012, C.limewash);
    k.beam([a + 0.086, 0.055, front], [a, 0.235, front], 0.012, C.limewash);
  }
  const side = x - 0.217;
  for (let i = 0; i < 4; i++) {
    const a = z - 0.196 + i * 0.098;
    k.beam([side, 0.055, a], [side, 0.235, a + 0.098], 0.012, C.limewash);
    k.beam([side, 0.055, a + 0.098], [side, 0.235, a], 0.012, C.limewash);
  }
  // The deep-set loft window and its bars.
  k.box(0.14, 0.095, 0.02, x, 0.43, front - 0.004, C.plasterShade);
  k.box(0.105, 0.065, 0.02, x, 0.445, front, C.black);
  for (const dx of [-0.026, 0, 0.026]) {
    k.box(0.008, 0.065, 0.008, x + dx, 0.445, front + 0.012, C.iron);
  }
  gableRoof(k, {
    ...tiles,
    w: 0.54,
    d: 0.455,
    y: 0.56,
    rise: 0.23,
    x,
    z,
    cap: 'team',
    wall: C.limewash,
  });
  // The door under its own little roof, and the cedar ball over it.
  k.box(0.17, 0.2, 0.02, x, 0.05, front + 0.006, C.black);
  noren(k, x, 0.245, front + 0.025, 0.18);
  const eave = (lift: number): Vec3[][] =>
    [x - 0.17, x + 0.17].map((ex): Vec3[] => [
      [ex, 0.355 + lift, front],
      [ex, 0.295 + lift, front + 0.11],
    ]);
  const laid = (i: number, j: number): [number, number] => [
    i * 0.34,
    (1 - j) * 0.125,
  ];
  k.skin(eave(0), laid, C.tile);
  k.skin(eave(-0.018), laid, C.darkWood);
  k.beam(
    [x - 0.173, 0.292, front + 0.112],
    [x + 0.173, 0.292, front + 0.112],
    0.022,
    C.charcoal,
  );
  for (const dx of [-0.155, 0.155]) {
    k.beam([x + dx, 0.25, front], [x + dx, 0.292, front + 0.09], 0.018, C.wood);
  }
  k.box(0.007, 0.04, 0.007, x + 0.125, 0.255, front + 0.095, C.black);
  const ball = new THREE.IcosahedronGeometry(0.056, 2);
  ball.translate(x + 0.125, 0.205, front + 0.095);
  k.add(ball, C.cedar);

  // The press house, ridge across.
  hall(k, {
    w: 0.34,
    d: 0.28,
    h: 0.24,
    x: 0.23,
    z: -0.28,
    wall: C.woodLight,
    windows: [-0.06, 0.08],
  });
  k.turned(0.23, -0.28, Math.PI / 2, () =>
    gableRoof(k, {
      ...tiles,
      w: 0.38,
      d: 0.42,
      y: 0.3,
      rise: 0.17,
      x: 0.23,
      z: -0.28,
      cap: 'team',
      wall: C.boards,
    }),
  );

  // The great vats, a ladder to the biggest and the paddle left in it.
  vat(k, 0.27, 0.09, 0.135, 0.27);
  k.beam([0.31, 0.26, 0.1], [0.39, 0.48, 0.0], 0.018, C.woodLight);
  for (const dx of [-0.04, 0.04]) {
    k.beam([0.17 + dx, 0, 0.31], [0.215 + dx, 0.33, 0.185], 0.018, C.darkWood);
  }
  for (let i = 1; i < 6; i++) {
    const t = i / 6;
    const [ly, lz] = [0.33 * t, 0.31 - 0.125 * t];
    k.beam(
      [0.13 + 0.045 * t, ly, lz],
      [0.21 + 0.045 * t, ly, lz],
      0.013,
      C.wood,
    );
  }
  k.yard('foot', () => {
    vat(k, 0.385, 0.35, 0.085, 0.15);
  });
  // Straw-wrapped casks stacked for the cart, each with the house's mark.
  k.yard('foot', () => {
    const stack: [number, number][] = [
      [-0.4, 0],
      [-0.28, 0],
      [-0.16, 0],
      [-0.34, 0.116],
      [-0.22, 0.116],
      [-0.28, 0.232],
    ];
    for (const [cx, cy] of stack) {
      cask(k, cx, cy, 0.29, 0.058);
      k.box(0.05, 0.05, 0.01, cx, cy + 0.03, 0.347, 'team');
      k.box(0.022, 0.022, 0.012, cx, cy + 0.044, 0.348, C.limewash);
    }
  });
  k.mark(GROUND_ANCHOR, 0, 0, 0.15);
}

/** A finished blade standing point up, its grip at (x, y, z). */
function sword(k: Kit, x: number, y: number, z: number): void {
  k.box(0.018, 0.055, 0.014, x, y, z, C.black);
  k.box(0.034, 0.01, 0.026, x, y + 0.055, z, C.gold);
  k.beam([x, y + 0.064, z], [x + 0.006, y + 0.16, z], 0.012, C.steel);
  k.beam([x + 0.006, y + 0.157, z], [x + 0.016, y + 0.19, z], 0.009, C.steel);
}

/** The swordsmith: an open smithy under a steep charred gable, with a
 * crooked stone chimney that stands far above it. */
function forge(k: Kit): void {
  const [x, z] = [-0.12, -0.18];
  k.box(0.6, 0.055, 0.46, x, 0, z, C.stoneDark);
  k.box(0.56, 0.012, 0.42, x, 0.055, z, C.mud);
  const FLOOR = 0.066;
  // Boarded at the back and one side, open to the front and the yard.
  k.box(0.52, 0.31, 0.025, x, FLOOR, z - 0.19, C.boards, 0, [0, 1, 0]);
  k.box(0.025, 0.31, 0.38, x - 0.25, FLOOR, z, C.boards, 0, [0, 1, 0]);
  k.box(0.025, 0.12, 0.38, x + 0.25, FLOOR, z, C.boards, 0, [0, 1, 0]);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      k.box(
        0.048,
        0.32,
        0.048,
        x + sx * 0.25,
        FLOOR,
        z + sz * 0.19,
        C.darkWood,
      );
    }
    k.beam(
      [x + sx * 0.25, 0.28, z + 0.19],
      [x + sx * 0.16, 0.375, z + 0.19],
      0.024,
      C.wood,
    );
  }
  k.box(0.58, 0.045, 0.045, x, 0.37, z + 0.19, C.wood);
  gableRoof(k, {
    w: 0.66,
    d: 0.5,
    y: 0.39,
    rise: 0.28,
    x,
    z,
    color: C.shingleCharred,
    trim: C.darkWood,
    cap: 'team',
    wall: C.boards,
  });
  // Crossed gable timbers, and the smith's crest below them.
  const gable = z + 0.255;
  for (const side of [-1, 1]) {
    k.beam(
      [x + side * 0.065, 0.615, gable],
      [x - side * 0.09, 0.8, gable],
      0.026,
      C.ridgeWood,
    );
  }
  const crest = new THREE.CylinderGeometry(0.062, 0.062, 0.014, 14);
  crest.rotateX(Math.PI / 2);
  crest.translate(x, 0.51, z + 0.235);
  k.addTeam(crest);
  k.box(0.012, 0.075, 0.012, x, 0.473, z + 0.246, C.steel, 0, [0, 1, 0]);
  k.box(0.055, 0.012, 0.012, x, 0.493, z + 0.247, C.gold);

  // The hearth, its fire and the hood that draws it.
  const [hx, hz] = [x - 0.1, z + 0.14];
  k.box(0.2, 0.12, 0.15, hx, FLOOR, hz, C.clay);
  k.box(0.15, 0.025, 0.1, hx, FLOOR + 0.112, hz, C.flame);
  for (const [dx, h] of [
    [-0.045, 0.07],
    [0.005, 0.115],
    [0.05, 0.08],
  ] as const) {
    k.cyl(0.002, 0.028, h, hx + dx, FLOOR + 0.135, hz, C.flame, 5);
    k.cyl(
      0.001,
      0.013,
      h * 0.6,
      hx + dx,
      FLOOR + 0.135,
      hz + 0.022,
      C.goldOre,
      4,
    );
  }
  // Its glow thrown up the boards behind.
  k.box(0.2, 0.12, 0.008, hx, FLOOR, z - 0.172, C.flame);
  k.cyl(0.04, 0.12, 0.14, hx, 0.35, hz - 0.05, C.plasterShade, 8);
  // The box bellows.
  k.box(0.1, 0.09, 0.14, x + 0.1, FLOOR, hz - 0.01, C.woodLight, 0, [0, 0, 1]);
  k.beam(
    [x + 0.05, FLOOR + 0.05, hz - 0.01],
    [hx + 0.09, FLOOR + 0.07, hz],
    0.024,
    C.iron,
  );
  k.box(0.02, 0.02, 0.09, x + 0.1, FLOOR + 0.035, hz + 0.1, C.darkWood);

  // The chimney: courses of stone, no two sitting square.
  const courses: [number, number, number, number, number][] = [
    // width, height, x, z, turn
    [0.18, 0.24, 0.31, -0.28, 0.08],
    [0.145, 0.21, 0.328, -0.285, -0.16],
    [0.122, 0.2, 0.308, -0.278, 0.22],
    [0.105, 0.17, 0.335, -0.28, -0.06],
  ];
  let rise = 0;
  for (const [i, [w, h, cx, cz, turn]] of courses.entries()) {
    k.box(w, h, w, cx, rise, cz, i % 2 ? C.stoneDark : C.stone, turn);
    rise += h;
    k.box(w + 0.022, 0.022, w + 0.022, cx, rise - 0.012, cz, C.rockDark, turn);
  }
  k.cyl(0.05, 0.062, 0.07, 0.335, rise + 0.01, -0.28, C.clay, 8);
  k.cyl(0.062, 0.062, 0.018, 0.335, rise + 0.075, -0.28, C.charcoal, 8);
  k.mark('smokeFlue', 0.335, rise + 0.12, -0.28);
  // Iron flues elbowing out through the roof.
  for (const [pz, top] of [
    [z - 0.08, 0.76],
    [z + 0.09, 0.69],
  ] as const) {
    k.tube(
      [
        [x - 0.18, 0.47, pz],
        [x - 0.27, 0.53, pz],
        [x - 0.285, 0.6, pz],
        [x - 0.285, top, pz],
      ],
      () => 0.027,
      C.iron,
      8,
    );
    k.cyl(0.012, 0.05, 0.038, x - 0.285, top + 0.008, pz, C.charcoal, 8);
  }

  // The anvil on its stump, with the work still red on it.
  const [ax, az] = [-0.08, 0.2];
  k.cyl(0.05, 0.062, 0.08, ax, 0, az, C.wood, 9);
  k.box(0.07, 0.03, 0.05, ax, 0.08, az, C.iron);
  k.box(0.14, 0.034, 0.062, ax, 0.11, az, C.iron);
  const horn = new THREE.ConeGeometry(0.026, 0.075, 6);
  horn.rotateZ(-Math.PI / 2);
  horn.translate(ax + 0.105, 0.13, az);
  k.add(horn, C.iron);
  k.beam(
    [ax - 0.09, 0.152, az],
    [ax + 0.05, 0.152, az + 0.012],
    0.014,
    C.flame,
  );
  k.beam(
    [ax + 0.07, 0.01, az + 0.05],
    [ax + 0.12, 0.15, az],
    0.014,
    C.woodLight,
  );
  k.box(0.06, 0.032, 0.032, ax + 0.12, 0.14, az, C.iron);

  // The grindstone under a plank hood against the chimney.
  const wet = new THREE.CylinderGeometry(0.085, 0.085, 0.045, 16);
  wet.rotateZ(Math.PI / 2);
  wet.translate(0.34, 0.12, -0.02);
  k.add(wet, C.quoin);
  k.beam([0.29, 0.12, -0.02], [0.4, 0.12, -0.02], 0.018, C.iron);
  for (const gx of [0.295, 0.39]) {
    for (const dz of [-0.07, 0.07]) {
      k.beam([gx, 0, -0.02 + dz], [gx, 0.125, -0.02], 0.022, C.darkWood);
    }
  }
  k.box(0.13, 0.03, 0.09, 0.34, 0, -0.02, C.darkWood);
  k.box(0.1, 0.006, 0.062, 0.34, 0.03, -0.02, C.water);
  const hood = (lift: number): Vec3[][] =>
    [0.22, 0.46].map((hx2): Vec3[] => [
      [hx2, 0.34 + lift, -0.19],
      [hx2, 0.27 + lift, 0.09],
    ]);
  const planked = (i: number, j: number): [number, number] => [
    i * 0.24,
    (1 - j) * 0.29,
  ];
  k.skin(hood(0), planked, C.boards);
  k.skin(hood(-0.018), planked, C.darkWood);
  k.beam([0.218, 0.268, 0.092], [0.462, 0.268, 0.092], 0.022, C.wood);
  for (const hx2 of [0.235, 0.445]) {
    k.box(0.024, 0.28, 0.024, hx2, 0, 0.075, C.darkWood);
  }
  // Charcoal for the hearth, tied in straw.
  for (const [cx, cz] of [
    [0.42, -0.14],
    [0.41, -0.4],
  ] as const) {
    k.cyl(0.044, 0.052, 0.1, cx, 0, cz, C.straw, 9);
    k.rock(0.038, cx, 0.11, cz, 0.6, C.charcoal);
  }

  k.yard('foot', () => {
    // The quench trough.
    k.box(0.22, 0.07, 0.1, 0.24, 0, 0.36, C.darkWood, 0, [1, 0, 0]);
    k.box(0.19, 0.008, 0.072, 0.24, 0.067, 0.36, C.water);
    for (const dx of [-0.08, 0.08]) {
      k.box(0.018, 0.078, 0.108, 0.24 + dx, 0, 0.36, C.iron);
    }
  });
  // Finished blades in the rack.
  k.yard('foot', () => {
    for (const px of [-0.455, -0.225]) {
      k.box(0.024, 0.19, 0.04, px, 0, 0.3, C.darkWood);
    }
    for (const y of [0.035, 0.14]) {
      k.beam([-0.46, y, 0.3], [-0.22, y, 0.3], 0.02, C.wood);
    }
    for (let i = 0; i < 5; i++) sword(k, -0.42 + i * 0.04, 0.04, 0.318);
  });
  k.mark(GROUND_ANCHOR, 0, 0, 0.15);
}

/** The fisher's stilt hut with its net frame and drying catch. */
function fisherHut(k: Kit): void {
  hall(k, {
    w: 0.46,
    d: 0.38,
    h: 0.26,
    x: 0.03,
    y: 0.02,
    z: 0,
    wall: C.woodLight,
    doors: [0],
  });
  roof(k, {
    w: 0.68,
    d: 0.58,
    y: 0.34,
    rise: 0.27,
    ridge: 0.14,
    x: 0.03,
    z: -0.01,
    thatch: true,
    cap: 'team',
  });
  noren(k, 0.03, 0.28, 0.2, 0.2);
  k.box(0.57, 0.024, 0.4, 0.03, 0.012, -0.012, C.woodLight, 0, [0, 0, 1]);
  railing(
    k,
    [
      [-0.24, -0.2, -0.24, 0.175],
      [0.3, -0.2, 0.3, 0.175],
    ],
    0.036,
    0.086,
  );
  // The net, hung to dry.
  for (const x of [-0.46, -0.26]) {
    k.box(0.022, 0.32, 0.022, x, 0, -0.04, C.darkWood);
  }
  k.beam([-0.46, 0.31, -0.04], [-0.26, 0.31, -0.04], 0.018, C.wood);
  for (let i = 0; i <= 5; i++) {
    const x = -0.45 + i * 0.036;
    k.beam([x, 0.3, -0.04], [x, 0.08, -0.04], 0.005, C.plasterShade);
  }
  for (let i = 0; i < 5; i++) {
    const y = 0.1 + i * 0.045;
    k.beam([-0.45, y, -0.04], [-0.27, y, -0.04], 0.005, C.plasterShade);
  }
  // A beached skiff.
  k.box(0.1, 0.07, 0.34, 0.39, 0.01, -0.12, C.wood, 0.2);
  k.box(0.06, 0.012, 0.28, 0.39, 0.08, -0.12, C.black, 0.2);
  cask(k, -0.32, 0, 0.22, 0.045);
}

/** The temple: a three-storey pagoda behind a vermilion torii. */
function temple(k: Kit): void {
  k.box(0.7, 0.08, 0.62, 0, 0, -0.1, C.stone);
  railing(
    k,
    [
      [-0.335, 0.19, -0.11, 0.19],
      [0.11, 0.19, 0.335, 0.19],
      [-0.335, -0.39, -0.335, 0.19],
      [0.335, -0.39, 0.335, 0.19],
      [-0.335, -0.39, 0.335, -0.39],
    ],
    0.08,
    0.07,
    C.lacquer,
  );
  stairs(k, 0, 0.21, 0.08, 0.2);
  let y = 0.08;
  const tiers: [number, number, number][] = [
    // wall width, wall height, eave width
    [0.42, 0.26, 0.78],
    [0.31, 0.16, 0.64],
    [0.22, 0.15, 0.5],
  ];
  for (const [i, [w, h, eave]] of tiers.entries()) {
    hall(k, {
      w,
      d: w * 0.9,
      h,
      y,
      z: -0.1,
      wall: C.lacquer,
      doors: i === 0 ? [0] : [],
      windows: i === 0 ? [] : [-0.05, 0.05],
    });
    y += h + 0.05;
    roof(k, {
      w: eave,
      d: eave * 0.9,
      y,
      rise: 0.13,
      ridge: 0,
      z: -0.1,
      lift: 0.075,
      color: C.shingleGold,
      cap: i === 2 ? 'team' : undefined,
      tip: C.gold,
    });
    y += 0.075;
  }
  // The finial: a bronze mast ringed with discs.
  k.cyl(0.008, 0.012, 0.26, 0, y + 0.05, -0.1, C.gold, 6);
  for (let i = 0; i < 5; i++) {
    k.cyl(
      0.03 - i * 0.003,
      0.03 - i * 0.003,
      0.012,
      0,
      y + 0.09 + i * 0.036,
      -0.1,
      C.gold,
      8,
    );
  }
  noren(k, 0, 0.3, 0.115, 0.2);
  // The torii.
  for (const side of [-1, 1]) {
    k.cyl(0.022, 0.026, 0.38, side * 0.17, 0, 0.42, C.lacquer, 8);
  }
  k.box(0.4, 0.028, 0.032, 0, 0.29, 0.42, C.lacquer);
  k.tube(
    [-0.27, -0.14, 0, 0.14, 0.27].map((x): Vec3 => [
      x,
      0.392 + x * x * 0.62,
      0.42,
    ]),
    () => 0.026,
    C.darkWood,
  );
  k.box(0.06, 0.05, 0.022, 0, 0.318, 0.435, 'team');
  toro(k, -0.38, 0.3);
  toro(k, 0.38, 0.3);
  // A garden of mossy stones to either side.
  for (const [x, z, r] of [
    [-0.43, -0.26, 0.07],
    [-0.4, -0.14, 0.045],
    [0.42, -0.24, 0.06],
    [0.44, -0.36, 0.045],
  ] as const) {
    k.rock(r, x, r * 0.5, z, 0.7, C.rock);
    k.rock(r * 0.6, x, r * 0.92, z, 0.35, C.moss);
  }
}

/** The dojo: a long training hall, weapon rack and straw cutting posts. */
function dojo(k: Kit): void {
  k.box(0.9, 0.06, 0.56, 0, 0, -0.14, C.stone);
  hall(k, {
    w: 0.74,
    d: 0.4,
    h: 0.31,
    y: 0.06,
    z: -0.18,
    doors: [-0.095, 0.095],
    windows: [-0.27, 0.27],
  });
  k.box(0.82, 0.025, 0.18, 0, 0.09, 0.07, C.woodLight);
  for (const px of [-0.38, -0.18, 0.18, 0.38]) {
    k.box(0.03, 0.33, 0.03, px, 0.1, 0.13, C.darkWood);
  }
  roof(k, {
    w: 0.99,
    d: 0.7,
    y: 0.44,
    rise: 0.3,
    ridge: 0.3,
    z: -0.14,
    lift: 0.08,
    cap: 'team',
  });
  railing(
    k,
    [
      [-0.4, 0.152, -0.2, 0.152],
      [0.2, 0.152, 0.4, 0.152],
      [-0.4, -0.01, -0.4, 0.152],
      [0.4, -0.01, 0.4, 0.152],
    ],
    0.115,
    0.075,
  );
  // A raked sand floor for sparring, and the gate before it.
  k.box(0.3, 0.012, 0.18, 0, 0, 0.32, C.sand);
  for (const z of [0.23, 0.41]) {
    k.beam([-0.16, 0.016, z], [0.16, 0.016, z], 0.022, C.darkWood);
  }
  for (const side of [-1, 1]) {
    k.beam(
      [side * 0.16, 0.016, 0.23],
      [side * 0.16, 0.016, 0.41],
      0.022,
      C.darkWood,
    );
    k.cyl(0.019, 0.023, 0.35, side * 0.135, 0, 0.475, C.ridgeWood, 8);
  }
  k.box(0.33, 0.026, 0.026, 0, 0.27, 0.475, C.wood);
  k.tube(
    [-0.23, -0.12, 0, 0.12, 0.23].map((x): Vec3 => [
      x,
      0.355 + x * x * 0.85,
      0.475,
    ]),
    i => 0.027 - Math.abs(i - 2) * 0.002,
    C.ridgeWood,
  );
  k.box(0.07, 0.055, 0.02, 0, 0.293, 0.49, 'team');
  // The name board and the curtain under it.
  k.box(0.2, 0.08, 0.022, 0, 0.45, 0.19, C.black);
  k.box(0.14, 0.035, 0.026, 0, 0.472, 0.19, C.gold);
  noren(k, 0, 0.39, 0.15, 0.32);
  // Straw makiwara posts out in the yard.
  for (const x of [0.2, 0.36]) {
    k.cyl(0.016, 0.02, 0.07, x, 0, 0.37, C.darkWood, 6);
    k.cyl(0.035, 0.035, 0.14, x, 0.07, 0.37, C.straw, 9);
    k.cyl(0.039, 0.039, 0.014, x, 0.16, 0.37, C.vermilion, 9);
  }
  // The spear rack.
  for (const x of [-0.42, -0.2]) {
    k.box(0.022, 0.15, 0.022, x, 0, 0.37, C.darkWood);
  }
  k.beam([-0.43, 0.14, 0.37], [-0.19, 0.14, 0.37], 0.016, C.wood);
  for (let i = 0; i < 4; i++) {
    const x = -0.39 + i * 0.055;
    k.beam([x, 0, 0.4], [x, 0.34, 0.35], 0.012, C.wood);
    k.beam([x, 0.34, 0.35], [x, 0.4, 0.342], 0.018, C.steel);
  }
  nobori(k, -0.49, 0.24, 0.58);
  nobori(k, 0.38, 0.24, 0.58);
  trainingWindows(k, [
    {x: -0.27, y: 0.25, z: 0.045, w: 0.11, h: 0.09},
    {x: -0.095, y: 0.22, z: 0.045, w: 0.14, h: 0.18},
    {x: 0.095, y: 0.22, z: 0.045, w: 0.14, h: 0.18},
    {x: 0.27, y: 0.25, z: 0.045, w: 0.11, h: 0.09},
  ]);
}

/** The kyudo range: a roofed shooting floor facing banked targets. */
function kyudoRange(k: Kit): void {
  hall(k, {
    w: 0.62,
    d: 0.24,
    h: 0.27,
    x: -0.12,
    z: -0.34,
    doors: [0],
    windows: [-0.2, 0.2],
  });
  roof(k, {
    w: 0.82,
    d: 0.44,
    y: 0.34,
    rise: 0.22,
    ridge: 0.25,
    x: -0.12,
    z: -0.32,
    cap: 'team',
  });
  noren(k, -0.12, 0.28, -0.195, 0.22);
  // The drum tower.
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      k.box(
        0.035,
        0.48,
        0.035,
        0.34 + sx * 0.09,
        0,
        -0.3 + sz * 0.09,
        C.darkWood,
      );
    }
  }
  k.box(0.24, 0.035, 0.24, 0.34, 0.44, -0.3, C.wood);
  k.cyl(0.07, 0.07, 0.1, 0.34, 0.5, -0.3, C.vermilion, 12);
  roof(k, {
    w: 0.34,
    d: 0.34,
    y: 0.7,
    rise: 0.16,
    ridge: 0,
    x: 0.34,
    z: -0.3,
    cap: 'team',
  });
  for (const sx of [-1, 1]) {
    k.box(
      0.025,
      0.24,
      0.025,
      0.34 + sx * 0.09,
      0.48,
      -0.3 + sx * 0.09,
      C.darkWood,
    );
  }
  nobori(k, 0.38, -0.02, 0.5);
  k.flush();
  // The lane and its targets lie on the ground and follow it.
  k.box(0.86, 0.008, 0.58, -0.04, 0, 0.16, C.sand);
  for (const x of [-0.32, -0.02, 0.28]) {
    k.box(0.22, 0.17, 0.08, x, 0, 0.4, C.thatch);
    k.box(0.24, 0.025, 0.1, x, 0.17, 0.4, C.thatchDark);
    for (const [r, color, out] of [
      [0.068, C.shoji, 0],
      [0.045, C.black, 0.004],
      [0.022, C.shoji, 0.008],
      [0.008, C.vermilion, 0.012],
    ] as const) {
      const ring = new THREE.CylinderGeometry(r, r, 0.01, 14);
      ring.rotateX(Math.PI / 2);
      ring.translate(x, 0.095, 0.354 - out);
      k.add(ring, color);
    }
  }
  for (const x of [-0.46, 0.43]) {
    k.box(0.02, 0.08, 0.58, x, 0, 0.16, C.darkWood);
  }
  const yard = k.flush('rangeYard');
  if (yard) yard.userData[GROUND_FIT] = 'drape';
  trainingWindows(k, [
    {x: -0.32, y: 0.2, z: -0.208, w: 0.11, h: 0.08},
    {x: -0.12, y: 0.17, z: -0.195, w: 0.14, h: 0.16},
    {x: 0.08, y: 0.2, z: -0.208, w: 0.11, h: 0.08},
  ]);
  k.mark(GROUND_ANCHOR, 0.34, 0, -0.15);
}

/** Deck height of the yagura, which the watch stands on. */
export const YAGURA_DECK = 1.26;

/** The yagura: an open timber watchtower, roofless over the archers. */
function yagura(k: Kit): void {
  k.box(0.74, 0.07, 0.74, 0, 0, 0, C.stoneDark);
  const foot = 0.33;
  const head = 0.27;
  const at = (y: number): number =>
    foot - ((foot - head) * y) / (YAGURA_DECK - 0.05);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      k.beam(
        [sx * foot, 0.05, sz * foot],
        [sx * head, YAGURA_DECK - 0.05, sz * head],
        0.07,
        C.darkWood,
      );
    }
  }
  for (const [y0, y1] of [
    [0.1, 0.5],
    [0.5, 0.9],
  ] as const) {
    for (const side of [-1, 1]) {
      const a = at(y0);
      const b = at(y1);
      k.beam([-a, y0, side * a], [b, y1, side * b], 0.032, C.wood);
      k.beam([a, y0, side * a], [-b, y1, side * b], 0.032, C.wood);
      k.beam([side * a, y0, -a], [side * b, y1, b], 0.032, C.wood);
      k.beam([side * a, y0, a], [side * b, y1, -b], 0.032, C.wood);
      k.box(b * 2 + 0.05, 0.04, 0.04, 0, y1, side * b, C.darkWood);
      k.box(0.04, 0.04, b * 2 + 0.05, side * b, y1, 0, C.darkWood);
    }
  }
  k.box(0.72, 0.06, 0.72, 0, YAGURA_DECK - 0.06, 0, C.woodLight);
  // A low rail, knee high on a man, hung with the owner's shields.
  for (const side of [-1, 1]) {
    k.box(0.72, 0.03, 0.03, 0, YAGURA_DECK + 0.08, side * 0.35, C.darkWood);
    k.box(0.03, 0.03, 0.72, side * 0.35, YAGURA_DECK + 0.08, 0, C.darkWood);
    for (const x of [-0.2, 0, 0.2]) {
      k.box(0.14, 0.11, 0.022, x, YAGURA_DECK - 0.04, side * 0.372, 'team');
      k.box(0.022, 0.11, 0.14, side * 0.372, YAGURA_DECK - 0.04, x, 'team');
    }
    for (const sz of [-1, 1]) {
      k.box(0.04, 0.12, 0.04, side * 0.35, YAGURA_DECK, sz * 0.35, C.darkWood);
    }
  }
  // A shingled skirt round the platform, hanging out past its edge.
  const sides = [
    (a: number, out: number, y: number): Vec3 => [a, y, out],
    (a: number, out: number, y: number): Vec3 => [-a, y, -out],
    (a: number, out: number, y: number): Vec3 => [out, y, -a],
    (a: number, out: number, y: number): Vec3 => [-out, y, a],
  ];
  const drop = [
    [0.362, YAGURA_DECK - 0.055],
    [0.425, YAGURA_DECK - 0.115],
    [0.475, YAGURA_DECK - 0.15],
  ] as const;
  const across = [-1, -0.66, -0.33, 0, 0.33, 0.66, 1];
  for (const side of sides) {
    const rows = (sink: number): Vec3[][] =>
      across.map(u =>
        drop.map(([out, y], j) =>
          side(u * out, out, y - sink + Math.abs(u) ** 3 * 0.022 * j),
        ),
      );
    k.skin(rows(0), (i, j) => [across[i]! * 0.45, -j * 0.08], C.shingle);
    k.skin(rows(0.022), (i, j) => [across[i]! * 0.45, j * 0.08], C.darkWood);
    k.tube(
      rows(0.008).map(row => row[2]!),
      () => 0.012,
      C.ridgeWood,
      5,
    );
    k.tube(
      [
        side(0.36, 0.36, drop[0][1]),
        side(0.475, 0.475, drop[2][1] + 0.045),
        side(0.51, 0.51, drop[2][1] + 0.115),
      ],
      i => [0.02, 0.016, 0.003][i]!,
      C.ridgeWood,
      6,
    );
  }
  // A lintel on two posts behind the watch, with a lantern at each end.
  for (const x of [-0.3, 0.3]) {
    k.box(0.036, 0.47, 0.036, x, YAGURA_DECK, -0.332, C.darkWood);
  }
  k.box(0.66, 0.026, 0.026, 0, YAGURA_DECK + 0.38, -0.332, C.wood);
  k.tube(
    [-0.45, -0.23, 0, 0.23, 0.45].map((x): Vec3 => [
      x,
      YAGURA_DECK + 0.47 + x * x * 0.36,
      -0.332,
    ]),
    i => 0.028 - Math.abs(i - 2) * 0.002,
    C.ridgeWood,
  );
  for (const x of [-0.39, 0.39]) {
    const y = YAGURA_DECK + 0.4;
    k.beam([x, y + 0.05, -0.332], [x, y + 0.12, -0.332], 0.008, C.black);
    k.box(0.05, 0.062, 0.05, x, y - 0.014, -0.332, lantern);
    k.box(0.064, 0.014, 0.064, x, y + 0.048, -0.332, C.darkWood);
    k.box(0.048, 0.012, 0.048, x, y - 0.026, -0.332, C.darkWood);
  }
  // The ladder.
  for (const x of [-0.07, 0.07]) {
    k.beam([x, 0, 0.47], [x, YAGURA_DECK - 0.04, 0.35], 0.025, C.wood);
  }
  for (let i = 1; i < 10; i++) {
    const t = i / 10;
    k.box(
      0.15,
      0.018,
      0.018,
      0,
      t * (YAGURA_DECK - 0.04),
      0.47 - t * 0.12,
      C.woodLight,
    );
  }
  nobori(k, -0.46, -0.4, 1.05);
}

const BUILDERS = new Map<BuildingTypeId, (k: Kit) => void>([
  [BuildingTypeId.storehouse, castle],
  [BuildingTypeId.banditCamp, banditCamp],
  [BuildingTypeId.house, house],
  [BuildingTypeId.woodcutter, woodcutter],
  [BuildingTypeId.quarry, quarry],
  [BuildingTypeId.ironMine, ironMine],
  [BuildingTypeId.silverMine, silverMine],
  [BuildingTypeId.goldMine, goldMine],
  [BuildingTypeId.well, well],
  [BuildingTypeId.wheatFarm, ricePaddy],
  [BuildingTypeId.mill, riceMill],
  [BuildingTypeId.bakery, kitchen],
  [BuildingTypeId.brewery, sakeBrewery],
  [BuildingTypeId.fishery, fisherHut],
  [BuildingTypeId.weaponsmith, forge],
  [BuildingTypeId.abbey, temple],
  [BuildingTypeId.barracks, dojo],
  [BuildingTypeId.archeryRange, kyudoRange],
  [BuildingTypeId.guardTower, yagura],
]);

/** The Japanese model for a building, or null for a type it does not draw. */
export function makeJapaneseBuilding(type: BuildingTypeId): THREE.Group | null {
  const build = BUILDERS.get(type);
  if (!build) return null;
  const k = new Kit();
  build(k);
  return k.finish();
}
