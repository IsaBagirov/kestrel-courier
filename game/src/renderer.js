// The hand-written painter's renderer. Every frame: sky gradient with stars, sun/moon halo and
// cloud banks; a level-of-detail terrain mesh sampled from the baked heightfield with flat
// shading and distance fog; sea shimmer; then depth-sorted objects — lit runways and their
// lamps, glowing lantern rings, the lighthouse and its sweeping beam, the fishing boat, warm
// town lights, conifer billboards, the Kestrel's shadow and the flat-shaded aircraft itself.
// Storm rain and crash smoke are drawn as final overlays. No images, no libraries.

import { CAMERA, WORLD } from './config.js';
import { clamp, dot, hash2, lerp, makeRng } from './math3d.js';
import { sceneRgba } from './scenes.js';
import { PLANE_FACES, PLANE_LIGHTS, LIVERY } from './plane-art.js';

const TILES = 6000;
const LIGHT_SPRITES = new Map();

function glowSprite(rgb, core = 255) {
  const key = `${rgb[0]},${rgb[1]},${rgb[2]},${core}`;
  let sprite = LIGHT_SPRITES.get(key);
  if (sprite) return sprite;
  sprite = document.createElement('canvas');
  sprite.width = 96;
  sprite.height = 96;
  const g = sprite.getContext('2d');
  const grad = g.createRadialGradient(48, 48, 0, 48, 48, 48);
  grad.addColorStop(0, `rgba(255,255,${Math.min(255, core)},1)`);
  grad.addColorStop(0.16, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.95)`);
  grad.addColorStop(0.42, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.34)`);
  grad.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 96, 96);
  LIGHT_SPRITES.set(key, sprite);
  return sprite;
}

function cloudSprite(scene) {
  const key = `cloud:${scene.id}`;
  let sprite = LIGHT_SPRITES.get(key);
  if (sprite) return sprite;
  sprite = document.createElement('canvas');
  sprite.width = 160;
  sprite.height = 128;
  const g = sprite.getContext('2d');
  const lit = scene.cloud.lit;
  const shade = scene.cloud.shade;
  // Under-shade first, then a lifted lit crown gives the puffs a travel-poster two-tone look.
  const draw = (cx, cy, rx, ry, c0, c1, alpha) => {
    const grad = g.createRadialGradient(cx, cy - ry * 0.2, ry * 0.1, cx, cy, ry);
    grad.addColorStop(0, `rgba(${c0[0]},${c0[1]},${c0[2]},${alpha})`);
    grad.addColorStop(0.55, `rgba(${c1[0]},${c1[1]},${c1[2]},${alpha * 0.8})`);
    grad.addColorStop(1, `rgba(${c1[0]},${c1[1]},${c1[2]},0)`);
    g.save();
    g.translate(cx, cy);
    g.scale(1, ry / rx);
    g.translate(-cx, -cy);
    g.fillStyle = grad;
    g.beginPath();
    g.arc(cx, cy, rx, 0, Math.PI * 2);
    g.fill();
    g.restore();
  };
  draw(80, 78, 62, 48, shade, shade, 0.9);
  draw(80, 62, 56, 44, lit, lit, 0.95);
  draw(54, 70, 36, 32, lit, lit, 0.8);
  draw(108, 70, 38, 32, lit, lit, 0.8);
  LIGHT_SPRITES.set(key, sprite);
  return sprite;
}

