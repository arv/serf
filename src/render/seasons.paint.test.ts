import * as THREE from 'three';
import {describe, expect, it, vi} from 'vitest';
import {groundMaterial, rockMaterial} from './groundTexture';
import {Seasons} from './seasons';
import type {WaterMesh} from './waterMesh';

// The painted materials rewrite the color step the snow once went in after;
// laid over them, it has to come out on top of their paint.
describe('snow on the painted ground and rock', () => {
  const splice = (material: THREE.Material): string => {
    vi.stubGlobal('location', {search: ''});
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), material));
    const seasons = new Seasons(
      {scene, rig: {camera: new THREE.OrthographicCamera()}} as never,
      {
        colors: {
          shallow: new THREE.Color(),
          mid: new THREE.Color(),
          deep: new THREE.Color(),
        },
        frozen: {value: 0},
      } as unknown as WaterMesh,
    );
    seasons.update(0, 1, 0);
    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.lambert!.vertexShader,
      fragmentShader: THREE.ShaderLib.lambert!.fragmentShader,
    };
    material.onBeforeCompile(shader as never, null as never);
    vi.unstubAllGlobals();
    return shader.fragmentShader;
  };

  it('lies over the ground’s painting, which knows it is ground', () => {
    const material = groundMaterial();
    expect(material.userData.ground).toBe(true);
    const shader = splice(material);
    const painted = shader.indexOf('turf, dirt, bare');
    const snowed = shader.indexOf('float grassy');
    expect(painted).toBeGreaterThan(-1);
    expect(snowed).toBeGreaterThan(painted);
  });

  it('lies over the painted rock and its moss', () => {
    const shader = splice(rockMaterial());
    const painted = shader.indexOf('uMoss, moss * 0.92');
    const snowed = shader.lastIndexOf('uSnowColor,');
    expect(painted).toBeGreaterThan(-1);
    expect(snowed).toBeGreaterThan(painted);
  });
});
