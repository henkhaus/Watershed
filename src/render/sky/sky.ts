import {
  BackSide,
  Color,
  Mesh,
  MeshBasicNodeMaterial,
  SRGBColorSpace,
  SphereGeometry,
  Vector3,
} from 'three/webgpu';
import * as TSL from 'three/tsl';
import { CLOUD_ALTITUDE, type Clouds } from './clouds';
import { sstep } from '../../sim';

// Nodes are typed loosely here for the same reason as in the terrain material.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;
const {
  Fn,
  abs,
  cameraPosition,
  clamp,
  dot,
  float,
  floor,
  fract,
  max,
  mix,
  normalize,
  positionLocal,
  pow,
  sin,
  smoothstep,
  step,
  uniform,
  vec3,
} = TSL as unknown as Record<string, Node>;

type RGB = [number, number, number];
const lerp3 = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** Everything the day cycle decides for one time of day. Colors are sRGB, as in the prototype. */
export interface SkyState {
  sun: Vector3;
  moon: Vector3;
  /** 0 at night, 1 by day. */
  dayF: number;
  /** 0 to 1, strongest when the sun is low. */
  gold: number;
  zenith: RGB;
  horizon: RGB;
  sunColor: RGB;
  skyAmbient: RGB;
  groundAmbient: RGB;
  /** Direction to the light that casts shadows: the sun by day, the moon by night. */
  light: Vector3;
  /** 0 to 1, how strongly town lights show. */
  lightsOn: number;
}

/**
 * The prototype's day cycle. The sun rises in the east (+x), arcs through the south (+z) and
 * sets in the west. Day runs from about 5:30 to 19:30.
 */
export function skyAt(tod: number): SkyState {
  const a = ((tod - 5.5) / 14) * Math.PI;
  const sun = new Vector3(Math.cos(a), Math.sin(a) * 0.9, 0.42).normalize(),
    moon = new Vector3(-Math.cos(a) * 0.6, 0.6, 0.3).normalize();
  const dayF = sstep(-0.1, 0.12, sun.y),
    gold = dayF * (1 - sstep(0.08, 0.45, sun.y));
  return {
    sun,
    moon,
    dayF,
    gold,
    zenith: lerp3([0.04, 0.07, 0.16], lerp3([0.36, 0.6, 0.86], [0.42, 0.5, 0.74], gold), dayF),
    horizon: lerp3([0.12, 0.17, 0.3], lerp3([0.76, 0.87, 0.93], [0.98, 0.76, 0.56], gold), dayF),
    sunColor: lerp3([0.2, 0.24, 0.36], lerp3([0.76, 0.73, 0.66], [0.86, 0.55, 0.33], gold), dayF),
    skyAmbient: lerp3([0.19, 0.24, 0.38], lerp3([0.6, 0.68, 0.8], [0.6, 0.54, 0.6], gold), dayF),
    groundAmbient: lerp3([0.08, 0.09, 0.13], [0.36, 0.32, 0.24], dayF),
    light: dayF > 0.5 ? sun : moon,
    lightsOn: 1 - sstep(0.05, 0.35, sun.y),
  };
}

/** Sky dome: gradient, sun glow and disc, drifting clouds, moon and stars. It follows the camera. */
export class SkyDome {
  readonly mesh: Mesh;
  readonly time = uniform(0);
  /** 1 shows clouds in the sky, 0 hides them. */
  readonly cloudsOn = uniform(1);
  private readonly zen = uniform(new Color());
  private readonly hor = uniform(new Color());
  private readonly sunCol = uniform(new Color());
  private readonly sunDir = uniform(new Vector3(0, 1, 0));
  private readonly moonDir = uniform(new Vector3(0, 1, 0));
  private readonly nightF = uniform(0);

