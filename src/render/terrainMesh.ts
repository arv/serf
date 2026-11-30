import * as THREE from 'three';
import type {Enum} from '../shared/enum.ts';
import {tileCount, tileIdx, tileX, tileY} from '../shared/grid';
import {hash2} from '../shared/math';
import * as BuildingTypeId from '../sim/defs/buildingTypeIdEnum.ts';
import {playMin, playMax, type MapView} from '../sim/map';
import * as Terrain from '../sim/terrainEnum.ts';
import * as TileResource from '../sim/tileResourceEnum.ts';
import {groundMaterial} from './groundTexture';
import type {HeightField} from './heightField';
import {meadowAt, meadowColor, soilAt} from './meadow';
import {vnoise} from './noise';
import {
  bankMoss,
  earthTrail,
  goldOre,
  ironOre,
  peakSnow,
  riverbed,
  rock,
  rockDark,
  silverOre,
  stoneRoad,
  trampledEarth,
  water,
} from './palette';
import {
  ROAD_HALF,
  TRAIL_HALF,
  newRibbonDist,
  ribbonDistances,
  ribbonStrength,
  ribbonWarpX,
  ribbonWarpZ,
  ribbonWidth,
} from './pathRibbon';

type BuildingTypeId = Enum<typeof BuildingTypeId>;

/**
 * Sub-tile vertices per tile edge: painting resolution beneath the grid. Set
 * by the narrowest thing painted here — a trail ribbon is about 0.6 tiles
 * wide with a soft edge, and below ~6 steps per tile its shoulders turn into
 * visible staircases.
 */
const SEG = 6;

// Tile paint classes (per-tile pass output, consumed by the vertex pass).
const CLASS_GRASS = 0;
const CLASS_WATER = 1;
const CLASS_ROCK = 2;

/**
 * Spoil: the ground an extraction post throws its waste onto.
 *
 * A quarry or a mine does not stop at its own footprint — rubble goes over
 * the side and the ground around the mouth takes the colour of what is
 * being dug. This is the same trick the deposits themselves use two dozen
 * lines down, and it is what makes a post read as continuous with its seam
 * rather than as a hut parked on grass. It also survives what the building
 * cannot: the mound is 2.5 tiles across on a 2-tile footprint, so from
 * anywhere but the mouth side the model hides its own yard — the ground
 * around it does not.
 *
 * 0 is no spoil; the rest index SPOIL_COL.
 */
export const Spoil = {None: 0, Stone: 1, Iron: 2, Silver: 3, Gold: 4} as const;
export type SpoilKind = (typeof Spoil)[keyof typeof Spoil];

/** Which posts spoil their ground, and in what. Everything absent from
 * here throws nothing. */
const SPOIL_OF: Partial<Record<BuildingTypeId, SpoilKind>> = {
  [BuildingTypeId.quarry]: Spoil.Stone,
  [BuildingTypeId.ironMine]: Spoil.Iron,
  [BuildingTypeId.silverMine]: Spoil.Silver,
  [BuildingTypeId.goldMine]: Spoil.Gold,
};

/**
 * The spoil a post throws, or None for a type that throws none — and for
 * no type at all, which is what the mirror hands back for a building id it
 * has no snapshot for. Exported so a caller can build the id lookup the
 * mesh takes without knowing the table's shape.
 *
 * Absent is checked rather than falsy: None is 0, so `||` would read the
 * same today, but only by the accident of where None sits in the enum.
 */
export function spoilOf(type: BuildingTypeId | undefined): SpoilKind {
  if (type === undefined) return Spoil.None;
  return SPOIL_OF[type] ?? Spoil.None;
}

/**
 * Resolves a building id (what map.buildingAt holds) to the spoil it
 * throws. The renderer's building mirror is the only thing that knows the
 * type behind an id, and the terrain has no business holding one, so the
 * caller passes this in. Absent — the map editor, which has no buildings —
 * and no ground is ever spoiled.
 */
export type SpoilLookup = (buildingId: number) => SpoilKind;

