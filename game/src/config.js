// Kestrel Courier — world constants and flight tuning.
// One place for every number the simulation and the art share: world size, aircraft limits,
// fuel burn, mission timing and the control bindings shown on the menu card.

export const WORLD = {
  size: 8192,          // metres across the heightfield
  grid: 129,           // height samples per side (64 m cells)
  cell: 64,
  seaLevel: 0,
  maxAltitude: 2600,
};

export const PLANE = {
  stallSpeed: 26,      // m/s, below this the wing stops carrying
  cruiseSpeed: 48,
  maxSpeed: 86,
  takeoffSpeed: 32,
  maxThrottle: 1,
  throttleRate: 0.55,  // per second while a throttle key is held
  pitchRate: 1.35,     // rad/s at full deflection
  rollRate: 2.35,
  yawRate: 0.55,
  drag: 0.00215,       // quadratic drag coefficient
  thrust: 11.5,        // m/s^2 at full throttle
  gravity: 9.81,
  fuelCapacity: 100,
  fuelBurnIdle: 0.14,  // units per second
  fuelBurnFull: 0.52,
  fuelRingTopUp: 5,
  hull: 100,
  gearDrag: 0.35,
};

export const CAMERA = {
  chaseDistance: 21,
  chaseHeight: 6.4,
  chaseLookAhead: 26,
  chaseLag: 7.5,
  fov: 62 * Math.PI / 180,
  near: 0.8,
  cockpitEye: [0, 1.12, 1.55],
  cockpitFov: 72 * Math.PI / 180,
};

export const SIM = {
  step: 1 / 120,
  maxFrame: 0.05,
};

export const CONTROLS = [
  ['W / S', 'Throttle up / down'],
  ['↑ / ↓', 'Pitch (pull up / push down)'],
  ['← / →', 'Bank left / right'],
  ['A / D', 'Rudder'],
  ['Shift', 'Fine control'],
  ['C', 'Chase / cockpit camera'],
  ['P', 'Pause'],
  ['R', 'Restart sortie'],
  ['M', 'Mute audio'],
];

export const RANKS = [
  { min: 0.9, label: 'S', note: 'Sky Courier' },
  { min: 0.72, label: 'A', note: 'Kestrel Ace' },
  { min: 0.52, label: 'B', note: 'Steady Wing' },
  { min: 0.3, label: 'C', note: 'Rookie Run' },
  { min: -1, label: 'D', note: 'Rough Landing' },
];

export const DEG = 180 / Math.PI;
