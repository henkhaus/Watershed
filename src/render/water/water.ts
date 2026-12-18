import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  DoubleSide,
  LinearFilter,
  Mesh,
  MeshPhongNodeMaterial,
  PlaneGeometry,
  RGBAFormat,
  RepeatWrapping,
  type Scene,
  UnsignedByteType,
  Vector3,
} from 'three/webgpu';
import * as TSL from 'three/tsl';
import { HALF, KIND_LAKE, KIND_SEA, N, NN, type World } from '../../sim';
import { slopeData, tileFbm } from '../noiseTex';
import type { Fields } from '../terrain/fields';
import { displayHeight } from '../terrain/heightField';
import { cellX, cellZ, isChannel, riverWidth, traceRivers } from './riverPaths';

// Nodes are typed loosely here for the same reason as in the terrain material.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;
const {
  attribute,
  cameraPosition,
  clamp,
  color,
  dot,
  float,
  max,
  mix,
  normalize,
  positionWorld,
  pow,
  reflect,
  sin,
  texture,
  transformNormalToView,
  uniform,
  uv,
  vec2,
  vec3,
} = TSL as unknown as Record<string, Node>;

const RIPPLE_SIZE = 128;
const sst = (a: number, b: number, x: Node): Node => {
  const t = clamp(x.sub(a).div(b - a), 0, 1);
  return t.mul(t).mul(float(3).sub(t.mul(2)));
};

interface Surface {
  /** Water depth in world units. */
  depth: Node;
  shallow: string;
  deep: string;
  /** Depth at which the deep color is reached. */
  deepAt: number;
}

/**
 * All water: the sea, lake surfaces and river ribbons. One look for the three: color by depth,
 * the sky mirrored at glancing angles, a glint from the sun or moon, drifting ripples and foam
 * where the water is shallow.
 */
export class Water {
  readonly time = uniform(0);
  readonly zenith = uniform(new Color());
  readonly horizon = uniform(new Color());
  readonly ripplesOn = uniform(1);
  readonly foamOn = uniform(1);
  private readonly ripple: DataTexture;
  private readonly lakeGeo = new BufferGeometry();
  private readonly riverGeo = new BufferGeometry();
  private readonly rivers: Mesh;
  private detailOn = true;

