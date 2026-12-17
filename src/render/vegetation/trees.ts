import {
  Color,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicNodeMaterial,
  MeshLambertNodeMaterial,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from 'three/webgpu';
import * as TSL from 'three/tsl';
import { HALF, type World } from '../../sim';
import type { Quality } from '../quality';
import {
  BROADLEAF,
  CONIFER,
  SPECIES_COUNT,
  TILE,
  TILES,
  type TreeSpot,
  tileTrees,
  tileUse,
  treeCapacity,
} from './placement';
import { treeShapes } from './shapes';

// Nodes are typed loosely here for the same reason as in the terrain material.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;
const {
  attribute,
  color,
  dot,
  float,
  mix,
  normalGeometry,
  positionGeometry,
  positionLocal,
  sin,
  smoothstep,
  uniform,
  vec2,
  vec3,
} = TSL as unknown as Record<string, Node>;

export type Season = 'summer' | 'autumn' | 'winter';
type RGB = [number, number, number];
const hex = (h: string): RGB => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const lerp = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
/** Pick along a list of colors with t from 0 to 1. */
const ramp = (cols: RGB[], t: number): RGB => {
  const x = Math.min(0.9999, Math.max(0, t)) * (cols.length - 1),
    i = Math.floor(x);
  return lerp(cols[i], cols[i + 1], x - i);
};

// Crown colors, sRGB. Anchored on the art direction's forest ramps, a little lighter so
// crowns stand out from the forest floor.
const LEAF = [hex('#2f6f34'), hex('#479540'), hex('#6fae4a')];
const LEAF_AUTUMN = [hex('#8f9a3c'), hex('#d9a441'), hex('#cf7a2f'), hex('#b4472e')];
const LEAF_BARE = [hex('#6b5443'), hex('#8a6d55')];
const NEEDLE = [hex('#1f4a35'), hex('#2f6a46'), hex('#4c8061')];
const SCRUB = [hex('#5f7a46'), hex('#7d8a4a'), hex('#98a05c')];
const SCRUB_AUTUMN = [hex('#7d7440'), hex('#9a8444'), hex('#a8884e')];

/** Crown color for one tree, sRGB. */
export function crownColor(species: number, vary: number, season: Season): RGB {
  // A second, independent-looking number from the same variety value.
  const v2 = (vary * 7.13) % 1;
  let c: RGB;
  if (species === BROADLEAF)
    c =
      season === 'autumn'
        ? ramp(LEAF_AUTUMN, v2)
        : season === 'winter'
          ? ramp(LEAF_BARE, v2)
          : ramp(LEAF, vary);
  else if (species === CONIFER) c = ramp(NEEDLE, vary);
  else c = ramp(season === 'summer' ? SCRUB : SCRUB_AUTUMN, vary);
  const b = 0.92 + v2 * 0.16;
  return [c[0] * b, c[1] * b, c[2] * b];
}

const TRUNK = ['#6b4f3a', '#4f3b2c', '#5d4c38'];

interface Slot {
  near: InstancedMesh;
  far: InstancedMesh;
  /** The simple shape again, drawn only into the shadow passes while the full shape shows. */
  shade: InstancedMesh;
  cap: number;
}

/**
 * Wind: a slow wave that travels across the land plus a quicker flutter. `p` is the position
 * after instancing, `h` the height above the plant's foot in its own units.
 */
export function sway(p: Node, h: Node, time: Node, amount: Node): Node {
  const wave = sin(time.mul(1.25).add(dot(p.xz, vec2(0.33, 0.21))));
  const flutter = sin(time.mul(3.1).add(p.x.mul(1.3)).add(p.z.mul(0.9)));
  const push = wave.mul(0.045).add(flutter.mul(0.012)).mul(h.mul(h)).mul(amount);
  return p.add(vec3(push, 0, push.mul(0.55)));
}

/**
 * All trees and shrubs. The map is cut into tiles. Each tile holds its trees as a full shape
 * and as a simple one, and shows whichever suits its distance from the camera. Tiles are
 * rebuilt only when their land changed.
 */
export class Trees {
  readonly group = new Group();
  readonly time = uniform(0);
  readonly windOn = uniform(1);
  readonly snow = uniform(0);
  private readonly shapes = treeShapes();
  private readonly materials: MeshLambertNodeMaterial[] = [];
  private readonly shadeMaterials: MeshBasicNodeMaterial[] = [];
  private readonly slots: (Slot | null)[] = new Array(TILES * TILES * SPECIES_COUNT).fill(null);
  private readonly centers: Vector3[] = [];
  private use: Int32Array | null = null;
  private keep = 1;
  private season: Season = 'summer';
  private q: Quality;
  /** Trees drawn after the last update, for the readout and tests. */
  count = 0;

  constructor(
    q: Quality,
    private readonly ground: (gx: number, gz: number) => number,
  ) {
    this.q = q;
    for (let sp = 0; sp < SPECIES_COUNT; sp++) {
      this.materials.push(this.material(sp));
      // Writes nothing to the picture. It only gives the shadow passes a shape that sways.
      const shade = new MeshBasicNodeMaterial({ side: DoubleSide });
      shade.positionNode = sway(positionLocal, positionGeometry.y, this.time, this.windOn);
      shade.colorWrite = false;
      shade.depthWrite = false;
      this.shadeMaterials.push(shade);
    }
    for (let t = 0; t < TILES * TILES; t++)
      this.centers.push(
        new Vector3(((t % TILES) + 0.5) * TILE - HALF, 0, (((t / TILES) | 0) + 0.5) * TILE - HALF),
      );
  }

  private material(species: number): MeshLambertNodeMaterial {
    const mat = new MeshLambertNodeMaterial({ side: DoubleSide });
    const crown = attribute('crown', 'float');
    const tint = attribute('tint', 'vec3');
    const y = positionGeometry.y;
    // Darker under the crown, lighter on top: a cheap stand-in for light caught in leaves.
    const top = species === 2 ? 0.34 : 1.3;
    const shade = mix(float(0.7), float(1.14), smoothstep(top * 0.25, top, y));
    // Snow settles on what faces up. Bare broadleaf crowns hold less of it.
    const settle = smoothstep(0.15, 0.75, normalGeometry.y).mul(this.snow);
    const leaf = mix(tint.mul(shade), vec3(0.93, 0.95, 1), settle.mul(species === 0 ? 0.5 : 0.85));
    mat.colorNode = mix(color(TRUNK[species]), leaf, crown);
    mat.positionNode = sway(positionLocal, y, this.time, this.windOn);
    return mat;
  }

  setQuality(q: Quality): void {
    this.q = q;
    this.windOn.value = q.wind ? 1 : 0;
    for (const s of this.slots) if (s) s.far.castShadow = q.treeShadows;
  }

  setSeason(season: Season): void {
    this.season = season;
    this.snow.value = season === 'winter' ? 1 : 0;
  }

  /**
   * Bring the trees up to date. With `all` every tile is rebuilt (new terrain, preset or
   * season). Otherwise only tiles whose farms, lots or roads changed.
   */
  update(W: World, all: boolean): void {
    const use = tileUse(W);
    if (all || !this.use) {
      // Thin evenly when the world could hold more trees than the preset allows.
      const cap = treeCapacity(W);
      this.keep = cap > this.q.maxTrees ? this.q.maxTrees / cap : 1;
    }
    for (let t = 0; t < TILES * TILES; t++)
      if (all || !this.use || use[t] !== this.use[t]) this.buildTile(W, t);
    this.use = use;
    let n = 0;
    for (const s of this.slots) if (s) n += s.near.count;
    this.count = n;
  }

  private buildTile(W: World, tile: number): void {
    const spots = tileTrees(W, tile, this.keep);
    const bySpecies: TreeSpot[][] = [[], [], []];
    for (const s of spots) bySpecies[s.species].push(s);
    const M = new Matrix4(),
      Q = new Quaternion(),
      S = new Vector3(),
      P = new Vector3(),
      UP = new Vector3(0, 1, 0),
      tc = new Color();
    let ySum = 0;
    for (let sp = 0; sp < SPECIES_COUNT; sp++) {
      const list = bySpecies[sp],
        idx = tile * SPECIES_COUNT + sp;
      let slot = this.slots[idx];
      if (!list.length) {
        if (slot) slot.near.count = slot.far.count = slot.shade.count = 0;
        continue;
      }
      if (!slot || slot.cap < list.length) {
        if (slot) this.drop(slot);
        slot = this.slots[idx] = this.makeSlot(sp, Math.ceil(list.length * 1.3) + 16);
      }
      const tint = slot.near.geometry.attributes.tint as InstancedBufferAttribute,
        arr = tint.array as Float32Array;
      list.forEach((s, n) => {
        const y = this.ground(s.gx, s.gz);
        ySum += y / spots.length;
        P.set(s.gx - HALF, y - 0.04 * s.size, s.gz - HALF);
        Q.setFromAxisAngle(UP, s.vary * 6.283);
        // Some stand tall and narrow, some low and wide.
        const tall = 0.85 + ((s.vary * 3.7) % 1) * 0.4;
        S.set(s.size, s.size * tall, s.size);
        M.compose(P, Q, S);
        slot!.near.setMatrixAt(n, M);
        const c = crownColor(sp, s.vary, this.season);
        tc.setRGB(c[0], c[1], c[2], SRGBColorSpace);
        arr[n * 3] = tc.r;
        arr[n * 3 + 1] = tc.g;
        arr[n * 3 + 2] = tc.b;
      });
      slot.near.count = slot.far.count = slot.shade.count = list.length;
      slot.near.instanceMatrix.needsUpdate = true;
      tint.needsUpdate = true;
      (slot.far.geometry.attributes.tint as InstancedBufferAttribute).needsUpdate = true;
      slot.near.computeBoundingSphere();
      slot.far.boundingSphere = slot.shade.boundingSphere = slot.near.boundingSphere;
    }
    if (spots.length) this.centers[tile].y = ySum;
  }

  private makeSlot(species: number, cap: number): Slot {
    const tint = new Float32Array(cap * 3);
    const make = (far: boolean): InstancedMesh => {
      const geo = (far ? this.shapes[species].far : this.shapes[species].near).clone();
      geo.setAttribute('tint', new InstancedBufferAttribute(tint, 3));
      const m = new InstancedMesh(geo, this.materials[species], cap);
      m.count = 0;
      // The full shape never casts. Its shadow comes from the simple shape, which is a
      // fraction of the triangles and is drawn once per shadow cascade.
      m.castShadow = far && this.q.treeShadows;
      m.receiveShadow = true;
      this.group.add(m);
      return m;
    };
    const near = make(false),
      far = make(true);
    // Both shapes stand in the same places.
    far.instanceMatrix = near.instanceMatrix;
    const shade = new InstancedMesh(far.geometry, this.shadeMaterials[species], cap);
    shade.instanceMatrix = near.instanceMatrix;
    shade.count = 0;
    shade.castShadow = true;
    shade.visible = false;
    this.group.add(shade);
    return { near, far, shade, cap };
  }

  private drop(slot: Slot): void {
    for (const m of [slot.near, slot.far]) {
      this.group.remove(m);
      m.geometry.dispose();
    }
    this.group.remove(slot.shade);
    slot.near.dispose();
  }

  /** Choose the full or simple shape for each tile by its distance from the camera. */
  frame(camera: Vector3): void {
    const reach = this.q.treeDetailDist,
      // Half the diagonal of a tile, so a tile switches as its nearest corner comes in range.
      pad = TILE * 0.71;
    for (let t = 0; t < TILES * TILES; t++) {
      const near = reach > 0 && camera.distanceTo(this.centers[t]) < reach + pad;
      for (let sp = 0; sp < SPECIES_COUNT; sp++) {
        const s = this.slots[t * SPECIES_COUNT + sp];
        if (!s) continue;
        s.near.visible = near && s.near.count > 0;
        s.far.visible = !near && s.far.count > 0;
        s.shade.visible = s.near.visible && this.q.treeShadows;
      }
    }
  }
}
