export type RGB = [number, number, number];

/** A color mood: tints for dark and bright areas, and how vivid and how punchy the picture is. */
export interface Grade {
  shadows: RGB;
  highlights: RGB;
  saturation: number;
  contrast: number;
}

const NIGHT: Grade = {
  shadows: [0.86, 0.94, 1.12],
  highlights: [0.96, 0.98, 1.06],
  saturation: 0.9,
  contrast: 1.04,
};

/**
 * One grade per time-of-day keyframe, by hour. Cool and clean in the morning, neutral and most
 * vivid at midday, amber light over cool shadows at golden hour, deep blue at night.
 */
const KEYS: [number, Grade][] = [
  [0, NIGHT],
  [4.6, NIGHT],
  [
    6.3,
    {
      shadows: [0.94, 0.97, 1.08],
      highlights: [1.06, 1.0, 0.95],
      saturation: 1.0,
      contrast: 1.0,
    },
  ],
  [
    8.5,
    {
      shadows: [0.96, 1.0, 1.05],
      highlights: [0.99, 1.0, 1.02],
      saturation: 1.03,
      contrast: 1.0,
    },
  ],
  [12.5, { shadows: [1, 1, 1], highlights: [1, 1, 1], saturation: 1.1, contrast: 1.0 }],
  [
    16,
    { shadows: [0.98, 0.99, 1.03], highlights: [1.02, 1.0, 0.97], saturation: 1.08, contrast: 1.0 },
  ],
  [
    18.2,
    {
      shadows: [0.9, 0.97, 1.12],
      highlights: [1.1, 1.0, 0.88],
      saturation: 1.06,
      contrast: 1.05,
    },
  ],
  [
    19.8,
    {
      shadows: [0.86, 0.94, 1.14],
      highlights: [0.98, 0.98, 1.06],
      saturation: 0.95,
      contrast: 1.04,
    },
  ],
  [21.2, NIGHT],
  [24, NIGHT],
];

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerp3 = (a: RGB, b: RGB, t: number): RGB => [
  lerp(a[0], b[0], t),
  lerp(a[1], b[1], t),
  lerp(a[2], b[2], t),
];

/** The grade at an hour of the day, eased between keyframes. Hours wrap at 24. */
export function gradeAt(tod: number): Grade {
  const h = ((tod % 24) + 24) % 24;
  let n = 0;
  while (n < KEYS.length - 2 && KEYS[n + 1][0] <= h) n++;
  const [t0, a] = KEYS[n],
    [t1, b] = KEYS[n + 1],
    u = Math.min(1, Math.max(0, (h - t0) / (t1 - t0))),
    t = u * u * (3 - 2 * u);
  return {
    shadows: lerp3(a.shadows, b.shadows, t),
    highlights: lerp3(a.highlights, b.highlights, t),
    saturation: lerp(a.saturation, b.saturation, t),
    contrast: lerp(a.contrast, b.contrast, t),
  };
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * How strong the tilt-shift blur is, 0 to 1, from the zoom (view height in cells) and the tilt
 * (elevation in radians, about 1.45 looking straight down). Strong when close and low, gone
 * when looking down on the whole region.
 */
export function lensStrength(viewH: number, el: number): number {
  return (1 - smooth(110, 300, viewH)) * (1 - smooth(0.95, 1.35, el));
}
