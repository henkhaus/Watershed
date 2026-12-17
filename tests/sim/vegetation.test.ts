import { describe, expect, it } from 'vitest';
import { N, Sim, temp } from '../../src/sim';
import {
  BROADLEAF,
  CONIFER,
  SHRUB,
  TILES,
  type TreeSpot,
  tileTrees,
  tileUse,
  treeCapacity,
} from '../../src/render/vegetation/placement';

const all = (W: Sim['world'], keep = 1): TreeSpot[] => {
  const out: TreeSpot[] = [];
  for (let t = 0; t < TILES * TILES; t++) out.push(...tileTrees(W, t, keep));
  return out;
};
const cellOf = (s: TreeSpot) => Math.round(s.gz) * N + Math.round(s.gx);

describe('tree placement', () => {
  const sim = Sim.replay(20261204, [], 1900);
  const W = sim.world;
  const spots = all(W);

  it('is the same every time for the same world', () => {
    expect(all(W)).toEqual(spots);
    expect(spots.length).toBeGreaterThan(5000);
  });

  it('keeps off water, farms, lots and roads', () => {
    let farms = 0;
    for (let k = 0; k < N * N; k++) if (W.FARM[k]) farms++;
    expect(farms).toBeGreaterThan(50);
    for (const s of spots) {
      const k = cellOf(s);
      expect(W.KIND[k]).toBe(0);
      expect(W.FARM[k] + W.BUILT[k] + W.ROAD[k]).toBe(0);
    }
    // Clearing land only ever removes trees.
    expect(spots.length).toBeLessThan(treeCapacity(W));
  });

  it('puts each species in its climate', () => {
    const mean = (sp: number, f: (k: number) => number) => {
      const v = spots.filter((s) => s.species === sp).map((s) => f(cellOf(s)));
      expect(v.length, `species ${sp}`).toBeGreaterThan(20);
      return v.reduce((a, b) => a + b, 0) / v.length;
    };
    expect(mean(CONIFER, (k) => temp(W, k))).toBeLessThan(mean(BROADLEAF, (k) => temp(W, k)));
    expect(mean(SHRUB, (k) => W.RAIN[k])).toBeLessThan(mean(BROADLEAF, (k) => W.RAIN[k]));
  });

  it('thins evenly to a budget and only ever removes trees', () => {
    const half = all(W, 0.5);
    expect(half.length).toBeGreaterThan(spots.length * 0.4);
    expect(half.length).toBeLessThan(spots.length * 0.6);
    const key = (s: TreeSpot) => `${s.gx},${s.gz}`;
    const full = new Set(spots.map(key));
    for (const s of half) expect(full.has(key(s))).toBe(true);
  });

  it('flags only the tiles where land use changed', () => {
    const before = tileUse(W);
    let k = 0;
    while (W.FARM[k] || W.BUILT[k] || W.ROAD[k]) k++;
    W.FARM[k] = 1;
    const after = tileUse(W);
    W.FARM[k] = 0;
    let changed = 0;
    for (let t = 0; t < before.length; t++) if (before[t] !== after[t]) changed++;
    expect(changed).toBe(1);
  });
});
