import * as THREE from 'three';
import {describe, expect, it} from 'vitest';
import * as GoodId from '../sim/defs/goodIdEnum.ts';
import {GOODS} from '../sim/defs/goods';
import {asOneMesh, makeCarryProp, mesh} from './models';

describe('hand-built goods', () => {
  it('are one draw call each, whatever they are made of', () => {
    // No model pack here, so every good is the hand-built one, and those
    // only the pack draws are empty.
    for (const [i, good] of GOODS.entries()) {
      const meshes: THREE.Mesh[] = [];
      makeCarryProp(i + 1)!.traverse(o => {
        if (o instanceof THREE.Mesh) meshes.push(o);
      });
      expect(meshes.length, `good ${good}`).toBeLessThanOrEqual(1);
    }
    // The sheaf of rice: nineteen parts, one mesh.
    const sheaf = makeCarryProp(GOODS.indexOf(GoodId.wheat) + 1)!;
    expect(sheaf.children).toHaveLength(1);
  });

  it('keep each part where it was and the color it was', () => {
    const parts = new THREE.Group();
    parts.position.y = 0.9;
    const red = mesh(new THREE.BoxGeometry(1, 1, 1), 0xff0000);
    const blue = mesh(new THREE.DodecahedronGeometry(0.5), 0x0000ff);
    blue.position.x = 3;
    parts.add(red, blue);

    const made = asOneMesh(parts);
    expect(made.position.y).toBe(0.9);
    const geo = (made.children[0] as THREE.Mesh).geometry;
    const at = geo.getAttribute('position');
    const color = geo.getAttribute('color');
    for (let i = 0; i < at.count; i++) {
      const isBlue = at.getX(i) > 1.5;
      expect(color.getX(i)).toBe(isBlue ? 0 : 1);
      expect(color.getZ(i)).toBe(isBlue ? 1 : 0);
    }
  });
});
