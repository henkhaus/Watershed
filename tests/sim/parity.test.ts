import { describe, expect, it } from 'vitest';
import { NN, Sim, type World, biomeName, routeGraph, settlementList } from '../../src/sim';
import { type Oracle, loadOracle, oracleSettlementList } from './oracle';

/** Compare two typed arrays exactly and report the first difference. */
function same(name: string, a: ArrayLike<number>, b: ArrayLike<number>): void {
  let diff = -1,
    count = 0;
  for (let i = 0; i < a.length; i++)
    if (!Object.is(a[i], b[i])) {
      if (diff < 0) diff = i;
      count++;
    }
  expect(count, `${name}: ${count} cells differ, first at ${diff} (${a[diff]} vs ${b[diff]})`).toBe(
    0,
  );
}

function oracleGraph(o: Oracle): string {
  const part = (m: Map<number, number>) =>
    [...m.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([k, v]) => `${Math.floor(k / NN)}-${k % NN}:${v}`)
      .join(',');
  return `roads ${part(o.EDGES)} rails ${part(o.RAILS)}`;
}

function compareLand(W: World, o: Oracle): void {
  same('H', W.H, o.H);
  same('RAIN', W.RAIN, o.RAIN);
  same('F', W.F, o.F);
  same('REC', W.REC, o.REC);
  same('ACC', W.ACC, o.ACC);
  same('KIND', W.KIND, o.KIND);
  same('CV', W.CV, o.CV);
  same('HD', W.HD, o.HD);
  same('DW', W.DW, o.DW);
  same('FEAT', W.FEAT, o.FEAT);
  same('SUIT', W.SUIT, o.SUIT);
}

function compareHistory(W: World, o: Oracle): void {
  expect(W.year).toBe(o.year());
  expect(W.events.map((e) => `${e.year} ${e.text}`)).toEqual(o.log);
  expect(settlementList(W).split(';')).toEqual(oracleSettlementList(o).split(';'));
  expect(routeGraph(W)).toBe(oracleGraph(o));
  same('ROAD', W.ROAD, o.ROAD);
  same('RAILC', W.RAILC, o.RAILC);
  same('FARM', W.FARM, o.FARM);
  same('BUILT', W.BUILT, o.BUILT);
}

function runBoth(sim: Sim, o: Oracle, untilYear: number): void {
  while (sim.world.year < untilYear) {
    sim.tick();
    o.step();
  }
}

describe('port matches the prototype exactly', () => {
  const o = loadOracle();

  it('seed 20261204: land, full history, then edits', () => {
    const seed = 20261204;
    const sim = new Sim(seed, { classic: true });
    o.newWorld(seed, sim.world.H);
    const W = sim.world;
    compareLand(W, o);
    for (let k = 0; k < NN; k += 97) expect(biomeName(W, k)).toBe(o.biomeName(k));

    runBoth(sim, o, 1400);
    compareHistory(W, o);

    // A mountain stroke in the early years, as a player would make it.
    sim.apply({ type: 'beginStroke', x: 150.25, z: 96.5 });
    o.beginStroke('mountain', 150.25, 96.5, 12, 5);
    for (let n = 0; n < 40; n++) {
      const x = 150.25 + n * 0.5,
        z = 96.5 + n * 0.25,
        dt = 0.016 + (n % 3) * 0.001;
      sim.apply({ type: 'sculpt', tool: 'mountain', x, z, radius: 12, strength: 1, dt });
      o.moveStroke(x, z);
      o.sculpt(dt);
    }
    same('HD during stroke', W.HD, o.HD);
    sim.apply({ type: 'endStroke' });
    o.endStroke();
    compareLand(W, o);

    runBoth(sim, o, 2026);
    compareHistory(W, o);
    expect(W.setts.length).toBeGreaterThan(10);

    // Change the climate in the present day and keep going.
    sim.apply({ type: 'setClimate', windB: 135, rainK: 1.2, tempK: 0.5 });
    o.setClimate(135, 1.2, 0.5);
    compareLand(W, o);
    runBoth(sim, o, 2080);
    compareHistory(W, o);
  });

  it('seed 4242: every brush, undo, weather and restart', () => {
    const seed = 4242;
    const sim = new Sim(seed, { classic: true });
    o.newWorld(seed, sim.world.H);
    const W = sim.world;
    compareLand(W, o);
    runBoth(sim, o, 1900);
    compareHistory(W, o);

    const tools = ['hills', 'lower', 'smooth', 'flatten', 'mountain'] as const;
    tools.forEach((tool, t) => {
      const x = 70 + t * 28.5,
        z = 80 + t * 22.25,
        radius = 6 + t * 5,
        str = 3 + t * 2;
      sim.apply({ type: 'beginStroke', x, z });
      o.beginStroke(tool, x, z, radius, str);
      for (let n = 0; n < 25; n++) {
        sim.apply({ type: 'sculpt', tool, x: x + n, z, radius, strength: str / 5, dt: 0.02 });
        o.moveStroke(x + n, z);
        o.sculpt(0.02);
      }
      sim.apply({ type: 'endStroke' });
      o.endStroke();
      runBoth(sim, o, W.year + 6);
    });
    compareLand(W, o);
    compareHistory(W, o);

    sim.apply({ type: 'undo' });
    o.undo();
    compareLand(W, o);

    // The port's weather stream is seed * 13 + 11 for the first pass.
    sim.apply({ type: 'weather' });
    o.weather(seed * 13 + 11, 40000);
    compareLand(W, o);
    runBoth(sim, o, 2040);
    compareHistory(W, o);

    sim.apply({ type: 'restartHistory' });
    o.restart();
    runBoth(sim, o, 2000);
    compareHistory(W, o);
  });
});
