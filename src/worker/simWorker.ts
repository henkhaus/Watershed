import { SimHost } from './host';
import type { FromWorker, ToWorker } from './protocol';

// The worker shell: it owns the world, runs the history clock and posts diffs.
const host = new SimHost();
const scope = self as unknown as {
  postMessage(m: FromWorker, transfer?: ArrayBuffer[]): void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
};
const MAX_TICKS_PER_PASS = 4;
let tps = 0,
  acc = 0,
  last = performance.now();

function post(simMs: number, id?: number): void {
  const { diff, transfer } = host.diff();
  const msg: FromWorker = { type: 'diff', simMs, diff };
  if (id !== undefined) msg.id = id;
  scope.postMessage(msg, transfer);
}

scope.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'load') {
    host.load(m.seed, m.climate);
    acc = 0;
    post(0);
  } else if (m.type === 'save') {
    scope.postMessage({ type: 'save', id: m.id, save: host.save() });
  } else if (m.type === 'restore' || m.type === 'rewind') {
    if (m.type === 'restore') host.restore(m.save);
    else host.rewind(m.year);
    acc = 0;
    post(0);
  } else if (m.type === 'cmd') {
    host.apply(m.seq, m.cmd);
    // Brush steps arrive every frame and change nothing the main thread has not drawn already.
    if (m.cmd.type !== 'sculpt' && m.cmd.type !== 'beginStroke') post(0);
  } else if (m.type === 'speed') {
    tps = m.tps;
    acc = 0;
    last = performance.now();
  } else if (m.type === 'run') {
    const W = host.sim.world;
    if (m.untilYear !== undefined) while (W.year < m.untilYear) host.tick();
    for (let n = 0; n < (m.ticks ?? 0); n++) host.tick();
    post(0, m.id);
  }
};

setInterval(() => {
  const now = performance.now(),
    dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!host.sim) return;
  let n = 0,
    ms = 0;
  if (tps) {
    acc += dt * tps;
    const t0 = performance.now();
    while (acc >= 1 && n < MAX_TICKS_PER_PASS) {
      host.tick();
      acc--;
      n++;
    }
    if (n) ms = (performance.now() - t0) / n;
    if (acc > MAX_TICKS_PER_PASS) acc = MAX_TICKS_PER_PASS;
  }
  if (n) post(ms);
}, 1000 / 60);
