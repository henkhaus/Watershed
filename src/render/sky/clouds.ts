import {
  DataTexture,
  LinearFilter,
  RGBAFormat,
  RepeatWrapping,
  UnsignedByteType,
} from 'three/webgpu';
import * as TSL from 'three/tsl';
import { tileFbm } from '../noiseTex';

// Nodes are typed loosely here for the same reason as in the terrain material.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;
const { clamp, float, texture, uniform, vec2 } = TSL as unknown as Record<string, Node>;

const SIZE = 256;
/** World units covered by one repeat of the cloud field. */
const SPAN = 420;
/** Height of the cloud layer above sea level, in world units. */
export const CLOUD_ALTITUDE = 70;

/**
 * One drifting cloud field, shared by the sky dome (where the clouds are seen) and by the
 * sun's light (where they cast shadows), so the two always agree.
 */
export class Clouds {
  readonly time = uniform(0);
  /** 0 to 1. How much of the sky the clouds cover. */
  readonly amount = uniform(0.5);
  readonly tex: DataTexture;

  constructor() {
    const f = tileFbm(SIZE, 4, 5, 9173),
      data = new Uint8Array(SIZE * SIZE * 4);
    for (let k = 0; k < f.length; k++) data[k * 4] = Math.round(f[k] * 255);
    this.tex = new DataTexture(data, SIZE, SIZE, RGBAFormat, UnsignedByteType);
    this.tex.wrapS = this.tex.wrapT = RepeatWrapping;
    this.tex.minFilter = this.tex.magFilter = LinearFilter;
    this.tex.generateMipmaps = false;
    this.tex.needsUpdate = true;
  }

  /** Cloud cover, 0 to 1, above a world position on the cloud layer. */
  cover(xz: Node): Node {
    const drift = vec2(1, 0.35).mul(this.time.mul(1.1));
    const p = xz.add(drift).div(SPAN);
    // Two scales, so big banks have ragged, slowly changing edges.
    const a = texture(this.tex, p).r;
    const b = texture(
      this.tex,
      p
        .mul(2.7)
        .add(vec2(0.37, 0.11))
        .sub(drift.div(SPAN * 3)),
    ).r;
    const n = a.mul(0.72).add(b.mul(0.28));
    // The blended field sits around 0.46. Half cover puts the threshold a little above that.
    const lo = float(0.65).sub(this.amount.mul(0.3));
    const t = clamp(n.sub(lo).div(0.1), 0, 1);
    return t.mul(t).mul(float(3).sub(t.mul(2)));
  }
}
