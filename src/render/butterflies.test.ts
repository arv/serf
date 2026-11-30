import * as THREE from 'three';
import {describe, expect, it, vi} from 'vitest';
import type {MapView} from '../sim/map';
import * as Terrain from '../sim/terrainEnum.ts';
import {Butterflies, butterflyQuad, wander} from './butterflies';
import {HeightField} from './heightField';

// The sprite is painted on a 2D canvas, which node has none of; nothing
// here reads it.
vi.mock('./spriteTextures', () => ({
  makeButterflySprite: (): THREE.Texture => new THREE.Texture(),
}));

/** Where the sprite's head points at `yaw`: +Z at yaw 0, as the quad is built. */
function facing(yaw: number): [number, number] {
  return [Math.sin(yaw), Math.cos(yaw)];
}

/** The path's travel direction, measured rather than differentiated by hand. */
function travel(
  ax: number,
  az: number,
  phase: number,
  t: number,
): [number, number] {
  const h = 1e-4;
  const a = wander(ax, az, phase, t - h);
  const [x0, z0] = [a.x, a.z];
  const b = wander(ax, az, phase, t + h);
  const [dx, dz] = [b.x - x0, b.z - z0];
  const len = Math.hypot(dx, dz);
  return [dx / len, dz / len];
}

describe('butterfly wander', () => {
  // The heading used to be a hand-written derivative of the path that kept
  // only the first of its two loops, and the sprite it turned has its head
  // at the far end of the quad from the one the yaw convention assumes.
  // Either mistake alone can point a butterfly backwards down its own path.
  it('faces the way it is travelling, all the way round the loop', () => {
    for (const phase of [0, 1.234, 37.5, 99.1]) {
      for (let t = 0; t < 400; t += 0.1) {
        const [fx, fz] = facing(wander(3, -7, phase, t).yaw);
        const [vx, vz] = travel(3, -7, phase, t);
        // Dot of two unit vectors: 1 is nose first, -1 is tail first.
        expect(fx * vx + fz * vz).toBeGreaterThan(0.999);
      }
    }
  });

  it('stays a wander around its anchor, not a drift away from it', () => {
    for (let t = 0; t < 400; t += 0.1) {
      const {x, z} = wander(3, -7, 1.234, t);
      // Each axis is two loops deep, so neither ever reaches past their sum.
      expect(Math.abs(x - 3)).toBeLessThanOrEqual(1.7 + 0.5);
      expect(Math.abs(z + 7)).toBeLessThanOrEqual(1.7 + 0.5);
    }
  });
});

describe('butterfly quad', () => {
  const geometry = butterflyQuad();
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  /** Midpoint of the edge the sprite canvas's `edge` row is painted on. */
  const edge = (v: number): THREE.Vector3 => {
    const mid = new THREE.Vector3();
    let n = 0;
    for (let i = 0; i < position.count; i++) {
      if (uv.getY(i) !== v) continue;
      mid.add(new THREE.Vector3().fromBufferAttribute(position, i));
      n++;
    }
    return mid.divideScalar(n);
  };

  // flipY puts the canvas's top row — where the head and fore wings are
  // painted — at v = 1, and the yaw the heading is computed in calls +Z
  // forward. Aim the head anywhere else and the whole meadow flies tail
  // first, however right the heading itself is.
  it('points the painted head along +Z, the heading convention', () => {
    expect(edge(1).z).toBeGreaterThan(0);
    expect(edge(0).z).toBeLessThan(0);
  });

  it('lies flat, wingspan on x, so the flap squeeze still spans wings', () => {
    const normal = new THREE.Vector3().fromBufferAttribute(
      geometry.getAttribute('normal'),
      0,
    );
    expect(normal.y).toBeCloseTo(1);
    geometry.computeBoundingBox();
    const {min, max} = geometry.boundingBox!;
    expect(max.x - min.x).toBeCloseTo(0.22);
    expect(max.z - min.z).toBeCloseTo(0.17);
  });
});

describe('butterflies through the year', () => {
  const SIZE = 96;
  const PLAY = 64;
  const n = SIZE * SIZE;
  const map: MapView = {
    size: SIZE,
    play: PLAY,
    terrain: new Uint8Array(n).fill(Terrain.Grass),
    resource: new Uint8Array(n),
    blocked: new Uint8Array(n),
    buildingAt: new Int16Array(n).fill(-1),
    pathLevel: new Uint8Array(n),
    height: new Float32Array(n).fill(0.6),
  };
  const make = (): Butterflies =>
    new Butterflies(map, new HeightField(map.height, SIZE));
  const at = new THREE.Matrix4();
  const where = new THREE.Vector3();
  /** Where the ones still out are, by z. */
  const outZ = (b: Butterflies): number[] => {
    const zs: number[] = [];
    for (let k = 0; k < b.mesh.count; k++) {
      b.mesh.getMatrixAt(k, at);
      zs.push(where.setFromMatrixPosition(at).z);
    }
    return zs;
  };

  it('are all out in summer', () => {
    const b = make();
    const all = b.mesh.count;
    expect(all).toBeGreaterThan(8);
    b.update(1000, 0);
    expect(b.mesh.count).toBe(all);
    // And the editor, which has no seasons, keeps the summer.
    b.update(2000);
    expect(b.mesh.count).toBe(all);
  });

  it('are none of them out in winter', () => {
    const b = make();
    b.update(1000, 1);
    expect(b.mesh.count).toBe(0);
    // Gone before the valley is white, not as it turns white.
    b.update(1000, 0.5);
    expect(b.mesh.count).toBe(0);
  });

  it('leave one by one as the snow comes, and come back as it goes', () => {
    const b = make();
    const all = b.mesh.count;
    const counts: number[] = [];
    for (let s = 0; s <= 1; s += 0.02) {
      b.update(1000, s);
      counts.push(b.mesh.count);
    }
    for (let i = 1; i < counts.length; i++)
      expect(counts[i]).toBeLessThanOrEqual(counts[i - 1]!);
    // Thinning, not blinking out: some snow, some butterflies.
    expect(counts.some(c => c > 0 && c < all)).toBe(true);
    b.update(1000, 0);
    expect(b.mesh.count).toBe(all);
  });

  // The snow sends them off from the end of the list; were the list in
  // tile order, the last ones out would all be at one end of the valley.
  it('leaves the last ones out scattered over the valley', () => {
    const b = make();
    const middle = SIZE / 2;
    for (const s of [0.25, 0.4]) {
      b.update(1000, s);
      const zs = outZ(b);
      expect(zs.length).toBeGreaterThan(1);
      expect(zs.some(z => z < middle)).toBe(true);
      expect(zs.some(z => z > middle)).toBe(true);
    }
  });
});
