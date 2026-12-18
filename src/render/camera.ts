import { PerspectiveCamera, Vector3 } from 'three';
import { HALF, type World, heightAt } from '../sim';

const FOV = 30;
/** The closest zoom: the height of the view, in cells. */
const MIN_VIEW = 12;
/** Map mode looks straight down through a long lens, which is as good as a flat projection. */
const MAP_FOV = 10;
const MAP_EL = Math.PI / 2 - 0.0015;

/** World-space height lookup (x and z centered on the map). */
export function hAt(W: World, x: number, z: number): number | null {
  return heightAt(W, x + HALF, z + HALF);
}

/** Orbit camera around a ground target. Same feel and limits as the prototype. */
export class CameraRig {
  readonly cam = new PerspectiveCamera(FOV, 1, 1, 8000);
  readonly tgt = new Vector3(0, 0, 0);
  az = Math.PI * 0.25;
  azT = this.az;
  el = 0.7;
  elT = this.el;
  viewH = 230;
  /** Map mode: north up, straight down, the whole land in view. */
  map = false;
  private fov = FOV;
  private before: { x: number; z: number; az: number; el: number; viewH: number } | null = null;
  /** A glide in progress toward a place and zoom, or null. Any pan or zoom by hand ends it. */
  private fly: { x: number; z: number; viewH: number } | null = null;
  /** Distance from camera to target, set by place(). */
  dist = 0;
  private readonly dir = new Vector3();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly world: () => World,
  ) {}

  private clampTarget(): void {
    this.tgt.x = Math.max(-HALF, Math.min(HALF, this.tgt.x));
    this.tgt.z = Math.max(-HALF, Math.min(HALF, this.tgt.z));
  }

  static clampZoom(v: number): number {
    return Math.max(MIN_VIEW, Math.min(380, v));
  }

  /** Glide to a view of a point: turn, tilt, move and zoom together. */
  flyTo(x: number, z: number, az: number, el: number, viewH: number): void {
    this.map = false;
    this.fly = { x, z, viewH: CameraRig.clampZoom(viewH) };
    // Turn the short way round.
    const TAU = 2 * Math.PI;
    this.azT = this.az + ((((az - this.az) % TAU) + TAU + Math.PI) % TAU) - Math.PI;
    this.elT = el;
  }

  /** Enter map mode, or leave it and go back to the view from before. */
  setMap(on: boolean): void {
    if (on === this.map) return;
    this.map = on;
    if (on) {
      this.before = { x: this.tgt.x, z: this.tgt.z, az: this.azT, el: this.elT, viewH: this.viewH };
      this.tgt.x = this.tgt.z = 0;
      this.azT = Math.round(this.az / (2 * Math.PI)) * 2 * Math.PI;
      this.elT = MAP_EL;
      const aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
      this.viewH = 2 * HALF * 1.04 * Math.max(1, 1 / aspect);
    } else if (this.before) {
      const b = this.before;
      this.tgt.x = b.x;
      this.tgt.z = b.z;
      this.azT = b.az;
      this.elT = b.el;
      this.viewH = b.viewH;
    }
  }

  /** Turning or tilting by hand leaves map mode where it stands. */
  private leaveMap(): void {
    this.fly = null;
    if (!this.map) return;
    this.map = false;
    this.viewH = CameraRig.clampZoom(this.viewH);
  }

  orbit(dx: number, dy: number): void {
    this.leaveMap();
    this.az -= dx * 0.006;
    this.azT = this.az;
    this.el = this.elT = Math.max(0.05, Math.min(1.45, this.el + dy * 0.004));
  }

  tilt(d: number): void {
    this.leaveMap();
    this.el = this.elT = Math.max(0.05, Math.min(1.45, this.el + d));
  }

  resetNorth(): void {
    this.leaveMap();
    this.azT = Math.round(this.az / (2 * Math.PI)) * 2 * Math.PI;
    this.elT = 0.7;
  }

  /** Set this.dir to the view ray through a client point and return the ray origin. */
  private ray(cx: number, cy: number): Vector3 {
    const r = this.canvas.getBoundingClientRect(),
      o = this.cam.position.clone();
    this.dir
      .set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1, 0.5)
      .unproject(this.cam)
      .sub(o)
      .normalize();
    return o;
  }

  /** Where a client point meets the horizontal plane through the target. */
  private ground(cx: number, cy: number): { x: number; z: number } | null {
    const o = this.ray(cx, cy),
      d = this.dir;
    if (d.y > -1e-3) return null;
    const t = (this.tgt.y - o.y) / d.y;
    if (t <= 0 || t > 4000) return null;
    return { x: o.x + d.x * t, z: o.z + d.z * t };
  }

  /** Zoom by factor f, keeping the ground under the cursor in place. */
  zoomAt(f: number, cx: number, cy: number): void {
    this.fly = null;
    const a = this.ground(cx, cy);
    this.viewH = this.map
      ? Math.max(MIN_VIEW, Math.min(900, this.viewH * f))
      : CameraRig.clampZoom(this.viewH * f);
    this.place();
    const b = this.ground(cx, cy);
    if (a && b) {
      this.tgt.x += a.x - b.x;
      this.tgt.z += a.z - b.z;
      this.clampTarget();
    }
  }

  pan(dx: number, dy: number): void {
    this.fly = null;
    const s = this.viewH / this.canvas.clientHeight;
    const az = this.az;
    const rx = Math.cos(az),
      rz = -Math.sin(az),
      fx = -Math.sin(az),
      fz = -Math.cos(az);
    const se = Math.max(Math.sin(this.el), 0.3);
    this.tgt.x += -rx * dx * s + (fx * dy * s) / se;
    this.tgt.z += -rz * dx * s + (fz * dy * s) / se;
    this.clampTarget();
  }

  /** Ease toward target angles and follow the ground height. */
  update(dt: number): void {
    this.az += (this.azT - this.az) * Math.min(1, dt * 7);
    this.el += (this.elT - this.el) * Math.min(1, dt * 7);
    this.fov += ((this.map ? MAP_FOV : FOV) - this.fov) * Math.min(1, dt * 7);
    const f = this.fly;
    if (f) {
      const k = Math.min(1, dt * 4);
      this.tgt.x += (f.x - this.tgt.x) * k;
      this.tgt.z += (f.z - this.tgt.z) * k;
      this.viewH *= Math.pow(f.viewH / this.viewH, k);
      if (
        Math.hypot(f.x - this.tgt.x, f.z - this.tgt.z) < 0.02 &&
        Math.abs(f.viewH - this.viewH) < 0.05
      )
        this.fly = null;
    }
    const gh = hAt(this.world(), this.tgt.x, this.tgt.z);
    this.tgt.y += ((gh === null ? 0 : Math.max(gh, 0)) - this.tgt.y) * Math.min(1, dt * 4);
  }

  /** Jump straight to a view, with no easing. Used by the screenshot scenes. */
  jump(x: number, z: number, az: number, el: number, viewH: number): void {
    this.tgt.x = x;
    this.tgt.z = z;
    this.clampTarget();
    const gh = hAt(this.world(), this.tgt.x, this.tgt.z);
    this.tgt.y = gh === null ? 0 : Math.max(gh, 0);
    this.map = false;
    this.fly = null;
    this.fov = FOV;
    this.az = this.azT = az;
    this.el = this.elT = el;
    this.viewH = CameraRig.clampZoom(viewH);
    this.place();
  }

  /** Position the camera from target, angles and zoom. It never sinks into terrain. */
  place(): void {
    const cam = this.cam,
      tgt = this.tgt;
    const D = this.viewH / 2 / Math.tan((this.fov * Math.PI) / 360);
    cam.fov = this.fov;
    this.dist = D;
    cam.aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
    cam.near = Math.max(0.3, D * 0.01);
    cam.far = D + 8000;
    cam.updateProjectionMatrix();
    cam.position.set(
      tgt.x + Math.sin(this.az) * Math.cos(this.el) * D,
      tgt.y + Math.sin(this.el) * D,
      tgt.z + Math.cos(this.az) * Math.cos(this.el) * D,
    );
    const ch = hAt(this.world(), cam.position.x, cam.position.z),
      floor = Math.max(ch === null ? 0 : ch, 0) + 1.5;
    if (cam.position.y < floor) cam.position.y = floor;
    cam.lookAt(tgt);
    cam.updateMatrixWorld();
  }

  /** Terrain point under a client position, in world coordinates. */
  pick(cx: number, cy: number): { x: number; z: number } | null {
    const W = this.world();
    const o = this.ray(cx, cy),
      d = this.dir;
    if (d.y > -1e-3) return null;
    const under = (t: number) => {
      const x = o.x + d.x * t,
        z = o.z + d.z * t,
        h = hAt(W, x, z);
      return h !== null && o.y + d.y * t <= Math.max(h, 0);
    };
    let t = Math.max(0, (o.y - 75) / -d.y),
      prev = t;
    for (let s = 0; s < 2500; s++) {
      if (o.y + d.y * t < -14) return null;
      if (under(t)) {
        let a = prev,
          b = t;
        for (let q = 0; q < 6; q++) {
          const m = (a + b) / 2;
          if (under(m)) b = m;
          else a = m;
        }
        return { x: o.x + d.x * b, z: o.z + d.z * b };
      }
      prev = t;
      t += 0.6;
    }
    return null;
  }
}
