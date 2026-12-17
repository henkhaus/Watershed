import { describe, expect, it } from 'vitest';
import { type LoggedCommand, Sim, hashWorld } from '../../src/sim';

const SEED = 20261204;

/** A fixed input log: a mountain stroke, a wetter south-easterly climate, and a Weather pass. */
function fixedLog(): LoggedCommand[] {
  const log: LoggedCommand[] = [{ tick: 20, cmd: { type: 'beginStroke', x: 96, z: 140 } }];
  for (let n = 0; n < 30; n++)
    log.push({
      tick: 20,
      cmd: {
        type: 'sculpt',
        tool: 'mountain',
        x: 96 + n * 0.5,
        z: 140 - n * 0.25,
        radius: 14,
        strength: 1.4,
        dt: 1 / 60,
      },
    });
  log.push({ tick: 20, cmd: { type: 'endStroke' } });
  log.push({ tick: 90, cmd: { type: 'setClimate', windB: 225, rainK: 1, tempK: 0.56 } });
  log.push({ tick: 150, cmd: { type: 'weather' } });
  return log;
}

describe('determinism', () => {
  const first = hashWorld(Sim.replay(SEED, fixedLog(), 2026).world);

  it('matches the stored snapshot for seed 20261204 at year 2026', () => {
    expect(first).toMatchSnapshot();
  });

  it('gives the same world when run twice', () => {
    expect(hashWorld(Sim.replay(SEED, fixedLog(), 2026).world)).toEqual(first);
  });

  it('replaying a recorded log rebuilds the same world', () => {
    const live = new Sim(SEED);
    const log = fixedLog();
    let p = 0;
    while (live.world.year < 2026 || p < log.length) {
      while (p < log.length && log[p].tick <= live.world.tickCount) live.apply(log[p++].cmd);
      live.tick();
    }
    const again = Sim.replay(SEED, live.log, live.world.year);
    expect(hashWorld(again.world)).toEqual(hashWorld(live.world));
  });

  it('a different seed gives a different world', () => {
    expect(hashWorld(new Sim(7).world).height).not.toBe(hashWorld(new Sim(8).world).height);
  });
});
