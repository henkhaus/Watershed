/** One quality preset. Every visual feature can be turned down or off from here. */
export interface Quality {
  name: 'high' | 'medium' | 'low' | 'retro';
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
  /** Samples for the tilt-shift blur. 0 turns the lens off. */
  tiltShift: number;
  /** Glow on lit windows, sun glints and the brightest snow. */
  bloom: boolean;
  /** Color mood by time of day. */
  grade: boolean;
  /** Share of the display resolution that is drawn. Below 1 the picture is scaled up. */
  renderScale: number;
  /** The prototype's pixel look: scaled up without smoothing, few colors, ordered dither. */
  retro: boolean;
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
    tiltShift: 16,
    bloom: true,
    grade: true,
    renderScale: 1,
    retro: false,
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
    tiltShift: 8,
    bloom: true,
    grade: true,
    renderScale: 1,
    retro: false,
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
    tiltShift: 0,
    bloom: false,
    grade: false,
    renderScale: 1,
    retro: false,
  },
  // The prototype's look as its own preset: a third of the resolution, simple lighting.
  retro: {
    name: 'retro',
    label: 'Retro',
    chunkQuads: 64,
    cascades: 1,
    shadowMapSize: 1024,
    pixelRatioCap: 1,
    ao: true,
    detail: false,
    treeShadows: true,
    townShadows: true,
    routeDetail: false,
    maxTrees: 12000,
    treeDetailDist: 0,
    wind: true,
    grass: 0,
    antialias: false,
    ripples: true,
    foam: true,
    clouds: true,
    cloudShadows: true,
    tiltShift: 0,
    bloom: false,
    grade: false,
    renderScale: 1 / 3,
    retro: true,
  },
};

export function qualityByName(name: string | null): Quality {
  return QUALITY[(name as Quality['name']) in QUALITY ? (name as Quality['name']) : 'high'];
}
