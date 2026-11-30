import * as THREE from 'three';
import {Painting, pick, random, rgb, blend} from './paintKit';

/**
 * Hand-"painted" vegetation sprites, drawn on canvases at boot. Alpha-tested
 * quads with these textures are the classic way stylized RTS games got lush
 * vegetation: chunky silhouettes, saturated gradients, zero photorealism.
 */

export function canvasTexture(
  size: number,
  draw: (ctx: CanvasRenderingContext2D) => void,
): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  draw(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** A tapered blade painted as a filled bezier wedge with a lighter tip. */
function blade(
  ctx: CanvasRenderingContext2D,
  baseX: number,
  baseY: number,
  tipX: number,
  tipY: number,
  width: number,
  from: string,
  to: string,
): void {
  const grad = ctx.createLinearGradient(baseX, baseY, tipX, tipY);
  grad.addColorStop(0, from);
  grad.addColorStop(1, to);
  ctx.fillStyle = grad;
  const midX = (baseX + tipX) / 2 + (tipX - baseX) * 0.18;
  const midY = (baseY + tipY) / 2;
  ctx.beginPath();
  ctx.moveTo(baseX - width / 2, baseY);
  ctx.quadraticCurveTo(midX - width / 2, midY, tipX, tipY);
  ctx.quadraticCurveTo(midX + width / 2, midY, baseX + width / 2, baseY);
  ctx.closePath();
  ctx.fill();
}

/**
 * A tussock: many thin blades fanning up from the bottom. Painted pale and
 * nearly neutral, dark at the root, so each clump takes its hue from the
 * ground it is tinted with and grows out of it.
 */
export function makeGrassSprite(): THREE.Texture {
  const art = new Painting(256);
  const next = random(0x6a55);
  const root = rgb(0x46543a);
  const tips = [0xf4f6bc, 0xdde8a4, 0xc4d890, 0xfaf0b0].map(rgb);
  const dry = rgb(0xf0d490);
  const count = 58;
  for (let i = 0; i < count; i++) {
    // The back of the clump first, dimmer.
    const light = 0.35 + 0.65 * (i / count);
    const at = (next() - 0.5) * 2;
    const x = 128 + at * 62;
    const tall = (215 - Math.abs(at) * 95) * (0.45 + next() * 0.55);
    const lean = at * 70 + (next() - 0.5) * 60;
    const tip = next() < 0.08 ? dry : pick(next, tips);
    art.blade(
      x,
      2,
      Math.max(6, Math.min(250, x + lean)),
      Math.min(250, 8 + tall),
      6.5 + next() * 3.5,
      1.2,
      root,
      blend(root, tip, light),
      1,
      -at * 18 + (next() - 0.5) * 22,
    );
  }
  return art.texture({cutout: 0.5});
}

/** One fern frond seen flat: leaflets in pairs up a stem, shorter to the
 * tip. */
export function makeFernSprite(): THREE.Texture {
  const art = new Painting(256);
  const next = random(0xfe49);
  const shade = rgb(0x213a17);
  const sun = rgb(0x6c8a32);
  art.blade(128, 2, 128, 232, 6, 1.5, rgb(0x33451a), rgb(0x76903a));
  const pairs = 17;
  for (let i = 0; i < pairs; i++) {
    const t = i / (pairs - 1);
    const y = 18 + t * 214;
    const long = 22 + Math.sin(Math.PI * (0.15 + t * 0.82)) * 80;
    for (const side of [-1, 1]) {
      const angle =
        Math.PI / 2 - side * (1.12 - t * 0.35 + (next() - 0.5) * 0.14);
      const color = blend(shade, sun, 0.2 + t * 0.55 + next() * 0.25);
      art.leaf(
        128 + (Math.cos(angle) * long) / 2,
        y + (Math.sin(angle) * long) / 2,
        long,
        8 + (1 - t) * 9,
        angle,
        color,
        blend(color, sun, 0.5),
      );
    }
  }
  art.leaf(128, 238, 30, 10, Math.PI / 2, sun);
  return art.texture({cutout: 0.5});
}

/** A spray of slender drooping leaves around a node point. */
export function makeLeafSprite(): THREE.Texture {
  return canvasTexture(128, ctx => {
    const cx = 64;
    const cy = 78;
    for (let i = 0; i < 9; i++) {
      const ang =
        -Math.PI * 0.95 +
        (i / 8) * Math.PI * 0.9 +
        (Math.random() - 0.5) * 0.25;
      const len = 42 + Math.random() * 24;
      const droop = 14 + Math.random() * 16;
      const tipX = cx + Math.cos(ang) * len;
      const tipY = cy + Math.sin(ang) * len * 0.45 + droop;
      blade(
        ctx,
        cx,
        cy,
        tipX,
        tipY,
        9 + Math.random() * 4,
        Math.random() < 0.4 ? '#4f8a30' : '#5f9c34',
        Math.random() < 0.35 ? '#bcd46a' : '#93bf48',
      );
    }
    // Small stem nub anchoring the spray.
    ctx.fillStyle = '#7a8a4a';
    ctx.fillRect(cx - 2, cy - 4, 4, 10);
  });
}

/** Vertical stalk strip: jade gradient with darker node rings and streaks. */
export function makeStalkTexture(): THREE.Texture {
  return canvasTexture(64, ctx => {
    const grad = ctx.createLinearGradient(0, 0, 64, 0);
    grad.addColorStop(0, '#5f8a3e');
    grad.addColorStop(0.35, '#9cc45c');
    grad.addColorStop(0.65, '#aed06a');
    grad.addColorStop(1, '#5c823a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    // Node rings every "segment".
    for (const y of [10, 31, 52]) {
      ctx.fillStyle = 'rgba(30, 48, 18, 0.55)';
      ctx.fillRect(0, y, 64, 3);
      ctx.fillStyle = 'rgba(235, 240, 200, 0.35)';
      ctx.fillRect(0, y + 3, 64, 1);
    }
    // Faint vertical streaks.
    for (let i = 0; i < 26; i++) {
      const x = Math.random() * 64;
      ctx.fillStyle =
        Math.random() < 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(20,40,12,0.08)';
      ctx.fillRect(x, 0, 1 + Math.random(), 64);
    }
  });
}

/**
 * A leafy shrub: overlapping lobes of foliage, dark at the roots and
 * catching light at the crown, with a frayed silhouette of small leaves.
 *
 * Painted rather than modeled on purpose. The obvious shortcut — squashing
 * a GLB tree to shrub height — flattens its trunk along with its canopy,
 * and the result reads as a stepped-on tree; a bush has no trunk to show.
 */
export function makeBushSprite(): THREE.Texture {
  return canvasTexture(128, ctx => {
    const baseY = 122;
    const lobe = (x: number, y: number, r: number, fill: string): void => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * 0.86, 0, 0, Math.PI * 2);
      ctx.fill();
    };
    // Body: a low mound of overlapping lobes, widest at the bottom.
    const mound: [number, number, number][] = [
      [40, baseY - 16, 22],
      [64, baseY - 24, 26],
      [88, baseY - 16, 22],
      [52, baseY - 36, 20],
      [78, baseY - 34, 19],
      [65, baseY - 46, 16],
    ];
    for (const [x, y, r] of mound) lobe(x, y, r + 1.5, '#2f5320'); // depth pass
    for (const [x, y, r] of mound) lobe(x, y - 2, r, '#3f6b28');
    // Sunlit crown, offset toward the light the scene's sun comes from.
    for (const [x, y, r] of mound.slice(3))
      lobe(x - 3, y - 6, r * 0.78, '#5d8f36');
    lobe(60, baseY - 52, 11, '#78ab45');
    // Frayed edge: little leaves poking out of the silhouette.
    for (let i = 0; i < 26; i++) {
      const a = Math.PI + (i / 25) * Math.PI; // upper half only
      const rx = 34 + Math.random() * 6;
      const x = 64 + Math.cos(a) * rx;
      const y = baseY - 26 + Math.sin(a) * 26;
      lobe(
        x,
        y,
        4 + Math.random() * 3.5,
        Math.random() < 0.45 ? '#6f9f3e' : '#3f6b28',
      );
    }
    // A few stems showing through at the very bottom.
    ctx.strokeStyle = '#4a3a22';
    ctx.lineWidth = 2.4;
    for (const x of [56, 66, 74]) {
      ctx.beginPath();
      ctx.moveTo(x, baseY + 4);
      ctx.lineTo(x + (Math.random() - 0.5) * 6, baseY - 14);
      ctx.stroke();
    }
  });
}