  constructor(
    scene: Scene,
    private readonly fields: Fields,
  ) {
    this.ripple = new DataTexture(
      slopeData(tileFbm(RIPPLE_SIZE, 6, 4, 311), RIPPLE_SIZE, 9),
      RIPPLE_SIZE,
      RIPPLE_SIZE,
      RGBAFormat,
      UnsignedByteType,
    );
    this.ripple.wrapS = this.ripple.wrapT = RepeatWrapping;
    this.ripple.minFilter = this.ripple.magFilter = LinearFilter;
    this.ripple.generateMipmaps = false;
    this.ripple.needsUpdate = true;

    // Sea: one large plane at sea level. Depth comes from the sim's height field.
    const seaDepth = texture(fields.clim, positionWorld.xz.add(HALF + 0.5).div(N)).a;
    const seaGeo = new PlaneGeometry(9000, 9000);
    seaGeo.rotateX(-Math.PI / 2);
    const sea = new Mesh(
      seaGeo,
      this.surface({ depth: seaDepth, shallow: '#5cc6cf', deep: '#245594', deepAt: 8 }),
    );
    sea.receiveShadow = true;
    sea.renderOrder = 1;
    scene.add(sea);

    // Lakes: a sim-resolution sheet that sits at each lake's level and sinks out of sight
    // everywhere else.
    const pos = new Float32Array(NN * 3),
      idx = new Uint32Array((N - 1) * (N - 1) * 6);
    for (let k = 0; k < NN; k++) {
      pos[k * 3] = (k % N) - HALF;
      pos[k * 3 + 2] = ((k / N) | 0) - HALF;
    }
    let p = 0;
    for (let j = 0; j < N - 1; j++)
      for (let i = 0; i < N - 1; i++) {
        const a = j * N + i,
          b = a + 1,
          c = a + N,
          d = c + 1;
        idx.set([a, c, b, b, c, d], p);
        p += 6;
      }
    this.lakeGeo.setAttribute('position', new BufferAttribute(pos, 3));
    const up = new Float32Array(NN * 3);
    for (let k = 0; k < NN; k++) up[k * 3 + 1] = 1;
    this.lakeGeo.setAttribute('normal', new BufferAttribute(up, 3));
    this.lakeGeo.setAttribute('depth', new BufferAttribute(new Float32Array(NN), 1));
    this.lakeGeo.setIndex(new BufferAttribute(idx, 1));
    const lakes = new Mesh(
      this.lakeGeo,
      this.surface({
        depth: attribute('depth', 'float'),
        shallow: '#4fa6c4',
        deep: '#2b6c9c',
        deepAt: 5,
      }),
    );
    lakes.frustumCulled = false;
    lakes.receiveShadow = true;
    lakes.renderOrder = 1;
    scene.add(lakes);

    this.riverGeo.setAttribute('position', new BufferAttribute(new Float32Array(9), 3));
    this.riverGeo.setAttribute('uv', new BufferAttribute(new Float32Array(6), 2));
    this.riverGeo.setAttribute('fade', new BufferAttribute(new Float32Array(3), 1));
    this.riverGeo.setAttribute('blend', new BufferAttribute(new Float32Array(3).fill(1), 1));
    this.rivers = new Mesh(this.riverGeo, this.riverMaterial());
    this.rivers.frustumCulled = false;
    this.rivers.receiveShadow = true;
    this.rivers.renderOrder = 2;
    this.rivers.visible = false;
    scene.add(this.rivers);
  }

  setDetail(on: boolean): void {
    this.detailOn = on;
  }

  /** Two layers of drifting ripples as a world-space normal. Fades with distance. */
  private rippleNormal(at: Node, flow: Node, strength: Node): Node {
    const t = this.time;
    // The second layer is turned and stretched so the two never line up into a visible tile.
    const turned = vec2(at.x.mul(0.8).sub(at.y.mul(0.6)), at.x.mul(0.6).add(at.y.mul(0.8)));
    const a = texture(this.ripple, at.div(9).add(flow.mul(t.mul(0.03)))).rg.sub(0.5);
    const b = texture(
      this.ripple,
      turned
        .div(23)
        .sub(flow.yx.mul(t.mul(0.012)))
        .add(0.4),
    ).rg.sub(0.5);
    const g = a.add(b.mul(1.3)).mul(strength).mul(this.ripplesOn);
    return normalize(vec3(g.x.negate(), 1, g.y.negate()));
  }

  /** How much of the sky the surface mirrors, and the sky color it mirrors. */
  private skyMirror(nW: Node): { fres: Node; sky: Node } {
    const view = normalize(cameraPosition.sub(positionWorld));
    const fres = pow(float(1).sub(max(dot(nW, view), 0)), 4)
      .mul(0.9)
      .add(0.04);
    const r = reflect(view.negate(), nW);
    const sky = mix(this.horizon, this.zenith, pow(clamp(r.y, 0, 1), 0.55));
    return { fres, sky };
  }

