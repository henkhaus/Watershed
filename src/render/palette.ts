import { N, NB, type World, hash, slope, sstep, temp } from '../sim';

export type RGB = [number, number, number];

const P = (s: string): RGB => [
  parseInt(s.slice(1, 3), 16) / 255,
  parseInt(s.slice(3, 5), 16) / 255,
  parseInt(s.slice(5, 7), 16) / 255,
];

/** The prototype's palette, kept as is for side by side comparison. */
export const C = {
  sand: P('#ead59c'),
  desert: P('#d8b06a'),
  dry: P('#b8b25c'),
  grass: P('#7cb246'),
  forest: P('#3f8b3b'),
  taiga: P('#2f6a46'),
  tundra: P('#94996c'),
  rock: P('#8b8279'),
  rockc: P('#aaa8a3'),
  snow: P('#f5f7fc'),
  bedS: P('#cdbd8c'),
  bedD: P('#6f806b'),
  river: P('#4f9fd6'),
  sh: P('#4bb8c6'),
  dp: P('#245594'),
  lk: P('#4fa6c4'),
  lkd: P('#2b6c9c'),
  road: P('#b89d6b'),
  road2: P('#cfc5aa'),
  bridge: P('#6e5238'),
  town: P('#a59c80'),
  wheat: P('#dcc46c'),
  crop: P('#97c257'),
  fallow: P('#b38f5c'),
};

const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** Ground color of a cell from biome, water, roads, lots and farms. */
export function landColor(W: World, k: number): RGB {
  const { H, RAIN, KIND, ACC, ROAD, BUILT, FARM, riverThr } = W;
  const h = H[k];
  let c: RGB;
  if (h < 0) c = mix(C.bedS, C.bedD, sstep(0, 8, -h));
  else {
    const t = temp(W, k),
      hum = RAIN[k],
      sl = slope(W, k);
    c =
      hum < 0.35
        ? mix(C.desert, C.dry, sstep(0.15, 0.35, hum))
        : hum < 0.7
          ? mix(C.dry, C.grass, sstep(0.35, 0.6, hum))
          : mix(C.grass, t < 0.42 ? C.taiga : C.forest, sstep(0.6, 0.95, hum));
    if (t < 0.32) c = mix(c, C.tundra, sstep(0.32, 0.22, t));
    if (h < 1.1 && sl < 0.7) c = mix(C.sand, c, sstep(0.45, 1.1, h));
    c = mix(c, t < 0.3 ? C.rockc : C.rock, sstep(0.9, 1.7, sl));
    if (t < 0.13) c = mix(c, C.snow, sstep(0.13, 0.05, t) * (1 - sstep(1.9, 2.8, sl) * 0.55));
    if (KIND[k] === 3) c = mix(c, C.river, ACC[k] > riverThr * 4 ? 0.85 : 0.3);
    if (ROAD[k])
      c =
        KIND[k] === 3
          ? mix(c, C.bridge, 0.85)
          : mix(c, ROAD[k] > 1 ? C.road2 : C.road, ROAD[k] > 1 ? 0.92 : 0.8);
    else if (BUILT[k]) c = mix(c, C.town, 0.75);
    else if (FARM[k]) {
      const f = [C.wheat, C.crop, C.fallow][FARM[k] - 1],
        st = ((k % N) + ((k / N) | 0)) & 1 ? 0.93 : 1;
      c = [f[0] * st, f[1] * st, f[2] * st];
    }
  }
  const n = (hash(k % N, (k / N) | 0, 7) - 0.5) * 0.06;
  return [c[0] + n, c[1] + n, c[2] + n];
}

/** Water surface height and color at a cell. Dry cells sink the surface below ground. */
export function waterVert(W: World, k: number): [number, RGB] {
  const { KIND, H, WL, HD } = W;
  const K = KIND[k];
  if (K === 1 && H[k] < 0.05) return [0, mix(C.sh, C.dp, sstep(0.3, 9, -H[k]))];
  if (K === 2 && H[k] < WL[k]) return [WL[k], mix(C.lk, C.lkd, sstep(0, 5, WL[k] - H[k]))];
  const i = k % N,
    j = (k / N) | 0;
  let best: [number, RGB] | null = null;
  for (const nb of NB) {
    const x = i + nb[0],
      y = j + nb[1];
    if (x < 0 || y < 0 || x >= N || y >= N) continue;
    const n = y * N + x;
    if (KIND[n] === 1 && H[n] < 0.05) {
      best = [0, C.sh];
      break;
    }
    if (KIND[n] === 2 && H[n] < WL[n]) best = [WL[n], C.lk];
  }
  return best || [HD[k] - 3, C.sh];
}

/** Wall and roof palettes by settlement type: [walls, roofs]. */
export const TOWN_PALETTES: Record<string, [RGB[], RGB[]]> = {
  town: [
    [
      [0.94, 0.9, 0.82],
      [0.96, 0.95, 0.92],
      [0.89, 0.77, 0.56],
    ],
    [
      [0.71, 0.33, 0.23],
      [0.5, 0.3, 0.21],
      [0.32, 0.36, 0.41],
    ],
  ],
  ski: [
    [
      [0.47, 0.32, 0.21],
      [0.55, 0.38, 0.24],
      [0.4, 0.27, 0.18],
    ],
    [
      [0.25, 0.22, 0.2],
      [0.3, 0.2, 0.16],
      [0.2, 0.2, 0.22],
    ],
  ],
  beach: [
    [
      [0.96, 0.82, 0.76],
      [0.78, 0.9, 0.92],
      [0.98, 0.95, 0.72],
    ],
    [
      [0.85, 0.45, 0.35],
      [0.95, 0.93, 0.9],
      [0.4, 0.65, 0.75],
    ],
  ],
  mine: [
    [
      [0.6, 0.58, 0.55],
      [0.5, 0.47, 0.43],
      [0.66, 0.6, 0.52],
    ],
    [
      [0.55, 0.3, 0.2],
      [0.4, 0.38, 0.36],
      [0.5, 0.25, 0.18],
    ],
  ],
  pass: [
    [
      [0.75, 0.68, 0.55],
      [0.62, 0.52, 0.4],
      [0.8, 0.75, 0.66],
    ],
    [
      [0.35, 0.3, 0.28],
      [0.45, 0.28, 0.2],
      [0.3, 0.32, 0.36],
    ],
  ],
};
