import { Vector3 } from 'three';
import { type CameraRig, hAt } from '../render/camera';
import { HALF, N, type Settlement, type World } from '../sim';

const LV = new Vector3();

function labelText(s: Settlement): string {
  return s.ruinKind === 'ghost'
    ? s.name + ' (ghost town)'
    : s.ruinKind === 'ruins'
      ? s.name + ' (ruins)'
      : s.name;
}

/** True if terrain stands between the camera and a point just above the ground. */
function hidden(W: World, rig: CameraRig, x: number, y: number, z: number): boolean {
  const c = rig.cam.position,
    dx = c.x - x,
    dy = c.y - y,
    dz = c.z - z,
    flat = Math.hypot(dx, dz);
  if (flat < 1e-3) return false;
  // Walk toward the camera in steps of about one cell, until the ray is above any peak.
  const n = Math.min(400, Math.floor(flat / 1.2));
  for (let q = 3; q < n; q++) {
    const t = q / n,
      ry = y + dy * t;
    if (ry > 70) break;
    const h = hAt(W, x + dx * t, z + dz * t);
    if (h === null) break;
    if (h > ry + 0.6) return true;
  }
  return false;
}

/** Settlement name labels: sized by tier, largest first, hidden when they would collide. */
export class Labels {
  private readonly els = new Map<Settlement, HTMLDivElement>();
  /** Called when a name is clicked, with the settlement and the click position. */
  onPick: (s: Settlement, x: number, y: number) => void = () => {};
  /** Called when a name is double-clicked. */
  onView: (s: Settlement) => void = () => {};
  constructor(
    private readonly root: HTMLElement,
    canvas: HTMLElement,
  ) {
    root.addEventListener('click', (e) => {
      for (const [s, el] of this.els)
        if (el === e.target) {
          this.onPick(s, e.clientX, e.clientY);
          return;
        }
    });
    root.addEventListener('dblclick', (e) => {
      for (const [s, el] of this.els)
        if (el === e.target) {
          this.onView(s);
          return;
        }
    });
    // Names sit above the canvas. Scrolling over one still pans and zooms the view.
    root.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        canvas.dispatchEvent(new WheelEvent('wheel', e));
      },
      { passive: false },
    );
  }

  update(W: World, rig: CameraRig, w: number, h: number): void {
    const live = new Set(W.setts);
    for (const [s, el] of this.els)
      if (!live.has(s)) {
        el.remove();
        this.els.delete(s);
      }
    const vis: [Settlement, HTMLDivElement, number, number][] = [];
    // A ruin's label sits over what is left of it, which may be off to one side of the old
    // center once the sea has taken part of the town.
    const ruinSpots = new Map<number, [number, number, number]>();
    for (let n = 0; n < W.lots.count; n++) {
      const si = W.lots.sett[n];
      if (!W.setts[si]?.ruin) continue;
      const k = W.lots.cell[n],
        at = ruinSpots.get(si) ?? [0, 0, 0];
      at[0] += k % N;
      at[1] += (k / N) | 0;
      at[2]++;
      ruinSpots.set(si, at);
    }
    for (let si = 0; si < W.setts.length; si++) {
      const s = W.setts[si];
      let el = this.els.get(s);
      if (!el) {
        el = document.createElement('div');
        el.className = 'lbl';
        this.root.appendChild(el);
        this.els.set(s, el);
      }
      const text = labelText(s);
      if (el.textContent !== text) el.textContent = text;
      // Ruins appear at the same zoom as hamlets, so a ruin is never named while the living
      // village beside it is not.
      const fav = s.id === W.favored;
      const show = s.ruin ? rig.viewH < 90 : fav || s.tier >= 1 || rig.viewH < 90;
      let ok = false;
      if (show) {
        const at = s.ruin ? ruinSpots.get(si) : undefined;
        if (at) LV.set(at[0] / at[2] - HALF, Math.max(0, W.HD[s.k]) + 2.5, at[1] / at[2] - HALF);
        else LV.set(s.i - HALF, Math.max(0, W.HD[s.k]) + 2.5, s.j - HALF);
        const wx = LV.x,
          wy = LV.y,
          wz = LV.z;
        LV.project(rig.cam);
        ok =
          LV.z <= 1 &&
          Math.abs(LV.x) <= 1.05 &&
          Math.abs(LV.y) <= 1.05 &&
          !hidden(W, rig, wx, wy, wz);
      }
      if (ok) vis.push([s, el, ((LV.x + 1) / 2) * w, ((1 - LV.y) / 2) * h]);
      else el.style.display = 'none';
    }
    // The favored town's name is placed first, so it is never the one hidden.
    const rank = (s: Settlement) => (s.id === W.favored ? 1e12 : s.pop);
    vis.sort((a, b) => rank(b[0]) - rank(a[0]));
    const boxes: number[][] = [];
    for (const [s, el, x, y] of vis) {
      const fs = s.ruin ? 11.5 : [11, 12.5, 15, 19][s.tier],
        // Text, the dot in front of it, and a little air.
        bw = (el.textContent || '').length * fs * 0.56 + fs + 10,
        bh = fs * 1.45,
        bx = x - bw / 2,
        by = y - bh;
      if (
        boxes.some((b) => bx < b[0] + b[2] && bx + bw > b[0] && by < b[1] + b[3] && by + bh > b[1])
      ) {
        el.style.display = 'none';
        continue;
      }
      boxes.push([bx, by, bw, bh]);
      el.style.display = 'block';
      const t = s.ruin ? 'r' : String(s.tier);
      if (el.dataset.t !== t) el.dataset.t = t;
      if (el.dataset.k !== s.type) el.dataset.k = s.type;
      const f = s.id === W.favored ? '1' : '0';
      if (el.dataset.f !== f) el.dataset.f = f;
      const hd = s.held ? '1' : '0';
      if (el.dataset.h !== hd) el.dataset.h = hd;
      el.style.transform = `translate(${x.toFixed(0)}px,${y.toFixed(0)}px) translate(-50%,-100%)`;
    }
  }

  clear(): void {
    for (const el of this.els.values()) el.remove();
    this.els.clear();
  }
}
