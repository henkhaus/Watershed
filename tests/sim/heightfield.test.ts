import { describe, expect, it } from 'vitest';
import { catmullRom, displayHeight, makeDetailData } from '../../src/render/terrain/heightField';
import { N, NN, Sim } from '../../src/sim';

describe('display height', () => {
  const W = new Sim(20261204).world;

  it('passes exactly through the sim heights at every cell', () => {
    let worst = 0;
    for (let k = 0; k < NN; k += 7)
      worst = Math.max(worst, Math.abs(catmullRom(W.HD, k % N, (k / N) | 0) - W.HD[k]));
    expect(worst).toBeLessThan(1e-5);
  });

  it('stays close to the sim surface between cells', () => {
    // Catmull-Rom can overshoot a little next to cliffs and river trenches, never by much.
    let worst = 0;
    for (let j = 8; j < N - 8; j += 3)
      for (let i = 8; i < N - 8; i += 3) {
        const k = j * N + i;
        const lo = Math.min(W.HD[k], W.HD[k + 1], W.HD[k + N], W.HD[k + N + 1]),
          hi = Math.max(W.HD[k], W.HD[k + 1], W.HD[k + N], W.HD[k + N + 1]);
        const h = catmullRom(W.HD, i + 0.5, j + 0.5);
        worst = Math.max(worst, lo - h, h - hi);
      }
    expect(worst).toBeLessThan(1.5);
  });

  it('adds no detail where the mask is zero, so coasts and rivers do not move', () => {
    const detail = makeDetailData();
    const none = new Float32Array(NN);
    const all = new Float32Array(NN).fill(1);
    let moved = 0,
      maxDetail = 0;
    for (let n = 0; n < 500; n++) {
      const x = 20 + ((n * 37.3) % 200),
        z = 20 + ((n * 91.7) % 200);
      const base = catmullRom(W.HD, x, z);
      moved = Math.max(moved, Math.abs(displayHeight(W.HD, detail, none, true, x, z) - base));
      maxDetail = Math.max(
        maxDetail,
        Math.abs(displayHeight(W.HD, detail, all, true, x, z) - base),
      );
    }
    expect(moved).toBe(0);
    expect(maxDetail).toBeGreaterThan(0.01);
    expect(maxDetail).toBeLessThanOrEqual(0.14 + 1e-9);
  });
});
