// The coastal valley heightfield. One seeded noise field builds the whole 8 km region: a main
// island with a carved bay, a lighthouse headland, a low coastal shelf, three flat-topped mesas,
// a winding river, and flattened aprons where the three airstrips sit. Heights and per-cell
// colours are baked once, then sampled bilinearly by physics, the camera and the renderer.

import { WORLD } from './config.js';
import { clamp, fbm, hash2, lerp, smoothstep } from './math3d.js';

const SEA = WORLD.seaLevel;

const LAND_BLOBS = [
  { x: -350, z: 420, rx: 2950, rz: 2500, peak: 168, power: 0.72, seed: 3 },
  { x: -1750, z: -1280, rx: 1500, rz: 1420, peak: 132, power: 0.8, seed: 9 },
  { x: 1550, z: -1620, rx: 1080, rz: 980, peak: 96, power: 0.9, seed: 21 },
  { x: 2450, z: 850, rx: 1150, rz: 980, peak: 118, power: 0.85, seed: 33 },
  { x: -2650, z: 1500, rx: 1150, rz: 1050, peak: 145, power: 0.8, seed: 41 },
];

const MESAS = [
  { x: -1180, z: 1480, r: 520, top: 236, seed: 5 },
  { x: 980, z: 1280, r: 400, top: 208, seed: 15 },
  { x: 260, z: 2180, r: 470, top: 274, seed: 25 },
];

const BAY = { x: 980, z: -980, rx: 1320, rz: 1000, depth: 128 };

/** The un-flattened landform: blobs, bay, river and mesas combined into one height in metres. */
function rawHeight(x, z) {
  let land = -74;
  for (const b of LAND_BLOBS) {
    const wobble = (fbm(x * 0.0017, z * 0.0017, 3, b.seed) - 0.5) * 0.62;
    const dx = (x - b.x) / b.rx;
    const dz = (z - b.z) / b.rz;
    const r = Math.hypot(dx, dz) + wobble;
    if (r < 1.4) {
      const dome = Math.pow(clamp(1 - r, 0, 1), b.power) * b.peak;
      land = Math.max(land, dome - 16);
    }
  }

  // Rolling hills and ridges ride on top of the land dome; the sea floor stays smooth.
  const hillMask = smoothstep(-14, 90, land);
  const hills = (fbm(x * 0.0012 + 7, z * 0.0012 + 2, 4, 31) - 0.46) * 118 * hillMask;
  const fine = (fbm(x * 0.006, z * 0.006, 3, 77) - 0.5) * 16 * hillMask;
  let h = land + hills + fine;

  // The wide bay eats into the south-east coast, leaving a narrow coastal shelf beyond it.
  const bd = Math.hypot((x - BAY.x) / BAY.rx, (z - BAY.z) / BAY.rz) + (fbm(x * 0.002, z * 0.002, 3, 13) - 0.5) * 0.22;
  if (bd < 1.3) {
    const carve = Math.pow(clamp(1 - bd, 0, 1), 1.25) * BAY.depth;
    h -= carve;
  }

  // The southern ocean opens below the lighthouse cape so a fishing boat can come in by sea.
  const od = Math.hypot((x + 800) / 3000, (z + 2420) / 1120) + (fbm(x * 0.0018 + 4, z * 0.0018 + 6, 3, 57) - 0.5) * 0.2;
  if (od < 1.25) {
    h -= Math.pow(clamp(1 - od, 0, 1), 1.1) * 210;
  }

  // A river runs from the northern meadows down to the bay, cutting a soft gorge.
  if (z > -1250 && z < 3300) {
    const riverX = 270 + 430 * Math.sin(z * 0.00105 + 0.5) + 90 * Math.sin(z * 0.0031);
    const dist = Math.abs(x - riverX);
    if (dist < 260) {
      const cut = Math.exp(-((dist / 115) ** 2)) * 42 * smoothstep(-30, 70, h);
      h -= cut;
    }
  }

  // Flat-topped mesas: a steep band of cliff, then a plateau that reads as a table.
  for (const m of MESAS) {
    const wob = (fbm(x * 0.0022, z * 0.0022, 3, m.seed) - 0.5) * 0.18;
    const d = Math.hypot((x - m.x) / m.r, (z - m.z) / m.r) + wob;
    if (d < 1.45) {
      const crown = smoothstep(1.18, 0.86, d);
      const skirt = smoothstep(1.45, 1.02, d) * 0.24;
      const mesa = m.top * crown + m.top * skirt;
      h = Math.max(h, mesa);
    }
  }

  // The lighthouse cape thrusts south into the open water with cliff sides.
  const capeD = Math.hypot((x + 1840) / 400, (z + 1330) / 420) + (fbm(x * 0.004, z * 0.004, 2, 71) - 0.5) * 0.24;
  const cape = smoothstep(1.18, 0.46, capeD);
  if (cape > 0) {
    const crown = 112 * smoothstep(0.7, 0.2, capeD);
    h = Math.max(h, cape * 72 + 3, crown);
  }

  // A sheltered cove bites into the south side of the cape: the fishing boat's home water.
  const coveD = Math.hypot((x + 1400) / 720, (z + 1700) / 480) + (fbm(x * 0.003, z * 0.003, 2, 83) - 0.5) * 0.18;
  if (coveD < 1.3) {
    h -= Math.pow(clamp(1 - coveD, 0, 1), 1.2) * 165;
  }

  return h;
}

