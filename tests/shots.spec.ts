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
  // Optional extra views: toward the horizon to check the sky, and the whole island after dark.
  // Not part of the fixed scenes.
  if (process.env.SHOTS_EXTRA)
    for (const [name, tod, el, viewH] of [
      ['extra-sky-day', 15, 0.07, 46],
      ['extra-sky-dusk', 19, 0.07, 46],
      ['extra-sky-night', 23, 0.07, 46],
      ['extra-overview-dusk', 19.6, 0.7, 300],
      ['extra-overview-night', 23, 0.7, 300],
      ['extra-coast', 10, 1.25, 18],
      ['extra-coast-wide', 10, 1.1, 60],
    ] as const) {
      // SHOTS_EXTRA=1 takes them all, SHOTS_EXTRA=name takes one.
      if (process.env.SHOTS_EXTRA !== '1' && process.env.SHOTS_EXTRA !== name) continue;
      await page.evaluate(
        ([t, e, v]) => {
          const w = window.__watershed;
          w.setTod(t);
          if (e > 1) {
            // Straight down on the largest river mouth, for shorelines and river ends.
            w.scene('river-mouth');
            w.setTod(t);
            w.rig.jump(w.rig.tgt.x, w.rig.tgt.z, Math.PI * 0.25, e, v);
          } else if (v > 100) w.rig.jump(0, 0, Math.PI * 0.25, e, v);
          else w.rig.jump(20, 10, Math.PI * 1.2, e, v);
          w.draw();
          w.draw();
        },
        [tod, el, viewH] as const,
      );
      await page.screenshot({ path: `screens/${name}.png` });
    }
  // Optional vegetation views: a close look at each kind of growth, and the seasons.
  if (process.env.SHOTS_VEG) {
    const veg = async (name: string, kind: string, season: string, viewH: number) => {
      const note = await page.evaluate(
        ([kind, season, viewH]) => {
          const w = window.__watershed,
            W = w.sim.world,
            N = 256;
          // The cell with the most of this growth around it.
          const want = (k: number) => {
            if (W.KIND[k] !== 0 || W.FARM[k] || W.BUILT[k] || W.H[k] < 1) return 0;
            const t = W.tempK + 0.16 * (((k / N) | 0) / N - 0.5) - Math.max(0, W.H[k]) * 0.02;
            if (kind === 'broadleaf') return W.RAIN[k] > 0.85 && t > 0.5 ? 1 : 0;
            if (kind === 'conifer') return W.RAIN[k] > 0.8 && t < 0.42 && t > 0.26 ? 1 : 0;
            if (kind === 'shrub') return W.RAIN[k] > 0.2 && W.RAIN[k] < 0.42 ? 1 : 0;
            return W.RAIN[k] > 0.4 && W.RAIN[k] < 0.62 ? 1 : 0;
          };
          let best = 0,
            bestN = -1;
          for (let j = 8; j < N - 8; j += 2)
            for (let i = 8; i < N - 8; i += 2) {
              let n = 0;
              for (let dj = -4; dj <= 4; dj += 2)
                for (let di = -4; di <= 4; di += 2) n += want((j + dj) * N + i + di);
              if (n > bestN) {
                bestN = n;
                best = j * N + i;
              }
            }
          const x = (best % N) - 128,
            z = ((best / N) | 0) - 128;
          w.setSeason(season as 'summer');
          w.setTod(15.5);
          w.rig.jump(x, z, w.clearAz(x, z, 0.4), 0.4, viewH as number);
          w.draw();
          w.draw();
          return `${kind} at ${x},${z} score ${bestN}`;
        },
        [kind, season, viewH] as const,
      );
      console.log(`${name}: ${note}`);
      await page.screenshot({ path: `screens/${name}.png` });
    };
    const one = process.env.SHOTS_VEG;
    const views: [string, string, string, number][] = [
      ['veg-broadleaf', 'broadleaf', 'summer', 14],
      ['veg-conifer', 'conifer', 'summer', 14],
      ['veg-shrub', 'shrub', 'summer', 14],
      ['veg-meadow', 'meadow', 'summer', 9],
      ['veg-autumn', 'broadleaf', 'autumn', 40],
      ['veg-winter', 'conifer', 'winter', 40],
    ];
    for (const [name, kind, season, viewH] of views)
      if (one === '1' || one === name) await veg(name, kind, season, viewH);
    await page.evaluate(() => window.__watershed.setSeason('summer'));
  }
  // Optional town views: a close look at each kind of settlement, by day and after dark.
  // They use the world the ski scene leaves behind, which has a resort and mines.
  if (process.env.SHOTS_TOWN) {
    const one = process.env.SHOTS_TOWN;
    const views: [string, string, number, number][] = [
      ['town-city', 'city', 17.8, 16],
      ['town-city-night', 'city', 21.5, 16],
      ['town-village', 'village', 15, 9],
      ['town-port', 'port', 10.5, 11],
      ['town-ski', 'ski', 14, 11],
      ['town-mine', 'mine', 15, 9],
      ['town-beach', 'beach', 11, 9],
      ['town-rail', 'rail', 15, 10],
    ];
    for (const [name, kind, tod, viewH] of views) {
      if (one !== '1' && one !== name) continue;
      const note = await page.evaluate(
        ([kind, tod, viewH]) => {
          const w = window.__watershed,
            W = w.sim.world,
            live = W.setts.filter((s) => !s.ruin).sort((a, b) => b.pop - a.pop);
          const s =
            kind === 'city'
              ? live[0]
              : kind === 'village'
                ? live.find((s) => s.type === 'town' && s.tier === 1)
                : kind === 'port'
                  ? live.find(
                      (s) => s.type === 'town' && s.tier >= 2 && s.feat & 5 && s !== live[0],
                    )
                  : kind === 'rail'
                    ? live.find((s) => s.rail && s !== live[0])
                    : live.find((s) => s.type === kind);
          if (!s) return `no ${kind} in this world`;
          const x = s.i - 128,
            z = s.j - 128;
          w.setTod(tod as number);
          w.rig.jump(x, z, w.clearAz(x, z, 0.5), 0.5, viewH as number);
          w.draw();
          w.draw();
          return `${s.name} (${s.type}, tier ${s.tier}, ${Math.round(s.pop)} people)`;
        },
        [kind, tod, viewH] as const,
      );
      console.log(`${name}: ${note}`);
      await page.screenshot({ path: `screens/${name}.png` });
    }
  }
  // SHOTS_POST=1: the same low view over the largest city with the lens on and off, through
  // the day, and in the Retro mode.
  if (process.env.SHOTS_POST) {
    const one = process.env.SHOTS_POST;
    const off = { tiltShift: 0, bloom: false, grade: false };
    const views: [string, string, object, number][] = [
      ['post-on', 'high', {}, 17.9],
      ['post-off', 'high', off, 17.9],
      ['post-morning', 'high', {}, 7.2],
      ['post-noon', 'high', {}, 12.5],
      ['post-night', 'high', {}, 21.5],
      ['post-night-off', 'high', off, 21.5],
      ['post-medium', 'medium', {}, 17.9],
      ['post-low', 'low', {}, 17.9],
      ['post-retro', 'retro', {}, 17.9],
      ['post-retro-noon', 'retro', {}, 12.5],
    ];
    for (const [name, preset, over, tod] of views) {
      if (one !== '1' && one !== name) continue;
      await page.evaluate(
        ([preset, over, tod]) => {
          const w = window.__watershed,
            W = w.sim.world,
            s = W.setts.filter((s) => !s.ruin).sort((a, b) => b.pop - a.pop)[0],
            x = s.i - 128,
            z = s.j - 128;
          w.setQuality(preset as string, over as object);
          w.setTod(tod as number);
          w.rig.jump(x, z, w.clearAz(x, z, 0.38), 0.38, 30);
          w.draw();
          w.draw();
        },
        [preset, over, tod] as const,
      );
      await page.screenshot({ path: `screens/${name}.png` });
    }
    await page.evaluate(() => window.__watershed.setQuality('high'));
  }
  // SHOTS_FAVOR=1: a fresh history run to 1500, a middling town favored through its name card,
  // then the same place in the present day.
  if (process.env.SHOTS_FAVOR) {
    const name = await page.evaluate(async () => {
      const w = window.__watershed;
      await w.load(20261204);
      await w.runTo(1500);
      const W = w.sim.world,
        towns = W.setts.filter((s) => s.type === 'town' && !s.ruin).sort((a, b) => a.pop - b.pop),
        s = towns[Math.floor(towns.length / 2)],
        x = s.i - 128,
        z = s.j - 128;
      w.setTod(15);
      w.rig.jump(x, z, w.clearAz(x, z, 0.5), 0.5, 60);
      w.draw();
      w.draw();
      return s.name;
    });
    await page.locator('.lbl', { hasText: name }).first().click();
    await page.screenshot({ path: 'screens/favor-card.png' });
    await page.locator('#favor').click();
    await page.waitForFunction(() => window.__watershed.sim.world.favored !== 0);
    await page.evaluate(() => window.__watershed.draw());
    await page.screenshot({ path: 'screens/favor-chosen.png' });
    await page.evaluate(async () => {
      const w = window.__watershed;
      await w.runTo(2026);
      w.draw();
      w.draw();
    });
    await page.screenshot({ path: 'screens/favor-2026.png' });
    await page.locator('#hold').click();
    await page.waitForFunction(() => window.__watershed.sim.world.favored === 0);
    await page.evaluate(async () => {
      const w = window.__watershed;
      await w.runTicks(40);
      w.draw();
      w.draw();
    });
    await page.screenshot({ path: 'screens/favor-held.png' });
  }
  // SHOTS_UI=1: the panel on a short laptop screen, map mode, and cinematic mode.
  if (process.env.SHOTS_UI) {
    await page.setViewportSize({ width: 1440, height: 700 });
    const fits = await page.evaluate(async () => {
      const w = window.__watershed;
      await w.load(20261204);
      await w.runTo(2026);
      w.setTod(13);
      w.rig.jump(0, 0, Math.PI * 0.25, 0.5, 120);
      w.draw();
      w.draw();
      const p = document.getElementById('panel')!;
      return p.scrollHeight <= p.clientHeight;
    });
    expect(fits).toBe(true);
    await page.screenshot({ path: 'screens/ui-panel.png' });
    await page.locator('#feedfold').click();
    await page.screenshot({ path: 'screens/ui-feed-folded.png' });
    await page.locator('#feedfold').click();
    await page.keyboard.press('m');
    await page.evaluate(() => {
      const w = window.__watershed;
      w.rig.update(10);
      w.draw();
      w.draw();
    });
    await page.screenshot({ path: 'screens/ui-map.png' });
    await page.keyboard.press('m');
    await page.keyboard.press('f');
    await page.evaluate(() => {
      const w = window.__watershed;
      w.rig.update(10);
      w.draw();
      w.draw();
    });
    await page.screenshot({ path: 'screens/ui-cinematic.png' });
    await page.keyboard.press('f');
  }
  // SHOTS_TIME=1: nudges up close, then the M6 acceptance run. History goes to 2026, is wound
  // back to 1400, a pass is cut through the central range, and it runs to 2026 again.
  if (process.env.SHOTS_TIME) {
    const placed = await page.evaluate(async () => {
      const w = window.__watershed,
        W = w.sim.world,
        N = 256;
      await w.load(20261204);
      await w.runTo(1300);
      const far = (i: number, j: number, d: number) =>
        W.setts.every((s) => Math.hypot(s.i - i, s.j - j) >= d);
      // An abbey on gentle open ground within reach of a town.
      let ab = -1;
      for (let k = 0; k < N * N && ab < 0; k++) {
        const i = k % N,
          j = (k / N) | 0;
        if (W.KIND[k] !== 0 || W.H[k] < 0.6 || W.H[k] > 3 || W.SUIT[k] < 0.3) continue;
        if (far(i, j, 7) && !far(i, j, 11)) ab = k;
      }
      await w.apply({ type: 'nudge', kind: 'abbey', x: ab % N, z: (ab / N) | 0 });
      await w.runTo(1700);
      // A bridge over the widest water a short span can cross, near a town.
      let br = -1,
        bw = 0;
      for (let k = 0; k < N * N; k++) {
        const i = k % N,
          j = (k / N) | 0;
        if (W.KIND[k] !== 1 || i < 8 || i >= N - 8 || far(i, j, 14)) continue;
        let a = 0,
          b = 0;
        while (a < 4 && W.KIND[k - a - 1] === 1) a++;
        while (b < 4 && W.KIND[k + b + 1] === 1) b++;
        if (a < 4 && b < 4 && a + b > bw && W.KIND[k - a - 1] === 0 && W.KIND[k + b + 1] === 0) {
          bw = a + b;
          br = k;
        }
      }
      if (br >= 0) await w.apply({ type: 'nudge', kind: 'bridge', x: br % N, z: (br / N) | 0 });
      await w.runTo(1800);
      const at = (k: number, v: number) => {
        const x = (k % N) - 128,
          z = ((k / N) | 0) - 128;
        w.setTod(15);
        w.rig.jump(x, z, w.clearAz(x, z, 0.45), 0.45, v);
        w.draw();
        w.draw();
      };
      at(ab, 26);
      return { br, last: W.events.slice(-40).filter((e) => /bridge|Monks/i.test(e.text)) };
    });
    console.log('nudges:', JSON.stringify(placed.last));
    await page.screenshot({ path: 'screens/time-abbey.png' });
    if (placed.br >= 0) {
      await page.evaluate((k) => {
        const w = window.__watershed,
          x = (k % 256) - 128,
          z = ((k / 256) | 0) - 128;
        w.rig.jump(x, z, w.clearAz(x, z, 0.5), 0.5, 30);
        w.draw();
        w.draw();
      }, placed.br);
      await page.screenshot({ path: 'screens/time-bridge.png' });
    }
    const wide = () =>
      page.evaluate(() => {
        const w = window.__watershed;
        w.setTod(13);
        w.rig.jump(40, 50, Math.PI, 0.62, 170);
        w.draw();
        w.draw();
      });
    await page.evaluate(async () => {
      const w = window.__watershed;
      await w.load(20261204);
      await w.runTo(2026);
    });
    await wide();
    await page.screenshot({ path: 'screens/time-first-2026.png' });
    const grown = await page.evaluate(async () => {
      const w = window.__watershed,
        W = w.sim.world;
      const before = new Set(W.setts.filter((s) => !s.ruin).map((s) => s.name));
      await w.rewind(1400);
      const top = () => {
        let m = 0;
        for (let j = 130; j <= 200; j++) m = Math.max(m, W.H[j * 256 + 172]);
        return m;
      };
      // Flatten holds the height where the stroke began, so the pass keeps a level floor.
      const floor = W.H[130 * 256 + 172];
      for (let n = 0; n < 40 && top() > floor + 1.5; n++) {
        void w.apply({ type: 'beginStroke', x: 172, z: 130 });
        for (let j = 130; j <= 200; j++)
          void w.apply({
            type: 'sculpt',
            tool: 'flatten',
            x: 172,
            z: j,
            radius: 7,
            strength: 1.2,
            dt: 1 / 60,
          });
        await w.apply({ type: 'endStroke' });
      }
      w.draw();
      return { year: W.year, before: [...before] };
    });
    expect(grown.year).toBe(1400);
    await wide();
    await page.screenshot({ path: 'screens/time-1400-pass.png' });
    const now = await page.evaluate(async (before) => {
      const w = window.__watershed;
      await w.runTo(2026);
      await w.keep();
      const was = new Set(before);
      return {
        histories: w.histories.map((h) => h.name),
        fresh: w.sim.world.setts
          .filter((s) => !s.ruin && !was.has(s.name))
          .sort((a, b) => b.pop - a.pop)
          .slice(0, 5)
          .map((s) => `${s.name} ${Math.round(s.pop)}`),
      };
    }, grown.before);
    console.log('second history:', JSON.stringify(now));
    expect(now.histories.length).toBe(2);
    expect(now.fresh.length).toBeGreaterThan(0);
    await wide();
    await page.screenshot({ path: 'screens/time-second-2026.png' });
  }
  expect(errors).toEqual([]);
});
