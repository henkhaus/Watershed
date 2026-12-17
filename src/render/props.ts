import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  IcosahedronGeometry,
  InstancedMesh,
  LineBasicNodeMaterial,
  LineLoop,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshLambertNodeMaterial,
  MeshPhongNodeMaterial,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  type Scene,
  Vector3,
} from 'three/webgpu';
import {
  clamp,
  color,
  mix,
  positionWorld,
  smoothstep,
  texture,
  uniform,
  vertexColor,
} from 'three/tsl';
import { HALF, MAX_BUILDINGS, N, NN, type World, hash, slope, sstep, temp } from '../sim';
import { hAt } from './camera';
import { C, type RGB, TOWN_PALETTES } from './palette';
import type { Quality } from './quality';
import type { Fields } from './terrain/fields';
import { displayHeight } from './terrain/heightField';

const MAX_TREES = 22000;
const MAX_LIGHTS = 12000;

/**
 * Everything that is not terrain or sky, carried over from the M0 debug view and lit by the new
 * lights: a sea plane tinted by depth, lake surfaces, routes as lines, box buildings with window
 * lights, simple trees and the brush ring. Water becomes real in M2, trees in M3, towns in M4.
 */
export class Props {
  readonly lineDim = uniform(1);
  readonly lightsOn = uniform(0);
  private readonly lakeGeo = new BufferGeometry();
  private readonly lineGeo = new BufferGeometry();
  private readonly ringGeo = new BufferGeometry();
  private readonly ring: LineLoop;
  private readonly lines: LineSegments;
  private readonly walls: InstancedMesh;
  private readonly roofs: InstancedMesh;
  private readonly lamps: InstancedMesh;
  private readonly conifers: InstancedMesh;
  private readonly broadleaf: InstancedMesh;
  private maxTrees = MAX_TREES;
  private detailOn = true;

