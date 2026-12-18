import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  MeshLambertNodeMaterial,
  Sphere,
  Vector3,
} from 'three/webgpu';
import * as TSL from 'three/tsl';

import { HALF, N } from '../../sim';
import type { Fields } from './fields';
import { DETAIL_HEIGHT_AMP, DETAIL_HEIGHT_SPAN } from './heightField';

// TSL's generated types are stricter than the node graph needs (a float node is not accepted
// where a converted float is expected, and so on). The graph in this file is checked by the
// screenshots instead, so nodes are typed loosely here and only here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;
const {
  Fn,
  clamp,
  color,
  float,
  floor,
  fract,
  dot,
  ivec2,
  length,
  max,
  min,
  mix,
  modelWorldMatrix,
  normalize,
  positionGeometry,
  sin,
  step,
  texture,
  textureLoad,
  transformNormalToView,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} = TSL as unknown as Record<string, Node>;

const CHUNKS = 8;
const SPAN = N - 1;
const CHUNK_SIZE = SPAN / CHUNKS;

/** Smoothstep that also accepts a descending edge pair, like the sim's sstep. */
const sst = (a: number, b: number, x: Node): Node => {
  const t = clamp(x.sub(a).div(b - a), 0, 1);
  return t.mul(t).mul(float(3).sub(t.mul(2)));
};

/** A flat grid of q x q quads covering one chunk, at y = 0. */
function chunkGeometry(q: number): BufferGeometry {
  const n = q + 1,
    pos = new Float32Array(n * n * 3),
    idx = new Uint32Array(q * q * 6);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const p = (j * n + i) * 3;
      pos[p] = (i / q) * CHUNK_SIZE;
      pos[p + 2] = (j / q) * CHUNK_SIZE;
    }
  let p = 0;
  for (let j = 0; j < q; j++)
    for (let i = 0; i < q; i++) {
      const a = j * n + i,
        b = a + 1,
        c = a + n,
        d = c + 1;
      idx.set([a, c, b, b, c, d], p);
      p += 6;
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setIndex(new BufferAttribute(idx, 1));
  // Heights are applied in the vertex stage, so give culling the full possible range.
  g.boundingBox = new Box3(new Vector3(0, -14, 0), new Vector3(CHUNK_SIZE, 62, CHUNK_SIZE));
  g.boundingSphere = new Sphere();
  g.boundingBox.getBoundingSphere(g.boundingSphere);
  return g;
}

/**
 * Display terrain: 8 x 8 chunks sharing one grid geometry. The vertex stage lifts each vertex
 * to the sim's display height with Catmull-Rom interpolation plus masked detail. The fragment
 * stage blends biome colors from smooth inputs.
 */
export class Terrain {
  readonly group = new Group();
  readonly material: MeshLambertNodeMaterial;
  readonly tempK = uniform(0.6);
  readonly detailOn = uniform(1);
  readonly aoOn = uniform(1);
  /** 0 to 1, how strongly towns glow at night. */
  readonly lightsOn = uniform(0);
  /** Seasons, 0 or 1. Display only. */
  readonly autumn = uniform(0);
  readonly winter = uniform(0);
  private readonly meshes: Mesh[] = [];
  private readonly casters: Mesh[] = [];
  /** Draws nothing itself. It only gives the shadow passes a shape. */
  private readonly caster = new MeshBasicNodeMaterial();
  private quads = 0;

  constructor(
    private readonly fields: Fields,
    quads: number,
  ) {
    this.material = this.makeMaterial();
    for (let cj = 0; cj < CHUNKS; cj++)
      for (let ci = 0; ci < CHUNKS; ci++) {
        const m = new Mesh(undefined, this.material);
        m.position.set(ci * CHUNK_SIZE - HALF, 0, cj * CHUNK_SIZE - HALF);
        m.receiveShadow = true;
        m.matrixAutoUpdate = false;
        m.updateMatrix();
        this.meshes.push(m);
        this.group.add(m);
        // Shadows are cast by a much coarser copy of the land. The shadow passes draw the
        // terrain once per cascade, and at full density that was most of the frame's triangles.
        const c = new Mesh(undefined, this.caster);
        c.position.copy(m.position);
        c.castShadow = true;
        c.matrixAutoUpdate = false;
        c.updateMatrix();
        this.casters.push(c);
        this.group.add(c);
      }
    this.setResolution(quads);
  }

  /** Change the grid density. All chunks share the one geometry. */
  setResolution(quads: number): void {
    if (quads === this.quads) return;
    const old = this.meshes[0].geometry;
    const g = chunkGeometry(quads);
    for (const m of this.meshes) m.geometry = g;
    if (this.quads) old.dispose();
    const oldCaster = this.casters[0].geometry,
      gc = chunkGeometry(Math.max(16, quads / 4));
    for (const c of this.casters) c.geometry = gc;
    if (this.quads) oldCaster.dispose();
    this.quads = quads;
  }

