import { N, NN, type World } from './grid';

/** Wind carries moisture across the map and mountains wring it out. Fills MO and RAIN. */
export function climate(W: World): void {
  const { H, MO, TMP, RAIN, WORD, rainK } = W;
  const b = (W.windB * Math.PI) / 180,
    wx = -Math.sin(b),
    wz = Math.cos(b);
  if (W.sortedFor !== W.windB) {
    const key = new Float32Array(NN);
    for (let k = 0; k < NN; k++) key[k] = (k % N) * wx + ((k / N) | 0) * wz;
    const arr = Array.from({ length: NN }, (_, k) => k);
    arr.sort((a, c) => key[a] - key[c]);
    WORD.set(arr);
    W.sortedFor = W.windB;
  }
  const ux = Math.round(-wx),
    uz = Math.round(-wz);
  for (let p = 0; p < NN; p++) {
    const k = WORD[p],
      i = (k % N) + ux,
      j = ((k / N) | 0) + uz;
    let carry: number, hu: number;
    if (i < 0 || j < 0 || i >= N || j >= N) {
      carry = rainK;
      hu = 0;
    } else {
      const u = j * N + i;
      carry = MO[u];
      hu = Math.max(0, H[u]);
    }
    if (H[k] < 0) {
      MO[k] = rainK;
      TMP[k] = 0;
      continue;
    }
    const rise = Math.max(0, H[k] - hu);
    let lost = carry * (0.006 + rise * 0.05);
    if (lost > carry) lost = carry;
    MO[k] = carry - lost;
    TMP[k] = lost / 0.006;
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        let a = 0,
          c = 0;
        for (let dj = -1; dj <= 1; dj++)
          for (let di = -1; di <= 1; di++) {
            const x = i + di,
              y = j + dj;
            if (x < 0 || y < 0 || x >= N || y >= N) continue;
            a += TMP[y * N + x];
            c++;
          }
        RAIN[j * N + i] = a / c;
      }
    if (!pass) TMP.set(RAIN);
  }
}
