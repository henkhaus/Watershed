import { type Command, type World, createWorld, heightAt, sculpt } from '../sim';
import { applyDiff, resetMirror } from './mirror';
import type { Climate, FromWorker, Save, ToWorker } from './protocol';

/**
 * The main thread's handle on the sim worker. `world` is a mirror that the renderer and UI
 * read. Commands go to the worker; brush steps are also applied to the mirror at once so
 * sculpting shows without waiting.
 */
export class SimClient {
  readonly world: World = createWorld();
  canUndo = false;
  /** Milliseconds per history tick, as last reported by the worker. */
  simMs = 0;
  /** Called after each diff has been applied to the mirror. */
  onDiff: (newWorld: boolean) => void = () => {};
  private readonly worker: Worker;
  private seq = 0;
  private epoch = 0;
  /** Terrain snapshots made before this command are out of date and are skipped. */
  private terrainGate = 0;
  private nextId = 1;
  private readonly waiting = new Map<number, () => void>();
  private loaded: (() => void) | null = null;
  private readonly saves = new Map<number, (s: Save) => void>();
  /** Commands the worker has not answered yet, by sequence number. */
  private readonly pending = new Map<number, () => void>();

  constructor() {
    this.worker = new Worker(new URL('./simWorker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data);
  }

  private post(m: ToWorker): void {
    this.worker.postMessage(m);
  }

  private receive(m: FromWorker): void {
    if (m.type === 'save') {
      this.saves.get(m.id)?.(m.save);
      this.saves.delete(m.id);
      return;
    }
    const d = m.diff,
      W = this.world,
      fresh = d.epoch !== this.epoch;
    if (fresh) {
      this.epoch = d.epoch;
      this.terrainGate = 0;
      resetMirror(W);
    }
    applyDiff(W, d, d.seq < this.terrainGate);
    this.canUndo = d.canUndo;
    if (m.simMs) this.simMs = m.simMs;
    this.onDiff(fresh);
    if (fresh && this.loaded) {
      this.loaded();
      this.loaded = null;
    }
    for (const [seq, done] of this.pending)
      if (seq <= d.seq) {
        this.pending.delete(seq);
        done();
      }
    if (m.id !== undefined) {
      this.waiting.get(m.id)?.();
      this.waiting.delete(m.id);
    }
  }

  /** Start a new world. Resolves when its first snapshot is in the mirror. */
  load(seed: number, climate?: Climate): Promise<void> {
    this.pending.clear();
    return new Promise((res) => {
      this.loaded = res;
      this.post({ type: 'load', seed, climate });
    });
  }

  /** How many commands have been sent. It changes whenever the player does anything. */
  get commands(): number {
    return this.seq;
  }

  /** Send a command. Resolves when the worker's answer to it is in the mirror. */
  apply(cmd: Command): Promise<void> {
    const seq = ++this.seq,
      W = this.world;
    if (cmd.type === 'beginStroke') {
      // Nothing from the worker may replace the heights while the brush is down.
      this.terrainGate = Infinity;
      const h = heightAt(W, cmd.x, cmd.z);
      W.flatT = h === null ? 0 : h;
    } else if (cmd.type === 'sculpt') {
      sculpt(W, cmd.tool, cmd.x, cmd.z, cmd.radius, cmd.strength, cmd.dt);
    } else if (
      cmd.type !== 'restartHistory' &&
      cmd.type !== 'favor' &&
      cmd.type !== 'hold' &&
      cmd.type !== 'abandon' &&
      cmd.type !== 'nudge'
    ) {
      this.terrainGate = seq;
    }
    this.post({ type: 'cmd', seq, cmd });
    if (cmd.type === 'sculpt' || cmd.type === 'beginStroke') return Promise.resolve();
    return new Promise((res) => this.pending.set(seq, res));
  }

  /** The worker's world as data: seed, input log and the tick it has reached. */
  save(): Promise<Save> {
    const id = this.nextId++;
    return new Promise((res) => {
      this.saves.set(id, res);
      this.post({ type: 'save', id });
    });
  }

  /** Replace the world with a saved one. Resolves when it is in the mirror. */
  restore(save: Save): Promise<void> {
    this.pending.clear();
    return new Promise((res) => {
      this.loaded = res;
      this.post({ type: 'restore', save });
    });
  }

  /** Go back to a year of the current history. Resolves when that world is in the mirror. */
  rewind(year: number): Promise<void> {
    this.pending.clear();
    return new Promise((res) => {
      this.loaded = res;
      this.post({ type: 'rewind', year });
    });
  }

  setSpeed(tps: number): void {
    this.post({ type: 'speed', tps });
  }

  /** Stepped clock: run history to a year, or for a number of ticks, and wait for the result. */
  run(opts: { untilYear?: number; ticks?: number }): Promise<void> {
    const id = this.nextId++;
    return new Promise((res) => {
      this.waiting.set(id, res);
      this.post({ type: 'run', id, ...opts });
    });
  }
}
