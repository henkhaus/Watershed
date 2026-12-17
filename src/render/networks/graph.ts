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
    // Rails run a little to one side so they do not sit on top of a road in the same cell.
    if (rail)
      for (let n = first; n < nodes.length; n++)
        if (W.ROAD[nodes[n].k]) {
          nodes[n].x += 0.2;
          nodes[n].z += 0.2;
        }
  };
  build(W.edges, false);
  build(W.rails, true);
  return { nodes, edges };
}
