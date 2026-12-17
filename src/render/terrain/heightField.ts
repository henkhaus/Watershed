import { N, type World, hash } from '../../sim';

/** Size of the tiling detail texture. */
export const DETAIL_SIZE = 128;
/** Sim cells covered by one repeat of the height detail. */
export const DETAIL_HEIGHT_SPAN = 6;
/** Height detail amplitude in height units (about 15 m). */
export const DETAIL_HEIGHT_AMP = 0.14;

/** Periodic value noise on a lattice of period P. */
function pnoise(x: number, y: number, P: number, seed: number): number {
  const xi = Math.floor(x),
    yi = Math.floor(y),
    xf = x - xi,
    yf = y - yi,
    u = xf * xf * (3 - 2 * xf),
    v = yf * yf * (3 - 2 * yf),
    m = (a: number) => ((a % P) + P) % P;
  const a = hash(m(xi), m(yi), seed),
    b = hash(m(xi + 1), m(yi), seed),
    c = hash(m(xi), m(yi + 1), seed),
    d = hash(m(xi + 1), m(yi + 1), seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/**
 * Tiling detail texture, RGBA8.
 * R: soft patches (color variation). G: fine speckle. B: wavy bands (rock strata). A: height detail.
 */
export function makeDetailData(): Uint8Array {
  const S = DETAIL_SIZE,
    d = new Uint8Array(S * S * 4);
  const cl = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const p = (y * S + x) * 4,
        u = x / S,
        v = y / S;
      d[p] = cl(pnoise(u * 4, v * 4, 4, 11) * 0.6 + pnoise(u * 8, v * 8, 8, 12) * 0.4);
      d[p + 1] = cl(pnoise(u * 32, v * 32, 32, 13) * 0.6 + hash(x, y, 14) * 0.4);
      d[p + 2] = cl(pnoise(u * 8, v * 8, 8, 15) * 0.7 + pnoise(u * 16, v * 16, 16, 16) * 0.3);
      d[p + 3] = cl(pnoise(u * 8, v * 8, 8, 17) * 0.65 + pnoise(u * 16, v * 16, 16, 18) * 0.35);
    }
  return d;
}

/**
 * Catmull-Rom interpolation of a sim field at grid coordinates. It passes exactly through the
 * cell values, so the display surface agrees with the sim at every cell.
 */
export function catmullRom(F: Float32Array, gx: number, gz: number): number {
  gx = Math.max(0, Math.min(N - 1, gx));
  gz = Math.max(0, Math.min(N - 1, gz));
  const i = Math.floor(gx),
    j = Math.floor(gz),
    fx = gx - i,
    fz = gz - j;
  const w = (f: number) => [
    ((-0.5 * f + 1) * f - 0.5) * f,
    (1.5 * f - 2.5) * f * f + 1,
    ((-1.5 * f + 2) * f + 0.5) * f,
    (0.5 * f - 0.5) * f * f,
  ];
  const wx = w(fx),
    wz = w(fz);
  let s = 0;
  for (let b = 0; b < 4; b++) {
    const y = Math.max(0, Math.min(N - 1, j + b - 1));
    for (let a = 0; a < 4; a++) {
      const x = Math.max(0, Math.min(N - 1, i + a - 1));
      s += F[y * N + x] * wx[a] * wz[b];
    }
  }
  return s;
}

function bilinear(F: Float32Array, gx: number, gz: number): number {
  gx = Math.max(0, Math.min(N - 1.001, gx));
  gz = Math.max(0, Math.min(N - 1.001, gz));
  const i = gx | 0,
    j = gz | 0,
    fx = gx - i,
    fz = gz - j,
    k = j * N + i;
  return (
    F[k] * (1 - fx) * (1 - fz) +
    F[k + 1] * fx * (1 - fz) +
    F[k + N] * (1 - fx) * fz +
    F[k + N + 1] * fx * fz
  );
}

/** Bilinear, wrapping read of the detail texture's height channel, 0 to 1. */
function detailAt(detail: Uint8Array, gx: number, gz: number): number {
  const S = DETAIL_SIZE,
    u = (gx / DETAIL_HEIGHT_SPAN) * S - 0.5,
    v = (gz / DETAIL_HEIGHT_SPAN) * S - 0.5,
    x0 = Math.floor(u),
    y0 = Math.floor(v),
    fx = u - x0,
    fy = v - y0,
    m = (a: number) => ((a % S) + S) % S,
    at = (x: number, y: number) => detail[(m(y) * S + m(x)) * 4 + 3] / 255;
  return (
    at(x0, y0) * (1 - fx) * (1 - fy) +
    at(x0 + 1, y0) * fx * (1 - fy) +
    at(x0, y0 + 1) * (1 - fx) * fy +
    at(x0 + 1, y0 + 1) * fx * fy
  );
}

/**
 * The display surface height at grid coordinates: the same function the vertex shader
 * evaluates. Used on the CPU to stand trees and buildings on the ground.
 */
export function displayHeight(
  W: World,
  detail: Uint8Array,
  mask: Float32Array,
  detailOn: boolean,
  gx: number,
  gz: number,
): number {
  let h = catmullRom(W.HD, gx, gz);
  if (detailOn)
    h += (detailAt(detail, gx, gz) - 0.5) * 2 * DETAIL_HEIGHT_AMP * bilinear(mask, gx, gz);
  return h;
}
