// The hand-laid geography that sits on the heightfield: three airstrips with their light rows,
// the lighthouse cape, a fishing boat path, a cloud field, stars, forest patches and warm town
// lights. World-building here is deterministic so every visit paints the same coast.

import { makeRng, smoothstep, clamp, lerp, fbm, wrapAngle } from './math3d.js';
import { buildTerrain } from './terrain.js';
import { WORLD } from './config.js';

const DEG = Math.PI / 180;

function layoutStrip(def, terrain) {
  const fx = Math.sin(def.yaw);
  const fz = Math.cos(def.yaw);
  const rx = Math.cos(def.yaw);
  const rz = -Math.sin(def.yaw);
  const strip = {
    ...def,
    yaw: wrapAngle(def.yaw),
    fwd: [fx, 0, fz],
    right: [rx, 0, rz],
    approach: [def.x - fx * (def.length / 2 + 260), def.elevation, def.z - fz * (def.length / 2 + 260)],
  };
  // Edge lights every 52 m, threshold bars at both ends.
  const lights = [];
  const spacing = 52;
  const halfLen = def.length / 2;
  for (let d = -halfLen; d <= halfLen + 1; d += spacing) {
    for (const side of [-1, 1]) {
      lights.push({
        x: def.x + fx * d + rx * side * (def.width / 2 + 2.2),
        y: def.elevation + 1.1,
        z: def.z + fz * d + rz * side * (def.width / 2 + 2.2),
        color: side < 0 ? [255, 214, 130] : [255, 214, 130],
        size: 2.3,
        kind: 'edge',
      });
    }
  }
  for (let k = -3; k <= 3; k += 1) {
    lights.push({
      x: def.x - fx * (halfLen + 4) + rx * k * (def.width / 7),
      y: def.elevation + 1.2,
      z: def.z - fz * (halfLen + 4) + rz * k * (def.width / 7),
      color: [120, 255, 172],
      size: 3.0,
      kind: 'threshold',
    });
    lights.push({
      x: def.x + fx * (halfLen + 4) + rx * k * (def.width / 7),
      y: def.elevation + 1.2,
      z: def.z + fz * (halfLen + 4) + rz * k * (def.width / 7),
      color: [255, 110, 90],
      size: 3.0,
      kind: 'threshold',
    });
  }
  // A short line of approach lights floats off the threshold, guiding final approach.
  for (let k = 1; k <= 4; k += 1) {
    lights.push({
      x: def.x - fx * (halfLen + k * 90),
      y: terrain.heightAt(def.x - fx * (halfLen + k * 90), def.z - fz * (halfLen + k * 90)) + 6,
      z: def.z - fz * (halfLen + k * 90),
      color: [255, 242, 214],
      size: 2.8,
      kind: 'approach',
    });
  }
  return { ...strip, lights };
}

const STRIP_DEFS = [
  {
    id: 'home', name: 'Kestrel Fields', x: -480, z: 560, yaw: 100 * DEG,
    length: 900, width: 46, elevation: 120, shoulder: 260, pad: 84,
    approachLen: 620, approachHalf: 92, approachSoft: 150, code: '01',
  },
  {
    id: 'coast', name: 'Gullrock Strip', x: 1420, z: -1320, yaw: 135 * DEG,
    length: 640, width: 34, elevation: 18, shoulder: 190, pad: 84,
    approachLen: 520, approachHalf: 78, approachSoft: 120, code: '17',
  },
  {
    id: 'cape', name: 'Lantern Cape', x: -1660, z: -1190, yaw: 215 * DEG,
    length: 440, width: 30, elevation: 104, shoulder: 170, pad: 84,
    approachLen: 540, approachHalf: 78, approachSoft: 130, code: '09',
  },
];

