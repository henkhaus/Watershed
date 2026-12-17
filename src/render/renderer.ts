import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  DirectionalLight,
  Fog,
  HemisphereLight,
  PCFShadowMap,
  SRGBColorSpace,
  Scene,
  WebGPURenderer,
} from 'three/webgpu';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { N, type World } from '../sim';
import type { CameraRig } from './camera';
import { Props } from './props';
import type { Quality } from './quality';
import { SkyDome, skyAt } from './sky/sky';
import { Fields } from './terrain/fields';
import { Terrain } from './terrain/terrain';
import type { WorldView } from './view';

// Tuning for the linear, tone-mapped pipeline. The day cycle's colors come from the prototype.
const EXPOSURE = 0.85;
const SUN_STRENGTH = 4.0;
const AMBIENT_STRENGTH = 2.2;
// How much of the ambient and moon light is left at full night. Deep blue, still readable.
const NIGHT_AMBIENT = 0.42;
const NIGHT_MOON = 0.7;

/**
 * The M1 renderer: WebGPU with a WebGL2 fallback, AgX tone mapping, GPU-displaced chunked
 * terrain, cascaded soft shadows, baked terrain occlusion and the day cycle.
 * It reads the world and never writes it.
 */
export class Renderer implements WorldView {
  dayF = 1;
  private readonly scene = new Scene();
  private readonly fields = new Fields();
  private readonly terrain: Terrain;
  private readonly props: Props;
  private readonly sky = new SkyDome();
  private readonly sun = new DirectionalLight(0xffffff, 1);
  private readonly hemi = new HemisphereLight(0xffffff, 0x888888, 1);
  private readonly fog = new Fog(0xffffff, 600, 1500);
  private csm: CSMShadowNode | null = null;
  private seen = { terrain: -1, overlay: -1, routes: -1, lots: -1 };
  private treesDirty = true;
  private lastTrees = -1e9;
  private propsStale = false;

  private constructor(
    private readonly renderer: WebGPURenderer,
    private q: Quality,
  ) {
    this.terrain = new Terrain(this.fields, q.chunkQuads);
    this.props = new Props(this.scene, this.fields, q);
    this.scene.add(this.terrain.group, this.sky.mesh, this.hemi, this.sun, this.sun.target);
    this.scene.fog = this.fog;
    this.applyShadows();
    this.applyQualityUniforms();
  }

  /** Create and initialize. WebGPU is used when the browser has it, otherwise WebGL2. */
  static async create(
    canvas: HTMLCanvasElement,
    q: Quality,
    forceWebGL: boolean,
  ): Promise<Renderer> {
    const renderer = new WebGPURenderer({ canvas, antialias: q.antialias, forceWebGL });
    await renderer.init();
    const dbg = new URLSearchParams(location.search);
    renderer.toneMapping = dbg.get('tm') === 'agx' ? AgXToneMapping : ACESFilmicToneMapping;
    renderer.toneMappingExposure = Number(dbg.get('exp')) || EXPOSURE;
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    return new Renderer(renderer, q);
  }

