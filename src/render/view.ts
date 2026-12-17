import type { World } from '../sim';
import type { CameraRig } from './camera';
import type { Quality } from './quality';

/** What the app needs from a renderer. Both the M0 debug view and the real renderer fit this. */
export interface WorldView {
  /** Day factor from the last sky update, 0 at night and 1 by day. */
  dayF: number;
  /** True while a sculpt stroke is in progress. */
  shaping: boolean;
  resize(): void;
  /** Bring everything up to date with the world. Pass force to skip throttles. */
  sync(W: World, now: number, force?: boolean): void;
  /** Refresh a rectangle of cells right away, during a sculpt stroke. */
  updateRegion(W: World, i0: number, j0: number, i1: number, j1: number): void;
  /** Forget what was drawn, for a new world. */
  invalidate(): void;
  setSky(tod: number): void;
  /** Seconds of animation time, for water and clouds. The caller owns the clock. */
  setTime(t: number): void;
  setRing(W: World, at: { x: number; z: number } | null, radius: number): void;
  setQuality(q: Quality): void;
  /** Display only. The sim has no seasons. */
  setSeason(season: 'summer' | 'autumn' | 'winter'): void;
  render(rig: CameraRig): void;
  /** Short description of the backend, for the frame-time readout. */
  info(): string;
}
