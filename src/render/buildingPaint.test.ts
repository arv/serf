import * as THREE from 'three';
import {describe, expect, it} from 'vitest';
import * as BuildingTypeId from '../sim/defs/buildingTypeIdEnum.ts';
import {PaintedMaterial} from './buildingPaint';
import {makeJapaneseBuilding} from './procJapan';

function meshes(root: THREE.Object3D): THREE.Mesh[] {
  const found: THREE.Mesh[] = [];
  root.traverse(o => {
    if (o instanceof THREE.Mesh) found.push(o);
  });
  return found;
}

describe('painted buildings', () => {
  // A construction site draws copies of the materials, and three.js does not
  // copy a shader patch that was assigned to the instance.
  it('keeps its paint on a copy', () => {
    const copy = new PaintedMaterial({vertexColors: true}).clone();
    expect(copy).toBeInstanceOf(PaintedMaterial);
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: '#include <common>\n#include <begin_vertex>',
      fragmentShader: '#include <common>\n#include <color_fragment>',
    };
    copy.onBeforeCompile(
      shader as unknown as THREE.WebGLProgramParametersWithUniforms,
    );
    expect(shader.uniforms.uSurfaces).toBeDefined();
    expect(shader.fragmentShader).toContain('uSurfaces, vec3(vSurfaceUv');
  });

  it('gives every corner of every building a surface to read', () => {
    let built = 0;
    for (const type of Object.values(BuildingTypeId)) {
      const model = makeJapaneseBuilding(type);
      if (!model) continue;
      built++;
      for (const {name, geometry, material} of meshes(model)) {
        // The lit panes of a training hall are flat glows, not painted.
        if (name === 'windowPane') continue;
        const corners = geometry.getAttribute('position').count;
        expect(geometry.getAttribute('aSurface')?.count, name).toBe(corners);
        const uv = geometry.getAttribute('aSurfaceUv');
        expect(uv.count).toBe(corners);
        expect(Array.from(uv.array).every(Number.isFinite)).toBe(true);
        for (const m of [material].flat()) {
          expect(m).toBeInstanceOf(PaintedMaterial);
        }
      }
    }
    expect(built).toBeGreaterThan(15);
  });
});
