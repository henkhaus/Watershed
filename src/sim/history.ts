import { type World } from './grid';
import { sstep } from './noise';
import { Rng } from './rng';
import { connect } from './routes';
import {
  TIERS,
  farms,
  favorRoad,
  found,
  log,
  placeLots,
  removeSett,
  resolvePasses,
  special,
  targetNB,
  tierOf,
} from './settlements';

/** How much more room a favored town has, and how fast it grows (others: 0.07). */
const FAVOR_ROOM = 9;
/** Even on a poor site, a favored town has room for this many once industry is in full swing. */
const FAVOR_FLOOR = 50000;
const FAVOR_PACE = 0.11;
/** Towns within this many cells of an abbey have a quarter more room. */
const ABBEY_REACH = 14;
/** A held place has this share of its usual room. */
const HELD_ROOM = 0.25;

/** Clear all settlements and routes and start again at year 800. */
export function resetHistory(W: World): void {
  W.setts.length = 0;
  W.ROAD.fill(0);
  W.RAILC.fill(0);
  W.FARM.fill(0);
  W.BUILT.fill(0);
  W.BRIDGE.fill(0);
  W.edges.clear();
  W.rails.clear();
  W.pendingPass.length = 0;
  W.nextId = 0;
  W.favored = 0;
  W.year = 800;
  W.simR = new Rng(W.seed * 31 + 7);
  W.events.length = 0;
  placeLots(W);
  W.rev.routes++;
}

