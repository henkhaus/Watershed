import { BufferAttribute, BufferGeometry, MeshLambertNodeMaterial } from 'three/webgpu';

export type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/**
 * Collects flat-shaded triangles with one vec3 of data per vertex (a color, or part numbers
 * for a shader). Faces are given with the normal they should have, and the winding is fixed to
 * match, so callers never have to think about vertex order.
 */
export class MeshBuilder {
  private pos: number[] = [];
  private nrm: number[] = [];
  private dat: number[] = [];

  get triangles(): number {
    return this.pos.length / 9;
  }

  tri(a: V3, b: V3, c: V3, n: V3, data: V3): void {
    if (dot(cross(sub(b, a), sub(c, a)), n) < 0) [b, c] = [c, b];
    for (const p of [a, b, c]) {
      this.pos.push(p[0], p[1], p[2]);
      this.nrm.push(n[0], n[1], n[2]);
      this.dat.push(data[0], data[1], data[2]);
    }
  }

  /** A four-sided face. Corners go around the face in either direction. */
  quad(a: V3, b: V3, c: V3, d: V3, n: V3, data: V3): void {
    this.tri(a, b, c, n, data);
    this.tri(a, c, d, n, data);
  }

  /** An axis-aligned box. Leave out the bottom for things that stand on the ground. */
  box(
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    z0: number,
    z1: number,
    data: V3,
    faces: { top?: boolean; bottom?: boolean; sides?: boolean } = {},
  ): void {
    const { top = true, bottom = false, sides = true } = faces;
    if (sides) {
      this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], data);
      this.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1], data);
      this.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [1, 0, 0], data);
      this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], data);
    }
    if (top) this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0], data);
    if (bottom) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], data);
  }

  /** A box of width w and height h along the line from p0 to p1. The line is its center axis. */
  beam(p0: V3, p1: V3, w: number, h: number, data: V3, caps = true): void {
    const dir = norm(sub(p1, p0));
    let side = cross([0, 1, 0], dir);
    if (Math.hypot(side[0], side[1], side[2]) < 1e-4) side = [1, 0, 0];
    side = norm(side);
    const up = norm(cross(dir, side));
    const at = (p: V3, s: number, u: number): V3 => [
      p[0] + side[0] * s * w * 0.5 + up[0] * u * h * 0.5,
      p[1] + side[1] * s * w * 0.5 + up[1] * u * h * 0.5,
      p[2] + side[2] * s * w * 0.5 + up[2] * u * h * 0.5,
    ];
    const neg = (v: V3): V3 => [-v[0], -v[1], -v[2]];
    this.quad(at(p0, -1, 1), at(p0, 1, 1), at(p1, 1, 1), at(p1, -1, 1), up, data);
    this.quad(at(p0, -1, -1), at(p0, 1, -1), at(p1, 1, -1), at(p1, -1, -1), neg(up), data);
    this.quad(at(p0, 1, -1), at(p0, 1, 1), at(p1, 1, 1), at(p1, 1, -1), side, data);
    this.quad(at(p0, -1, -1), at(p0, -1, 1), at(p1, -1, 1), at(p1, -1, -1), neg(side), data);
    if (caps) {
      this.quad(at(p0, -1, -1), at(p0, 1, -1), at(p0, 1, 1), at(p0, -1, 1), neg(dir), data);
      this.quad(at(p1, -1, -1), at(p1, 1, -1), at(p1, 1, 1), at(p1, -1, 1), dir, data);
    }
  }

  /** The collected triangles as a geometry. The data goes in the attribute named `dataName`. */
  geometry(dataName: string): BufferGeometry {
    const g = new BufferGeometry(),
      arr = (a: number[]) => (a.length ? new Float32Array(a) : new Float32Array(9));
    g.setAttribute('position', new BufferAttribute(arr(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(arr(this.nrm), 3));
    g.setAttribute(dataName, new BufferAttribute(arr(this.dat), 3));
    return g;
  }
}

/** A plain lit material that takes its color from the geometry's `color` attribute. */
export function paintedMaterial(): MeshLambertNodeMaterial {
  return new MeshLambertNodeMaterial({ vertexColors: true });
}

/** sRGB hex to a linear color triple, for vertex colors. */
export function paint(hex: string): V3 {
  const n = parseInt(hex.slice(1), 16),
    lin = (c: number) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
  return [lin(n >> 16), lin((n >> 8) & 255), lin(n & 255)];
}
