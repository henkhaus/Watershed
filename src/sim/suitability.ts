import { N, NN, NB, type World, slope, temp } from './grid';
import { sstep } from './noise';

/** Distance to water, site features and the settler appeal score. Fills DW, DON, FEAT, SUIT. */
export function computeSuit(W: World): void {
  const { KIND, DW, QQ, DON, REC, ACC, FEAT, H, SUIT, RAIN, riverThr } = W;
  let qh = 0,
    qt = 0;
  DW.fill(255);
  for (let k = 0; k < NN; k++)
    if (KIND[k] !== 0) {
      DW[k] = 0;
      QQ[qt++] = k;
    }
  while (qh < qt) {
    const c = QQ[qh++],
      d = DW[c] + 1;
    if (d > 8) continue;
    const ci = c % N;
    if (ci > 0 && DW[c - 1] > d) {
      DW[c - 1] = d;
      QQ[qt++] = c - 1;
    }
    if (ci < N - 1 && DW[c + 1] > d) {
      DW[c + 1] = d;
      QQ[qt++] = c + 1;
    }
    if (c >= N && DW[c - N] > d) {
      DW[c - N] = d;
      QQ[qt++] = c - N;
    }
    if (c < NN - N && DW[c + N] > d) {
      DW[c + N] = d;
      QQ[qt++] = c + N;
    }
  }
  DON.fill(0);
  for (let k = 0; k < NN; k++) {
    const r = REC[k];
    if (r >= 0 && KIND[k] === 3 && KIND[r] === 3 && ACC[k] > riverThr * 1.5) DON[r]++;
  }
  FEAT.fill(0);
  const mark = (k: number, b: number, r: number) => {
    const ci = k % N,
      cj = (k / N) | 0;
    for (let dj = -r; dj <= r; dj++)
      for (let di = -r; di <= r; di++) {
        const i = ci + di,
          j = cj + dj;
        if (i >= 0 && j >= 0 && i < N && j < N) FEAT[j * N + i] |= b;
      }
  };
  const nearSea = (k: number) => {
    for (const nb of NB) if (KIND[k + nb[1] * N + nb[0]] === 1) return true;
    return false;
  };
  for (let j = 6; j < N - 6; j++)
    for (let i = 6; i < N - 6; i++) {
      const k = j * N + i,
        K = KIND[k];
      if (K === 3) {
        if (ACC[k] > riverThr * 2 && nearSea(k)) mark(k, 1, 3);
        if (DON[k] >= 2) mark(k, 2, 2);
        mark(k, 8, 1);
      } else if (K === 2) mark(k, 16, 1);
      else if (K === 0 && H[k] >= 0 && nearSea(k)) {
        mark(k, 32, 1);
        let o = 0,
          t = 0;
        for (let dj = -5; dj <= 5; dj++)
          for (let di = -5; di <= 5; di++) {
            t++;
            if (KIND[k + dj * N + di] === 1) o++;
          }
        const fr = o / t;
        if (fr > 0.2 && fr < 0.5) mark(k, 4, 2);
      }
    }
  for (let k = 0; k < NN; k++) {
    if (KIND[k] !== 0 || H[k] < 0.25) {
      SUIT[k] = 0;
      continue;
    }
    const sl = slope(W, k),
      t = temp(W, k),
      hum = RAIN[k],
      d = DW[k],
      Fk = FEAT[k];
    const w = d <= 1 ? 1 : d <= 3 ? 0.7 : d <= 6 ? 0.35 : 0.08,
      f = 1 - sstep(0.15, 0.85, sl),
      fe = sstep(0.2, 0.6, hum) * (1 - 0.4 * sstep(2.5, 4, hum)) * sstep(0.22, 0.42, t),
      e = 1 - sstep(10, 22, H[k]);
    let v = w * 0.4 + fe * 0.35 + f * 0.25;
    if (Fk & 1) v += 0.35;
    else if (Fk & 4) v += 0.2;
    if (Fk & 2) v += 0.2;
    SUIT[k] = v * f * e;
  }
}
