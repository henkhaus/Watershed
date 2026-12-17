import type { Command, Settlement, SimEvent } from '../sim';

/** The terrain-derived fields the main thread reads. Sent whole after each recompute. */
export const TERRAIN_FIELDS = [
  'H',
  'HD',
  'WL',
  'CV',
  'ACC',
  'RAIN',
  'SUIT',
  'REC',
  'KIND',
  'FEAT',
  'DW',
] as const;
export type TerrainField = (typeof TERRAIN_FIELDS)[number];

/** The fields history paints on the land. Sent as the band of rows that changed. */
export const OVERLAY_FIELDS = ['ROAD', 'FARM', 'BUILT'] as const;
export type OverlayField = (typeof OVERLAY_FIELDS)[number];

export interface Climate {
  windB: number;
  rainK: number;
  tempK: number;
}

/** What changed in the worker's world since the last diff. Absent parts did not change. */
export interface Diff {
  /** Counts worlds. A new number means a new world: everything is resent. */
  epoch: number;
  /** The last command applied before this diff was made. */
  seq: number;
  seed: number;
  year: number;
  tickCount: number;
  canUndo: boolean;
  climate: Climate;
  riverThr: number;
  setts: Settlement[];
  favored: number;
  terrain?: Record<TerrainField, Float32Array | Int32Array | Uint8Array>;
  overlay?: { j0: number; j1: number; rows: Record<OverlayField, Uint8Array> };
  /** Flat pairs of key and value. Keys can pass 2^32, so they travel as doubles. */
  routes?: { edges: Float64Array; rails: Float64Array };
  lots?: {
    count: number;
    cell: Int32Array;
    slot: Uint8Array;
    sett: Int16Array;
    dist: Float32Array;
  };
  /** New events, starting at this index of the event list. */
  events?: { from: number; items: SimEvent[] };
}

export type ToWorker =
  | { type: 'load'; seed: number; climate?: Climate }
  | { type: 'cmd'; seq: number; cmd: Command }
  | { type: 'speed'; tps: number }
  /** Stepped clock: run to a year or for a number of ticks, then answer with this id. */
  | { type: 'run'; id: number; untilYear?: number; ticks?: number };

export interface FromWorker {
  type: 'diff';
  /** Set when this answers a `run` request. */
  id?: number;
  /** Mean milliseconds per history tick in the batch behind this diff, or 0. */
  simMs: number;
  diff: Diff;
}