/** Advance history by one tick. */
export function tick(W: World): void {
  const setts = W.setts,
    simR = W.simR;
  const prev = W.year;
  W.year += W.year < 1500 ? 10 : W.year < 1800 ? 5 : W.year < 1950 ? 2 : 1;
  W.tickCount++;
  const year = W.year;
  const at = (y: number, m: string) => {
    if (prev < y && year >= y) log(W, m);
  };
  at(1760, 'Industry arrives, and towns can grow larger');
  at(1850, 'Prospectors head into the mountains');
  at(1880, 'Railways begin to knit the region together');
  at(1920, 'Seaside holidays become fashionable');
  at(1950, 'Ski lifts begin to climb the snowy peaks');
  at(1955, 'Highways begin to link the cities');
  at(2026, 'The present day. Time keeps drifting on');

  const u = sstep(1750, 1980, year),
    u2 = sstep(1650, 1950, year),
    live = setts.filter((s) => !s.ruin);
  // The favored town, if it still stands. Without one, nothing below differs from the prototype.
  const fav = W.favored ? (live.find((s) => s.id === W.favored) ?? null) : null;
  if (W.favored && !fav) W.favored = 0;

  // Growth.
  const abbeys = live.filter((s) => s.type === 'abbey');
  for (const s of live) {
    let eff: number;
    if (s.type === 'town') {
      eff = s.cap * (1 + 3 * u * sstep(300, 1500, s.pop));
      // Its room keeps rising after 1980, so it goes on growing where others level off.
      if (s === fav)
        eff =
          Math.max(eff * FAVOR_ROOM, FAVOR_FLOOR * (0.1 + 0.9 * u)) *
          (1 + Math.max(0, year - 1980) / 70);
      else if (s.tier === 0 && year > 1850) eff *= 0.7;
      let pull = 0;
      if (u2 > 0 && s !== fav)
        for (const t of live) {
          if (t === s || t.type !== 'town' || t.pop < s.pop * (t === fav ? 1 : 1.5)) continue;
          const d = Math.hypot(t.i - s.i, t.j - s.j);
          if (d < 30) pull += 1.3 * (1 - d / 30) * Math.min(1, t.pop / (s.pop * 4));
        }
      // A planted town keeps at least half its room against the pull of bigger neighbors.
      eff *= Math.max(s.planted ? 0.5 : 0.06, 1 - pull * u2);
    } else eff = s.cap * (s.type === 'mine' && year >= 1960 ? 0.1 : 1);
    if (s.held) eff *= HELD_ROOM;
    // An abbey draws pilgrims and trade to the towns around it.
    if (s.type === 'town' && abbeys.some((a) => Math.hypot(a.i - s.i, a.j - s.j) < ABBEY_REACH))
      eff *= 1.25;
    const g = (s === fav ? FAVOR_PACE : 0.07) * s.pop * (1 - s.pop / eff);
    s.pop = Math.max(5, s.pop + Math.max(g, -0.08 * s.pop) + (g > 0 ? 0.4 : 0));
    const t = targetNB(s.pop, W.classic);
    if (Math.abs(t - s.nbDrawn) >= Math.max(1, s.nbDrawn * 0.12)) W.lotsDirty = true;
    if (s.type === 'town' && farms(W, s)) W.lotsDirty = true;
    const tr = tierOf(s.pop);
    if (tr > s.tier) {
      s.tier = tr;
      if (tr >= 2 && s.type === 'town') {
        log(W, `${s.name} has grown into a ${TIERS[tr]}`);
        connect(W, s, 2, 2, 60);
      }
    } else if (tr < s.tier) s.tier = tr;
  }

  if (fav && W.favorLinks < 3 && (W.tickCount - W.favorSince) % 6 === 1) favorRoad(W, fav);

  // Consolidation and decline.
  for (const s of live) {
    if (s.gone || s === fav) continue;
    let big = null,
      bd = 1e9;
    for (const t of setts) {
      if (t === s || t.ruin || t.gone || t.pop <= s.pop) continue;
      const d = Math.hypot(t.i - s.i, t.j - s.j);
      if (d < bd) {
        bd = d;
        big = t;
      }
    }
    if (
      s.type === 'town' &&
      !s.planted &&
      year > 1850 &&
      big &&
      big.type === 'town' &&
      bd < 4 + Math.sqrt(big.pop) / 14 &&
      big.pop > s.pop * 4
    ) {
      big.pop += s.pop * 0.6;
      removeSett(W, s);
      log(W, `${s.name} has been absorbed into ${big.name}`);
      continue;
    }
    if (s.type !== 'town') {
      if (s.type === 'mine' && year >= 1965 && s.pop < 80) {
        s.ruin = true;
        s.ruinKind = 'ghost';
        log(W, `The mines close, and ${s.name} is a ghost town now`);
        W.lotsDirty = true;
      }
      continue;
    }
    // A held town stays small but does not empty out.
    if (!s.held && !s.planted && s.pop < (year > 1850 ? 60 : 35) && year > 1700) {
      removeSett(W, s);
      log(
        W,
        big ? `${s.name} empties out as families move to ${big.name}` : `${s.name} has faded away`,
      );
    }
  }

  // New places.
  let n = 0;
  for (const s of setts) if (!s.ruin) n++;
  if (n < 60 && simR.next() < (0.3 + 0.01 * Math.min(n, 20)) * (1 - 0.85 * sstep(1700, 1900, year)))
    found(W);
  const cnt = (t: string) => setts.filter((x) => x.type === t).length;
  if (year >= 1850 && year < 1960 && cnt('mine') < 4 && simR.next() < 0.08) special(W, 'mine');
  if (year >= 1920 && cnt('beach') < 3 && simR.next() < 0.03) special(W, 'beach');
  if (year >= 1950 && cnt('ski') < 3 && simR.next() < 0.08) special(W, 'ski');

  // Railways and highways.
  if (year >= 1880) {
    const c =
      fav && !fav.rail && fav.tier >= 1
        ? fav
        : setts.find((s) => !s.ruin && !s.rail && s.tier >= 2);
    if (c) {
      const t = connect(W, c, 'rail', 2, 90, 'rail');
      c.rail = true;
      if (t && setts.filter((x) => x.rail).length <= 4) log(W, `The railway reaches ${c.name}`);
    }
  }
  if (year >= 1955) {
    const c =
      fav && !fav.hw && fav.tier >= 2 ? fav : setts.find((s) => !s.ruin && !s.hw && s.tier >= 3);
    if (c) {
      c.hw = true;
      const t = connect(W, c, 3, 3, 140);
      if (t) {
        t.hw = true;
        log(W, `A highway now links ${c.name} and ${t.name}`);
      }
    }
  }
  resolvePasses(W);

  // The prototype refreshed building lots on the next animation frame. Doing it here, at the
  // end of the tick, keeps the result independent of frame timing.
  if (W.lotsDirty) placeLots(W);
}