/**
 * Chunk edge, in tiles.
 *
 * The ground is one lattice of `play * SEG` quads a side — 663,552
 * triangles on the default valley, the largest single thing in the scene
 * by a wide margin — and as one mesh it was drawn whole on every frame,
 * however little of it the camera framed. Cut into chunks it culls like
 * anything else.
 *
 * This is a far better trade than the same cut in ScatterMesh, and for one
 * reason: the ground is a single material, so a chunk costs exactly one
 * draw call, where a chunk of scatter costs one per archetype standing in
 * it. That is what pays for chunks small enough to track the frame
 * closely. Swept with tools/perf/renderProbe.mjs on seed 7 of the default
 * valley, reading the main pass, which is the only one the ground is in
 * (it receives shadows and casts none):
 *
 *     edge   calls   main-pass triangles
 *     none     400   1,109,056   (one mesh for the whole lattice)
 *       32     406     961,608
 *       16     413     703,550
 *        8     437     620,586
 *
 * Sixteen is the knee, and by a wide margin: the step down to it buys
 * 258,000 triangles for seven draw calls, and the step past it buys 83,000
 * for twenty-four. Ten times the price for a fifth of the goods.
 *
 * The chunks share one set of vertex attributes and differ only in their
 * index, so nothing about the painting below changes: a vertex has the
 * same global number it always had, the colour buffer is still one buffer
 * uploaded in runs, and a boundary vertex is one vertex referenced by two
 * chunks rather than two vertices that could drift apart into a seam.
 */
export const TERRAIN_CHUNK_TILES = 16;

/**
 * The ground: one high-resolution mesh painted like a stylized RTS map.
 * Macro layer: per-tile classes (grass, water) sampled through a noise-warped
 * lookup so shorelines wander organically. Meso layer: meadow noise blends
 * lush -> olive -> sun-dried gold patches; banks darken into moss, ground
 * near buildings is trampled to earth. Trails and roads ride on top as
 * ribbons threaded between neighboring path tiles (see pathRibbon), not as
 * filled squares. Micro layer: painted grass and earth laid over it all,
 * blended by how bare each vertex is (groundTexture.ts).
 */
/** One square of the ground: a mesh indexing its own quads out of the
 * shared lattice, and the vertex block those quads span. */
interface TerrainChunk {
  mesh: THREE.Mesh;
  /** Vertex rows/columns the chunk covers, inclusive — its quads run to
   * one short of the last of each. */
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

export class TerrainMesh {
  readonly group = new THREE.Group();
  #chunks: TerrainChunk[] = [];
  #colorAttr: THREE.BufferAttribute;
  /** Per vertex: how bare, and how much of it is a natural earth patch. */
  #groundAttr: THREE.BufferAttribute;
  #soil: Float32Array;
  #geometry: THREE.PlaneGeometry;
  /** #geometry.attributes.position, memoized — see #paintVertex. */
  #pos?: THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
  #map: MapView;
  #heights: HeightField;
  #size: number;
  /** First playable row/column — the mesh covers the play square only;
   * the coarse margin mesh (marginMesh.ts) carries the scenery ring. */
  #p0: number;
  /** Sub-tile lattice edge: play side * SEG. */
  #grid: number;

  // Static per-vertex fields, computed once.
  #warpX: Float32Array;
  #warpZ: Float32Array;
  #pathWarpX: Float32Array;
  #pathWarpZ: Float32Array;
  #pathWidth: Float32Array;
  #meadow: Float32Array;
  #speck: Float32Array;
  #vertY: Float32Array;

  // Per-tile scratch, refilled on every repaint.
  #tileClass: Uint8Array;
  #tileEarth: Float32Array;
  #tileDeposit: Int8Array;
  #tileSpoil: Uint8Array;
  #tileSpoilAmt: Float32Array;
  #spoilAt: SpoilLookup;

  constructor(
    map: MapView,
    heights: HeightField,
    spoilAt: SpoilLookup = () => Spoil.None,
  ) {
    this.#map = map;
    this.#heights = heights;
    this.#spoilAt = spoilAt;
    const size = map.size;
    this.#size = size;
    const p0 = playMin(map);
    this.#p0 = p0;
    const play = map.play;
    this.#grid = play * SEG;
    this.#tileClass = new Uint8Array(tileCount(size));
    this.#tileEarth = new Float32Array(tileCount(size));
    this.#tileDeposit = new Int8Array(tileCount(size));
    this.#tileSpoil = new Uint8Array(tileCount(size));
    this.#tileSpoilAmt = new Float32Array(tileCount(size));
    this.#geometry = new THREE.PlaneGeometry(
      play,
      play,
      this.#grid,
      this.#grid,
    );
    this.#geometry.rotateX(-Math.PI / 2);
    this.#geometry.translate(p0 + play / 2, 0, p0 + play / 2);

