import {
  FEAT_BAY,
  FEAT_COAST,
  FEAT_LAKE,
  FEAT_MOUTH,
  KIND_LAKE,
  KIND_LAND,
  KIND_SEA,
  N,
  type Settlement,
  type SettlementType,
  type World,
  hash,
  sstep,
} from '../../sim';

export type RGB = [number, number, number];
const hex = (h: string): RGB => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

/** Unit shapes a building can take. The renderer keeps one instanced mesh per shape. */
export const SHAPES = [
  'gable',
  'gableChimney',
  'hip',
  'hipChimney',
  'block',
  'tower',
  'ruin',
  'church',
  'headframe',
  'market',
] as const;
export type Shape = (typeof SHAPES)[number];
export type Landmark = '' | 'church' | 'market' | 'lodge' | 'headframe' | 'inn' | 'pavilion';

/** Wall and roof colors by settlement type, sRGB. From the art direction. */
export const TOWN_COLORS: Record<SettlementType, { walls: RGB[]; roofs: RGB[] }> = {
  town: {
    walls: ['#efe6d2', '#f6f3ec', '#e3c48f'].map(hex),
    roofs: ['#b4553b', '#7f4c34', '#52606e'].map(hex),
  },
  beach: {
    walls: ['#f6d2c4', '#c9e6ea', '#fbf0b8', '#f4f1ea'].map(hex),
    roofs: ['#e07a5f', '#f2efe8', '#6aa7bd'].map(hex),
  },
  ski: {
    // Warm timber lodges with snow on the roofs. The first palette, dark timber under dark
    // roofs, read as black shapes against the snowfields.
    walls: ['#9a6e4c', '#a97b55', '#8a6044', '#e8dec8'].map(hex),
    roofs: ['#eef2f6', '#e2e8ef', '#8f4c3a'].map(hex),
  },
  mine: {
    walls: ['#9a958d', '#827c74', '#a89e8f'].map(hex),
    roofs: ['#8f4a2c', '#6a6662', '#7d3f27'].map(hex),
  },
  pass: {
    walls: ['#b8a98a', '#9c8566', '#c9bfa8'].map(hex),
    roofs: ['#57504a', '#6f4a36', '#4f565e'].map(hex),
  },
  abbey: {
    // Pale stone under slate, a quiet cluster round its church.
    walls: ['#d9d0bc', '#cfc6b2', '#e3dccb'].map(hex),
    roofs: ['#5d6670', '#6b6f73', '#7a5a48'].map(hex),
  },
};
const CORE_WALLS = ['#c9cbcc', '#d8d4cc', '#bfc4c8'].map(hex);
const TOWER_WALLS = ['#c9d2da', '#b4c4d2', '#ddd8cd', '#a9bccb', '#d8c7ae'].map(hex);
/** Radius of the old town in cells. It keeps its houses however large the city grows. */
const OLD_TOWN = 3.3;
const CORE_ROOFS = ['#8d9299', '#9a958c', '#7f868e'].map(hex);
const RUIN: RGB = hex('#b3a996');
const STONE: RGB = hex('#b5ab9a');

/** One building to draw. Positions are grid coordinates, sizes are in cells. */
export interface Building {
  gx: number;
  gz: number;
  /** Turn about the vertical axis. The front of the building looks along +z before turning. */
  rot: number;
  sx: number;
  sy: number;
  sz: number;
  shape: Shape;
  wall: RGB;
  roof: RGB;
  /** 0 to 1, picks which windows light up. -1 for buildings that stay dark. */
  seed: number;
  /** Index into world.setts. */
  sett: number;
  landmark: Landmark;
}

/** A pier from the shore out over the water, with a few boats tied up. */
export interface Pier {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** Water level under the pier. */
  level: number;
  boats: number;
}

const NEAR: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
];

/** Unit direction from a cell to the best road next to it, or null. Straight neighbors win. */
export function roadSide(W: World, k: number): [number, number] | null {
  const { ROAD } = W;
  let best: [number, number] | null = null,
    bestScore = 0;
  for (let n = 0; n < NEAR.length; n++) {
    const [di, dj] = NEAR[n],
      r = ROAD[k + dj * N + di];
    if (!r) continue;
    const score = r + (n < 4 ? 10 : 0);
    if (score > bestScore) {
      bestScore = score;
      const l = Math.hypot(di, dj);
      best = [di / l, dj / l];
    }
  }
  return best;
}

// Cells around a center, nearest first, for placing landmarks.
const AROUND: [number, number][] = [];
for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) AROUND.push([di, dj]);
AROUND.sort(
  (a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]) || a[1] - b[1] || a[0] - b[0],
);

