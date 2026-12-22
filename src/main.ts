import './ui/style.css';
import { CameraRig, hAt } from './render/camera';
import { DebugRenderer } from './render/debugRenderer';
import { type Quality, qualityByName } from './render/quality';
import { Renderer } from './render/renderer';
import type { WorldView } from './render/view';
import {
  type Command,
  HALF,
  type NudgeKind,
  N,
  NN,
  type SculptTool,
  type Settlement,
  TIERS,
  VM,
  biomeName,
} from './sim';
import { Input } from './ui/input';
import { Labels } from './ui/labels';
import { PerfReadout } from './ui/readout';
import { type Timeline, loadStored, saveStored } from './ui/store';
import { SimClient } from './worker/client';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const num = (id: string) => +$<HTMLInputElement>(id).value;

type Tool = SculptTool | 'look';
const TOOLS: [Tool, string][] = [
  ['mountain', 'Mountain'],
  ['hills', 'Hills'],
  ['lower', 'Lower'],
  ['smooth', 'Smooth'],
  ['flatten', 'Flatten'],
  ['look', 'Look'],
];

const canvas = $<HTMLCanvasElement>('c');
const params = new URLSearchParams(location.search);
// Robert's pick for the world a first visit opens on.
const startSeed = Number(params.get('seed')) || 467923;
// History runs in a worker. `sim.world` is the main thread's mirror of it.
const sim = new SimClient();
// The world from the last visit comes back, unless the address asks for a seed.
const stored = params.has('seed') ? null : await loadStored();
let timelines: Timeline[] = stored ? stored.timelines : [],
  currentId = stored ? stored.current : 1;
if (stored) await sim.restore(timelines.find((t) => t.id === currentId)!.save);
else await sim.load(startSeed);
// `?post=0` draws without the lens, bloom and grade, to see what they cost on a given machine.
const plain = (q: Quality): Quality =>
  params.get('post') === '0' ? { ...q, tiltShift: 0, bloom: false, grade: false } : q;
let quality = plain(
  qualityByName(params.get('quality') || localStorage.getItem('watershed.quality')),
);
// The M0 debug view stays reachable with ?view=debug.
// The WebGL2 backend is the default for now because it is the one the screenshots exercise.
// ?webgpu=1 switches to WebGPU where the browser has it.
const view: WorldView =
  params.get('view') === 'debug'
    ? new DebugRenderer(canvas)
    : await Renderer.create(canvas, quality, params.get('webgpu') !== '1');
if (params.get('view') === 'debug') $('subtitle').textContent = 'Debug view, M0';
const rig = new CameraRig(canvas, () => sim.world);
const labels = new Labels($('labels'), canvas);
const perf = new PerfReadout($('perf'), () => view.info());

let tool: Tool = 'mountain',
  stroke = false,
  busy = false,
  tps = 1,
  lastTps = 1,
  tod = 9.5,
  animT = 0,
  dayRun = true,
  running = true;
/** A nudge waiting for a click on the land, or none. */
let armed: NudgeKind | null = null;

/** Cinematic mode: full screen, interface put away, brush at rest. */
let cine = false;

// ---------- toast, clock, feed ----------
let toastTimer = 0;
function toast(m: string, ms?: number): void {
  clearTimeout(toastTimer);
  $('toast').textContent = m;
  if (ms) toastTimer = window.setTimeout(() => ($('toast').textContent = ''), ms);
}
let shownYear = -1,
  shownEvents = -1,
  feedStick = true;
