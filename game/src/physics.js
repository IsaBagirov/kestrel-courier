// Arcade flight model for the Kestrel: thrust, quadratic drag, bank-to-turn, pitch and roll
// authority that fades near the stall, gusty wind drift, fuel burn, hull damage and the
// touchdown rules that separate a landing from a crash. One fixed-step update, no dependencies.

import { CAMERA, DEG, PLANE } from './config.js';
import { clamp, headingVector, lerp, wrapAngle } from './math3d.js';

export class FlightModel {
  constructor(terrain, mission, scene) {
    this.terrain = terrain;
    this.mission = mission;
    this.scene = scene;
    this.events = { crash: null, touchdown: false, landed: false, fuelOut: false };
    this.reset();
  }

  reset() {
    const s = this.mission.start;
    this.x = s.x;
    this.y = s.y;
    this.z = s.z;
    this.yaw = s.yaw;
    this.pitch = s.pitch;
    this.roll = s.roll;
    this.speed = s.speed;
    this.throttle = s.throttle;
    this.fuel = s.fuel;
    this.hull = s.hull;
    this.elapsed = 0;
    this.crashed = false;
    this.crashReason = null;
    this.landed = false;
    this.onGround = false;
    this.stalled = false;
    this.fuelOut = false;
    this.touchdownFpm = 0;
    this.centreOffset = 0;
    this.vy = 0;
    this.agl = 0;
    this.rolloutTime = 0;
    this.pitchVel = 0;
    this.yawRate = 0;
    this.events = { crash: null, touchdown: false, landed: false, fuelOut: false };
  }

  /** Load a pose directly (used by the photo-mode hook and mission staging). */
  setPose(pose) {
    for (const key of ['x', 'y', 'z', 'yaw', 'pitch', 'roll', 'speed', 'throttle', 'fuel', 'hull']) {
      if (typeof pose[key] === 'number') this[key] = pose[key];
    }
    this.crashed = false;
    this.landed = false;
    this.onGround = false;
    this.stalled = false;
    this.fuelOut = false;
    this.crashReason = null;
    this.events = { crash: null, touchdown: false, landed: false, fuelOut: false };
    this.vy = 0;
    this.agl = Math.max(0, this.y - this.terrain.heightAt(this.x, this.z));
  }

  get headingDeg() {
    return ((this.yaw * DEG) % 360 + 360) % 360;
  }

  get speedKt() {
    return this.speed * 1.94384;
  }

  get verticalFpm() {
    return this.vy * 196.85;
  }

  runwayStatus(strip) {
    const { along, across } = this.terrain.stripLocal(this.x, this.z, strip);
    const onPavement = Math.abs(along) <= strip.length / 2 + 1 && Math.abs(across) <= strip.width / 2 + 2.5;
    return { along, across, onPavement };
  }

