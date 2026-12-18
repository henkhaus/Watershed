import { BufferGeometry, Group, Mesh } from 'three/webgpu';
import { HALF, KIND_LAKE, KIND_SEA, N, type World } from '../../sim';
import { MeshBuilder, type V3, paint, paintedMaterial } from '../meshBuilder';
import { type Edge, RAIL, routeNetwork } from './graph';

interface Style {
  width: number;
  surface: V3;
  bank: V3 | null;
  lift: number;
}
const STYLES: Record<number, Style> = {
  1: { width: 0.1, surface: paint('#b39566'), bank: null, lift: 0.03 },
  2: { width: 0.17, surface: paint('#d6ccb4'), bank: paint('#9a8a68'), lift: 0.04 },
  3: { width: 0.22, surface: paint('#9c9b9a'), bank: paint('#8a8272'), lift: 0.05 },
  [RAIL]: { width: 0.2, surface: paint('#8c8377'), bank: paint('#7a7166'), lift: 0.05 },
};
const LINE = paint('#ece3c4'),
  SLEEPER = paint('#4a3a2e'),
  STEEL = paint('#3a3a40'),
  DECK = paint('#b5ab9a'),
  GIRDER = paint('#5d5f66'),
  TIMBER = paint('#7d6248'),
  TOWER = paint('#6a6f78'),
  CABLE = paint('#30343a'),
  CHAIR = paint('#c9433a'),
  HUT = paint('#5a4334'),
  HUT_ROOF = paint('#34343a');
const PORTAL = paint('#a39b8c'),
  MOUTH = paint('#1c1b1f');
const UP: V3 = [0, 1, 0];

/**
 * Roads, highways, rails, bridges and ski lifts as real geometry. Routes sit on the higher
 * side of sloping ground with banks down to the terrain, and cross water on level decks.
 */
export class Networks {
  readonly group = new Group();
  private readonly routes: Mesh;
  private readonly lifts: Mesh;
  /** Sleepers and center lines. Off on the low preset. */
  private detail = true;
  private last: World | null = null;
  /** Cells whose road runs through a tunnel. The terrain leaves its road tint off there. */
  tunnelCells = new Set<number>();

  constructor(private readonly ground: (gx: number, gz: number) => number) {
    const make = () => {
      const m = new Mesh(new BufferGeometry(), paintedMaterial());
      m.frustumCulled = false;
      m.receiveShadow = true;
      m.visible = false;
      this.group.add(m);
      return m;
    };
    this.routes = make();
    this.lifts = make();
    this.lifts.castShadow = true;
  }

  private swap(mesh: Mesh, b: MeshBuilder): void {
    mesh.geometry.dispose();
    mesh.geometry = b.geometry('color');
    mesh.visible = b.triangles > 0;
  }

  /** Turn the small parts on or off, and redraw if that changed. */
  setDetail(on: boolean): void {
    if (on === this.detail) return;
    this.detail = on;
    if (this.last) this.updateRoutes(this.last);
  }

