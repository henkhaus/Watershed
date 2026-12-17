import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  InstancedMesh,
  LineBasicNodeMaterial,
  LineLoop,
  LineSegments,
  Matrix4,
  MeshBasicNodeMaterial,
  MeshLambertNodeMaterial,
  Quaternion,
  SRGBColorSpace,
  type Scene,
  Vector3,
} from 'three/webgpu';
import { color, uniform, vertexColor } from 'three/tsl';
import { HALF, MAX_BUILDINGS, N, NN, type World, hash } from '../sim';
import { hAt } from './camera';
import { type RGB, TOWN_PALETTES } from './palette';
import type { Quality } from './quality';
import type { Fields } from './terrain/fields';
import { displayHeight } from './terrain/heightField';

const MAX_LIGHTS = 12000;

/**
 * Everything that is not terrain or sky, carried over from the M0 debug view and lit by the new
 * lights: routes as lines, box buildings with window
 * lights and the brush ring. Towns become real in M4.
 */
export class Props {
  readonly lineDim = uniform(1);
  readonly lightsOn = uniform(0);
  private readonly lineGeo = new BufferGeometry();
  private readonly ringGeo = new BufferGeometry();
  private readonly ring: LineLoop;
  private readonly lines: LineSegments;
  private readonly walls: InstancedMesh;
  private readonly roofs: InstancedMesh;
  private readonly lamps: InstancedMesh;
  private detailOn = true;

  constructor(
    scene: Scene,
    private readonly fields: Fields,
    q: Quality,
  ) {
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
    this.detailOn = q.detail;
  }

  /** Ground height under a grid position, matching the displayed terrain. */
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

  updateLines(W: World): void {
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
