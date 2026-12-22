import {
  MAX_BUILDINGS,
  N,
  NN,
  NB,
  type Settlement,
  type SettlementType,
  type SiteKey,
  type World,
  slope,
  temp,
} from './grid';
import { hash, ridged } from './noise';
import { route } from './routes';

const PRE = [
  'Ash',
  'Bram',
  'Cal',
  'Dun',
  'El',
  'Fen',
  'Gar',
  'Hol',
  'Ives',
  'Kel',
  'Lin',
  'Mar',
  'Nor',
  'Oak',
  'Pen',
  'Ros',
  'Sel',
  'Tor',
  'Wil',
  'Yar',
  'Bel',
  'Cor',
  'Har',
  'Wren',
  'Thorn',
  'Ald',
  'Brook',
  'Elm',
  'Fair',
  'Hart',
  'Lark',
  'Moss',
  'Red',
  'Wy',
];
const SUF: Record<SiteKey, string[]> = {
  mouth: ['mouth', 'port', 'haven'],
  meet: ['ford', 'minster', 'bridge'],
  bay: ['haven', 'port', 'wick'],
  river: ['ford', 'bridge', 'burn', 'mill'],
  lake: ['mere', 'water', 'holm'],
  coast: ['sea', 'cliff', 'strand'],
  land: ['ton', 'by', 'field', 'stead', 'ley', 'dale', 'thorpe'],
};
export const REASON: Record<SiteKey, string> = {
  mouth: 'at a river mouth',
  meet: 'where two rivers meet',
  bay: 'on a sheltered bay',
  river: 'beside a river',
  lake: 'on a lake shore',
  coast: 'on the coast',
  land: 'on good farmland',
};

export const TIERS = ['hamlet', 'village', 'town', 'city'];
export const tierOf = (p: number): number => (p < 200 ? 0 : p < 1000 ? 1 : p < 6000 ? 2 : 3);
export const targetNB = (p: number, classic = false): number =>
  classic
    ? Math.min(260, Math.round(2 + Math.pow(p, 0.55) * 0.32))
    : // Past a few thousand people a town spreads faster than the prototype let it, so a large
      // modern city covers several times the ground of a market town.
      Math.min(
        1600,
        Math.round(2 + Math.pow(p, 0.55) * 0.32 + Math.pow(Math.max(0, p - 5000), 0.72) * 0.22),
      );

export function log(W: World, text: string): void {
  W.events.push({ year: W.year, text });
}

export function nameFor(W: World, F: number): [string, SiteKey] {
  const r = W.simR;
  const key: SiteKey =
    F & 1
      ? 'mouth'
      : F & 2
        ? 'meet'
        : F & 4
          ? 'bay'
          : F & 8
            ? 'river'
            : F & 16
              ? 'lake'
              : F & 32
                ? 'coast'
                : 'land';
  const L = SUF[key];
  for (let a = 0; a < 25; a++) {
    const p = PRE[(r.next() * PRE.length) | 0];
    const n = p + L[(r.next() * L.length) | 0];
    if (!W.setts.some((s) => s.name === n)) return [n, key];
  }
  return ['New ' + PRE[(r.next() * PRE.length) | 0], key];
}

export function sname(W: World, list: string[]): string {
  const r = W.simR;
  for (let a = 0; a < 25; a++) {
    const p = PRE[(r.next() * PRE.length) | 0];
    const n = p + ' ' + list[(r.next() * list.length) | 0];
    if (!W.setts.some((s) => s.name === n)) return n;
  }
  return 'Upper ' + PRE[(r.next() * PRE.length) | 0];
}

/** The least room a planted town has. */
export const PLANTED_ROOM = 600;

/** Carrying capacity from the appeal of the surrounding 9 x 9 window, site and links. */
export function capFor(W: World, s: Settlement): number {
  const SUIT = W.SUIT;
  let a = 0,
    c = 0;
  for (let dj = -4; dj <= 4; dj++)
    for (let di = -4; di <= 4; di++) {
      const i = s.i + di,
        j = s.j + dj;
      if (i < 0 || j < 0 || i >= N || j >= N) continue;
      a += Math.min(1, SUIT[j * N + i]);
      c++;
    }
  a /= c;
  // A town the player planted has room for a few hundred people wherever it stands.
  return Math.max(
    s.planted ? PLANTED_ROOM : 0,
    120 +
      2800 *
        a *
        a *
        (s.feat & 5 ? 1.6 : 1) *
        (s.feat & 2 ? 1.3 : 1) *
        (1 + 0.15 * Math.min(s.links, 5)) *
        (s.harbor ? 1.5 : 1),
  );
}

