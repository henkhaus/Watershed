import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';

/**
 * Fixed scenes for visual checks. The draw loop is stopped, the sim is set to a fixed state
 * (seed 20261204, history run to 2026 in the worker) and exactly one frame is rendered per scene.
 *
 * The untouched island of seed 20261204 tops out near 1,900 m and has no snow, so the ski
 * scene first replays a fixed mountain stroke in the year 900.
 */
const ALL = ['overview-noon', 'city-golden', 'city-night', 'river-mouth'];
// SHOTS_ONLY=name limits a run to one scene while tuning.
const only = process.env.SHOTS_ONLY;
const SCENES = only ? ALL.filter((n) => n === only) : ALL;

test('fixed scenes', async ({ page }) => {
  mkdirSync('screens', { recursive: true });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto('/?seed=20261204');
  await page.waitForFunction(() => !!window.__watershed);
  await page.evaluate(async () => {
    const w = window.__watershed;
    w.stop();
    await w.load(20261204);
    await w.runTo(2026);
  });
  for (const name of SCENES) {
    const info = await page.evaluate((n) => window.__watershed.scene(n), name);
    // A second frame lets the shadow cascades settle on the new camera.
    await page.evaluate(() => window.__watershed.draw());
    console.log(`${name}: ${info.note}`);
    await page.screenshot({ path: `screens/${name}.png` });
  }
  if (!only || only === 'ski-range') {
    const ski = await page.evaluate(async () => {
      const w = window.__watershed;
      await w.load(20261204);
      await w.runTicks(10);
      void w.apply({ type: 'beginStroke', x: 150, z: 110 });
      for (let n = 0; n < 90; n++)
        void w.apply({
          type: 'sculpt',
          tool: 'mountain',
          x: 150 + n * 0.4,
          z: 110 + n * 0.15,
          radius: 16,
          strength: 1.6,
          dt: 1 / 60,
        });
      await w.apply({ type: 'endStroke' });
      await w.runTo(2026);
      return w.scene('ski-range');
    });
    await page.evaluate(() => window.__watershed.draw());
    console.log(`ski-range: ${ski.note}`);
    await page.screenshot({ path: 'screens/ski-range.png' });
  }
  // Optional looks toward the horizon, to check the sky. Not part of the fixed scenes.
  if (process.env.SHOTS_EXTRA)
    for (const [name, tod] of [
      ['extra-sky-day', 15],
      ['extra-sky-dusk', 19],
      ['extra-sky-night', 23],
    ] as const) {
      await page.evaluate((t) => {
        const w = window.__watershed;
        w.setTod(t);
        w.rig.jump(20, 10, Math.PI * 1.2, 0.07, 46);
        w.draw();
        w.draw();
      }, tod);
      await page.screenshot({ path: `screens/${name}.png` });
    }
  expect(errors).toEqual([]);
});
