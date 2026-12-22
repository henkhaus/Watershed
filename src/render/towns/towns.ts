import {
  BufferGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertNodeMaterial,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import * as TSL from 'three/tsl';
import { HALF, MAX_BUILDINGS, type World } from '../../sim';
import { MeshBuilder, type V3, paint, paintedMaterial } from '../meshBuilder';
import { type Building, type Pier, SHAPES, type Shape, layoutTowns } from './layout';
import { buildingShapes } from './shapes';

// Nodes are typed loosely here for the same reason as in the terrain material.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;
const {
  attribute,
  color,
  dot,
  float,
  fract,
  mix,
  normalGeometry,
  sin,
  smoothstep,
  step,
  uniform,
  vec2,
  vec3,
} = TSL as unknown as Record<string, Node>;

const CAPS: Record<Shape, number> = {
  gable: MAX_BUILDINGS,
  gableChimney: MAX_BUILDINGS,
  hip: MAX_BUILDINGS,
  hipChimney: MAX_BUILDINGS,
  block: 8000,
  tower: 4000,
  ruin: 8000,
  church: 512,
  headframe: 512,
  market: 512,
};
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/**
 * Buildings, landmarks and piers. One instanced mesh per unit shape, stretched per building.
 * Walls and roofs take per-building colors, and windows light up at dusk.
 */
export class Towns {
  readonly group = new Group();
  readonly lightsOn = uniform(0);
  readonly snow = uniform(0);
  private readonly meshes = {} as Record<Shape, InstancedMesh>;
  private readonly piers: Mesh;
  /** Buildings drawn after the last update. */
  count = 0;

  constructor(private readonly ground: (gx: number, gz: number) => number) {
    const mat = this.material(),
      shapes = buildingShapes();
    for (const name of SHAPES) {
      const geo = shapes[name],
        cap = CAPS[name];
      geo.setAttribute('wallTint', new InstancedBufferAttribute(new Float32Array(cap * 3), 3));
      geo.setAttribute('roofTint', new InstancedBufferAttribute(new Float32Array(cap * 3), 3));
      geo.setAttribute('lit', new InstancedBufferAttribute(new Float32Array(cap), 1));
      const m = new InstancedMesh(geo, mat, cap);
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = true;
      m.receiveShadow = true;
      this.meshes[name] = m;
      this.group.add(m);
    }
    this.piers = new Mesh(new BufferGeometry(), paintedMaterial());
    this.piers.castShadow = this.piers.receiveShadow = true;
    this.piers.frustumCulled = false;
    this.piers.visible = false;
    this.group.add(this.piers);
  }

  private material(): MeshLambertNodeMaterial {
    const mat = new MeshLambertNodeMaterial();
    const pw = attribute('pw', 'vec3'),
      p = pw.x,
      win = pw.y,
      lit = attribute('lit', 'float');
    const is = (n: number): Node => step(n - 0.5, p).mul(step(p, n + 0.5));
    // Snow lies on roofs in winter, thickest where they face up.
    const roof = mix(
      attribute('roofTint', 'vec3'),
      vec3(0.93, 0.95, 1),
      this.snow.mul(smoothstep(0.3, 0.9, normalGeometry.y)).mul(0.85),
    );
    let c: Node = attribute('wallTint', 'vec3');
    c = mix(c, roof, is(1));
    c = mix(c, color('#a59c8e'), is(2));
    c = mix(c, color('#2c3a4a'), is(3));
    c = mix(c, color('#5a4030'), is(4));
    c = mix(c, color('#4a4d52'), is(5));
    mat.colorNode = c;
    // Each window decides for itself, from its own number and the building's.
    const roll = fract(sin(dot(vec2(win, lit.mul(97)), vec2(12.9898, 78.233))).mul(43758.5453));
    const on = step(0.42, roll).mul(is(3)).mul(step(0, lit));
    // Walls and roofs keep a little warm street light at night, so towns do not turn to black.
    mat.emissiveNode = color('#ffbf66')
      .mul(on)
      .mul(mix(float(1.6), float(2.6), fract(roll.mul(7.7))))
      .add(
        c
          .mul(color('#ffd9a8'))
          .mul(float(1).sub(is(3)))
          .mul(0.07),
      )
      .mul(this.lightsOn);
    return mat;
  }

  /** Whether buildings cast shadows. They always receive them. */
  setShadows(on: boolean): void {
    for (const name of SHAPES) this.meshes[name].castShadow = on;
    this.piers.castShadow = on;
  }

  setSeason(winter: boolean): void {
    this.snow.value = winter ? 1 : 0;
  }

  /** Lay the towns out again from the world and refill every mesh. */
  update(W: World): void {
    const { buildings, piers } = layoutTowns(W);
    const counts = {} as Record<Shape, number>;
    for (const name of SHAPES) counts[name] = 0;
    const M = new Matrix4(),
      Q = new Quaternion(),
      S = new Vector3(),
      P = new Vector3(),
      UP = new Vector3(0, 1, 0);
    for (const lot of buildings) {
      const b = this.ashore(lot);
      if (!b) continue;
      const mesh = this.meshes[b.shape],
        n = counts[b.shape];
      if (n >= CAPS[b.shape]) continue;
      counts[b.shape] = n + 1;
      this.place(b, P, Q, S, UP);
      mesh.setMatrixAt(n, M.compose(P, Q, S));
      const a = mesh.geometry.attributes;
      (a.wallTint.array as Float32Array).set(b.wall.map(lin), n * 3);
      (a.roofTint.array as Float32Array).set(b.roof.map(lin), n * 3);
      (a.lit.array as Float32Array)[n] = b.seed;
    }
    let total = 0;
    for (const name of SHAPES) {
      const mesh = this.meshes[name];
      mesh.count = counts[name];
      mesh.visible = counts[name] > 0;
      total += counts[name];
      mesh.instanceMatrix.needsUpdate = true;
      for (const key of ['wallTint', 'roofTint', 'lit'])
        (mesh.geometry.attributes[key] as InstancedBufferAttribute).needsUpdate = true;
    }
    this.count = total;
    this.buildPiers(piers);
  }

  /**
   * The drawn shoreline is smoother than the sim's cells, so a lot at the water's edge can end
   * up in the shallows. Move such a building to the nearest dry spot, or leave it out.
   */
  private ashore(b: Building): Building | null {
    const DRY = 0.08;
    if (this.ground(b.gx, b.gz) >= DRY) return b;
    for (const r of [0.4, 0.8, 1.2])
      for (let n = 0; n < 8; n++) {
        const gx = b.gx + Math.cos(n * 0.7854) * r,
          gz = b.gz + Math.sin(n * 0.7854) * r;
        if (this.ground(gx, gz) >= DRY + 0.04) return { ...b, gx, gz };
      }
    return null;
  }

  /** Stand a building on the highest ground under its footprint, sunk a little so it never floats. */
  private place(b: Building, P: Vector3, Q: Quaternion, S: Vector3, UP: Vector3): void {
    const cs = Math.cos(b.rot),
      sn = Math.sin(b.rot);
    let lo = Infinity,
      hi = -Infinity;
    for (const [u, v] of [
      [0, 0],
      [0.5, 0.5],
      [-0.5, 0.5],
      [0.5, -0.5],
      [-0.5, -0.5],
    ]) {
      const x = u * b.sx,
        z = v * b.sz,
        y = this.ground(b.gx + x * cs + z * sn, b.gz - x * sn + z * cs);
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
    }
    // Stand on the low corner and grow the walls a little, so the uphill side is not buried.
    // On steep ground the growth is capped and the building digs into the slope instead.
    const rise = Math.min(hi - lo, 0.22);
    P.set(b.gx - HALF, Math.max(lo, hi - 0.3) - 0.02, b.gz - HALF);
    Q.setFromAxisAngle(UP, b.rot);
    S.set(b.sx, b.sy + rise * 0.5, b.sz);
  }

  private buildPiers(piers: Pier[]): void {
    const b = new MeshBuilder(),
      plank = paint('#8a6a4a'),
      post = paint('#5a4636'),
      hull = paint('#f1ece0'),
      trim = paint('#b4553b');
    for (const p of piers) {
      const y = p.level + 0.1,
        len = Math.hypot(p.x1 - p.x0, p.z1 - p.z0),
        dx = (p.x1 - p.x0) / len,
        dz = (p.z1 - p.z0) / len;
      // Start where the drawn shore meets the water, which can lie a little beyond the sim's.
      let t0 = 0;
      while (t0 < 3 && this.ground(p.x0 + dx * t0, p.z0 + dz * t0) > p.level - 0.02) t0 += 0.1;
      // No water within reach as drawn: leave the pier out.
      if (t0 >= 3) continue;
      // Then back up onto dry ground, so the pier always starts from the shore.
      t0 -= 0.1;
      while (t0 > -2 && this.ground(p.x0 + dx * t0, p.z0 + dz * t0) < p.level + 0.04) t0 -= 0.1;
      t0 -= 0.1;
      const a: V3 = [p.x0 + dx * t0 - HALF, y, p.z0 + dz * t0 - HALF],
        e: V3 = [a[0] + dx * len, y, a[2] + dz * len];
      b.beam(a, e, 0.14, 0.03, plank);
      // Posts in pairs down to the bed.
      for (let t = 0.25; t < len; t += 0.4)
        for (const s of [-1, 1]) {
          const x = a[0] + dx * t - dz * s * 0.06,
            z = a[2] + dz * t + dx * s * 0.06;
          b.beam([x, y + 0.03, z], [x, p.level - 0.5, z], 0.03, 0.03, post);
        }
      // Boats tied up alongside, alternating sides.
      for (let n = 0; n < p.boats; n++) {
        const t = len * (0.45 + 0.22 * n),
          s = n % 2 ? -1 : 1,
          x = a[0] + dx * t - dz * s * 0.17,
          z = a[2] + dz * t + dx * s * 0.17,
          h: V3 = [dx * 0.12, 0, dz * 0.12];
        b.beam(
          [x - h[0], p.level + 0.035, z - h[2]],
          [x + h[0], p.level + 0.035, z + h[2]],
          0.09,
          0.06,
          hull,
        );
        b.beam(
          [x - h[0] * 0.3, p.level + 0.09, z - h[2] * 0.3],
          [x + h[0] * 0.5, p.level + 0.09, z + h[2] * 0.5],
          0.06,
          0.05,
          trim,
        );
      }
    }
    this.piers.geometry.dispose();
    this.piers.geometry = b.geometry('color');
    this.piers.visible = b.triangles > 0;
  }
}
