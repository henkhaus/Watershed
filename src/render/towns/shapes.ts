import type { BufferGeometry } from 'three/webgpu';
import { MeshBuilder, type V3 } from '../meshBuilder';
import type { Shape } from './layout';

// Part numbers the building material turns into colors.
export const WALL = 0,
  ROOF = 1,
  STONE = 2,
  WINDOW = 3,
  TIMBER = 4,
  METAL = 5;
const part = (p: number, id = 0): V3 => [p, id, 0];
const norm = (x: number, y: number, z: number): V3 => {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
};
// How far windows and doors stand proud of the wall.
const OUT = 0.012;

/** A window or door on a wall that faces along +z or -z (axis 'z') or +x or -x (axis 'x'). */
function opening(
  b: MeshBuilder,
  axis: 'x' | 'z',
  at: number,
  dir: number,
  u0: number,
  u1: number,
  y0: number,
  y1: number,
  data: V3,
): void {
  const w = at + dir * OUT;
  if (axis === 'z') b.quad([u0, y0, w], [u1, y0, w], [u1, y1, w], [u0, y1, w], [0, 0, dir], data);
  else b.quad([w, y0, u0], [w, y0, u1], [w, y1, u1], [w, y1, u0], [dir, 0, 0], data);
}

/** A gabled roof over a rectangle, with the ridge along x or z and a small overhang. */
function gableRoof(
  b: MeshBuilder,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  yEave: number,
  yRidge: number,
  ridge: 'x' | 'z',
  wall: V3,
): void {
  const o = 0.07,
    rise = yRidge - yEave;
  if (ridge === 'x') {
    const zc = (z0 + z1) / 2,
      run = (z1 - z0) / 2,
      drop = (rise / run) * o;
    for (const s of [1, -1]) {
      const ze = zc + s * (run + o);
      b.quad(
        [x0 - o, yEave - drop, ze],
        [x1 + o, yEave - drop, ze],
        [x1 + o, yRidge, zc],
        [x0 - o, yRidge, zc],
        norm(0, run, s * rise),
        part(ROOF),
      );
    }
    for (const [x, d] of [
      [x0, -1],
      [x1, 1],
    ])
      b.tri([x, yEave, z0], [x, yEave, z1], [x, yRidge, zc], [d, 0, 0], wall);
  } else {
    const xc = (x0 + x1) / 2,
      run = (x1 - x0) / 2,
      drop = (rise / run) * o;
    for (const s of [1, -1]) {
      const xe = xc + s * (run + o);
      b.quad(
        [xe, yEave - drop, z0 - o],
        [xe, yEave - drop, z1 + o],
        [xc, yRidge, z1 + o],
        [xc, yRidge, z0 - o],
        norm(s * rise, run, 0),
        part(ROOF),
      );
    }
    for (const [z, d] of [
      [z0, -1],
      [z1, 1],
    ])
      b.tri([x0, yEave, z], [x1, yEave, z], [xc, yRidge, z], [0, 0, d], wall);
  }
}

/** A hipped roof: four slopes meeting at a short ridge along x. */
function hipRoof(b: MeshBuilder, yEave: number, yRidge: number): void {
  const o = 0.07,
    e = 0.5 + o,
    r = 0.2,
    y = yEave - 0.06,
    rise = yRidge - y;
  for (const s of [1, -1]) {
    b.quad(
      [-e, y, s * e],
      [e, y, s * e],
      [r, yRidge, 0],
      [-r, yRidge, 0],
      norm(0, e, s * rise),
      part(ROOF),
    );
    b.tri([s * e, y, -e], [s * e, y, e], [s * r, yRidge, 0], norm(s * rise, e - r, 0), part(ROOF));
  }
}

function house(hip: boolean, chimney: boolean): MeshBuilder {
  const b = new MeshBuilder();
  b.box(-0.5, 0.5, 0, 1, -0.5, 0.5, part(WALL), { top: false });
  if (hip) hipRoof(b, 1, 1.62);
  else gableRoof(b, -0.5, 0.5, -0.5, 0.5, 1, 1.72, 'x', part(WALL));
  if (chimney) b.box(0.17, 0.33, 1.15, 1.98, -0.2, -0.04, part(STONE));
  // Front: a door and two windows. Back: two windows. One on each end.
  opening(b, 'z', 0.5, 1, -0.09, 0.09, 0, 0.56, part(TIMBER));
  opening(b, 'z', 0.5, 1, -0.4, -0.2, 0.4, 0.78, part(WINDOW, 1));
  opening(b, 'z', 0.5, 1, 0.2, 0.4, 0.4, 0.78, part(WINDOW, 2));
  opening(b, 'z', -0.5, -1, -0.34, -0.12, 0.4, 0.78, part(WINDOW, 3));
  opening(b, 'z', -0.5, -1, 0.12, 0.34, 0.4, 0.78, part(WINDOW, 4));
  opening(b, 'x', 0.5, 1, -0.12, 0.12, 0.4, 0.78, part(WINDOW, 5));
  opening(b, 'x', -0.5, -1, -0.12, 0.12, 0.4, 0.78, part(WINDOW, 6));
  return b;
}

