import * as THREE from 'three';
import {paintedPixels} from './paintedTextures';
import {detailTexture, Painting, pick, random, rgb} from './paintKit';
import {rock, soil} from './palette';

/**
 * The painted ground: a carpet of grass blades and a bed of rough earth,
 * each laid as detail over the terrain's own colors, so the paint carries
 * the stroke work and the map still says what is where.
 */

export const GROUND_PIXELS = 1024;
export const STONE_PIXELS = 512;
/** Tiles one repeat of each painting covers. */
const GRASS_SPAN = 6;
const SOIL_SPAN = 5;

export function paintGrass(): Painting {
  const next = random(0x9a55);
  const size = GROUND_PIXELS;
  const art = new Painting(size, {base: rgb(0x3d5624), wraps: true});
  const at = (): [number, number] => [next() * size, next() * size];
  // Broad unevenness under the blades.
  for (let i = 0; i < 170; i++) {
    const dark = next() < 0.55;
    art.blot(...at(), 24 + next() * 80, rgb(dark ? 0x1f3014 : 0x5c742a), 0.34);
  }
  const roots = [0x1a290f, 0x263a16, 0x31481a].map(rgb);
  const tips = [0x57752a, 0x66852e, 0x7c963a, 0x4a6a28].map(rgb);
  const dry = rgb(0x948a44);
  const blade = (x: number, y: number, long: number, lean: number): void => {
    art.blade(
      x,
      y,
      x + Math.sin(lean) * long,
      y + Math.cos(lean) * long,
      2.4 + next() * 1.4,
      0.6,
      pick(next, roots),
      next() < 0.035 ? dry : pick(next, tips),
      0.95,
      (next() - 0.5) * long * 0.4,
    );
  };
  for (let i = 0; i < 17000; i++) {
    blade(...at(), 9 + next() * 15, (next() - 0.5) * 2.2);
  }
  // Tussocks: a knot of longer blades over its own shadow.
  for (let i = 0; i < 380; i++) {
    const [x, y] = at();
    art.blot(x, y - 3, 12 + next() * 12, rgb(0x0f1a08), 0.5);
    const lean = (next() - 0.5) * 0.9;
    const blades = 7 + ((next() * 8) | 0);
    for (let k = 0; k < blades; k++) {
      blade(
        x + (next() - 0.5) * 14,
        y + (next() - 0.5) * 6,
        18 + next() * 22,
        lean + (next() - 0.5) * 1.5,
      );
    }
  }
  for (let i = 0; i < 1400; i++) {
    const light = next() < 0.4;
    art.disc(
      ...at(),
      1 + next(),
      1 + next(),
      rgb(light ? 0x97a94c : 0x101c08),
      0.8,
    );
  }
  return art;
}

export function paintSoil(): Painting {
  const next = random(0x5011);
  const size = GROUND_PIXELS;
  const art = new Painting(size, {base: rgb(0x5c4527), wraps: true});
  const at = (): [number, number] => [next() * size, next() * size];
  for (let i = 0; i < 900; i++) {
    const tone = pick(next, [0x3a2915, 0x453118, 0x785a34, 0x6b4d2a].map(rgb));
    art.blot(...at(), 6 + next() ** 2 * 70, tone, 0.45);
  }
  // Cracks that wander a little way and give up.
  for (let i = 0; i < 90; i++) {
    let [x, y] = at();
    let heading = next() * Math.PI * 2;
    for (let k = 0; k < 7; k++) {
      heading += (next() - 0.5) * 1.3;
      const nx = x + Math.cos(heading) * 16;
      const ny = y + Math.sin(heading) * 16;
      art.blade(
        x,
        y,
        nx,
        ny,
        2.2 - k * 0.25,
        1.9 - k * 0.25,
        rgb(0x241709),
        rgb(0x241709),
        0.65,
      );
      x = nx;
      y = ny;
    }
  }
  for (let i = 0; i < 7000; i++) {
    const tone = pick(next, [0x2a1d0e, 0x7a5f3b, 0x4a3820, 0x82694a].map(rgb));
    art.disc(...at(), 1 + next() * 1.6, 1 + next() * 1.4, tone, 0.8);
  }
  // Stones, each throwing a shadow and catching the light on top.
  for (let i = 0; i < 360; i++) {
    const [x, y] = at();
    const r = 2.5 + next() ** 3 * 10;
    const stone = pick(next, [0x6c5e47, 0x57492f, 0x77674a, 0x493c28].map(rgb));
    art.disc(
      x + r * 0.35,
      y - r * 0.45,
      r * 1.15,
      r * 0.85,
      rgb(0x1c1308),
      0.6,
    );
    art.disc(x, y, r, r * 0.74, stone);
    art.disc(
      x - r * 0.25,
      y + r * 0.22,
      r * 0.55,
      r * 0.34,
      rgb(0x8e7b58),
      0.55,
    );
  }
  // Dead grass lying on it.
  for (let i = 0; i < 1500; i++) {
    const [x, y] = at();
    const lean = (next() - 0.5) * 3;
    const long = 7 + next() * 16;
    art.blade(
      x,
      y,
      x + Math.sin(lean) * long,
      y + Math.cos(lean) * long,
      1.7,
      0.5,
      rgb(0x6a5a28),
      pick(next, [0xa58e48, 0x877838, 0x54682a].map(rgb)),
      0.85,
    );
  }
  return art;
}

