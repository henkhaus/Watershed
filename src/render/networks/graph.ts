import { KIND_LAND, KIND_RIVER, N, NN, type World } from '../../sim';
import { isChannel } from '../water/riverPaths';

/** A place where routes meet or bend. Positions are grid coordinates. */
export interface Node {
  k: number;
  x: number;
  z: number;
  /** Over a river, a lake or the sea: routes cross here on a bridge. */
  water: boolean;
  /** Highest road class at this node (1 track, 2 road, 3 highway), 0 if only rail. */
  cls: number;
}

export interface Edge {
  a: number;
  b: number;
  /** 1 track, 2 road, 3 highway, 4 rail. */
  cls: number;
  bridge: boolean;
  /** Under a hump of ground: not drawn, with a portal at each end. */
  tunnel?: boolean;
}

export const RAIL = 4;

/**
 * True where a route has to cross drawn water: the sea, a lake, or a river channel. Banks that
 * a big river widens onto carry no drawn channel, so a route there stays on the ground.
 */
export const crossesWater = (W: World, k: number): boolean =>
  W.KIND[k] === KIND_RIVER ? isChannel(W, k) : W.KIND[k] !== KIND_LAND;

/**
 * The road and rail graph, ready to draw. Each kind has its own nodes, so rails and roads that
 * share a cell stay side by side. Corners are relaxed toward their neighbors so 8-way paths
 * read as curves, never more than half a cell from the cell they belong to.
 */
export function routeNetwork(
  W: World,
  hairpins = true,
): { nodes: Node[]; edges: Edge[]; tunnelCells: Set<number> } {
  const nodes: Node[] = [],
    edges: Edge[] = [],
    tunnelCells = new Set<number>();
  const build = (m: Map<number, number>, rail: boolean) => {
    const index = new Map<number, number>(),
      first = nodes.length,
      links: number[][] = [];
    const node = (k: number): number => {
      let n = index.get(k);
      if (n === undefined) {
        n = nodes.length;
        index.set(k, n);
        nodes.push({
          k,
          x: k % N,
          z: (k / N) | 0,
          water: crossesWater(W, k),
          cls: 0,
        });
        links.push([]);
      }
      return n;
    };
    const keys = [...m.keys()].sort((p, q) => p - q),
      firstEdge = edges.length;
    for (const key of keys) {
      const a = node(Math.floor(key / NN)),
        b = node(key % NN),
        cls = rail ? RAIL : (m.get(key) as number);
      edges.push({ a, b, cls, bridge: nodes[a].water || nodes[b].water });
      links[a - first].push(b);
      links[b - first].push(a);
      if (!rail) {
        nodes[a].cls = Math.max(nodes[a].cls, cls);
        nodes[b].cls = Math.max(nodes[b].cls, cls);
      }
    }
    if (hairpins) tunnels(W, nodes, edges, links, first, firstEdge, tunnelCells);
    // Relax nodes on a simple path. Junctions and ends stay on their cells.
    const moved: [number, number][] = [];
    for (let n = first; n < nodes.length; n++) {
      const l = links[n - first],
        p = nodes[n];
      if (l.length !== 2) {
        moved.push([p.x, p.z]);
        continue;
      }
      const u = nodes[l[0]],
        v = nodes[l[1]];
      moved.push([p.x * 0.5 + (u.x + v.x) * 0.25, p.z * 0.5 + (u.z + v.z) * 0.25]);
    }
    for (let n = first; n < nodes.length; n++) {
      nodes[n].x = moved[n - first][0];
      nodes[n].z = moved[n - first][1];
    }
    // Where a railway shares cells with a road it runs beside it, a fixed step to one side of
    // its own heading. The side is carried along the line from node to node, so the track
    // does not swap sides at a bend, and it eases in and out where the shared stretch ends.
    if (rail) {
      const count = nodes.length - first,
        tx = new Float32Array(count),
        tz = new Float32Array(count),
        seen = new Uint8Array(count);
      for (let s0 = 0; s0 < count; s0++) {
        if (seen[s0]) continue;
        seen[s0] = 1;
        const stack: [number, number, number][] = [[s0, 0, 0]];
        while (stack.length) {
          const [n, px, pz] = stack.pop() as [number, number, number];
          const l = links[n],
            p = nodes[first + n];
          let dx = 0,
            dz = 0;
          if (l.length === 2) {
            dx = nodes[l[1]].x - nodes[l[0]].x;
            dz = nodes[l[1]].z - nodes[l[0]].z;
          } else if (l.length === 1) {
            dx = nodes[l[0]].x - p.x;
            dz = nodes[l[0]].z - p.z;
          }
          const len = Math.hypot(dx, dz);
          if (len < 1e-6) {
            dx = px;
            dz = pz;
          } else {
            dx /= len;
            dz /= len;
            if (dx * px + dz * pz < 0) {
              dx = -dx;
              dz = -dz;
            }
          }
          tx[n] = dx;
          tz[n] = dz;
          for (const m2 of l) {
            const q = m2 - first;
            if (seen[q]) continue;
            seen[q] = 1;
            stack.push([q, dx, dz]);
          }
        }
      }
      const SIDE = 0.34;
      const shift: [number, number][] = [];
      for (let n = 0; n < count; n++) {
        const l = links[n];
        let w = W.ROAD[nodes[first + n].k] ? 1 : 0;
        for (const m2 of l) w += W.ROAD[nodes[m2].k] ? 1 : 0;
        w /= l.length + 1;
        shift.push([-tz[n] * SIDE * w, tx[n] * SIDE * w]);
      }
      for (let n = 0; n < count; n++) {
        nodes[first + n].x += shift[n][0];
        nodes[first + n].z += shift[n][1];
      }
    }
  };
  build(W.edges, false);
  build(W.rails, true);
  // Steep road stretches are then laid out as hairpins, unless the plain graph is asked for.
  if (hairpins) switchbacks(W, nodes, edges);
  return { nodes, edges, tunnelCells };
}

