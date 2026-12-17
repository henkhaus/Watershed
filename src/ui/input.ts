import { CameraRig } from '../render/camera';

export type Hit = { x: number; z: number } | null;

/** What the input layer needs from the app. */
export interface InputHost {
  rig: CameraRig;
  isLookTool(): boolean;
  /** Start a sculpt stroke at the current hit. Returns false if sculpting is not possible. */
  beginStroke(): boolean;
  endStroke(): void;
  /** A second finger landed mid-stroke: take the stroke back. */
  cancelStroke(): void;
  isStroking(): boolean;
  /** The pointer moved over the land (or left it). */
  onHover(): void;
  onLeave(): void;
  onKey(key: string, e: KeyboardEvent): void;
}

interface GestureEvent extends UIEvent {
  rotation: number;
  scale: number;
}

/**
 * Pointer, wheel, gesture and keyboard handling, ported from the prototype.
 * Trackpad: two-finger swipe pans, pinch zooms to the cursor, Option plus two-finger swipe
 * orbits and tilts, Safari twist rotates. Mouse: left-drag sculpts, right or Ctrl-drag orbits,
 * middle or Space-drag pans, wheel zooms.
 */
export class Input {
  readonly keys = new Set<string>();
  hit: Hit = null;
  lastPt: { x: number; y: number } | null = null;
  private readonly ptrs = new Map<number, { x: number; y: number }>();
  private mode: null | 'sculpt' | 'pan' | 'orbit' | 'multi' = null;
  private pinch = 0;
  private twist = 0;
  private g0: { r: number; v: number } | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    compass: HTMLElement,
    private readonly host: InputHost,
  ) {
    const rig = host.rig;
    const idleCursor = () => (host.isLookTool() ? 'grab' : 'crosshair');
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId);
      this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.lastPt = { x: e.clientX, y: e.clientY };
      if (this.ptrs.size === 2) {
        if (host.isStroking()) host.cancelStroke();
        this.mode = 'multi';
        const [a, b] = [...this.ptrs.values()];
        this.pinch = Math.hypot(a.x - b.x, a.y - b.y);
        this.twist = Math.atan2(b.y - a.y, b.x - a.x);
        return;
      }
      this.hit = rig.pick(e.clientX, e.clientY);
      if (e.button === 2 || (e.button === 0 && (e.ctrlKey || e.metaKey))) this.mode = 'orbit';
      else if (e.button === 1 || host.isLookTool() || e.shiftKey || this.keys.has(' '))
        this.mode = 'pan';
      else this.mode = host.beginStroke() ? 'sculpt' : 'pan';
      if (this.mode !== 'sculpt') {
        canvas.style.cursor = this.mode === 'orbit' ? 'move' : 'grabbing';
        host.onLeave();
      }
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = this.ptrs.get(e.pointerId);
      const prev = p ? { x: p.x, y: p.y } : null;
      if (p) {
        p.x = e.clientX;
        p.y = e.clientY;
      }
      this.lastPt = { x: e.clientX, y: e.clientY };
      if (this.mode === 'pan' && prev) rig.pan(e.clientX - prev.x, e.clientY - prev.y);
      else if (this.mode === 'orbit' && prev) rig.orbit(e.clientX - prev.x, e.clientY - prev.y);
      else if (this.mode === 'multi' && prev && this.ptrs.size === 2) {
        const [a, b] = [...this.ptrs.values()];
        rig.pan((e.clientX - prev.x) / 2, (e.clientY - prev.y) / 2);
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (this.pinch > 0) rig.viewH = CameraRig.clampZoom((rig.viewH * this.pinch) / d);
        this.pinch = d;
        const an = Math.atan2(b.y - a.y, b.x - a.x);
        let da = an - this.twist;
        if (da > Math.PI) da -= 2 * Math.PI;
        if (da < -Math.PI) da += 2 * Math.PI;
        rig.az -= da;
        rig.azT = rig.az;
        this.twist = an;
      }
      if (!this.mode || this.mode === 'sculpt') {
        this.hit = rig.pick(e.clientX, e.clientY);
        host.onHover();
      }
    });
    const up = (e: PointerEvent) => {
      this.ptrs.delete(e.pointerId);
      if (this.mode === 'sculpt') host.endStroke();
      if (!this.ptrs.size) {
        this.mode = null;
        canvas.style.cursor = idleCursor();
      }
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('pointerleave', () => {
      if (!this.ptrs.size) {
        this.hit = null;
        host.onLeave();
      }
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        // A mouse wheel sends whole, large, vertical-only steps. A trackpad sends small fractional ones.
        const wheelMouse =
          e.deltaMode !== 0 ||
          (e.deltaX === 0 && Math.abs(e.deltaY) >= 40 && Number.isInteger(e.deltaY));
        if (e.ctrlKey) {
          // Pinch on a trackpad arrives as a wheel event with ctrlKey set.
          if (!this.g0) rig.zoomAt(Math.exp(e.deltaY * 0.012), e.clientX, e.clientY);
        } else if (e.altKey) rig.orbit(-e.deltaX, -e.deltaY);
        else if (wheelMouse) rig.zoomAt(Math.exp(e.deltaY * 0.0012), e.clientX, e.clientY);
        else rig.pan(-e.deltaX, -e.deltaY);
      },
      { passive: false },
    );
    // Safari trackpad gestures: pinch and twist.
    canvas.addEventListener('gesturestart', (e) => {
      e.preventDefault();
      this.g0 = { r: (e as GestureEvent).rotation, v: rig.viewH };
    });
    canvas.addEventListener('gesturechange', (ev) => {
      ev.preventDefault();
      const e = ev as GestureEvent;
      if (!this.g0) return;
      rig.az -= ((e.rotation - this.g0.r) * Math.PI) / 180;
      rig.azT = rig.az;
      this.g0.r = e.rotation;
      rig.viewH = CameraRig.clampZoom(this.g0.v / e.scale);
    });
    canvas.addEventListener('gestureend', (e) => {
      e.preventDefault();
      this.g0 = null;
    });

    // Compass: drag to orbit and tilt, click to face north again.
    let cp: { x: number; y: number } | null = null,
      moved = 0;
    compass.addEventListener('pointerdown', (e) => {
      compass.setPointerCapture(e.pointerId);
      cp = { x: e.clientX, y: e.clientY };
      moved = 0;
    });
    compass.addEventListener('pointermove', (e) => {
      if (!cp) return;
      const dx = e.clientX - cp.x,
        dy = e.clientY - cp.y;
      moved += Math.abs(dx) + Math.abs(dy);
      rig.orbit(dx * 1.4, dy * 1.4);
      cp = { x: e.clientX, y: e.clientY };
    });
    compass.addEventListener('pointerup', () => {
      if (cp && moved < 4) rig.resetNorth();
      cp = null;
    });
    compass.addEventListener('pointercancel', () => {
      cp = null;
    });

    const held = [
      'w',
      'a',
      's',
      'd',
      'arrowup',
      'arrowdown',
      'arrowleft',
      'arrowright',
      'shift',
      ' ',
    ];
    addEventListener('keydown', (e) => {
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'range') return;
      const k = e.key.toLowerCase();
      if (held.includes(k)) {
        if (k === ' ' && t.tagName === 'BUTTON') return;
        this.keys.add(k);
        if (k.startsWith('arrow') || k === ' ') e.preventDefault();
      } else host.onKey(k, e);
    });
    addEventListener('blur', () => this.keys.clear());
    addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
  }

  /** Held-key camera movement, once per frame. */
  applyKeys(dt: number): void {
    const keys = this.keys,
      rig = this.host.rig;
    if (keys.has('shift')) {
      const r = 1.6 * dt;
      if (keys.has('arrowleft')) rig.azT = rig.az += r;
      if (keys.has('arrowright')) rig.azT = rig.az -= r;
      if (keys.has('arrowup')) rig.tilt(-r * 0.6);
      if (keys.has('arrowdown')) rig.tilt(r * 0.6);
    } else if (keys.size) {
      const v = 420 * dt;
      let dx = 0,
        dy = 0;
      if (keys.has('a') || keys.has('arrowleft')) dx += v;
      if (keys.has('d') || keys.has('arrowright')) dx -= v;
      if (keys.has('w') || keys.has('arrowup')) dy += v;
      if (keys.has('s') || keys.has('arrowdown')) dy -= v;
      rig.pan((dx * rig.viewH) / 400, (dy * rig.viewH) / 400);
    }
  }
}
