import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  Color,
  DirectionalLight,
  HemisphereLight,
  PCFShadowMap,
  SRGBColorSpace,
  Scene,
  Vector2,
  Vector3,
  WebGPURenderer,
} from 'three/webgpu';
import * as TSL from 'three/tsl';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { N, type World } from '../sim';
import type { CameraRig } from './camera';
import { Networks } from './networks/networks';
import { Props } from './props';
import type { Quality } from './quality';
import { CLOUD_ALTITUDE, Clouds } from './sky/clouds';
import { SkyDome, skyAt } from './sky/sky';
import { Fields } from './terrain/fields';
import { displayHeight } from './terrain/heightField';
import { Terrain } from './terrain/terrain';
import type { WorldView } from './view';
import { Post } from './post/post';
import { Towns } from './towns/towns';
import { Grass } from './vegetation/grass';
import { type Season, Trees } from './vegetation/trees';
import { Water } from './water/water';

// Nodes are typed loosely here for the same reason as in the terrain material.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;
const {
  clamp,
  dot,
  exp,
  float,
  fog,
  max,
  mix,
  normalize,
  positionView,
  positionWorld,
  smoothstep,
  uniform,
} = TSL as unknown as Record<string, Node>;

// Tuning for the linear, tone-mapped pipeline. The day cycle's colors come from the prototype.
const EXPOSURE = 0.85;
const SUN_STRENGTH = 4.0;
const AMBIENT_STRENGTH = 2.2;
// How much of the ambient and moon light is left at full night. Deep blue, still readable.
const NIGHT_AMBIENT = 0.42;
const NIGHT_MOON = 0.7;
// How dark the ground gets under full cloud, as a share of the sun's light.
const CLOUD_SHADE = 0.85;

/**
 * The renderer: WebGPU with a WebGL2 fallback, filmic tone mapping, GPU-displaced chunked
 * terrain, cascaded soft shadows, baked terrain occlusion, water, haze, clouds and the day cycle.
 * It reads the world and never writes it.
 */
export class Renderer implements WorldView {
  dayF = 1;
  private readonly scene = new Scene();
  private readonly fields = new Fields();
  private readonly terrain: Terrain;
  private readonly props: Props;
  private readonly water: Water;
  private readonly trees: Trees;
  private readonly grass: Grass;
  private readonly towns: Towns;
  private readonly post: Post;
  /** True while a sculpt stroke is in progress. The lens clears so the brush stays sharp. */
  shaping = false;
  private readonly networks: Networks;
  private world: World | null = null;
  private now = 0;
  private readonly clouds = new Clouds();
  private readonly sky = new SkyDome(this.clouds);
  private readonly sun = new DirectionalLight(0xffffff, 1);
  private readonly hemi = new HemisphereLight(0xffffff, 0x888888, 1);
  // The sun's color times its strength. The light node below multiplies cloud shade into it.
  private readonly sunLit = uniform(new Color());
  private readonly cloudShade = uniform(CLOUD_SHADE);
  private readonly cloudOffset = uniform(new Vector2());
  // Haze.
  private readonly hazeColor = uniform(new Color());
  private readonly hazeGlow = uniform(new Color());
  private readonly hazeSun = new Vector3(0, 1, 0);
  /** Direction to the sun in view space, refreshed every frame. */
  private readonly hazeSunView = uniform(new Vector3(0, 1, 0));
  private readonly hazeNear = uniform(200);
  private readonly hazeDensity = uniform(0.001);
  private readonly hazeFar = uniform(2000);
  private readonly hazeFarStart = uniform(800);
  private csm: CSMShadowNode | null = null;
  private seen = { terrain: -1, overlay: -1, routes: -1, lots: -1 };
  private propsStale = false;

