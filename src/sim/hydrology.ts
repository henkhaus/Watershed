import { N, NN, NB, type World, hpop, hpush } from './grid';

/** Priority flood, flow routing, accumulation, then sea, lake and river classification. */
export function hydro(W: World): void {
  const { H, F, ACC, RAIN, WL, CV, REC, FORD, KIND, riverThr } = W;
  const cl = new Uint8Array(NN);
  W.hn = 0;
  let pc = 0;
  const seedCell = (k: number) => {
    if (cl[k]) return;
    cl[k] = 1;
    F[k] = H[k];
    hpush(W, k, F[k]);
  };
  for (let i = 0; i < N; i++) {
    seedCell(i);
    seedCell((N - 1) * N + i);
    seedCell(i * N);
    seedCell(i * N + N - 1);
  }
  while (W.hn) {
    const c = hpop(W);
    FORD[pc++] = c;
    const ci = c % N,
      cj = (c / N) | 0;
    for (const nb of NB) {
      const i = ci + nb[0],
        j = cj + nb[1];
      if (i < 0 || j < 0 || i >= N || j >= N) continue;
      const n = j * N + i;
      if (cl[n]) continue;
      cl[n] = 1;
      F[n] = Math.max(H[n], F[c] + 1e-4);
      hpush(W, n, F[n]);
    }
  }
  for (let k = 0; k < NN; k++) {
    const ci = k % N,
      cj = (k / N) | 0;
    REC[k] = -1;
    if (!ci || !cj || ci === N - 1 || cj === N - 1) continue;
    let best = 0;
    for (const nb of NB) {
      const n = k + nb[1] * N + nb[0],
        s = (F[k] - F[n]) / nb[2];
      if (s > best) {
        best = s;
        REC[k] = n;
      }
    }
  }
  ACC.set(RAIN);
  for (let p = NN - 1; p >= 0; p--) {
    const k = FORD[p],
      r = REC[k];
    if (r >= 0) ACC[r] += ACC[k];
  }
  CV.fill(0);
  for (let k = 0; k < NN; k++) {
    if (H[k] < 0 && F[k] < 0) {
      KIND[k] = 1;
      WL[k] = 0;
    } else if (F[k] - H[k] > 0.25 && F[k] > 0) {
      KIND[k] = 2;
      WL[k] = F[k];
    } else if (ACC[k] > riverThr && H[k] >= -0.2) {
      KIND[k] = 3;
      CV[k] = Math.min(1.5, 0.3 + 0.2 * Math.log(ACC[k] / riverThr));
    } else KIND[k] = 0;
  }
  // Big rivers widen onto neighboring land.
  for (let k = N; k < NN - N; k++)
    if (KIND[k] === 3 && ACC[k] > riverThr * 5)
      for (const n of [k + 1, k - 1, k + N, k - N])
        if (KIND[n] === 0 && H[n] >= 0) {
          KIND[n] = 4;
          CV[n] = CV[k] * 0.7;
        }
  for (let k = 0; k < NN; k++) if (KIND[k] === 4) KIND[k] = 3;
}
