// Mission definitions and scoring. Three courier sorties share one coast and one aircraft but
// ask different questions: thread lanterns and return home at dusk, carry medicine through a
// gusty storm corridor onto a short wet strip, or guide a fishing boat home at night.
// Final rings sit on each strip's extended approach line, so the last beacon always points the
// nose down the runway.

import { clamp, smoothstep } from './math3d.js';
import { PLANE, RANKS } from './config.js';

const DEG = Math.PI / 180;

function headingTo(from, to) {
  // Ordered pairs are [x, z] on the ground plane.
  return Math.atan2(to[0] - from[0], to[1] - from[1]);
}

function ring(x, y, z, radius = 34) {
  return { x, y, z, radius };
}

/** A point on the extended approach centreline: d metres before the threshold, at altitude y. */
function approach(strip, d, y, across = 0, radius = 34) {
  const back = strip.length / 2 + d;
  return ring(
    strip.x - strip.fwd[0] * back + strip.right[0] * across,
    y,
    strip.z - strip.fwd[2] * back + strip.right[2] * across,
    radius,
  );
}

export function createMissions(world) {
  const home = world.stripById('home');
  const coast = world.stripById('coast');
  const cape = world.stripById('cape');

  // ---- 1 · Lantern Run (golden hour, Kestrel Fields) ----
  // A lazy figure-eight: out over the river valley and bay, back across the terraces, then a
  // long final past the western mesas straight onto runway 01.
  const lanternRings = [
    ring(150, 196, 470),
    ring(650, 172, 220),
    ring(820, 150, -260),
    ring(560, 136, -760),
    ring(60, 168, -520),
    ring(-520, 214, -160),
    // Outer and inner markers on the extended centreline: turn onto final at the outer beacon.
    approach(home, 880, 196),
    approach(home, 560, 168),
  ];
  const lanternStart = { x: -420, y: 206, z: 592, speed: 54, throttle: 0.72 };

  // ---- 2 · Storm Relay (rain, Gullrock Strip) ----
  // Cross the bay high, then follow five storm beacons lined up like runway lights in the murk.
  const stormRings = [
    ring(0, 220, 150),
    ring(300, 174, -120),
    approach(coast, 1050, 132),
    approach(coast, 840, 107),
    approach(coast, 670, 89),
    approach(coast, 500, 72),
    approach(coast, 330, 58),
  ];
  const stormStart = { x: -360, y: 236, z: 320, speed: 56, throttle: 0.7 };

  // ---- 3 · Night Watch (moonlit cape, Lantern Cape strip) ----
  // Weave down the ridge toward the lighthouse headland; the last two beacons are final approach.
  const nightRings = [
    approach(cape, 990, 193, -28),
    approach(cape, 760, 172, 18),
    approach(cape, 530, 153, -10),
    approach(cape, 310, 142),
  ];
  const nightStart = { x: -760, y: 216, z: -180, speed: 52, throttle: 0.7 };

  const make = (def) => {
    const start = {
      ...def.start,
      yaw: headingTo([def.start.x, def.start.z], [def.rings[0].x, def.rings[0].z]),
      pitch: 0,
      roll: 0,
      fuel: def.fuel,
      hull: PLANE.hull,
    };
    return { ...def, start };
  };

  return [
    make({
      id: 'lantern',
      index: 1,
      scene: 'dusk',
      title: 'Lantern Run',
      kicker: 'Golden Hour Courier',
      objective: 'Thread 8 sky lanterns over the bay and valley, then land at Kestrel Fields.',
      briefing: 'Warm dusk, light wind, generous fuel. Rings top up five litres each.',
      stripId: 'home',
      strip: home,
      rings: lanternRings,
      start: lanternStart,
      fuel: 74,
      ringTopUp: 5,
      wind: [3.2, 0, 1.2],
      gust: 2.2,
      parTime: 118,
      accent: '#ffb24a',
      icon: 'lantern',
      boat: 0,
    }),
    make({
      id: 'storm',
      index: 2,
      scene: 'storm',
      title: 'Storm Relay',
      kicker: 'Medicine Through the Cell',
      objective: 'Follow 7 storm beacons across the bay to Gullrock Strip and land in the rain.',
      briefing: 'Gusty crosswind, poor visibility, very tight fuel. Beacons pay 3 litres.',
      stripId: 'coast',
      strip: coast,
      rings: stormRings,
      start: stormStart,
      fuel: 31,
      ringTopUp: 3,
      wind: [-8.5, 0, 3.5],
      gust: 8.5,
      parTime: 86,
      accent: '#7dffd2',
      icon: 'storm',
      boat: 0,
    }),
    make({
      id: 'night',
      index: 3,
      scene: 'night',
      title: 'Night Watch',
      kicker: 'Guide the Lantern Boat Home',
      objective: 'Guide the boat home down 4 beacons and land beside the lighthouse.',
      briefing: 'Dark, calm air, moonlit cape. The boat follows your beacon progress.',
      stripId: 'cape',
      strip: cape,
      rings: nightRings,
      start: nightStart,
      fuel: 56,
      ringTopUp: 4,
      wind: [2.4, 0, -1.6],
      gust: 1.6,
      parTime: 82,
      accent: '#ffd27a',
      icon: 'moon',
      boat: 1,
    }),
  ];
}

/** Boat progress along its cove approach: parked until beacons light the way at night. */
export function boatProgressFor(mission, ringsPassed, elapsed, completed) {
  if (mission.id !== 'night') return 0.42;
  if (completed) return 1;
  const base = 0.08;
  const byRings = ringsPassed / mission.rings.length;
  const creep = clamp(elapsed / 160, 0, 1) * 0.12;
  return clamp(base + byRings * 0.78 + creep, 0, 0.98);
}

/** Final grade from rings, landing quality, time and damage. Returns a letter rank and score. */
export function gradeLanding(mission, run) {
  const ringsPart = run.ringsPassed / mission.rings.length;
  const timePart = 1 - smoothstep(mission.parTime * 0.72, mission.parTime * 1.5, run.elapsed);
  const hullPart = run.hull / PLANE.hull;
  const fuelPart = clamp(run.fuel / mission.fuel, 0, 1);
  const touchdownPart = 1 - clamp(run.touchdownFpm / 620, 0, 1);
  const centrePart = 1 - clamp(run.centreOffset / 22, 0, 1);
  const score = clamp(
    ringsPart * 0.4 + timePart * 0.22 + hullPart * 0.16 + fuelPart * 0.08 + touchdownPart * 0.09 + centrePart * 0.05,
    0,
    1,
  );
  let rank = 'D';
  let note = 'Rough Landing';
  for (const r of RANKS) {
    if (score >= r.min) {
      rank = r.label;
      note = r.note;
      break;
    }
  }
  const stars = clamp(Math.round(score * 5), 1, 5);
  return { score, rank, note, stars };
}

/** Flight score from ring cleanliness: consecutive rings inside the lantern core build a combo. */
export function ringBonus(mission, combo) {
  return Math.round(100 + combo * 25 + (mission.id === 'storm' ? 60 : 0));
}

void DEG;
