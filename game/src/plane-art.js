// The Kestrel: an original single-engine bush plane built from flat-shaded polygons in local
// space (+z nose, +x right wing, +y up). Sunset-orange fuselage, cream belly and wings, teal
// cheat line, orange wingtips, dark canopy glass, a spinning prop disc and three nav lights.
// The renderer rotates these faces into the world and paints them; nothing here is a texture.

export const LIVERY = {
  orange: [232, 112, 44],
  orangeDeep: [196, 82, 30],
  cream: [246, 230, 198],
  creamShade: [214, 194, 158],
  teal: [38, 138, 148],
  glass: [30, 58, 82],
  dark: [38, 40, 46],
  metal: [170, 168, 160],
  prop: [52, 54, 60],
  window: [255, 214, 120],
};

const faces = [];

function quad(a, b, c, d, color, kind = 'skin', alpha = 1) {
  faces.push({ pts: [a, b, c, d], color, kind, alpha });
}
function tri(a, b, c, color, kind = 'skin', alpha = 1) {
  faces.push({ pts: [a, b, c], color, kind, alpha });
}

// ---- fuselage: an eight-sided tube tapering from spinner to tail cone ----
const stations = [
  { z: 3.95, r: 0.74 },
  { z: 2.55, r: 0.86 },
  { z: 1.35, r: 0.82 },
  { z: 0.0, r: 0.74 },
  { z: -1.45, r: 0.56 },
  { z: -2.85, r: 0.36 },
  { z: -4.35, r: 0.15 },
  { z: -4.95, r: 0.05 },
];
const SIDES = 8;
const ringPoint = (station, j) => {
  const a = (j / SIDES) * Math.PI * 2 + Math.PI / SIDES;
  return [Math.cos(a) * station.r, Math.sin(a) * station.r + 0.08, station.z];
};
for (let i = 0; i < stations.length - 1; i += 1) {
  for (let j = 0; j < SIDES; j += 1) {
    const a = ringPoint(stations[i], j);
    const b = ringPoint(stations[i], j + 1);
    const c = ringPoint(stations[i + 1], j + 1);
    const d = ringPoint(stations[i + 1], j);
    const mid = ((j + 0.5) / SIDES) * Math.PI * 2 + Math.PI / SIDES;
    const sy = Math.sin(mid);
    let color = LIVERY.orange;
    if (i === 0) color = LIVERY.orangeDeep; // engine cowl
    else if (sy < -0.42) color = LIVERY.cream;
    else if (sy < -0.05) color = LIVERY.teal;
    quad(a, b, c, d, color, i === 0 ? 'cowl' : 'skin');
  }
}
// Nose cap and tail cap are painted as small fans.
const noseRing = [];
for (let j = 0; j < SIDES; j += 1) noseRing.push(ringPoint(stations[0], j));
for (let j = 0; j < SIDES; j += 1) tri([0, 0.08, 3.95], noseRing[j], noseRing[(j + 1) % SIDES], LIVERY.orangeDeep, 'cowl');

// ---- canopy: tinted glass wrapped over the cabin, slightly proud of the fuselage ----
const canopyRings = [
  { z: 0.95, r: 0.55, y: 0.62 },
  { z: 1.55, r: 0.66, y: 0.66 },
  { z: 2.25, r: 0.55, y: 0.6 },
];
const canopyArc = 6;
for (let i = 0; i < canopyRings.length - 1; i += 1) {
  for (let j = 0; j < canopyArc - 1; j += 1) {
    const a0 = Math.PI * (0.14 + (j / (canopyArc - 1)) * 0.72);
    const a1 = Math.PI * (0.14 + ((j + 1) / (canopyArc - 1)) * 0.72);
    const r0 = canopyRings[i];
    const r1 = canopyRings[i + 1];
    const p = (ring, a) => [Math.cos(a) * ring.r * 1.08, Math.sin(a) * ring.r + ring.y + 0.12, ring.z];
    quad(p(r0, a0), p(r0, a1), p(r1, a1), p(r1, a0), j === 1 ? LIVERY.glass : [40, 74, 102], 'glass');
  }
}

