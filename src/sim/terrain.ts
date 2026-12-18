import { N, NN, type World, refreshDisplayHeight } from './grid';
import { fbm, ridged, sstep, vnoise } from './noise';
import { Rng } from './rng';

export type SculptTool = 'mountain' | 'hills' | 'lower' | 'smooth' | 'flatten';

/** Fill H for a seed: warped island mask, base relief, mountains, sunk edges, then erosion. */
export function generate(W: World, s: number): void {
  W.seed = s;
  const H = W.H;
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = i / N,
        z = j / N,
        wx = fbm(x * 2 + 5, z * 2, 3, s + 90) - 0.5,
        wz = fbm(x * 2, z * 2 + 5, 3, s + 91) - 0.5;
      const d = Math.hypot(x - 0.5 + wx * 0.35, z - 0.5 + wz * 0.35) * 2;
      const e = (fbm(x * 3, z * 3, 6, s) - 0.5) * 2.4 + 0.55 - d * d * 1.1;
      let h = e * 14;
      if (e > 0) {
        const m = sstep(0.36, 0.58, fbm(x * 1.6 + 3, z * 1.6, 3, s + 7));
        h +=
          ranges(x, z, s) * m * RANGE_HEIGHT * sstep(0, 0.25, e) +
          fbm(x * 9, z * 9, 2, s + 20) * 1.3;
      }
      const edge = Math.min(i, j, N - 1 - i, N - 1 - j);
      if (edge < 14) h = Math.min(h, -8 + (h + 8) * sstep(0, 14, edge));
      H[j * N + i] = Math.max(-12, h);
    }
  settle(H, TALUS, 48);
  droplets(W, 30000, new Rng(s * 7 + 3));
  // Rain cuts gullies with walls steeper than rock holds. Let those slump a little too.
  settle(H, TALUS * 1.25, 12);
  // Last, wear the land a little so flanks read as slopes with ridges, not as a field of bumps.
  soften(H, 0.35, 2);
}

/** Height of the tallest ranges above their base, in vertical units (110 m each). */
const RANGE_HEIGHT = 44;
/** Steepest slope loose rock holds, in vertical units per cell: about 46 degrees. */
const TALUS = 1.9;

/**
 * Mountain ranges, 0 to 1. Ridged noise bent by a slow warp so crests curve, broad at the base,
 * with finer ridges only near the crests so valleys stay smooth. An intentional change from the
 * prototype, whose ranges came out as needles at this fidelity.
 */
function ranges(x: number, z: number, s: number): number {
  const wx = x * 2.7 + (fbm(x * 2.2 + 11, z * 2.2, 2, s + 41) - 0.5) * 0.9,
    wz = z * 2.7 + (fbm(x * 2.2, z * 2.2 + 11, 2, s + 42) - 0.5) * 0.9;
  let t = 0,
    a = 0.5,
    f = 1,
    n = 0,
    w = 1;
  // Three layers: a fourth, at about ten cells a ridge, covered the flanks in small knobs.
  for (let i = 0; i < 3; i++) {
    const r = 1 - Math.abs(vnoise(wx * f, wz * f, s + 13 + i * 31) * 2 - 1),
      v = r * r;
    t += a * v * w;
    n += a;
    // The next, finer layer only shows where this one is high.
    w = Math.min(1, v * 1.5);
    a *= 0.4;
    f *= 2.07;
  }
  return Math.pow(t / n, 1.3);
}

/** Blend each hill cell part of the way toward the mean of its 3 x 3 neighborhood. */
function soften(H: Float32Array, amount: number, rounds: number): void {
  const next = new Float32Array(NN);
  for (let r = 0; r < rounds; r++) {
    next.set(H);
    for (let j = 1; j < N - 1; j++)
      for (let i = 1; i < N - 1; i++) {
        const k = j * N + i;
        // Only the hills: the shore and the lowlands keep their shape.
        const hill = sstep(1.5, 5, H[k]);
        if (hill <= 0) continue;
        let sum = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) sum += H[k + dj * N + di];
        next[k] = H[k] + (sum / 9 - H[k]) * amount * hill;
      }
    H.set(next);
  }
}

// The eight neighbors and their distances.
const AROUND: [number, number, number][] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

/**
 * Let slopes steeper than the talus angle slump toward their lowest neighbor, as scree does.
 * This caps how steep generated land can be without flattening ridges or valleys.
 */
export function settle(H: Float32Array, talus: number, rounds: number): void {
  const move = new Float32Array(NN);
  for (let r = 0; r < rounds; r++) {
    move.fill(0);
    for (let j = 1; j < N - 1; j++)
      for (let i = 1; i < N - 1; i++) {
        const k = j * N + i,
          h = H[k];
        if (h <= 0) continue;
        let best = 0,
          to = -1;
        for (const [di, dj, d] of AROUND) {
          const over = (h - H[k + dj * N + di]) / d - talus;
          if (over > best) {
            best = over;
            to = k + dj * N + di;
          }
        }
        if (to < 0) continue;
        const a = best * 0.3;
        move[k] -= a;
        move[to] += a;
      }
    for (let k = 0; k < NN; k++) H[k] += move[k];
  }
}

// Erosion brush: radius-2 cone weights, normalized.
const BR: [number, number, number][] = [];
{
  let sum = 0;
  for (let dj = -2; dj <= 2; dj++)
    for (let di = -2; di <= 2; di++) {
      const w = Math.max(0, 2.2 - Math.hypot(di, dj));
      if (w > 0) {
        BR.push([di, dj, w]);
        sum += w;
      }
    }
  for (const b of BR) b[2] /= sum;
}

