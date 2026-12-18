import { describe, expect, it } from 'vitest';
import { KIND_RIVER, N, NN, Sim } from '../../src/sim';
import { crossesWater, routeNetwork } from '../../src/render/networks/graph';
import { TOWN_COLORS, layoutTowns, roadSide } from '../../src/render/towns/layout';

// The world from the ski screenshot: a fixed mountain stroke gives it a ski resort and mines.
function world() {
  const sim = new Sim(20261204);
  while (sim.world.tickCount < 10) sim.tick();
  sim.apply({ type: 'beginStroke', x: 150, z: 110 });
  for (let n = 0; n < 90; n++)
    sim.apply({
      type: 'sculpt',
      tool: 'mountain',
      x: 150 + n * 0.4,
      z: 110 + n * 0.15,
      radius: 16,
      strength: 1.6,
      dt: 1 / 60,
    });
  sim.apply({ type: 'endStroke' });
  while (sim.world.year < 2026) sim.tick();
  return sim.world;
}

describe('town layout', () => {
  const W = world();
  const { buildings, piers } = layoutTowns(W);

  it('is the same every time and accounts for every lot', () => {
    expect(layoutTowns(W).buildings).toEqual(buildings);
    const landmarks = buildings.filter((b) => b.landmark);
    const landmarkCells = new Set(landmarks.map((b) => b.gz * N + b.gx));
    let replaced = 0;
    for (let n = 0; n < W.lots.count; n++) if (landmarkCells.has(W.lots.cell[n])) replaced++;
    expect(buildings.length).toBe(W.lots.count - replaced + landmarks.length);
    expect(W.lots.count).toBeGreaterThan(1000);
  });

  it('turns buildings beside a road to face it', () => {
    let checked = 0;
    for (const b of buildings) {
      if (b.landmark) continue;
      const k = Math.round(b.gz) * N + Math.round(b.gx),
        side = roadSide(W, k);
      if (!side) continue;
      // The front looks along +z before turning, so after turning it looks along (sin, cos).
      const facing = Math.sin(b.rot) * side[0] + Math.cos(b.rot) * side[1];
      expect(facing).toBeGreaterThan(0.95);
      checked++;
    }
    expect(checked).toBeGreaterThan(500);
  });

  it('gives each kind of settlement its landmark and colors', () => {
    const want: Record<string, string> = {
      ski: 'lodge',
      mine: 'headframe',
      pass: 'inn',
      beach: 'pavilion',
    };
    const seen = new Set<string>();
    W.setts.forEach((s, si) => {
      if (s.ruin) return;
      const mine = buildings.filter((b) => b.sett === si),
        marks = mine.map((b) => b.landmark).filter(Boolean);
      if (s.type === 'town') {
        if (s.tier >= 1) expect(marks, s.name).toContain('church');
        if (s.tier >= 3) expect(marks, s.name).toContain('market');
        if (s.tier === 0) expect(marks).toEqual([]);
      } else expect(marks, s.name).toEqual([want[s.type]]);
      seen.add(s.type);
      const walls = TOWN_COLORS[s.type].walls;
      for (const b of mine)
        if (!b.landmark && b.shape !== 'block') expect(walls).toContainEqual(b.wall);
    });
    expect(seen.has('town')).toBe(true);
    expect(seen.has('ski')).toBe(true);
  });

  it('builds piers from land out over open water', () => {
    expect(piers.length).toBeGreaterThan(0);
    for (const p of piers) {
      const land = Math.round(p.z0) * N + Math.round(p.x0),
        end = Math.round(p.z1) * N + Math.round(p.x1);
      expect(W.KIND[land]).toBe(0);
      expect(W.KIND[end] === 1 || W.KIND[end] === 2).toBe(true);
    }
  });
});

describe('route network', () => {
  const W = world();
  // The plain graph: one drawn edge per sim edge. Hairpins are checked on their own below.
  const { nodes, edges } = routeNetwork(W, false);

  it('lays steep road stretches out as hairpins that stay near their cells and off water', () => {
    const laid = routeNetwork(W);
    expect(laid.edges.length).toBeGreaterThan(edges.length);
    for (const n of laid.nodes.slice(nodes.length)) {
      expect(Math.abs(n.x - (n.k % N))).toBeLessThanOrEqual(0.5);
      expect(Math.abs(n.z - ((n.k / N) | 0))).toBeLessThanOrEqual(0.5);
      expect(crossesWater(W, n.k)).toBe(false);
    }
    for (const e of laid.edges)
      expect(e.bridge).toBe(
        crossesWater(W, laid.nodes[e.a].k) || crossesWater(W, laid.nodes[e.b].k),
      );
  });

  it('draws every road and rail edge once', () => {
    expect(edges.length).toBe(W.edges.size + W.rails.size);
    const roads = new Set(
      edges
        .filter((e) => e.cls < 4)
        .map((e) => {
          const a = nodes[e.a].k,
            b = nodes[e.b].k;
          return Math.min(a, b) * NN + Math.max(a, b);
        }),
    );
    for (const key of W.edges.keys()) expect(roads.has(key)).toBe(true);
  });

  it('keeps relaxed nodes close to their cells', () => {
    for (const n of nodes) {
      // Half a cell of relaxing, plus the step a railway takes to run beside a shared road.
      expect(Math.abs(n.x - (n.k % N))).toBeLessThanOrEqual(0.85);
      expect(Math.abs(n.z - ((n.k / N) | 0))).toBeLessThanOrEqual(0.85);
    }
  });

  it('keeps routes on the ground where a river bank has no channel', () => {
    for (let k = 0; k < NN; k++)
      if (W.KIND[k] === KIND_RIVER && W.ACC[k] <= W.riverThr)
        expect(crossesWater(W, k)).toBe(false);
  });

  it('marks as bridges exactly the edges that touch water', () => {
    let bridges = 0;
    for (const e of edges) {
      const wet = crossesWater(W, nodes[e.a].k) || crossesWater(W, nodes[e.b].k);
      expect(e.bridge).toBe(wet);
      if (wet) bridges++;
    }
    expect(bridges).toBeGreaterThan(0);
  });
});