/** A butterfly seen from above: two wing pairs around a dark body. */
export function makeButterflySprite(): THREE.Texture {
  return canvasTexture(64, ctx => {
    const wing = (sx: number): void => {
      ctx.save();
      ctx.translate(32, 32);
      ctx.scale(sx, 1);
      // Fore wing.
      ctx.beginPath();
      ctx.ellipse(13, -7, 12, 9, -0.5, 0, Math.PI * 2);
      ctx.fill();
      // Hind wing, smaller.
      ctx.beginPath();
      ctx.ellipse(10, 8, 9, 7, 0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };
    ctx.fillStyle = '#f2ead2';
    wing(1);
    wing(-1);
    // Wing spots.
    ctx.fillStyle = 'rgba(90, 60, 20, 0.55)';
    for (const [x, y] of [
      [18, 24],
      [46, 24],
      [21, 41],
      [43, 41],
    ] as const) {
      ctx.beginPath();
      ctx.arc(x, y, 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
    // Body.
    ctx.fillStyle = '#3a3226';
    ctx.beginPath();
    ctx.ellipse(32, 32, 2.6, 10, 0, 0, Math.PI * 2);
    ctx.fill();
  });
}

/**
 * How much of the footprint texture's span the boot fills; the rest is
 * margin for the soft edge. The print quad is sized against the same
 * fraction (footprints.ts), so the drawn boot comes out at the character
 * model's true sole size.
 */
export const FOOTPRINT_TEX_FILL = 0.78;

/**
 * A single bootprint seen from above: a pressed sole and heel in
 * trodden-soil brown, soft-edged so the print sits into the ground rather
 * than on it. The drawing fills the texture's boot box (FOOTPRINT_TEX_FILL
 * of each axis); the print quad's aspect ratio, taken from the measured
 * sole, is what gives the shoe its real width. The toe sits at the canvas
 * bottom — with the texture's flipY that is v = 0, which the flat print
 * quad maps to its march heading.
 */
export function makeFootprintSprite(): THREE.Texture {
  return canvasTexture(64, ctx => {
    // Soft oval pad: a radial gradient drawn through a scaled context.
    const pad = (x: number, y: number, rx: number, ry: number): void => {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(rx / 16, ry / 16);
      const g = ctx.createRadialGradient(0, 0, 3, 0, 0, 16);
      g.addColorStop(0, 'rgba(56, 42, 26, 0.85)');
      g.addColorStop(0.6, 'rgba(56, 42, 26, 0.55)');
      g.addColorStop(1, 'rgba(56, 42, 26, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(-16, -16, 32, 32);
      ctx.restore();
    };
    pad(32, 43, 25, 15); // sole, toe toward the heading
    pad(32, 18, 19, 10); // heel
  });
}

/**
 * Shared material factory for alpha-tested painted foliage quads. FrontSide
 * only — the crossed-quad geometry carries its own back-to-back faces so
 * two-sided lighting never flips the up-facing normals into darkness.
 */
export function foliageMaterial(map: THREE.Texture): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({
    map,
    alphaTest: 0.5,
  });
}
