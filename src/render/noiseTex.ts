import { hash } from '../sim';

/** Value noise that repeats every `period` lattice cells. Returns 0 to 1. */
function tileNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x),
    yi = Math.floor(y),
    fx = x - xi,
    fy = y - yi,
    ux = fx * fx * (3 - 2 * fx),
    uy = fy * fy * (3 - 2 * fy),
    m = (a: number) => ((a % period) + period) % period,
    at = (a: number, b: number) => hash(m(a), m(b), seed);
  const a = at(xi, yi),
    b = at(xi + 1, yi),
    c = at(xi, yi + 1),
    d = at(xi + 1, yi + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * A size x size field of tiling fractal noise, 0 to 1. `base` is the number of lattice cells
 * across the tile at the first octave.
 */
export function tileFbm(size: number, base: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let s = 0,
        a = 0.5,
        n = 0,
        p = base;
      for (let o = 0; o < octaves; o++) {
        s += a * tileNoise((x / size) * p, (y / size) * p, p, seed + o * 17);
        n += a;
        a *= 0.5;
        p *= 2;
      }
      out[y * size + x] = s / n;
    }
  return out;
}

/**
 * RGBA8 data for a tiling height field: R and G hold the slope in x and y around 0.5, B the
 * height. Used for water ripples.
 */
export function slopeData(h: Float32Array, size: number, gain: number): Uint8Array {
  const out = new Uint8Array(size * size * 4),
    w = (a: number) => (a + size) % size,
    b = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const p = (y * size + x) * 4,
        dx = h[y * size + w(x + 1)] - h[y * size + w(x - 1)],
        dy = h[w(y + 1) * size + x] - h[w(y - 1) * size + x];
      out[p] = b(0.5 + dx * gain);
      out[p + 1] = b(0.5 + dy * gain);
      out[p + 2] = b(h[y * size + x]);
      out[p + 3] = 255;
    }
  return out;
}
