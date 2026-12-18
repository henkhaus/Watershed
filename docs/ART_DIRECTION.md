# Art direction: stylized high fidelity

## One sentence

A hand-made miniature of a real-feeling region, lit beautifully: soft shapes, rich light, painterly color, and a tilt-shift lens that makes you want to lean in.

## References (for feel, not for copying)

Townscaper (softness, color, coziness), Islanders (clean shapes, calm palette), Timberborn and Before We Leave (stylized terrain and towns that read at scale), Dorfromantik (warm, tactile tiles), tilt-shift photography of real valleys and harbors.

## Pillars of the look

1. **Readable at every zoom.** From the full-region view you can read coast, rivers, mountains, forests, farmland and towns at a glance. Up close, there is detail to reward you.
2. **Light does the heavy lifting.** Soft directional shadows, ambient occlusion in valleys and between buildings, atmospheric haze with distance, warm key light against cool shadow.
3. **Soft, simplified shapes.** Gentle bevels, rounded tree crowns, chunky silhouettes. No photo textures. All surface detail is procedural (noise, stripes, speckle) and subtle.
4. **Painterly color.** Saturated but never candy. Each biome has a small, harmonious ramp. Color varies gently by patch so fields and forests look tended, not tiled.
5. **A miniature lens.** Tilt-shift depth of field tied to camera height: strong when close and tilted, gone when looking straight down at the whole region.

## Palette starting points

Use these as anchors, tune by eye. Values are sRGB.

| Material | Light | Mid | Shadow side |
|---|---|---|---|
| Grassland | #a9cf6a | #7cb246 | #4f7d3a |
| Broadleaf forest | #5f9e45 | #3f8b3b | #295c33 |
| Conifer (taiga) | #4c8061 | #2f6a46 | #1d4433 |
| Steppe / dry grass | #d8cf86 | #b8b25c | #8c8747 |
| Desert | #ecc98a | #d8b06a | #a9814a |
| Beach sand | #f4e3b4 | #ead59c | #c9ad74 |
| Rock | #b1a79c | #8b8279 | #5e5750 |
| Alpine tundra | #b0b384 | #94996c | #6a6f4c |
| Snow | #ffffff | #eef2fa | #b9c6dd (cool, never gray) |
| Farmland | wheat #e3cb74, crop #97c257, fallow #b38f5c, in patchwork |
| Town ground | #b9b096 |
| Roofs | terracotta #b4553b, brown #7f4c34, slate #52606e |
| Walls | cream #efe6d2, white #f6f3ec, ochre #e3c48f |
| Shallow water | #5cc6cf |
| Deep water | #245594 |
| Lakes | #4fa6c4 to #2b6c9c |
| Rivers | #5aa9e0 (bright, they are a highlight) |

Modern-era towns use their own palettes: beach resorts in pastels, ski towns as warm timber lodges with snow on their roofs (first drawn in dark timber with dark roofs, which read as black shapes on the snow), mining towns in gray stone with rust roofs, pass waystations in weathered wood and stone. City cores can turn pale gray and taller.

## Light by time of day

Keep the prototype's cycle (a full day in about 6 minutes, freezable) and push it further:

- **Morning:** cool clean light, slight mist in valleys.
- **Midday:** neutral warm light, short shadows, the most saturated color.
- **Golden hour:** long shadows, amber key light, cool blue shadows, glowing haze on the horizon. This is the hero moment.
- **Blue hour and night:** deep blue ambient, moonlight on water, every town lit with warm windows, roads faintly visible, stars.

Use filmic tone mapping (AgX or ACES), one color grade per time-of-day keyframe, and gentle bloom only on lights, sun glints and snow highlights.

## Things to include

- Soft real-time shadows (cascaded), ground and building ambient occlusion.
- Aerial perspective: distance fog colored by the sky, stronger near the horizon.
- Clouds with shadows that drift across the land.
- Water with depth color, fresnel, soft reflections of sky and shore, animated normals, shoreline foam.
- Rivers as real ribbons whose width follows flow, with gentle animated surface.
- Trees that sway a little, grass near the camera, seasons later.
- Night lights in windows and along major roads.

## Things to avoid

- Photo textures, realistic decals, noisy normal maps.
- Pure black shadows or pure gray snow.
- Heavy bloom, chromatic aberration, lens dirt, vignettes that darken the UI.
- Busy UI over the world. The world is the hero.
- Visual features that cost frames without changing how it feels.

## UI

Keep the prototype's calm floating panel, clock bar, compass and event feed. Restyle for the new look: soft translucent panels, generous spacing, one friendly rounded typeface, map labels that scale by settlement size and never collide.