  info(): string {
    const backend = (this.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend
      ? 'WebGPU'
      : 'WebGL2';
    return `${backend} · ${this.q.label}`;
  }

  private applyQualityUniforms(): void {
    this.terrain.detailOn.value = this.q.detail ? 1 : 0;
    this.terrain.aoOn.value = this.q.ao ? 1 : 0;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.q.pixelRatioCap));
  }

  private applyShadows(): void {
    const q = this.q,
      sun = this.sun;
    if (this.csm) {
      this.csm.dispose();
      this.csm = null;
    }
    sun.castShadow = q.cascades > 0;
    if (!sun.castShadow) return;
    sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 1400;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.35;
    sun.shadow.radius = 2.5;
    this.csm = new CSMShadowNode(sun, {
      cascades: q.cascades,
      maxFar: 800,
      mode: 'practical',
      lightMargin: 300,
    });
    this.csm.fade = true;
    sun.shadow.shadowNode = this.csm;
  }

  setQuality(q: Quality): void {
    const shadowsChanged =
      q.cascades !== this.q.cascades || q.shadowMapSize !== this.q.shadowMapSize;
    this.q = q;
    this.terrain.setResolution(q.chunkQuads);
    this.props.setQuality(q);
    this.applyQualityUniforms();
    if (shadowsChanged) {
      this.applyShadows();
      // Lit materials bake the shadow setup into their shaders, so they need a rebuild.
      this.scene.traverse((o) => {
        const m = (o as { material?: { needsUpdate: boolean } }).material;
        if (m) m.needsUpdate = true;
      });
    }
    this.propsStale = true;
    this.resize();
  }

  resize(): void {
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  updateRegion(W: World, i0: number, j0: number, i1: number, j1: number): void {
    this.fields.updateTerrain(W, i0, j0, i1, j1);
  }

  sync(W: World, now: number, force = false): void {
    const rev = W.rev,
      seen = this.seen,
      stale = this.propsStale;
    const terrain = rev.terrain !== seen.terrain || stale,
      overlay = rev.overlay !== seen.overlay;
    this.terrain.tempK.value = W.tempK;
    if (terrain) {
      this.fields.updateTerrain(W, 0, 0, N - 1, N - 1);
      this.props.updateLakes(W);
    }
    if (terrain || overlay) {
      this.fields.updateOverlay(W);
      this.treesDirty = true;
    }
    if (terrain || rev.routes !== seen.routes) this.props.updateLines(W);
    if (terrain || rev.lots !== seen.lots) this.props.updateBuildings(W);
    if (this.treesDirty && (force || terrain || now - this.lastTrees > 1500)) {
      this.props.updateTrees(W);
      this.treesDirty = false;
      this.lastTrees = now;
    }
    this.seen = { ...rev };
    this.propsStale = false;
  }

  invalidate(): void {
    this.seen = { terrain: -1, overlay: -1, routes: -1, lots: -1 };
  }

  setSky(tod: number): void {
    const s = skyAt(tod);
    this.dayF = s.dayF;
    this.sky.update(s);
    // The shadow-casting light is the sun by day and the moon by night. It dims to nothing at
    // the moment they swap, so the change of direction is never seen.
    const swap = Math.min(1, Math.abs(s.dayF - 0.5) * 4);
    // Light colors are used as linear values. Decoding them as sRGB would crush the ambient
    // light the prototype's look depends on. Sky and fog are display colors and are decoded.
    this.sun.color.setRGB(s.sunColor[0], s.sunColor[1], s.sunColor[2]);
    const night = 1 - s.dayF;
    this.sun.intensity = SUN_STRENGTH * swap * (1 + (NIGHT_MOON - 1) * night);
    this.sun.userData.dir = s.light;
    this.hemi.color.setRGB(s.skyAmbient[0], s.skyAmbient[1], s.skyAmbient[2]);
    this.hemi.groundColor.setRGB(s.groundAmbient[0], s.groundAmbient[1], s.groundAmbient[2]);
    this.hemi.intensity = AMBIENT_STRENGTH * (1 + (NIGHT_AMBIENT - 1) * night);
    this.fog.color.setRGB(s.horizon[0], s.horizon[1], s.horizon[2], SRGBColorSpace);
    this.props.lineDim.value = 0.35 + 0.65 * s.dayF;
    this.props.lightsOn.value = s.lightsOn;
  }

  setRing(W: World, at: { x: number; z: number } | null, radius: number): void {
    this.props.setRing(W, at, radius);
  }

  render(rig: CameraRig): void {
    const cam = rig.cam;
    this.fog.near = rig.dist + 140;
    this.fog.far = rig.dist + 1700;
    this.sky.mesh.position.copy(cam.position);
    const dir = this.sun.userData.dir as { x: number; y: number; z: number } | undefined;
    if (dir) {
      this.sun.target.position.copy(rig.tgt);
      this.sun.position.set(
        rig.tgt.x + dir.x * 400,
        rig.tgt.y + dir.y * 400,
        rig.tgt.z + dir.z * 400,
      );
      this.sun.updateMatrixWorld();
      this.sun.target.updateMatrixWorld();
    }
    if (this.csm) {
      // Shadows only need to reach as far as the land in view.
      this.csm.maxFar = Math.min(1400, rig.dist * 1.9 + 120);
      if (this.csm.camera) this.csm.updateFrustums();
    }
    this.renderer.render(this.scene, cam);
  }
}
