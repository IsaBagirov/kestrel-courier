// Three light-and-weather palettes for the same coast: golden-hour "dusk" for the Lantern Run,
// a cold grey-teal storm for the Storm Relay, and a deep blue lantern-lit night for Night Watch.
// Each palette carries sky, sun/moon, ambient, fog, water glint, ring light, clouds and wind.

export const SCENES = {
  dusk: {
    id: 'dusk',
    label: 'Golden Hour',
    skyTop: [34, 52, 104],
    skyMid: [150, 104, 134],
    skyHorizon: [255, 190, 116],
    skyGlow: [255, 224, 158],
    sun: { dir: [0.956, 0.208, -0.203], color: [255, 226, 158], intensity: 0.74, discSize: 44, haloSize: 300 },
    moon: null,
    ambient: [0.56, 0.47, 0.45],
    ambientTint: [1.0, 0.86, 0.74],
    fog: [236, 173, 124],
    fogDensity: 0.00046,
    fogPower: 1.35,
    waterGlint: [255, 214, 146],
    waterDeep: [24, 98, 118],
    ring: { core: [255, 236, 170], glow: [255, 158, 64] },
    cloud: { lit: [255, 214, 166], shade: [156, 112, 138], alpha: 0.78 },
    runwayLights: 0.55,
    stars: 0,
    rain: 0,
    tint: [1.06, 0.98, 0.9],
    hudAccent: '#ffb24a',
  },
  storm: {
    id: 'storm',
    label: 'Storm Cell',
    skyTop: [26, 40, 52],
    skyMid: [64, 86, 94],
    skyHorizon: [138, 160, 160],
    skyGlow: [176, 192, 188],
    sun: { dir: [0.25, 0.9, 0.35], color: [196, 210, 212], intensity: 0.46, discSize: 0, haloSize: 0 },
    moon: null,
    ambient: [0.6, 0.68, 0.72],
    ambientTint: [0.88, 0.97, 1.0],
    fog: [142, 164, 164],
    fogDensity: 0.00155,
    fogPower: 1.15,
    waterGlint: [188, 214, 212],
    waterDeep: [30, 74, 84],
    ring: { core: [220, 255, 244], glow: [72, 236, 190] },
    cloud: { lit: [150, 172, 176], shade: [56, 72, 82], alpha: 0.92 },
    runwayLights: 1,
    stars: 0,
    rain: 1,
    tint: [0.86, 0.94, 0.96],
    hudAccent: '#7dffd2',
  },
  night: {
    id: 'night',
    label: 'Night Watch',
    skyTop: [3, 7, 22],
    skyMid: [10, 22, 52],
    skyHorizon: [28, 58, 102],
    skyGlow: [64, 104, 156],
    sun: { dir: [-0.67, 0.32, -0.67], color: [148, 178, 232], intensity: 0.42, discSize: 34, haloSize: 210 },
    moon: { dir: [-0.67, 0.32, -0.67], size: 26 },
    ambient: [0.2, 0.26, 0.38],
    ambientTint: [0.62, 0.75, 1.0],
    fog: [14, 32, 60],
    fogDensity: 0.00072,
    fogPower: 1.2,
    waterGlint: [112, 152, 220],
    waterDeep: [8, 30, 54],
    ring: { core: [255, 240, 190], glow: [255, 174, 78] },
    cloud: { lit: [72, 92, 134], shade: [18, 28, 54], alpha: 0.6 },
    runwayLights: 1,
    stars: 1,
    rain: 0,
    tint: [0.64, 0.76, 1.0],
    hudAccent: '#ffd27a',
  },
};

export function sceneCss(rgb) {
  return `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
}

export function sceneRgba(rgb, a) {
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
}

/** Wind at a moment: steady vector plus smooth gusting; storm adds a buffeting roll couple. */
export function windAt(scene, mission, time) {
  const base = mission.wind ?? [3, 0, 1];
  const gust = mission.gust ?? 3;
  const w1 = Math.sin(time * 0.9 + 1.3) * 0.6 + Math.sin(time * 2.3 + 0.4) * 0.4;
  const w2 = Math.sin(time * 0.7 + 4.1) * 0.5 + Math.sin(time * 1.9 + 2.2) * 0.5;
  const gusting = scene.id === 'storm' ? 1.35 : 1;
  return {
    x: base[0] + w1 * gust * gusting,
    z: base[2] + w2 * gust * gusting,
    buffet: scene.id === 'storm' ? 0.045 + 0.03 * Math.sin(time * 4.7) * Math.sin(time * 1.3 + 0.8) : 0.012 * Math.sin(time * 1.7),
  };
}
