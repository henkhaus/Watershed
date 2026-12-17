import { describe, expect, it } from 'vitest';
import { gradeAt, lensStrength } from '../../src/render/post/grade';

describe('color grade', () => {
  it('is neutral and most vivid at midday', () => {
    const g = gradeAt(12.5);
    expect(g.shadows).toEqual([1, 1, 1]);
    expect(g.highlights).toEqual([1, 1, 1]);
    for (let h = 0; h < 24; h += 0.5) expect(gradeAt(h).saturation).toBeLessThanOrEqual(1.1);
  });

  it('has amber highlights over cool shadows at golden hour', () => {
    const g = gradeAt(18.2);
    expect(g.highlights[0]).toBeGreaterThan(g.highlights[2]);
    expect(g.shadows[2]).toBeGreaterThan(g.shadows[0]);
  });

  it('is deep blue at night and the same on both sides of midnight', () => {
    const g = gradeAt(23.9);
    expect(g.shadows[2]).toBeGreaterThan(g.shadows[0]);
    expect(gradeAt(0.1)).toEqual(g);
    expect(gradeAt(24)).toEqual(gradeAt(0));
  });

  it('never jumps between neighboring moments', () => {
    let prev = gradeAt(0);
    for (let h = 0.02; h <= 24; h += 0.02) {
      const g = gradeAt(h);
      for (let c = 0; c < 3; c++) {
        expect(Math.abs(g.shadows[c] - prev.shadows[c])).toBeLessThan(0.01);
        expect(Math.abs(g.highlights[c] - prev.highlights[c])).toBeLessThan(0.01);
      }
      expect(Math.abs(g.saturation - prev.saturation)).toBeLessThan(0.01);
      prev = g;
    }
  });
});

describe('tilt-shift strength', () => {
  it('is strong when close and tilted low', () => {
    expect(lensStrength(40, 0.4)).toBe(1);
  });
  it('is gone looking straight down or at the whole region', () => {
    expect(lensStrength(40, 1.45)).toBe(0);
    expect(lensStrength(380, 0.4)).toBe(0);
  });
  it('fades as the camera pulls back', () => {
    expect(lensStrength(150, 0.5)).toBeGreaterThan(lensStrength(250, 0.5));
  });
});
