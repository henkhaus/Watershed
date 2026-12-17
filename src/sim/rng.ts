/** Seeded random stream (mulberry32). The state is a plain integer so it can be saved. */
export class Rng {
  state: number;
  constructor(seed: number) {
    this.state = seed | 0;
  }
  next(): number {
    let a = this.state | 0;
    a = (a + 0x6d2b79f5) | 0;
    this.state = a;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}
