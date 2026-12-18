import { climate } from './climate';
import { N, NN, type World, createWorld, heightAt, refreshDisplayHeight } from './grid';
import { resetHistory, tick } from './history';
import { hydro } from './hydrology';
import { Rng } from './rng';
import { type NudgeKind, nudge } from './nudges';
import { abandon, checkRuins, favor, hold } from './settlements';
import { computeSuit } from './suitability';
import { type SculptTool, droplets, generate, sculpt } from './terrain';

export * from './grid';
export { biomeName } from './biomes';
export { TIERS, targetNB, tierOf } from './settlements';
export { hash, sstep, ridged, vnoise } from './noise';
export { sculpt } from './terrain';
export type { SculptTool } from './terrain';
export type { NudgeKind } from './nudges';

/** Everything that can change a world besides the passing of time. Positions are grid cells. */
export type Command =
  | { type: 'beginStroke'; x: number; z: number }
  | {
      type: 'sculpt';
      tool: SculptTool;
      x: number;
      z: number;
      radius: number;
      strength: number;
      dt: number;
    }
  | { type: 'endStroke' }
  | { type: 'undo' }
  | { type: 'weather' }
  | { type: 'setClimate'; windB: number; rainK: number; tempK: number }
  | { type: 'restartHistory' }
  /** Favor the town with this id, or none with 0. */
  | { type: 'favor'; id: number }
  /** Hold a place back so it stays small, or release it. */
  | { type: 'hold'; id: number; on: boolean }
  /** Remove a place, or clear its ruins. */
  | { type: 'abandon'; id: number }
  /** Place one thing at a cell and let history bend around it. */
  | { type: 'nudge'; kind: NudgeKind; x: number; z: number };

/** A command and the tick count at which it was applied. */
export interface LoggedCommand {
  tick: number;
  cmd: Command;
}

const UNDO_DEPTH = 25;
const WEATHER_DROPLETS = 40000;

/** Recompute everything that follows from terrain and climate. */
export function fullUpdate(W: World): void {
  climate(W);
  hydro(W);
  computeSuit(W);
  checkRuins(W);
  refreshDisplayHeight(W, 0, 0, N - 1, N - 1);
  W.rev.terrain++;
  W.rev.overlay++;
}

/** A world plus its input log. The same seed and log always rebuild the same world. */
export class Sim {
  readonly world: World;
  readonly seed: number;
  readonly log: LoggedCommand[] = [];

  constructor(seed: number, opts: { classic?: boolean } = {}) {
    this.seed = seed;
    const W = (this.world = createWorld());
    W.classic = !!opts.classic;
    generate(W, seed);
    resetHistory(W);
    fullUpdate(W);
  }

  /** Apply a command now and record it. */
  apply(cmd: Command): void {
    this.log.push({ tick: this.world.tickCount, cmd });
    applyCommand(this.world, cmd);
  }

  /** Advance history by one tick. */
  tick(): void {
    tick(this.world);
  }

  canUndo(): boolean {
    return this.world.undo.length > 0;
  }

  /**
   * Rebuild a world from a seed and a log, stopping at a year of the latest history (the one
   * after the last restart). Commands logged after that moment are left out. The returned sim's
   * own log is the part that was replayed, so it can carry on as a new branch.
   */
  static rewind(seed: number, log: readonly LoggedCommand[], year: number): Sim {
    let from = 0;
    for (let q = 0; q < log.length; q++) if (log[q].cmd.type === 'restartHistory') from = q + 1;
    const sim = new Sim(seed);
    const W = sim.world;
    let p = 0;
    for (;;) {
      // Everything up to the last restart is replayed whatever the year.
      while (p < from && log[p].tick <= W.tickCount) sim.apply(log[p++].cmd);
      if (p >= from && W.year >= year) break;
      while (p < log.length && log[p].tick <= W.tickCount) sim.apply(log[p++].cmd);
      sim.tick();
    }
    return sim;
  }

