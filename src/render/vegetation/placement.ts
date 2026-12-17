import { KIND_LAND, N, type World, hash, slope, sstep, temp } from '../../sim';

export const BROADLEAF = 0;
export const CONIFER = 1;
export const SHRUB = 2;
export const SPECIES_COUNT = 3;

/** The map is split into TILES x TILES squares of TILE cells for updates and level of detail. */
export const TILES = 8;
export const TILE = N / TILES;

/** One place where a tree or shrub stands. Positions are grid coordinates. */
export interface TreeSpot {
  gx: number;
  gz: number;
  species: number;
  /** Overall size in cells, about the crown's width. */
  size: number;
  /** 0 to 1, for color and shape variety. */
  vary: number;
  /** 0 to 1. Spots with the highest ranks go first when a preset has to thin the forest. */
  rank: number;
}

const SLOT_SHARE = [1, 0.78, 0.55];

/**
 * The trees that stand in one cell: up to three in forest, at most one shrub on dry ground.
 * Nothing grows on water, shore, farms, lots, roads, crags or above the tree line. With
 * ignoreUse the farms, lots and roads are not looked at, which gives the count a world could
 * hold at most. The result depends only on the world, so the same world grows the same trees.
 */
export function cellTrees(W: World, k: number, out: TreeSpot[], ignoreUse = false): void {
  const { KIND, H, FARM, BUILT, ROAD, RAIN, seed } = W;
  if (KIND[k] !== KIND_LAND || H[k] < 0.8) return;
  if (!ignoreUse && (FARM[k] || BUILT[k] || ROAD[k])) return;
  const t = temp(W, k);
  if (t < 0.24 || slope(W, k) > 1.4) return;
  const i = k % N,
    j = (k / N) | 0,
    hum = RAIN[k];
  // Forest: the wetter, the denser.
  const forest = sstep(0.55, 1, hum) * 0.66 + 0.03 * sstep(0.4, 0.6, hum);
  for (let q = 0; q < 3; q++) {
    if (hash(i, j, seed + 5 + q * 31) > forest * SLOT_SHARE[q]) continue;
    // Conifers take over where it is cold, with a band where the two mix.
    const conifer = t < 0.45 + (hash(i, j, seed + 12 + q) - 0.5) * 0.09;
    out.push({
      gx: i + (hash(i, j, seed + 6 + q * 13) - 0.5) * 0.9,
      gz: j + (hash(i, j, seed + 8 + q * 17) - 0.5) * 0.9,
      species: conifer ? CONIFER : BROADLEAF,
      size: (q === 0 ? 0.5 : 0.38) + hash(i, j, seed + 9 + q * 7) * 0.4,
      vary: hash(i, j, seed + 11 + q * 5),
      rank: hash(i, j, seed + 77 + q * 3),
    });
  }
  // Dry-land shrubs: steppe and the edges of desert, thinning out toward both ends.
  const dry = 0.3 * sstep(0.1, 0.28, hum) * (1 - sstep(0.46, 0.62, hum));
  if (hash(i, j, seed + 131) < dry)
    out.push({
      gx: i + (hash(i, j, seed + 133) - 0.5) * 0.9,
      gz: j + (hash(i, j, seed + 135) - 0.5) * 0.9,
      species: SHRUB,
      size: 0.42 + hash(i, j, seed + 137) * 0.4,
      vary: hash(i, j, seed + 139),
      rank: hash(i, j, seed + 141),
    });
}

/** Every spot in one tile whose rank is below `keep`. Tiles are numbered row by row. */
export function tileTrees(W: World, tile: number, keep: number): TreeSpot[] {
  const ti = tile % TILES,
    tj = (tile / TILES) | 0,
    all: TreeSpot[] = [];
  for (let j = tj * TILE; j < (tj + 1) * TILE; j++)
    for (let i = ti * TILE; i < (ti + 1) * TILE; i++) cellTrees(W, j * N + i, all);
  return keep >= 1 ? all : all.filter((s) => s.rank < keep);
}

/** How many trees the world could hold if nothing had been cleared for farms or towns. */
export function treeCapacity(W: World): number {
  const out: TreeSpot[] = [];
  for (let k = 0; k < N * N; k++) cellTrees(W, k, out, true);
  return out.length;
}

/**
 * One number per tile that changes whenever a farm, lot or road in it appears or goes. Used to
 * rebuild only the tiles that history touched.
 */
export function tileUse(W: World): Int32Array {
  const { FARM, BUILT, ROAD } = W,
    sums = new Int32Array(TILES * TILES);
  for (let j = 0; j < N; j++) {
    const row = ((j / TILE) | 0) * TILES;
    for (let i = 0; i < N; i++) {
      const k = j * N + i;
      if (FARM[k] || BUILT[k] || ROAD[k]) {
        const t = row + ((i / TILE) | 0);
        sums[t] = (Math.imul(sums[t], 31) + k + 1) | 0;
      }
    }
  }
  return sums;
}