    const pos = this.#geometry.attributes.position!;
    const count = pos.count;
    this.#colorAttr = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    this.#geometry.setAttribute('color', this.#colorAttr);
    this.#groundAttr = new THREE.BufferAttribute(
      new Float32Array(count * 2),
      2,
    );
    this.#geometry.setAttribute('aGround', this.#groundAttr);
    this.#soil = new Float32Array(count);

    this.#warpX = new Float32Array(count);
    this.#warpZ = new Float32Array(count);
    this.#pathWarpX = new Float32Array(count);
    this.#pathWarpZ = new Float32Array(count);
    this.#pathWidth = new Float32Array(count);
    this.#meadow = new Float32Array(count);
    this.#speck = new Float32Array(count);
    this.#vertY = new Float32Array(count);

    for (let v = 0; v < count; v++) {
      const x = pos.getX(v);
      const z = pos.getZ(v);
      const y = this.#heights.at(x, z);
      pos.setY(v, y);
      this.#vertY[v] = y;
      // Boundary warp: where class edges wander (shores, dirt).
      this.#warpX[v] = (vnoise(41, x, z, 2.1) - 0.5) * 1.1;
      this.#warpZ[v] = (vnoise(43, x, z, 2.1) - 0.5) * 1.1;
      // Paths get their own, much tighter wobble (shared with everything else
      // drawn along them) — cached here because a full repaint touches every
      // vertex and noise is the expensive part.
      this.#pathWarpX[v] = ribbonWarpX(x, z);
      this.#pathWarpZ[v] = ribbonWarpZ(x, z);
      this.#pathWidth[v] = ribbonWidth(x, z);
      this.#meadow[v] = meadowAt(x, z);
      this.#soil[v] = soilAt(x, z);
      this.#speck[v] = 0.92 + hash2(v, 977) * 0.16;
    }
    this.#geometry.computeVertexNormals();

    this.repaintAll();

