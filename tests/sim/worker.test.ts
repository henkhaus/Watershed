import { describe, expect, it } from 'vitest';
import { type Command, type World, createWorld, routeGraph, settlementList } from '../../src/sim';
import { SimHost } from '../../src/worker/host';
import { applyDiff, resetMirror } from '../../src/worker/mirror';
import { OVERLAY_FIELDS, TERRAIN_FIELDS } from '../../src/worker/protocol';

function expectSame(mirror: World, W: World): void {
  for (const f of [...TERRAIN_FIELDS, ...OVERLAY_FIELDS])
    expect(Buffer.from(mirror[f].buffer).equals(Buffer.from(W[f].buffer)), f).toBe(true);
  expect(settlementList(mirror)).toBe(settlementList(W));
  expect(routeGraph(mirror)).toBe(routeGraph(W));
  expect(mirror.events).toEqual(W.events);
  expect(mirror.lots.count).toBe(W.lots.count);
  for (const f of ['cell', 'slot', 'sett', 'dist'] as const)
    expect([...mirror.lots[f].subarray(0, W.lots.count)]).toEqual([
      ...W.lots[f].subarray(0, W.lots.count),
    ]);
  expect(mirror.year).toBe(W.year);
  expect(mirror.tempK).toBe(W.tempK);
}

describe('worker diffs', () => {
  it('keep a mirror identical to the sim through history and edits', () => {
    const host = new SimHost();
    let mirror = createWorld();
    let seq = 0;
    const sync = () => {
      // Structured clone stands in for the trip between threads.
      applyDiff(mirror, structuredClone(host.diff().diff));
      expectSame(mirror, host.sim.world);
    };
    const cmd = (c: Command) => host.apply(++seq, c);

    host.load(4242);
    sync();
    for (let n = 0; n < 150; n++) {
      host.tick();
      if (n % 7 === 0) sync();
    }
    sync();
    const kept = mirror.setts[0];

    cmd({ type: 'beginStroke', x: 120, z: 130 });
    for (let n = 0; n < 40; n++)
      cmd({
        type: 'sculpt',
        tool: 'mountain',
        x: 120 + n * 0.3,
        z: 130,
        radius: 10,
        strength: 1.4,
        dt: 1 / 60,
      });
    cmd({ type: 'endStroke' });
    sync();
    for (let n = 0; n < 60; n++) host.tick();
    sync();
    // Settlements keep their identity across diffs.
    if (kept && host.sim.world.setts.some((s) => s.id === kept.id))
      expect(mirror.setts.find((s) => s.id === kept.id)).toBe(kept);

    cmd({ type: 'undo' });
    sync();
    cmd({ type: 'weather' });
    cmd({ type: 'setClimate', windB: 90, rainK: 1.1, tempK: 0.5 });
    for (let n = 0; n < 30; n++) host.tick();
    sync();
    cmd({ type: 'restartHistory' });
    sync();
    for (let n = 0; n < 40; n++) host.tick();
    sync();

    // A new world resends everything. The client starts its lists afresh.
    host.load(77, { windB: 90, rainK: 1.1, tempK: 0.5 });
    mirror = createWorld();
    sync();
    expect(mirror.seed).toBe(77);
  });

  it('sends only the changed rows of the painted fields', () => {
    const host = new SimHost();
    host.load(4242);
    host.diff();
    let rows = 0,
      diffs = 0;
    for (let n = 0; n < 200; n++) {
      host.tick();
      const d = host.diff().diff;
      expect(d.terrain).toBeUndefined();
      if (d.overlay) {
        diffs++;
        rows += d.overlay.j1 - d.overlay.j0 + 1;
      }
    }
    expect(diffs).toBeGreaterThan(0);
    expect(rows / diffs).toBeLessThan(256);
  });

  it('save, restore and rewind hand the mirror a whole new world that matches', () => {
    const host = new SimHost();
    const mirror = createWorld();
    const sync = () => {
      const d = structuredClone(host.diff().diff);
      // A new world: the client empties the mirror before applying the first diff.
      if (d.terrain) resetMirror(mirror);
      applyDiff(mirror, d);
      expectSame(mirror, host.sim.world);
    };
    host.load(7);
    while (host.sim.world.year < 1300) host.tick();
    host.apply(1, { type: 'nudge', kind: 'bridge', x: 5, z: 5 });
    while (host.sim.world.year < 1500) host.tick();
    sync();
    const save = structuredClone(host.save());
    const setts = settlementList(host.sim.world);
    host.rewind(1200);
    expect(host.sim.world.year).toBe(1200);
    expect(host.sim.log.length).toBe(0);
    sync();
    host.restore(save);
    expect(host.sim.world.year).toBe(1500);
    expect(settlementList(host.sim.world)).toBe(setts);
    sync();
  });
});
