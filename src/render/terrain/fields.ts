import {
  ClampToEdgeWrapping,
  DataTexture,
  DataUtils,
  FloatType,
  HalfFloatType,
  LinearFilter,
  NearestFilter,
  RGBAFormat,
  RedFormat,
  RepeatWrapping,
  UnsignedByteType,
} from 'three/webgpu';
import { N, NN, type World, sstep } from '../../sim';
import { DETAIL_SIZE, makeDetailData } from './heightField';

const AOD = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [0.707, 0.707],
  [-0.707, 0.707],
  [0.707, -0.707],
  [-0.707, -0.707],
];
const AOR = [1.5, 3, 5, 8];

/** Horizon-based ambient occlusion at a cell, 0.42 (deep valley) to 1 (open). From the prototype. */
function aoAt(HD: Float32Array, k: number): number {
  const i = k % N,
    j = (k / N) | 0,
    h0 = Math.max(HD[k], 0);
  let occ = 0;
  for (const d of AOD) {
    let m = 0;
    for (const r of AOR) {
      const x = Math.round(i + d[0] * r),
        z = Math.round(j + d[1] * r);
      if (x < 0 || z < 0 || x >= N || z >= N) break;
      const v = (Math.max(HD[z * N + x], 0) - h0) / r;
      if (v > m) m = v;
    }
    occ += Math.atan(m);
  }
  return Math.max(0.42, 1 - (occ / 8) * 0.75);
}

/**
 * Display heights for a rectangle of cells: the sim's HD, with the band around sea level
 * relaxed toward its neighbors. Cell-sized bumps that sit a hair above or below the waterline
 * otherwise turn the coast into a string of blobs and specks. Ground more than about a unit
 * from sea level is untouched, and so are river channels, so rivers still reach the sea.
 */
export function shoreHeights(
  W: World,
  out: Float32Array,
  i0: number,
  j0: number,
  i1: number,
  j1: number,
): void {
  const { HD, KIND } = W;
  const at = (src: Float32Array, i: number, j: number) =>
    src[Math.max(0, Math.min(N - 1, j)) * N + Math.max(0, Math.min(N - 1, i))];
  // Two passes of a small blur, worked on a margin so the rectangle's edge cells are right.
  const a0 = Math.max(0, i0 - 2),
    b0 = Math.max(0, j0 - 2),
    a1 = Math.min(N - 1, i1 + 2),
    b1 = Math.min(N - 1, j1 + 2),
    w = a1 - a0 + 1,
    h = b1 - b0 + 1;
  let src: Float32Array = HD,
    tmp = new Float32Array(w * h);
  for (let pass = 0; pass < 2; pass++) {
    const dst = new Float32Array(w * h);
    for (let j = b0; j <= b1; j++)
      for (let i = a0; i <= a1; i++) {
        const get = (x: number, y: number) =>
          pass === 0 || x < a0 || x > a1 || y < b0 || y > b1
            ? at(HD, x, y)
            : src[(y - b0) * w + (x - a0)];
        dst[(j - b0) * w + (i - a0)] =
          (4 * get(i, j) +
            2 * (get(i - 1, j) + get(i + 1, j) + get(i, j - 1) + get(i, j + 1)) +
            get(i - 1, j - 1) +
            get(i + 1, j - 1) +
            get(i - 1, j + 1) +
            get(i + 1, j + 1)) /
          16;
      }
    src = tmp = dst;
  }
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const k = j * N + i,
        v = HD[k];
      const band = KIND[k] === 3 ? 0 : 1 - sstep(0.3, 1.0, Math.abs(v));
      out[k] = v + (tmp[(j - b0) * w + (i - a0)] - v) * band;
    }
}

/**
 * The sim fields the shaders read, as small textures at sim resolution.
 *  height:  R32F, display height: HD with the shoreline band relaxed. Texel loads only.
 *  clim:    RGBA16F, linear. R rain, G ambient occlusion, B detail mask, A depth below sea level.
 *  overlay: RGBA8, linear. R road class / 3, G farm type / 3, B built, A river strength.
 *  detail:  RGBA8, tiling. See makeDetailData.
 */
export class Fields {
  readonly heightData = new Float32Array(NN);
  readonly climData = new Uint16Array(NN * 4);
  readonly overData = new Uint8Array(NN * 4);
  /** Detail mask per cell, 0 near water and 1 inland. Kept for the CPU height function. */
  readonly mask = new Float32Array(NN).fill(1);
  readonly detailData = makeDetailData();
  readonly height = new DataTexture(this.heightData, N, N, RedFormat, FloatType);
  readonly clim = new DataTexture(this.climData, N, N, RGBAFormat, HalfFloatType);
  readonly overlay = new DataTexture(this.overData, N, N, RGBAFormat, UnsignedByteType);
  readonly detail = new DataTexture(
    this.detailData,
    DETAIL_SIZE,
    DETAIL_SIZE,
    RGBAFormat,
    UnsignedByteType,
  );

  constructor() {
    this.height.minFilter = this.height.magFilter = NearestFilter;
    for (const t of [this.clim, this.overlay]) {
      t.minFilter = t.magFilter = LinearFilter;
      t.wrapS = t.wrapT = ClampToEdgeWrapping;
    }
    this.detail.wrapS = this.detail.wrapT = RepeatWrapping;
    this.detail.minFilter = this.detail.magFilter = LinearFilter;
    for (const t of [this.height, this.clim, this.overlay, this.detail]) {
      t.generateMipmaps = false;
      t.needsUpdate = true;
    }
  }

  /** Copy heights and the fields that follow from them, inside a rectangle of cells. */
  updateTerrain(W: World, i0: number, j0: number, i1: number, j1: number): void {
    const { HD, H, RAIN, DW } = W;
    // Occlusion reaches 8 cells, so refresh a wider border than the edit itself.
    const full = i0 <= 0 && j0 <= 0 && i1 >= N - 1 && j1 >= N - 1,
      pad = full ? 0 : 9;
    i0 = Math.max(0, i0 - pad);
    j0 = Math.max(0, j0 - pad);
    i1 = Math.min(N - 1, i1 + pad);
    j1 = Math.min(N - 1, j1 + pad);
    shoreHeights(W, this.heightData, i0, j0, i1, j1);
    const half = DataUtils.toHalfFloat;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const k = j * N + i,
          p = k * 4;
        const m = sstep(1, 4, DW[k]) * sstep(0.4, 1.5, H[k]);
        this.mask[k] = m;
        this.climData[p] = half(Math.min(RAIN[k], 60));
        this.climData[p + 1] = half(aoAt(HD, k));
        this.climData[p + 2] = half(m);
        // Depth under the sea plane, from the surface that is actually drawn.
        this.climData[p + 3] = half(-this.heightData[k]);
      }
    this.height.needsUpdate = true;
    this.clim.needsUpdate = true;
  }

  /** Copy roads, farms, lots and rivers. Always the whole map; it is cheap. */
  updateOverlay(W: World, hidden?: Set<number>): void {
    const { ROAD, FARM, BUILT, KIND, ACC, riverThr } = W,
      o = this.overData;
    for (let k = 0; k < NN; k++) {
      const p = k * 4;
      o[p] = hidden?.has(k) ? 0 : ROAD[k] * 85;
      o[p + 1] = FARM[k] * 85;
      o[p + 2] = BUILT[k] ? 255 : 0;
      o[p + 3] = KIND[k] === 3 ? (ACC[k] > riverThr * 4 ? 255 : 150) : 0;
    }
    this.overlay.needsUpdate = true;
  }
}
