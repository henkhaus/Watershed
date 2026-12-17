import { describe, expect, it } from 'vitest';
import { KIND_LAND, KIND_RIVER, KIND_SEA, N, NN, Sim, heightAt, tierOf } from '../../src/sim';
import { fbm, hash, ridged, sstep, vnoise } from '../../src/sim/noise';
import { Rng } from '../../src/sim/rng';

describe('rng', () => {
  it('is repeatable and stays in [0, 1)', () => {
    const a = new Rng(42),
      b = new Rng(42);
    for (let i = 0; i < 1000; i++) {
      const v = a.next();
      expect(v).toBe(b.next());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
  it('can resume from saved state', () => {
    const a = new Rng(9);
    a.next();
    const b = new Rng(0);
    b.state = a.state;
    expect(b.next()).toBe(a.next());
  });
});

describe('noise', () => {
  it('stays in range', () => {
    for (let i = 0; i < 500; i++) {
      const x = i * 0.37,
        y = i * 0.91;
      for (const v of [hash(i, i * 7, 3), vnoise(x, y, 1), fbm(x, y, 5, 2), ridged(x, y, 4, 3)]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });
  it('smoothstep clamps', () => {
    expect(sstep(0, 1, -1)).toBe(0);
    expect(sstep(0, 1, 2)).toBe(1);
    expect(sstep(0, 1, 0.5)).toBe(0.5);
  });
});

describe('world', () => {
  const sim = new Sim(20261204);
  const W = sim.world;

  it('is an island: the map edge is sea', () => {
    for (let i = 0; i < N; i++) {
      expect(W.KIND[i]).toBe(KIND_SEA);
      expect(W.KIND[(N - 1) * N + i]).toBe(KIND_SEA);
    }
  });
  it('water always flows downhill on the filled surface', () => {
    for (let k = 0; k < NN; k++) if (W.REC[k] >= 0) expect(W.F[W.REC[k]]).toBeLessThan(W.F[k]);
  });
  it('has land, rivers and nothing settled before history starts', () => {
    let land = 0,
      river = 0;
    for (let k = 0; k < NN; k++) {
      if (W.KIND[k] === KIND_LAND) land++;
      if (W.KIND[k] === KIND_RIVER) river++;
    }
    expect(land).toBeGreaterThan(NN * 0.2);
    expect(river).toBeGreaterThan(100);
    expect(W.setts.length).toBe(0);
    expect(W.year).toBe(800);
  });
  it('heights stay within the sculpt clamp after a long stroke', () => {
    sim.apply({ type: 'beginStroke', x: 128, z: 128 });
    for (let n = 0; n < 600; n++)
      sim.apply({
        type: 'sculpt',
        tool: 'mountain',
        x: 128,
        z: 128,
        radius: 20,
        strength: 2,
        dt: 0.05,
      });
    sim.apply({ type: 'endStroke' });
    let max = -99;
    for (let k = 0; k < NN; k++) max = Math.max(max, W.H[k]);
    expect(max).toBe(60);
    expect(heightAt(W, -1, 5)).toBeNull();
  });
  it('undo restores the land', () => {
    const before = new Sim(20261204).world.H;
    sim.apply({ type: 'undo' });
    expect(Array.from(W.H.subarray(0, 4000))).toEqual(Array.from(before.subarray(0, 4000)));
    expect(sim.canUndo()).toBe(false);
  });
  it('tiers follow the spec', () => {
    expect([
      tierOf(199),
      tierOf(200),
      tierOf(999),
      tierOf(1000),
      tierOf(5999),
      tierOf(6000),
    ]).toEqual([0, 0 + 1, 1, 2, 2, 3]);
  });
});