  /**
   * Advance one physics tick. `controls` carries -1..1 axes for pitch (up +), roll (right +),
   * yaw (right +), throttle (-1..1) and a fine-control flag. `env` carries time and wind.
   */
  step(dt, controls, env) {
    const ev = this.events;
    ev.crash = null;
    ev.touchdown = false;
    ev.landed = false;
    ev.fuelOut = false;
    if (this.crashed || this.landed) {
      if (this.landed) this._rollout(dt, controls);
      return;
    }

    const strip = this.mission.strip;
    const { along, across, onPavement } = this.runwayStatus(strip);
    this.elapsed += dt;

    // ---- throttle, fuel and engine ----
    const fine = controls.fine ? 0.45 : 1;
    this.throttle = clamp(this.throttle + (controls.throttleAxis || 0) * PLANE.throttleRate * fine * dt, 0, 1);
    if (this.fuel > 0) {
      this.fuel = Math.max(0, this.fuel - lerp(PLANE.fuelBurnIdle, PLANE.fuelBurnFull, this.throttle) * dt);
      if (this.fuel <= 0) {
        this.fuelOut = true;
        ev.fuelOut = true;
      }
    }
    const enginePower = this.fuel > 0 ? 1 : 0;

    if (this.onGround) {
      this._groundRoll(dt, controls, strip);
      return;
    }

    // ---- attitude ----
    const stallSeverity = clamp((PLANE.stallSpeed + 3 - this.speed) / 10, 0, 1);
    const authority = clamp((this.speed - 12) / (PLANE.stallSpeed - 12), 0.18, 1) * (1 - stallSeverity * 0.45);
    const pitchTarget = clamp(controls.pitch || 0, -1, 1) * PLANE.pitchRate * authority * fine;
    this.pitchVel = lerp(this.pitchVel, pitchTarget, 1 - Math.exp(-dt * 8));
    this.pitch = clamp(this.pitch + this.pitchVel * dt, -0.78, 0.78);

    const rollInput = clamp(controls.roll || 0, -1, 1);
    if (Math.abs(rollInput) > 0.02) {
      this.roll += rollInput * PLANE.rollRate * fine * authority * dt;
    } else {
      // Wings slowly level themselves when the stick is centred.
      const level = 0.55 * dt * (Math.abs(this.roll) > 0.02 ? 1 : 0);
      this.roll = Math.sign(this.roll) * Math.max(0, Math.abs(this.roll) - level);
    }
    this.roll = clamp(this.roll, -1.28, 1.28);
    // Storm buffet rocks the wings.
    if (env.wind) this.roll = clamp(this.roll + env.wind.buffet * dt * 0.8, -1.28, 1.28);

    // Bank turns the aircraft: steeper bank, tighter turn (limited at low speed).
    const bankTurn = (PLANE.gravity * Math.tan(clamp(this.roll, -1.2, 1.2))) / Math.max(this.speed, 30) * 1.18;
    const rudderTurn = (controls.yaw || 0) * 0.42 * authority * fine;
    this.yawRate = lerp(this.yawRate, bankTurn + rudderTurn, 1 - Math.exp(-dt * 5));
    this.yaw = wrapAngle(this.yaw + this.yawRate * dt);

    // A stalled wing drops its nose.
    if (stallSeverity > 0) this.pitch = Math.max(-0.7, this.pitch - stallSeverity * 0.32 * dt);
    this.stalled = this.speed < PLANE.stallSpeed + 2.5;

    // ---- speed ----
    const thrust = this.throttle * PLANE.thrust * enginePower;
    const dragCoef = PLANE.drag * (1 + Math.abs(this.roll) * 0.14 + (enginePower ? 0 : 0.22));
    const drag = dragCoef * this.speed * this.speed;
    const climbPenalty = PLANE.gravity * Math.sin(this.pitch) * 0.72;
    this.speed = clamp(this.speed + (thrust - drag - climbPenalty) * dt, 0, PLANE.maxSpeed * 1.06);

    // ---- translate ----
    const fwd = headingVector(this.yaw, this.pitch);
    const wind = env.wind || { x: 0, z: 0 };
    const drift = clamp(0.55 - this.speed * 0.002, 0.25, 0.55);
    let vx = fwd[0] * this.speed + wind.x * drift;
    let vz = fwd[2] * this.speed + wind.z * drift;
    let vy = fwd[1] * this.speed;

    // Low-speed sink and banked lift loss.
    const stallSink = Math.max(0, PLANE.stallSpeed - this.speed) * 0.95;
    const bankSink = (1 - Math.cos(this.roll)) * this.speed * 0.16;
    vy -= stallSink + bankSink;
    if (this.speed < 9) vy -= 16; // mushing out of the sky

    const prevY = this.y;
    this.x += vx * dt;
    this.y += vy * dt;
    this.z += vz * dt;
    this.vy = (this.y - prevY) / dt;

    // Soft ceiling keeps the aircraft in its envelope.
    const ceiling = 2100;
    if (this.y > ceiling) this.y = ceiling;

    const ground = this.terrain.heightAt(this.x, this.z);
    this.agl = this.y - ground;
    const contactY = onPavement ? strip.elevation + 0.05 : ground;
    const gear = 1.7;

    if (this.y - gear <= contactY) {
      const vertical = this.vy;
      const rollDeg = Math.abs(this.roll) * DEG;
      const nearCentre = Math.abs(across) <= strip.width / 2 + 1.5;
      const alignedGround = onPavement && Math.abs(wrapAngle(this.yaw - strip.yaw)) < 0.55;
      const softEnough = vertical > -6.2 && this.speed < 96 && rollDeg < 26;

      if (onPavement && nearCentre && alignedGround && softEnough) {
        // Kiss the runway: record quality and settle into the rollout.
        this.y = contactY + gear;
        this.vy = 0;
        this.onGround = true;
        this.roll = 0;
        this.pitch = 0;
        this.pitchVel = 0;
        this.yaw = strip.yaw;
        this.touchdownFpm = Math.max(0, -vertical * 196.85);
        this.centreOffset = Math.abs(across);
        this.hull = Math.max(12, this.hull - Math.max(0, -vertical - 3.4) * 6.5);
        if (vertical < -1.2) ev.touchdown = true;
      } else {
        this._crash(
          !onPavement ? 'terrain'
            : !nearCentre ? 'runway-edge'
              : !alignedGround ? 'crossed-runway'
                : !softEnough ? (vertical <= -6.2 ? 'hard-landing' : 'wing-strike')
                  : 'terrain',
        );
      }
    }
  }

