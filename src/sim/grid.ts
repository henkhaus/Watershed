import { Rng } from './rng';

export const N = 256;
export const NN = N * N;
export const HALF = (N - 1) / 2;
/** Metres per height unit. */
export const VM = 110;
export const MAX_BUILDINGS = 16000;

/** 8-neighborhood: di, dj, distance. */
export const NB: readonly (readonly [number, number, number])[] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, 1.414],
  [-1, 1, 1.414],
  [1, -1, 1.414],
  [-1, -1, 1.414],
];

export const KIND_LAND = 0;
export const KIND_SEA = 1;
export const KIND_LAKE = 2;
export const KIND_RIVER = 3;

export const FEAT_MOUTH = 1;
export const FEAT_MEET = 2;
export const FEAT_BAY = 4;
export const FEAT_RIVER = 8;
export const FEAT_LAKE = 16;
export const FEAT_COAST = 32;

export type SettlementType = 'town' | 'mine' | 'beach' | 'ski' | 'pass' | 'abbey';
export type SiteKey = 'mouth' | 'meet' | 'bay' | 'river' | 'lake' | 'coast' | 'land';
export type RouteKind = 1 | 2 | 3 | 'rail';

export interface Settlement {
  id: number;
  type: SettlementType;
  name: string;
  key: SiteKey;
  i: number;
  j: number;
  k: number;
  feat: number;
  pop: number;
  cap: number;
  links: number;
  tier: number;
  rail: boolean;
  hw: boolean;
  /** Cells at the top of each ski lift, or null. */
  lifts: number[] | null;
  ruin: boolean;
  /** Why it is a ruin: the land changed, or the mine closed. */
  ruinKind: '' | 'ruins' | 'ghost';
  /** Building count at the last lot refresh. */
  nbDrawn: number;
  /** Farm radius reached so far. */
  rf: number;
  gone: boolean;
  /** Held back by the player: it stays a small place. */
  held: boolean;
  /** Harbor works were built here at the player's word. */
  harbor: boolean;
  /** Founded by the player's hand. It keeps a foothold where history alone would not settle. */
  planted: boolean;
}

export interface SimEvent {
  year: number;
  text: string;
}

/** One building lot instance. The renderer decides how it looks. */
export interface BuildingLots {
  count: number;
  /** Cell index. */
  cell: Int32Array;
  /** Stack index within the cell (0 to 2). */
  slot: Uint8Array;
  /** Index into world.setts. */
  sett: Int16Array;
  /** Jittered distance from the settlement center. */
  dist: Float32Array;
}

/** All simulation state. Typed arrays are N x N, row-major (k = j * N + i). */
export interface World {
  seed: number;
  windB: number;
  rainK: number;
  tempK: number;
  riverThr: number;
  sortedFor: number;

  H: Float32Array;
  HD: Float32Array;
  F: Float32Array;
  ACC: Float32Array;
  RAIN: Float32Array;
  MO: Float32Array;
  WL: Float32Array;
  CV: Float32Array;
  TMP: Float32Array;
  SUIT: Float32Array;
  REC: Int32Array;
  WORD: Int32Array;
  FORD: Int32Array;
  QQ: Int32Array;
  KIND: Uint8Array;
  RAILC: Uint8Array;
  FEAT: Uint8Array;
  DW: Uint8Array;
  DON: Uint8Array;
  ROAD: Uint8Array;
  FARM: Uint8Array;
  BUILT: Uint8Array;
  /** Water cells a bridge was placed over. Routes may cross them. */
  BRIDGE: Uint8Array;

  // Shared binary heap (priority flood and A*). Keys are float32 on purpose, as in the prototype.
  hk: Float32Array;
  hv: Int32Array;
  hn: number;
  // A* scratch.
  GS: Float32Array;
  CAME: Int32Array;
  CLO: Uint8Array;

  // History.
  year: number;
  tickCount: number;
  simR: Rng;
  nextId: number;
  setts: Settlement[];
  /** Road edges: key = min(a, b) * NN + max(a, b), value = class 1 to 3. */
  edges: Map<number, number>;
  rails: Map<number, number>;
  pendingPass: number[];
  /** Prototype rules only: turns off the changes made since (used by the parity tests). */
  classic: boolean;
  /** Id of the town the player has favored, or 0. */
  favored: number;
  /** Tick at which it was favored, and how many extra roads it has been given since. */
  favorSince: number;
  favorLinks: number;
  events: SimEvent[];
  lots: BuildingLots;
  lotsDirty: boolean;

  // Editing.
  undo: Float32Array[];
  flatT: number;
  weatherCount: number;

