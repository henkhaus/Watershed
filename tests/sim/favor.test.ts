import { describe, expect, it } from 'vitest';
import { type LoggedCommand, Sim, hashWorld } from '../../src/sim';

const SEED = 20261204;

/** Run to 1500, pick a middling town, and return its id and name. */
function pick(): { id: number; name: string; tick: number } {
  const sim = Sim.replay(SEED, [], 1500);
  const towns = sim.world.setts
    .filter((s) => s.type === 'town' && !s.ruin)
    .sort((a, b) => a.pop - b.pop);
  const s = towns[Math.floor(towns.length / 2)];
  return { id: s.id, name: s.name, tick: sim.world.tickCount };
}

describe('favoring a town', () => {
  const p = pick();
  const log: LoggedCommand[] = [{ tick: p.tick, cmd: { type: 'favor', id: p.id } }];
  const plain = Sim.replay(SEED, [], 2026).world;
  const favored = Sim.replay(SEED, log, 2026).world;

  it('makes the town a bigger place than it would have been', () => {
    const was = plain.setts.find((s) => s.id === p.id);
    const now = favored.setts.find((s) => s.id === p.id);
    expect(now).toBeDefined();
    expect(now!.ruin).toBe(false);
    expect(now!.pop).toBeGreaterThan((was?.pop ?? 0) * 1.5);
    expect(now!.links).toBeGreaterThan(was?.links ?? 0);
    expect(now!.rail).toBe(true);
    expect(favored.favored).toBe(p.id);
    expect(favored.events.some((e) => e.text === `The region begins to look to ${p.name}`)).toBe(
      true,
    );
  });

  it('is deterministic', () => {
    expect(hashWorld(Sim.replay(SEED, log, 2026).world)).toEqual(hashWorld(favored));
  });

  it('keeps one favored town at a time, and can be let go', () => {
    const sim = Sim.replay(SEED, [], 1500);
    const towns = sim.world.setts.filter((s) => s.type === 'town' && !s.ruin);
    sim.apply({ type: 'favor', id: towns[0].id });
    sim.apply({ type: 'favor', id: towns[1].id });
    expect(sim.world.favored).toBe(towns[1].id);
    sim.apply({ type: 'favor', id: 99999 });
    expect(sim.world.favored).toBe(towns[1].id);
    sim.apply({ type: 'favor', id: 0 });
    expect(sim.world.favored).toBe(0);
    expect(sim.world.events.at(-1)!.text).toBe(`${towns[1].name} goes back to its own pace`);
  });

  it('holds a town back, and removes one', () => {
    const a = Sim.replay(SEED, [], 1900);
    const big = a.world.setts
      .filter((s) => s.type === 'town' && !s.ruin)
      .sort((x, y) => y.pop - x.pop)[0];
    const at = a.world.tickCount;
    const held = Sim.replay(
      SEED,
      [{ tick: at, cmd: { type: 'hold', id: big.id, on: true } }],
      2026,
    );
    const plainPop = plain.setts.find((s) => s.id === big.id)!.pop;
    const now = held.world.setts.find((s) => s.id === big.id);
    expect(now).toBeDefined();
    expect(now!.pop).toBeLessThan(plainPop * 0.5);
    held.apply({ type: 'abandon', id: big.id });
    expect(held.world.setts.some((s) => s.id === big.id)).toBe(false);
    expect(held.world.events.at(-1)!.text).toBe(`${big.name} is left to the fields`);
    for (let n = 0; n < 5; n++) held.tick();
  });

  it('is forgotten when history restarts', () => {
    const sim = Sim.replay(SEED, log, 1600);
    sim.apply({ type: 'restartHistory' });
    expect(sim.world.favored).toBe(0);
  });
});