function landmarksFor(s: Settlement): Landmark[] {
  if (s.ruin) return [];
  if (s.type === 'ski') return ['lodge'];
  if (s.type === 'mine') return ['headframe'];
  if (s.type === 'pass') return ['inn'];
  if (s.type === 'beach') return ['pavilion'];
  if (s.type === 'abbey') return ['church'];
  if (s.tier >= 3) return ['church', 'market'];
  if (s.tier >= 1) return ['church'];
  return [];
}

const isWater = (W: World, k: number) =>
  W.KIND[k] === KIND_SEA || (W.KIND[k] === KIND_LAKE && W.H[k] < W.WL[k]);

function pierFor(W: World, s: Settlement): Pier | null {
  if (s.ruin) return null;
  const port = s.type === 'town' && s.tier >= 1,
    resort = s.type === 'beach';
  if (!port && !resort) return null;
  if (!(s.feat & (FEAT_BAY | FEAT_MOUTH | FEAT_COAST | FEAT_LAKE))) return null;
  let best = -1,
    bestD = 1e9,
    dir: [number, number] = [0, 0];
  for (let dj = -4; dj <= 4; dj++)
    for (let di = -4; di <= 4; di++) {
      const i = s.i + di,
        j = s.j + dj;
      if (i < 2 || j < 2 || i >= N - 2 || j >= N - 2) continue;
      const k = j * N + i;
      if (W.KIND[k] !== KIND_LAND) continue;
      for (let n = 0; n < 4; n++) {
        const [ai, aj] = NEAR[n],
          w = k + aj * N + ai;
        // Open water for two cells, so the pier does not land on the far bank.
        if (!isWater(W, w) || !isWater(W, w + aj * N + ai)) continue;
        const d = Math.hypot(di, dj) + n * 0.01;
        if (d < bestD) {
          bestD = d;
          best = k;
          dir = [ai, aj];
        }
      }
    }
  if (best < 0) return null;
  const i = best % N,
    j = (best / N) | 0,
    len = 0.8 + s.tier * 0.3,
    w = best + dir[1] * N + dir[0];
  return {
    x0: i + dir[0] * 0.3,
    z0: j + dir[1] * 0.3,
    x1: i + dir[0] * (0.55 + len),
    z1: j + dir[1] * (0.55 + len),
    level: W.KIND[w] === KIND_SEA ? 0 : W.WL[w],
    boats: resort ? 1 : s.tier,
  };
}

/**
 * Turn the sim's lots into buildings, landmarks and piers. Buildings face the nearest road and
 * line up along it. The result depends only on the world, so the same world gives the same town.
 */
