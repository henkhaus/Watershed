import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  IcosahedronGeometry,
  InstancedMesh,
  LineLoop,
  LineSegments,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Points,
  Quaternion,
  Scene,
  ShaderMaterial,
  Vector3,
  WebGLRenderer,
} from 'three';
import { HALF, MAX_BUILDINGS, N, NN, type World, hash, slope, sstep, temp } from '../sim';
import { type CameraRig, hAt } from './camera';
import { C, type RGB, TOWN_PALETTES, landColor, waterVert } from './palette';
import type { WorldView } from './view';

const MAX_TREES = 22000;

const VERT = `
uniform float pointSize;
varying vec3 vCol; varying vec3 vN; varying vec3 vW; varying float vD;
void main(){
  vec4 p=vec4(position,1.);
  #ifdef USE_INSTANCING
    p=instanceMatrix*p; vN=mat3(instanceMatrix)*normal;
  #else
    vN=normal;
  #endif
  #if defined(USE_INSTANCING_COLOR)
    vCol=instanceColor;
  #elif defined(USE_COLOR)
    vCol=color;
  #else
    vCol=vec3(1.);
  #endif
  vec4 w=modelMatrix*p; vW=w.xyz; vec4 mv=viewMatrix*w; vD=-mv.z; gl_Position=projectionMatrix*mv;
  #ifdef POINTS
    gl_PointSize=pointSize;
  #endif
}`;

const FRAG = `
uniform vec3 sunDir; uniform vec3 sunCol; uniform vec3 skyAmb; uniform vec3 gndAmb; uniform vec3 fogCol;
uniform float fogNear; uniform float fogFar; uniform float lineDim; uniform float lightsOn;
varying vec3 vCol; varying vec3 vN; varying vec3 vW; varying float vD;
void main(){
  float alpha=1.;
  #if defined(POINTS)
    vec3 c=vec3(1.,.82,.48); alpha=lightsOn;
  #elif defined(UNLIT)
    vec3 c=vCol*lineDim;
  #elif defined(WATER)
    vec3 c=vCol*(skyAmb*.85+sunCol*max(sunDir.y,0.)*.95);
  #else
    #ifdef FLAT
      vec3 n=normalize(cross(dFdx(vW),dFdy(vW))); if(n.y<0.)n=-n;
    #else
      vec3 n=normalize(vN);
    #endif
    vec3 L=mix(gndAmb,skyAmb,n.y*.5+.5)+sunCol*max(dot(n,sunDir),0.);
    vec3 c=vCol*L;
  #endif
  #ifndef POINTS
    c=mix(c,fogCol,smoothstep(fogNear,fogFar,vD));
  #endif
  gl_FragColor=vec4(c,alpha);
}`;

const lerp3 = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

function gridGeometry(): BufferGeometry {
  const g = new BufferGeometry(),
    pos = new Float32Array(NN * 3),
    idx = new Uint32Array((N - 1) * (N - 1) * 6);
  let p = 0;
  for (let k = 0; k < NN; k++) {
    pos[k * 3] = (k % N) - HALF;
    pos[k * 3 + 2] = ((k / N) | 0) - HALF;
  }
  for (let j = 0; j < N - 1; j++)
    for (let i = 0; i < N - 1; i++) {
      const a = j * N + i,
        b = a + 1,
        c = a + N,
        d = c + 1;
      idx.set([a, c, b, b, c, d], p);
      p += 6;
    }
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(NN * 3), 3));
  g.setIndex(new BufferAttribute(idx, 1));
  return g;
}

/**
 * The M0 debug view: flat-shaded terrain colored by biome, flat water, rivers and routes as
 * lines, boxes for buildings and simple trees. It reads the world and never writes it.
 */
export class DebugRenderer implements WorldView {
  shaping = false;
  readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly U = {
    sunDir: { value: new Vector3(0, 1, 0) },
    sunCol: { value: new Color(1, 1, 1) },
    skyAmb: { value: new Color(0.6, 0.7, 0.8) },
    gndAmb: { value: new Color(0.35, 0.3, 0.24) },
    fogCol: { value: new Color(0.72, 0.84, 0.91) },
    fogNear: { value: 600 },
    fogFar: { value: 1500 },
    lineDim: { value: 1 },
    lightsOn: { value: 0 },
    pointSize: { value: 2 },
  };
  private readonly tGeo = gridGeometry();
  private readonly wGeo = gridGeometry();
  private readonly lineGeo = new BufferGeometry();
  private readonly lightGeo = new BufferGeometry();
  private readonly ringGeo = new BufferGeometry();
  private readonly ring: LineLoop;
  private readonly walls: InstancedMesh;
  private readonly roofs: InstancedMesh;
  private readonly conifers: InstancedMesh;
  private readonly broadleaf: InstancedMesh;
  private seen = { terrain: -1, overlay: -1, routes: -1, lots: -1 };
  private treesDirty = true;
  private lastTrees = -1e9;
  /** Day factor from the last sky update, 0 at night and 1 by day. */
  dayF = 1;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    const mat = (defines: Record<string, string>, extra: Partial<ShaderMaterial> = {}) =>
      new ShaderMaterial({
        uniforms: this.U,
        vertexShader: VERT,
        fragmentShader: FRAG,
        defines,
        ...extra,
      });

