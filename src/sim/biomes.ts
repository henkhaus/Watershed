import { type World, slope, temp } from './grid';

/** Plain biome name for the hover readout. */
export function biomeName(W: World, k: number): string {
  const { KIND, H, WL, RAIN } = W;
  if (KIND[k] === 1) return 'Sea';
  if (KIND[k] === 2 && H[k] < WL[k]) return 'Lake';
  if (KIND[k] === 3) return 'River';
  const t = temp(W, k),
    hum = RAIN[k],
    sl = slope(W, k),
    h = H[k];
  if (t < 0.09) return 'Snowfield';
  if (sl > 1.4) return 'Crags';
  if (t < 0.27) return 'Alpine tundra';
  if (h < 1.1 && sl < 0.7) return 'Beach';
  if (hum < 0.3) return 'Desert';
  if (hum < 0.55) return 'Steppe';
  if (hum < 0.78) return 'Grassland';
  return t < 0.42 ? 'Taiga' : 'Forest';
}