  private makeMaterial(): MeshLambertNodeMaterial {
    const { height, clim, overlay, detail } = this.fields;
    const { tempK, detailOn, aoOn, lightsOn, autumn, winter } = this;

    const crWeights = (f: Node): Node[] => [
      f.mul(-0.5).add(1).mul(f).sub(0.5).mul(f),
      f.mul(1.5).sub(2.5).mul(f).mul(f).add(1),
      f.mul(-1.5).add(2).mul(f).add(0.5).mul(f),
      f.mul(0.5).sub(0.5).mul(f).mul(f),
    ];

    /** Display height at grid coordinates g: Catmull-Rom over the sim texels, plus detail. */
    const heightAt = Fn(([g]: [Node]) => {
      const p = clamp(g, 0, N - 1);
      const i = floor(p);
      const f = p.sub(i);
      const wx = crWeights(f.x),
        wy = crWeights(f.y);
      let sum: Node = float(0);
      for (let b = 0; b < 4; b++)
        for (let a = 0; a < 4; a++) {
          const c = ivec2(clamp(i.add(vec2(a - 1, b - 1)), 0, N - 1));
          sum = sum.add(textureLoad(height, c).r.mul(wx[a].mul(wy[b])));
        }
      const mask = texture(clim, g.add(0.5).div(N)).level(0).b;
      const d = texture(detail, g.div(DETAIL_HEIGHT_SPAN))
        .level(0)
        .a.sub(0.5)
        .mul(2 * DETAIL_HEIGHT_AMP);
      return sum.add(d.mul(mask).mul(detailOn));
    });

    // ---- vertex stage ----
    const world = modelWorldMatrix.mul(vec4(positionGeometry, 1));
    const g = world.xz.add(HALF);
    const e = 0.25;
    const h = heightAt(g);
    const hx = heightAt(g.add(vec2(e, 0)));
    const hz = heightAt(g.add(vec2(0, e)));
    const vG = varying(g, 'vGrid');
    const vH = varying(h, 'vHeight');
    const vN = varying(normalize(vec3(h.sub(hx), e, h.sub(hz))), 'vNormalW');

    const mat = new MeshLambertNodeMaterial();
    mat.positionNode = vec3(positionGeometry.x, h, positionGeometry.z);
    this.caster.positionNode = vec3(positionGeometry.x, heightAt(g), positionGeometry.z);
    this.caster.colorWrite = false;
    this.caster.depthWrite = false;
    const nW = normalize(vN);
    mat.normalNode = transformNormalToView(nW);

    // ---- fragment stage: biome color from smooth inputs ----
    const uv = vG.add(0.5).div(N);
    const cl = texture(clim, uv);
    const ov = texture(overlay, uv);
    const hum = cl.r;
    const t = tempK.add(vG.y.div(N).sub(0.5).mul(0.16)).sub(max(vH, 0).mul(0.02));
    const sl = length(nW.xz).div(max(nW.y, 0.05));

    const patch = texture(detail, vG.div(34)).r; // soft tended patches
    const speck = texture(detail, vG.div(3)).g; // fine grain
    const bands = texture(detail, vG.div(21)).b; // warp for rock strata

    /** A three-step ramp chosen by the patch noise: shadow side, mid, light. */
    const ramp = (lo: string, mid: string, hi: string): Node => {
      const v = patch.sub(0.5).mul(detailOn).mul(1.7);
      return mix(mix(color(mid), color(lo), clamp(v.negate(), 0, 1)), color(hi), clamp(v, 0, 1));
    };
    const grass = ramp('#4f7d3a', '#7cb246', '#a9cf6a');
    const forest = ramp('#295c33', '#3f8b3b', '#5f9e45');
    const taiga = ramp('#1d4433', '#2f6a46', '#4c8061');
    const steppe = ramp('#8c8747', '#b8b25c', '#d8cf86');
    const desert = ramp('#a9814a', '#d8b06a', '#ecc98a');
    const sand = ramp('#c9ad74', '#ead59c', '#f4e3b4');
    const tundra = ramp('#6a6f4c', '#94996c', '#b0b384');
    const snow = ramp('#b9c6dd', '#eef2fa', '#ffffff');

    let c: Node = mix(desert, steppe, sst(0.15, 0.35, hum));
    c = mix(c, grass, sst(0.35, 0.6, hum));
    c = mix(c, mix(forest, taiga, sst(0.46, 0.38, t)), sst(0.6, 0.95, hum));
    // Autumn turns meadows a little golden. Winter fades all growing ground toward straw.
    c = mix(c, color('#c9b25a'), autumn.mul(0.3).mul(sst(0.3, 0.6, hum)));
    c = mix(c, color('#b9b08a'), winter.mul(0.5));
    c = mix(c, tundra, sst(0.32, 0.22, t));
    c = mix(c, sand, sst(1.1, 0.45, vH).mul(sst(0.85, 0.55, sl)));

    // Rock on steep ground, with faint strata that follow height.
    const strata = sin(vH.mul(2.6).add(bands.mul(9)))
      .mul(0.5)
      .add(0.5);
    const rockBase = mix(color('#8b8279'), color('#aaa8a3'), sst(0.34, 0.26, t));
    const rock = mix(rockBase.mul(0.93), rockBase.mul(1.05), mix(float(0.5), strata, detailOn));
    c = mix(c, rock, sst(0.9, 1.7, sl));
    // The snow line wanders a little with the patch noise so it does not follow a contour.
    // In winter the snow line comes well down the slopes, with a more ragged edge.
    const snowT = t
      .add(patch.sub(0.5).mul(winter.mul(0.07).add(0.03)).mul(detailOn))
      .sub(winter.mul(0.3));
    c = mix(c, snow, sst(0.14, 0.06, snowT).mul(float(1).sub(sst(2.0, 3.2, sl).mul(0.4))));

    // Seabed and lake floors.
    const bed = mix(color('#cdbd8c'), color('#6f806b'), sst(0, 8, vH.negate()));
    c = mix(c, bed, sst(0.15, -0.25, vH));

    // A damp, darker bed under the river ribbons. Farms, lots and roads are tints until M4.
    c = mix(c, color('#5f7f78'), sst(0.2, 0.6, ov.a).mul(0.55));
    // Farmland: the sim says where the land is farmed; the plots themselves are drawn here as
    // irregular fields of mixed size, bounded by hedges, the way old farmland looks from above.
    // A slow warp bends the pattern so no two districts share a grain.
    const fw = texture(detail, vG.div(47)).rb.sub(0.5).mul(5.5);
    const fw2 = texture(detail, vG.div(11)).ba.sub(0.5).mul(1.1);
    const fq = vG.add(fw).add(fw2);
    // Fields are longer than they are wide, and a little askew.
    const fp = vec2(fq.x.mul(0.4).add(fq.y.mul(0.13)), fq.y.mul(0.62).sub(fq.x.mul(0.11)));
    const fi = floor(fp),
      ff = fp.sub(fi);
    const hash2 = (q: Node): Node =>
      fract(sin(vec2(dot(q, vec2(127.1, 311.7)), dot(q, vec2(269.5, 183.3)))).mul(43758.5453));
    let f1: Node = float(9),
      f2: Node = float(9),
      fid: Node = vec2(0, 0);
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const o = vec2(dx, dy),
          hh = hash2(fi.add(o)),
          d = length(o.add(hh.mul(0.85)).sub(ff));
        fid = mix(fid, hh, step(d, f1));
        f2 = min(f2, max(d, f1));
        f1 = min(f1, d);
      }
    const crop = fract(fid.x.mul(7.31).add(fid.y.mul(3.17)));
    // Mostly greens, as in hedged pasture country, with some grain and a few plowed fields.
    let farmCol: Node = color('#d9cd82'); // ripe grain
    farmCol = mix(farmCol, color('#8fc053'), step(0.2, crop)); // pasture
    farmCol = mix(farmCol, color('#a8835b'), step(0.5, crop)); // plowed
    farmCol = mix(farmCol, color('#b4d070'), step(0.61, crop)); // young crop
    farmCol = mix(farmCol, color('#6fa348'), step(0.82, crop)); // clover
    // Each field has its own shade and faint rows along its own heading.
    const ang = fid.y.mul(6.283);
    const rows = sin(dot(vG, vec2(sin(ang), sin(ang.add(1.5708)))).mul(11)).mul(0.035);
    farmCol = farmCol.mul(fid.x.mul(0.16).add(0.9).add(rows.mul(detailOn)));
    const hedge = float(1).sub(sst(0.035, 0.1, f2.sub(f1)));
    farmCol = mix(farmCol, color('#4f6b38'), hedge.mul(0.75));
    // The edge of the farmed land wanders with the same warp, so it is not cut on the grid.
    const farmed = sst(0.11, 0.2, texture(overlay, vG.add(0.5).add(fw2.mul(0.9)).div(N)).g);
    c = mix(c, farmCol, farmed.mul(0.95));
    c = mix(c, color('#b9b096'), sst(0.3, 0.7, ov.b).mul(0.8));
    c = mix(
      c,
      mix(color('#b89d6b'), color('#d9d0b8'), sst(0.4, 0.6, ov.r)),
      sst(0.16, 0.3, ov.r).mul(0.9),
    );

    // Fine grain, strongest on bare ground.
    c = c.mul(mix(float(1), speck.mul(0.16).add(0.92), detailOn));

    mat.colorNode = c;
    // At night, lamplight pools on town ground and main roads show faintly.
    const lamp = sst(0.25, 0.85, ov.b)
      .mul(0.2)
      .add(sst(0.55, 0.7, ov.r).mul(0.06));
    mat.emissiveNode = color('#ffb25c').mul(lamp).mul(lightsOn).mul(speck.mul(0.5).add(0.6));
    mat.aoNode = mix(float(1), cl.g, aoOn);
    return mat;
  }
}