  private constructor(
    private readonly renderer: WebGPURenderer,
    private q: Quality,
  ) {
    this.terrain = new Terrain(this.fields, q.chunkQuads);
    this.props = new Props(this.scene);
    this.water = new Water(this.scene, this.fields);
    const ground = (gx: number, gz: number) =>
      displayHeight(
        this.fields.heightData,
        this.fields.detailData,
        this.fields.mask,
        this.q.detail,
        gx,
        gz,
      );
    this.trees = new Trees(q, ground);
    this.grass = new Grass(q, ground, this.trees.time, this.trees.windOn);
    this.post = new Post(renderer, this.scene);
    this.towns = new Towns(ground);
    this.networks = new Networks(ground);
    this.towns.setShadows(this.q.townShadows);
    this.networks.setDetail(this.q.routeDetail);
    this.scene.add(this.trees.group, this.grass.group, this.towns.group, this.networks.group);
    this.scene.add(this.terrain.group, this.sky.mesh, this.hemi, this.sun, this.sun.target);

    // Cloud shadows: the sun's light is dimmed where the cloud field sits between it and the
    // ground. Everything the sun lights picks this up, so land, water, trees and towns agree.
    const shade = this.clouds.cover(positionWorld.xz.add(this.cloudOffset));
    (this.sun as unknown as { colorNode: Node }).colorNode = this.sunLit.mul(
      float(1).sub(shade.mul(this.cloudShade)),
    );

    // Aerial perspective: haze that thickens with distance and toward low ground, takes the
    // color of the horizon and warms toward the sun. Far water dissolves into the sky.
    const d = positionView.length();
    const low = mix(1.5, 0.55, smoothstep(0, 30, positionWorld.y));
    const haze = float(1)
      .sub(exp(max(d.sub(this.hazeNear), 0).mul(this.hazeDensity).mul(low).negate()))
      .mul(0.7);
    const farFade = smoothstep(this.hazeFarStart, this.hazeFar, d);
    // Built in view space and without pow: on instanced meshes the world-space form of this
    // term came out undefined and turned trees pale at night.
    const t1 = max(dot(normalize(positionView), this.hazeSunView), 0);
    const toward = t1.mul(t1).mul(t1).mul(t1).mul(t1);
    (this.scene as unknown as { fogNode: Node }).fogNode = fog(
      this.hazeColor.add(this.hazeGlow.mul(toward)),
      clamp(max(haze, farFade), 0, 1),
    );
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
    const r = this.renderer.info.render;
    return `${backend} · ${this.q.label} · ${r.drawCalls} draws · ${(r.triangles / 1e6).toFixed(2)} M tris`;
  }