  private surface(s: Surface): MeshPhongNodeMaterial {
    const mat = new MeshPhongNodeMaterial({ transparent: true, shininess: 70 });
    mat.specular = new Color(0.15, 0.15, 0.14);
    mat.depthWrite = false;
    const dist = cameraPosition.sub(positionWorld).length();
    // Ripples calm down with distance so far water stays a clean sheet of color.
    const calm = float(1).div(dist.mul(0.03).add(1));
    const nW = this.rippleNormal(positionWorld.xz, vec2(1, 0.4), calm.mul(0.5).add(0.05));
    mat.normalNode = transformNormalToView(nW);
    const { fres, sky } = this.skyMirror(nW);

    // Foam: a soft white edge at the waterline and bands that drift toward the shore.
    const grain = texture(this.ripple, positionWorld.xz.div(3.1).add(this.time.mul(0.02))).b;
    const band = sin(s.depth.mul(7).add(this.time.mul(0.9)).add(grain.mul(5)))
      .mul(0.5)
      .add(0.5);
    // The foam line sits a little way out, not on the waterline itself, and only where there
    // is water: the sheet is fully clear at zero depth, so the line where it meets the sand
    // can never show or shimmer.
    const wet = sst(0.0, 0.1, s.depth);
    const edge = sst(0.02, 0.07, s.depth).mul(sst(0.2, 0.09, s.depth));
    const surf = sst(0.4, 0.12, s.depth).mul(sst(0.66, 0.92, band.mul(0.6).add(grain.mul(0.5))));
    const foam = clamp(edge.mul(0.55).add(surf.mul(0.3)), 0, 1)
      .mul(wet)
      .mul(this.foamOn);

    const body = mix(color(s.shallow), color(s.deep), sst(0.2, s.deepAt, s.depth));
    mat.colorNode = mix(body.mul(float(1).sub(fres)), vec3(0.96, 0.98, 1), foam);
    mat.emissiveNode = sky.mul(fres).mul(float(1).sub(foam));
    // Clear in the shallows, so sand and reeds show through, then solid.
    mat.opacityNode = clamp(
      max(mix(0.62, 1, sst(0, 2.0, s.depth)).add(fres.mul(0.3)), foam),
      0,
      1,
    ).mul(wet);
    return mat;
  }

  private riverMaterial(): MeshPhongNodeMaterial {
    const mat = new MeshPhongNodeMaterial({ transparent: true, shininess: 120, side: DoubleSide });
    mat.specular = new Color(0.4, 0.4, 0.38);
    mat.depthWrite = false;
    const c = uv();
    // u runs -1 to 1 across the ribbon. v is the distance downstream in cells.
    const across = c.x.abs();
    const fade = attribute('fade', 'float');
    const along = vec2(c.x.mul(0.35), c.y.mul(0.22).sub(this.time.mul(0.16)));
    const streak = texture(this.ripple, along).rg.sub(0.5).mul(this.ripplesOn);
    const nW = normalize(vec3(streak.x.mul(-0.5), 1, streak.y.mul(-0.5)));
    mat.normalNode = transformNormalToView(nW);
    const { fres, sky } = this.skyMirror(nW);
    const glide = texture(this.ripple, along.mul(vec2(1, 0.5)).add(0.3)).b;
    const body = mix(color('#2f80d2'), color('#5aa9e0'), glide).mul(
      mix(float(0.86), float(1.04), sst(0.9, 0.2, across)),
    );
    // Toward its end a reach takes the color of the water it joins, then dissolves into it.
    const joined = mix(color('#5cc6cf'), body, sst(0.15, 0.85, attribute('blend', 'float')));
    mat.colorNode = joined.mul(float(1).sub(fres.mul(0.4)));
    mat.emissiveNode = sky.mul(fres.mul(0.4));
    mat.opacityNode = sst(1, 0.72, across).mul(fade).mul(0.94);
    return mat;
  }

  setSky(zenith: Color, horizon: Color): void {
    this.zenith.value.copy(zenith);
    this.horizon.value.copy(horizon);
  }

  private ground(_W: World, gx: number, gz: number): number {
    return displayHeight(
      this.fields.heightData,
      this.fields.detailData,
      this.fields.mask,
      this.detailOn,
      gx,
      gz,
    );
  }

  /** Rebuild lakes and rivers after the terrain or its water changed. */
  update(W: World): void {
    this.updateLakes(W);
    this.updateRivers(W);
  }