/** Roads steeper than this, in height per cell, climb in hairpins. */
const STEEP = 0.55;

/**
 * Where a road climbs steeply, replace the straight stretch with hairpins that swing to either
 * side of it, so the road works its way up the slope the way a mountain road does. The sim's
 * route is unchanged: this is how the same route is laid on the ground.
 */
function switchbacks(W: World, nodes: Node[], edges: Edge[]): void {
  const count = edges.length;
  for (let q = 0; q < count; q++) {
    const e = edges[q];
    if (e.cls === RAIL || e.bridge || e.tunnel) continue;
    const A = nodes[e.a],
      B = nodes[e.b],
      dx = B.x - A.x,
      dz = B.z - A.z,
      len = Math.hypot(dx, dz);
    if (len < 0.5) continue;
    const grade = Math.abs(W.HD[A.k] - W.HD[B.k]) / len;
    if (grade < STEEP) continue;
    const turns = Math.max(2, Math.min(5, Math.round(grade * 2.2))),
      px = -dz / len,
      pz = dx / len,
      amp = 0.42,
      first = (A.k + B.k) & 1 ? 1 : -1;
    const pts: [number, number, number][] = [];
    let ok = true;
    for (let t = 0; t < turns; t++) {
      const f = (t + 0.5) / turns,
        side = t % 2 ? -first : first,
        x = A.x + dx * f + px * amp * side,
        z = A.z + dz * f + pz * amp * side,
        ci = Math.round(x),
        cj = Math.round(z);
      if (ci < 1 || cj < 1 || ci >= N - 1 || cj >= N - 1 || crossesWater(W, cj * N + ci)) {
        ok = false;
        break;
      }
      pts.push([x, z, cj * N + ci]);
    }
    if (!ok) continue;
    let prev = e.a;
    for (const [x, z, k] of pts) {
      nodes.push({ k, x, z, water: false, cls: e.cls });
      const n = nodes.length - 1;
      edges.push({ a: prev, b: n, cls: e.cls, bridge: false });
      prev = n;
    }
    // The last leg reuses the original edge, so the edge list keeps its order.
    edges[q] = { a: prev, b: e.b, cls: e.cls, bridge: false };
  }
}

/** A tunnel is cut where it saves at least this much climb, over at most this many cells. */
const TUNNEL_SAVES = 1.1;
const TUNNEL_SPAN = 8;

/**
 * Where a route climbs over a hump only to come back down to much the same level, send it
 * through instead. Works along simple stretches between junctions. The sim's route is unchanged.
 */
function tunnels(
  W: World,
  nodes: Node[],
  edges: Edge[],
  links: number[][],
  first: number,
  firstEdge: number,
  cells: Set<number>,
): void {
  const edgeOf = new Map<number, number>(),
    M = nodes.length + 1,
    key = (a: number, b: number) => Math.min(a, b) * M + Math.max(a, b);
  for (let q = firstEdge; q < edges.length; q++) edgeOf.set(key(edges[q].a, edges[q].b), q);
  const h = (n: number) => Math.max(0, W.HD[nodes[n].k]);
  const done = new Set<number>();
  for (let n = first; n < nodes.length; n++) {
    if (links[n - first].length === 2) continue;
    for (const start of links[n - first]) {
      if (done.has(key(n, start))) continue;
      // Walk the stretch from this junction or end to the next.
      const chain = [n, start];
      for (;;) {
        const c = chain[chain.length - 1],
          l = links[c - first];
        if (l.length !== 2) break;
        const nx = l[0] === chain[chain.length - 2] ? l[1] : l[0];
        if (nx === chain[0] || chain.length > 4000) break;
        chain.push(nx);
      }
      for (let q = 1; q < chain.length; q++) done.add(key(chain[q - 1], chain[q]));
      let s = 0;
      while (s < chain.length - 2) {
        let best = -1,
          gain = 0,
          peak = -Infinity;
        for (let t = s + 2; t < chain.length && t <= s + TUNNEL_SPAN; t++) {
          if (nodes[chain[t - 1]].water || nodes[chain[t]].water) break;
          peak = Math.max(peak, h(chain[t - 1]));
          const saves = peak - Math.max(h(chain[s]), h(chain[t])),
            g = saves - 0.15 * (t - s);
          if (saves >= TUNNEL_SAVES && Math.abs(h(chain[s]) - h(chain[t])) <= 1.4 && g > gain) {
            gain = g;
            best = t;
          }
        }
        if (best < 0 || nodes[chain[s]].water) {
          s++;
          continue;
        }
        for (let q = s; q < best; q++) {
          const e = edgeOf.get(key(chain[q], chain[q + 1]));
          if (e !== undefined) edges[e].tunnel = true;
          if (q > s) cells.add(nodes[chain[q]].k);
        }
        s = best;
      }
    }
  }
}