function block(): MeshBuilder {
  const b = new MeshBuilder();
  b.box(-0.5, 0.5, 0, 1, -0.5, 0.5, part(WALL), { top: false });
  b.box(-0.5, 0.5, 1, 1.0001, -0.5, 0.5, part(ROOF), { sides: false });
  // A low parapet and a rooftop hut.
  b.box(-0.54, 0.54, 0.97, 1.05, -0.54, 0.54, part(STONE), { top: false });
  b.box(-0.2, 0.1, 1, 1.1, -0.15, 0.15, part(STONE));
  let id = 1;
  for (let f = 0; f < 4; f++) {
    const y0 = 0.1 + f * 0.225,
      y1 = y0 + 0.13;
    for (const c of [-0.3, 0, 0.3]) {
      opening(b, 'z', 0.5, 1, c - 0.09, c + 0.09, y0, y1, part(WINDOW, id++));
      opening(b, 'z', -0.5, -1, c - 0.09, c + 0.09, y0, y1, part(WINDOW, id++));
      opening(b, 'x', 0.5, 1, c - 0.09, c + 0.09, y0, y1, part(WINDOW, id++));
      opening(b, 'x', -0.5, -1, c - 0.09, c + 0.09, y0, y1, part(WINDOW, id++));
    }
  }
  return b;
}

/** A tall modern tower: many floors of windows in bands, a crown and a mast. */
function tower(): MeshBuilder {
  const b = new MeshBuilder();
  b.box(-0.5, 0.5, 0, 1, -0.5, 0.5, part(WALL), { top: false });
  b.box(-0.5, 0.5, 1, 1.0001, -0.5, 0.5, part(ROOF), { sides: false });
  // A set-back crown and a thin mast.
  b.box(-0.36, 0.36, 1, 1.035, -0.36, 0.36, part(STONE));
  b.box(-0.03, 0.03, 1.035, 1.11, -0.03, 0.03, part(METAL));
  let id = 1;
  const FLOORS = 12;
  for (let f = 0; f < FLOORS; f++) {
    const y0 = 0.05 + (f * 0.92) / FLOORS,
      y1 = y0 + 0.36 / FLOORS;
    for (const c of [-0.25, 0.25]) {
      opening(b, 'z', 0.5, 1, c - 0.17, c + 0.17, y0, y1, part(WINDOW, id++));
      opening(b, 'z', -0.5, -1, c - 0.17, c + 0.17, y0, y1, part(WINDOW, id++));
      opening(b, 'x', 0.5, 1, c - 0.17, c + 0.17, y0, y1, part(WINDOW, id++));
      opening(b, 'x', -0.5, -1, c - 0.17, c + 0.17, y0, y1, part(WINDOW, id++));
    }
  }
  return b;
}

/** Broken walls of uneven height, seen from inside and out. */
function ruin(): MeshBuilder {
  const b = new MeshBuilder(),
    // Corners and wall middles in turn. One gable end still stands, the other is half gone.
    tops = [0.8, 1.55, 0.8, 0.3, 0.55, 1.05, 0.4, 0.22];
  const corners: [number, number][] = [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5],
  ];
  for (let s = 0; s < 4; s++) {
    const [ax, az] = corners[s],
      [bx, bz] = corners[(s + 1) % 4],
      mx = (ax + bx) / 2,
      mz = (az + bz) / 2,
      n: V3 = [Math.sign(mx) * (mx ? 1 : 0), 0, Math.sign(mz) * (mz ? 1 : 0)],
      inward: V3 = [-n[0], 0, -n[2]];
    // Each wall is two panels of different heights.
    const pts: [number, number, number][] = [
      [ax, az, tops[s * 2]],
      [mx, mz, tops[s * 2 + 1]],
      [bx, bz, tops[(s * 2 + 2) % 8]],
    ];
    for (let p = 0; p < 2; p++) {
      const [x0, z0, h0] = pts[p],
        [x1, z1, h1] = pts[p + 1];
      for (const face of [n, inward])
        b.quad([x0, 0, z0], [x1, 0, z1], [x1, h1, z1], [x0, h0, z0], face, part(WALL));
    }
  }
  return b;
}