    const terrain = new Mesh(this.tGeo, mat({ FLAT: '' }, { vertexColors: true }));
    terrain.frustumCulled = false;
    const water = new Mesh(this.wGeo, mat({ WATER: '' }, { vertexColors: true }));
    water.frustumCulled = false;
    this.scene.add(terrain, water);

    // Open sea beyond the map edge: four planes framing the grid, as in the prototype.
    const E = HALF,
      B = 4500;
    const seaMat = mat({ WATER: '' }, { vertexColors: true });
    for (const [w, d, x, z] of [
      [2 * B, B - E + 2, 0, -(B + E) / 2 + 1],
      [2 * B, B - E + 2, 0, (B + E) / 2 - 1],
      [B - E + 2, 2 * E + 4, -(B + E) / 2 + 1, 0],
      [B - E + 2, 2 * E + 4, (B + E) / 2 - 1, 0],
    ]) {
      const g = new PlaneGeometry(w, d);
      g.rotateX(-Math.PI / 2);
      const col = new Float32Array(4 * 3);
      for (let v = 0; v < 4; v++) col.set(C.dp, v * 3);
      g.setAttribute('color', new BufferAttribute(col, 3));
      const sea = new Mesh(g, seaMat);
      sea.position.set(x, -0.02, z);
      this.scene.add(sea);
    }

    const lines = new LineSegments(this.lineGeo, mat({ UNLIT: '' }, { vertexColors: true }));
    lines.frustumCulled = false;
    lines.renderOrder = 2;
    this.scene.add(lines);

    const box = new BoxGeometry(0.46, 0.4, 0.46);
    box.translate(0, 0.2, 0);
    const roof = new ConeGeometry(0.38, 0.3, 4);
    roof.rotateY(Math.PI / 4);
    roof.translate(0, 0.15, 0);
    const cone = new ConeGeometry(0.42, 1.5, 5);
    cone.translate(0, 0.75, 0);
    const blob = new IcosahedronGeometry(0.55, 0);
    blob.scale(1, 0.9, 1);
    blob.translate(0, 0.75, 0);
    const inst = (g: BufferGeometry, n: number) => {
      const m = new InstancedMesh(g, mat({}), n);
      m.setColorAt(0, new Color(1, 1, 1));
      m.count = 0;
      m.frustumCulled = false;
      this.scene.add(m);
      return m;
    };
    this.walls = inst(box, MAX_BUILDINGS);
    this.roofs = inst(roof, MAX_BUILDINGS);
    this.conifers = inst(cone, MAX_TREES);
    this.broadleaf = inst(blob, MAX_TREES);

    this.lightGeo.setAttribute('position', new BufferAttribute(new Float32Array(0), 3));
    const lights = new Points(
      this.lightGeo,
      mat({ POINTS: '' }, { transparent: true, depthWrite: false }),
    );
    lights.frustumCulled = false;
    this.scene.add(lights);

