// Camera rig: a spring chase camera that trails the Kestrel without ever fighting the stick,
// a rigid cockpit eye for the lit instrument panel, and a slow menu orbit that shows the coast.
// Every camera exposes the same orthonormal frame and a project() used by the whole renderer.

import { CAMERA } from './config.js';
import { clamp, cross, dot, headingVector, lerp, normalize, wrapAngle } from './math3d.js';

export class Camera {
  constructor() {
    this.x = 0;
    this.y = 0;
    this.z = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.roll = 0;
    this.fov = CAMERA.fov;
    this.near = CAMERA.near;
    this.width = 1280;
    this.height = 720;
    this.cx = 640;
    this.cy = 360;
    this.f = 900;
    this.right = [1, 0, 0];
    this.up = [0, 1, 0];
    this.forward = [0, 0, 1];
    this.mode = 'chase';
    this.shake = 0;
    this.snapRequested = true;
    this.skyPitch = 0;
    this.setViewport(this.width, this.height);
  }

  setViewport(width, height) {
    this.width = width;
    this.height = height;
    this.cx = width / 2;
    this.cy = height / 2;
    this._applyLens();
  }

  useChase() {
    this.mode = 'chase';
    this._applyLens();
  }

  useCockpit() {
    this.mode = 'cockpit';
    this._applyLens();
  }

  _applyLens() {
    const fov = this.mode === 'cockpit' ? CAMERA.cockpitFov : CAMERA.fov;
    this.fov = fov;
    this.f = (this.height / 2) / Math.tan(fov / 2);
  }

  /** Build the camera basis from yaw / pitch / roll. Positive roll rolls right wing down. */
  _setBasis() {
    const f = headingVector(this.yaw, this.pitch);
    const r0 = normalize(cross([0, 1, 0], f));
    const u0 = cross(f, r0);
    const cr = Math.cos(this.roll);
    const sr = Math.sin(this.roll);
    this.forward = f;
    this.right = [r0[0] * cr + u0[0] * sr, r0[1] * cr + u0[1] * sr, r0[2] * cr + u0[2] * sr];
    this.up = [-r0[0] * sr + u0[0] * cr, -r0[1] * sr + u0[1] * cr, -r0[2] * sr + u0[2] * cr];
  }

  snap() {
    this.snapRequested = true;
  }

  /** Chase-mode update with exponential smoothing on the look angles. */
  updateChase(plane, dt, terrain) {
    this.mode = 'chase';
    this._applyLens();
    const k = 1 - Math.exp(-dt * CAMERA.chaseLag);
    if (this.snapRequested) {
      this.yaw = plane.yaw;
      this.pitch = plane.pitch * 0.62 - 0.075;
      this.roll = plane.roll * 0.3;
      this.snapRequested = false;
    } else {
      this.yaw += wrapAngle(plane.yaw - this.yaw) * k;
      const targetPitch = plane.pitch * 0.55 - 0.1;
      this.pitch += (targetPitch - this.pitch) * k;
      this.roll += (plane.roll * 0.32 - this.roll) * k;
    }
    const dist = CAMERA.chaseDistance + clamp(plane.speed - 40, 0, 40) * 0.16;
    const f = headingVector(this.yaw, this.pitch);
    const flat = headingVector(this.yaw, 0);
    this.x = plane.x - flat[0] * dist;
    this.z = plane.z - flat[2] * dist;
    this.y = plane.y + CAMERA.chaseHeight + Math.sin(this.pitch) * 9;
    // Never let the camera sink into a hillside or the runway.
    const floor = terrain.heightAt(this.x, this.z) + 3.2;
    if (this.y < floor) this.y = floor;
    void f;
    this._setBasis();
  }

  /** Cockpit eye sits at the pilot's shoulders and looks straight down the nose. */
  updateCockpit(plane) {
    this.mode = 'cockpit';
    this._applyLens();
    const eye = CAMERA.cockpitEye;
    const cp = Math.cos(plane.pitch);
    const sp = Math.sin(plane.pitch);
    const sy = Math.sin(plane.yaw);
    const cy = Math.cos(plane.yaw);
    // Rotate the local eye offset by yaw and pitch.
    const lx = eye[0];
    const ly = eye[1];
    const lz = eye[2];
    const y1 = ly * cp + lz * sp;
    const z1 = -ly * sp + lz * cp;
    const wx = lx * cy + z1 * sy;
    const wz = -lx * sy + z1 * cy;
    this.x = plane.x + wx;
    this.y = plane.y + y1;
    this.z = plane.z + wz;
    this.yaw = plane.yaw;
    this.pitch = plane.pitch;
    this.roll = plane.roll;
    this._setBasis();
  }

  /** Menu orbit: a slow, wide sweep around the aircraft as it banks over the coast. */
  updateOrbit(plane, time) {
    this.mode = 'chase';
    this._applyLens();
    const ang = time * 0.06 + 2.35;
    const dist = 30;
    this.x = plane.x + Math.sin(ang) * dist;
    this.z = plane.z + Math.cos(ang) * dist + 4;
    this.y = plane.y + 4.5 + Math.sin(time * 0.13) * 2.2;
    // Look at the aircraft.
    const dx = plane.x - this.x;
    const dy = plane.y - this.y;
    const dz = plane.z - this.z;
    // Bias the gaze left and down so the Kestrel hangs in the open right-hand third of the
    // title screen, clear of the mission cards and the flight-manual plate.
    this.yaw = Math.atan2(dx, dz) - 0.42;
    this.pitch = Math.atan2(dy, Math.hypot(dx, dz)) - 0.09;
    this.roll = Math.sin(time * 0.09) * 0.05;
    this.near = 0.5;
    this._setBasis();
  }

  /** Add transient shake (stall, touchdown, crash); value decays in updateShake. */
  addShake(amount) {
    this.shake = Math.min(1.4, this.shake + amount);
  }

  decayShake(dt) {
    this.shake = Math.max(0, this.shake - dt * 1.8);
  }

  /**
   * Project a world point. Writes [sx, sy, depth, visible] into `out` and returns it.
   * visible is 1 when the point is in front of the near plane; depth is forward distance.
   */
  project(x, y, z, out) {
    const dx = x - this.x;
    const dy = y - this.y;
    const dz = z - this.z;
    const rx = this.right;
    const ux = this.up;
    const fx = this.forward;
    const cx = dx * rx[0] + dy * rx[1] + dz * rx[2];
    const cy = dx * ux[0] + dy * ux[1] + dz * ux[2];
    const cz = dx * fx[0] + dy * fx[1] + dz * fx[2];
    out[2] = cz;
    if (cz <= this.near) {
      out[3] = 0;
      return out;
    }
    const inv = this.f / cz;
    out[0] = this.cx + cx * inv;
    out[1] = this.cy - cy * inv;
    out[3] = 1;
    return out;
  }

  /** Cheap clip test helper: returns true when the point is in front of the camera. */
  inFront(x, y, z) {
    return (x - this.x) * this.forward[0] + (y - this.y) * this.forward[1] + (z - this.z) * this.forward[2] > this.near;
  }

  /** Unit vector toward the sun/moon for the sky pass. */
  sunProjected(dir) {
    const out = [0, 0, 0, 0];
    this.project(this.x + dir[0] * 1000, this.y + dir[1] * 1000, this.z + dir[2] * 1000, out);
    return out;
  }
}