  /** Decelerate along the runway after a safe touchdown, then declare the landing. */
  _groundRoll(dt, controls, strip) {
    const onPavement = Math.abs(this.terrain.stripLocal(this.x, this.z, strip).across) <= strip.width / 2 + 3;
    const brake = controls.brake ? 1 : 0;
    const decel = (onPavement ? 2.2 : 4.5) + brake * 3.2 + Math.abs(this.roll) * 5;
    this.speed = Math.max(0, this.speed - decel * dt * 2.2);
    const fwd = headingVector(this.yaw, 0);
    this.x += fwd[0] * this.speed * dt;
    this.z += fwd[2] * this.speed * dt;
    // Keep rolling straight down the strip regardless of where the nose settled.
    const { along, across } = this.terrain.stripLocal(this.x, this.z, strip);
    this.yaw = lerp(this.yaw, strip.yaw, 1 - Math.exp(-dt * 3));
    this.y = strip.elevation + 0.05 + 1.7;
    this.agl = 0;
    this.rolloutTime += dt;
    if (this.speed <= 7 || this.rolloutTime > 14) {
      this.landed = true;
      this.onGround = true;
      this.speed = Math.min(this.speed, 7);
      this.events.landed = true;
    }
    if (!onPavement) {
      this._crash('runway-overrun');
    }
  }

  /** The first frame from the air while the gear is still rolling: keep the model on the strip. */
  _groundRollEntry(dt, controls, strip) {
    this._groundRoll(dt, controls, strip);
  }

  _rollout(dt, controls) {
    // After `landed` is set the aircraft simply rolls to a stop for the camera.
    const strip = this.mission.strip;
    this.speed = Math.max(0, this.speed - 3.6 * dt);
    const fwd = headingVector(strip.yaw, 0);
    this.x += fwd[0] * this.speed * dt;
    this.z += fwd[2] * this.speed * dt;
    const { along, across } = this.terrain.stripLocal(this.x, this.z, strip);
    const clampedAlong = clamp(along, -strip.length / 2 + 14, strip.length / 2 - 14);
    if (clampedAlong !== along || Math.abs(across) > strip.width / 2 - 3) {
      const centreAlong = clampedAlong;
      this.x = strip.x + fwd[0] * centreAlong + strip.right[0] * clamp(across, -strip.width / 4, strip.width / 4);
      this.z = strip.z + fwd[2] * centreAlong + strip.right[2] * clamp(across, -strip.width / 4, strip.width / 4);
    }
  }

  _crash(reason) {
    this.crashed = true;
    this.crashReason = reason;
    this.onGround = true;
    this.hull = 0;
    this.events.crash = reason;
  }

  /** Apply collected damage from a bump, and crash if the hull gives out. */
  damage(amount, reason) {
    if (this.crashed || this.landed) return;
    this.hull = Math.max(0, this.hull - amount);
    if (this.hull <= 0) this._crash(reason || 'hull');
  }
}