    this.#buildChunks(groundMaterial());
  }

  /**
   * Cut the lattice into chunk meshes.
   *
   * Each one carries its own index and borrows every attribute from
   * #geometry, which from here on is the lattice's owner rather than
   * anything drawn: it holds the buffers the chunks point at, and it is
   * still what computeVertexNormals and the sculpting path work on.
   *
   * The indices are sliced out of the one PlaneGeometry built rather than
   * derived afresh. A quad's six indices sit at a known offset in that
   * array, and a row of quads is contiguous, so a chunk row is one copy —
   * and, more to the point, the winding is three's own rather than a
   * re-derivation of it that could come out inside-out.
   */
  #buildChunks(material: THREE.Material): void {
    const grid = this.#grid;
    const geometry = this.#geometry;
    const master = geometry.index!.array;
    // Match the master's index width rather than always taking the wider
    // of the two. three sizes its own by the vertex count, so a lattice
    // that fits in sixteen bits gets a Uint16 index — and handing the GPU
    // a Uint32 one there is twice the memory for nothing, and asks for
    // OES_element_index_uint on the WebGL1 path the renderer still
    // tolerates (see GameRenderer.gpuReady). Every valley the game ships
    // is wide enough to need Uint32 either way; a narrow one reached
    // through ?size= is not.
    const narrow = master instanceof Uint16Array;
    const step = TERRAIN_CHUNK_TILES * SEG;
    for (let r0 = 0; r0 < grid; r0 += step) {
      const r1 = Math.min(grid, r0 + step);
      for (let c0 = 0; c0 < grid; c0 += step) {
        const c1 = Math.min(grid, c0 + step);
        const total = (r1 - r0) * (c1 - c0) * 6;
        const index = narrow ? new Uint16Array(total) : new Uint32Array(total);
        let n = 0;
        for (let r = r0; r < r1; r++) {
          const from = (r * grid + c0) * 6;
          const to = (r * grid + c1) * 6;
          index.set(master.subarray(from, to), n);
          n += to - from;
        }
        const geo = new THREE.BufferGeometry();
        for (const name of ['position', 'normal', 'uv'] as const) {
          geo.setAttribute(name, geometry.attributes[name]!);
        }
        geo.setAttribute('color', this.#colorAttr);
        geo.setAttribute('aGround', this.#groundAttr);
        geo.setIndex(new THREE.BufferAttribute(index, 1));
        const mesh = new THREE.Mesh(geo, material);
        mesh.receiveShadow = true;
        const chunk: TerrainChunk = {mesh, r0, r1, c0, c1};
        this.#chunks.push(chunk);
        this.group.add(mesh);
      }
    }
    this.refreshBounds();
  }

  /**
   * Give every chunk the sphere and box culling tests it against.
   *
   * They have to be set rather than computed: three derives a geometry's
   * bounds from the whole position attribute and pays no attention to the
   * index, so every chunk would claim the whole valley and none of them
   * would ever be rejected — which is the entire point of the split. The
   * chunk's own vertex block gives the exact box instead.
   */
  #boundChunk(chunk: TerrainChunk): void {
    const row = this.#grid + 1;
    let lo = Infinity;
    let hi = -Infinity;
    for (let r = chunk.r0; r <= chunk.r1; r++) {
      const base = r * row;
      for (let c = chunk.c0; c <= chunk.c1; c++) {
        const y = this.#vertY[base + c]!;
        if (y < lo) lo = y;
        if (y > hi) hi = y;
      }
    }
    const x0 = this.#p0 + chunk.c0 / SEG;
    const x1 = this.#p0 + chunk.c1 / SEG;
    const z0 = this.#p0 + chunk.r0 / SEG;
    const z1 = this.#p0 + chunk.r1 / SEG;
    const geo = chunk.mesh.geometry;
    geo.boundingBox = new THREE.Box3(
      new THREE.Vector3(x0, lo, z0),
      new THREE.Vector3(x1, hi, z1),
    );
    geo.boundingSphere = new THREE.Sphere(
      new THREE.Vector3((x0 + x1) / 2, (lo + hi) / 2, (z0 + z1) / 2),
      Math.hypot((x1 - x0) / 2, (hi - lo) / 2, (z1 - z0) / 2),
    );
  }

  /** Recolor every vertex from current map state. */
  repaintAll(): void {
    // --- Per-tile pass: classify + trampled-earth mask ----------------------
    // One ring past the play square too: the warped boundary lookup samples
    // the first margin tiles, and they must carry real classes.
    const lo = Math.max(0, playMin(this.#map) - 2);
    const hi = Math.min(this.#size, playMax(this.#map) + 2);
    for (let y = lo; y < hi; y++) {
      for (let x = lo; x < hi; x++) this.#recomputeTile(x, y);
    }

    // --- Per-vertex pass -----------------------------------------------------
    const pos = this.#geometry.attributes.position!;
    for (let v = 0; v < pos.count; v++) this.#paintVertex(v);
    // A full range keeps any partial ranges queued earlier in the same frame
    // from downgrading this repaint to a partial upload (three merges ranges).
    for (const attr of [this.#colorAttr, this.#groundAttr]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, attr.array.length);
      attr.needsUpdate = true;
    }
  }

  /**
   * Recolor only around the given changed tiles. Per-tile fields are
   * recomputed in a SPOIL_REACH-tile ring — the furthest any per-tile field
   * carries a change outward, which used to be the trampled-earth feather's
   * one tile and is now the spoil throw's two; vertices are repainted one
   * tile wider again (that ring, the boundary warp of at most ±0.55 tiles,
   * and the ribbon a new path tile grows into its neighbors), and only the
   * touched spans of the color buffer are re-uploaded.
   */
  repaintTiles(tiles: readonly number[]): void {
    if (tiles.length === 0) return;

    const size = this.#size;
    const grid = this.#grid;
    const dirty = new Set<number>(tiles);
    const recompute = new Set<number>();
    const R = SPOIL_REACH;
    for (const t of dirty) {
      const tx = tileX(t, size);
      const ty = tileY(t, size);
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          const nx = tx + dx;
          const ny = ty + dy;
          if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
          recompute.add(tileIdx(nx, ny, size));
        }
      }
    }
    for (const i of recompute)
      this.#recomputeTile(tileX(i, size), tileY(i, size));

    // Vertices live on a (grid+1)^2 lattice, SEG per tile edge, row-major —
    // vertex (row, col) sits at world (p0 + col/SEG, p0 + row/SEG).
    const dirtyVerts = new Set<number>();
    for (const t of dirty) {
      const tx = tileX(t, size) - this.#p0;
      const ty = tileY(t, size) - this.#p0;
      const c0 = Math.max(0, (tx - R - 1) * SEG);
      const c1 = Math.min(grid, (tx + R + 2) * SEG);
      const r0 = Math.max(0, (ty - R - 1) * SEG);
      const r1 = Math.min(grid, (ty + R + 2) * SEG);
      for (let r = r0; r <= r1; r++) {
        const base = r * (grid + 1);
        for (let col = c0; col <= c1; col++) dirtyVerts.add(base + col);
      }
    }
    // A stroke entirely in the scenery margin reaches no play vertex at
    // all — and flagging needsUpdate with no ranges queued would re-upload
    // the whole color buffer for nothing.
    if (dirtyVerts.size === 0) return;
    for (const v of dirtyVerts) this.#paintVertex(v);

    this.#uploadRuns(this.#colorAttr, dirtyVerts);
    this.#uploadRuns(this.#groundAttr, dirtyVerts);
    this.#colorAttr.needsUpdate = true;
    this.#groundAttr.needsUpdate = true;
  }

  /**
   * Re-sample vertex heights around the given tiles (the HeightField reads
   * the live map.height, so mutate that first), refresh normals locally,
   * and repaint the same apron — repaintTiles plus elevation. This is the
   * map editor's sculpting path; the game itself never edits heights.
   *
   * Normals come from central differences on the vertex lattice rather
   * than computeVertexNormals: the full pass walks every triangle of a
   * ~590k-vertex mesh, far too slow per brush stamp, and for a smooth
   * heightfield the two estimates agree to well under a shading step.
   * Vertices just outside the apron keep their baked normals; their
   * difference stencils only read heights the edit left untouched, so no
   * seam forms at the boundary.
   */
  reheightTiles(tiles: readonly number[]): void {
    if (tiles.length === 0) return;

    const size = this.#size;
    const grid = this.#grid;
    const dirty = new Set<number>(tiles);
    // The editor's terrain brush moves class and height in one stroke, so
    // refresh the per-tile fields exactly like repaintTiles.
    const recompute = new Set<number>();
    for (const t of dirty) {
      const tx = tileX(t, size);
      const ty = tileY(t, size);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = tx + dx;
          const ny = ty + dy;
          if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
          recompute.add(tileIdx(nx, ny, size));
        }
      }
    }
    for (const i of recompute)
      this.#recomputeTile(tileX(i, size), tileY(i, size));

    // Same play-relative lattice walk as repaintTiles — a dirty margin
    // tile near the boundary still refreshes the play verts its bilinear
    // support reaches, and one fully outside contributes no verts at all.
    const dirtyVerts = new Set<number>();
    for (const t of dirty) {
      const tx = tileX(t, size) - this.#p0;
      const ty = tileY(t, size) - this.#p0;
      const c0 = Math.max(0, (tx - 2) * SEG);
      const c1 = Math.min(grid, (tx + 3) * SEG);
      const r0 = Math.max(0, (ty - 2) * SEG);
      const r1 = Math.min(grid, (ty + 3) * SEG);
      for (let r = r0; r <= r1; r++) {
        const base = r * (grid + 1);
        for (let col = c0; col <= c1; col++) dirtyVerts.add(base + col);
      }
    }
    if (dirtyVerts.size === 0) return;

    const pos = this.#geometry.attributes.position!;
    for (const v of dirtyVerts) {
      const y = this.#heights.at(pos.getX(v), pos.getZ(v));
      pos.setY(v, y);
      this.#vertY[v] = y;
    }

    // Lattice spacing is 1/SEG world units; slopes read off #vertY, which
    // is already fresh for every dirty vertex and still correct beyond.
    const normalAttr = this.#geometry.attributes.normal!;
    const row = grid + 1;
    for (const v of dirtyVerts) {
      const r = (v / row) | 0;
      const c = v % row;
      const cl = Math.max(0, c - 1);
      const cr = Math.min(grid, c + 1);
      const ru = Math.max(0, r - 1);
      const rd = Math.min(grid, r + 1);
      const dydx =
        ((this.#vertY[r * row + cr]! - this.#vertY[r * row + cl]!) * SEG) /
        (cr - cl);
      const dydz =
        ((this.#vertY[rd * row + c]! - this.#vertY[ru * row + c]!) * SEG) /
        (rd - ru);
      const inv = 1 / Math.sqrt(dydx * dydx + 1 + dydz * dydz);
      normalAttr.setXYZ(v, -dydx * inv, inv, -dydz * inv);
    }

    for (const v of dirtyVerts) this.#paintVertex(v);

    this.#uploadRuns(pos as THREE.BufferAttribute, dirtyVerts);
    this.#uploadRuns(normalAttr as THREE.BufferAttribute, dirtyVerts);
    this.#uploadRuns(this.#colorAttr, dirtyVerts);
    this.#uploadRuns(this.#groundAttr, dirtyVerts);
    this.#groundAttr.needsUpdate = true;
    pos.needsUpdate = true;
    normalAttr.needsUpdate = true;
    this.#colorAttr.needsUpdate = true;
  }

  /** Re-derive the culling bounds after sculpting (cheap; call on stroke
   * end). Only the height of a chunk's box can have moved — its ground
   * footprint is fixed by the lattice. */
  refreshBounds(): void {
    for (const chunk of this.#chunks) this.#boundChunk(chunk);
  }

  /**
   * Upload only the touched spans: consecutive vertex runs become ranges
   * (three merges overlapping/adjacent ones before the bufferSubData).
   */
  #uploadRuns(attr: THREE.BufferAttribute, dirtyVerts: Set<number>): void {
    const sorted = [...dirtyVerts].sort((a, z) => a - z);
    if (sorted.length === 0) return; // belt for callers' braces
    let runStart = sorted[0]!;
    let prev = sorted[0]!;
    for (let k = 1; k <= sorted.length; k++) {
      const v = sorted[k];
      if (v === prev + 1) {
        prev = v;
        continue;
      }
      const n = attr.itemSize;
      attr.addUpdateRange(runStart * n, (prev - runStart + 1) * n);
      if (v === undefined) break;
      runStart = v;
      prev = v;
    }
  }

  /** Refresh one tile's paint class, deposit tint, and trampled-earth mask. */
  #recomputeTile(x: number, y: number): void {
    const map = this.#map;
    const size = this.#size;
    const i = tileIdx(x, y, size);
    this.#tileClass[i] =
      map.terrain[i] === Terrain.Water
        ? CLASS_WATER
        : map.terrain[i] === Terrain.Rock
          ? CLASS_ROCK
          : CLASS_GRASS;
    const res = map.resource[i];
    this.#tileDeposit[i] =
      res === TileResource.IronDep
        ? 1
        : res === TileResource.SilverDep
          ? 2
          : res === TileResource.GoldDep
            ? 3
            : 0;
    // Spoil reaches further than the trodden apron and fades as it goes:
    // waste is thrown, not walked. Two rings, strongest against the
    // footprint. The scan cannot stop at the first building it finds the
    // way the earth mask does — a mine next door to a house must still
    // spoil this tile, and which of the two an offset loop reaches first is
    // an accident of the offsets.
    let spoil: SpoilKind = Spoil.None;
    let amt = 0;
    for (let dy = -SPOIL_REACH; dy <= SPOIL_REACH; dy++) {
      for (let dx = -SPOIL_REACH; dx <= SPOIL_REACH; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const b = map.buildingAt[tileIdx(nx, ny, size)]!;
        if (b < 0) continue;
        const kind = this.#spoilAt(b);
        if (kind === Spoil.None) continue;
        // Chebyshev, because the footprint is a rectangle: ring 0 is the
        // building's own tiles, ring 1 the apron, ring 2 the last of it.
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        const f = SPOIL_FALLOFF[ring]!;
        if (f <= amt) continue;
        amt = f;
        spoil = kind;
      }
    }
    this.#tileSpoil[i] = spoil;
    this.#tileSpoilAmt[i] = amt;

    if (map.buildingAt[i]! >= 0) {
      this.#tileEarth[i] = 1;
      return;
    }
    // Feather trampled earth one tile outward from building footprints.
    let near = 0;
    for (let dy = -1; dy <= 1 && !near; dy++) {
      for (let dx = -1; dx <= 1 && !near; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        if (map.buildingAt[tileIdx(nx, ny, size)]! >= 0) near = 1;
      }
    }
    this.#tileEarth[i] = near ? 0.55 : 0;
  }

  /** Color one vertex from the current per-tile fields. */
  #paintVertex(v: number): void {
    // Fetched once per painted vertex, and repaintAll paints every vertex
    // on the terrain — the attribute is the same object every time.
    const pos = this.#pos ?? (this.#pos = this.#geometry.attributes.position!);
    const c = SCRATCH;
    const x = pos.getX(v);
    const z = pos.getZ(v);
    const size = this.#size;
    // Warped tile lookup: organic macro boundaries.
    const tx = Math.max(0, Math.min(size - 1, Math.floor(x + this.#warpX[v]!)));
    const tz = Math.max(0, Math.min(size - 1, Math.floor(z + this.#warpZ[v]!)));
    const tile = tileIdx(tx, tz, size);
    const cls = this.#tileClass[tile];
    const y = this.#vertY[v]!;
    // How bare the vertex is, and how much of that is a natural patch.
    // Anything laid over a patch (a path, spoil) takes the patch back out,
    // so its own color shows.
    let bare = 1;
    let worn = 0;

    if (cls === CLASS_WATER) {
      c.copy(COL.bed).lerp(
        COL.water,
        Math.min(Math.max((-y - 0.2) * 1.4, 0), 1) * 0.75,
      );
    } else {
      const m = this.#meadow[v]!;
      meadowColor(m, c);
      bare = cls === CLASS_ROCK ? 0.85 : 0;
      worn = cls === CLASS_ROCK ? 0 : this.#soil[v]!;
      // Border-ridge rock is stone all the way down: the altitude pass
      // below paints its peaks anyway, but the cliff feet the shore ease
      // pulls low would otherwise read as walkable green slope.
      if (cls === CLASS_ROCK) c.lerp(m < 0.5 ? COL.rock : COL.rockDark, 0.45);
      // Altitude: meadow dries into bare rock, and the peaks catch snow.
      if (y > 0.9) {
        const rocky = Math.min((y - 0.9) / 0.55, 1);
        c.lerp(m < 0.5 ? COL.rock : COL.rockDark, rocky * 0.9);
        bare = Math.max(bare, rocky);
        worn *= 1 - rocky;
        if (y > 1.95) c.lerp(COL.snow, Math.min((y - 1.95) / 0.45, 1) * 0.85);
      }
      // Trampled ground near buildings — pulled back where spoil is going
      // to land on it. Both are brown-ish, and at full strength the apron
      // ate the rust clean out of an iron mine's ground: what should have
      // read as ore read as more mud.
      const sa = this.#tileSpoilAmt[tile]!;
      // Broken up, so it doesn't end in a square round the footprint.
      const e =
        this.#tileEarth[tile]! > 0
          ? Math.min(
              1,
              this.#tileEarth[tile]! *
                Math.max(0, vnoise(71, x, z, 0.8) * 2.2 - 0.25),
            )
          : 0;
      if (e > 0) {
        c.lerp(COL.earth, e * 0.7 * (1 - sa * 0.62));
        bare = Math.max(bare, e * 0.9);
        worn *= 1 - e;
      }
      // Spoil: waste thrown out of a quarry or a mine, in the colour of
      // what it digs. Weaker than a deposit — this is rubble scattered on
      // worked ground, not the seam itself — and laid before the deposit
      // tint so a post standing on its own seam still reads as seam first.
      const sp = this.#tileSpoil[tile]!;
      if (sp !== Spoil.None) {
        // Broken up by the meadow field so the throw blotches instead of
        // ending on a tile line. The rings alone drew a square rug, which
        // is the one thing ground paint must never look like; riding the
        // same noise the grass hue rides also means the dry patches take
        // the most dust, which is what dry ground does.
        const blot = Math.min(1, 0.42 + this.#meadow[v]! * 1.15);
        c.lerp(SPOIL_COL[sp]!, SPOIL_MIX[sp]! * sa * blot);
        bare = Math.max(bare, sa * 0.9);
        worn *= 1 - sa;
      }
      // Deposits tint the rocky ground (never on the rim — it carries none).
      const dep = this.#tileDeposit[tile];
      if (dep === 1) c.lerp(COL.iron, 0.5);
      else if (dep === 2) c.lerp(COL.silver, 0.45);
      else if (dep === 3) c.lerp(COL.goldOre, 0.45);
      if (dep !== 0) {
        bare = Math.max(bare, 0.9);
        worn = 0;
      }
    }

    // Banks sink into dark moss; anything below the waterline goes murky.
    if (y < 0.5) {
      const wet = Math.min((0.5 - y) / 1.1, 0.8);
      c.lerp(COL.moss, wet);
    }

    // Trails and roads lie on top of whatever ground they cross: a ribbon
    // threaded tile-center to tile-center, wobbled and pinched by noise so
    // its shoulders fray instead of running ruler-straight.
    if (cls !== CLASS_WATER) {
      ribbonDistances(
        this.#map.pathLevel,
        x + this.#pathWarpX[v]!,
        z + this.#pathWarpZ[v]!,
        DIST,
      );
      const wob = this.#pathWidth[v]!;
      const trail = ribbonStrength(DIST.trail, TRAIL_HALF * wob);
      if (trail > 0) {
        c.lerp(COL.trail, trail * 0.94);
        // The middle of a trail is walked barest; the fringe keeps some turf.
        c.lerp(COL.earth, trail * trail * 0.32);
        bare = Math.max(bare, trail);
        worn *= 1 - trail;
      }
      const road = ribbonStrength(DIST.road, ROAD_HALF * wob);
      if (road > 0) {
        c.lerp(COL.road, road);
        bare = Math.max(bare, road);
        worn *= 1 - road;
      }
    }

    const s = this.#speck[v]!;
    this.#colorAttr.setXYZ(v, c.r * s, c.g * s, c.b * s);
    this.#groundAttr.setXY(v, bare, worn);
  }
}

/** Palette colors used by the vertex painter, built once. */
const COL = {
  earth: new THREE.Color(trampledEarth),
  moss: new THREE.Color(bankMoss),
  bed: new THREE.Color(riverbed),
  trail: new THREE.Color(earthTrail),
  road: new THREE.Color(stoneRoad),
  water: new THREE.Color(water),
  iron: new THREE.Color(ironOre),
  silver: new THREE.Color(silverOre),
  goldOre: new THREE.Color(goldOre),
  rock: new THREE.Color(rock),
  rockDark: new THREE.Color(rockDark),
  snow: new THREE.Color(peakSnow),
};
/** Spoil tints, indexed by Spoil. The same palette entries the deposits
 * and the yard boulders use, so a post's ground, its spoil heaps and the
 * seam it works are all one colour. */
const SPOIL_COL: (THREE.Color | undefined)[] = [
  undefined,
  new THREE.Color(rock),
  new THREE.Color(ironOre),
  new THREE.Color(silverOre),
  new THREE.Color(goldOre),
];
/** How hard each one takes at full strength. Stone is quietest: grey
 * chippings on brown ground are nearly the ground already, and a quarry
 * that shouted would read as a mine. Iron takes hardest because it has the
 * furthest to travel — rust against trodden earth is brown against brown. */
const SPOIL_MIX: (number | undefined)[] = [undefined, 0.4, 0.62, 0.34, 0.44];

/** How far spoil is thrown, in tiles beyond the footprint. */
const SPOIL_REACH = 2;
/** Strength by Chebyshev ring: the footprint itself, the apron, the edge of
 * the throw. Indexed to SPOIL_REACH. */
const SPOIL_FALLOFF = [1, 0.78, 0.34];

const SCRATCH = new THREE.Color();
/** Ribbon distances for the vertex being painted — one, reused. */
const DIST = newRibbonDist();