  constructor(
    scene: Scene,
    private readonly fields: Fields,
    q: Quality,
  ) {
    // Sea: one large plane at sea level, colored and faded by the depth below it.
    const seaMat = new MeshPhongNodeMaterial({ transparent: true, shininess: 90 });
    seaMat.specular = new Color(0.28, 0.28, 0.26);
    const depth = texture(fields.clim, positionWorld.xz.add(HALF + 0.5).div(N)).a;
    seaMat.colorNode = mix(color('#5cc6cf'), color('#245594'), smoothstep(0.2, 8, depth));
    seaMat.opacityNode = clamp(mix(0.5, 1, smoothstep(0, 2.2, depth)), 0, 1);
    const seaGeo = new PlaneGeometry(9000, 9000);
    seaGeo.rotateX(-Math.PI / 2);
    const sea = new Mesh(seaGeo, seaMat);
    sea.receiveShadow = true;
    sea.renderOrder = 1;
    scene.add(sea);

    // Lakes: a sim-resolution surface that sits at each lake's level and sinks elsewhere.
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
    const nrm = new Float32Array(NN * 3);
    for (let k = 0; k < NN; k++) nrm[k * 3 + 1] = 1;
    this.lakeGeo.setAttribute('position', new BufferAttribute(pos, 3));
    this.lakeGeo.setAttribute('normal', new BufferAttribute(nrm, 3));
    this.lakeGeo.setAttribute('color', new BufferAttribute(new Float32Array(NN * 3), 3));
    this.lakeGeo.setIndex(new BufferAttribute(idx, 1));
    const lakeMat = new MeshPhongNodeMaterial({ vertexColors: true, shininess: 90 });
    lakeMat.specular = new Color(0.25, 0.25, 0.24);
    const lakes = new Mesh(this.lakeGeo, lakeMat);
    lakes.frustumCulled = false;
    lakes.receiveShadow = true;
    scene.add(lakes);

    // Roads, rails and lifts as lines.
    const lineMat = new LineBasicNodeMaterial();
    lineMat.colorNode = vertexColor().mul(this.lineDim);
    const lines = (this.lines = new LineSegments(this.lineGeo, lineMat));
    lines.frustumCulled = false;
    lines.renderOrder = 2;
    lines.visible = false;
    this.lineGeo.setAttribute('position', new BufferAttribute(new Float32Array(6), 3));
    this.lineGeo.setAttribute('color', new BufferAttribute(new Float32Array(6), 3));
    scene.add(lines);

    const box = new BoxGeometry(0.46, 0.4, 0.46);
    box.translate(0, 0.2, 0);
    const roof = new ConeGeometry(0.38, 0.3, 4);
    roof.rotateY(Math.PI / 4);
    roof.translate(0, 0.15, 0);
    const cone = new ConeGeometry(0.42, 1.5, 6);
    cone.translate(0, 0.75, 0);
    const blob = new IcosahedronGeometry(0.55, 1);
    blob.scale(1, 0.9, 1);
    blob.translate(0, 0.75, 0);
    const inst = (g: BufferGeometry, n: number, flat: boolean) => {
      const m = new InstancedMesh(g, new MeshLambertNodeMaterial({ flatShading: flat }), n);
      m.setColorAt(0, new Color(1, 1, 1));
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = true;
      m.receiveShadow = true;
      scene.add(m);
      return m;
    };
    this.walls = inst(box, MAX_BUILDINGS, true);
    this.roofs = inst(roof, MAX_BUILDINGS, true);
    this.conifers = inst(cone, MAX_TREES, false);
    this.broadleaf = inst(blob, MAX_TREES, false);

    // Window lights: small bright boxes that fade in at dusk.
    const lampMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false });
    lampMat.colorNode = color('#ffc46a').mul(3);
    lampMat.opacityNode = this.lightsOn;
    this.lamps = new InstancedMesh(new BoxGeometry(0.1, 0.1, 0.1), lampMat, MAX_LIGHTS);
    this.lamps.count = 0;
    this.lamps.frustumCulled = false;
    this.lamps.renderOrder = 3;
    scene.add(this.lamps);

    this.ringGeo.setAttribute('position', new BufferAttribute(new Float32Array(64 * 3), 3));
    const ringMat = new LineBasicNodeMaterial({
      depthTest: false,
      transparent: true,
      opacity: 0.85,
      fog: false,
    });
    this.ring = new LineLoop(this.ringGeo, ringMat);
    this.ring.renderOrder = 9;
    this.ring.visible = false;
    this.ring.frustumCulled = false;
    scene.add(this.ring);
    this.setQuality(q);
  }

  setQuality(q: Quality): void {
    this.maxTrees = Math.min(MAX_TREES, q.maxTrees);
    this.detailOn = q.detail;
    this.conifers.castShadow = this.broadleaf.castShadow = q.treeShadows;
  }

  /** Ground height under a grid position, matching the displayed terrain. */
  private ground(W: World, gx: number, gz: number): number {
    return displayHeight(W, this.fields.detailData, this.fields.mask, this.detailOn, gx, gz);
  }

  updateLakes(W: World): void {
    const { KIND, H, WL, HD } = W;
    const pos = this.lakeGeo.attributes.position.array as Float32Array,
      col = this.lakeGeo.attributes.color.array as Float32Array;
    const tc = new Color();
    const isLake = (k: number) => KIND[k] === 2 && H[k] < WL[k];
    for (let k = 0; k < NN; k++) {
      let y = HD[k] - 3,
        depth = 0;
      if (isLake(k)) {
        y = WL[k];
        depth = WL[k] - H[k];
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
      }
      const t = sstep(0, 5, depth);
      tc.setRGB(
        C.lk[0] + (C.lkd[0] - C.lk[0]) * t,
        C.lk[1] + (C.lkd[1] - C.lk[1]) * t,
        C.lk[2] + (C.lkd[2] - C.lk[2]) * t,
        SRGBColorSpace,
      );
      pos[k * 3 + 1] = y;
      col[k * 3] = tc.r;
      col[k * 3 + 1] = tc.g;
      col[k * 3 + 2] = tc.b;
    }
    this.lakeGeo.attributes.position.needsUpdate = true;
    this.lakeGeo.attributes.color.needsUpdate = true;
  }

  updateLines(W: World): void {
    // Rivers are painted into the terrain here. They become ribbon meshes in M2.
    const { edges, rails, setts } = W;
    let n = edges.size + rails.size;
    for (const s of setts) if (s.lifts) n += s.lifts.length;
    const pos = new Float32Array(Math.max(1, n) * 6),
      col = new Float32Array(Math.max(1, n) * 6);
    const tc = new Color();
    let p = 0;
    const put = (a: number, b: number, oa: number, ob: number, c: RGB) => {
      tc.setRGB(c[0], c[1], c[2], SRGBColorSpace);
      for (const [k, o] of [
        [a, oa],
        [b, ob],
      ]) {
        const i = k % N,
          j = (k / N) | 0;
        pos[p] = i - HALF;
        pos[p + 1] = Math.max(this.ground(W, i, j), 0) + o;
        pos[p + 2] = j - HALF;
        col[p] = tc.r;
        col[p + 1] = tc.g;
        col[p + 2] = tc.b;
        p += 3;
      }
    };
    const LCOL: Record<number, RGB> = {
      1: [0.78, 0.66, 0.46],
      2: [0.95, 0.91, 0.8],
      3: [1, 0.92, 0.5],
    };
    for (const [key, l] of edges)
      put(Math.floor(key / NN), key % NN, 0.14 + l * 0.04, 0.14 + l * 0.04, LCOL[l]);
    for (const [key] of rails) put(Math.floor(key / NN), key % NN, 0.3, 0.3, [0.24, 0.19, 0.17]);
    for (const s of setts)
      if (s.lifts && !s.ruin) for (const t of s.lifts) put(s.k, t, 0.7, 0.9, [0.93, 0.95, 1]);
    this.lineGeo.setAttribute('position', new BufferAttribute(pos, 3));
    this.lineGeo.setAttribute('color', new BufferAttribute(col, 3));
    this.lineGeo.setDrawRange(0, p / 3);
    this.lines.visible = p > 0;
  }

  updateBuildings(W: World): void {
    const { lots, setts } = W;
    const M4 = new Matrix4(),
      Q = new Quaternion(),
      SV = new Vector3(),
      PV = new Vector3(),
      UP = new Vector3(0, 1, 0),
      tc = new Color();
    let nr = 0,
      nl = 0;
    for (let n = 0; n < lots.count; n++) {
      const s = setts[lots.sett[n]],
        k = lots.cell[n],
        q = lots.slot[n],
        d = lots.dist[n],
        i = k % N,
        j = (k / N) | 0;
      const nb = s.ruin ? Math.ceil(s.nbDrawn * 0.4) : s.nbDrawn,
        R = Math.sqrt(nb),
        big = !s.ruin && s.type === 'town' && s.pop > 3000,
        pal = TOWN_PALETTES[s.type] || TOWN_PALETTES.town;
      const h1 = hash(i * 3 + q, j, s.id),
        h2 = hash(i, j * 3 + q, s.id + 1),
        h3 = hash(i + q, j + q, s.id + 2);
      const sc = 0.8 + h3 * 0.45,
        tall = s.ruin
          ? 0.45
          : big
            ? 1 + 3.2 * Math.max(0, 1 - d / (R * 0.5)) * (0.4 + h1 * 0.6)
            : 1 + h1 * 0.25;
      const ox = (h1 - 0.5) * 0.55,
        oz = (h2 - 0.5) * 0.55;
      PV.set(i - HALF + ox, this.ground(W, i + ox, j + oz) - 0.05, j - HALF + oz);
      Q.setFromAxisAngle(UP, (h3 > 0.5 ? Math.PI / 2 : 0) + (h1 - 0.5) * 0.3);
      SV.set(sc, sc * tall, sc);
      M4.compose(PV, Q, SV);
      this.walls.setMatrixAt(n, M4);
      const wc: RGB = s.ruin
        ? [0.55, 0.53, 0.5]
        : tall > 2
          ? [0.78, 0.79, 0.8]
          : pal[0][(h2 * 3) | 0];
      this.walls.setColorAt(n, tc.setRGB(wc[0], wc[1], wc[2], SRGBColorSpace));
      if (!s.ruin && h2 > 0.4 && nl < MAX_LIGHTS) {
        const a = h3 * 6.28;
        M4.makeTranslation(
          PV.x + Math.cos(a) * 0.25 * sc,
          PV.y + 0.2 * sc * tall,
          PV.z + Math.sin(a) * 0.25 * sc,
        );
        this.lamps.setMatrixAt(nl++, M4);
      }
      if (!s.ruin && tall < 2.2) {
        PV.y += 0.4 * sc * tall;
        SV.set(sc, sc, sc);
        M4.compose(PV, Q, SV);
        this.roofs.setMatrixAt(nr, M4);
        const rc = pal[1][(h1 * 3) | 0];
        this.roofs.setColorAt(nr, tc.setRGB(rc[0], rc[1], rc[2], SRGBColorSpace));
        nr++;
      }
    }
    this.walls.count = lots.count;
    this.roofs.count = nr;
    this.lamps.count = nl;
    for (const m of [this.walls, this.roofs, this.lamps]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  updateTrees(W: World): void {
    const { KIND, H, FARM, BUILT, ROAD, RAIN, seed } = W;
    const M4 = new Matrix4(),
      Q = new Quaternion(),
      SV = new Vector3(),
      PV = new Vector3(),
      UP = new Vector3(0, 1, 0),
      tc = new Color();
    const max = this.maxTrees;
    let nc = 0,
      nb = 0;
    for (let k = 0; k < NN; k++) {
      if (KIND[k] !== 0 || H[k] < 0.8 || FARM[k] || BUILT[k] || ROAD[k]) continue;
      const i = k % N,
        j = (k / N) | 0,
        t = temp(W, k),
        hum = RAIN[k];
      if (t < 0.27 || slope(W, k) > 1.3) continue;
      if (hash(i, j, seed + 5) > sstep(0.55, 1, hum) * 0.62 + 0.03 * sstep(0.4, 0.6, hum)) continue;
      const con = t < 0.45,
        idx = con ? nc++ : nb++;
      if (idx >= max) continue;
      const sc = 0.55 + hash(i, j, seed + 9) * 0.6;
      const ox = (hash(i, j, seed + 6) - 0.5) * 0.8,
        oz = (hash(i, j, seed + 8) - 0.5) * 0.8;
      PV.set(i - HALF + ox, this.ground(W, i + ox, j + oz) - 0.06, j - HALF + oz);
      SV.set(sc, sc * (0.8 + hash(i, j, 3) * 0.5), sc);
      Q.setFromAxisAngle(UP, hash(i, j, 4) * 6.28);
      M4.compose(PV, Q, SV);
      const v = 0.85 + hash(i, j, 11) * 0.3;
      if (con) tc.setRGB(0.17 * v, 0.37 * v, 0.24 * v, SRGBColorSpace);
      else tc.setRGB(0.3 * v, 0.53 * v, 0.22 * v, SRGBColorSpace);
      const m = con ? this.conifers : this.broadleaf;
      m.setMatrixAt(idx, M4);
      m.setColorAt(idx, tc);
    }
    this.conifers.count = Math.min(nc, max);
    this.broadleaf.count = Math.min(nb, max);
    for (const m of [this.conifers, this.broadleaf]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  setRing(W: World, at: { x: number; z: number } | null, radius: number): void {
    if (!at) {
      this.ring.visible = false;
      return;
    }
    const pos = this.ringGeo.attributes.position.array as Float32Array;
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2,
        x = at.x + Math.cos(a) * radius,
        z = at.z + Math.sin(a) * radius,
        y = hAt(W, x, z);
      pos[i * 3] = x;
      pos[i * 3 + 1] = Math.max(y === null ? 0 : y, 0) + 0.4;
      pos[i * 3 + 2] = z;
    }
    this.ringGeo.attributes.position.needsUpdate = true;
    this.ring.visible = true;
  }
}
