import {
  type PerspectiveCamera,
  RenderPipeline,
  type Scene,
  Vector2,
  Vector3,
  type WebGPURenderer,
} from 'three/webgpu';
import * as TSL from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import type { Quality } from '../quality';
import { gradeAt, lensStrength } from './grade';

// Nodes are typed loosely here for the same reason as in the terrain material.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;
const {
  Fn,
  abs,
  clamp,
  dot,
  float,
  floor,
  fract,
  max,
  mix,
  pass,
  pow,
  renderOutput,
  screenCoordinate,
  screenUV,
  smoothstep,
  step,
  uniform,
  vec2,
  vec3,
  vec4,
} = TSL as unknown as Record<string, Node>;

/** Largest blur radius, as a share of the picture height. */
const MAX_BLUR = 0.0095;
const LUMA = [0.2126, 0.7152, 0.0722] as const;

/** Sample points on a disc, spread evenly by the golden angle. */
function disc(n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt((i + 0.5) / n),
      a = i * 2.399963;
    out.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return out;
}

/**
 * Everything that happens after the scene is drawn: the tilt-shift lens, bloom on lights and
 * glints, the color grade for the time of day, and the retro pixel look. When a preset turns
 * all of it off, the scene is drawn straight to the screen and none of this costs anything.
 */
export class Post {
  private pipeline: RenderPipeline | null = null;
  private built: Quality | null = null;
  private cam: PerspectiveCamera | null = null;
  // The camera's near and far planes move with the zoom.
  private readonly near = uniform(1);
  private readonly far = uniform(8000);
  private readonly focus = uniform(100);
  private readonly lens = uniform(0);
  private readonly aspect = uniform(1);
  private readonly shadows = uniform(new Vector3(1, 1, 1));
  private readonly highlights = uniform(new Vector3(1, 1, 1));
  private readonly saturation = uniform(1);
  private readonly contrast = uniform(1);
  private readonly size = new Vector2();
  /** 1 normally, easing to 0 while the land is being shaped so the brush is never in blur. */
  private clear = 1;
  private last = 0;

  constructor(
    private readonly renderer: WebGPURenderer,
    private readonly scene: Scene,
  ) {}

  private static needed(q: Quality): boolean {
    return q.tiltShift > 0 || q.bloom || q.grade || q.retro;
  }

  /** Set the color mood for an hour of the day. */
  setTime(tod: number): void {
    const g = gradeAt(tod);
    this.shadows.value.set(...g.shadows);
    this.highlights.value.set(...g.highlights);
    this.saturation.value = g.saturation;
    this.contrast.value = g.contrast;
  }

  private build(q: Quality, cam: PerspectiveCamera): RenderPipeline {
    this.pipeline?.dispose();
    const scenePass = pass(this.scene, cam, { samples: q.antialias ? 4 : 0 }),
      color = scenePass.getTextureNode(),
      depth = scenePass.getTextureNode('depth');
    // Distance in front of the camera, from the depth the scene pass stored.
    const distAt = (uv: Node): Node =>
      this.near.mul(this.far).div(this.far.sub(depth.sample(uv).r.mul(this.far.sub(this.near))));
    // 0 where the picture is sharp, 1 where it is fully soft.
    // The sky is left alone: blurring it turned each star into a ring of dots.
    const softAt = (uv: Node): Node => {
      const d = distAt(uv);
      return smoothstep(0.08, 0.85, abs(d.sub(this.focus)).div(this.focus)).mul(
        step(d, this.far.mul(0.5)),
      );
    };

    let c: Node = color;
    if (q.tiltShift > 0) {
      const taps = disc(q.tiltShift);
      c = Fn(() => {
        const soft = softAt(screenUV).mul(this.lens),
          radius = vec2(float(MAX_BLUR).div(this.aspect), MAX_BLUR).mul(soft),
          sum = color.sample(screenUV).rgb.toVar(),
          weight = float(1).toVar();
        for (const [x, y] of taps) {
          const uv = screenUV.add(vec2(x, y).mul(radius)),
            // A sharp neighbor adds little to a soft pixel, so the subject keeps its edges.
            w = mix(
              float(0.12),
              float(1),
              clamp(softAt(uv).mul(this.lens).div(max(soft, 0.001)), 0, 1),
            );
          sum.addAssign(color.sample(uv).rgb.mul(w));
          weight.addAssign(w);
        }
        return vec4(sum.div(weight), 1);
      })();
    }
    if (q.bloom) c = vec4(c.rgb.add(bloom(color, 0.45, 0.5, 1.15).rgb), 1);
    if (q.grade) {
      const rgb = c.rgb,
        l = dot(rgb, vec3(...LUMA)),
        vivid = max(mix(vec3(l), rgb, this.saturation), 0),
        tinted = vivid.mul(mix(this.shadows, this.highlights, smoothstep(0.04, 0.55, l)));
      // Contrast pivots on middle gray, so the overall brightness stays where it was.
      c = vec4(pow(tinted.div(0.18), vec3(this.contrast)).mul(0.18), 1);
    }
    const pipeline = new RenderPipeline(this.renderer);
    if (q.retro) {
      // The prototype's look: a little extra color, then 26 levels with a 4 x 4 ordered dither.
      pipeline.outputColorTransform = false;
      const b2 = (a: Node): Node => {
        const f = floor(a);
        return fract(f.x.div(2).add(f.y.mul(f.y).mul(0.75)));
      };
      const b4 = b2(screenCoordinate.mul(0.5)).mul(0.25).add(b2(screenCoordinate));
      const shown = renderOutput(c).rgb,
        l = dot(shown, vec3(0.299, 0.587, 0.114)),
        rich = mix(vec3(l), shown, 1.12).add(b4.sub(0.47).div(26));
      c = vec4(floor(rich.mul(26).add(0.5)).div(26), 1);
    }
    pipeline.outputNode = c;
    return pipeline;
  }

  /** Draw one frame. `dist` is how far the camera is from what it looks at. */
  render(
    q: Quality,
    cam: PerspectiveCamera,
    dist: number,
    viewH: number,
    el: number,
    shaping: boolean,
  ): void {
    const now = performance.now(),
      dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.clear += ((shaping ? 0 : 1) - this.clear) * Math.min(1, dt * 6);
    if (!Post.needed(q)) {
      this.renderer.render(this.scene, cam);
      return;
    }
    if (!this.pipeline || this.built !== q || this.cam !== cam) {
      this.pipeline = this.build(q, cam);
      this.built = q;
      this.cam = cam;
    }
    this.renderer.getDrawingBufferSize(this.size);
    this.aspect.value = this.size.x / Math.max(1, this.size.y);
    this.focus.value = dist;
    this.near.value = cam.near;
    this.far.value = cam.far;
    this.lens.value = lensStrength(viewH, el) * this.clear;
    this.pipeline.render();
  }
}
