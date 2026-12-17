import { describe, expect, it } from 'vitest';
import { Sim } from '../../src/sim';
import { isChannel, riverWidth, traceRivers } from '../../src/render/water/riverPaths';

describe('river paths', () => {
  const W = new Sim(20261204).world;
  const paths = traceRivers(W);

  it('cover every channel cell exactly once, apart from shared end cells', () => {
    const seen = new Map<number, number>();
    for (const p of paths)
      p.cells.forEach((k, n) => {
        // The last cell of a reach belongs to whatever it flows into.
        if (n < p.cells.length - 1) seen.set(k, (seen.get(k) ?? 0) + 1);
      });
    let channels = 0;
    for (let k = 0; k < W.H.length; k++)
      if (isChannel(W, k)) {
        channels++;
        expect(seen.get(k), `cell ${k}`).toBe(1);
      }
    expect(channels).toBeGreaterThan(100);
    expect(paths.length).toBeGreaterThan(5);
  });

  it('follow the flow graph downhill and grow wider', () => {
    for (const p of paths)
      for (let n = 1; n < p.cells.length; n++) {
        const a = p.cells[n - 1],
          b = p.cells[n];
        expect(W.REC[a]).toBe(b);
        expect(W.F[b]).toBeLessThanOrEqual(W.F[a]);
        if (n < p.cells.length - 1)
          expect(riverWidth(W, b)).toBeGreaterThanOrEqual(riverWidth(W, a));
      }
  });

  it('end in water, in a larger river, or at the edge', () => {
    for (const p of paths) {
      const last = p.cells[p.cells.length - 1];
      if (p.end === 'water')
        expect(W.KIND[last] === 1 || W.KIND[last] === 2 || !isChannel(W, last)).toBe(true);
      if (p.end === 'river') expect(isChannel(W, last)).toBe(true);
    }
  });
});
