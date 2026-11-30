import * as THREE from 'three';
import {describe, expect, it} from 'vitest';
import * as BuildingTypeId from '../sim/defs/buildingTypeIdEnum.ts';
import {GROUND_FIT} from './groundFit';
import {CROP_SHOOTS, CROP_WHEAT} from './procBuildings';
import {makeJapaneseBuilding} from './procJapan';

// The seasons raise and cut a farm's crop by these two meshes' names
// (buildingSync#cropFrame), sinking each by its own `rise` to be rid of it.
describe('the rice paddy’s crop', () => {
  const paddy = makeJapaneseBuilding(BuildingTypeId.wheatFarm)!;
  const crop = (name: string): THREE.Mesh =>
    paddy.getObjectByName(name) as THREE.Mesh;
  const top = (mesh: THREE.Mesh): number => {
    mesh.geometry.computeBoundingBox();
    return mesh.geometry.boundingBox!.max.y;
  };

  it('stands ripe and young apart from the plot, and drapes with it', () => {
    for (const name of [CROP_WHEAT, CROP_SHOOTS]) {
      const mesh = crop(name);
      expect(mesh, name).toBeInstanceOf(THREE.Mesh);
      expect(mesh.userData[GROUND_FIT]).toBe('drape');
    }
  });

  it('sinks clean out of sight, the young rice standing inside the ripe', () => {
    for (const name of [CROP_WHEAT, CROP_SHOOTS]) {
      expect(crop(name).userData.rise).toBeCloseTo(top(crop(name)), 5);
    }
    expect(top(crop(CROP_SHOOTS))).toBeLessThan(top(crop(CROP_WHEAT)));
  });
});
