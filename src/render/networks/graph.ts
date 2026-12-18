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
export function routeNetwork(W: World): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = [],
    edges: Edge[] = [];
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
    const keys = [...m.keys()].sort((p, q) => p - q);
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
  return { nodes, edges };
}
