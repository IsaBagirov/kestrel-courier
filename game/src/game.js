// The conductor: owns the world, the current mission, the flight model, camera, renderer,
// HUD, audio and input, and runs the small state machine (menu → flying ⇄ paused → result).
// Physics runs at a fixed 120 Hz accumulator; rings top up fuel and build a combo; touchdown,
// rollout and every crash reason are turned into a clear debrief. A staging API lets the
// launcher pose photogenic moments for the screenshot set without changing the game itself.

import { PLANE, SIM } from './config.js';
import { clamp, lerp } from './math3d.js';
import { buildWorld } from './world.js';
import { createMissions, boatProgressFor, gradeLanding, ringBonus } from './missions.js';
import { SCENES, windAt } from './scenes.js';
import { FlightModel } from './physics.js';
import { Camera } from './camera.js';
import { Renderer } from './renderer.js';
import { Hud } from './hud.js';
import { AudioEngine } from './audio.js';
import { Input } from './input.js';

const CRASH_INFO = {
  terrain: {
    headline: 'Kestrel down on the hillside',
    text: 'You flew the Kestrel into the hillside.',
    tip: 'Watch the AGL readout and keep the nose above the ridgeline until the runway is made.',
  },
  'runway-edge': {
    headline: 'Wing clipped the edge lights',
    text: 'The Kestrel caught the runway edge on touchdown.',
    tip: 'Line up with the centreline dashes and keep the wings level over the strip.',
  },
  'crossed-runway': {
    headline: 'Touched down across the strip',
    text: 'You landed across the runway instead of down it.',
    tip: 'Point the nose down the strip in the landing direction before you flare.',
  },
  'hard-landing': {
    headline: 'Gear folded on landing',
    text: 'Too steep — the landing gear gave way on impact.',
    tip: 'Ease the throttle back and let the Kestrel settle gently. Keep V/S above -1,200 fpm.',
  },
  'wing-strike': {
    headline: 'Wingtip strike',
    text: 'A wing dipped and caught the ground on touchdown.',
    tip: 'Level the wings before the wheels touch — rudder is gentler than bank at low speed.',
  },
  hull: {
    headline: 'Airframe gave out',
    text: 'The Kestrel had taken all the knocks she could.',
    tip: 'Treat the airframe gently: keep clear of terrain and grease every touchdown.',
  },
  'runway-overrun': {
    headline: 'Ran off the runway',
    text: 'The Kestrel rolled off the edge of the strip.',
    tip: 'Hold Space to brake as soon as the wheels touch and stay on the centreline.',
  },
};

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.world = buildWorld();
    this.missions = createMissions(this.world);
    this.scenes = SCENES;
    this.camera = new Camera();
    this.renderer = new Renderer(canvas, this.world);
    this.hud = new Hud();
    this.audio = new AudioEngine();
    this.input = new Input(canvas);

    this.time = 0;
    this.state = 'menu';
    this.menuIndex = 0;
    this.menuFocus = null;
    this.mission = this.missions[0];
    this.scene = SCENES[this.mission.scene];
    this.cameraMode = 'chase';
    this.showPlane = true;
    this.worldVisible = true;
    this.frozen = false;
    this.demo = false;
    this.shot = null;

    this.accum = 0;
    this.nextRing = 0;
    this.ringsPassed = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.bonusAccum = 0;
    this.stats = { elapsed: 0, ringsPassed: 0, bestCombo: 0, bonus: 0 };
    this.targetPoint = { x: 0, y: 0, z: 0 };
    this.targetDistance = 0;
    this.boatProgress = 0.42;
    this.windNow = { x: 0, z: 0, buffet: 0 };
    this.crashAge = 0;
    this.introTime = 0;
    this.introAlpha = 0;
    this.objectiveHint = '';
    this.result = null;
    this.toast = null;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.touchdownAnnounced = false;

    this.enterMenu();
  }

  // ------------------------------------------------------------------ state changes

  enterMenu() {
    this.state = 'menu';
    this.mission = this.missions[0];
    this.scene = SCENES[this.mission.scene];
    this.flight = new FlightModel(this.world.terrain, this.mission, this.scene);
    this.camera.useChase();
    this.cameraMode = 'chase';
    this.camera.shake = 0;
    this.nextRing = 0;
    this.ringsPassed = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.stats = { elapsed: 0, ringsPassed: 0, bestCombo: 0, bonus: 0 };
    this.result = null;
    this.toast = null;
    this.frozen = false;
    this.shot = null;
    this.introAlpha = 0;
    this.accum = 0;
    this.hud.buttons = [];
    this.hud.hoverId = null;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.windNow = windAt(this.scene, this.mission, this.time);
    this._updateAttract();
    this.audio.setContinuous(0, 0, false, false, this.time);
  }

  startMission(idOrIndex) {
    let index = typeof idOrIndex === 'string'
      ? this.missions.findIndex((m) => m.id === idOrIndex)
      : idOrIndex | 0;
    if (index < 0) index = 0;
    const mission = this.missions[((index % this.missions.length) + this.missions.length) % this.missions.length];
    this.mission = mission;
    this.scene = SCENES[mission.scene];
    this.flight = new FlightModel(this.world.terrain, mission, this.scene);
    this.camera.useChase();
    this.camera.snap();
    this.camera.shake = 0;
    this.cameraMode = 'chase';
    this.nextRing = 0;
    this.ringsPassed = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.bonusAccum = 0;
    this.stats = { elapsed: 0, ringsPassed: 0, bestCombo: 0, bonus: 0 };
    this.result = null;
    this.toast = null;
    this.crashAge = 0;
    this.introTime = 0;
    this.introAlpha = 1;
    this.objectiveHint = '';
    this.accum = 0;
    this.frozen = false;
    this.shot = null;
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.touchdownAnnounced = false;
    this.boatProgress = boatProgressFor(mission, 0, 0, false);
    this.windNow = windAt(this.scene, mission, this.time);
    this.state = 'flying';
    this.hud.buttons = [];
    this.hud.hoverId = null;
    this.hud.toast = null;
    this._updateTarget();
    this._updateCamera(1 / 60);
    this.audio.ensure();
    this.audio.click();
  }

  restartMission() {
    this.startMission(this.mission.index - 1);
  }

  nextMission() {
    this.startMission(this.mission.index % this.missions.length);
  }

  setCameraMode(mode) {
    this.cameraMode = mode === 'cockpit' ? 'cockpit' : 'chase';
    if (this.cameraMode === 'cockpit') this.camera.useCockpit();
    else {
      this.camera.useChase();
      this.camera.snap();
    }
    if (this.flight) this._updateCamera(1 / 60);
  }

  toggleCamera() {
    this.setCameraMode(this.cameraMode === 'cockpit' ? 'chase' : 'cockpit');
  }

  togglePause() {
    if (this.state === 'flying') {
      this.state = 'paused';
      this.input.takeClicks();
      this.audio.setContinuous(0, 0, false, false, this.time);
    } else if (this.state === 'paused') {
      this.state = 'flying';
      this.accum = 0;
    }
  }

  // ------------------------------------------------------------------ update

  update(dt) {
    const step = Math.min(Math.max(dt, 0), SIM.maxFrame);
    this.time += step;
    this._updateHover();

    if (this.state === 'menu') {
      this._handleMenuInput();
      if (this.state === 'menu') {
        if (!this.frozen) this._updateAttract();
      }
    } else if (this.state === 'flying') {
      this._handleFlyingInput();
      if (this.state === 'flying') this._stepFlight(step);
    } else if (this.state === 'paused') {
      this._handlePausedInput();
    } else if (this.state === 'result') {
      this.result.age += step;
      this.crashAge += step;
      this._handleResultInput();
      if (this.state === 'result') {
        this._updateTarget();
        this._updateCamera(step);
        this.audio.setContinuous(0, 0, false, false, this.time);
      }
    }
  }

  _hit(click) {
    for (const b of this.hud.buttons) {
      if (click.x >= b.x && click.x <= b.x + b.w && click.y >= b.y && click.y <= b.y + b.h) return b;
    }
    return null;
  }

  _updateHover() {
    const mx = this.input.mouse.x;
    const my = this.input.mouse.y;
    let hover = null;
    for (const b of this.hud.buttons) {
      if (mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h) hover = b.id;
    }
    this.hud.hoverId = hover;
    this.canvas.style.cursor = hover ? 'pointer' : 'default';
  }

  _handleMenuInput() {
    const pressed = this.input.takePressed();
    for (const code of pressed) {
      if (code === 'Digit1' || code === 'Numpad1') { this.startMission(0); return; }
      if (code === 'Digit2' || code === 'Numpad2') { this.startMission(1); return; }
      if (code === 'Digit3' || code === 'Numpad3') { this.startMission(2); return; }
      if (code === 'ArrowUp') this.menuIndex = (this.menuIndex + this.missions.length - 1) % this.missions.length;
      if (code === 'ArrowDown') this.menuIndex = (this.menuIndex + 1) % this.missions.length;
      if (code === 'Enter' || code === 'NumpadEnter' || code === 'Space') { this.startMission(this.menuIndex); return; }
      if (code === 'KeyM') this.audio.toggleMute();
    }
    for (const click of this.input.takeClicks()) {
      const b = this._hit(click);
      if (!b) continue;
      if (b.id.startsWith('mission:')) { this.startMission(b.id.slice(8)); return; }
    }
    const drag = this.input.takeDrag();
    void drag;
  }

  _handleFlyingInput() {
    const pressed = this.input.takePressed();
    this.input.takeClicks();
    for (const code of pressed) {
      if (code === 'KeyP' || code === 'Escape') { this.togglePause(); return; }
      if (code === 'KeyC') this.toggleCamera();
      else if (code === 'KeyM') this.audio.toggleMute();
      else if (code === 'KeyR') { this.startMission(this.mission.index - 1); return; }
    }
    // Mouse drag lets the pilot glance around; it eases back to centre.
    const drag = this.input.takeDrag();
    if (this.input.mouse.down && (drag.dx || drag.dy)) {
      this.lookYaw = clamp(this.lookYaw - drag.dx * 0.0032, -0.75, 0.75);
      this.lookPitch = clamp(this.lookPitch - drag.dy * 0.0022, -0.32, 0.42);
    }
  }

  _handlePausedInput() {
    const pressed = this.input.takePressed();
    for (const code of pressed) {
      if (code === 'KeyP' || code === 'Escape') { this.togglePause(); return; }
      if (code === 'KeyR') { this.startMission(this.mission.index - 1); return; }
      if (code === 'KeyM') this.audio.toggleMute();
      if (code === 'Digit1' || code === 'Numpad1') { this.startMission(0); return; }
      if (code === 'Digit2' || code === 'Numpad2') { this.startMission(1); return; }
      if (code === 'Digit3' || code === 'Numpad3') { this.startMission(2); return; }
    }
    for (const click of this.input.takeClicks()) {
      const b = this._hit(click);
      if (!b) continue;
      if (b.id === 'resume') { this.togglePause(); return; }
      if (b.id === 'restart') { this.restartMission(); return; }
      if (b.id === 'menu') { this.enterMenu(); return; }
    }
  }

  _handleResultInput() {
    const pressed = this.input.takePressed();
    for (const code of pressed) {
      if (code === 'KeyR' || code === 'Enter' || code === 'NumpadEnter') { this.restartMission(); return; }
      if (code === 'KeyN') { this.nextMission(); return; }
      if (code === 'Escape') { this.enterMenu(); return; }
      if (code === 'KeyM') this.audio.toggleMute();
      if (code === 'Digit1' || code === 'Numpad1') { this.startMission(0); return; }
      if (code === 'Digit2' || code === 'Numpad2') { this.startMission(1); return; }
      if (code === 'Digit3' || code === 'Numpad3') { this.startMission(2); return; }
    }
    for (const click of this.input.takeClicks()) {
      const b = this._hit(click);
      if (!b) continue;
      if (b.id === 'restart') { this.restartMission(); return; }
      if (b.id === 'next') { this.nextMission(); return; }
      if (b.id === 'menu') { this.enterMenu(); return; }
    }
  }

  // ------------------------------------------------------------------ menu attract flight

  _updateAttract() {
    const f = this.flight;
    const t = this.time;
    const a = t * 0.1 + 0.6;
    const R = 640;
    const cx = -300;
    const cz = 600;
    const px = cx + Math.cos(a) * R;
    const pz = cz + Math.sin(a) * R;
    const ground = this.world.terrain.heightAt(px, pz);
    f.x = px;
    f.z = pz;
    f.y = Math.max(ground, 30) + 92 + Math.sin(t * 0.5) * 3;
    f.yaw = -a;
    f.pitch = 0.04 + Math.sin(t * 0.4) * 0.015;
    f.roll = -0.24 + Math.sin(t * 0.33) * 0.05;
    f.speed = 58;
    f.throttle = 0.78;
    f.agl = f.y - ground;
    f.vy = Math.cos(t * 0.5) * 1.5;
    this.boatProgress = 0.42;
    this.windNow = windAt(this.scene, this.mission, t);
    // Offset the orbit clock so the opening view looks east into the low sun.
    this.camera.updateOrbit(f, t + 42.9);
  }

  // ------------------------------------------------------------------ flight step

  _stepFlight(dt) {
    const f = this.flight;
    if (!this.frozen) {
      const ctrl = this.input.flightControls();
      this.accum += dt;
      let guard = 0;
      while (this.accum >= SIM.step && guard < 10) {
        guard += 1;
        this.accum -= SIM.step;
        this.windNow = windAt(this.scene, this.mission, this.time);
        f.step(SIM.step, ctrl, { time: this.time, wind: this.windNow });
        this._checkRings();
        const ev = f.events;
        if (ev.crash) {
          this._finishCrash(ev.crash);
          this.accum = 0;
          break;
        }
        if (ev.touchdown) this._onTouchdown();
        if (ev.fuelOut) {
          this.toast = { text: 'ENGINE OUT — NO FUEL', sub: 'Glide her down gently', color: '#ff8a78', start: this.time, duration: 3.2 };
          this.audio.warn();
        }
        if (ev.landed) {
          this._finishLanding();
          this.accum = 0;
          break;
        }
      }
    }

    this.stats.elapsed = f.elapsed;
    this.stats.fuel = f.fuel;
    this.stats.hull = f.hull;

    if (this.state === 'flying') {
      this.introTime += dt;
      this.introAlpha = clamp(1 - (this.introTime - 1.7) / 0.8, 0, 1);
      this.boatProgress = boatProgressFor(this.mission, this.ringsPassed, f.elapsed, false);
      const flying = !this.frozen;
      this.audio.setContinuous(
        flying ? f.throttle : 0,
        flying ? f.speed : 0,
        flying,
        this.scene.id === 'storm',
        this.time,
      );
      if (flying && f.stalled && !f.onGround) this.audio.stall(true, this.time);
      if (flying && f.fuel < 20 && !f.fuelOut) this.audio.fuelWarning(this.time);
      // Look offsets ease back to centre when the mouse is released.
      if (!this.input.mouse.down) {
        const ease = Math.exp(-dt * 1.8);
        this.lookYaw *= ease;
        this.lookPitch *= ease;
      }
    }

    this._updateTarget();
    this._updateCamera(dt);
  }

  _checkRings() {
    const rings = this.mission.rings;
    if (this.nextRing >= rings.length) return;
    const r = rings[this.nextRing];
    const f = this.flight;
    const dx = f.x - r.x;
    const dy = f.y - r.y;
    const dz = f.z - r.z;
    if (dx * dx + dy * dy + dz * dz > r.radius * r.radius) return;

    this.nextRing += 1;
    this.ringsPassed += 1;
    this.combo += 1;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    this.bonusAccum += ringBonus(this.mission, this.combo);
    f.fuel = Math.min(PLANE.fuelCapacity, f.fuel + this.mission.ringTopUp);
    this.stats.ringsPassed = this.ringsPassed;
    this.stats.bestCombo = this.bestCombo;
    this.stats.bonus = this.bonusAccum;
    this.audio.chime(this.combo);
    this.camera.addShake(0.06);
    const last = this.nextRing >= rings.length;
    const word = this.mission.id === 'storm' ? 'BEACON' : 'LANTERN';
    this.toast = last
      ? {
        text: `ALL ${word}S LIT`,
        sub: `Land at ${this.mission.strip.name} · hold Space to brake on rollout`,
        color: this.mission.accent,
        start: this.time,
        duration: 3.0,
      }
      : {
        text: `${word} ${this.nextRing} LIT`,
        sub: `+${this.mission.ringTopUp} litres · combo ×${this.combo}`,
        color: this.mission.accent,
        start: this.time,
        duration: 2.1,
      };
  }

  _onTouchdown() {
    const f = this.flight;
    const fpm = Math.round(f.touchdownFpm);
    const hard = fpm > 420;
    this.audio.touchdown(hard);
    this.camera.addShake(clamp(fpm / 520, 0.18, 0.75));
    this.toast = {
      text: `TOUCHDOWN · ${fpm} FPM`,
      sub: `centreline off ${f.centreOffset.toFixed(1)} m · hold SPACE to brake`,
      color: hard ? '#ff9b84' : '#8af0a8',
      start: this.time,
      duration: 2.8,
    };
  }

  _finishLanding() {
    const f = this.flight;
    const stats = {
      elapsed: f.elapsed,
      ringsPassed: this.ringsPassed,
      bestCombo: this.bestCombo,
      bonus: this.bonusAccum,
      touchdownFpm: f.touchdownFpm,
      centreOffset: f.centreOffset,
      hull: f.hull,
      fuel: f.fuel,
    };
    const grade = gradeLanding(this.mission, stats);
    this.result = {
      win: true,
      rank: grade.rank,
      note: grade.note,
      stars: grade.stars,
      score: grade.score,
      bonus: this.bonusAccum,
      stats,
      age: 0,
      reason: null,
      headline: 'Sortie complete',
      reasonText: '',
      tip: '',
      summary: `${stats.ringsPassed}/${this.mission.rings.length} ${this.mission.id === 'storm' ? 'beacons' : 'lanterns'} · ${Math.round(stats.touchdownFpm)} fpm · ${Math.round(stats.centreOffset * 10) / 10} m off centre`,
    };
    this.boatProgress = boatProgressFor(this.mission, this.ringsPassed, f.elapsed, true);
    this.state = 'result';
    this.hud.buttons = [];
    this.audio.success();
  }

  _finishCrash(reason) {
    const f = this.flight;
    const info = CRASH_INFO[reason] || CRASH_INFO.terrain;
    this.cameraMode = 'chase';
    this.camera.useChase();
    this.camera.addShake(1.2);
    this.audio.crash();
    this.result = {
      win: false,
      rank: 'D',
      note: 'Rough Landing',
      stars: 0,
      score: 0,
      bonus: this.bonusAccum,
      stats: {
        elapsed: f.elapsed,
        ringsPassed: this.ringsPassed,
        bestCombo: this.bestCombo,
        bonus: this.bonusAccum,
        touchdownFpm: f.touchdownFpm,
        centreOffset: f.centreOffset,
        hull: 0,
        fuel: f.fuel,
      },
      age: 0,
      reason,
      headline: info.headline,
      reasonText: info.text,
      tip: info.tip,
    };
    this.crashAge = 0;
    this.state = 'result';
    this.hud.buttons = [];
  }

  _updateTarget() {
    const rings = this.mission.rings;
    const f = this.flight;
    const s = this.mission.strip;
    if (this.nextRing < rings.length) {
      const r = rings[this.nextRing];
      this.targetPoint = { x: r.x, y: r.y, z: r.z };
    } else {
      const reached = f.landed || (f.onGround && this.state !== 'menu');
      const along = reached ? 0 : -(s.length / 2 - 40);
      this.targetPoint = {
        x: s.x + s.fwd[0] * along,
        y: s.elevation + 5,
        z: s.z + s.fwd[2] * along,
      };
    }
    const t = this.targetPoint;
    this.targetDistance = Math.hypot(t.x - f.x, t.z - f.z);
  }

  _updateCamera(dt) {
    const cam = this.camera;
    const f = this.flight;
    if (this.state === 'menu') return;
    if (cam.mode === 'cockpit' && this.cameraMode === 'cockpit' && !f.crashed) {
      cam.updateCockpit(f);
    } else {
      cam.updateChase(f, dt || 1 / 60, this.world.terrain);
    }
    if (this.lookYaw || this.lookPitch) {
      cam.yaw += this.lookYaw;
      cam.pitch = clamp(cam.pitch + this.lookPitch, -1.25, 1.25);
      cam._setBasis();
    }
    cam.decayShake(dt || 1 / 60);
  }

  render() {
    this.renderer.draw(this);
    const ctx = this.renderer.ctx;
    ctx.save();
    ctx.setTransform(this.renderer.dpr, 0, 0, this.renderer.dpr, 0, 0);
    this.hud.draw(ctx, this);
    ctx.restore();
  }

  // ------------------------------------------------------------------ automation / screenshots

  /** Advance the simulation deterministically without the render loop (tests, staging). */
  advance(seconds, controls = {}) {
    const ctrl = { throttleAxis: 0, pitch: 0, roll: 0, yaw: 0, fine: false, brake: false, ...controls };
    const steps = Math.round(seconds / SIM.step);
    for (let i = 0; i < steps; i += 1) {
      if (this.state !== 'flying') break;
      this.time += SIM.step;
      this.windNow = windAt(this.scene, this.mission, this.time);
      this.flight.step(SIM.step, ctrl, { time: this.time, wind: this.windNow });
      this._checkRings();
      const ev = this.flight.events;
      if (ev.crash) { this._finishCrash(ev.crash); break; }
      if (ev.touchdown) this._onTouchdown();
      if (ev.landed) { this._finishLanding(); break; }
      this.stats.elapsed = this.flight.elapsed;
      this.boatProgress = boatProgressFor(this.mission, this.ringsPassed, this.flight.elapsed, false);
    }
    this._updateTarget();
    this._updateCamera(1 / 30);
    return this.state;
  }

  /** Pose the aircraft for an approach toward the next ring; rings before it count as lit. */
  stageRingApproach(nextIdx, backDist, opts = {}) {
    const mission = this.mission;
    const rings = mission.rings;
    const target = rings[nextIdx];
    const prev = nextIdx > 0 ? rings[nextIdx - 1] : mission.start;
    const dx = target.x - prev.x;
    const dz = target.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    const yaw = Math.atan2(dx, dz);
    const px = target.x - (dx / len) * backDist;
    const pz = target.z - (dz / len) * backDist;
    const py = target.y + (opts.rise ?? 9);
    const pitch = Math.atan2(target.y - py, backDist);
    const f = this.flight;
    f.setPose({
      x: px, y: py, z: pz, yaw, pitch, roll: opts.roll ?? 0.1,
      speed: opts.speed ?? 52, throttle: opts.throttle ?? 0.72,
      fuel: opts.fuel ?? 62, hull: opts.hull ?? 96,
    });
    f.elapsed = opts.elapsed ?? 20;
    f.vy = 0;
    f.agl = Math.max(0, py - this.world.terrain.heightAt(px, pz));
    this.nextRing = nextIdx;
    this.ringsPassed = nextIdx;
    this.combo = nextIdx;
    this.bestCombo = nextIdx;
    this.bonusAccum = 0;
    for (let i = 0; i < nextIdx; i += 1) this.bonusAccum += ringBonus(mission, i + 1);
    this.stats = {
      elapsed: f.elapsed, ringsPassed: nextIdx, bestCombo: this.bestCombo, bonus: this.bonusAccum,
      fuel: f.fuel, hull: f.hull, touchdownFpm: 0, centreOffset: 0,
    };
    this.objectiveHint = '';
    this.frozen = true;
    this.introAlpha = 0;
    this.introTime = 99;
    this.toast = null;
    this.camera.snap();
    this._updateTarget();
    this._updateCamera(1 / 60);
  }

  /**
   * Stage one of the promotional moments. Every shot is still the real game rendered by the
   * real renderer: only the pose, mission progress and clock are set up ahead of time.
   */
  stageShot(name) {
    this.shot = name;
    this.demo = true;
    if (name === 'cover' || name === 'menu') {
      this.enterMenu();
      this.time = 36.0;
      this.frozen = true;
      this._updateAttract();
      this.menuIndex = 0;
      return;
    }
    if (name === 'rings' || name === 'lantern') {
      this.startMission('lantern');
      this.time = 40;
      this.stageRingApproach(2, 128, { elapsed: 27.4, fuel: 73, hull: 96, speed: 52, throttle: 0.74, roll: 0.16 });
      return;
    }
    if (name === 'rings2') {
      this.startMission('lantern');
      this.time = 40;
      this.stageRingApproach(5, 130, { elapsed: 61.2, fuel: 58, hull: 88, speed: 51, throttle: 0.72, roll: -0.14 });
      return;
    }
    if (name === 'storm') {
      this.startMission('storm');
      this.time = 40;
      const s = this.mission.strip;
      const back = 150;
      // A gusty crosswind final: the Kestrel holds station left of the centreline so the whole
      // wet strip, piano keys and approach lights sit clear beside her right wing.
      const across = -54;
      const px = s.x - s.fwd[0] * (s.length / 2 + back) + s.right[0] * across;
      const pz = s.z - s.fwd[2] * (s.length / 2 + back) + s.right[2] * across;
      const py = s.elevation + 62;
      const pitch = Math.atan2(s.elevation + 8 - py, back + 40);
      const f = this.flight;
      f.setPose({ x: px, y: py, z: pz, yaw: s.yaw + 0.03, pitch, roll: 0.14, speed: 47, throttle: 0.56, fuel: 24, hull: 88 });
      f.elapsed = 71.6;
      f.agl = Math.max(0, py - this.world.terrain.heightAt(px, pz));
      this.nextRing = this.mission.rings.length;
      this.ringsPassed = this.mission.rings.length;
      this.combo = 4;
      this.bestCombo = 5;
      this.bonusAccum = 0;
      for (let i = 0; i < 7; i += 1) this.bonusAccum += ringBonus(this.mission, i + 1);
      this.stats = { elapsed: f.elapsed, ringsPassed: 7, bestCombo: 5, bonus: this.bonusAccum, fuel: f.fuel, hull: f.hull, touchdownFpm: 0, centreOffset: 0 };
      this.frozen = true;
      this.introAlpha = 0;
      this.introTime = 99;
      this.toast = null;
      this.camera.snap();
      this._updateTarget();
      this._updateCamera(1 / 60);
      return;
    }
    if (name === 'cockpit' || name === 'night-cockpit') {
      this.startMission('night');
      this.time = 33;
      this.stageRingApproach(1, 190, { elapsed: 44.2, fuel: 48, hull: 100, speed: 48, throttle: 0.68, roll: -0.08 });
      this.setCameraMode('cockpit');
      this._updateCamera(1 / 60);
      return;
    }
    if (name === 'night') {
      this.startMission('night');
      this.time = 33;
      this.stageRingApproach(2, 140, { elapsed: 52.8, fuel: 47, hull: 100, speed: 50, throttle: 0.7, roll: 0.16 });
      return;
    }
    if (name === 'home') {
      this.startMission('lantern');
      this.time = 40;
      this.stageRingApproach(7, 150, { elapsed: 92.4, fuel: 46, hull: 92, speed: 50, throttle: 0.7, roll: -0.12 });
      return;
    }
  }
}

void lerp;
