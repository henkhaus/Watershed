import { N, type Settlement, type World } from '../sim';
import { type Diff, OVERLAY_FIELDS, TERRAIN_FIELDS } from './protocol';

/**
 * A new world is on its way: empty what a first diff does not overwrite. The host sends only the
 * rows of painted fields that differ from blank, so the old world's roads and farms must go.
 */
export function resetMirror(W: World): void {
  W.setts = [];
  W.events.length = 0;
  for (const f of OVERLAY_FIELDS) W[f].fill(0);
}

/**
 * Bring the main thread's copy of the world up to date with a diff from the worker.
 * Settlement objects keep their identity from one diff to the next, so labels can hold on to
 * them. With keepTerrain the terrain fields are left alone: a newer snapshot is on its way.
 */
export function applyDiff(W: World, d: Diff, keepTerrain = false): void {
  W.seed = d.seed;
  W.year = d.year;
  W.tickCount = d.tickCount;
  W.windB = d.climate.windB;
  W.rainK = d.climate.rainK;
  W.tempK = d.climate.tempK;
  W.riverThr = d.riverThr;
  W.favored = d.favored;

  const byId = new Map<number, Settlement>();
  for (const s of W.setts) byId.set(s.id, s);
  W.setts = d.setts.map((s) => {
    const old = byId.get(s.id);
    return old ? Object.assign(old, s) : s;
  });

  if (d.terrain && !keepTerrain) {
    for (const f of TERRAIN_FIELDS) (W[f] as Float32Array).set(d.terrain[f] as Float32Array);
    W.rev.terrain++;
  }
  if (d.overlay) {
    for (const f of OVERLAY_FIELDS) W[f].set(d.overlay.rows[f], d.overlay.j0 * N);
    W.rev.overlay++;
  }
  if (d.routes) {
    const fill = (m: Map<number, number>, a: Float64Array) => {
      m.clear();
      for (let p = 0; p < a.length; p += 2) m.set(a[p], a[p + 1]);
    };
    fill(W.edges, d.routes.edges);
    fill(W.rails, d.routes.rails);
    W.rev.routes++;
  }
  if (d.lots) {
    const l = W.lots;
    l.count = d.lots.count;
    l.cell.set(d.lots.cell);
    l.slot.set(d.lots.slot);
    l.sett.set(d.lots.sett);
    l.dist.set(d.lots.dist);
    W.rev.lots++;
  }
  if (d.events) {
    W.events.length = d.events.from;
    for (const e of d.events.items) W.events.push(e);
  }
}
