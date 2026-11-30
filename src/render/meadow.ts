import * as THREE from 'three';
import {vnoise} from './noise';
import {grassGold, grassLush, grassOlive} from './palette';

/**
 * Where the meadow's colors fall. The ground, the border around it and the
 * grass standing on it all ask here, so a tussock is the color of the turf
 * it grows from.
 */

const LUSH = new THREE.Color(grassLush);
const OLIVE = new THREE.Color(grassOlive);
const GOLD = new THREE.Color(grassGold);

/** 0 is deep and damp, 1 sun-dried. */
export function meadowAt(x: number, z: number): number {
  return (
    vnoise(51, x, z, 9) * 0.5 +
    vnoise(53, x, z, 3.4) * 0.34 +
    vnoise(57, x, z, 1.2) * 0.16
  );
}

export function meadowColor(m: number, out: THREE.Color): THREE.Color {
  // Spread about the middle: noise alone keeps most ground near it.
  const t = Math.min(1, Math.max(0, (m - 0.5) * 1.7 + 0.5));
  return t < 0.52
    ? out.copy(LUSH).lerp(OLIVE, t / 0.52)
    : out.copy(OLIVE).lerp(GOLD, (t - 0.52) / 0.48);
}

/** How much a patch of the meadow has worn through to earth, 0..1. */
export function soilAt(x: number, z: number): number {
  const n =
    vnoise(61, x, z, 8.5) * 0.58 +
    vnoise(63, x, z, 3.1) * 0.29 +
    vnoise(67, x, z, 1.3) * 0.13;
  const t = Math.min(1, Math.max(0, (n - 0.56) / 0.14));
  return t * t * (3 - 2 * t);
}