// ---- wings: high-mounted, tapered, dihedral, three spanwise colour panels per side ----
const wingStations = [
  { x: 0.55, y: 0.42, chord: 2.35 },
  { x: 3.1, y: 0.52, chord: 2.05 },
  { x: 4.45, y: 0.74, chord: 1.62 },
  { x: 5.72, y: 0.98, chord: 1.02 },
];
const wingTop = 0.12;
const wingBot = -0.09;
function wingStrip(side, s0, s1, topColor, botColor) {
  const a = wingStations[s0];
  const b = wingStations[s1];
  const zc = 0.72;
  const lead = (st) => zc + st.chord * 0.56;
  const trail = (st) => zc - st.chord * 0.44;
  const P = (st, x, y, z) => [x * side, st.y + y, z];
  // top and bottom panels
  quad(P(a, a.x, wingTop, lead(a)), P(a, a.x, wingTop, trail(a)), P(b, b.x, wingTop, trail(b)), P(b, b.x, wingTop, lead(b)), topColor, 'wing');
  quad(P(a, a.x, wingBot, trail(a)), P(a, a.x, wingBot, lead(a)), P(b, b.x, wingBot, lead(b)), P(b, b.x, wingBot, trail(b)), botColor, 'wing');
  // leading edge (teal accent strip), trailing edge and tip cap
  quad(P(a, a.x, wingTop, lead(a)), P(b, b.x, wingTop, lead(b)), P(b, b.x, wingBot, lead(b)), P(a, a.x, wingBot, lead(a)), LIVERY.teal, 'wing');
  quad(P(a, a.x, wingBot, trail(a)), P(b, b.x, wingBot, trail(b)), P(b, b.x, wingTop, trail(b)), P(a, a.x, wingTop, trail(a)), LIVERY.orangeDeep, 'wing');
}
for (const side of [-1, 1]) {
  wingStrip(side, 0, 1, LIVERY.cream, LIVERY.creamShade);
  wingStrip(side, 1, 2, LIVERY.cream, LIVERY.creamShade);
  wingStrip(side, 2, 3, LIVERY.orange, LIVERY.orangeDeep);
  // tip cap closes the wing end
  const st = wingStations[3];
  const x = st.x * side;
  const zc = 0.72;
  quad(
    [x, st.y + wingTop, zc + st.chord * 0.56],
    [x, st.y + wingTop, zc - st.chord * 0.44],
    [x, st.y + wingBot, zc - st.chord * 0.44],
    [x, st.y + wingBot, zc + st.chord * 0.56],
    LIVERY.orangeDeep,
    'wing',
  );
  // Wing strut: a cream parallelogram from the lower fuselage out to the mid-wing.
  const inner = [side * 0.72, -0.42, 0.75];
  const outer = [side * 2.55, 0.44, 0.85];
  quad(
    [inner[0], inner[1] + 0.05, inner[2]],
    [outer[0], outer[1] + 0.05, outer[2]],
    [outer[0], outer[1], outer[2] - 0.16],
    [inner[0], inner[1], inner[2] - 0.16],
    LIVERY.cream,
    'wing',
  );
}

// ---- tail: horizontal stabiliser and the orange swept fin ----
const tailStations = [
  { x: 0.22, y: 0.6, chord: 1.2 },
  { x: 1.35, y: 0.7, chord: 0.95 },
  { x: 2.25, y: 0.82, chord: 0.58 },
];
for (const side of [-1, 1]) {
  for (let s = 0; s < 2; s += 1) {
    const a = tailStations[s];
    const b = tailStations[s + 1];
    const zc = -4.02;
    const P = (st, y, dz) => [st.x * side, st.y + y, zc + dz];
    const col = s === 1 ? LIVERY.orange : LIVERY.cream;
    quad(P(a, 0.05, a.chord * 0.52), P(a, 0.05, -a.chord * 0.48), P(b, 0.05, -b.chord * 0.48), P(b, 0.05, b.chord * 0.52), col, 'wing');
    quad(P(a, -0.04, -a.chord * 0.48), P(a, -0.04, a.chord * 0.52), P(b, -0.04, b.chord * 0.52), P(b, -0.04, -b.chord * 0.48), LIVERY.creamShade, 'wing');
  }
}
const finPts = [
  [0.22, 0.62, -4.35],
  [0.3, 2.35, -4.83],
  [0.3, 2.28, -3.88],
  [0.22, 0.55, -3.05],
];
for (const side of [-1, 1]) {
  const x = 0.03 * side;
  quad(
    [x, finPts[0][1], finPts[0][2]],
    [x, finPts[1][1], finPts[1][2]],
    [x, finPts[2][1], finPts[2][2]],
    [x, finPts[3][1], finPts[3][2]],
    side > 0 ? LIVERY.orange : LIVERY.orangeDeep,
    'fin',
  );
}
// Cream stripe across the fin and a small teal tail band.
quad([0.05, 1.25, -4.3], [0.06, 1.55, -4.36], [0.06, 1.5, -3.62], [0.05, 1.2, -3.5], LIVERY.cream, 'fin');
quad([-0.05, 1.25, -3.5], [-0.06, 1.5, -3.62], [-0.06, 1.55, -4.36], [-0.05, 1.3, -4.3], LIVERY.cream, 'fin');