function nearSeaK(W: World, k: number): boolean {
  for (const nb of NB) {
    const n = k + nb[1] * N + nb[0];
    if (n >= 0 && n < NN && W.KIND[n] === 1) return true;
  }
  return false;
}

function blank(W: World, k: number, type: SettlementType): Settlement {
  return {
    id: ++W.nextId,
    type,
    name: '',
    key: 'land',
    i: k % N,
    j: (k / N) | 0,
    k,
    feat: W.FEAT[k],
    pop: 0,
    cap: 0,
    links: 0,
    tier: 0,
    rail: false,
    hw: false,
    lifts: null,
    ruin: false,
    ruinKind: '',
    nbDrawn: 0,
    rf: 0,
    gone: false,
    held: false,
    harbor: false,
    planted: false,
  };
}

/**
 * Favor one town, or none with id 0. The region looks to a favored town: it can hold more
 * people, grows faster, is not drawn away by bigger neighbors, gathers extra roads and is first
 * in line for the railway and the highway. Only one town is favored at a time.
 */
export function favor(W: World, id: number): void {
  const old = W.setts.find((x) => x.id === W.favored);
  if (id === 0) {
    if (old) log(W, `${old.name} goes back to its own pace`);
    W.favored = 0;
    return;
  }
  const s = W.setts.find((x) => x.id === id);
  if (!s || s.ruin || s.type !== 'town' || s.id === W.favored) return;
  s.held = false;
  W.favored = s.id;
  W.favorSince = W.tickCount;
  W.favorLinks = 0;
  log(W, `The region begins to look to ${s.name}`);
}

/** Hold a place back so it stays small, or let it grow again. Any number can be held. */
export function hold(W: World, id: number, on: boolean): void {
  const s = W.setts.find((x) => x.id === id);
  if (!s || s.ruin || s.held === on) return;
  s.held = on;
  if (on && W.favored === s.id) W.favored = 0;
  log(W, on ? `${s.name} settles for a quieter life` : `${s.name} is free to grow again`);
}

/** Remove a place altogether: its people leave, or its ruins are cleared. */
export function abandon(W: World, id: number): void {
  const s = W.setts.find((x) => x.id === id);
  if (!s) return;
  if (W.favored === s.id) W.favored = 0;
  log(W, s.ruin ? `The ruins of ${s.name} are cleared away` : `${s.name} is left to the fields`);
  removeSett(W, s);
  placeLots(W);
}

/** Give the favored town a road to its next nearest neighbor, up to three in all. */
export function favorRoad(W: World, s: Settlement): void {
  const near = W.setts
    .filter((t) => t !== s && !t.ruin && t.type !== 'pass')
    .map((t) => [Math.hypot(t.i - s.i, t.j - s.j), t] as [number, Settlement])
    .filter((p) => p[0] < 70)
    .sort((a, b) => a[0] - b[0] || a[1].id - b[1].id);
  const to = near[W.favorLinks]?.[1];
  W.favorLinks++;
  if (!to || !route(W, s.k, to.k, W.year > 1900 ? 2 : 1)) return;
  s.links++;
  to.links++;
  s.cap = capFor(W, s);
  if (to.type === 'town') to.cap = capFor(W, to);
}