  private applyQualityUniforms(): void {
    this.terrain.detailOn.value = this.q.detail ? 1 : 0;
    this.terrain.aoOn.value = this.q.ao ? 1 : 0;
    this.water.ripplesOn.value = this.q.ripples ? 1 : 0;
    this.water.foamOn.value = this.q.foam ? 1 : 0;
    this.water.setDetail(this.q.detail);
    this.sky.cloudsOn.value = this.q.clouds ? 1 : 0;
    this.cloudShade.value = this.q.cloudShadows ? CLOUD_SHADE : 0;
    // Retro draws a third of the CSS size whatever the display, as the prototype did.
    this.renderer.setPixelRatio(
      this.q.retro
        ? this.q.renderScale
        : Math.min(window.devicePixelRatio || 1, this.q.pixelRatioCap) * this.q.renderScale,
    );
    this.renderer.domElement.style.imageRendering = this.q.retro ? 'pixelated' : '';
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
    this.trees.setQuality(q);
    this.grass.setQuality(q);
    this.towns.setShadows(q.townShadows);
    this.networks.setDetail(q.routeDetail);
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

  sync(W: World, now: number, _force = false): void {
    const rev = W.rev,
      seen = this.seen,
      stale = this.propsStale;
    const terrain = rev.terrain !== seen.terrain || stale,
      overlay = rev.overlay !== seen.overlay;
    this.terrain.tempK.value = W.tempK;
    if (terrain) {
      this.fields.updateTerrain(W, 0, 0, N - 1, N - 1);
      this.water.update(W);
    }
    // Routes first: they say which road cells run through tunnels, and the ground leaves its
    // road tint off there.
    if (terrain || rev.routes !== seen.routes) this.networks.updateRoutes(W);
    if (terrain || overlay) {
      this.fields.updateOverlay(W, this.networks.tunnelCells);
      this.trees.update(W, terrain);
      this.grass.invalidate();
    }
    this.world = W;
    this.now = now;
    if (terrain || rev.lots !== seen.lots) {
      this.towns.update(W);
      this.networks.updateLifts(W);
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
    const night = 1 - s.dayF;
    const strength = SUN_STRENGTH * swap * (1 + (NIGHT_MOON - 1) * night);
    this.sunLit.value.setRGB(s.sunColor[0], s.sunColor[1], s.sunColor[2]).multiplyScalar(strength);
    this.sun.userData.dir = s.light;
    this.cloudOffset.value
      .set(s.light.x, s.light.z)
      .multiplyScalar(CLOUD_ALTITUDE / Math.max(s.light.y, 0.25));
    this.hemi.color.setRGB(s.skyAmbient[0], s.skyAmbient[1], s.skyAmbient[2]);
    this.hemi.groundColor.setRGB(s.groundAmbient[0], s.groundAmbient[1], s.groundAmbient[2]);
    this.hemi.intensity = AMBIENT_STRENGTH * (1 + (NIGHT_AMBIENT - 1) * night);
    this.hazeColor.value.setRGB(s.horizon[0], s.horizon[1], s.horizon[2], SRGBColorSpace);
    // A warm glow in the haze toward a low sun. Nothing at noon or at night.
    this.hazeGlow.value.setRGB(0.5, 0.3, 0.12).multiplyScalar(s.gold * 0.9);
    this.hazeSun.copy(s.sun);
    this.water.setSky(
      new Color().setRGB(s.zenith[0], s.zenith[1], s.zenith[2], SRGBColorSpace),
      this.hazeColor.value,
    );
    this.post.setTime(tod);
    this.towns.lightsOn.value = s.lightsOn;
    this.terrain.lightsOn.value = s.lightsOn;
  }

  setTime(t: number): void {
    this.clouds.time.value = t;
    this.trees.time.value = t;
    this.water.time.value = t;
    this.sky.time.value = t;
  }

  setSeason(season: Season): void {
    this.trees.setSeason(season);
    this.grass.setSeason(season);
    this.towns.setSeason(season === 'winter');
    this.terrain.autumn.value = season === 'autumn' ? 1 : 0;
    this.terrain.winter.value = season === 'winter' ? 1 : 0;
    // Crown colors are per tree, so the trees are rebuilt.
    this.propsStale = true;
  }

  setRing(W: World, at: { x: number; z: number } | null, radius: number): void {
    this.props.setRing(W, at, radius);
  }

  render(rig: CameraRig): void {
    const cam = rig.cam;
    // Haze starts a little beyond what the camera is looking at, so the subject stays clear.
    this.hazeNear.value = rig.dist * 1.05 + 30;
    this.hazeDensity.value = 1 / (rig.dist * 3 + 480);
    this.hazeFar.value = rig.dist + 1900;
    // Map mode looks down a long lens from far away; the fade must still start beyond the land.
    this.hazeFarStart.value = Math.max(this.hazeFar.value * 0.4, rig.dist * 1.1 + 200);
    cam.updateMatrixWorld();
    this.hazeSunView.value.copy(this.hazeSun).transformDirection(cam.matrixWorldInverse);
    this.sky.mesh.position.copy(cam.position);
    this.trees.frame(cam.position);
    if (this.world) this.grass.frame(this.world, rig, this.now);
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
      // Stepped, so the cascades are not re-split on every frame of a zoom. That showed as a
      // shimmer on flat, bright ground until the camera came to rest.
      const want = Math.min(1400, rig.dist * 1.9 + 120);
      this.csm.maxFar = Math.min(
        1400,
        120 * 1.25 ** Math.ceil(Math.log(want / 120) / Math.log(1.25)),
      );
      if (this.csm.camera) this.csm.updateFrustums();
    }
    this.post.render(this.q, cam, rig.dist, rig.viewH, rig.el, this.shaping);
  }
}
