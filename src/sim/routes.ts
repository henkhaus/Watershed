import { N, NN, NB, type RouteKind, type Settlement, type World, hpop, hpush, slope } from './grid';

/** The steepest step a railway may take, in height per cell. */
const RAIL_MAX_GRADE = 0.6;

/**
 * A* from cell a to cell b. On success the path is written into ROAD or RAILC and the edge
 * maps, and a pass candidate is queued if a road climbs high above both ends.
 */
export function route(W: World, a: number, b: number, kind: RouteKind): boolean {
  const { GS, CLO, CAME, KIND, H, WL, ROAD, RAILC } = W;
  const rail = kind === 'rail',
    lv = rail ? 1 : kind;
  GS.fill(Infinity);
  CLO.fill(0);
  W.hn = 0;
  GS[a] = 0;
  CAME[a] = -1;
  const bi = b % N,
    bj = (b / N) | 0,
    hc = (k: number) => Math.hypot((k % N) - bi, ((k / N) | 0) - bj) * 0.3;
  hpush(W, a, hc(a));
  let it = 0;
  const sk = rail ? 14 : kind === 3 ? 2.5 : 5,
    rc = rail ? 3 : kind === 3 ? 2 : 8;
  while (W.hn && it++ < 70000) {
    const c = hpop(W);
    if (c === b) break;
    if (CLO[c]) continue;
    CLO[c] = 1;
    const ci = c % N,
      cj = (c / N) | 0;
    for (const nb of NB) {
      const i = ci + nb[0],
        j = cj + nb[1];
      if (i < 1 || j < 1 || i >= N - 1 || j >= N - 1) continue;
      const n = j * N + i;
      if (CLO[n]) continue;
      const K = KIND[n];
      // Open water is closed to routes, except where a bridge was placed.
      if ((K === 1 || (K === 2 && H[n] < WL[n])) && !W.BRIDGE[n]) continue;
      let cst = nb[2] * (1 + slope(W, n) * sk + Math.max(0, H[n] - 14) * (rail ? 0.6 : 0.3));
      if (rail && !W.classic) {
        // A train cannot climb what a cart can. Steps steeper than the limit are closed to
        // rails, and anything near it costs dearly, so lines keep to valleys and coasts. A
        // town that can only be reached up a mountainside gets no railway.
        const grade = Math.abs(H[n] - H[c]) / nb[2];
        if (grade > RAIL_MAX_GRADE) continue;
        cst += nb[2] * 40 * grade * grade;
      }
      if (K === 3) cst += rc;
      if (rail) {
        if (RAILC[n]) cst *= 0.3;
      } else if (ROAD[n]) cst *= ROAD[n] >= lv ? 0.3 : 0.5;
      const g = GS[c] + cst;
      if (g < GS[n]) {
        GS[n] = g;
        CAME[n] = c;
        hpush(W, n, g + hc(n));
      }
    }
  }
  if (GS[b] === Infinity) return false;
  const M = rail ? W.rails : W.edges;
  let k = b,
    prev = -1,
    top = -1,
    th = -99;
  while (k !== -1) {
    if (rail) RAILC[k] = 1;
    else ROAD[k] = Math.max(ROAD[k], lv);
    if (prev >= 0) {
      const key = Math.min(k, prev) * NN + Math.max(k, prev);
      M.set(key, Math.max(M.get(key) || 0, lv));
    }
    if (H[k] > th) {
      th = H[k];
      top = k;
    }
    prev = k;
    k = CAME[k];
  }
  if (!rail && (kind as number) < 3 && W.year < 1950 && th > 9 && th - Math.max(H[a], H[b]) > 5)
    W.pendingPass.push(top);
  W.rev.overlay++;
  W.rev.routes++;
  return true;
}

/** Link s to its nearest eligible neighbor. Returns the neighbor on success. */
export function connect(
  W: World,
  s: Settlement,
  kind: RouteKind,
  minTier: number,
  maxD: number,
  flag?: 'rail' | 'hw',
): Settlement | null {
  let to: Settlement | null = null,
    nd = maxD;
  for (const t of W.setts) {
    if (t === s || t.ruin || t.tier < minTier) continue;
    if (flag && !t[flag] && W.setts.some((x) => x[flag])) continue;
    const d = Math.hypot(t.i - s.i, t.j - s.j);
    if (d < nd) {
      nd = d;
      to = t;
    }
  }
  if (!to) return null;
  if (route(W, s.k, to.k, kind)) {
    if (flag) to[flag] = true;
    return to;
  }
  return null;
}
