/** One quality preset. Every visual feature can be turned down or off from here. */
export interface Quality {
  name: 'high' | 'medium' | 'low';
  label: string;
  /** Quads per chunk side. 128 gives a 1024 display grid, 64 gives 512. */
  chunkQuads: number;
  /** Shadow cascades. 0 turns shadows off. */
  cascades: number;
  shadowMapSize: number;
  /** Upper limit on device pixel ratio. */
  pixelRatioCap: number;
  /** Baked ambient occlusion on terrain. */
  ao: boolean;
  /** Small-scale height and color detail. */
  detail: boolean;
  treeShadows: boolean;
  maxTrees: number;
  antialias: boolean;
  /** Animated ripples on water. */
  ripples: boolean;
  /** Foam at shores. */
  foam: boolean;
  /** Clouds drawn in the sky. */
  clouds: boolean;
  /** Cloud shadows drifting over the land. */
  cloudShadows: boolean;
}

export const QUALITY: Record<Quality['name'], Quality> = {
  high: {
    name: 'high',
    label: 'High',
    chunkQuads: 128,
    cascades: 3,
    shadowMapSize: 2048,
    pixelRatioCap: 2,
    ao: true,
    detail: true,
    treeShadows: true,
    maxTrees: 22000,
    antialias: true,
    ripples: true,
    foam: true,
    clouds: true,
    cloudShadows: true,
  },
  medium: {
    name: 'medium',
    label: 'Medium',
    chunkQuads: 64,
    cascades: 2,
    shadowMapSize: 2048,
    pixelRatioCap: 1.5,
    ao: true,
    detail: true,
    treeShadows: true,
    maxTrees: 22000,
    antialias: true,
    ripples: true,
    foam: true,
    clouds: true,
    cloudShadows: true,
  },
  low: {
    name: 'low',
    label: 'Low',
    chunkQuads: 64,
    cascades: 1,
    shadowMapSize: 1024,
    pixelRatioCap: 1,
    ao: true,
    detail: false,
    treeShadows: false,
    maxTrees: 9000,
    antialias: false,
    ripples: false,
    foam: false,
    clouds: false,
    cloudShadows: true,
  },
};

export function qualityByName(name: string | null): Quality {
  return QUALITY[(name as Quality['name']) in QUALITY ? (name as Quality['name']) : 'high'];
}