  /** Rebuild roads and rails from the route graph. */
  updateRoutes(W: World): void {
    this.last = W;
    const { nodes, edges, tunnelCells } = routeNetwork(W),
      b = new MeshBuilder(),
      g = this.ground;
    // Height of a route of this width at a point: the highest ground under it.
    const bed = (x: number, z: number, w: number) =>
      Math.max(g(x, z), g(x + w, z), g(x - w, z), g(x, z + w), g(x, z - w));
    const links: number[][] = nodes.map(() => []);
    for (const e of edges) {
      links[e.a].push(e.b);
      links[e.b].push(e.a);
    }
    const y = new Float32Array(nodes.length).fill(NaN);
    nodes.forEach((n, i) => {
      if (!n.water) y[i] = bed(n.x, n.z, 0.1);
    });
    // Bridge nodes take the level of the banks they join, and stay clear of the water.
    for (let pass = 0; pass < 8; pass++)
      nodes.forEach((n, i) => {
        if (!n.water) return;
        let s = 0,
          c = 0;
        for (const l of links[i])
          if (!Number.isNaN(y[l]) && (pass > 0 || !nodes[l].water)) {
            s += y[l];
            c++;
          }
        if (c) y[i] = s / c;
      });
    nodes.forEach((n, i) => {
      if (!n.water) return;
      const kind = W.KIND[n.k],
        level = kind === KIND_SEA ? 0 : kind === KIND_LAKE ? W.WL[n.k] : g(n.x, n.z) + 0.1;
      // Level with the banks where they are high enough, and always clear of the water.
      y[i] = Math.max(Number.isNaN(y[i]) ? level : y[i] + 0.03, level + 0.14);
    });

    this.tunnelCells = tunnelCells;
    const inTunnel = new Uint8Array(nodes.length),
      inOpen = new Uint8Array(nodes.length);
    for (const e of edges) {
      const mark = e.tunnel ? inTunnel : inOpen;
      mark[e.a] = mark[e.b] = 1;
    }
    for (const e of edges) {
      if (!e.tunnel) {
        this.edge(b, W, e, nodes[e.a], nodes[e.b], y[e.a], y[e.b], bed);
        continue;
      }
      // A portal where the tunnel meets open road: a stone frame set back into the slope with
      // a dark mouth, facing out along the route.
      for (const [at, to] of [
        [e.a, e.b],
        [e.b, e.a],
      ]) {
        if (!inOpen[at]) continue;
        const A = nodes[at],
          B = nodes[to],
          len = Math.hypot(B.x - A.x, B.z - A.z) || 1,
          ux = (B.x - A.x) / len,
          uz = (B.z - A.z) / len,
          w = STYLES[e.cls].width,
          base = y[at] + STYLES[e.cls].lift;
        const p = (d: number, up: number): V3 => [
          A.x - HALF + ux * d,
          base + up,
          A.z - HALF + uz * d,
        ];
        b.beam(p(0.04, 0.16), p(0.6, 0.16), w + 0.16, 0.36, PORTAL);
        b.beam(p(0.02, 0.11), p(0.3, 0.11), w + 0.02, 0.24, MOUTH);
      }
    }
    // A pad at every land node closes the gaps where ribbons meet at an angle.
    nodes.forEach((n, i) => {
      if (n.water || !n.cls || (inTunnel[i] && !inOpen[i])) return;
      const st = STYLES[n.cls],
        r = st.width / 2,
        c: V3 = [n.x - HALF, y[i] + st.lift, n.z - HALF];
      for (let s = 0; s < 8; s++) {
        const a0 = (s / 8) * 6.2832,
          a1 = ((s + 1) / 8) * 6.2832;
        b.tri(
          c,
          [c[0] + Math.cos(a0) * r, c[1], c[2] + Math.sin(a0) * r],
          [c[0] + Math.cos(a1) * r, c[1], c[2] + Math.sin(a1) * r],
          UP,
          st.surface,
        );
      }
    });
    this.swap(this.routes, b);
  }

  private edge(
    b: MeshBuilder,
    W: World,
    e: Edge,
    A: { x: number; z: number; water: boolean },
    B: { x: number; z: number; water: boolean },
    ya: number,
    yb: number,
    bed: (x: number, z: number, w: number) => number,
  ): void {
    const st = STYLES[e.cls],
      hw = st.width / 2,
      dx = B.x - A.x,
      dz = B.z - A.z,
      len = Math.hypot(dx, dz) || 1,
      // Unit vector across the route.
      px = -dz / len,
      pz = dx / len,
      rail = e.cls === RAIL;
    // Points along the edge. Bridges run straight between their ends, the rest follow the land.
    const STEPS = e.bridge ? 1 : 3,
      pts: V3[] = [];
    for (let s = 0; s <= STEPS; s++) {
      const t = s / STEPS,
        x = A.x + dx * t,
        z = A.z + dz * t,
        yy = s === 0 ? ya : s === STEPS ? yb : bed(x, z, hw);
      pts.push([x - HALF, yy + st.lift, z - HALF]);
    }
    const off = (p: V3, s: number, dy = 0): V3 => [p[0] + px * s, p[1] + dy, p[2] + pz * s];
    for (let s = 0; s < STEPS; s++) {
      const p = pts[s],
        q = pts[s + 1];
      b.quad(off(p, -hw), off(p, hw), off(q, hw), off(q, -hw), UP, st.surface);
      if (e.bridge) {
        // Deck, parapets and a pier under each end that stands in water.
        // Stone for roads, steel for rail, and plain timber where a dirt track crosses.
        const girder = rail ? GIRDER : e.cls === 1 ? TIMBER : DECK;
        b.beam(off(p, 0, -0.035), off(q, 0, -0.035), st.width + 0.05, 0.06, girder, false);
        for (const side of [-1, 1])
          b.beam(
            off(p, side * (hw + 0.015), 0.03),
            off(q, side * (hw + 0.015), 0.03),
            0.02,
            0.06,
            girder,
          );
        for (const [n, at] of [
          [A, p],
          [B, q],
        ] as const)
          if (n.water) b.beam(off(at, 0, -0.06), off(at, 0, -0.9), 0.09, 0.09, girder, false);
      } else if (st.bank) {
        for (const side of [-1, 1])
          b.quad(
            off(p, side * hw),
            off(q, side * hw),
            off(q, side * (hw + 0.08), -0.18),
            off(p, side * (hw + 0.08), -0.18),
            [px * side * 0.6, 0.8, pz * side * 0.6],
            st.bank,
          );
      }
      if (this.detail && e.cls === 3 && s % 2 === 0)
        b.quad(
          off(p, -0.012, 0.006),
          off(p, 0.012, 0.006),
          off(q, 0.012, 0.006),
          off(q, -0.012, 0.006),
          UP,
          LINE,
        );
      if (rail) {
        for (const side of [-1, 1])
          b.quad(
            off(p, side * 0.05 - 0.009, 0.022),
            off(p, side * 0.05 + 0.009, 0.022),
            off(q, side * 0.05 + 0.009, 0.022),
            off(q, side * 0.05 - 0.009, 0.022),
            UP,
            STEEL,
          );
        const seg = Math.hypot(q[0] - p[0], q[2] - p[2]),
          count = this.detail ? Math.max(1, Math.round(seg / 0.11)) : 0;
        for (let c = 0; c < count; c++) {
          const t = (c + 0.5) / count,
            m: V3 = [
              p[0] + (q[0] - p[0]) * t,
              p[1] + (q[1] - p[1]) * t + 0.012,
              p[2] + (q[2] - p[2]) * t,
            ],
            ax = (dx / len) * 0.018,
            az = (dz / len) * 0.018;
          b.quad(
            [m[0] - px * 0.075 - ax, m[1], m[2] - pz * 0.075 - az],
            [m[0] + px * 0.075 - ax, m[1], m[2] + pz * 0.075 - az],
            [m[0] + px * 0.075 + ax, m[1], m[2] + pz * 0.075 + az],
            [m[0] - px * 0.075 + ax, m[1], m[2] - pz * 0.075 + az],
            UP,
            SLEEPER,
          );
        }
      }
    }
    void W;
  }