let grass: THREE.DataTexture | null = null;
let earth: THREE.DataTexture | null = null;

/** A painting as detail: the saved picture of it when that has been
 * fetched, or else painted now. */
function detailOf(
  name: 'grass' | 'soil' | 'stone',
  size: number,
  paint: () => Painting,
): THREE.DataTexture {
  const saved = paintedPixels(name);
  return saved ? detailTexture(saved, size) : paint().detail();
}

const grassDetail = (): THREE.DataTexture =>
  (grass ??= detailOf('grass', GROUND_PIXELS, paintGrass));
const soilDetail = (): THREE.DataTexture =>
  (earth ??= detailOf('soil', GROUND_PIXELS, paintSoil));

/**
 * The grass painting as a plain map, for a ground with no layers of its
 * own: the field guide's plates. Its average sits a little under white.
 */
export function makeGroundTexture(mapSize: number): THREE.Texture {
  const source = grassDetail().image.data as Uint8Array;
  const bytes = new Uint8Array(source.length);
  for (let i = 0; i < source.length; i++) {
    bytes[i] = i % 4 === 3 ? 255 : Math.min(255, source[i]! * 1.7);
  }
  const texture = new THREE.DataTexture(
    bytes,
    GROUND_PIXELS,
    GROUND_PIXELS,
    THREE.RGBAFormat,
  );
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(mapSize / GRASS_SPAN, mapSize / GRASS_SPAN);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/**
 * The terrain's material. Each vertex brings its color and, in `aGround`,
 * how bare it is (x: which painting shows) and how much of a natural patch
 * of earth it is (y: which also turns the color to soil). The paint's own
 * strokes ragged both edges, so blades stand up out of the dirt.
 */
export function groundMaterial(): THREE.MeshLambertMaterial {
  const material = new THREE.MeshLambertMaterial({vertexColors: true});
  // The seasons snow what is marked as ground its own way (seasons.ts).
  material.userData.ground = true;
  const uniforms = {
    uGrass: {value: grassDetail()},
    uSoil: {value: soilDetail()},
    uEarth: {value: new THREE.Color(soil)},
  };
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec2 aGround;\nvarying vec2 vGround;\nvarying vec2 vGroundAt;',
      )
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvGround = aGround;\nvGroundAt = (modelMatrix * vec4(transformed, 1.0)).xz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform sampler2D uGrass;\nuniform sampler2D uSoil;\nuniform vec3 uEarth;\nvarying vec2 vGround;\nvarying vec2 vGroundAt;',
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        {
          vec2 at = vGroundAt;
          vec2 turned = mat2(0.809, -0.588, 0.588, 0.809) * at;
          vec3 blades = texture2D(uGrass, at / ${GRASS_SPAN.toFixed(1)}).rgb * 2.0;
          // Read again, larger and turned, so the repeat never shows.
          vec3 sweep = texture2D(uGrass, turned / 19.0).rgb * 2.0;
          vec3 crumbs = texture2D(uSoil, at / ${SOIL_SPAN.toFixed(1)}).rgb * 2.0;
          vec3 drifts = texture2D(uSoil, turned / 14.0).rgb * 2.0;
          float tip = dot(blades, vec3(0.333)) - 1.0;
          float rough = dot(drifts, vec3(0.333)) - 1.0;
          float ragged = rough * 0.45 - tip * 0.30;
          float patchOfEarth = smoothstep(0.34, 0.66, vGround.y + ragged);
          float bare = max(smoothstep(0.30, 0.70, vGround.x + ragged * 0.7), patchOfEarth);
          vec3 turf = blades * mix(vec3(1.0), sweep, 0.55);
          vec3 dirt = crumbs * mix(vec3(1.0), drifts, 0.45);
          diffuseColor.rgb *= mix(vColor.rgb, uEarth, patchOfEarth) * mix(turf, dirt, bare);
        }`,
      );
  };
  material.customProgramCacheKey = () => 'painted-ground';
  return material;
}

export function paintStone(): Painting {
  const next = random(0x570e);
  const size = STONE_PIXELS;
  const art = new Painting(size, {base: rgb(0x77766a), wraps: true});
  const at = (): [number, number] => [next() * size, next() * size];
  for (let i = 0; i < 420; i++) {
    const tone = pick(next, [0x45453c, 0x56554a, 0x98968a, 0x847d68].map(rgb));
    art.blot(...at(), 5 + next() ** 2 * 54, tone, 0.55);
  }
  // Splits, each with the light catching its lower lip.
  for (let i = 0; i < 110; i++) {
    let [x, y] = at();
    let heading = -Math.PI / 2 + (next() - 0.5) * 2.4;
    for (let k = 0; k < 6; k++) {
      heading += (next() - 0.5) * 1.1;
      const nx = x + Math.cos(heading) * 15;
      const ny = y + Math.sin(heading) * 15;
      const w = 3.4 - k * 0.45;
      art.blade(
        x + 2,
        y - 2,
        nx + 2,
        ny - 2,
        w * 0.7,
        w * 0.6,
        rgb(0xaaa89a),
        rgb(0xaaa89a),
        0.45,
      );
      art.blade(x, y, nx, ny, w, w - 0.4, rgb(0x25251f), rgb(0x25251f), 0.75);
      x = nx;
      y = ny;
    }
  }
  for (let i = 0; i < 5200; i++) {
    const tone = pick(next, [0x2f2f28, 0xb4b2a2, 0x5e5d50].map(rgb));
    art.disc(...at(), 0.8 + next() * 1.6, 0.8 + next() * 1.4, tone, 0.65);
  }
  return art;
}

/**
 * Painted stone laid on by world position from three sides, so it neither
 * stretches nor repeats rock to rock, with moss settled on whatever faces
 * the sky. A rock tinted as ore keeps its metal bare of moss: the tint is
 * how a player tells the seams apart.
 */
export function rockMaterial(): THREE.MeshLambertMaterial {
  // Paler than the palette's stone, which the paint and the light darken;
  // an ore's tint multiplies over this and has to stay readable.
  const material = new THREE.MeshLambertMaterial({
    color: new THREE.Color(rock).multiplyScalar(1.25),
  });
  const uniforms = {
    uStone: {value: detailOf('stone', STONE_PIXELS, paintStone)},
    uMoss: {value: new THREE.Color(0x34481c)},
  };
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vStoneAt;\nvarying vec3 vStoneFace;',
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        {
          vec4 where = vec4(transformed, 1.0);
          vec3 facing = objectNormal;
          #ifdef USE_INSTANCING
            where = instanceMatrix * where;
            facing = mat3(instanceMatrix) * facing;
          #endif
          vStoneAt = (modelMatrix * where).xyz;
          vStoneFace = normalize(mat3(modelMatrix) * facing);
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform sampler2D uStone;\nuniform vec3 uMoss;\nvarying vec3 vStoneAt;\nvarying vec3 vStoneFace;',
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 face = normalize(vStoneFace);
          vec3 share = pow(abs(face), vec3(4.0));
          share /= share.x + share.y + share.z;
          vec3 stone = (texture2D(uStone, vStoneAt.zy * 0.62).rgb * share.x
            + texture2D(uStone, vStoneAt.xz * 0.62).rgb * share.y
            + texture2D(uStone, vStoneAt.xy * 0.62).rgb * share.z) * 2.0;
          float tinted = 0.0;
          #if defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )
            tinted = max(vColor.r, max(vColor.g, vColor.b))
              - min(vColor.r, min(vColor.g, vColor.b));
          #endif
          float grain = texture2D(uStone, vStoneAt.xz * 1.7).g * 2.0 - 1.0;
          float moss = smoothstep(0.22, 0.78, face.y + grain * 0.6)
            * (1.0 - smoothstep(0.02, 0.09, tinted));
          // Ore catches more light than plain stone, to read as a seam.
          diffuseColor.rgb *= 1.0 + 1.1 * smoothstep(0.02, 0.09, tinted);
          diffuseColor.rgb = mix(diffuseColor.rgb, uMoss, moss * 0.92) * stone;
        }`,
      );
  };
  material.customProgramCacheKey = () => 'painted-stone';
  return material;
}