  private updateLakes(W: World): void {
    const { KIND, H, WL, HD } = W;
    const pos = this.lakeGeo.attributes.position.array as Float32Array,
      depth = this.lakeGeo.attributes.depth.array as Float32Array;
    const isLake = (k: number) => KIND[k] === KIND_LAKE && H[k] < WL[k];
    for (let k = 0; k < NN; k++) {
      let y = HD[k] - 3,
        d = 0;
      if (isLake(k)) {
        y = WL[k];
        d = WL[k] - H[k];
      } else {
        const i = k % N,
          j = (k / N) | 0;
        for (let dj = -1; dj <= 1; dj++)
          for (let di = -1; di <= 1; di++) {
            const x = i + di,
              z = j + dj;
            if (x < 0 || z < 0 || x >= N || z >= N) continue;
            const n = z * N + x;
            if (isLake(n)) y = Math.max(y, WL[n]);
          }
        // On the rim the sheet is level with the lake and the shore rises through it.
        d = Math.max(0, y - HD[k]);
      }
      pos[k * 3 + 1] = y;
      depth[k] = d;
    }
    this.lakeGeo.attributes.position.needsUpdate = true;
    this.lakeGeo.attributes.depth.needsUpdate = true;
  }

  private updateRivers(W: World): void {
    const { KIND, CV, WL } = W;
    const paths = traceRivers(W);
    const SUB = 3;
    const pos: number[] = [],
      uvs: number[] = [],
      fade: number[] = [],
      blend: number[] = [],
      idx: number[] = [];
    const a = new Vector3(),
      side = new Vector3();
    for (const path of paths) {
      const cells = path.cells,
        n = cells.length;
      // Control points: cell centers, relaxed a little so 8-way steps do not zigzag.
      const cx = new Float32Array(n),
        cz = new Float32Array(n),
        cw = new Float32Array(n);
      for (let q = 0; q < n; q++) {
        cx[q] = cellX(cells[q]);
        cz[q] = cellZ(cells[q]);
      }
      const sx = cx.slice(),
        sz = cz.slice();
      for (let q = 1; q < n - 1; q++) {
        sx[q] = cx[q] * 0.5 + (cx[q - 1] + cx[q + 1]) * 0.25;
        sz[q] = cz[q] * 0.5 + (cz[q - 1] + cz[q + 1]) * 0.25;
      }
      // Cells past the last channel cell (still water, or a shoal crossed on the way to it)
      // keep that cell's width.
      let lastCh = 0;
      for (let q = 0; q < n; q++) if (isChannel(W, cells[q])) lastCh = q;
      for (let q = 0; q < n; q++) cw[q] = riverWidth(W, cells[Math.min(q, lastCh)]);
      if (path.end === 'water') {
        // An estuary opens out as it meets still water.
        cw[n - 1] *= 1.9;
        if (n > 2) cw[n - 2] *= 1.35;
      }
      // Sample a Catmull-Rom curve through the control points.
      const pts: { x: number; z: number; w: number; t: number }[] = [];
      const at = (v: Float32Array, q: number) => v[Math.max(0, Math.min(n - 1, q))];
      const cr = (v: Float32Array, q: number, f: number) => {
        const p0 = at(v, q - 1),
          p1 = at(v, q),
          p2 = at(v, q + 1),
          p3 = at(v, q + 2);
        return (
          0.5 *
          (2 * p1 +
            (p2 - p0) * f +
            (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f +
            (3 * p1 - p0 - 3 * p2 + p3) * f * f * f)
        );
      };
      for (let q = 0; q < n - 1; q++)
        for (let s = 0; s < SUB; s++) {
          const f = s / SUB;
          pts.push({
            x: cr(sx, q, f),
            z: cr(sz, q, f),
            w: cw[q] + (cw[q + 1] - cw[q]) * f,
            t: q + f,
          });
        }
      pts.push({ x: sx[n - 1], z: sz[n - 1], w: cw[n - 1], t: n - 1 });
      if (path.end === 'water') {
        // Run on a little way into the lake or sea, so the ribbon can dissolve there.
        const p = pts[pts.length - 1],
          q = pts[pts.length - 1 - SUB],
          l = Math.hypot(p.x - q.x, p.z - q.z) || 1;
        for (let e = 1; e <= 2; e++)
          pts.push({
            x: p.x + ((p.x - q.x) / l) * 0.45 * e,
            z: p.z + ((p.z - q.z) / l) * 0.45 * e,
            w: p.w * (1 + 0.25 * e),
            t: p.t + 0.45 * e,
          });
      }
      // Heights: just above the carved bed, never rising downstream, level with still water.
      const last = cells[n - 1],
        still = path.end === 'water' ? (KIND[last] === KIND_SEA ? 0 : WL[last]) : null;
      let run = Infinity;
      const base = pos.length / 3;
      let dist = 0;
      for (let q = 0; q < pts.length; q++) {
        const p = pts[q],
          k = cells[Math.min(n - 1, Math.round(p.t))],
          g = this.ground(W, p.x, p.z);
        let y = g + 0.5 * CV[k] + 0.03;
        run = Math.min(run, y);
        // Never under the ground, and never under the sea where a channel is cut below it.
        y = Math.max(run, g + 0.03, 0.03);
        if (still !== null) {
          // Ease to the still water's level over the last cell and a half, but never dip
          // under the beach on the way: sand must not cut a river off from the sea.
          const e = Math.max(0, Math.min(1, (p.t - (n - 2.5)) / 1.5));
          y = Math.max(y + (still + 0.03 - y) * e, g + 0.03, still + 0.03);
          if (p.t >= n - 1) y = Math.max(still, g) + 0.03;
        }
        const pn = pts[Math.min(pts.length - 1, q + 1)],
          pp = pts[Math.max(0, q - 1)];
        a.set(pn.x - pp.x, 0, pn.z - pp.z).normalize();
        side.set(-a.z, 0, a.x).multiplyScalar(p.w * 0.5);
        if (q) dist += Math.hypot(p.x - pp.x, p.z - pp.z);
        // Fade in at the source and out where the reach joins other water.
        let f = Math.min(1, p.t / 1.2);
        const toEnd = pts[pts.length - 1].t - p.t;
        // 1 along the reach, falling to 0 where it joins still water.
        const bl = path.end === 'water' ? Math.min(1, toEnd / 2.2) : 1;
        if (path.end === 'water') f *= Math.min(1, toEnd / 1.2);
        else if (path.end === 'river') f *= Math.min(1, toEnd / 0.9);
        pos.push(
          p.x - HALF - side.x,
          y,
          p.z - HALF - side.z,
          p.x - HALF + side.x,
          y,
          p.z - HALF + side.z,
        );
        uvs.push(-1, dist, 1, dist);
        fade.push(f, f);
        blend.push(bl, bl);
        if (q) {
          const v = base + q * 2;
          idx.push(v - 2, v, v - 1, v - 1, v, v + 1);
        }
      }
    }
    const g = this.riverGeo;
    g.setAttribute(
      'position',
      new BufferAttribute(new Float32Array(pos.length ? pos : [0, 0, 0]), 3),
    );
    g.setAttribute('uv', new BufferAttribute(new Float32Array(uvs.length ? uvs : [0, 0]), 2));
    g.setAttribute('fade', new BufferAttribute(new Float32Array(fade.length ? fade : [0]), 1));
    g.setAttribute('blend', new BufferAttribute(new Float32Array(blend.length ? blend : [1]), 1));
    const nrm = new Float32Array(Math.max(3, pos.length));
    for (let q = 1; q < nrm.length; q += 3) nrm[q] = 1;
    g.setAttribute('normal', new BufferAttribute(nrm, 3));
    g.setIndex(idx);
    this.rivers.visible = idx.length > 0;
  }
}