/** Gradient (x, z) and height of H at a fractional position. */
function hg(H: Float32Array, x: number, z: number): [number, number, number] {
  const ix = x | 0,
    iz = z | 0,
    fx = x - ix,
    fz = z - iz,
    k = iz * N + ix,
    a = H[k],
    b = H[k + 1],
    c = H[k + N],
    d = H[k + N + 1];
  return [
    (b - a) * (1 - fz) + (d - c) * fz,
    (c - a) * (1 - fx) + (d - b) * fx,
    a * (1 - fx) * (1 - fz) + b * fx * (1 - fz) + c * (1 - fx) * fz + d * fx * fz,
  ];
}

function deposit(H: Float32Array, x: number, z: number, a: number): void {
  const ix = x | 0,
    iz = z | 0,
    fx = x - ix,
    fz = z - iz,
    k = iz * N + ix;
  H[k] += a * (1 - fx) * (1 - fz);
  H[k + 1] += a * fx * (1 - fz);
  H[k + N] += a * (1 - fx) * fz;
  H[k + N + 1] += a * fx * fz;
}

function spread(H: Float32Array, x: number, z: number, a: number): void {
  const ci = Math.round(x),
    cj = Math.round(z);
  for (const b of BR) {
    const i = ci + b[0],
      j = cj + b[1];
    if (i < 0 || j < 0 || i >= N || j >= N) continue;
    H[j * N + i] -= a * b[2];
  }
}

/** Hydraulic erosion by n droplets drawn from r. */
export function droplets(W: World, n: number, r: Rng): void {
  const H = W.H;
  for (let q = 0; q < n; q++) {
    let x = 2 + r.next() * (N - 5),
      z = 2 + r.next() * (N - 5),
      dx = 0,
      dz = 0,
      sp = 1,
      w = 1,
      sed = 0;
    for (let l = 0; l < 36; l++) {
      const g = hg(H, x, z);
      dx = dx * 0.08 - g[0] * 0.92;
      dz = dz * 0.08 - g[1] * 0.92;
      const L = Math.hypot(dx, dz);
      if (L < 1e-6) break;
      dx /= L;
      dz /= L;
      const nx = x + dx,
        nz = z + dz;
      if (nx < 1 || nz < 1 || nx > N - 2 || nz > N - 2) break;
      if (g[2] < -0.3) {
        spread(H, x, z, -sed);
        break;
      }
      const dh = hg(H, nx, nz)[2] - g[2],
        cap = Math.max(-dh * sp * w * 5, 0.02);
      if (sed > cap || dh > 0) {
        const a = dh > 0 ? Math.min(dh, sed) : (sed - cap) * 0.3;
        sed -= a;
        deposit(H, x, z, a);
      } else {
        const a = Math.min((cap - sed) * 0.3, -dh);
        spread(H, x, z, a);
        sed += a;
      }
      sp = Math.sqrt(Math.max(0, sp * sp - dh * 4));
      w *= 0.97;
      x = nx;
      z = nz;
    }
  }
}

/**
 * One brush step at grid position (ci, cj). r is the radius in cells, s the strength factor
 * (panel value / 5), dt the frame time in seconds. Returns the touched rectangle, or null.
 */
export function sculpt(
  W: World,
  tool: SculptTool,
  ci: number,
  cj: number,
  r: number,
  s: number,
  dt: number,
): [number, number, number, number] | null {
  const H = W.H,
    TMP = W.TMP,
    seed = W.seed;
  const i0 = Math.max(1, Math.floor(ci - r)),
    i1 = Math.min(N - 2, Math.ceil(ci + r)),
    j0 = Math.max(1, Math.floor(cj - r)),
    j1 = Math.min(N - 2, Math.ceil(cj + r));
  if (i0 > i1 || j0 > j1) return null;
  if (tool === 'smooth')
    for (let j = j0 - 1; j <= j1 + 1; j++)
      for (let i = i0 - 1; i <= i1 + 1; i++) TMP[j * N + i] = H[j * N + i];
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(i - ci, j - cj) / r;
      if (d >= 1) continue;
      const k = j * N + i;
      const f = (1 - d * d) ** 2 * sstep(3, 14, Math.min(i, j, N - 1 - i, N - 1 - j)) * s * dt;
      if (tool === 'mountain')
        H[k] += f * 16 * (0.25 + 1.5 * ridged(i * 0.07, j * 0.07, 3, seed + 41));
      else if (tool === 'hills')
        H[k] += f * 6 * (0.7 + 0.6 * vnoise(i * 0.15, j * 0.15, seed + 43));
      else if (tool === 'lower') H[k] -= f * 9;
      else if (tool === 'smooth') {
        let a = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) a += TMP[k + dj * N + di];
        H[k] += (a / 9 - H[k]) * Math.min(1, f * 10);
      } else if (tool === 'flatten') H[k] += (W.flatT - H[k]) * Math.min(1, f * 6);
      H[k] = Math.min(60, Math.max(-14, H[k]));
    }
  refreshDisplayHeight(W, i0 - 1, j0 - 1, i1 + 1, j1 + 1);
  return [i0 - 1, j0 - 1, i1 + 1, j1 + 1];
}
