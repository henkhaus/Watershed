import {
  Color,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshLambertNodeMaterial,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from 'three/webgpu';
import * as TSL from 'three/tsl';
import { HALF, KIND_LAND, N, type World, hash, slope, sstep, temp } from '../../sim';
import type { CameraRig } from '../camera';
import type { Quality } from '../quality';
import { stoneShape, tuftShape } from './shapes';
import { type Season, sway } from './trees';

// Nodes are typed loosely here for the same reason as in the terrain material.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;
const { attribute, float, mix, positionGeometry, positionLocal, smoothstep } =
  TSL as unknown as Record<string, Node>;

type RGB = [number, number, number];
const STEPPE: RGB = [0.72, 0.7, 0.36],
  MEADOW: RGB = [0.52, 0.73, 0.3],
  UNDER: RGB = [0.33, 0.58, 0.26],
  GOLD: RGB = [0.79, 0.7, 0.35],
  STRAW: RGB = [0.73, 0.69, 0.54];
const lerp = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** The patch is drawn only when the camera is closer to its target than this. */
const MAX_DIST = 78;
const MAX_STONES = 900;
/** Lattice spacings in cells. A wider patch uses a coarser one to stay inside the budget. */
const SPACINGS = [0.2, 0.28, 0.4, 0.56, 0.8];

/**
 * Grass tufts and small stones around the point the camera looks at, when zoomed in. Tufts
 * stand on a lattice fixed to the world, so they stay put as the camera moves, and they shrink
 * to nothing toward the edge of the patch.
 */
export class Grass {
  readonly group = new Group();
  private tufts: InstancedMesh | null = null;
  private readonly stones: InstancedMesh;
  private cap = 0;
  private season: Season = 'summer';
  private dirty = true;
  private last = { x: 1e9, z: 1e9, r: 0, at: -1e9 };

  constructor(
    q: Quality,
    private readonly ground: (gx: number, gz: number) => number,
    private readonly time: Node,
    private readonly windOn: Node,
  ) {
    this.stones = this.mesh(stoneShape(), MAX_STONES, false);
    this.setQuality(q);
  }

  private mesh(geo: ReturnType<typeof tuftShape>, cap: number, blades: boolean): InstancedMesh {
    geo.setAttribute('tint', new InstancedBufferAttribute(new Float32Array(cap * 3), 3));
    const mat = new MeshLambertNodeMaterial({ side: DoubleSide });
    const tint = attribute('tint', 'vec3');
    if (blades) {
      // Lighter toward the tips, and the tips move in the wind.
      mat.colorNode = tint.mul(
        mix(float(0.82), float(1.18), smoothstep(0, 0.18, positionGeometry.y)),
      );
      mat.positionNode = sway(positionLocal, positionGeometry.y.mul(4.5), this.time, this.windOn);
    } else mat.colorNode = tint;
    const m = new InstancedMesh(geo, mat, cap);
    m.count = 0;
    m.receiveShadow = true;
    m.frustumCulled = false;
    this.group.add(m);
    return m;
  }

  setQuality(q: Quality): void {
    if (q.grass !== this.cap) {
      if (this.tufts) {
        this.group.remove(this.tufts);
        this.tufts.geometry.dispose();
        this.tufts.dispose();
        this.tufts = null;
      }
      this.cap = q.grass;
      if (this.cap) this.tufts = this.mesh(tuftShape(), this.cap, true);
    }
    this.stones.visible = q.grass > 0;
    this.dirty = true;
  }

  setSeason(season: Season): void {
    this.season = season;
    this.dirty = true;
  }

  /** The land changed: rebuild the patch at the next frame. */
  invalidate(): void {
    this.dirty = true;
  }

  /** Call every frame. Rebuilds the patch when the camera has moved far enough. */
  frame(W: World, rig: CameraRig, now: number): void {
    const tufts = this.tufts;
    if (!tufts) return;
    if (rig.dist > MAX_DIST) {
      tufts.count = this.stones.count = 0;
      this.last.r = 0;
      return;
    }
    const cx = rig.tgt.x + HALF,
      cz = rig.tgt.z + HALF,
      r = Math.max(6, Math.min(16, rig.dist * 0.5)),
      l = this.last;
    const moved = Math.hypot(cx - l.x, cz - l.z) > r * 0.12 || Math.abs(r - l.r) > r * 0.1;
    if (!this.dirty && !moved) return;
    // While the camera is travelling, rebuild a few times a second at most.
    if (!this.dirty && now - l.at < 140) return;
    this.build(W, cx, cz, r);
    this.dirty = false;
    this.last = { x: cx, z: cz, r, at: now };
  }

  private build(W: World, cx: number, cz: number, r: number): void {
    const { KIND, H, FARM, BUILT, ROAD, RAIN, seed } = W,
      tufts = this.tufts!,
      stones = this.stones,
      season = this.season;
    // The finest lattice whose patch fits the budget. About two thirds of points grow a tuft.
    let s = SPACINGS[SPACINGS.length - 1];
    for (const c of SPACINGS)
      if (((Math.PI * r * r) / (c * c)) * 0.66 <= this.cap) {
        s = c;
        break;
      }
    const tintT = (tufts.geometry.attributes.tint as InstancedBufferAttribute)
        .array as Float32Array,
      tintS = (stones.geometry.attributes.tint as InstancedBufferAttribute).array as Float32Array;
    const M = new Matrix4(),
      Q = new Quaternion(),
      S = new Vector3(),
      P = new Vector3(),
      UP = new Vector3(0, 1, 0),
      tc = new Color();
    let nt = 0,
      ns = 0;
    const a0 = Math.floor((cx - r) / s),
      a1 = Math.ceil((cx + r) / s),
      b0 = Math.floor((cz - r) / s),
      b1 = Math.ceil((cz + r) / s),
      // The lattice level is part of the hash, so levels do not share a pattern.
      lv = Math.round(s * 100);
    for (let b = b0; b <= b1; b++)
      for (let a = a0; a <= a1; a++) {
        const gx = (a + hash(a, b, seed + lv) * 0.9) * s,
          gz = (b + hash(a, b, seed + lv + 1) * 0.9) * s,
          d = Math.hypot(gx - cx, gz - cz);
        if (d >= r) continue;
        const i = Math.round(gx),
          j = Math.round(gz);
        if (i < 1 || j < 1 || i >= N - 1 || j >= N - 1) continue;
        const k = j * N + i;
        if (KIND[k] !== KIND_LAND || H[k] < 0.6 || FARM[k] || BUILT[k] || ROAD[k]) continue;
        const sl = slope(W, k),
          t = temp(W, k),
          hum = RAIN[k],
          pick = hash(a, b, seed + lv + 2),
          fade = sstep(r, r * 0.68, d);
        // Stones: a few everywhere, more on steep and cold ground.
        if (ns < MAX_STONES && pick < 0.025 + (sl > 0.9 || t < 0.27 ? 0.07 : 0)) {
          const y = this.ground(gx, gz),
            v = hash(a, b, seed + lv + 3),
            g = 0.5 + v * 0.22;
          P.set(gx - HALF, y, gz - HALF);
          Q.setFromAxisAngle(UP, v * 6.283);
          S.setScalar((0.7 + v * 1.1) * fade);
          stones.setMatrixAt(ns, M.compose(P, Q, S));
          tc.setRGB(g, g * 0.98, g * 0.94, SRGBColorSpace);
          tintS.set([tc.r, tc.g, tc.b], ns * 3);
          ns++;
          continue;
        }
        if (nt >= this.cap || sl > 1.15 || t < 0.2) continue;
        const beach = H[k] < 1.1 && sl < 0.7;
        const grows = beach
          ? 0.05
          : hum < 0.3
            ? 0.18 * sstep(0.08, 0.3, hum)
            : hum < 0.8
              ? 0.92
              : 0.6;
        if (pick > grows) continue;
        const y = this.ground(gx, gz);
        if (y < 0.2) continue;
        const v = hash(a, b, seed + lv + 4);
        let c = lerp(lerp(STEPPE, MEADOW, sstep(0.35, 0.6, hum)), UNDER, sstep(0.6, 0.95, hum));
        if (season === 'autumn') c = lerp(c, GOLD, 0.4);
        else if (season === 'winter') c = lerp(c, STRAW, 0.65);
        const bright = 0.9 + v * 0.22;
        P.set(gx - HALF, y - 0.01, gz - HALF);
        Q.setFromAxisAngle(UP, v * 6.283);
        // Coarser lattices get wider tufts, so the ground still looks covered.
        const wide = (0.9 + v * 0.6) * (0.75 + s * 1.5) * fade;
        S.set(wide, (0.7 + ((v * 5.3) % 1) * 0.7) * fade * (0.8 + s * 0.8), wide);
        tufts.setMatrixAt(nt, M.compose(P, Q, S));
        tc.setRGB(c[0] * bright, c[1] * bright, c[2] * bright, SRGBColorSpace);
        tintT.set([tc.r, tc.g, tc.b], nt * 3);
        nt++;
      }
    tufts.count = nt;
    stones.count = ns;
    for (const m of [tufts, stones]) {
      m.instanceMatrix.needsUpdate = true;
      (m.geometry.attributes.tint as InstancedBufferAttribute).needsUpdate = true;
    }
  }
}