$('feedlist').addEventListener('scroll', () => {
  const l = $('feedlist');
  feedStick = l.scrollHeight - l.scrollTop - l.clientHeight < 24;
});
function clockUI(): void {
  const W = sim.world;
  if (W.year !== shownYear) {
    shownYear = W.year;
    $('year').textContent = 'Year ' + W.year;
    if (!scrubbing) {
      const w = $<HTMLInputElement>('when');
      w.max = String(W.year);
      w.value = w.max;
    }
    let n = 0,
      p = 0;
    for (const s of W.setts)
      if (!s.ruin) {
        n++;
        p += s.pop;
      }
    $('stats').textContent = n
      ? `${n} ${n === 1 ? 'settlement' : 'settlements'} · ${(Math.round(p / 10) * 10).toLocaleString()} people`
      : 'Waiting for settlers';
  }
  if (W.events.length !== shownEvents) {
    shownEvents = W.events.length;
    // A running column, newest at the bottom, like a live chat. It stays at the bottom unless
    // the reader has scrolled up to look back.
    const list = $('feedlist');
    list.replaceChildren(
      ...W.events.slice(-80).map((e) => {
        const d = document.createElement('div'),
          yr = document.createElement('span');
        yr.className = 'yr';
        yr.textContent = String(e.year);
        d.append(yr, e.text);
        return d;
      }),
    );
    const last = W.events.at(-1);
    $('feedlast').textContent = last ? last.text : '';
    $('feed').classList.toggle('empty', !last);
    if (feedStick) list.scrollTop = list.scrollHeight;
  }
}
function setSpeed(v: number): void {
  tps = v;
  if (v) lastTps = v;
  sim.setSpeed(running && !document.hidden ? v : 0);
  for (const b of $('speed').children)
    b.classList.toggle('on', +(b as HTMLElement).dataset.s! === v);
}
$('speed').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (b) setSpeed(+b.dataset.s!);
});

// ---------- tools and sculpting ----------
$('tools').innerHTML = TOOLS.map(
  (t, i) => `<button data-t="${t[0]}" title="Key ${i + 1}">${t[1]}</button>`,
).join('');
function setTool(t: Tool): void {
  tool = t;
  for (const b of $('tools').children) b.classList.toggle('on', (b as HTMLElement).dataset.t === t);
  canvas.style.cursor = t === 'look' ? 'grab' : 'crosshair';
  arm(null);
  drawRing();
}
$('tools').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (b) setTool(b.dataset.t as Tool);
});
function drawRing(): void {
  view.setRing(
    sim.world,
    armed ? input.hit : tool === 'look' || cine ? null : input.hit,
    armed ? 2 : num('size'),
  );
}
function readout(): void {
  const hit = input.hit,
    W = sim.world;
  if (!hit) {
    $('readout').textContent = '';
    return;
  }
  const i = Math.round(hit.x + HALF),
    j = Math.round(hit.z + HALF);
  if (i < 0 || j < 0 || i >= N || j >= N) return;
  const k = j * N + i;
  $('readout').textContent =
    `${Math.round(Math.max(0, W.H[k]) * VM).toLocaleString()} m · ${biomeName(W, k)} · ` +
    `rain ${Math.round(W.RAIN[k] * 900)} mm · settler appeal ${Math.round(Math.min(1, W.SUIT[k]) * 100)}`;
}
function doUndo(): void {
  if (!sim.canUndo || busy) return;
  void sim.apply({ type: 'undo' });
  toast('Undone', 900);
}

const input = new Input(canvas, $('cmp'), {
  rig,
  isLookTool: () => !armed && (tool === 'look' || cine),
  isStroking: () => stroke,
  beginStroke() {
    const hit = input.hit;
    if (armed) {
      // A nudge takes one click. The feed says what came of it.
      if (hit && !busy)
        void sim.apply({ type: 'nudge', kind: armed, x: hit.x + HALF, z: hit.z + HALF });
      arm(null);
      return false;
    }
    if (busy || !hit || tool === 'look' || cine) return false;
    void sim.apply({ type: 'beginStroke', x: hit.x + HALF, z: hit.z + HALF });
    stroke = true;
    return true;
  },
  endStroke() {
    if (!stroke) return;
    stroke = false;
    toast('Rivers finding their way…');
    void sim.apply({ type: 'endStroke' }).then(() => toast(''));
  },
  cancelStroke() {
    stroke = false;
    void sim.apply({ type: 'undo' });
  },
  onHover() {
    drawRing();
    readout();
  },
  onLeave() {
    view.setRing(sim.world, null, 0);
    if (!input.hit) $('readout').textContent = '';
  },
  onKey(k, e) {
    if ((e.metaKey || e.ctrlKey) && k === 'z') {
      e.preventDefault();
      doUndo();
    } else if (k >= '1' && k <= '6') setTool(TOOLS[+k - 1][0]);
    else if (k === 'p') setSpeed(tps ? 0 : lastTps);
    else if (k === 'q') rig.azT += Math.PI / 2;
    else if (k === 'e') rig.azT -= Math.PI / 2;
    else if (k === '`') perf.toggle();
    else if (k === 'f') setCine(!cine);
    else if (k === 'm') rig.setMap(!rig.map);
    else if (k === 'escape' && armed) arm(null);
    else if (k === 'escape' && cine) setCine(false);
    else if (k === '[' || k === ']') {
      const s = $<HTMLInputElement>('size');
      s.value = String(+s.value + (k === '[' ? -2 : 2));
      sliderLabels();
      drawRing();
    }
  },
});