export function layoutTowns(W: World): { buildings: Building[]; piers: Pier[] } {
  const { lots, setts, KIND, ROAD, H } = W,
    buildings: Building[] = [],
    piers: Pier[] = [];

  // Landmarks take a free cell at or next to the center. Lots in that cell make way.
  const taken = new Set<number>();
  for (let si = 0; si < setts.length; si++) {
    const s = setts[si];
    const pier = pierFor(W, s);
    if (pier) piers.push(pier);
    for (const lm of landmarksFor(s)) {
      for (const [di, dj] of AROUND) {
        const i = s.i + di,
          j = s.j + dj;
        if (i < 1 || j < 1 || i >= N - 1 || j >= N - 1) continue;
        const k = j * N + i;
        if (KIND[k] !== KIND_LAND || ROAD[k] || H[k] < 0.15 || taken.has(k)) continue;
        taken.add(k);
        const side = roadSide(W, k),
          rot = side ? Math.atan2(side[0], side[1]) : hash(i, j, s.id) * 6.283,
          c = TOWN_COLORS[s.type],
          pick = hash(i, j, s.id + 3);
        const base = {
          gx: i,
          gz: j,
          rot,
          sett: si,
          landmark: lm,
          seed: pick,
          wall: c.walls[(pick * c.walls.length) | 0],
          roof: c.roofs[(hash(i, j, s.id + 4) * c.roofs.length) | 0],
        };
        if (lm === 'church')
          buildings.push({ ...base, shape: 'church', sx: 0.48, sy: 0.5, sz: 0.8, wall: STONE });
        else if (lm === 'market')
          buildings.push({ ...base, shape: 'market', sx: 0.88, sy: 0.34, sz: 0.88, wall: STONE });
        else if (lm === 'headframe')
          buildings.push({ ...base, shape: 'headframe', sx: 0.62, sy: 0.85, sz: 0.62 });
        else if (lm === 'lodge')
          buildings.push({ ...base, shape: 'gableChimney', sx: 0.86, sy: 0.42, sz: 0.58 });
        else if (lm === 'inn')
          buildings.push({ ...base, shape: 'hipChimney', sx: 0.66, sy: 0.42, sz: 0.56 });
        else buildings.push({ ...base, shape: 'block', sx: 0.78, sy: 0.34, sz: 0.5 });
        break;
      }
    }
  }

  const perCell = new Map<number, number>();
  for (let n = 0; n < lots.count; n++)
    perCell.set(lots.cell[n], (perCell.get(lots.cell[n]) ?? 0) + 1);

  for (let n = 0; n < lots.count; n++) {
    const k = lots.cell[n];
    if (taken.has(k)) continue;
    const si = lots.sett[n],
      s = setts[si],
      q = lots.slot[n],
      d = lots.dist[n],
      i = k % N,
      j = (k / N) | 0,
      per = perCell.get(k) ?? 1;
    const h1 = hash(i * 3 + q, j, s.id),
      h2 = hash(i, j * 3 + q, s.id + 1),
      h3 = hash(i + q, j + q, s.id + 2);
    const nb = s.ruin ? Math.ceil(s.nbDrawn * 0.4) : s.nbDrawn,
      R = Math.sqrt(nb),
      big = !s.ruin && s.type === 'town' && s.pop > 3000,
      // The old town at the heart stays as it was built: houses round the church and square.
      old = d < OLD_TOWN,
      core = Math.max(0, 1 - Math.max(0, d - OLD_TOWN) / (R * 0.5)),
      tall = big && !old ? 1 + 3.2 * core * (0.4 + h1 * 0.6) : 1 + h1 * 0.25;
    // A modern downtown rises just outside the old town of a large city: higher with the
    // years after 1900 and with size, falling away toward the suburbs.
    const modern = sstep(1900, 2000, W.year) * sstep(8000, 60000, s.pop),
      out = Math.max(0, d - OLD_TOWN),
      // Low beside the old town, highest a few cells out, then down to the suburbs.
      ring = Math.min(1, out / 2.5) * Math.max(0, 1 - Math.max(0, out - 2.5) / (2.5 + R * 0.16)),
      rise = big && !old ? modern * ring * (0.25 + h3 * h3 * 0.75) : 0;

    // Place: beside the road and facing it, neighbors side by side along it.
    const side = roadSide(W, k),
      along = (q - (per - 1) / 2) * (per === 3 ? 0.31 : 0.4);
    let gx: number, gz: number, rot: number;
    if (side) {
      rot = Math.atan2(side[0], side[1]) + (h1 - 0.5) * 0.12;
      gx = i + side[0] * 0.1 + side[1] * along + (h2 - 0.5) * 0.06;
      gz = j + side[1] * 0.1 - side[0] * along + (h3 - 0.5) * 0.06;
    } else {
      rot = (h3 > 0.5 ? Math.PI / 2 : 0) + (h1 - 0.5) * 0.5;
      const a = q * 2.1 + h2 * 6.283,
        r = per === 1 ? 0.18 * h1 : 0.28;
      gx = i + Math.cos(a) * r;
      gz = j + Math.sin(a) * r;
    }

    const c = TOWN_COLORS[s.type];
    const b: Building = {
      gx,
      gz,
      rot,
      sx: (per === 1 ? 0.44 : per === 2 ? 0.34 : 0.27) + h2 * (per === 3 ? 0.04 : 0.07),
      sy: (0.25 + h1 * 0.08) * Math.min(tall, 1.7),
      sz: 0.36 + h3 * 0.1,
      shape: h2 < 0.35 ? (h3 < 0.5 ? 'hip' : 'hipChimney') : h3 < 0.45 ? 'gable' : 'gableChimney',
      wall: c.walls[(h2 * c.walls.length) | 0],
      roof: c.roofs[(h1 * c.roofs.length) | 0],
      seed: h3,
      sett: si,
      landmark: '',
    };
    if (s.ruin) {
      b.shape = 'ruin';
      b.sy = 0.2 + h1 * 0.08;
      b.sx *= 0.85;
      b.sz *= 0.85;
      b.wall = b.roof = RUIN;
      b.seed = -1;
    } else if (tall > 2 || rise > 0.3) {
      // City core: pale, flat-roofed blocks.
      b.shape = 'block';
      b.sx = b.sz = 0.3 + h2 * 0.06;
      b.sy = 0.26 * tall;
      b.wall = CORE_WALLS[(h2 * 3) | 0];
      b.roof = CORE_ROOFS[(h1 * 3) | 0];
      if (rise > 0.3) {
        b.shape = 'tower';
        b.sx = b.sz = 0.3 + h2 * 0.08;
        b.sy = 0.7 + rise * 3.2;
        b.wall = TOWER_WALLS[(h1 * TOWER_WALLS.length) | 0];
      }
    }
    buildings.push(b);
  }
  return { buildings, piers };
}