/** Try to found one ordinary settlement at the best of 400 sampled cells. */
export function found(W: World): void {
  const { SUIT, setts, simR, year } = W;
  let best = 0,
    bk = -1;
  for (let q = 0; q < 400; q++) {
    const k = (simR.next() * NN) | 0;
    let v = SUIT[k];
    if (v < 0.3) continue;
    const i = k % N,
      j = (k / N) | 0;
    let near = 1e9;
    for (const t of setts) {
      const d = Math.hypot(t.i - i, t.j - j);
      if (d < near) near = d;
    }
    if (near < (year < 1300 ? 12 : 9)) continue;
    if (setts.length && near < 35) v *= 1.25;
    v *= 0.85 + simR.next() * 0.3;
    if (v > best) {
      best = v;
      bk = k;
    }
  }
  if (bk < 0 || best < 0.45) return;
  const nm = nameFor(W, W.FEAT[bk]);
  const s = blank(W, bk, 'town');
  s.name = nm[0];
  s.key = nm[1];
  s.pop = 30 + simR.next() * 40;
  let to: Settlement | null = null,
    nd = 46;
  for (const t of setts) {
    if (t.ruin) continue;
    const d = Math.hypot(t.i - s.i, t.j - s.j);
    if (d < nd) {
      nd = d;
      to = t;
    }
  }
  setts.push(s);
  if (to && route(W, bk, to.k, year > 1900 ? 2 : 1)) {
    s.links++;
    to.links++;
    to.cap = capFor(W, to);
  }
  s.cap = capFor(W, s);
  log(W, `${s.name} founded ${REASON[s.key]}`);
  W.lotsDirty = true;
}

/** Claim farm plots around a growing town. Returns true if the farm radius grew. */
export function farms(W: World, s: Settlement): boolean {
  const { FARM, KIND, H, RAIN, seed } = W;
  const R = Math.floor(Math.min(14, 1.5 + Math.sqrt(s.pop) / 7));
  if (R <= s.rf) return false;
  s.rf = R;
  for (let dj = -R; dj <= R; dj++)
    for (let di = -R; di <= R; di++) {
      if (di * di + dj * dj > R * R) continue;
      const i = s.i + di,
        j = s.j + dj;
      if (i < 1 || j < 1 || i >= N - 1 || j >= N - 1) continue;
      const k = j * N + i;
      if (
        FARM[k] ||
        KIND[k] !== 0 ||
        H[k] < 0.2 ||
        slope(W, k) > 0.6 ||
        temp(W, k) < 0.3 ||
        RAIN[k] < 0.35
      )
        continue;
      if (hash(i >> 1, j >> 1, s.id) > 0.85) continue;
      FARM[k] = 1 + ((hash(i >> 1, (j + (i >> 2)) >> 1, seed + 3) * 3) | 0);
    }
  W.rev.overlay++;
  return true;
}

/** Add a special settlement and link it to its nearest neighbor (waystations excepted). */
export function addSett(
  W: World,
  k: number,
  type: SettlementType,
  name: string,
  pop: number,
  cap: number,
): Settlement {
  const s = blank(W, k, type);
  s.name = name;
  s.pop = pop;
  s.cap = cap;
  W.setts.push(s);
  let to: Settlement | null = null,
    nd = 60;
  for (const t of W.setts) {
    if (t === s || t.ruin) continue;
    const d = Math.hypot(t.i - s.i, t.j - s.j);
    if (d < nd) {
      nd = d;
      to = t;
    }
  }
  if (to && !(s.type === 'pass') && route(W, s.k, to.k, W.year > 1900 ? 2 : 1)) {
    s.links++;
    to.links++;
  }
  W.lotsDirty = true;
  W.rev.routes++;
  return s;
}