/** Rotate a world point into a runway's local frame: along the strip, across it. */
function runwayLocal(x, z, strip) {
  const dx = x - strip.x;
  const dz = z - strip.z;
  const c = Math.cos(strip.yaw);
  const s = Math.sin(strip.yaw);
  return {
    along: dx * s + dz * c,
    across: dx * c - dz * s,
  };
}

export function buildTerrain(strips) {
  const n = WORLD.grid;
  const cell = WORLD.cell;
  const size = WORLD.size;
  const half = size / 2;
  const heights = new Float32Array(n * n);

  for (let iz = 0; iz < n; iz += 1) {
    const z = -half + iz * cell;
    for (let ix = 0; ix < n; ix += 1) {
      const x = -half + ix * cell;
      let h = rawHeight(x, z);

      // Flatten each airstrip into a level apron with a graded shoulder covering a full grid
      // cell, then cut a soft approach corridor through any hill lying off the threshold so the
      // last few hundred metres of every final approach are over level ground.
      for (const strip of strips) {
        const { along, across } = runwayLocal(x, z, strip);
        const pad = strip.pad ?? 84;
        const edge = Math.max(0, Math.abs(along) - strip.length / 2 - pad)
          + Math.max(0, Math.abs(across) - strip.width / 2 - pad);
        const blend = 1 - smoothstep(0, strip.shoulder ?? 260, edge);
        if (blend > 0) h = lerp(h, strip.elevation, blend);

        const back = -(along + strip.length / 2 + pad);
        if (back > 0) {
          const cHalf = strip.approachHalf ?? 80;
          const cLen = strip.approachLen ?? 560;
          const cSoft = strip.approachSoft ?? 140;
          const cEdge = Math.max(0, back - cLen) + Math.max(0, Math.abs(across) - cHalf);
          const cBlend = 1 - smoothstep(0, cSoft, cEdge);
          if (cBlend > 0) {
            const cut = lerp(h, strip.elevation, cBlend);
            if (cut < h) h = cut; // only ever cut hills down; never fill sea or raise hollows
          }
        }
      }

      heights[iz * n + ix] = h;
    }
  }

  const heightAt = (x, z) => {
    const gx = clamp((x + half) / cell, 0, n - 1.001);
    const gz = clamp((z + half) / cell, 0, n - 1.001);
    const ix = gx | 0;
    const iz = gz | 0;
    const fx = gx - ix;
    const fz = gz - iz;
    const i0 = iz * n + ix;
    const i1 = i0 + 1;
    const i2 = i0 + n;
    const i3 = i2 + 1;
    const a = lerp(heights[i0], heights[i1], fx);
    const b = lerp(heights[i2], heights[i3], fx);
    return lerp(a, b, fz);
  };

  const cells = n - 1;
  const baseColor = new Uint8Array(cells * cells * 3);
  const normals = new Float32Array(cells * cells * 3);
  const water = new Uint8Array(cells * cells);
  const heightCell = new Float32Array(cells * cells);

  const setColor = (index, r, g, b) => {
    baseColor[index * 3] = r;
    baseColor[index * 3 + 1] = g;
    baseColor[index * 3 + 2] = b;
  };

  for (let iz = 0; iz < cells; iz += 1) {
    for (let ix = 0; ix < cells; ix += 1) {
      const i = iz * cells + ix;
      const h00 = heights[iz * n + ix];
      const h10 = heights[iz * n + ix + 1];
      const h01 = heights[(iz + 1) * n + ix];
      const h11 = heights[(iz + 1) * n + ix + 1];
      const avg = (h00 + h10 + h01 + h11) * 0.25;
      heightCell[i] = avg;
      const slope = (Math.abs(h10 - h00) + Math.abs(h11 - h01) + Math.abs(h01 - h00) + Math.abs(h11 - h10)) / (cell * 2);
      const nx = (h00 + h01 - h10 - h11) / (cell * 2);
      const nz = (h00 + h10 - h01 - h11) / (cell * 2);
      const inv = 1 / Math.hypot(nx, 1, nz);
      normals[i * 3] = nx * inv;
      normals[i * 3 + 1] = inv;
      normals[i * 3 + 2] = nz * inv;

      if (avg < SEA - 0.4) {
        water[i] = 1;
        const depth = clamp(-avg / 90, 0, 1);
        setColor(i, 24 + 18 * (1 - depth), 92 + 40 * (1 - depth), 108 + 34 * (1 - depth));
        continue;
      }

      const wx = -half + (ix + 0.5) * cell;
      const wz = -half + (iz + 0.5) * cell;
      const grain = hash2(ix, iz, 91);
      const patch = fbm(wx * 0.004 + 3, wz * 0.004 + 8, 3, 61);

      if (avg < SEA + 5.5 && slope < 0.34) {
        setColor(i, 214 + grain * 16, 193 + grain * 14, 142 + grain * 10); // sand
      } else if (slope > 0.82 || avg > 215) {
        const band = 0.82 + grain * 0.18;
        setColor(i, (150 + patch * 44) * band, (94 + patch * 40) * band, (62 + patch * 26) * band); // ochre rock
      } else if (avg > 160) {
        setColor(i, 178 + grain * 18, 142 + grain * 16, 92 + grain * 12); // dry upland
      } else if (slope > 0.26 && avg > 22 && patch > 0.36) {
        // Terraced fields: three warm bands stepping up the valley slopes.
        const band = Math.floor(avg / 9) % 3;
        const palette = [
          [164, 164, 82],
          [124, 148, 72],
          [186, 146, 78],
        ][band];
        const t = 0.9 + grain * 0.16;
        setColor(i, palette[0] * t, palette[1] * t, palette[2] * t);
      } else {
        const forest = patch > 0.62 && slope < 0.55;
        if (forest) setColor(i, 46 + grain * 16, 92 + grain * 22, 54 + grain * 14);
        else {
          const t = 0.9 + grain * 0.18;
          setColor(i, (92 + patch * 34) * t, (134 + patch * 40) * t, (70 + patch * 22) * t);
        }
      }
    }
  }

  return {
    n,
    cell,
    size,
    half,
    heights,
    cells,
    heightCell,
    baseColor,
    normals,
    water,
    heightAt,
    stripLocal: (x, z, strip) => runwayLocal(x, z, strip),
    isWaterAt: (x, z) => heightAt(x, z) < SEA - 0.4,
  };
}