export class Renderer {
  constructor(canvas, world) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.world = world;
    this.terrain = world.terrain;
    this.width = 1280;
    this.height = 720;
    this.dpr = 1;
    this.time = 0;
    this.tilePool = [];
    for (let i = 0; i < TILES; i += 1) {
      this.tilePool.push({ depth: 0, sx0: 0, sy0: 0, sx1: 0, sy1: 0, sx2: 0, sy2: 0, sx3: 0, sy3: 0, color: '#000' });
    }
    this.runways = world.strips.map((s) => this._bakeRunway(s));
    this.lighthouseFaces = this._bakeLighthouse();
    this.skyCache = null;
    this.glowKey = '';
    this.cloudSeeds = makeRng(771);
    this.rainSeeds = [];
    for (let i = 0; i < 190; i += 1) this.rainSeeds.push([this.cloudSeeds(), this.cloudSeeds(), this.cloudSeeds(), this.cloudSeeds()]);
    this.ringFrames = [];
    this.tmp = [0, 0, 0, 0];
  }

  /** Logical space stays 1280x720; the backing store scales with dpr and CSS fits the stage. */
  setViewport(width, height, dpr) {
    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
  }

  // ---- static geometry baked once ----

  _bakeRunway(strip) {
    const { x, z, yaw, length, width, elevation } = strip;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const at = (along, across, lift = 0.18) => [x + fx * along + rx * across, elevation + lift, z + fz * along + rz * across];
    const L = length / 2;
    const W = width / 2;
    const marks = [];
    // Centreline dashes.
    for (let a = -L + 46; a < L - 46; a += 58) {
      if (Math.abs(a) < 12) continue;
      marks.push({ pts: [at(a - 15, -0.65), at(a + 15, -0.65), at(a + 15, 0.65), at(a - 15, 0.65)], color: 1 });
    }
    // Threshold piano keys at both ends.
    for (const end of [-1, 1]) {
      for (let k = 0; k < 6; k += 1) {
        const across = -W + 5 + k * ((width - 10) / 5);
        if (Math.abs(across) < 1.2) continue;
        marks.push({
          pts: [
            at(end * (L - 46), across - 1.15),
            at(end * (L - 20), across - 1.15),
            at(end * (L - 20), across + 1.15),
            at(end * (L - 46), across + 1.15),
          ],
          color: 1,
        });
      }
      // Aiming point blocks.
      marks.push({
        pts: [at(end * (L - 150), -2.8), at(end * (L - 110), -2.8), at(end * (L - 110), -1.2), at(end * (L - 150), -1.2)],
        color: 1,
      });
      marks.push({
        pts: [at(end * (L - 150), 1.2), at(end * (L - 110), 1.2), at(end * (L - 110), 2.8), at(end * (L - 150), 2.8)],
        color: 1,
      });
    }
    return {
      strip,
      body: [at(-L, -W), at(L, -W), at(L, W), at(-L, W)],
      shoulder: [at(-L - 16, -W - 14, 0.08), at(L + 16, -W - 14, 0.08), at(L + 16, W + 14, 0.08), at(-L - 16, W + 14, 0.08)],
      marks,
      centre: [x, elevation, z],
    };
  }

  _bakeLighthouse() {
    const lh = this.world.lighthouse;
    const faces = [];
    const sides = 6;
    const baseR = 6.4;
    const topR = 3.3;
    const bands = 5;
    const ptsAt = (t, i, r) => {
      const a = (i / sides) * Math.PI * 2 + 0.35;
      return [lh.x + Math.cos(a) * r, lh.baseY + lh.height * t, lh.z + Math.sin(a) * r];
    };
    for (let b = 0; b < bands; b += 1) {
      const t0 = b / bands;
      const t1 = (b + 1) / bands;
      const r0 = lerp(baseR, topR, t0);
      const r1 = lerp(baseR, topR, t1);
      const col = b % 2 === 0 ? [238, 232, 216] : [198, 76, 58];
      for (let i = 0; i < sides; i += 1) {
        const j = (i + 1) % sides;
        faces.push({ pts: [ptsAt(t0, i, r0), ptsAt(t0, j, r0), ptsAt(t1, j, r1), ptsAt(t1, i, r1)], color: col });
      }
    }
    // Gallery, lamp room and roof cap.
    const lampY = lh.baseY + lh.height;
    for (let i = 0; i < sides; i += 1) {
      const j = (i + 1) % sides;
      const a = (i / sides) * Math.PI * 2 + 0.35;
      const b2 = (j / sides) * Math.PI * 2 + 0.35;
      const g0 = [lh.x + Math.cos(a) * 4.6, lampY, lh.z + Math.sin(a) * 4.6];
      const g1 = [lh.x + Math.cos(b2) * 4.6, lampY, lh.z + Math.sin(b2) * 4.6];
      faces.push({ pts: [g0, g1, g1, g0], color: [64, 60, 58] }); // thin gallery ring (degenerate quad tolerated)
      const l0 = [lh.x + Math.cos(a) * 3.1, lampY + 0.4, lh.z + Math.sin(a) * 3.1];
      const l1 = [lh.x + Math.cos(b2) * 3.1, lampY + 0.4, lh.z + Math.sin(b2) * 3.1];
      const l2 = [lh.x + Math.cos(b2) * 2.5, lampY + 5.2, lh.z + Math.sin(b2) * 2.5];
      const l3 = [lh.x + Math.cos(a) * 2.5, lampY + 5.2, lh.z + Math.sin(a) * 2.5];
      faces.push({ pts: [l0, l1, l2, l3], color: [255, 226, 154], glow: 1 });
    }
    faces.push({ pts: [[lh.x - 4.2, lampY + 5.2, lh.z - 4.2], [lh.x + 4.2, lampY + 5.2, lh.z - 4.2], [lh.x + 4.2, lampY + 5.2, lh.z + 4.2], [lh.x - 4.2, lampY + 5.2, lh.z + 4.2]], color: [72, 66, 64] });
    faces.push({ pts: [[lh.x, lampY + 11.4, lh.z], [lh.x - 4.4, lampY + 5.2, lh.z - 4.4], [lh.x - 4.4, lampY + 5.2, lh.z + 4.4]], color: [176, 70, 56] });
    faces.push({ pts: [[lh.x, lampY + 11.4, lh.z], [lh.x + 4.4, lampY + 5.2, lh.z + 4.4], [lh.x + 4.4, lampY + 5.2, lh.z - 4.4]], color: [150, 58, 46] });
    return { faces, lamp: [lh.x, lampY + 2.8, lh.z] };
  }

  // ---- sky pass ----

  _drawSky(cam, scene, time) {
    const ctx = this.ctx;
    const W = this.width;
    const H = this.height;
    const horizon = cam.cy + cam.f * Math.tan(clamp(cam.pitch, -1.2, 1.2));
    const hz = clamp(horizon, -H, H * 2);
    const grad = ctx.createLinearGradient(0, 0, 0, Math.max(H, hz));
    grad.addColorStop(0, sceneRgba(scene.skyTop, 1));
    grad.addColorStop(clamp(hz / Math.max(H, hz) * 0.55, 0.08, 0.7), sceneRgba(scene.skyMid, 1));
    grad.addColorStop(clamp(hz / Math.max(H, hz), 0.2, 0.98), sceneRgba(scene.skyHorizon, 1));
    grad.addColorStop(1, sceneRgba(scene.skyHorizon, 1));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    // Below the horizon is haze/sea colour.
    if (hz < H) {
      const low = ctx.createLinearGradient(0, hz, 0, H);
      low.addColorStop(0, sceneRgba(scene.fog, 1));
      low.addColorStop(1, sceneRgba([scene.fog[0] * 0.82, scene.fog[1] * 0.84, scene.fog[2] * 0.86], 1));
      ctx.fillStyle = low;
      ctx.fillRect(0, Math.max(0, hz), W, H - Math.max(0, hz));
    }

    // Stars at night.
    if (scene.stars > 0) {
      for (const star of this.world.stars) {
        const d = star.dir;
        const out = cam.project(cam.x + d[0] * 4000, cam.y + d[1] * 4000, cam.z + d[2] * 4000, this.tmp);
        if (!out[3]) continue;
        if (out[1] > hz - 6 || out[0] < -4 || out[0] > W + 4 || out[1] < -4) continue;
        const tw = 0.62 + 0.38 * Math.sin(time * 1.4 + star.tw);
        const a = scene.stars * star.mag * tw;
        ctx.fillStyle = `rgba(222,232,255,${a.toFixed(3)})`;
        const s = 0.7 + star.mag * 1.4;
        ctx.fillRect(out[0] - s / 2, out[1] - s / 2, s, s);
      }
    }

    // Sun or moon.
    const sun = scene.sun;
    const sunOut = cam.project(cam.x + sun.dir[0] * 4000, cam.y + sun.dir[1] * 4000, cam.z + sun.dir[2] * 4000, [0, 0, 0, 0]);
    if (sunOut[3] && sun.intensity > 0.01) {
      const sx = sunOut[0];
      const sy = sunOut[1];
      const scale = cam.f / 900;
      if (sun.haloSize > 0) {
        const halo = ctx.createRadialGradient(sx, sy, 0, sx, sy, sun.haloSize * scale);
        halo.addColorStop(0, sceneRgba(scene.skyGlow, 0.62 * sun.intensity + 0.2));
        halo.addColorStop(0.32, sceneRgba(scene.skyGlow, 0.28 * sun.intensity + 0.08));
        halo.addColorStop(1, sceneRgba(scene.skyGlow, 0));
        ctx.fillStyle = halo;
        ctx.fillRect(sx - sun.haloSize * scale, sy - sun.haloSize * scale, sun.haloSize * scale * 2, sun.haloSize * scale * 2);
      }
      if (sun.discSize > 0) {
        const r = sun.discSize * scale;
        ctx.fillStyle = sceneRgba(scene.sun.color, 0.96);
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
        const core = ctx.createRadialGradient(sx - r * 0.2, sy - r * 0.2, 0, sx, sy, r);
        core.addColorStop(0, 'rgba(255,252,236,0.95)');
        core.addColorStop(0.7, 'rgba(255,240,200,0.5)');
        core.addColorStop(1, 'rgba(255,230,180,0)');
        ctx.fillStyle = core;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
        if (scene.moon) {
          ctx.fillStyle = sceneRgba(scene.skyTop, 0.9);
          ctx.beginPath();
          ctx.arc(sx + r * 0.34, sy - r * 0.18, r * 0.86, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    // Horizon glow band.
    const band = ctx.createLinearGradient(0, hz - 90, 0, hz + 14);
    band.addColorStop(0, sceneRgba(scene.skyGlow, 0));
    band.addColorStop(0.72, sceneRgba(scene.skyGlow, 0.34));
    band.addColorStop(1, sceneRgba(scene.skyGlow, 0));
    ctx.fillStyle = band;
    ctx.fillRect(0, hz - 90, W, 104);
  }

  _drawClouds(cam, scene, time) {
    const ctx = this.ctx;
    const sprite = cloudSprite(scene);
    const items = [];
    for (const cloud of this.world.clouds) {
      for (const puff of cloud.puffs) {
        const wx = cloud.x + puff.ox + Math.sin(time * 0.03 + cloud.z * 0.001) * 16;
        const wy = cloud.y + puff.oy;
        const wz = cloud.z + puff.oz;
        const p = cam.project(wx, wy, wz, [0, 0, 0, 0]);
        if (!p[3]) continue;
        const r = (cam.f * puff.r) / p[2];
        if (r < 2 || p[2] > 6200) continue;
        if (p[0] + r < 0 || p[0] - r > this.width) continue;
        items.push({ x: p[0], y: p[1], r, depth: p[2] });
      }
    }
    items.sort((a, b) => b.depth - a.depth);
    ctx.save();
    for (const it of items) {
      const near = clamp((it.depth - 300) / 1200, 0, 1);
      const fade = clamp(1 - (it.depth - 4200) / 2000, 0, 1);
      ctx.globalAlpha = scene.cloud.alpha * (0.55 + near * 0.4) * fade;
      const w = it.r * 2.5;
      const h = it.r * 2.0;
      ctx.drawImage(sprite, it.x - w / 2, it.y - h / 2, w, h);
    }
    ctx.restore();
  }

  // ---- terrain tiles ----

  _collectTiles(cam, scene, cx, cz, time) {
    const terrain = this.terrain;
    const heights = terrain.heights;
    const n = terrain.n;
    const cells = terrain.cells;
    const cell = terrain.cell;
    const half = terrain.half;
    const baseColor = terrain.baseColor;
    const normals = terrain.normals;
    const water = terrain.water;
    const tilePool = this.tilePool;
    let count = 0;
    const W = this.width;
    const H = this.height;
    const near = cam.near;
    const centerX = ((cx + half) / cell) | 0;
    const centerZ = ((cz + half) / cell) | 0;
    const sun = scene.sun.dir;
    const amb = scene.ambient;
    const sunC = scene.sun.color;
    const sunI = scene.sun.intensity * 1.22;
    const fogC = scene.fog;
    const fogD = scene.fogDensity;
    const fogP = scene.fogPower;
    const glint = scene.waterGlint;
    const bands = [
      [0, 22, 1],
      [22, 44, 2],
      [44, 80, 4],
    ];

    for (const [inner, outer, step] of bands) {
      const gx0 = Math.max(0, Math.floor((centerX - outer) / step) * step);
      const gx1 = Math.min(cells - step, Math.ceil((centerX + outer) / step) * step);
      const gz0 = Math.max(0, Math.floor((centerZ - outer) / step) * step);
      const gz1 = Math.min(cells - step, Math.ceil((centerZ + outer) / step) * step);
      for (let gz = gz0; gz <= gz1; gz += step) {
        for (let gx = gx0; gx <= gx1; gx += step) {
          const midX = gx + (step >> 1);
          const midZ = gz + (step >> 1);
          const distCells = Math.max(Math.abs(midX - centerX), Math.abs(midZ - centerZ));
          if (distCells <= inner || distCells > outer) continue;
          if (count >= TILES) break;

          // Sample the four corner heights at grid resolution.
          const x0 = -half + gx * cell;
          const z0 = -half + gz * cell;
          const x1 = -half + (gx + step) * cell;
          const z1 = -half + (gz + step) * cell;
          const h00 = heights[gz * n + gx];
          const h10 = heights[gz * n + gx + step];
          const h11 = heights[(gz + step) * n + gx + step];
          const h01 = heights[(gz + step) * n + gx];

          const p0 = cam.project(x0, h00, z0, this.tmp);
          if (p0[2] <= near) continue;
          const p0x = p0[0];
          const p0y = p0[1];
          const p0z = p0[2];
          const p1 = cam.project(x1, h10, z0, this.tmp);
          if (p1[2] <= near) continue;
          const p1x = p1[0];
          const p1y = p1[1];
          const p1z = p1[2];
          const p2 = cam.project(x1, h11, z1, this.tmp);
          if (p2[2] <= near) continue;
          const p2x = p2[0];
          const p2y = p2[1];
          const p2z = p2[2];
          const p3 = cam.project(x0, h01, z1, this.tmp);
          if (p3[2] <= near) continue;
          const p3x = p3[0];
          const p3y = p3[1];
          const p3z = p3[2];

          const minX = Math.min(p0x, p1x, p2x, p3x);
          const maxX = Math.max(p0x, p1x, p2x, p3x);
          if (maxX < -2 || minX > W + 2) continue;
          const minY = Math.min(p0y, p1y, p2y, p3y);
          const maxY = Math.max(p0y, p1y, p2y, p3y);
          if (maxY < -2 || minY > H + 2) continue;

          const depth = (p0z + p1z + p2z + p3z) * 0.25;
          const ci = Math.min(midZ, cells - 1) * cells + Math.min(midX, cells - 1);
          let r = baseColor[ci * 3];
          let g = baseColor[ci * 3 + 1];
          let b = baseColor[ci * 3 + 2];

          if (water[ci]) {
            // Animated sea shimmer blended toward the scene glint.
            const ph = gx * 0.31 + gz * 0.53;
            const sw = 0.5 + 0.5 * Math.sin(time * 1.05 + ph) * Math.sin(time * 0.47 + ph * 0.73);
            const k = sw * 0.2;
            r += (glint[0] - r) * k;
            g += (glint[1] - g) * k;
            b += (glint[2] - b) * k;
          } else {
            const nx = normals[ci * 3];
            const ny = normals[ci * 3 + 1];
            const nz = normals[ci * 3 + 2];
            const ndl = Math.max(0, nx * sun[0] + ny * sun[1] + nz * sun[2]);
            const lr = amb[0] + (sunC[0] / 255) * sunI * ndl;
            const lg = amb[1] + (sunC[1] / 255) * sunI * ndl;
            const lb = amb[2] + (sunC[2] / 255) * sunI * ndl;
            const grain = 0.94 + hash2(gx, gz, 5) * 0.12;
            r = r * lr * grain;
            g = g * lg * grain;
            b = b * lb * grain;
          }

          // Distance fog.
          const t = 1 - Math.exp(-Math.pow(depth * fogD, fogP));
          r += (fogC[0] - r) * t;
          g += (fogC[1] - g) * t;
          b += (fogC[2] - b) * t;

          const tile = tilePool[count];
          tile.depth = depth;
          // Expand each quad a hair outward so shared edges never show background seams.
          const mx = (p0x + p1x + p2x + p3x) * 0.25;
          const my = (p0y + p1y + p2y + p3y) * 0.25;
          const ex = (v) => (v > mx ? 0.45 : v < mx ? -0.45 : 0);
          const ey = (v) => (v > my ? 0.45 : v < my ? -0.45 : 0);
          tile.sx0 = p0x + ex(p0x); tile.sy0 = p0y + ey(p0y);
          tile.sx1 = p1x + ex(p1x); tile.sy1 = p1y + ey(p1y);
          tile.sx2 = p2x + ex(p2x); tile.sy2 = p2y + ey(p2y);
          tile.sx3 = p3x + ex(p3x); tile.sy3 = p3y + ey(p3y);
          tile.color = `rgb(${r < 0 ? 0 : r > 255 ? 255 : r | 0},${g < 0 ? 0 : g > 255 ? 255 : g | 0},${b < 0 ? 0 : b > 255 ? 255 : b | 0})`;
          count += 1;
        }
      }
    }
    return count;
  }

  // ---- object helpers ----

  _blendColor(baseRgb, depth, scene, shade = 1) {
    const t = 1 - Math.exp(-Math.pow(depth * scene.fogDensity, scene.fogPower));
    const r = baseRgb[0] * shade + (scene.fog[0] - baseRgb[0] * shade) * t;
    const g = baseRgb[1] * shade + (scene.fog[1] - baseRgb[1] * shade) * t;
    const b = baseRgb[2] * shade + (scene.fog[2] - baseRgb[2] * shade) * t;
    return `rgb(${r | 0},${g | 0},${b | 0})`;
  }

  /** Project a world point into a reusable scratch array; returns null when behind the camera. */
  _proj(cam, x, y, z) {
    const out = this.tmp;
    cam.project(x, y, z, out);
    return out[3] ? out : null;
  }

  _drawRunway(cam, scene, run, ctx) {
    const center = run.centre;
    const { width, length } = run.strip;
    const p = cam.project(center[0], center[1], center[2], [0, 0, 0, 0]);
    if (!p[3]) return;
    const depth = p[2];
    if (depth > 5200) return;
    const fog = clamp(depth * scene.fogDensity, 0, 1);
    const asphalt = scene.id === 'night' ? [30, 36, 54] : scene.id === 'storm' ? [40, 48, 54] : [70, 66, 72];
    const shoulder = scene.id === 'night' ? [18, 24, 40] : scene.id === 'storm' ? [42, 52, 52] : [112, 100, 86];
    const markCol = scene.id === 'night' ? [228, 234, 250] : scene.id === 'storm' ? [206, 220, 218] : [244, 234, 214];

    const quad = (pts, r, g, b, alpha = 1) => {
      ctx.beginPath();
      for (let i = 0; i < pts.length; i += 1) {
        const q = cam.project(pts[i][0], pts[i][1], pts[i][2], this.tmp);
        if (!q[3]) return;
        if (i === 0) ctx.moveTo(q[0], q[1]);
        else ctx.lineTo(q[0], q[1]);
      }
      ctx.closePath();
      const fr = r + (scene.fog[0] - r) * fog;
      const fg = g + (scene.fog[1] - g) * fog;
      const fb = b + (scene.fog[2] - b) * fog;
      ctx.fillStyle = `rgba(${fr | 0},${fg | 0},${fb | 0},${alpha})`;
      ctx.fill();
    };
    quad(run.shoulder, shoulder[0], shoulder[1], shoulder[2]);
    quad(run.body, asphalt[0], asphalt[1], asphalt[2]);
    // Subtle wet sheen stripe along the centre in storm and night scenes.
    if (scene.id !== 'dusk') {
      const s = run.strip;
      const fx = Math.sin(s.yaw);
      const fz = Math.cos(s.yaw);
      const rx = Math.cos(s.yaw);
      const rz = -Math.sin(s.yaw);
      const a = s.length / 2 - 20;
      const pts = [
        [s.x - fx * a - rx * 3.2, s.elevation + 0.2, s.z - fz * a - rz * 3.2],
        [s.x + fx * a - rx * 3.2, s.elevation + 0.2, s.z + fz * a - rz * 3.2],
        [s.x + fx * a + rx * 3.2, s.elevation + 0.2, s.z + fz * a + rz * 3.2],
        [s.x - fx * a + rx * 3.2, s.elevation + 0.2, s.z - fz * a + rz * 3.2],
      ];
      const sheen = scene.id === 'night' ? [70, 84, 120] : [104, 122, 126];
      quad(pts, sheen[0], sheen[1], sheen[2], 0.5);
    }
    for (const m of run.marks) quad(m.pts, markCol[0], markCol[1], markCol[2], 0.92);
    void width;
    void length;
  }

  _drawLamp(ctx, cam, x, y, z, rgb, sizeMeters, alpha, core = 255) {
    const p = cam.project(x, y, z, this.tmp);
    if (!p[3] || p[2] > 4600) return;
    const depth = p[2];
    const r = clamp((cam.f * sizeMeters * 7.5) / depth, 2.2, 150);
    if (p[0] + r < 0 || p[0] - r > this.width || p[1] + r < 0 || p[1] - r > this.height) return;
    const fade = clamp(1 - (depth - 2600) / 2000, 0.2, 1);
    const sprite = glowSprite(rgb, core);
    ctx.globalAlpha = clamp(alpha * fade, 0, 1);
    ctx.drawImage(sprite, p[0] - r, p[1] - r, r * 2, r * 2);
  }

  _drawRing(ctx, cam, scene, mission, index, ring, normal, time, isTarget, passed) {
    const ux = normal[2];
    const uz = -normal[0];
    const ul = Math.hypot(ux, uz) || 1;
    const u = [ux / ul, 0, uz / ul];
    const v = [0, 1, 0];
    // v should be perpendicular to the ring's normal and u: use up projected.
    // For tilted normals a simple cross keeps the lantern circle honest.
    const vv = [-(normal[1] * u[2] - normal[2] * u[1]), -(normal[2] * u[0] - normal[0] * u[2]), -(normal[0] * u[1] - normal[1] * u[0])];
    const R = 27;
    const segs = 26;
    const pts = [];
    let depth = 0;
    let visible = 0;
    for (let i = 0; i < segs; i += 1) {
      const a = (i / segs) * Math.PI * 2;
      const px = ring.x + (u[0] * Math.cos(a) + vv[0] * Math.sin(a)) * R;
      const py = ring.y + (u[1] * Math.cos(a) + vv[1] * Math.sin(a)) * R;
      const pz = ring.z + (u[2] * Math.cos(a) + vv[2] * Math.sin(a)) * R;
      const p = cam.project(px, py, pz, [0, 0, 0, 0]);
      if (!p[3]) return false;
      pts.push(p[0], p[1]);
      depth += p[2];
      visible += 1;
    }
    depth /= visible;
    if (depth > 4200) return true;
    const light = scene.ring;
    const pulse = 0.5 + 0.5 * Math.sin(time * 5 + index);
    const fade = clamp(1 - (depth - 2200) / 1800, 0.2, 1);
    const core = isTarget ? 1 : passed ? 0.2 : 0.72;
    const lw = clamp((cam.f * 1.9) / depth, 1.4, 22);

    ctx.save();
    // Soft interior wash so the ring reads as a portal, not a hoop.
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.closePath();
    ctx.fillStyle = sceneRgba(light.glow, (isTarget ? 0.13 + pulse * 0.05 : 0.05) * fade * (passed ? 0.3 : 1));
    ctx.fill();

    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // Wide outer halo.
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.closePath();
    ctx.strokeStyle = sceneRgba(light.glow, 0.3 * fade * core);
    ctx.lineWidth = lw * 2.6;
    ctx.stroke();
    // Bright lantern-paper core.
    ctx.strokeStyle = sceneRgba(light.core, (isTarget ? 0.95 : 0.62) * fade * core);
    ctx.lineWidth = lw;
    ctx.stroke();

    // Radial tick marks and four hanging lantern diamonds around the hoop.
    for (let k = 0; k < 12; k += 1) {
      const a = (k / 12) * Math.PI * 2 + time * 0.12 * (isTarget ? 1 : 0.3);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const inner = R + 2.2;
      const outer = R + (k % 3 === 0 ? 8.5 : 5.2);
      const p1 = cam.project(ring.x + (u[0] * ca + vv[0] * sa) * inner, ring.y + (u[1] * ca + vv[1] * sa) * inner, ring.z + (u[2] * ca + vv[2] * sa) * inner, [0, 0, 0, 0]);
      const p2 = cam.project(ring.x + (u[0] * ca + vv[0] * sa) * outer, ring.y + (u[1] * ca + vv[1] * sa) * outer, ring.z + (u[2] * ca + vv[2] * sa) * outer, [0, 0, 0, 0]);
      if (!p1[3] || !p2[3]) continue;
      ctx.beginPath();
      ctx.moveTo(p1[0], p1[1]);
      ctx.lineTo(p2[0], p2[1]);
      ctx.strokeStyle = sceneRgba(k % 3 === 0 ? light.core : light.glow, 0.75 * fade * core);
      ctx.lineWidth = Math.max(1, lw * 0.34);
      ctx.stroke();
      if (k % 3 === 0) {
        const s = Math.max(2.4, (cam.f * 1.1) / depth);
        const dx = p2[0];
        const dy = p2[1];
        ctx.fillStyle = sceneRgba(light.core, 0.95 * fade * core);
        ctx.beginPath();
        ctx.moveTo(dx, dy - s * 1.4);
        ctx.lineTo(dx + s, dy);
        ctx.lineTo(dx, dy + s * 1.4);
        ctx.lineTo(dx - s, dy);
        ctx.closePath();
        ctx.fill();
      }
    }
    // Floating sparks orbiting the current target.
    if (isTarget && !passed) {
      for (let k = 0; k < 7; k += 1) {
        const a = time * (0.5 + k * 0.07) + k * 1.9;
        const rad = R * (0.72 + 0.3 * Math.sin(time * 1.3 + k));
        const p = cam.project(
          ring.x + (u[0] * Math.cos(a) + vv[0] * Math.sin(a)) * rad,
          ring.y + (u[1] * Math.cos(a) + vv[1] * Math.sin(a)) * rad + Math.sin(time * 2 + k) * 3,
          ring.z + (u[2] * Math.cos(a) + vv[2] * Math.sin(a)) * rad,
          [0, 0, 0, 0],
        );
        if (!p[3]) continue;
        const s = Math.max(1.6, (cam.f * 0.42) / p[2]);
        ctx.fillStyle = sceneRgba(light.core, 0.85 * fade);
        ctx.beginPath();
        ctx.arc(p[0], p[1], s, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
    return true;
  }

  // ---- main draw ----

  draw(game) {
    const ctx = this.ctx;
    const cam = game.camera;
    const scene = game.scene;
    const time = game.time;
    const W = this.width;
    const H = this.height;
    const plane = game.flight;
    this.time = time;
    this._gameBoatT = game.boatProgress ?? 0.42;
    this._gameCrashAge = game.crashAge ?? 0;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    this._drawSky(cam, scene, time);
    this._drawClouds(cam, scene, time);

    // Camera shake offsets every projected point by nudging the camera basis slightly.
    const shake = cam.shake;
    let savedYaw = 0;
    let savedPitch = 0;
    let savedRoll = 0;
    if (shake > 0.001) {
      savedYaw = cam.yaw;
      savedPitch = cam.pitch;
      savedRoll = cam.roll;
      cam.yaw += Math.sin(time * 61) * 0.008 * shake;
      cam.pitch += Math.sin(time * 47 + 1.3) * 0.007 * shake;
      cam.roll += Math.sin(time * 53 + 2.1) * 0.01 * shake;
      cam._setBasis();
    }

    // Terrain tiles.
    const tileCount = this._collectTiles(cam, scene, plane.x, plane.z, time);
    const tiles = this.tilePool.slice(0, tileCount);
    tiles.sort((a, b) => b.depth - a.depth);

    // Objects, each with a world depth for painter merge.
    const objects = game.state === 'menu' || game.state === 'paused' || game.worldVisible !== false
      ? this._collectObjects(game, cam, scene, time)
      : [];
    objects.sort((a, b) => b.depth - a.depth);

    // Merge far-to-near.
    ctx.lineJoin = 'round';
    let ti = 0;
    let oi = 0;
    while (ti < tiles.length || oi < objects.length) {
      const tile = tiles[ti];
      const obj = objects[oi];
      if (tile && (!obj || tile.depth >= obj.depth)) {
        ctx.fillStyle = tile.color;
        ctx.beginPath();
        ctx.moveTo(tile.sx0, tile.sy0);
        ctx.lineTo(tile.sx1, tile.sy1);
        ctx.lineTo(tile.sx2, tile.sy2);
        ctx.lineTo(tile.sx3, tile.sy3);
        ctx.closePath();
        ctx.fill();
        ti += 1;
      } else {
        ctx.save();
        obj.draw(ctx);
        ctx.restore();
        oi += 1;
      }
    }

    // The aircraft itself is always drawn after the merged world (it is the nearest thing).
    if (cam.mode !== 'cockpit' && game.showPlane && !plane.crashed) {
      this._drawPlane(game, cam, scene, time);
    } else if (cam.mode !== 'cockpit' && game.showPlane && plane.crashed) {
      this._drawWreck(game, cam, scene, time);
    }

    if (shake > 0.001) {
      cam.yaw = savedYaw;
      cam.pitch = savedPitch;
      cam.roll = savedRoll;
      cam._setBasis();
    }

    // Storm rain overlay.
    if (scene.rain > 0) this._drawRain(scene, time, plane, cam);

    // Lens vignette for mood.
    const vig = ctx.createRadialGradient(W / 2, H / 2, H * 0.38, W / 2, H / 2, H * 0.82);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, scene.id === 'night' ? 'rgba(0,4,18,0.42)' : scene.id === 'storm' ? 'rgba(10,22,26,0.36)' : 'rgba(28,12,24,0.24)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  _collectObjects(game, cam, scene, time) {
    const ctx = this.ctx;
    const objects = [];
    const plane = game.flight;
    const W = this.width;
    const H = this.height;
    const world = this.world;
    const terrain = this.terrain;

    // Runways. A runway is a long flat ribbon, so it is depth-keyed on its NEAREST threshold:
    // every terrain tile in front of the threshold is drawn after it (and may occlude it behind
    // a ridge), while the tiles under the apron and beyond are drawn first so the whole strip,
    // markings and piano keys included, stays visible instead of being overpainted mid-way.
    for (const run of this.runways) {
      const p = cam.project(run.centre[0], run.centre[1], run.centre[2], [0, 0, 0, 0]);
      if (!p[3] || p[2] > 5600) continue;
      const s = run.strip;
      const half = s.length / 2;
      const a = cam.project(s.x + s.fwd[0] * half, s.elevation, s.z + s.fwd[2] * half, [0, 0, 0, 0]);
      const b = cam.project(s.x - s.fwd[0] * half, s.elevation, s.z - s.fwd[2] * half, [0, 0, 0, 0]);
      let near = p[2];
      if (a[3]) near = Math.min(near, a[2]);
      if (b[3]) near = Math.min(near, b[2]);
      objects.push({ depth: near - 6, draw: (c) => this._drawRunway(cam, scene, run, c) });
    }

    // Lantern rings.
    if (game.mission) {
      const rings = game.mission.rings;
      for (let i = 0; i < rings.length; i += 1) {
        const r = rings[i];
        const prev = i > 0 ? rings[i - 1] : game.mission.start;
        const next = i < rings.length - 1 ? rings[i + 1] : game.mission.strip;
        let nx = next.x - prev.x;
        let ny = (next.y ?? prev.y ?? r.y) - prev.y;
        let nz = next.z - prev.z;
        const nl = Math.hypot(nx, ny * 0.3, nz) || 1;
        const normal = [nx / nl, (ny * 0.3) / nl, nz / nl];
        const c = cam.project(r.x, r.y, r.z, [0, 0, 0, 0]);
        if (!c[3]) continue;
        const passed = i < game.ringsPassed;
        const isTarget = i === game.nextRing;
        objects.push({
          depth: c[2] - 2,
          draw: (cc) => this._drawRing(cc, cam, scene, game.mission, i, r, normal, time, isTarget, passed),
        });
      }
    }

    // Runway lamps and approach lights.
    const lampPower = scene.runwayLights;
    if (lampPower > 0) {
      const pulse = 0.86 + 0.14 * Math.sin(time * 6);
      for (const s of world.strips) {
        for (const l of s.lights) {
          const dx = l.x - cam.x;
          const dz = l.z - cam.z;
          const d2 = dx * dx + dz * dz;
          if (d2 > 14_000_000) continue;
          const p = cam.project(l.x, l.y, l.z, [0, 0, 0, 0]);
          if (!p[3]) continue;
          const depth = p[2];
          objects.push({
            depth: depth - 1.5,
            draw: (c) => {
              c.save();
              c.globalCompositeOperation = 'lighter';
              const size = l.kind === 'approach' ? 0.4 : l.kind === 'threshold' ? 0.34 : 0.3;
              this._drawLamp(c, cam, l.x, l.y, l.z, l.color, size, lampPower * pulse);
              c.restore();
            },
          });
        }
      }
    }

    // Town lights: warm dots that only really show at dusk/night.
    const townGlow = scene.id === 'night' ? 0.85 : scene.id === 'dusk' ? 0.4 : 0.12;
    if (townGlow > 0.05) {
      for (const l of world.townLights) {
        const dx = l.x - cam.x;
        const dz = l.z - cam.z;
        if (dx * dx + dz * dz > 12_000_000) continue;
        const p = cam.project(l.x, l.y, l.z, [0, 0, 0, 0]);
        if (!p[3]) continue;
        const rgb = l.hue > 0.62 ? [255, 196, 112] : l.hue > 0.3 ? [255, 222, 160] : [255, 150, 96];
        const size = l.size * 0.6;
        objects.push({
          depth: p[2] - 1,
          draw: (c) => {
            c.save();
            c.globalCompositeOperation = 'lighter';
            this._drawLamp(c, cam, l.x, l.y, l.z, rgb, size, townGlow * (0.75 + 0.25 * Math.sin(time * 2 + l.x)), 255);
            c.restore();
          },
        });
      }
    }

    // Lighthouse: tower faces sorted by depth, lamp glow and sweeping beam.
    {
      const lh = this.lighthouseFaces;
      const centre = cam.project(world.lighthouse.x, world.lighthouse.baseY + 24, world.lighthouse.z, [0, 0, 0, 0]);
      if (centre[3] && centre[2] < 5600) {
        const depth = centre[2];
        objects.push({
          depth: depth - 4,
          draw: (c) => this._drawLighthouse(c, cam, scene, time, depth),
        });
      }
    }

    // Fishing boat.
    {
      const boatPos = world.boat.at(game.boatProgress ?? 0.42);
      const bob = Math.sin(time * 1.4) * 0.4 + Math.sin(time * 2.3 + 1) * 0.2;
      const bp = cam.project(boatPos.x, 2 + bob, boatPos.z, [0, 0, 0, 0]);
      if (bp[3] && bp[2] < 4200) {
        objects.push({
          depth: bp[2] - 2,
          draw: (c) => this._drawBoat(c, cam, scene, time, boatPos, bob),
        });
      }
    }

    // Trees: low-poly conifers, culled to the visible wedge.
    for (const tree of world.trees) {
      const dx = tree.x - cam.x;
      const dz = tree.z - cam.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 1900 * 1900) continue;
      if (dx * cam.forward[0] + dz * cam.forward[2] < -40) continue;
      const p = cam.project(tree.x, tree.y, tree.z, [0, 0, 0, 0]);
      if (!p[3] || p[0] < -80 || p[0] > W + 80) continue;
      const depth = p[2];
      objects.push({ depth, draw: (c) => this._drawTree(c, cam, scene, tree, depth) });
    }

    // Kestrel's ground shadow.
    if (game.showPlane && cam.mode !== 'cockpit' && !plane.crashed) {
      const gy = this._groundBelow(plane);
      const agl = Math.max(0, plane.y - gy);
      if (agl < 160) {
        const centre = cam.project(plane.x, gy + 0.4, plane.z, [0, 0, 0, 0]);
        if (centre[3]) {
          objects.push({
            depth: centre[2] - 0.5,
            draw: (c) => this._drawShadow(c, cam, plane, gy, agl),
          });
        }
      }
    }

    // Crash smoke column.
    if (plane.crashed) {
      const p = cam.project(plane.x, plane.y + 6, plane.z, [0, 0, 0, 0]);
      if (p[3]) objects.push({ depth: p[2] - 3, draw: (c) => this._drawSmoke(c, cam, plane, time) });
    }

    void ctx;
    void H;
    return objects;
  }

  _groundBelow(plane) {
    const terrain = this.terrain;
    const strip = plane.mission.strip;
    const { along, across } = terrain.stripLocal(plane.x, plane.z, strip);
    if (Math.abs(along) <= strip.length / 2 && Math.abs(across) <= strip.width / 2) return strip.elevation;
    return Math.max(0, terrain.heightAt(plane.x, plane.z));
  }

  _drawLighthouse(ctx, cam, scene, time, depth) {
    const faces = this.lighthouseFaces.faces;
    const sun = scene.sun.dir;
    const items = [];
    for (const f of faces) {
      let zsum = 0;
      let cx3 = 0;
      let cy3 = 0;
      let cz3 = 0;
      for (const p of f.pts) {
        const q = cam.project(p[0], p[1], p[2], [0, 0, 0, 0]);
        if (!q[3]) return;
        zsum += q[2];
        cx3 += p[0];
        cy3 += p[1];
        cz3 += p[2];
      }
      items.push({ f, depth: zsum / f.pts.length, cx: cx3 / f.pts.length, cz: cz3 / f.pts.length });
    }
    items.sort((a, b) => b.depth - a.depth);
    for (const it of items) {
      const f = it.f;
      // World lighting for the tower.
      let a = f.pts[0];
      let b = f.pts[1];
      let c = f.pts[2];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      let nx = u[1] * v[2] - u[2] * v[1];
      let ny = u[2] * v[0] - u[0] * v[2];
      let nz = u[0] * v[1] - u[1] * v[0];
      const nl = Math.hypot(nx, ny, nz) || 1;
      nx /= nl; ny /= nl; nz /= nl;
      const ndl = Math.abs(nx * sun[0] + ny * sun[1] + nz * sun[2]);
      const light = 0.62 + ndl * 0.5;
      const fogT = 1 - Math.exp(-Math.pow(it.depth * scene.fogDensity, scene.fogPower));
      let r = f.color[0] * light;
      let g = f.color[1] * light;
      let bl = f.color[2] * light;
      if (f.glow) {
        r = 255; g = 226; bl = 154;
      }
      r += (scene.fog[0] - r) * fogT;
      g += (scene.fog[1] - g) * fogT;
      bl += (scene.fog[2] - bl) * fogT;
      ctx.beginPath();
      for (let i = 0; i < f.pts.length; i += 1) {
        const q = cam.project(f.pts[i][0], f.pts[i][1], f.pts[i][2], this.tmp);
        if (!q[3]) continue;
        if (i === 0) ctx.moveTo(q[0], q[1]);
        else if (f.pts[i][0] === f.pts[i - 1][0] && f.pts[i][2] === f.pts[i - 1][2]) continue;
        else ctx.lineTo(q[0], q[1]);
      }
      ctx.closePath();
      ctx.fillStyle = `rgb(${r | 0},${g | 0},${bl | 0})`;
      ctx.fill();
    }

    // Lamp and beam.
    const lamp = this.lighthouseFaces.lamp;
    const power = scene.id === 'night' ? 1 : scene.id === 'dusk' ? 0.8 : 0.85;
    const ang = time * 0.55 + 0.6;
    const bx = Math.sin(ang);
    const bz = Math.cos(ang);
    const px = bz;
    const pz = -bx;
    const reach = 900;
    const spread = 120;
    const endY = Math.max(4, lamp[1] - 70);
    const quad = [
      [lamp[0], lamp[1], lamp[2]],
      [lamp[0] + bx * reach + px * spread, endY, lamp[2] + bz * reach + pz * spread],
      [lamp[0] + bx * reach - px * spread, endY, lamp[2] + bz * reach - pz * spread],
    ];
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.beginPath();
    let ok = true;
    for (let i = 0; i < quad.length; i += 1) {
      const q = cam.project(quad[i][0], quad[i][1], quad[i][2], this.tmp);
      if (!q[3]) { ok = false; break; }
      if (i === 0) ctx.moveTo(q[0], q[1]);
      else ctx.lineTo(q[0], q[1]);
    }
    if (ok) {
      ctx.closePath();
      const far = cam.project(lamp[0] + bx * reach, endY, lamp[2] + bz * reach, [0, 0, 0, 0]);
      const lp = cam.project(lamp[0], lamp[1], lamp[2], [0, 0, 0, 0]);
      if (far[3] && lp[3]) {
        const grad = ctx.createLinearGradient(lp[0], lp[1], far[0], far[1]);
        grad.addColorStop(0, `rgba(255,236,176,${0.42 * power})`);
        grad.addColorStop(0.45, `rgba(255,226,160,${0.16 * power})`);
        grad.addColorStop(1, 'rgba(255,220,150,0)');
        ctx.fillStyle = grad;
        ctx.fill();
      }
    }
    const flare = 1 + 0.14 * Math.sin(time * 3.1);
    this._drawLamp(ctx, cam, lamp[0], lamp[1], lamp[2], [255, 226, 150], 4.4 * flare, 0.95 * power, 255);
    this._drawLamp(ctx, cam, lamp[0], lamp[1], lamp[2], [255, 244, 210], 1.6 * flare, 1 * power, 255);
    ctx.restore();
    void depth;
  }

  _drawBoat(ctx, cam, scene, time, pos, bob) {
    const t2 = Math.min(1, (this._gameBoatT ?? 0.42) + 0.02);
    const ahead = this.world.boat.at(Math.min(1, (this._gameBoatT ?? 0.42) + 0.03));
    void t2;
    const dx = ahead.x - pos.x;
    const dz = ahead.z - pos.z;
    const h = Math.atan2(dx, dz);
    const fx = Math.sin(h);
    const fz = Math.cos(h);
    const rx = Math.cos(h);
    const rz = -Math.sin(h);
    const y = 1.2 + bob;
    const P = (f, r, up) => [pos.x + fx * f + rx * r, y + up, pos.z + fz * f + rz * r];
    const hull = scene.id === 'night' ? [58, 62, 78] : scene.id === 'storm' ? [62, 68, 72] : [126, 76, 52];
    const cabin = scene.id === 'night' ? [200, 196, 190] : [238, 226, 204];
    const quad = (pts, rgb) => {
      ctx.beginPath();
      for (let i = 0; i < pts.length; i += 1) {
        const q = cam.project(pts[i][0], pts[i][1], pts[i][2], this.tmp);
        if (!q[3]) return;
        if (i === 0) ctx.moveTo(q[0], q[1]);
        else ctx.lineTo(q[0], q[1]);
      }
      ctx.closePath();
      ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
      ctx.fill();
    };
    // Hull as a shallow box with a pointed bow, plus a deck stripe.
    quad([P(-6, -1.9, 0), P(-6, 1.9, 0), P(4.5, 1.5, 0), P(4.5, -1.5, 0)], [30, 34, 40]);
    quad([P(-7, -2.1, 1.6), P(-7, 2.1, 1.6), P(4, 2.3, 1.8), P(7.2, 0, 2.1)], hull);
    quad([P(4, 2.3, 1.8), P(4, -2.3, 1.8), P(7.2, 0, 2.1), P(7.2, 0, 2.1)], hull);
    quad([P(-4, -1.6, 1.65), P(-4, 1.6, 1.65), P(2, 1.5, 1.8), P(2, -1.5, 1.8)], scene.id === 'dusk' ? [176, 106, 64] : [90, 102, 112]);
    // Wheelhouse.
    quad([P(-2.4, -1.2, 1.7), P(-2.4, 1.2, 1.7), P(-2.4, 1.2, 4.4), P(-2.4, -1.2, 4.4)], cabin);
    quad([P(-2.4, 1.2, 1.7), P(1.4, 1.1, 1.7), P(1.4, 1.1, 4.1), P(-2.4, 1.2, 4.4)], cabin);
    quad([P(1.4, -1.1, 1.7), P(-2.4, -1.2, 1.7), P(-2.4, -1.2, 4.4), P(1.4, -1.1, 4.1)], [214, 200, 180]);
    quad([P(-2.6, -1.4, 4.5), P(-2.6, 1.4, 4.5), P(1.6, 1.2, 4.1), P(1.6, -1.2, 4.1)], scene.id === 'night' ? [76, 88, 118] : [86, 62, 56]);
    // Mast and lantern.
    const mast = P(-1.2, 0, 8.2);
    const lamp = P(-1.2, 0, 8.6);
    const m0 = P(-1.2, 0, 4.2);
    ctx.strokeStyle = scene.id === 'night' ? 'rgb(150,160,186)' : 'rgb(70,58,52)';
    ctx.lineWidth = Math.max(1.5, cam.f * 0.13 / cam.project(mast[0], mast[1], mast[2], [0, 0, 0, 0])[2]);
    const q0 = cam.project(m0[0], m0[1], m0[2], [0, 0, 0, 0]);
    const q1 = cam.project(mast[0], mast[1], mast[2], [0, 0, 0, 0]);
    if (q0[3] && q1[3]) {
      ctx.beginPath();
      ctx.moveTo(q0[0], q0[1]);
      ctx.lineTo(q1[0], q1[1]);
      ctx.stroke();
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const power = scene.id === 'night' ? 1 : 0.55;
    this._drawLamp(ctx, cam, lamp[0], lamp[1], lamp[2], [255, 196, 96], 2.6 * (1 + 0.08 * Math.sin(time * 4)), 0.95 * power);
    this._drawLamp(ctx, cam, pos.x - fx * 6, y + 2.4, pos.z - fz * 6, [255, 170, 90], 1.4, 0.7 * power);
    ctx.restore();
    // Wake: two broken pale strokes trailing behind the stern.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 5; k += 1) {
      const back = 9 + k * 6 + ((time * 3 + k * 4) % 6);
      const w0 = cam.project(pos.x - fx * back + rx * (2 + k * 0.5), 0.4, pos.z - fz * back + rz * (2 + k * 0.5), [0, 0, 0, 0]);
      const w1 = cam.project(pos.x - fx * (back + 5) + rx * (2.8 + k * 0.6), 0.4, pos.z - fz * (back + 5) + rz * (2.8 + k * 0.6), [0, 0, 0, 0]);
      const w2 = cam.project(pos.x - fx * back - rx * (2 + k * 0.5), 0.4, pos.z - fz * back - rz * (2 + k * 0.5), [0, 0, 0, 0]);
      const w3 = cam.project(pos.x - fx * (back + 5) - rx * (2.8 + k * 0.6), 0.4, pos.z - fz * (back + 5) - rz * (2.8 + k * 0.6), [0, 0, 0, 0]);
      if (!w0[3] || !w1[3] || !w2[3] || !w3[3]) continue;
      ctx.strokeStyle = `rgba(226,238,240,${0.34 - k * 0.05})`;
      ctx.lineWidth = Math.max(1, cam.f * 0.5 / w0[2]);
      ctx.beginPath();
      ctx.moveTo(w0[0], w0[1]);
      ctx.lineTo(w1[0], w1[1]);
      ctx.moveTo(w2[0], w2[1]);
      ctx.lineTo(w3[0], w3[1]);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawTree(ctx, cam, scene, tree, depth) {
    const base = cam.project(tree.x, tree.y, tree.z, this.tmp);
    if (!base[3]) return;
    const bx = base[0];
    const by = base[1];
    const top = cam.project(tree.x, tree.y + tree.h, tree.z, [0, 0, 0, 0]);
    if (!top[3]) return;
    const tx = top[0];
    const ty = top[1];
    const scale = cam.f / depth;
    const w = Math.max(1.8, tree.r * scale);
    const t = 1 - Math.exp(-Math.pow(depth * scene.fogDensity, scene.fogPower));
    const lightShade = scene.id === 'night' ? [10, 22, 34] : scene.id === 'storm' ? [30, 54, 50] : tree.tint > 0.5 ? [34, 78, 52] : [48, 96, 56];
    const midShade = scene.id === 'night' ? [8, 18, 30] : scene.id === 'storm' ? [24, 44, 42] : tree.tint > 0.5 ? [24, 60, 42] : [34, 72, 44];
    const blend = (c, k) => {
      const r = c[0] * k + (scene.fog[0] - c[0] * k) * t;
      const g = c[1] * k + (scene.fog[1] - c[1] * k) * t;
      const b = c[2] * k + (scene.fog[2] - c[2] * k) * t;
      return `rgb(${r | 0},${g | 0},${b | 0})`;
    };
    // Trunk.
    ctx.strokeStyle = blend(scene.id === 'night' ? [14, 20, 34] : [78, 56, 44], 1);
    ctx.lineWidth = Math.max(1, w * 0.16);
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(lerp(bx, tx, 0.35), lerp(by, ty, 0.35));
    ctx.stroke();
    // Two overlapping conifer tiers, lit left face / shaded right face.
    const h1 = lerp(by, ty, 0.26);
    const h2 = lerp(by, ty, 0.58);
    ctx.fillStyle = blend(lightShade, 1.06);
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(bx - w, h2);
    ctx.lineTo(bx - w * 0.15, h2 + (by - ty) * 0.04);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = blend(midShade, 1);
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(bx + w, h2);
    ctx.lineTo(bx + w * 0.15, h2 + (by - ty) * 0.04);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = blend(lightShade, 0.92);
    ctx.beginPath();
    ctx.moveTo(lerp(tx, bx, 0.14), lerp(ty, h1, 0.86));
    ctx.lineTo(bx - w * 1.18, h1);
    ctx.lineTo(bx - w * 0.15, h1 + (by - ty) * 0.04);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = blend(midShade, 0.92);
    ctx.beginPath();
    ctx.moveTo(lerp(tx, bx, 0.14), lerp(ty, h1, 0.86));
    ctx.lineTo(bx + w * 1.18, h1);
    ctx.lineTo(bx + w * 0.15, h1 + (by - ty) * 0.04);
    ctx.closePath();
    ctx.fill();
  }

  _drawShadow(ctx, cam, plane, gy, agl) {
    const alpha = clamp(0.44 * (1 - agl / 150), 0, 0.44);
    if (alpha < 0.01) return;
    const R = 7.4 + agl * 0.018;
    const fx = Math.sin(plane.yaw);
    const fz = Math.cos(plane.yaw);
    const rx = Math.cos(plane.yaw);
    const rz = -Math.sin(plane.yaw);
    ctx.beginPath();
    const pts = [[0, 0], [R * 1.02, R * 0.38], [R * 0.9, R * 0.52], [R * 0.38, R * 0.38], [0, R * 0.52], [-R * 0.38, R * 0.38], [-R * 0.9, R * 0.52], [-R * 1.02, R * 0.38], [-R * 0.34, 0], [-R * 0.78, -R * 0.62], [-R * 0.2, -R * 0.5], [0, -R * 1.38], [R * 0.2, -R * 0.5], [R * 0.78, -R * 0.62], [R * 0.34, 0]];
    let ok = true;
    for (let i = 0; i < pts.length; i += 1) {
      const lx = pts[i][0];
      const lz = pts[i][1];
      const wx = plane.x + rx * lx + fx * lz;
      const wz = plane.z + rz * lx + fz * lz;
      const q = cam.project(wx, gy + 0.5, wz, this.tmp);
      if (!q[3]) { ok = false; break; }
      if (i === 0) ctx.moveTo(q[0], q[1]);
      else ctx.lineTo(q[0], q[1]);
    }
    if (!ok) return;
    ctx.closePath();
    ctx.fillStyle = `rgba(18,16,24,${alpha})`;
    ctx.fill();
  }

  _drawPlane(game, cam, scene, time) {
    const ctx = this.ctx;
    const plane = game.flight;
    const fwd = [Math.sin(plane.yaw) * Math.cos(plane.pitch), Math.sin(plane.pitch), Math.cos(plane.yaw) * Math.cos(plane.pitch)];
    const r0 = [Math.cos(plane.yaw), 0, -Math.sin(plane.yaw)];
    const u0 = [fwd[1] * r0[2] - fwd[2] * r0[1], fwd[2] * r0[0] - fwd[0] * r0[2], fwd[0] * r0[1] - fwd[1] * r0[0]];
    const cr = Math.cos(plane.roll);
    const sr = Math.sin(plane.roll);
    const basisR = [r0[0] * cr - u0[0] * sr, r0[1] * cr - u0[1] * sr, r0[2] * cr - u0[2] * sr];
    const basisU = [u0[0] * cr + r0[0] * sr, u0[1] * cr + r0[1] * sr, u0[2] * cr + r0[2] * sr];
    const pos = [plane.x, plane.y, plane.z];
    const toWorld = (p) => [
      pos[0] + basisR[0] * p[0] + basisU[0] * p[1] + fwd[0] * p[2],
      pos[1] + basisR[1] * p[0] + basisU[1] * p[1] + fwd[1] * p[2],
      pos[2] + basisR[2] * p[0] + basisU[2] * p[1] + fwd[2] * p[2],
    ];
    const normalWorld = (n) => [
      basisR[0] * n[0] + basisU[0] * n[1] + fwd[0] * n[2],
      basisR[1] * n[0] + basisU[1] * n[1] + fwd[1] * n[2],
      basisR[2] * n[0] + basisU[2] * n[1] + fwd[2] * n[2],
    ];

    const sun = scene.sun.dir;
    const sunI = scene.sun.intensity;
    const amb = scene.ambient;
    const fogT = 1 - Math.exp(-Math.pow(cam.mode === 'cockpit' ? 10 * scene.fogDensity : 21 * scene.fogDensity, scene.fogPower));
    const items = [];
    for (const face of PLANE_FACES) {
      const wp = [];
      let sx = 0;
      let sy = 0;
      let sz = 0;
      let ok = true;
      let sumZ = 0;
      for (const p of face.pts) {
        const w = toWorld(p);
        const q = cam.project(w[0], w[1], w[2], this.tmp);
        if (!q[3]) { ok = false; break; }
        wp.push(q[0], q[1]);
        sx += w[0]; sy += w[1]; sz += w[2];
        sumZ += q[2];
      }
      if (!ok) continue;
      const n = face.pts.length;
      const center = [sx / n, sy / n, sz / n];
      // View vector to the face for a specular pop on glass, cowl and metal.
      const vx = cam.x - center[0];
      const vy = cam.y - center[1];
      const vz = cam.z - center[2];
      const vl = Math.hypot(vx, vy, vz) || 1;
      const nw = normalWorld(face.normal);
      const ndl = Math.abs(nw[0] * sun[0] + nw[1] * sun[1] + nw[2] * sun[2]);
      const half = (nw[0] * vx + nw[1] * vy + nw[2] * vz) / vl;
      const spec = face.kind === 'glass' ? Math.pow(Math.abs(half), 6) * 0.55 : face.kind === 'cowl' ? Math.pow(Math.abs(half), 10) * 0.4 : face.kind === 'wing' ? Math.pow(Math.abs(half), 14) * 0.18 : 0;
      const lightR = amb[0] * 1.18 + (scene.sun.color[0] / 255) * sunI * (0.4 + ndl * 0.78);
      const lightG = amb[1] * 1.18 + (scene.sun.color[1] / 255) * sunI * (0.4 + ndl * 0.78);
      const lightB = amb[2] * 1.18 + (scene.sun.color[2] / 255) * sunI * (0.4 + ndl * 0.78);
      const c = face.color;
      let r = c[0] * lightR + spec * 255;
      let g = c[1] * lightG + spec * 255;
      let b = c[2] * lightB + spec * 255;
      // Rim warm light from the scene's sky glow on upward faces.
      if (face.kind === 'glass' && scene.id === 'night') { r += 10; g += 22; b += 46; }
      r += (scene.fog[0] - r) * fogT;
      g += (scene.fog[1] - g) * fogT;
      b += (scene.fog[2] - b) * fogT;
      items.push({ depth: sumZ / n, wp, fill: `rgba(${clamp(r, 0, 255) | 0},${clamp(g, 0, 255) | 0},${clamp(b, 0, 255) | 0},${face.alpha})`, face });
    }
    items.sort((a, b) => b.depth - a.depth);

    // Draw the aircraft with a crisp subtle outline between panels: fill only, cheap and clean.
    for (const it of items) {
      ctx.beginPath();
      ctx.moveTo(it.wp[0], it.wp[1]);
      for (let i = 2; i < it.wp.length; i += 2) ctx.lineTo(it.wp[i], it.wp[i + 1]);
      ctx.closePath();
      ctx.fillStyle = it.fill;
      ctx.fill();
      if (it.wp.length <= 4) {
        ctx.strokeStyle = it.fill;
        ctx.lineWidth = 0.6;
        ctx.stroke();
      }
    }

    // Spinning prop blur ticks around the disc.
    if (scene && plane.speed > 3) {
      const disc = [];
      for (let i = 0; i < 24; i += 1) {
        const a = (i / 24) * Math.PI * 2 + time * 37;
        const p = toWorld([Math.cos(a) * 1.62, Math.sin(a) * 1.62 + 0.08, 4.14]);
        const q = cam.project(p[0], p[1], p[2], [0, 0, 0, 0]);
        if (q[3]) disc.push({ x: q[0], y: q[1], glow: 0.14 + 0.2 * Math.abs(Math.sin(a + time * 11)) });
      }
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const d of disc) {
        const sx = cam.f * 0.16 / 20;
        ctx.fillStyle = `rgba(230,232,238,${d.glow * 0.5})`;
        ctx.beginPath();
        ctx.arc(d.x, d.y, Math.max(0.8, sx), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Navigation lights glow.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const lamp of PLANE_LIGHTS) {
      const w = toWorld(lamp.local);
      const q = cam.project(w[0], w[1], w[2], [0, 0, 0, 0]);
      if (!q[3]) continue;
      let power = 0.95;
      if (lamp.name === 'strobe') power = Math.pow(Math.max(0, Math.sin(time * 5.2)), 8) * 1.0 + 0.06;
      if (lamp.name === 'tail') power = 0.7;
      const size = lamp.size * (lamp.name === 'strobe' ? 1.4 : 1.0);
      this._drawLamp(ctx, cam, w[0], w[1], w[2], lamp.color, size, power, lamp.name === 'tail' || lamp.name === 'strobe' ? 255 : 120);
    }
    ctx.restore();
    void LIVERY;
  }

  _drawWreck(game, cam, scene, time) {
    const ctx = this.ctx;
    const plane = game.flight;
    const age = game.crashAge;
    // A crumpled Kestrel silhouette and low fire.
    const p = cam.project(plane.x, plane.y + 2, plane.z, this.tmp);
    if (!p[3]) return;
    const s = cam.f / p[2];
    ctx.save();
    ctx.fillStyle = scene.id === 'night' ? '#3a2a30' : '#5a2f22';
    ctx.beginPath();
    ctx.ellipse(p[0], p[1], 7.4 * s, 2.6 * s, plane.yaw * -1 + 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d9772e';
    ctx.beginPath();
    ctx.ellipse(p[0] - 3.4 * s, p[1] - 1.2 * s, 2.1 * s, 1.5 * s, -0.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // Flickering fire glow near the wreck.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    this._drawLamp(ctx, cam, plane.x, plane.y + 2, plane.z, [255, 150, 60], 5 + Math.sin(time * 9) * 0.8, clamp(0.85 - age * 0.015, 0.25, 0.9), 255);
    ctx.restore();
  }

  _drawSmoke(ctx, cam, plane, time, c) {
    const age = this._gameCrashAge || 0;
    const sprite = glowSprite([60, 56, 58], 70);
    ctx.save();
    const count = 11;
    for (let i = 0; i < count; i += 1) {
      const rise = ((age * 14 + i * 13) % 120);
      const wx = plane.x + Math.sin(i * 2.3 + age * 0.6) * (2 + rise * 0.09);
      const wz = plane.z + Math.cos(i * 1.7 + age * 0.5) * (2 + rise * 0.09);
      const wy = plane.y + 4 + rise;
      const q = cam.project(wx, wy, wz, [0, 0, 0, 0]);
      if (!q[3]) continue;
      const r = clamp((cam.f * (2.6 + rise * 0.045)) / q[2], 4, 140);
      ctx.globalAlpha = clamp(0.5 * (1 - rise / 120), 0, 0.5);
      ctx.drawImage(sprite, q[0] - r, q[1] - r, r * 2, r * 2);
    }
    ctx.restore();
    void time;
  }

  _drawRain(scene, time, plane, cam) {
    const ctx = this.ctx;
    const W = this.width;
    const H = this.height;
    const intensity = scene.rain;
    ctx.save();
    ctx.lineCap = 'round';
    // Speed streaks: slightly stronger when the aircraft moves fast.
    const speedPull = clamp(plane.speed / 80, 0.4, 1.1);
    for (let pass = 0; pass < 2; pass += 1) {
      ctx.strokeStyle = pass === 0 ? 'rgba(196,216,220,0.20)' : 'rgba(226,240,242,0.26)';
      ctx.lineWidth = pass === 0 ? 1.1 : 1.8;
      ctx.beginPath();
      for (let i = pass * 60; i < (pass + 1) * 60 + 40; i += 1) {
        const seed = this.rainSeeds[i % this.rainSeeds.length];
        const fall = time * (1.6 + seed[2] * 1.2) * 420 * speedPull;
        const x = ((seed[0] * W + seed[3] * 240 + fall * 0.28) % (W + 160)) - 80;
        const y = ((seed[1] * H + fall) % (H + 120)) - 60;
        const len = 20 + seed[2] * 26 + speedPull * 8;
        ctx.moveTo(x, y);
        ctx.lineTo(x - len * 0.34, y + len);
      }
      ctx.globalAlpha = intensity;
      ctx.stroke();
    }
    ctx.restore();
  }
}
