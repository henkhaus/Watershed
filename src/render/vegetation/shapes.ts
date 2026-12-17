import {
  BufferAttribute,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
} from 'three/webgpu';

interface Part {
  geo: BufferGeometry;
  /** 1 for foliage, 0 for trunk. */
  crown: number;
  /** Blend the part's normals toward "away from this point", so lobes read as one soft mass. */
  soften?: [number, number, number];
}

/** Join parts into one non-indexed geometry with position, normal and a crown flag. */
function join(parts: Part[]): BufferGeometry {
  const pos: number[] = [],
    nrm: number[] = [],
    crown: number[] = [];
  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo;
    const p = g.attributes.position.array,
      n = g.attributes.normal.array;
    for (let v = 0; v < p.length; v += 3) {
      let nx = n[v],
        ny = n[v + 1],
        nz = n[v + 2];
      if (part.soften) {
        const dx = p[v] - part.soften[0],
          dy = p[v + 1] - part.soften[1],
          dz = p[v + 2] - part.soften[2],
          l = Math.hypot(dx, dy, dz) || 1;
        nx = nx * 0.45 + (dx / l) * 0.55;
        ny = ny * 0.45 + (dy / l) * 0.55;
        nz = nz * 0.45 + (dz / l) * 0.55;
        const m = Math.hypot(nx, ny, nz) || 1;
        nx /= m;
        ny /= m;
        nz /= m;
      }
      pos.push(p[v], p[v + 1], p[v + 2]);
      nrm.push(nx, ny, nz);
      crown.push(part.crown);
    }
  }
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  out.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
  out.setAttribute('crown', new BufferAttribute(new Float32Array(crown), 1));
  return out;
}

const lobe = (r: number, detail: number, x: number, y: number, z: number, sy = 1) => {
  const g = new IcosahedronGeometry(r, detail);
  g.scale(1, sy, 1);
  g.translate(x, y, z);
  return g;
};
const trunk = (r: number, h: number) => {
  const g = new CylinderGeometry(r * 0.7, r, h, 5, 1, true);
  g.translate(0, h / 2, 0);
  return g;
};
const tier = (r: number, h: number, y: number, sides: number) => {
  const g = new ConeGeometry(r, h, sides, 1, true);
  g.translate(0, y + h / 2, 0);
  return g;
};

/**
 * Tree shapes, about one unit wide and standing on y = 0. Each species has a full shape for
 * near views and a very simple one for far views, with the same outline.
 */
export function treeShapes(): { near: BufferGeometry; far: BufferGeometry }[] {
  const c: [number, number, number] = [0, 0.7, 0];
  const broadleafNear = join([
    { geo: trunk(0.08, 0.55), crown: 0 },
    { geo: lobe(0.46, 1, 0, 0.92, 0, 0.92), crown: 1, soften: c },
    { geo: lobe(0.33, 1, 0.3, 0.72, 0.1, 0.9), crown: 1, soften: c },
    { geo: lobe(0.31, 1, -0.24, 0.76, -0.2, 0.9), crown: 1, soften: c },
    { geo: lobe(0.27, 0, -0.05, 0.68, 0.3, 0.9), crown: 1, soften: c },
  ]);
  const broadleafFar = join([{ geo: lobe(0.56, 0, 0, 0.84, 0, 0.9), crown: 1 }]);

  const axis = (y: number): [number, number, number] => [0, y, 0];
  const coniferNear = join([
    { geo: trunk(0.06, 0.4), crown: 0 },
    { geo: tier(0.42, 0.62, 0.22, 8), crown: 1, soften: axis(0.3) },
    { geo: tier(0.33, 0.58, 0.58, 8), crown: 1, soften: axis(0.66) },
    { geo: tier(0.22, 0.56, 0.94, 7), crown: 1, soften: axis(1.0) },
  ]);
  const coniferFar = join([{ geo: tier(0.4, 1.32, 0.18, 5), crown: 1 }]);

  const s: [number, number, number] = [0, 0.05, 0];
  const shrubNear = join([
    { geo: lobe(0.3, 1, 0, 0.2, 0, 0.72), crown: 1, soften: s },
    { geo: lobe(0.22, 0, 0.26, 0.15, 0.06, 0.7), crown: 1, soften: s },
    { geo: lobe(0.2, 0, -0.2, 0.14, -0.16, 0.7), crown: 1, soften: s },
  ]);
  const shrubFar = join([{ geo: lobe(0.36, 0, 0, 0.17, 0, 0.6), crown: 1 }]);
  return [
    { near: broadleafNear, far: broadleafFar },
    { near: coniferNear, far: coniferFar },
    { near: shrubNear, far: shrubFar },
  ];
}

/**
 * A grass tuft: five thin tapered blades fanning out from one foot. Every blade is there twice,
 * once for each side, with its normal pointing up, so a tuft is lit like the ground it stands
 * on from wherever it is seen.
 */
export function tuftShape(): BufferGeometry {
  const pos: number[] = [],
    nrm: number[] = [],
    crown: number[] = [];
  for (let b = 0; b < 5; b++) {
    const a = b * 1.31 + 0.3,
      cx = Math.cos(a),
      cz = Math.sin(a),
      w = 0.022,
      h = 0.1 + (b % 3) * 0.035,
      out = 0.03 + (b % 2) * 0.025;
    // The blade's foot is a little off-center and it leans outward.
    const fx = cx * 0.02,
      fz = cz * 0.02,
      l = [fx - cz * w, 0, fz + cx * w],
      r = [fx + cz * w, 0, fz - cx * w],
      tip = [fx + cx * out, h, fz + cz * out];
    pos.push(...l, ...r, ...tip, ...r, ...l, ...tip);
    for (let v = 0; v < 6; v++) {
      nrm.push(0, 1, 0);
      crown.push(1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nrm), 3));
  g.setAttribute('crown', new BufferAttribute(new Float32Array(crown), 1));
  return g;
}

/** A small stone. */
export function stoneShape(): BufferGeometry {
  return join([{ geo: lobe(0.07, 0, 0, 0.02, 0, 0.6), crown: 1 }]);
}
