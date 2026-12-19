// Keyboard and mouse. Holds the set of keys currently down, queues one-shot key presses and
// pointer clicks for the game loop, converts pointer positions into the 1280x720 logical canvas
// space, and reports drag deltas so the chase camera can be nudged with the mouse.

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.held = new Set();
    this.pressed = [];
    this.mouse = { x: 640, y: 360, down: false, moved: false };
    this.clicks = [];
    this.drag = { dx: 0, dy: 0, active: false };
    this.logicalW = 1280;
    this.logicalH = 720;

    window.addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      if (!e.repeat) {
        this.pressed.push(e.code);
        this.held.add(e.code);
      }
    });
    window.addEventListener('keyup', (e) => {
      this.held.delete(e.code);
    });
    window.addEventListener('blur', () => {
      this.held.clear();
      this.mouse.down = false;
    });

    const toLogical = (e) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) / rect.width) * this.logicalW,
        y: ((e.clientY - rect.top) / rect.height) * this.logicalH,
      };
    };
    canvas.addEventListener('pointerdown', (e) => {
      const p = toLogical(e);
      this.mouse.x = p.x;
      this.mouse.y = p.y;
      this.mouse.down = true;
      this.drag.active = true;
      this.drag.dx = 0;
      this.drag.dy = 0;
      this.clicks.push({ x: p.x, y: p.y });
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore capture failures on synthetic events
      }
    });
    canvas.addEventListener('pointermove', (e) => {
      const p = toLogical(e);
      this.mouse.x = p.x;
      this.mouse.y = p.y;
      if (this.mouse.down) {
        this.drag.dx += e.movementX || 0;
        this.drag.dy += e.movementY || 0;
      }
    });
    window.addEventListener('pointerup', () => {
      this.mouse.down = false;
      this.drag.active = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  isDown(...codes) {
    for (const c of codes) if (this.held.has(c)) return true;
    return false;
  }

  /** Returns the queued one-shot key presses and clears the queue. */
  takePressed() {
    const out = this.pressed;
    this.pressed = [];
    return out;
  }

  takeClicks() {
    const out = this.clicks;
    this.clicks = [];
    return out;
  }

  /** Consume drag delta since last frame. */
  takeDrag() {
    const d = { dx: this.drag.dx, dy: this.drag.dy };
    this.drag.dx = 0;
    this.drag.dy = 0;
    return d;
  }

  /** Flight axes sampled as -1, 0 or 1 with a fine-control modifier. */
  flightControls() {
    const throttleAxis = (this.isDown('KeyW') ? 1 : 0) - (this.isDown('KeyS') ? 1 : 0);
    const pitch = (this.isDown('ArrowUp') ? 1 : 0) - (this.isDown('ArrowDown') ? 1 : 0);
    const roll = (this.isDown('ArrowRight') ? 1 : 0) - (this.isDown('ArrowLeft') ? 1 : 0);
    const yaw = (this.isDown('KeyD') ? 1 : 0) - (this.isDown('KeyA') ? 1 : 0) + (this.isDown('KeyE') ? 1 : 0) - (this.isDown('KeyQ') ? 1 : 0);
    return {
      throttleAxis,
      pitch,
      roll,
      yaw,
      fine: this.isDown('ShiftLeft', 'ShiftRight'),
      brake: this.isDown('Space') || this.isDown('KeyX'),
    };
  }
}
