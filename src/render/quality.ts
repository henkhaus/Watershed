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
  /** Buildings and piers cast shadows. */
  townShadows: boolean;
  /** Sleepers under rails and center lines on highways. */
  routeDetail: boolean;
  maxTrees: number;
  /** Trees closer to the camera than this get their full shape. 0 keeps the simple shape. */
  treeDetailDist: number;
  /** Wind sway on trees and grass. */
  wind: boolean;
  /** Grass tufts near the camera. 0 turns grass and ground clutter off. */
  grass: number;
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
    townShadows: true,
    routeDetail: true,
    maxTrees: 42000,
    treeDetailDist: 130,
    wind: true,
    grass: 7000,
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
    townShadows: true,
    routeDetail: true,
    maxTrees: 26000,
    treeDetailDist: 85,
    wind: true,
    grass: 3500,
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
    townShadows: false,
    routeDetail: false,
    maxTrees: 12000,
    treeDetailDist: 0,
    wind: false,
    grass: 0,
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