  /** Change counters the renderer can watch. The sim only ever increments them. */
  rev: { terrain: number; overlay: number; routes: number; lots: number };
}

export function createWorld(): World {
  const f = () => new Float32Array(NN);
  const u = () => new Uint8Array(NN);
  const n = () => new Int32Array(NN);
  return {
    seed: 1,
    windB: 270,
    rainK: 0.8,
    tempK: 0.6,
    riverThr: 150,
    sortedFor: -1,
    H: f(),
    HD: f(),
    F: f(),
    ACC: f(),
    RAIN: f(),
    MO: f(),
    WL: f(),
    CV: f(),
    TMP: f(),
    SUIT: f(),
    REC: n(),
    WORD: n(),
    FORD: n(),
    QQ: n(),
    KIND: u(),
    RAILC: u(),
    FEAT: u(),
    DW: u(),
    DON: u(),
    ROAD: u(),
    FARM: u(),
    BUILT: u(),
    BRIDGE: u(),
    hk: new Float32Array(NN * 4),
    hv: new Int32Array(NN * 4),
    hn: 0,
    GS: f(),
    CAME: n(),
    CLO: u(),
    year: 800,
    tickCount: 0,
    simR: new Rng(7),
    nextId: 0,
    setts: [],
    edges: new Map(),
    rails: new Map(),
    pendingPass: [],
    classic: false,
    favored: 0,
    favorSince: 0,
    favorLinks: 0,
    events: [],
    lots: {
      count: 0,
      cell: new Int32Array(MAX_BUILDINGS),
      slot: new Uint8Array(MAX_BUILDINGS),
      sett: new Int16Array(MAX_BUILDINGS),
      dist: new Float32Array(MAX_BUILDINGS),
    },
    lotsDirty: false,
    undo: [],
    flatT: 0,
    weatherCount: 0,
    rev: { terrain: 0, overlay: 0, routes: 0, lots: 0 },
  };
}

/** Central-difference slope of H at cell k, in height units per cell. */
export function slope(W: World, k: number): number {
  const H = W.H;
  const i = k % N,
    j = (k / N) | 0;
  const l = H[i > 0 ? k - 1 : k],
    r = H[i < N - 1 ? k + 1 : k],
    u = H[j > 0 ? k - N : k],
    d = H[j < N - 1 ? k + N : k];
  return Math.hypot(r - l, d - u) * 0.5;
}

/** Temperature index at cell k: colder to the north and with height. */
export function temp(W: World, k: number): number {
  return W.tempK + 0.16 * (((k / N) | 0) / N - 0.5) - Math.max(0, W.H[k]) * 0.02;
}

/** Bilinear display height at grid coordinates, or null off the map. */
export function heightAt(W: World, gx: number, gz: number): number | null {
  if (gx < 0 || gz < 0 || gx >= N - 1 || gz >= N - 1) return null;
  const HD = W.HD;
  const i = gx | 0,
    j = gz | 0,
    fx = gx - i,
    fz = gz - j,
    k = j * N + i;
  return (
    HD[k] * (1 - fx) * (1 - fz) +
    HD[k + 1] * fx * (1 - fz) +
    HD[k + N] * (1 - fx) * fz +
    HD[k + N + 1] * fx * fz
  );
}

/** Refresh display height (H minus river carve) inside a rectangle. */
export function refreshDisplayHeight(
  W: World,
  i0: number,
  j0: number,
  i1: number,
  j1: number,
): void {
  i0 = Math.max(0, i0);
  j0 = Math.max(0, j0);
  i1 = Math.min(N - 1, i1);
  j1 = Math.min(N - 1, j1);
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const k = j * N + i;
      W.HD[k] = W.H[k] - W.CV[k];
    }
}

export function hpush(W: World, v: number, k: number): void {
  const hk = W.hk,
    hv = W.hv;
  if (W.hn >= hk.length) return;
  let i = W.hn++;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (hk[p] <= k) break;
    hk[i] = hk[p];
    hv[i] = hv[p];
    i = p;
  }
  hk[i] = k;
  hv[i] = v;
}

export function hpop(W: World): number {
  const hk = W.hk,
    hv = W.hv;
  const top = hv[0],
    k = hk[--W.hn],
    v = hv[W.hn];
  const hn = W.hn;
  let i = 0;
  for (;;) {
    let l = 2 * i + 1;
    if (l >= hn) break;
    if (l + 1 < hn && hk[l + 1] < hk[l]) l++;
    if (hk[l] >= k) break;
    hk[i] = hk[l];
    hv[i] = hv[l];
    i = l;
  }
  hk[i] = k;
  hv[i] = v;
  return top;
}