  /** Rebuild a world from a seed and a log, ending at the tick the log was saved at. */
  static restore(seed: number, log: readonly LoggedCommand[], tick: number): Sim {
    const sim = new Sim(seed);
    let p = 0;
    for (;;) {
      while (p < log.length && log[p].tick <= sim.world.tickCount) sim.apply(log[p++].cmd);
      if (sim.world.tickCount >= tick && p >= log.length) break;
      sim.tick();
    }
    return sim;
  }

  /** Rebuild a world from a seed and a log, then run on until the given year. */
  static replay(seed: number, log: readonly LoggedCommand[], untilYear: number): Sim {
    const sim = new Sim(seed);
    let p = 0;
    for (;;) {
      while (p < log.length && log[p].tick <= sim.world.tickCount) sim.apply(log[p++].cmd);
      if (sim.world.year >= untilYear && p >= log.length) break;
      sim.tick();
    }
    return sim;
  }
}

function applyCommand(W: World, cmd: Command): void {
  switch (cmd.type) {
    case 'beginStroke': {
      pushUndo(W);
      const h = heightAt(W, cmd.x, cmd.z);
      W.flatT = h === null ? 0 : h;
      break;
    }
    case 'sculpt':
      // The caller knows the brush rectangle and refreshes just that part of the display.
      sculpt(W, cmd.tool, cmd.x, cmd.z, cmd.radius, cmd.strength, cmd.dt);
      break;
    case 'endStroke':
      fullUpdate(W);
      break;
    case 'undo': {
      const h = W.undo.pop();
      if (h) {
        W.H.set(h);
        fullUpdate(W);
      }
      break;
    }
    case 'weather':
      pushUndo(W);
      droplets(W, WEATHER_DROPLETS, new Rng(W.seed * 13 + 11 + W.weatherCount * 7919));
      W.weatherCount++;
      fullUpdate(W);
      break;
    case 'setClimate':
      W.windB = cmd.windB;
      W.rainK = cmd.rainK;
      W.tempK = cmd.tempK;
      fullUpdate(W);
      break;
    case 'favor':
      favor(W, cmd.id);
      break;
    case 'hold':
      hold(W, cmd.id, cmd.on);
      break;
    case 'abandon':
      abandon(W, cmd.id);
      break;
    case 'nudge':
      nudge(W, cmd.kind, cmd.x, cmd.z);
      break;
    case 'restartHistory':
      resetHistory(W);
      W.rev.overlay++;
      break;
  }
}

function pushUndo(W: World): void {
  W.undo.push(W.H.slice());
  if (W.undo.length > UNDO_DEPTH) W.undo.shift();
}

// ---------- state hashing ----------

function fnv(h: number, bytes: Uint8Array): number {
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
const hex = (h: number) => h.toString(16).padStart(8, '0');
const bytesOf = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
function hashString(s: string): string {
  const b = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    b[i * 2] = c & 255;
    b[i * 2 + 1] = c >> 8;
  }
  return hex(fnv(2166136261, b));
}

/** Plain, order-stable description of every settlement. */
export function settlementList(W: World): string {
  return W.setts
    .map((s) =>
      [
        s.id,
        s.type,
        s.name,
        s.k,
        s.pop,
        s.cap,
        s.tier,
        s.links,
        s.rail,
        s.hw,
        s.ruinKind,
        s.lifts ? s.lifts.join('/') : '',
      ].join(','),
    )
    .join(';');
}

/** Plain, order-stable description of the road and rail graph. */
export function routeGraph(W: World): string {
  const part = (m: Map<number, number>) =>
    [...m.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([k, v]) => `${Math.floor(k / NN)}-${k % NN}:${v}`)
      .join(',');
  return `roads ${part(W.edges)} rails ${part(W.rails)}`;
}

/** Hashes of the state that must be identical for the same seed and input log. */
export function hashWorld(W: World): {
  year: number;
  height: string;
  settlements: string;
  routes: string;
  events: string;
} {
  return {
    year: W.year,
    height: hex(fnv(2166136261, bytesOf(W.H))),
    settlements: hashString(settlementList(W)),
    routes: hashString(routeGraph(W)),
    events: hashString(W.events.map((e) => `${e.year} ${e.text}`).join('|')),
  };
}