    this.ringGeo.setAttribute('position', new BufferAttribute(new Float32Array(64 * 3), 3));
    this.ring = new LineLoop(
      this.ringGeo,
      mat({ UNLIT: '' }, { depthTest: false, transparent: true }),
    );
    this.ring.renderOrder = 9;
    this.ring.visible = false;
    this.ring.frustumCulled = false;
    this.scene.add(this.ring);
    this.U.pointSize.value = 2 * this.renderer.getPixelRatio();
  }

  resize(): void {
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  /** Refresh heights, colors and water inside a rectangle of cells. */
  updateRegion(W: World, i0: number, j0: number, i1: number, j1: number): void {
    i0 = Math.max(0, i0);
    j0 = Math.max(0, j0);
    i1 = Math.min(N - 1, i1);
    j1 = Math.min(N - 1, j1);
    const tp = this.tGeo.attributes.position.array as Float32Array,
      tc = this.tGeo.attributes.color.array as Float32Array,
      wp = this.wGeo.attributes.position.array as Float32Array,
      wc = this.wGeo.attributes.color.array as Float32Array;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const k = j * N + i;
        tp[k * 3 + 1] = W.HD[k];
        const c = landColor(W, k);
        tc[k * 3] = c[0];
        tc[k * 3 + 1] = c[1];
        tc[k * 3 + 2] = c[2];
        const w = waterVert(W, k);
        wp[k * 3 + 1] = w[0];
        wc[k * 3] = w[1][0];
        wc[k * 3 + 1] = w[1][1];
        wc[k * 3 + 2] = w[1][2];
      }
    for (const g of [this.tGeo, this.wGeo]) {
      g.attributes.position.needsUpdate = true;
      g.attributes.color.needsUpdate = true;
    }
  }

  private rebuildLines(W: World): void {
    const { KIND, REC, ACC, H, edges, rails, setts, riverThr } = W;
    let n = edges.size + rails.size;
    for (let k = 0; k < NN; k++) if (KIND[k] === 3 && REC[k] >= 0) n++;
    for (const s of setts) if (s.lifts) n += s.lifts.length;
    const pos = new Float32Array(n * 6),
      col = new Float32Array(n * 6);
    let p = 0;
    const put = (a: number, b: number, oa: number, ob: number, c: RGB) => {
      for (const [k, o] of [
        [a, oa],
        [b, ob],
      ]) {
        pos[p] = (k % N) - HALF;
        pos[p + 1] = Math.max(H[k], 0) + o;
        pos[p + 2] = ((k / N) | 0) - HALF;
        col[p] = c[0];
        col[p + 1] = c[1];
        col[p + 2] = c[2];
        p += 3;
      }
    };
    const LCOL: Record<number, RGB> = {
      1: [0.78, 0.66, 0.46],
      2: [0.95, 0.91, 0.8],
      3: [1, 0.92, 0.5],
    };
    for (let k = 0; k < NN; k++) {
      const r = REC[k];
      if (KIND[k] !== 3 || r < 0) continue;
      const b = Math.min(1, Math.log(ACC[k] / riverThr) / 3);
      put(k, r, 0.12, 0.12, [0.36 - 0.12 * b, 0.62 - 0.1 * b, 0.86 - 0.05 * b]);
    }
    for (const [key, l] of edges)
      put(Math.floor(key / NN), key % NN, 0.2 + l * 0.04, 0.2 + l * 0.04, LCOL[l]);
    for (const [key] of rails) put(Math.floor(key / NN), key % NN, 0.34, 0.34, [0.24, 0.19, 0.17]);
    for (const s of setts)
      if (s.lifts && !s.ruin) for (const t of s.lifts) put(s.k, t, 0.7, 0.9, [0.93, 0.95, 1]);
    this.lineGeo.setAttribute('position', new BufferAttribute(pos, 3));
    this.lineGeo.setAttribute('color', new BufferAttribute(col, 3));
    this.lineGeo.setDrawRange(0, p / 3);
  }

  private rebuildBuildings(W: World): void {
    const { lots, setts, HD } = W;
    const M4 = new Matrix4(),
      Q = new Quaternion(),
      SV = new Vector3(),
      PV = new Vector3(),
      UP = new Vector3(0, 1, 0),
      tc = new Color();
    const LP: number[] = [];
    let nr = 0;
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
      PV.set(i - HALF + (h1 - 0.5) * 0.55, HD[k] - 0.04, j - HALF + (h2 - 0.5) * 0.55);
      Q.setFromAxisAngle(UP, (h3 > 0.5 ? Math.PI / 2 : 0) + (h1 - 0.5) * 0.3);
      SV.set(sc, sc * tall, sc);
      M4.compose(PV, Q, SV);
      this.walls.setMatrixAt(n, M4);
      const wc: RGB = s.ruin
        ? [0.55, 0.53, 0.5]
        : tall > 2
          ? [0.78, 0.79, 0.8]
          : pal[0][(h2 * 3) | 0];
      this.walls.setColorAt(n, tc.setRGB(wc[0], wc[1], wc[2]));
      if (!s.ruin && h2 > 0.4) {
        const a = h3 * 6.28;
        LP.push(
          PV.x + Math.cos(a) * 0.27 * sc,
          PV.y + 0.2 * sc * tall,
          PV.z + Math.sin(a) * 0.27 * sc,
        );
      }
      if (!s.ruin && tall < 2.2) {
        PV.y += 0.4 * sc * tall;
        SV.set(sc, sc, sc);
        M4.compose(PV, Q, SV);
        this.roofs.setMatrixAt(nr, M4);
        const rc = pal[1][(h1 * 3) | 0];
        this.roofs.setColorAt(nr, tc.setRGB(rc[0], rc[1], rc[2]));
        nr++;
      }
    }
    this.walls.count = lots.count;
    this.roofs.count = nr;
    this.lightGeo.setAttribute('position', new BufferAttribute(new Float32Array(LP), 3));
    for (const m of [this.walls, this.roofs]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  private rebuildTrees(W: World): void {
    const { KIND, H, HD, FARM, BUILT, ROAD, RAIN, seed } = W;
    const M4 = new Matrix4(),
      Q = new Quaternion(),
      SV = new Vector3(),
      PV = new Vector3(),
      UP = new Vector3(0, 1, 0),
      tc = new Color();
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
      if (idx >= MAX_TREES) continue;
      const sc = 0.55 + hash(i, j, seed + 9) * 0.6;
      PV.set(
        i - HALF + (hash(i, j, seed + 6) - 0.5) * 0.8,
        HD[k] - 0.05,
        j - HALF + (hash(i, j, seed + 8) - 0.5) * 0.8,
      );
      SV.set(sc, sc * (0.8 + hash(i, j, 3) * 0.5), sc);
      Q.setFromAxisAngle(UP, hash(i, j, 4) * 6.28);
      M4.compose(PV, Q, SV);
      const v = 0.85 + hash(i, j, 11) * 0.3;
      if (con) tc.setRGB(0.17 * v, 0.37 * v, 0.24 * v);
      else tc.setRGB(0.3 * v, 0.53 * v, 0.22 * v);
      const m = con ? this.conifers : this.broadleaf;
      m.setMatrixAt(idx, M4);
      m.setColorAt(idx, tc);
    }
    this.conifers.count = Math.min(nc, MAX_TREES);
    this.broadleaf.count = Math.min(nb, MAX_TREES);
    for (const m of [this.conifers, this.broadleaf]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  /** Bring the meshes up to date with the world. Pass force to skip the tree throttle. */
  sync(W: World, now: number, force = false): void {
    const rev = W.rev,
      seen = this.seen;
    const terrain = rev.terrain !== seen.terrain,
      overlay = rev.overlay !== seen.overlay;
    if (terrain || overlay) {
      this.updateRegion(W, 0, 0, N - 1, N - 1);
      this.treesDirty = true;
    }
    if (terrain || rev.routes !== seen.routes) this.rebuildLines(W);
    if (terrain || rev.lots !== seen.lots) this.rebuildBuildings(W);
    if (this.treesDirty && (force || terrain || now - this.lastTrees > 1500)) {
      this.rebuildTrees(W);
      this.treesDirty = false;
      this.lastTrees = now;
    }
    this.seen = { ...rev };
  }

  /** Forget what was drawn, for a new world. */
  invalidate(): void {
    this.seen = { terrain: -1, overlay: -1, routes: -1, lots: -1 };
  }

  /** Sun, moon, sky and fog colors for a time of day in hours. Same keyframes as the prototype. */
  setTime(_t: number): void {}

  setSeason(): void {}

  setSky(tod: number): void {
    const U = this.U;
    const a = ((tod - 5.5) / 14) * Math.PI;
    const sun = new Vector3(Math.cos(a), Math.sin(a) * 0.9, 0.42).normalize(),
      moon = new Vector3(-Math.cos(a) * 0.6, 0.6, 0.3).normalize();
    const dayF = sstep(-0.1, 0.12, sun.y),
      gold = dayF * (1 - sstep(0.08, 0.45, sun.y));
    this.dayF = dayF;
    const hor = lerp3([0.12, 0.17, 0.3], lerp3([0.76, 0.87, 0.93], [0.98, 0.76, 0.56], gold), dayF),
      sc = lerp3([0.2, 0.24, 0.36], lerp3([0.76, 0.73, 0.66], [0.86, 0.55, 0.33], gold), dayF),
      sa = lerp3([0.19, 0.24, 0.38], lerp3([0.6, 0.68, 0.8], [0.6, 0.54, 0.6], gold), dayF),
      ga = lerp3([0.08, 0.09, 0.13], [0.36, 0.32, 0.24], dayF);
    U.sunCol.value.setRGB(sc[0], sc[1], sc[2]);
    U.skyAmb.value.setRGB(sa[0], sa[1], sa[2]);
    U.gndAmb.value.setRGB(ga[0], ga[1], ga[2]);
    U.fogCol.value.setRGB(hor[0], hor[1], hor[2]);
    U.sunDir.value.copy(dayF > 0.5 ? sun : moon);
    U.lineDim.value = 0.35 + 0.65 * dayF;
    U.lightsOn.value = 1 - sstep(0.05, 0.35, sun.y);
    this.renderer.setClearColor(new Color(hor[0], hor[1], hor[2]), 1);
  }

  /** Show the brush ring at a world position, or hide it with null. */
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

  setQuality(): void {}

  info(): string {
    return 'WebGL · debug view';
  }

  render(rig: CameraRig): void {
    this.U.fogNear.value = rig.dist + 140;
    this.U.fogFar.value = rig.dist + 1700;
    this.renderer.render(this.scene, rig.cam);
  }
}
