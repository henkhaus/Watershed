import {
  BufferAttribute,
  BufferGeometry,
  LineBasicNodeMaterial,
  LineLoop,
  type Scene,
} from 'three/webgpu';
import type { World } from '../sim';
import { hAt } from './camera';

/** The brush ring. Everything else that used to live here now has its own module. */
export class Props {
  private readonly ringGeo = new BufferGeometry();
  private readonly ring: LineLoop;

  constructor(scene: Scene) {
    this.ringGeo.setAttribute('position', new BufferAttribute(new Float32Array(64 * 3), 3));
    const ringMat = new LineBasicNodeMaterial({
      depthTest: false,
      transparent: true,
      opacity: 0.85,
      fog: false,
    });
    this.ring = new LineLoop(this.ringGeo, ringMat);
    this.ring.renderOrder = 9;
    this.ring.visible = false;
    this.ring.frustumCulled = false;
    scene.add(this.ring);
  }

  setRing(W: World, at: { x: number; z: number } | null, radius: number): void {
    if (!at) {
      this.ring.visible = false;
      return;
    }
    const pos = this.ringGeo.attributes.position.array as Float32Array;
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2,
        x = at.x + Math.cos(a) * radius,
        z = at.z + Math.sin(a) * radius,
        y = hAt(W, x, z);
      pos[i * 3] = x;
      pos[i * 3 + 1] = Math.max(y === null ? 0 : y, 0) + 0.4;
      pos[i * 3 + 2] = z;
    }
    this.ringGeo.attributes.position.needsUpdate = true;
    this.ring.visible = true;
  }
}
