import { N, type Settlement, type World, slope } from './grid';
import { connect, route } from './routes';
import { REASON, addSett, capFor, log, nameFor, sname } from './settlements';

export type NudgeKind = 'town' | 'abbey' | 'mine' | 'harbor' | 'rail' | 'bridge';

/** The four lines a straight bridge can take through a cell. */
const AXES = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
] as const;

const wet = (W: World, k: number): boolean =>
  W.KIND[k] === 1 || W.KIND[k] === 3 || (W.KIND[k] === 2 && W.H[k] < W.WL[k]);

function nearest(
  W: World,
  i: number,
  j: number,
  reach: number,
  ok: (s: Settlement) => boolean = () => true,
): Settlement | null {
  let best: Settlement | null = null,
    bd = reach;
  for (const s of W.setts) {
    if (s.ruin || !ok(s)) continue;
    const d = Math.hypot(s.i - i, s.j - j);
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best;
}

/**
 * A nudge: the player places one thing, and history bends around it. Every nudge writes a feed
 * line that says what happened, or why nothing could be done there.
 */
export function nudge(W: World, kind: NudgeKind, x: number, z: number): void {
  const i = Math.round(x),
    j = Math.round(z);
  if (i < 3 || j < 3 || i >= N - 3 || j >= N - 3) return;
  const k = j * N + i;
  if (kind === 'town') {
    if (W.KIND[k] !== 0 || W.H[k] < 0.15 || slope(W, k) > 1.3) {
      log(W, 'There is no firm ground for a town there');
      return;
    }
    if (nearest(W, i, j, 4)) {
      log(W, 'That is too close to another place for a town');
      return;
    }
    const nm = nameFor(W, W.FEAT[k]);
    const s = addSett(W, k, 'town', nm[0], 60, 0);
    s.key = nm[1];
    s.planted = true;
    s.cap = capFor(W, s);
    // Plain land may be a bare hillside, so only the water sites are named in the feed.
    const where = s.key === 'land' ? '' : ' ' + REASON[s.key];
    log(W, `Settlers follow your word, and ${s.name} is founded${where}`);
    return;
  }
  if (kind === 'abbey' || kind === 'mine') {
    const what = kind === 'abbey' ? 'an abbey' : 'a mine';
    if (W.KIND[k] !== 0 || W.H[k] < 0.15 || slope(W, k) > 1.3) {
      log(W, `There is no firm ground for ${what} there`);
      return;
    }
    if (nearest(W, i, j, 5)) {
      log(W, `That is too close to another place for ${what}`);
      return;
    }
    if (kind === 'abbey') {
      const s = addSett(W, k, 'abbey', sname(W, ['Abbey', 'Priory', 'Cloister']), 40, 350);
      log(W, `Monks raise ${s.name}, and pilgrims and trade follow`);
    } else {
      const s = addSett(W, k, 'mine', sname(W, ['Gulch', 'Hollow', 'Diggings', 'Lode']), 40, 900);
      log(W, `Miners follow your word to ${s.name}`);
    }
    return;
  }
  if (kind === 'harbor') {
    const s = nearest(W, i, j, 8, (t) => t.type === 'town' && (t.feat & 37) !== 0 && !t.harbor);
    if (!s) {
      log(W, 'There is no town on the water near enough for harbor works');
      return;
    }
    s.harbor = true;
    s.cap = capFor(W, s);
    log(W, `Harbor works rise at ${s.name}, and ships come from along the coast`);
    return;
  }
  if (kind === 'rail') {
    const s = nearest(W, i, j, 10);
    if (!s) {
      log(W, 'There is no place near enough to start a railway from');
      return;
    }
    const t = connect(W, s, 'rail', 1, 120, 'rail');
    if (!t) {
      log(W, `No railway could be laid from ${s.name}: the ground is too steep or too far`);
      return;
    }
    s.rail = true;
    log(W, `A railway is laid from ${s.name} to ${t.name}, ahead of its time`);
    return;
  }
  // Bridge: the shortest straight crossing of the water through this cell, bank to bank.
  if (!wet(W, k)) {
    log(W, 'A bridge needs water to cross: pick a spot on a river, a lake or a strait');
    return;
  }
  let best: { cells: number[]; a: number; b: number } | null = null;
  for (const [di, dj] of AXES) {
    const cells = [k];
    const end = [k, k];
    let ok = true;
    for (const side of [0, 1]) {
      const sg = side ? -1 : 1;
      let ci = i,
        cj = j;
      for (;;) {
        ci += di * sg;
        cj += dj * sg;
        if (ci < 2 || cj < 2 || ci >= N - 2 || cj >= N - 2 || cells.length > 9) {
          ok = false;
          break;
        }
        const c = cj * N + ci;
        if (!wet(W, c)) {
          end[side] = c;
          break;
        }
        cells.push(c);
      }
      if (!ok) break;
    }
    if (ok && (!best || cells.length < best.cells.length)) best = { cells, a: end[0], b: end[1] };
  }
  if (!best) {
    log(W, 'The water is too wide to bridge there');
    return;
  }
  for (const c of best.cells) W.BRIDGE[c] = 1;
  const A = nearest(W, best.a % N, (best.a / N) | 0, 60),
    B = nearest(W, best.b % N, (best.b / N) | 0, 60, (t) => t !== A);
  // The road runs from bank to bank, and on to the nearest place on each side.
  const kind2 = W.year > 1900 ? 2 : 1;
  let built = route(W, best.a, best.b, kind2);
  if (built && A) built = route(W, A.k, best.a, kind2) || built;
  if (built && B) built = route(W, best.b, B.k, kind2) || built;
  if (!built) {
    for (const c of best.cells) W.BRIDGE[c] = 0;
    log(W, 'No road could reach a bridge there');
    return;
  }
  if (A && B) {
    A.links++;
    B.links++;
    if (A.type === 'town') A.cap = capFor(W, A);
    if (B.type === 'town') B.cap = capFor(W, B);
    log(W, `A bridge now joins ${A.name} and ${B.name}`);
  } else log(W, 'A bridge now spans the water');
}
