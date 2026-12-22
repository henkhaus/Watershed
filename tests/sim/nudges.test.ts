import { describe, expect, it } from 'vitest';
import { N, NN, Sim, hashWorld, slope } from '../../src/sim';

const SEED = 20261204;
const last = (sim: Sim): string => sim.world.events.at(-1)?.text ?? '';

/** A firm, empty land cell well away from every place. */
function openGround(sim: Sim): number {
  const W = sim.world;
  for (let k = 0; k < NN; k++) {
    const i = k % N,
      j = (k / N) | 0;
    if (i < 8 || j < 8 || i >= N - 8 || j >= N - 8) continue;
    if (W.KIND[k] !== 0 || W.H[k] < 0.4 || W.H[k] > 4 || slope(W, k) > 0.5) continue;
    if (W.setts.some((s) => Math.hypot(s.i - i, s.j - j) < 9)) continue;
    return k;
  }
  throw new Error('no open ground');
}

describe('nudges', () => {
  it('raises an abbey, and the towns near it gain room', () => {
    const sim = Sim.replay(SEED, [], 1300);
    const k = openGround(sim);
    sim.apply({ type: 'nudge', kind: 'abbey', x: k % N, z: (k / N) | 0 });
    const a = sim.world.setts.find((s) => s.type === 'abbey');
    expect(a).toBeDefined();
    expect(last(sim)).toContain(a!.name);
    for (let n = 0; n < 40; n++) sim.tick();
    expect(sim.world.setts.includes(a!)).toBe(true);
    expect(a!.pop).toBeGreaterThan(40);
  });

  it('founds a town in the hills that history would have passed by, and it lasts', () => {
    const sim = Sim.replay(467923, [], 1300);
    const W = sim.world;
    // High, unappealing ground away from everything.
    let k = -1;
    for (let q = 0; q < NN && k < 0; q++) {
      const i = q % N,
        j = (q / N) | 0;
      if (W.KIND[q] !== 0 || W.H[q] < 6 || W.SUIT[q] > 0.2 || slope(W, q) > 0.8) continue;
      if (W.setts.every((t) => Math.hypot(t.i - i, t.j - j) > 12)) k = q;
    }
    expect(k).toBeGreaterThan(0);
    sim.apply({ type: 'nudge', kind: 'town', x: k % N, z: (k / N) | 0 });
    const s = W.setts.find((t) => t.planted)!;
    expect(s.type).toBe('town');
    expect(last(sim)).toContain(s.name);
    while (W.year < 2026) sim.tick();
    expect(W.setts.includes(s)).toBe(true);
    expect(s.ruin).toBe(false);
    expect(s.pop).toBeGreaterThan(150);
    sim.apply({ type: 'nudge', kind: 'town', x: s.i + 1, z: s.j });
    expect(last(sim)).toBe('That is too close to another place for a town');
  });

  it('opens a mine before its time', () => {
    const sim = Sim.replay(SEED, [], 1300);
    const k = openGround(sim);
    sim.apply({ type: 'nudge', kind: 'mine', x: k % N, z: (k / N) | 0 });
    expect(sim.world.setts.some((s) => s.type === 'mine')).toBe(true);
  });

  it('says why when the ground will not do', () => {
    const sim = Sim.replay(SEED, [], 1300);
    const n = sim.world.setts.length;
    sim.apply({ type: 'nudge', kind: 'abbey', x: 4, z: 4 });
    expect(sim.world.setts.length).toBe(n);
    expect(last(sim)).toBe('There is no firm ground for an abbey there');
    sim.apply({ type: 'nudge', kind: 'bridge', x: sim.world.setts[0].i, z: sim.world.setts[0].j });
    expect(last(sim)).toContain('A bridge needs water');
  });

  it('gives a waterside town harbor works and more room', () => {
    const sim = Sim.replay(SEED, [], 1500);
    const t = sim.world.setts.find((s) => s.type === 'town' && !s.ruin && (s.feat & 37) !== 0)!;
    const cap = t.cap;
    sim.apply({ type: 'nudge', kind: 'harbor', x: t.i + 1, z: t.j });
    expect(t.harbor).toBe(true);
    expect(t.cap).toBeGreaterThan(cap * 1.4);
  });

  it('lays a railway ahead of its time', () => {
    const sim = Sim.replay(SEED, [], 1600);
    const t = sim.world.setts
      .filter((s) => s.type === 'town' && !s.ruin)
      .sort((a, b) => b.pop - a.pop)[0];
    sim.apply({ type: 'nudge', kind: 'rail', x: t.i, z: t.j });
    expect(sim.world.rails.size).toBeGreaterThan(0);
    expect(t.rail).toBe(true);
  });

  it('bridges a river and keeps the crossing when the land is recomputed', () => {
    const sim = Sim.replay(SEED, [], 1500);
    const W = sim.world;
    // The widest stretch of lake or sea that a short bridge can still span.
    let k = -1;
    for (let q = 0; q < NN && k < 0; q++) {
      const i = q % N;
      if (W.KIND[q] !== 1 || i < 6 || i >= N - 6) continue;
      if (W.KIND[q - 2] === 0 && W.KIND[q + 2] === 0 && W.KIND[q - 1] === 1) k = q;
    }
    if (k < 0) for (let q = 0; q < NN && k < 0; q++) if (W.KIND[q] === 3) k = q;
    sim.apply({ type: 'nudge', kind: 'bridge', x: k % N, z: (k / N) | 0 });
    expect(last(sim).toLowerCase()).toContain('bridge now');
    expect(W.BRIDGE[k]).toBe(1);
    expect(W.ROAD[k]).toBeGreaterThan(0);
    sim.apply({ type: 'setClimate', windB: W.windB, rainK: W.rainK + 0.1, tempK: W.tempK });
    expect(W.ROAD[k]).toBeGreaterThan(0);
  });
});

describe('rewind and restore', () => {
  const a = Sim.replay(SEED, [], 1300);
  const k = openGround(a);
  a.apply({ type: 'nudge', kind: 'abbey', x: k % N, z: (k / N) | 0 });
  while (a.world.year < 1500) a.tick();
  const t = a.world.setts.find((s) => s.type === 'town' && !s.ruin)!;
  a.apply({ type: 'favor', id: t.id });
  while (a.world.year < 1700) a.tick();

  it('restores a saved world exactly', () => {
    const b = Sim.restore(SEED, a.log, a.world.tickCount);
    expect(b.world.year).toBe(a.world.year);
    expect(hashWorld(b.world)).toEqual(hashWorld(a.world));
    expect(b.log).toEqual(a.log);
  });

  it('rewinds to a year, keeping what came before and dropping what came after', () => {
    const b = Sim.rewind(SEED, a.log, 1400);
    expect(b.world.year).toBe(1400);
    expect(b.log.length).toBe(1);
    expect(b.world.favored).toBe(0);
    expect(b.world.setts.some((s) => s.type === 'abbey')).toBe(true);
    expect(hashWorld(b.world)).toEqual(hashWorld(Sim.replay(SEED, a.log.slice(0, 1), 1400).world));
  });

  it('rewinds within the latest history after a restart', () => {
    const c = Sim.restore(SEED, a.log, a.world.tickCount);
    c.apply({ type: 'restartHistory' });
    while (c.world.year < 1200) c.tick();
    const d = Sim.rewind(SEED, c.log, 1000);
    expect(d.world.year).toBe(1000);
    expect(d.log.at(-1)!.cmd.type).toBe('restartHistory');
    expect(d.world.setts.some((s) => s.type === 'abbey')).toBe(false);
  });
});
