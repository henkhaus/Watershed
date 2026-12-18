import { type Command, N, Sim } from '../sim';
import {
  type Climate,
  type Diff,
  type Save,
  OVERLAY_FIELDS,
  type OverlayField,
  TERRAIN_FIELDS,
  type TerrainField,
} from './protocol';

const pairs = (m: Map<number, number>): Float64Array => {
  const a = new Float64Array(m.size * 2);
  let p = 0;
  for (const [k, v] of m) {
    a[p++] = k;
    a[p++] = v;
  }
  return a;
};

/**
 * Owns the authoritative world on the worker side. It applies commands, advances history and
 * reports what changed as diffs. It has no worker globals, so tests can drive it directly.
 */
export class SimHost {
  sim!: Sim;
  private epoch = 0;
  private seq = 0;
  private sent = { terrain: -1, overlay: -1, routes: -1, lots: -1, events: -1 };
  private readonly last: Record<OverlayField, Uint8Array> = {
    ROAD: new Uint8Array(N * N),
    FARM: new Uint8Array(N * N),
    BUILT: new Uint8Array(N * N),
  };

  load(seed: number, climate?: Climate): void {
    this.sim = new Sim(seed);
    const W = this.sim.world;
    // The climate sliders carry over to a new world, as in the prototype.
    if (
      climate &&
      (climate.windB !== W.windB || climate.rainK !== W.rainK || climate.tempK !== W.tempK)
    )
      this.sim.apply({ type: 'setClimate', ...climate });
    this.fresh();
  }

  /** A new world is in place: the next diff resends everything. */
  private fresh(): void {
    this.epoch++;
    this.sent = { terrain: -1, overlay: -1, routes: -1, lots: -1, events: -1 };
    for (const f of OVERLAY_FIELDS) this.last[f].fill(0);
  }

  /** The world as data. The log is copied, so later commands do not reach into the save. */
  save(): Save {
    const W = this.sim.world;
    return { seed: this.sim.seed, log: this.sim.log.slice(), tick: W.tickCount, year: W.year };
  }

  restore(save: Save): void {
    this.sim = Sim.restore(save.seed, save.log, save.tick);
    this.fresh();
  }

  /** Go back to a year of the current history. What was done after it is left behind. */
  rewind(year: number): void {
    this.sim = Sim.rewind(this.sim.seed, this.sim.log, year);
    this.fresh();
  }

  apply(seq: number, cmd: Command): void {
    this.seq = seq;
    this.sim.apply(cmd);
    // A restart empties the event list, so the next diff resends it from the start.
    if (cmd.type === 'restartHistory') this.sent.events = -1;
  }

  tick(): void {
    this.sim.tick();
  }

  /** Everything that changed since the last call, and the buffers that can be transferred. */
  diff(): { diff: Diff; transfer: ArrayBuffer[] } {
    const W = this.sim.world,
      sent = this.sent,
      transfer: ArrayBuffer[] = [];
    const d: Diff = {
      epoch: this.epoch,
      seq: this.seq,
      seed: this.sim.seed,
      year: W.year,
      tickCount: W.tickCount,
      canUndo: this.sim.canUndo(),
      climate: { windB: W.windB, rainK: W.rainK, tempK: W.tempK },
      riverThr: W.riverThr,
      setts: W.setts,
      favored: W.favored,
    };
    const own = <T extends Float32Array | Int32Array | Uint8Array | Int16Array | Float64Array>(
      a: T,
    ): T => {
      transfer.push(a.buffer as ArrayBuffer);
      return a;
    };
    if (W.rev.terrain !== sent.terrain) {
      const t = {} as Record<TerrainField, Float32Array | Int32Array | Uint8Array>;
      for (const f of TERRAIN_FIELDS) t[f] = own(W[f].slice());
      d.terrain = t;
    }
    if (
      W.rev.overlay !== sent.overlay ||
      W.rev.routes !== sent.routes ||
      W.rev.lots !== sent.lots
    ) {
      // Find the band of rows where any painted field differs from what was last sent.
      let j0 = N,
        j1 = -1;
      for (const f of OVERLAY_FIELDS) {
        const a = W[f],
          b = this.last[f];
        let lo = 0,
          hi = N * N - 1;
        while (lo <= hi && a[lo] === b[lo]) lo++;
        if (lo > hi) continue;
        while (a[hi] === b[hi]) hi--;
        j0 = Math.min(j0, (lo / N) | 0);
        j1 = Math.max(j1, (hi / N) | 0);
      }
      if (j1 >= j0) {
        const rows = {} as Record<OverlayField, Uint8Array>;
        for (const f of OVERLAY_FIELDS) {
          rows[f] = own(W[f].slice(j0 * N, (j1 + 1) * N));
          this.last[f].set(rows[f], j0 * N);
        }
        d.overlay = { j0, j1, rows };
      }
    }
    if (W.rev.routes !== sent.routes)
      d.routes = { edges: own(pairs(W.edges)), rails: own(pairs(W.rails)) };
    if (W.rev.lots !== sent.lots) {
      const l = W.lots,
        n = l.count;
      d.lots = {
        count: n,
        cell: own(l.cell.slice(0, n)),
        slot: own(l.slot.slice(0, n)),
        sett: own(l.sett.slice(0, n)),
        dist: own(l.dist.slice(0, n)),
      };
    }
    if (W.events.length !== sent.events) {
      const from = Math.max(0, sent.events);
      d.events = { from, items: W.events.slice(from) };
      sent.events = W.events.length;
    }
    sent.terrain = W.rev.terrain;
    sent.overlay = W.rev.overlay;
    sent.routes = W.rev.routes;
    sent.lots = W.rev.lots;
    return { diff: d, transfer };
  }
}
