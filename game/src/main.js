// Boot: create the canvas-backed game, keep its backing store sharp for the window size,
// run the requestAnimationFrame loop, unlock WebAudio on the first gesture, and publish a
// small window.__kestrel API used for automated playtests and the screenshot staging query.
// Everything is bundled locally as ES modules; the page makes no network requests at all.

import { Game } from './game.js';

const canvas = document.getElementById('stage-canvas');
const boot = document.getElementById('boot');

const game = new Game(canvas);

/** Keep the 1280x720 design space mapping one-to-one to logical pixels, backed at device resolution. */
function fitCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const cssW = rect.width || 1280;
  const scale = Math.min(2.25, Math.max(0.75, (cssW * dpr) / 1280));
  game.renderer.setViewport(1280, 720, scale);
}

window.addEventListener('resize', fitCanvas);
fitCanvas();

// WebAudio may only start from a user gesture.
const unlockAudio = () => {
  game.audio.ensure();
};
window.addEventListener('pointerdown', unlockAudio, { passive: true });
window.addEventListener('keydown', unlockAudio);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) game.audio.setContinuous(0, 0, false, false, game.time);
});

// Optional staging for the screenshot harness: index.html?shot=cover|rings|storm|cockpit|night
const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
if (shot) game.stageShot(shot);

if (boot) boot.classList.add('hidden');

let last = performance.now();
let raf = 0;
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
  last = now;
  game.update(dt);
  game.render();
  raf = requestAnimationFrame(frame);
}
raf = requestAnimationFrame(frame);

// Put the canvas in the tab order for keyboard play even when nothing was clicked yet.
window.addEventListener('keydown', () => {
  if (document.activeElement !== canvas && document.activeElement !== document.body) canvas.focus();
});

window.__kestrel = {
  game,
  start(id) { game.startMission(id); return game.state; },
  menu() { game.enterMenu(); return game.state; },
  setPose(pose) {
    game.flight.setPose(pose);
    game.camera.snap();
    game._updateTarget();
    game._updateCamera(1 / 60);
    return api.state();
  },
  setNextRing(i) {
    game.nextRing = i;
    game.ringsPassed = i;
    game.stats.ringsPassed = i;
    game._updateTarget();
    return api.state();
  },
  setCamera(mode) { game.setCameraMode(mode); return game.cameraMode; },
  advance(seconds, controls) { return game.advance(seconds, controls); },
  render() { game.render(); },
  stage(name) { game.stageShot(name); game.render(); return game.state; },
  stop() { cancelAnimationFrame(raf); },
  resume() {
    last = performance.now();
    raf = requestAnimationFrame(frame);
  },
  state() {
    const f = game.flight;
    const r = game.result;
    return {
      state: game.state,
      mode: game.cameraMode,
      mission: game.mission.id,
      scene: game.scene.id,
      frozen: game.frozen,
      time: game.time,
      ringsPassed: game.ringsPassed,
      nextRing: game.nextRing,
      combo: game.combo,
      bestCombo: game.bestCombo,
      targetDistance: game.targetDistance,
      plane: {
        x: f.x, y: f.y, z: f.z, yaw: f.yaw, pitch: f.pitch, roll: f.roll,
        speed: f.speed, throttle: f.throttle, fuel: f.fuel, hull: f.hull,
        elapsed: f.elapsed, agl: f.agl, stalled: f.stalled, onGround: f.onGround,
        landed: f.landed, crashed: f.crashed, crashReason: f.crashReason,
        touchdownFpm: f.touchdownFpm, centreOffset: f.centreOffset,
      },
      result: r ? {
        win: r.win, rank: r.rank, note: r.note, stars: r.stars, score: r.score,
        bonus: r.bonus, reason: r.reason, headline: r.headline, stats: r.stats,
      } : null,
      buttons: game.hud.buttons.map((b) => b.id),
      toast: game.toast ? game.toast.text : null,
      muted: game.audio.muted,
    };
  },
};
const api = window.__kestrel;

// A global error surface so automated playtests can see anything the page threw.
window.__kestrelErrors = [];
window.addEventListener('error', (e) => window.__kestrelErrors.push(String(e.message || e.error)));
window.addEventListener('unhandledrejection', (e) => window.__kestrelErrors.push(String(e.reason)));