/** Try to place a mine, beach resort or ski resort at the best of 600 sampled cells. */
export function special(W: World, type: 'mine' | 'beach' | 'ski'): void {
  const { KIND, H, setts, simR, seed, tempK } = W;
  let best = 0,
    bk = -1,
    ex = 0;
  for (let q = 0; q < 600; q++) {
    const k = (simR.next() * NN) | 0,
      i = k % N,
      j = (k / N) | 0;
    if (i < 10 || j < 10 || i > N - 11 || j > N - 11 || KIND[k] !== 0) continue;
    let sc = 0,
      e = 0;
    if (type === 'ski') {
      const t = temp(W, k);
      if (t < 0.12 || t > 0.34 || slope(W, k) > 1.1 || H[k] < 6) continue;
      let ph = -99;
      for (let dj = -8; dj <= 8; dj++)
        for (let di = -8; di <= 8; di++) {
          const n = k + dj * N + di;
          if (H[n] > ph) ph = H[n];
        }
      if (tempK + 0.16 * (j / N - 0.5) - ph * 0.02 > 0.14 || ph - H[k] < 5) continue;
      e = ph - H[k];
      sc = e / 14 + (H[k + N] - H[k - N] > 0 ? 0.3 : 0);
    } else if (type === 'beach') {
      const t = temp(W, k);
      if (H[k] < 0.1 || H[k] > 1.2 || slope(W, k) > 0.5 || t < 0.56 || !nearSeaK(W, k)) continue;
      let sand = 0;
      for (let dj = -3; dj <= 3; dj++)
        for (let di = -3; di <= 3; di++) {
          const n = k + dj * N + di;
          if (KIND[n] === 0 && H[n] >= 0 && H[n] < 1.2) sand++;
        }
      sc = (t - 0.5) * 4 + sand / 25;
      e = t;
    } else {
      if (H[k] < 6 || H[k] > 26) continue;
      const sl = slope(W, k);
      if (sl < 0.4 || sl > 1.6) continue;
      const ore = ridged(i * 0.09, j * 0.09, 2, seed + 71);
      if (ore < 0.75) continue;
      sc = ore;
    }
    let near = 1e9,
      nl = 1e9;
    for (const s of setts) {
      const d = Math.hypot(s.i - i, s.j - j);
      if (d < near) near = d;
      if (!s.ruin && s.tier >= 1 && d < nl) nl = d;
    }
    if (near < 8 || nl > 45) continue;
    sc *= 0.85 + simR.next() * 0.3;
    if (sc > best) {
      best = sc;
      bk = k;
      ex = e;
    }
  }
  if (bk < 0) return;
  if (type === 'ski') {
    const s = addSett(
      W,
      bk,
      'ski',
      sname(W, ['Peak', 'Ridge', 'Basin', 'Bowl']),
      40,
      500 + ex * 160,
    );
    s.lifts = [];
    const c: number[] = [];
    for (let dj = -8; dj <= 8; dj++)
      for (let di = -8; di <= 8; di++) {
        const n = bk + dj * N + di;
        if (temp(W, n) < 0.15) c.push(n);
      }
    c.sort((a, b) => H[b] - H[a]);
    for (const n of c) {
      if (s.lifts.length >= 3) break;
      if (s.lifts.every((m) => Math.hypot((m % N) - (n % N), ((m / N) | 0) - ((n / N) | 0)) >= 4))
        s.lifts.push(n);
    }
    log(W, `${s.name} ski resort opens below the snowfields`);
  } else if (type === 'beach') {
    const s = addSett(
      W,
      bk,
      'beach',
      sname(W, ['Beach', 'Sands', 'Shores']),
      40,
      Math.min(4000, 800 + (ex - 0.55) * 12000),
    );
    log(W, `Holidaymakers discover ${s.name}`);
  } else {
    const name = sname(W, ['Gulch', 'Hollow', 'Diggings', 'Lode']);
    const s = addSett(W, bk, 'mine', name, 40, 400 + simR.next() * 1100);
    log(W, `Ore in the hills, and ${s.name} springs up`);
  }
}

/** Turn queued pass candidates into waystations. */
export function resolvePasses(W: World): void {
  const { pendingPass, KIND, setts, simR } = W;
  while (pendingPass.length) {
    const k = pendingPass.pop() as number;
    if (KIND[k] !== 0 || slope(W, k) > 1.1) continue;
    const i = k % N,
      j = (k / N) | 0;
    if (setts.some((s) => Math.hypot(s.i - i, s.j - j) < 8)) continue;
    const name = sname(W, ['Pass']);
    const s = addSett(W, k, 'pass', name, 30, 250 + simR.next() * 350);
    log(W, `A waystation grows at ${s.name}`);
  }
}

export function removeSett(W: World, s: Settlement): void {
  s.gone = true;
  const i = W.setts.indexOf(s);
  if (i >= 0) W.setts.splice(i, 1);
  W.lotsDirty = true;
  W.rev.routes++;
}