function church(): MeshBuilder {
  const b = new MeshBuilder();
  // Nave, ridge running front to back, with a tower and spire at the front.
  b.box(-0.5, 0.5, 0, 0.95, -0.5, 0.22, part(WALL), { top: false });
  gableRoof(b, -0.5, 0.5, -0.5, 0.22, 0.95, 1.6, 'z', part(WALL));
  b.box(-0.3, 0.3, 0, 1.85, 0.18, 0.5, part(WALL), { top: false });
  const y = 1.85,
    e = 0.34,
    zc = 0.34,
    apex: V3 = [0, 2.95, zc];
  b.tri([-e, y, zc + e * 0.5], [e, y, zc + e * 0.5], apex, norm(0, 0.3, 1), part(ROOF));
  b.tri([-e, y, zc - e * 0.5], [e, y, zc - e * 0.5], apex, norm(0, 0.3, -1), part(ROOF));
  b.tri([e, y, zc - e * 0.5], [e, y, zc + e * 0.5], apex, norm(1, 0.3, 0), part(ROOF));
  b.tri([-e, y, zc - e * 0.5], [-e, y, zc + e * 0.5], apex, norm(-1, 0.3, 0), part(ROOF));
  opening(b, 'z', 0.5, 1, -0.1, 0.1, 0, 0.6, part(TIMBER));
  opening(b, 'z', 0.5, 1, -0.07, 0.07, 1.25, 1.6, part(WINDOW, 1));
  let id = 2;
  for (const z of [-0.33, -0.08]) {
    opening(b, 'x', 0.5, 1, z - 0.06, z + 0.06, 0.3, 0.8, part(WINDOW, id++));
    opening(b, 'x', -0.5, -1, z - 0.06, z + 0.06, 0.3, 0.8, part(WINDOW, id++));
  }
  return b;
}

function headframe(): MeshBuilder {
  const b = new MeshBuilder();
  // Four legs leaning in to a platform with the winding wheel, and a shed beside it.
  for (const sx of [-1, 1])
    for (const sz of [-1, 1])
      b.beam(
        [sx * 0.34, 0, sz * 0.34 + 0.1],
        [sx * 0.1, 1.5, sz * 0.1 + 0.1],
        0.06,
        0.06,
        part(METAL),
      );
  for (const y of [0.55, 1.05]) {
    const r = 0.34 - (0.24 * y) / 1.5;
    b.beam([-r, y, 0.1 - r], [r, y, 0.1 - r], 0.04, 0.04, part(METAL));
    b.beam([-r, y, 0.1 + r], [r, y, 0.1 + r], 0.04, 0.04, part(METAL));
    b.beam([-r, y, 0.1 - r], [-r, y, 0.1 + r], 0.04, 0.04, part(METAL));
    b.beam([r, y, 0.1 - r], [r, y, 0.1 + r], 0.04, 0.04, part(METAL));
  }
  b.box(-0.16, 0.16, 1.5, 1.56, -0.06, 0.26, part(METAL), { bottom: true });
  b.box(-0.02, 0.02, 1.56, 1.9, -0.07, 0.27, part(METAL));
  b.box(-0.5, -0.05, 0, 0.5, -0.5, -0.12, part(WALL), { top: false });
  gableRoof(b, -0.5, -0.05, -0.5, -0.12, 0.5, 0.74, 'x', part(WALL));
  opening(b, 'z', -0.12, 1, -0.36, -0.2, 0, 0.36, part(TIMBER));
  opening(b, 'z', -0.5, -1, -0.38, -0.18, 0.18, 0.4, part(WINDOW, 1));
  return b;
}

function market(): MeshBuilder {
  const b = new MeshBuilder();
  // A paved square, a well in the middle and four stalls under awnings.
  b.box(-0.5, 0.5, 0, 0.1, -0.5, 0.5, part(STONE));
  b.box(-0.07, 0.07, 0.1, 0.4, -0.07, 0.07, part(STONE));
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const x = sx * 0.27,
        z = sz * 0.27;
      b.box(x - 0.11, x + 0.11, 0.1, 0.5, z - 0.08, z + 0.08, part(TIMBER));
      gableRoof(b, x - 0.13, x + 0.13, z - 0.1, z + 0.1, 0.62, 0.9, 'x', part(ROOF));
    }
  return b;
}

/** The unit geometry for each building shape: a one by one footprint, walls one unit high. */
export function buildingShapes(): Record<Shape, BufferGeometry> {
  const g = (b: MeshBuilder) => b.geometry('pw');
  return {
    gable: g(house(false, false)),
    gableChimney: g(house(false, true)),
    hip: g(house(true, false)),
    hipChimney: g(house(true, true)),
    block: g(block()),
    tower: g(tower()),
    ruin: g(ruin()),
    church: g(church()),
    headframe: g(headframe()),
    market: g(market()),
  };
}