  constructor(clouds: Clouds) {
    const mat = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false });
    const { zen, hor, sunCol, sunDir, moonDir, nightF, time, cloudsOn } = this;
    mat.colorNode = Fn(() => {
      const d = normalize(positionLocal);
      const y = d.y;
      const c = mix(hor, zen, pow(clamp(y, 0, 1), 0.55)).toVar();
      const s = dot(d, sunDir);
      const day = float(1).sub(nightF);
      // Glow around the sun, then the disc itself.
      c.addAssign(
        sunCol
          .mul(pow(max(s, 0), 40))
          .mul(0.6)
          .mul(day),
      );
      c.addAssign(
        sunCol
          .mul(pow(max(s, 0), 6))
          .mul(0.12)
          .mul(day),
      );
      const disc = step(0.9991, s).mul(step(-0.06, sunDir.y)).mul(day);
      c.assign(mix(c, vec3(4, 3.6, 2.6), disc.mul(0.95)));

      // Clouds: the shared cloud field, seen on a layer above the camera.
      const up = max(y, 0.03);
      const lift = max(float(CLOUD_ALTITUDE).sub(cameraPosition.y), 26);
      const cover = clouds
        .cover(cameraPosition.xz.add(d.xz.div(up).mul(lift)))
        .mul(smoothstep(0.0, 0.06, y))
        .mul(cloudsOn);

      // Stars: a hashed grid on the dome. Brightness varies, a few twinkle slowly, and a band
      // of denser, fainter stars crosses the sky.
      const cell = d.mul(260);
      const q = floor(cell);
      const h = fract(sin(dot(q, vec3(12.9898, 78.233, 37.719))).mul(43758.5453));
      const h2 = fract(h.mul(917.13));
      const band = pow(float(1).sub(abs(dot(d, normalize(vec3(0.55, 0.35, -0.75))))), 6);
      // A small round point in the middle of its cell, larger for brighter stars.
      const off = fract(cell).sub(0.5).length();
      const point = smoothstep(h2.mul(0.2).add(0.14), 0.02, off);
      const lit = step(float(0.991).sub(band.mul(0.012)), h).mul(point);
      const twinkle = sin(time.mul(1.7).add(h2.mul(60)))
        .mul(0.22)
        .add(0.78);
      const star = lit.mul(pow(h2, 3).mul(1.5).add(0.25)).mul(twinkle);
      const above = smoothstep(0.0, 0.08, y);
      c.addAssign(vec3(0.82, 0.88, 1).mul(star).mul(above).mul(nightF).mul(float(1).sub(cover)));
      c.addAssign(vec3(0.05, 0.06, 0.1).mul(band).mul(above).mul(nightF));

      // Moon: a soft-edged disc with a wide, faint halo.
      const m = dot(d, moonDir);
      c.addAssign(
        vec3(0.5, 0.58, 0.8)
          .mul(
            pow(max(m, 0), 220)
              .mul(0.5)
              .add(pow(max(m, 0), 24).mul(0.1)),
          )
          .mul(nightF),
      );
      const moon = smoothstep(0.99915, 0.99945, m).mul(nightF);
      c.assign(mix(c, vec3(1.25, 1.3, 1.45), moon));

      // Cloud color: sunlit on the side facing the sun, sky-shaded elsewhere, dim at night.
      const litSide = pow(max(s, 0), 3).mul(0.5).add(0.5);
      const cloudDay = mix(hor.mul(0.9).add(0.08), sunCol.mul(1.25).add(vec3(0.35)), litSide);
      const cloudCol = mix(cloudDay, vec3(0.05, 0.065, 0.11), nightF);
      c.assign(mix(c, cloudCol, cover.mul(0.9)));
      return c;
    })();
    this.mesh = new Mesh(new SphereGeometry(3500, 32, 16), mat);
    this.mesh.renderOrder = -1;
    this.mesh.frustumCulled = false;
  }

  update(s: SkyState): void {
    this.zen.value.setRGB(s.zenith[0], s.zenith[1], s.zenith[2], SRGBColorSpace);
    this.hor.value.setRGB(s.horizon[0], s.horizon[1], s.horizon[2], SRGBColorSpace);
    this.sunCol.value.setRGB(s.sunColor[0], s.sunColor[1], s.sunColor[2], SRGBColorSpace);
    this.sunDir.value.copy(s.sun);
    this.moonDir.value.copy(s.moon);
    this.nightF.value = 1 - s.dayF;
  }
}