export function buildWorld() {
  // A first pass needs the runway definitions to flatten the heightfield, which in turn feeds
  // the light heights and landmark bases, so the field is baked after layout.
  const terrain = buildTerrain(STRIP_DEFS);
  const strips = STRIP_DEFS.map((d) => layoutStrip(d, terrain));

  const lighthouse = {
    x: -1832,
    z: -1420,
    baseY: terrain.heightAt(-1832, -1420),
    height: 46,
  };

  const rng = makeRng(20261219);

  // Forest patches: keep trees on grassy ground, off steep slopes and clear of every strip.
  const trees = [];
  for (let tries = 0; tries < 5200 && trees.length < 520; tries += 1) {
    const x = lerp(-3600, 3600, rng());
    const z = lerp(-3300, 3700, rng());
    const h = terrain.heightAt(x, z);
    if (h < 12 || h > 205) continue;
    const hx = terrain.heightAt(x + 24, z) - terrain.heightAt(x - 24, z);
    const hz = terrain.heightAt(x, z + 24) - terrain.heightAt(x, z - 24);
    if (Math.hypot(hx, hz) / 48 > 0.55) continue;
    const forest = fbm(x * 0.004 + 3, z * 0.004 + 8, 3, 61);
    if (forest < 0.52 && rng() > 0.12) continue;
    let nearStrip = false;
    for (const s of strips) {
      const { along, across } = terrain.stripLocal(x, z, s);
      if (Math.abs(along) < s.length / 2 + 90 && Math.abs(across) < s.width / 2 + 70) nearStrip = true;
    }
    if (nearStrip) continue;
    trees.push({ x, z, y: h, h: 12 + rng() * 13, r: 3.2 + rng() * 2.2, tint: rng() });
  }

  // Cloud banks: a handful of puffs per cluster, scattered high above the coast.
  const clouds = [];
  for (let i = 0; i < 26; i += 1) {
    const cx = lerp(-4600, 4600, rng());
    const cz = lerp(-4400, 4400, rng());
    const cy = 520 + rng() * 620;
    const scale = 0.7 + rng() * 0.95;
    const puffs = [];
    const count = 4 + Math.floor(rng() * 4);
    for (let k = 0; k < count; k += 1) {
      puffs.push({
        ox: (rng() - 0.5) * 260 * scale,
        oy: (rng() - 0.5) * 62 * scale,
        oz: (rng() - 0.5) * 150 * scale,
        r: (95 + rng() * 120) * scale,
      });
    }
    clouds.push({ x: cx, y: cy, z: cz, puffs });
  }

  // Stars: deterministic unit directions on the upper dome.
  const stars = [];
  for (let i = 0; i < 300; i += 1) {
    const az = rng() * Math.PI * 2;
    const el = Math.asin(0.04 + rng() * 0.96);
    stars.push({
      dir: [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)],
      mag: 0.35 + rng() * 0.65,
      tw: rng() * 6.28,
    });
  }

  // Warm village lights: a few clusters near fields and the cape lighthouse.
  const townLights = [];
  const clusters = [
    { x: -300, z: 380, n: 26, spread: 320 },
    { x: -1700, z: -1130, n: 12, spread: 170 },
    { x: 1500, z: -1470, n: 9, spread: 140 },
    { x: 420, z: 1050, n: 16, spread: 240 },
  ];
  for (const c of clusters) {
    for (let i = 0; i < c.n; i += 1) {
      const x = c.x + (rng() - 0.5) * c.spread * 2;
      const z = c.z + (rng() - 0.5) * c.spread * 2;
      const h = terrain.heightAt(x, z);
      if (h < 6) continue;
      townLights.push({ x, y: h + 4, z, size: 2 + rng() * 2.2, hue: rng() });
    }
  }

  // Boat: a gentle curve through the southern water, ending in the cove under the cape.
  const boatCurve = (t) => {
    const u = clamp(t, 0, 1);
    const p0 = [-560, -1760];
    const p1 = [-1180, -1520];
    const p2 = [-1720, -1790];
    const a = (1 - u) * (1 - u);
    const b = 2 * (1 - u) * u;
    const c = u * u;
    const x = a * p0[0] + b * p1[0] + c * p2[0];
    const z = a * p0[1] + b * p1[1] + c * p2[1];
    return { x, z };
  };
  const boat = {
    start: boatCurve(0),
    at: boatCurve,
    wake: [],
  };

  return {
    terrain,
    strips,
    stripById: (id) => strips.find((s) => s.id === id),
    lighthouse,
    trees,
    clouds,
    stars,
    townLights,
    boat,
    wrapAngle,
  };
}
