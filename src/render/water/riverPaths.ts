import { KIND_RIVER, KIND_SEA, N, NN, type World } from '../../sim';

/** Sea shallower than this reads as wet sand, so a river is drawn on across it. */
const SHOAL = 0.5;

/** One river reach, source to end. */
export interface RiverPath {
  /** Cell indices in downstream order. */
  cells: number[];
  /** How the reach ends: in still water, in a larger river, or at the map edge. */
  end: 'water' | 'river' | 'edge';
}

/** True for cells that carry a channel. Banks that big rivers widen onto are left out. */
export const isChannel = (W: World, k: number): boolean =>
  W.KIND[k] === KIND_RIVER && W.ACC[k] > W.riverThr;

/** Full ribbon width in cells for a channel cell. Follows the same log curve as the carve. */
export function riverWidth(W: World, k: number): number {
  return Math.min(1.6, 0.34 + 0.26 * Math.log(Math.max(1, W.ACC[k] / W.riverThr)));
}

/**
 * Trace every channel cell into reaches along the flow graph. At a confluence the larger
 * inflow carries on as the main stem and the smaller one ends on the confluence cell. A reach
 * that arrives at a lake or the sea ends on its first water cell.
 */
export function traceRivers(W: World): RiverPath[] {
  const { REC, ACC } = W;
  const main = new Int32Array(NN).fill(-1);
  const inflows = new Uint8Array(NN);
  for (let k = 0; k < NN; k++) {
    if (!isChannel(W, k)) continue;
    const r = REC[k];
    if (r < 0 || !isChannel(W, r)) continue;
    inflows[r]++;
    if (main[r] < 0 || ACC[k] > ACC[main[r]]) main[r] = k;
  }
  const paths: RiverPath[] = [];
  for (let k = 0; k < NN; k++) {
    if (!isChannel(W, k)) continue;
    // Every reach starts at a source. Main stems run on through their confluences.
    if (inflows[k] !== 0) continue;
    const cells = [k];
    let c = k,
      end: RiverPath['end'] = 'edge';
    for (let guard = 0; guard < NN; guard++) {
      const r = REC[c];
      if (r < 0) break;
      cells.push(r);
      if (!isChannel(W, r)) {
        end = 'water';
        // Across a shoal the sea is too thin to show. Carry on to deeper water, so the river
        // is not left stopping on what looks like beach.
        let s = r;
        for (let q = 0; q < 14 && W.KIND[s] === KIND_SEA && W.H[s] > -SHOAL; q++) {
          const nx = REC[s];
          if (nx < 0 || nx === s || W.KIND[nx] !== KIND_SEA || cells.includes(nx)) break;
          cells.push(nx);
          s = nx;
        }
        break;
      }
      if (main[r] !== c) {
        end = 'river';
        break;
      }
      c = r;
    }
    if (cells.length >= 2) paths.push({ cells, end });
  }
  return paths;
}

export const cellX = (k: number): number => k % N;
export const cellZ = (k: number): number => (k / N) | 0;
