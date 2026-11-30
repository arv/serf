import * as THREE from 'three';
import {describe, expect, it, vi} from 'vitest';
import * as BuildingTypeId from '../sim/defs/buildingTypeIdEnum.ts';
import {factionTint} from './factionPalette';

vi.mock('three/addons/loaders/GLTFLoader.js', () => ({
  GLTFLoader: class {
    loadAsync = async () => {
      const scene = new THREE.Group();
      scene.add(
        new THREE.Mesh(
          new THREE.BoxGeometry(),
          new THREE.MeshStandardMaterial(),
        ),
      );
      return {scene};
    };
  },
}));

/** The colours a building's team-colour slot is painted in. */
function teamColors(root: THREE.Object3D): number[] {
  const colors: number[] = [];
  root.traverse(o => {
    if (!(o instanceof THREE.Mesh) || !Array.isArray(o.material)) return;
    const team = o.material[1] as THREE.MeshLambertMaterial;
    if (team.userData.team) colors.push(team.color.getHex());
  });
  return colors;
}

describe('the monument’s blazon', () => {
  it('wears its owner’s colour', async () => {
    const assets = await import('./assets');
    await assets.loadGlbAssets();
    for (const owner of [0, 1, 2, 3]) {
      const monument = assets.makeGlbBuilding(BuildingTypeId.monument, owner);
      expect(teamColors(monument!)).toEqual([factionTint(owner)]);
    }
  });
});