// ---------- nudges ----------
const NUDGE_ASK: Record<NudgeKind, string> = {
  town: 'Click open ground to found a town',
  abbey: 'Click open ground for an abbey',
  mine: 'Click open ground for a mine',
  harbor: 'Click a town on the water for harbor works',
  rail: 'Click a place to lay a railway from',
  bridge: 'Click the water where a bridge should cross',
};
function arm(kind: NudgeKind | null): void {
  if (armed === kind) return;
  armed = kind;
  for (const b of $('nudges').children)
    b.classList.toggle('on', (b as HTMLElement).dataset.n === kind);
  canvas.style.cursor = kind ? 'copy' : tool === 'look' || cine ? 'grab' : 'crosshair';
  toast(kind ? NUDGE_ASK[kind] + ' · Esc to leave it' : '');
}
$('nudges').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (b) arm(armed === b.dataset.n ? null : (b.dataset.n as NudgeKind));
});
setTool('mountain');

// ---------- panel ----------
const DIRS = ['North', 'Northeast', 'East', 'Southeast', 'South', 'Southwest', 'West', 'Northwest'];
function sliderLabels(): void {
  $('sizev').textContent = String(num('size'));
  $('strv').textContent = String(num('str'));
  $('windv').textContent = DIRS[Math.round(num('wind') / 45) % 8];
  const r = num('rain');
  $('rainv').textContent =
    r < 6 ? 'Arid' : r < 8 ? 'Dry' : r < 10 ? 'Normal' : r < 13 ? 'Wet' : 'Soaked';
  const t = num('temp');
  $('tempv').textContent =
    t < 42 ? 'Cold' : t < 54 ? 'Cool' : t < 66 ? 'Temperate' : t < 76 ? 'Warm' : 'Hot';
}
function fmtTod(t: number): string {
  const h = Math.floor(t) % 24,
    m = Math.floor((t - Math.floor(t)) * 12) * 5,
    hh = h % 12 || 12;
  return `${hh}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}
function climateFromSliders(): Command & { type: 'setClimate' } {
  return {
    type: 'setClimate',
    windB: (Math.round(num('wind') / 15) * 15) % 360,
    rainK: num('rain') / 10,
    tempK: num('temp') / 100,
  };
}
let climateTimer = 0;
for (const id of ['wind', 'rain', 'temp'])
  $(id).addEventListener('input', () => {
    sliderLabels();
    clearTimeout(climateTimer);
    climateTimer = window.setTimeout(() => {
      if (busy) return;
      void sim.apply(climateFromSliders());
    }, 140);
  });
for (const id of ['size', 'str']) $(id).addEventListener('input', sliderLabels);
$('undo').onclick = doUndo;
$('fold').onclick = () => {
  const f = $('panel').classList.toggle('folded');
  $('fold').textContent = f ? '+' : '–';
};
function setBusy(b: boolean): void {
  busy = b;
  for (const id of ['erode', 'new', 'undo', 'restart', 'when', 'branches'])
    $<HTMLInputElement>(id).disabled = b;
}
$('erode').onclick = () => {
  if (busy) return;
  setBusy(true);
  toast('Weathering…');
  void sim.apply({ type: 'weather' }).then(() => {
    setBusy(false);
    toast('');
  });
};
/** A different world is in the mirror: let everything that draws it start over. */
function worldChanged(): void {
  const W = sim.world;
  labels.clear();
  closeCard();
  view.invalidate();
  shownYear = shownEvents = -1;
  $('seedv').textContent = 'Seed ' + W.seed;
  // The climate sliders follow the world that came back.
  $<HTMLInputElement>('wind').value = String(W.windB);
  $<HTMLInputElement>('rain').value = String(Math.round(W.rainK * 10));
  $<HTMLInputElement>('temp').value = String(Math.round(W.tempK * 100));
  sliderLabels();
  branchUI();
}
async function loadWorld(seed: number): Promise<void> {
  // The climate sliders carry over to a new world, as in the prototype.
  const { windB, rainK, tempK } = climateFromSliders();
  await sim.load(seed, { windB, rainK, tempK });
  timelines = [];
  await keep();
  worldChanged();
}

// ---------- saving, rewinding and branches ----------
// A world is its seed plus everything done to it, so a save is small. The browser keeps the
// current history and the ones left behind by rewinding.
const MAX_TIMELINES = 8;
let scrubbing = false,
  savedAt = '';
/** Write the current history into its slot and store everything. */
async function keep(): Promise<void> {
  const save = await sim.save();
  let cur = timelines.find((t) => t.id === currentId);
  if (!cur) {
    currentId = 1 + Math.max(0, ...timelines.map((t) => t.id));
    cur = { id: currentId, name: 'First history', save };
    timelines.push(cur);
  }
  cur.save = save;
  savedAt = stamp();
  await saveStored({ v: 1, current: currentId, timelines });
}
/** Changes whenever history moves or the player does anything. */
const stamp = () => sim.world.tickCount + ':' + sim.commands;
function autosave(): void {
  // Nothing new since the last save: leave the disk alone.
  if (busy || stroke || !running || savedAt === stamp()) return;
  void keep().then(branchUI);
}
function branchUI(): void {
  const sel = $<HTMLSelectElement>('branches');
  sel.hidden = timelines.length < 2;
  sel.replaceChildren(
    ...timelines.map((t) => {
      const o = document.createElement('option');
      o.value = String(t.id);
      o.textContent = t.id === currentId ? t.name : `${t.name} · ${t.save.year}`;
      return o;
    }),
  );
  sel.value = String(currentId);
}
/** Go back to a year. The history being left stays in the list as it was. */
async function rewindTo(year: number): Promise<void> {
  if (busy) return;
  setBusy(true);
  toast(`Going back to ${year}…`);
  await keep();
  const id = 1 + Math.max(...timelines.map((t) => t.id));
  await sim.rewind(year);
  timelines.push({ id, name: `History ${id}, from ${sim.world.year}`, save: await sim.save() });
  currentId = id;
  // Keep the list short: the oldest history that is not this one goes first.
  while (timelines.length > MAX_TIMELINES)
    timelines.splice(
      timelines.findIndex((t) => t.id !== currentId),
      1,
    );
  await keep();
  worldChanged();
  setBusy(false);
  toast(`Year ${sim.world.year}. What you change now starts a new history`, 3200);
}
async function switchTo(id: number): Promise<void> {
  const t = timelines.find((x) => x.id === id);
  if (busy || !t || id === currentId) return branchUI();
  setBusy(true);
  toast('Returning to that history…');
  await keep();
  await sim.restore(t.save);
  currentId = id;
  await keep();
  worldChanged();
  setBusy(false);
  toast('');
}
{
  // History moves ten years at a time before 1500, so the slider does too. Letting go at the
  // far right end means staying in the present.
  const snap = (y: number) =>
    y >= sim.world.year - 3 ? sim.world.year : y < 1500 ? Math.round(y / 10) * 10 : y;
  const w = $<HTMLInputElement>('when');
  w.addEventListener('input', () => {
    scrubbing = true;
    $('whenv').textContent = snap(+w.value) < sim.world.year ? 'Back to ' + snap(+w.value) : '';
  });
  w.addEventListener('change', () => {
    const y = snap(+w.value);
    scrubbing = false;
    $('whenv').textContent = '';
    shownYear = -1;
    if (y < sim.world.year) void rewindTo(y);
  });
  $<HTMLSelectElement>('branches').onchange = (e) =>
    void switchTo(+(e.target as HTMLSelectElement).value);
}
window.setInterval(autosave, 10000);
function newWorld(seed: number): void {
  setBusy(true);
  toast('Raising a world…');
  void loadWorld(seed).then(() => {
    setBusy(false);
    toast('');
  });
}
$('new').onclick = () => newWorld(1 + Math.floor(Math.random() * 1e6));
$('restart').onclick = () => {
  if (busy) return;
  void sim.apply({ type: 'restartHistory' });
  toast('History cleared', 1200);
};
$('zin').onclick = () => rig.zoomAt(0.7, innerWidth / 2, innerHeight / 2);
$('zout').onclick = () => rig.zoomAt(1 / 0.7, innerWidth / 2, innerHeight / 2);
$<HTMLInputElement>('tod').addEventListener('input', () => {
  tod = num('tod');
  $('todv').textContent = fmtTod(tod);
});
const qualitySel = $<HTMLSelectElement>('quality');
qualitySel.value = quality.name;
qualitySel.onchange = () => {
  quality = plain(qualityByName(qualitySel.value));
  localStorage.setItem('watershed.quality', quality.name);
  view.setQuality(quality);
};
const seasonSel = $<HTMLSelectElement>('season');
seasonSel.onchange = () => view.setSeason(seasonSel.value as 'summer' | 'autumn' | 'winter');
$('daybtn').onclick = () => {
  dayRun = !dayRun;
  $('daybtn').classList.toggle('on', dayRun);
  $('daybtn').textContent = dayRun ? 'Day passing' : 'Sky paused';
};

// ---------- story feed ----------
function foldFeed(f: boolean): void {
  $('feed').classList.toggle('folded', f);
  $('feedfold').setAttribute('aria-expanded', String(!f));
  $('feedfold').querySelector('.chev')!.textContent = f ? '+' : '–';
  localStorage.setItem('watershed.feed', f ? 'folded' : 'open');
  if (!f) $('feedlist').scrollTop = $('feedlist').scrollHeight;
}
$('feedfold').onclick = () => foldFeed(!$('feed').classList.contains('folded'));
foldFeed(localStorage.getItem('watershed.feed') === 'folded');

// ---------- cinematic mode ----------
// Full screen with the interface put away. The camera still moves; the brush rests.
let cineTimer = 0;
function setCine(on: boolean): void {
  if (on === cine) return;
  cine = on;
  document.body.classList.toggle('cine', on);
  closeCard();
  drawRing();
  $('readout').textContent = '';
  canvas.style.cursor = on || tool === 'look' ? 'grab' : 'crosshair';
  clearTimeout(cineTimer);
  $('cinenote').classList.toggle('show', on);
  if (on) cineTimer = window.setTimeout(() => $('cinenote').classList.remove('show'), 2600);
  // Some browsers have no full screen (iPhone Safari). The interface still hides there.
  if (on) void document.documentElement.requestFullscreen?.().catch(() => {});
  else if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
}
// Esc leaves full screen on its own; follow it out.
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && cine) setCine(false);
});
$('cine').onclick = () => setCine(true);
$('map').onclick = () => rig.setMap(!rig.map);

// ---------- town card ----------
// Clicking a name opens a small card. A living town can be favored there, one at a time.
let picked: Settlement | null = null,
  cardKey = '';
const KIND_WORD: Record<string, string> = {
  mine: 'Mining camp',
  beach: 'Seaside resort',
  ski: 'Ski resort',
  pass: 'Waystation',
  abbey: 'Abbey',
};
function townCard(): void {
  const W = sim.world,
    s = picked;
  if (!s || !W.setts.includes(s)) {
    picked = null;
    $('town').hidden = true;
    return;
  }
  const fav = s.id === W.favored,
    can = !s.ruin && s.type === 'town',
    people = Math.round(s.pop / 10) * 10,
    key = [s.id, fav, can, people, s.tier, s.ruinKind, s.held].join();
  if (key === cardKey) return;
  cardKey = key;
  const tier = TIERS[s.tier];
  $('tname').textContent = s.name;
  $('tinfo').textContent = s.ruin
    ? s.ruinKind === 'ghost'
      ? 'A ghost town now'
      : 'Ruins'
    : `${s.type === 'town' ? tier[0].toUpperCase() + tier.slice(1) : KIND_WORD[s.type]} · ${people.toLocaleString()} people`;
  $('tnote').textContent = fav
    ? 'The region looks to this town.'
    : s.held
      ? 'Held back. It stays a small place.'
      : can
        ? 'Favor it and the region will look to it: more people, more roads, and the railway first.'
        : '';
  $('tnote').hidden = !fav && !can && !s.held;
  $('favor').hidden = !can;
  $('favor').textContent = fav ? 'Let it go its own way' : 'Favor this town';
  $('favor').classList.toggle('on', fav);
  $('hold').hidden = s.ruin;
  $('hold').textContent = s.held ? 'Let it grow' : 'Hold it back';
  $('hold').classList.toggle('on', s.held);
  $('abandon').textContent = s.ruin ? 'Clear the ruins' : 'Remove it';
}
function closeCard(): void {
  picked = null;
  $('town').hidden = true;
}
labels.onPick = (s, x, y) => {
  picked = s;
  cardKey = '';
  const el = $('town');
  el.hidden = false;
  townCard();
  const w = el.offsetWidth,
    h = el.offsetHeight;
  el.style.left = Math.max(8, Math.min(innerWidth - w - 8, x - w / 2)) + 'px';
  // Above the name where there is room, so the card does not sit on the town itself.
  el.style.top = (y - h - 22 >= 8 ? y - h - 22 : Math.min(innerHeight - h - 8, y + 14)) + 'px';
};
/** Glide to a pleasing low view of a place, facing the middle of the land, framed to its size. */
function viewTown(s: Settlement): void {
  const x = s.i - HALF,
    z = s.j - HALF,
    el = 0.36;
  // Look inward: stand on the far side of the place from the middle of the land, so the
  // island fills the background. A place at the very middle takes its clearest side.
  const W = sim.world;
  let cx = 0,
    cz = 0,
    cn = 0;
  for (let k = 0; k < NN; k++)
    if (W.H[k] > 0) {
      cx += k % N;
      cz += (k / N) | 0;
      cn++;
    }
  const dx = cn ? s.i - cx / cn : 0,
    dz = cn ? s.j - cz / cn : 0;
  const az = Math.hypot(dx, dz) > 6 ? Math.atan2(dx, dz) : debug.clearAz(x, z, el);
  rig.flyTo(x, z, az, el, Math.min(60, 20 + Math.sqrt(s.nbDrawn) * 1.6));
  closeCard();
}
labels.onView = viewTown;
$('tview').onclick = () => {
  if (picked) viewTown(picked);
};
// A double-click on the land does the same for the nearest place, when the brush is at rest.
canvas.addEventListener('dblclick', (e) => {
  if (tool !== 'look' && !cine) return;
  const hit = rig.pick(e.clientX, e.clientY);
  if (!hit) return;
  let best: Settlement | null = null,
    bd = 6;
  for (const s of sim.world.setts) {
    const d = Math.hypot(s.i - HALF - hit.x, s.j - HALF - hit.z);
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  if (best) viewTown(best);
});
$('tclose').onclick = closeCard;
$('favor').onclick = () => {
  if (!picked) return;
  void sim.apply({ type: 'favor', id: picked.id === sim.world.favored ? 0 : picked.id });
};
$('hold').onclick = () => {
  if (picked) void sim.apply({ type: 'hold', id: picked.id, on: !picked.held });
};
$('abandon').onclick = () => {
  if (picked) void sim.apply({ type: 'abandon', id: picked.id });
  closeCard();
};
canvas.addEventListener('pointerdown', closeCard);
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeCard();
});

// ---------- loop ----------
function resize(): void {
  view.resize();
}
addEventListener('resize', resize);
resize();

/** Draw one frame of the current state. */
function draw(now: number, force = false): void {
  const W = sim.world;
  view.setSky(tod);
  view.setTime(animT);
  rig.place();
  view.sync(W, now, force);
  view.shaping = stroke;
  view.render(rig);
  $('needle').style.transform = `rotate(${rig.az}rad)`;
  labels.update(W, rig, canvas.clientWidth, canvas.clientHeight);
  clockUI();
  townCard();
  $('map').classList.toggle('on', rig.map);
}

let lt = performance.now(),
  todShown = 0;
function frame(now: number): void {
  if (!running) return;
  const raw = now - lt,
    dt = Math.min(0.05, raw / 1000);
  lt = now;
  const W = sim.world;
  input.applyKeys(dt);
  rig.update(dt);
  // Water and clouds move on their own clock, which stands still while the loop is stopped.
  animT += dt;
  if (dayRun) {
    tod = (tod + (dt * 24) / 360) % 24;
    if (now - todShown > 500) {
      todShown = now;
      $<HTMLInputElement>('tod').value = String(tod);
      $('todv').textContent = fmtTod(tod);
    }
  }
  rig.place();
  if (stroke && input.lastPt && tool !== 'look') {
    input.hit = rig.pick(input.lastPt.x, input.lastPt.y);
    const hit = input.hit;
    if (hit) {
      const radius = num('size'),
        x = hit.x + HALF,
        z = hit.z + HALF;
      void sim.apply({ type: 'sculpt', tool, x, z, radius, strength: num('str') / 5, dt });
      view.updateRegion(
        W,
        Math.floor(x - radius) - 2,
        Math.floor(z - radius) - 2,
        Math.ceil(x + radius) + 2,
        Math.ceil(z + radius) + 2,
      );
      drawRing();
    }
  }
  draw(now);
  perf.record(raw, sim.simMs, now);
  requestAnimationFrame(frame);
}

sliderLabels();
$('seedv').textContent = 'Seed ' + startSeed;
toast('');
setSpeed(tps);
// History rests while the tab is hidden, as it did when it ran on the frame loop.
document.addEventListener('visibilitychange', () => {
  setSpeed(tps);
  if (document.hidden) autosave();
});
if (stored) worldChanged();
else void keep();
requestAnimationFrame(frame);

// ---------- stepped clock for screenshots and debugging ----------
interface SceneInfo {
  name: string;
  note: string;
}
const debug = {
  get sim() {
    return sim;
  },
  rig,
  /** Stop the draw loop and the history clock, so both move only on request. */
  stop() {
    running = false;
    sim.setSpeed(0);
  },
  start() {
    if (running) return;
    running = true;
    lt = performance.now();
    sim.setSpeed(tps);
    requestAnimationFrame(frame);
  },
  load(seed: number): Promise<void> {
    return loadWorld(seed);
  },
  /** Switch preset, with optional overrides of single settings, for comparing effects. */
  setQuality(name: string, over: Partial<Quality> = {}): void {
    quality = { ...qualityByName(name), ...over };
    view.setQuality(quality);
  },
  apply(cmd: Command): Promise<void> {
    return sim.apply(cmd);
  },
  /** Go back to a year of this history, as the time slider does. */
  rewind(year: number): Promise<void> {
    return rewindTo(year);
  },
  /** Store the world now, as the autosave does. */
  keep(): Promise<void> {
    return keep().then(branchUI);
  },
  get histories() {
    return timelines;
  },
  /** Run history for a number of ticks and wait for the result. */
  runTicks(ticks: number): Promise<void> {
    return sim.run({ ticks });
  },
  /** Of eight compass directions, the one with the clearest line of sight down to a point. */
  clearAz(x: number, z: number, el: number): number {
    const W = sim.world,
      h0 = Math.max(hAt(W, x, z) ?? 0, 0);
    let best = 0,
      bestBlock = Infinity;
    for (let n = 0; n < 8; n++) {
      const az = Math.PI * 0.25 + (n * Math.PI) / 4;
      let block = 0;
      for (let d = 2; d <= 60; d += 2) {
        const h = Math.max(hAt(W, x + Math.sin(az) * d, z + Math.cos(az) * d) ?? 0, 0);
        block = Math.max(block, h - h0 - d * Math.tan(el));
      }
      if (block < bestBlock - 1e-9) {
        bestBlock = block;
        best = az;
      }
    }
    return best;
  },
  runTo(year: number): Promise<void> {
    return sim.run({ untilYear: year });
  },
  setTod(t: number) {
    tod = t;
    $<HTMLInputElement>('tod').value = String(t);
    $('todv').textContent = fmtTod(t);
  },
  draw() {
    draw(performance.now(), true);
  },
  setSeason(s: 'summer' | 'autumn' | 'winter') {
    seasonSel.value = s;
    view.setSeason(s);
  },
  /** Point the camera and the sun at one of the fixed scenes, then draw it. */
  scene(name: string): SceneInfo {
    const W = sim.world;
    const at = (k: number) => ({ x: (k % N) - HALF, z: ((k / N) | 0) - HALF });
    let note = '';
    if (name === 'overview-noon') {
      this.setTod(12);
      rig.jump(0, 0, Math.PI * 0.25, 0.7, 300);
      note = `${W.setts.length} settlements in ${W.year}`;
    } else if (name === 'city-golden' || name === 'city-night') {
      const live = W.setts.filter((s) => !s.ruin).sort((a, b) => b.pop - a.pop);
      const c = live[0];
      this.setTod(name === 'city-golden' ? 18.6 : 22.5);
      if (c) rig.jump(c.i - HALF, c.j - HALF, this.clearAz(c.i - HALF, c.j - HALF, 0.3), 0.3, 30);
      note = c ? `${c.name}, ${Math.round(c.pop).toLocaleString()} people` : 'no settlements yet';
    } else if (name === 'river-mouth') {
      let best = -1;
      for (let k = 0; k < NN; k++)
        if (W.KIND[k] === 3 && W.FEAT[k] & 1 && (best < 0 || W.ACC[k] > W.ACC[best])) best = k;
      this.setTod(10);
      if (best >= 0) {
        const p = at(best);
        rig.jump(p.x, p.z, Math.PI * 0.25, 0.6, 56);
      }
      note = best >= 0 ? `largest river mouth, flow ${Math.round(W.ACC[best])}` : 'no river mouth';
    } else if (name === 'ski-range') {
      const ski = W.setts.find((s) => s.type === 'ski' && !s.ruin);
      let k = ski ? ski.k : 0;
      if (!ski) for (let q = 0; q < NN; q++) if (W.H[q] > W.H[k]) k = q;
      this.setTod(14);
      const p = at(k);
      if (ski && ski.lifts && ski.lifts.length) {
        // Aim between the resort and the top of its first lift.
        const q = at(ski.lifts[0]);
        p.x = (p.x + q.x) / 2;
        p.z = (p.z + q.z) / 2;
      }
      rig.jump(p.x, p.z, this.clearAz(p.x, p.z, 0.36), 0.36, 90);
      note = ski ? `${ski.name} ski resort` : 'highest peak, no ski resort in this history';
    } else throw new Error('unknown scene ' + name);
    const gh = hAt(W, rig.tgt.x, rig.tgt.z);
    rig.tgt.y = gh === null ? 0 : Math.max(gh, 0);
    this.draw();
    return { name, note };
  },
};
declare global {
  interface Window {
    __watershed: typeof debug;
  }
}
window.__watershed = debug;