// ---- landing gear: two springy legs and wheels under the fuselage ----
for (const side of [-1, 1]) {
  const x = side * 1.45;
  quad([x - 0.05, -0.4, 0.5], [x + 0.05, -0.4, 0.5], [x + 0.05, -1.45, 0.62], [x - 0.05, -1.45, 0.62], LIVERY.metal, 'gear');
  // wheel as a small square hub pair
  quad([x - 0.22, -1.6, 0.38], [x + 0.22, -1.6, 0.38], [x + 0.22, -1.6, 0.86], [x - 0.22, -1.6, 0.86], LIVERY.dark, 'gear');
  quad([x - 0.22, -1.36, 0.38], [x - 0.22, -1.36, 0.86], [x + 0.22, -1.36, 0.86], [x - 0.22, -1.36, 0.38], LIVERY.dark, 'gear');
}
// tail wheel
quad([-0.12, -0.2, -4.1], [0.12, -0.2, -4.1], [0.12, -0.2, -4.4], [-0.12, -0.2, -4.4], LIVERY.dark, 'gear');

// ---- propeller disc and spinner ----
const PROP_SEGMENTS = 18;
const propDisc = [];
for (let i = 0; i < PROP_SEGMENTS; i += 1) {
  const a = (i / PROP_SEGMENTS) * Math.PI * 2;
  propDisc.push([Math.cos(a) * 1.62, Math.sin(a) * 1.62 + 0.08, 4.12]);
}
faces.push({ pts: propDisc, color: LIVERY.prop, kind: 'prop', alpha: 0.26 });
const spinnerRing = [];
for (let i = 0; i < 8; i += 1) {
  const a = (i / 8) * Math.PI * 2;
  spinnerRing.push([Math.cos(a) * 0.38, Math.sin(a) * 0.38 + 0.08, 4.2]);
}
for (let i = 0; i < 8; i += 1) {
  tri([0, 0.08, 5.15], spinnerRing[i], spinnerRing[(i + 1) % 8], i % 2 ? LIVERY.orange : LIVERY.orangeDeep, 'cowl');
}

export const PLANE_FACES = faces.map((face) => {
  // Precompute a local-space normal so the renderer only needs to rotate it.
  const [a, b, c] = face.pts;
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const nx = u[1] * v[2] - u[2] * v[1];
  const ny = u[2] * v[0] - u[0] * v[2];
  const nz = u[0] * v[1] - u[1] * v[0];
  const l = Math.hypot(nx, ny, nz) || 1;
  return { ...face, normal: [nx / l, ny / l, nz / l] };
});

// Nav-light sprite sizes are in _drawLamp's metre units (r = f * size * 7.5 / depth); at the
// 21 m chase distance these land as crisp 15–20 px glows on the wingtips, not a white-out.
export const PLANE_LIGHTS = [
  { name: 'port', local: [-5.78, 1.0, 0.72], color: [255, 70, 64], size: 0.07 },
  { name: 'starboard', local: [5.78, 1.0, 0.72], color: [88, 255, 140], size: 0.062 },
  { name: 'tail', local: [0, 2.4, -4.88], color: [255, 244, 214], size: 0.03 },
  { name: 'strobe', local: [0, 0.55, -4.98], color: [255, 240, 220], size: 0.034 },
];