/** After the land or climate changes: abandon drowned or cliff-top places, drop flooded routes. */
export function checkRuins(W: World): void {
  const { KIND, H, WL, ROAD, RAILC, FARM, edges, rails } = W;
  for (const s of W.setts) {
    if (s.ruin) continue;
    const k = s.k,
      K = KIND[k];
    if (K === 1 || (K === 2 && H[k] < WL[k]) || H[k] < 0 || slope(W, k) > 1.8) {
      s.ruin = true;
      s.ruinKind = 'ruins';
      s.pop = 0;
      log(W, `${s.name} was abandoned as the land changed`);
    } else if (s.type === 'town') s.cap = capFor(W, s);
  }
  for (let k = 0; k < NN; k++) {
    const wet = KIND[k] === 1 || (KIND[k] === 2 && H[k] < WL[k]);
    if (wet && !W.BRIDGE[k]) {
      ROAD[k] = 0;
      RAILC[k] = 0;
    }
    if (FARM[k] && KIND[k] !== 0) FARM[k] = 0;
  }
  for (const [key] of edges) if (!ROAD[Math.floor(key / NN)] || !ROAD[key % NN]) edges.delete(key);
  for (const [key] of rails)
    if (!RAILC[Math.floor(key / NN)] || !RAILC[key % NN]) rails.delete(key);
  placeLots(W);
  W.rev.routes++;
}

/** How far from its center a settlement's lots can lie, in cells. The prototype stopped at 18. */
const REACH = 28;
// Spiral of offsets around a center, nearest first, with a little jitter.
const OFF: [number, number, number][] = [];
for (let dj = -REACH; dj <= REACH; dj++)
  for (let di = -REACH; di <= REACH; di++) {
    const d = Math.hypot(di, dj);
    if (d <= REACH) OFF.push([di, dj, d + hash(di + 40, dj + 40, 5) * 0.9]);
  }
OFF.sort((a, b) => a[2] - b[2]);

/** Lay out building lots for every settlement. Fills BUILT and world.lots. */
export function placeLots(W: World): void {
  const { BUILT, KIND, H, ROAD, lots } = W;
  let nw = 0;
  BUILT.fill(0);
  for (let si = 0; si < W.setts.length; si++) {
    const s = W.setts[si];
    const nb = s.ruin ? Math.ceil(s.nbDrawn * 0.4) : targetNB(s.pop, W.classic);
    if (!s.ruin) s.nbDrawn = nb;
    const R = Math.sqrt(nb),
      big = !s.ruin && s.type === 'town' && s.pop > 3000;
    let placed = 0;
    // Buildings gather on the gentlest ground near the center, so a place on a mountainside
    // nestles into its bench or hollow and is not strung up the slope. On flat land the order
    // is the plain spiral. The prototype used the spiral everywhere.
    let order: readonly [number, number, number][] = OFF;
    if (!W.classic) {
      const reach = Math.min(REACH, R * 1.5 + 3),
        scored: [number, [number, number, number]][] = [];
      for (const o of OFF) {
        if (o[2] > reach) break;
        const i = s.i + o[0],
          j = s.j + o[1];
        if (i < 1 || j < 1 || i >= N - 1 || j >= N - 1) continue;
        // Ground well above or below the center counts against a cell too: a ridge crest is
        // level along its top, and would otherwise draw a row of houses up it.
        const k = j * N + i,
          dh = H[k] - H[s.k];
        scored.push([o[2] + slope(W, k) * 5 + (dh > 0 ? dh * 2.2 : -dh * 1.2), o]);
      }
      scored.sort((a, b) => a[0] - b[0]);
      order = scored.map((p) => p[1]);
    }
    for (const o of order) {
      if (W.classic && Math.hypot(o[0], o[1]) > 18) continue;
      if (placed >= nb || nw >= MAX_BUILDINGS) break;
      const i = s.i + o[0],
        j = s.j + o[1];
      if (i < 1 || j < 1 || i >= N - 1 || j >= N - 1) continue;
      const k = j * N + i;
      if (KIND[k] !== 0 || H[k] < 0.15 || ROAD[k] || slope(W, k) > 1.2) continue;
      if (o[2] > 2 && hash(i, j, s.id + 77) > 0.78) continue;
      const per = big && o[2] < R * 0.35 ? 3 : !s.ruin && s.pop > 800 && o[2] < R * 0.5 ? 2 : 1;
      BUILT[k] = 1;
      for (let q = 0; q < per && placed < nb && nw < MAX_BUILDINGS; q++) {
        lots.cell[nw] = k;
        lots.slot[nw] = q;
        lots.sett[nw] = si;
        lots.dist[nw] = o[2];
        nw++;
        placed++;
      }
    }
  }
  lots.count = nw;
  W.lotsDirty = false;
  W.rev.lots++;
  W.rev.overlay++;
}