  /** Rebuild ski lifts: a hut at each end, towers up the slope, a cable and chairs. */
  updateLifts(W: World): void {
    const b = new MeshBuilder(),
      g = this.ground;
    for (const s of W.setts) {
      if (!s.lifts || s.ruin) continue;
      for (const top of s.lifts) {
        const x0 = s.i,
          z0 = s.j,
          x1 = top % N,
          z1 = (top / N) | 0,
          len = Math.hypot(x1 - x0, z1 - z0);
        if (len < 0.5) continue;
        const towers = Math.max(2, Math.round(len / 1.1) + 1),
          tops: V3[] = [];
        for (let t = 0; t < towers; t++) {
          const f = t / (towers - 1),
            x = x0 + (x1 - x0) * f,
            z = z0 + (z1 - z0) * f,
            y = g(x, z),
            head: V3 = [x - HALF, y + 0.46, z - HALF];
          b.beam([x - HALF, y - 0.05, z - HALF], head, 0.035, 0.035, TOWER);
          // Cross arm, square to the line.
          const ax = (-(z1 - z0) / len) * 0.07,
            az = ((x1 - x0) / len) * 0.07;
          b.beam(
            [head[0] - ax, head[1], head[2] - az],
            [head[0] + ax, head[1], head[2] + az],
            0.025,
            0.025,
            TOWER,
          );
          tops.push(head);
          if (t === 0 || t === towers - 1) {
            b.box(
              head[0] - 0.11,
              head[0] + 0.11,
              y - 0.05,
              y + 0.16,
              head[2] - 0.11,
              head[2] + 0.11,
              HUT,
              { top: false },
            );
            b.box(
              head[0] - 0.13,
              head[0] + 0.13,
              y + 0.16,
              y + 0.2,
              head[2] - 0.13,
              head[2] + 0.13,
              HUT_ROOF,
            );
          }
        }
        for (let t = 0; t < tops.length - 1; t++) {
          const p = tops[t],
            q = tops[t + 1];
          b.beam(p, q, 0.012, 0.012, CABLE, false);
          const span = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]),
            chairs = Math.max(1, Math.round(span / 0.4));
          for (let c = 0; c < chairs; c++) {
            const f = (c + 0.5) / chairs,
              m: V3 = [
                p[0] + (q[0] - p[0]) * f,
                p[1] + (q[1] - p[1]) * f,
                p[2] + (q[2] - p[2]) * f,
              ];
            b.beam(m, [m[0], m[1] - 0.09, m[2]], 0.008, 0.008, CABLE, false);
            b.box(
              m[0] - 0.025,
              m[0] + 0.025,
              m[1] - 0.12,
              m[1] - 0.09,
              m[2] - 0.025,
              m[2] + 0.025,
              CHAIR,
              { bottom: true },
            );
          }
        }
      }
    }
    this.swap(this.lifts, b);
  }
}
