// Everything painted over the 3D view: the glass-plate chase HUD (heading tape, big altitude
// and speed clusters, throttle / fuel / hull bars, mission card, timer, radar), the lit cockpit
// instrument panel with five working dials, the title screen with mission cards, pause and the
// sortie debrief. All canvas 2D, all local system fonts, registered buttons for mouse clicks.

import { CONTROLS, DEG, PLANE, SIM } from './config.js';
import { clamp, wrapDegrees } from './math3d.js';

const FONT = 'Bahnschrift, "DIN Alternate", "Segoe UI", Consolas, sans-serif';
const WHITE = '#f4f8ff';
const MUTED = 'rgba(214,228,246,0.7)';
const PLATE = 'rgba(7,14,28,0.62)';

const ease = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const pad2 = (n) => String(n).padStart(2, '0');
const fmtTime = (s) => `${Math.floor(s / 60)}:${pad2(Math.floor(s % 60))}`;

export class Hud {
  constructor() {
    this.buttons = [];
    this.time = 0;
    this.toast = null;
    this.hoverId = null;
    this.panelPulse = 0;
  }

  font(size, weight = 700, stretch = 'normal') {
    return `${weight} ${size}px ${FONT}`;
  }

  plate(ctx, x, y, w, h, r = 10, fill = PLATE, stroke = 'rgba(210,228,255,0.16)') {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  text(ctx, str, x, y, font, color = WHITE, align = 'left', baseline = 'alphabetic') {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = baseline;
    ctx.fillText(str, x, y);
  }

  button(id, x, y, w, h, label, sub, accent, game, primary = false) {
    this.buttons.push({ id, x, y, w, h });
    const ctx = this.ctx;
    const hov = this.hoverId === id || game.menuFocus === id;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 10);
    if (primary) {
      ctx.fillStyle = hov ? accent : 'rgba(255,255,255,0.1)';
      ctx.fill();
      ctx.strokeStyle = accent;
    } else {
      ctx.fillStyle = hov ? 'rgba(255,255,255,0.16)' : 'rgba(8,14,28,0.62)';
      ctx.fill();
      ctx.strokeStyle = hov ? accent : 'rgba(210,228,255,0.22)';
    }
    ctx.lineWidth = hov ? 2 : 1;
    ctx.stroke();
    ctx.restore();
    this.text(ctx, label, x + w / 2, y + h / 2 + (sub ? -4 : 1), this.font(19), primary && hov ? '#10151f' : WHITE, 'center', 'middle');
    if (sub) this.text(ctx, sub, x + w / 2, y + h / 2 + 15, this.font(12, 600), primary && hov ? 'rgba(16,21,31,0.8)' : MUTED, 'center', 'middle');
  }

  // ------------------------------------------------------------------ public draw

  draw(ctx, game) {
    this.ctx = ctx;
    this.buttons = [];
    this.time = game.time;
    const W = 1280;
    const H = 720;
    ctx.save();
    ctx.lineJoin = 'round';
    if (game.state === 'menu') {
      this.drawMenu(ctx, game);
    } else if (game.state === 'result') {
      this.drawTopPlates(ctx, game);
      this.drawBottomClusters(ctx, game);
      this.drawResult(ctx, game);
    } else if (game.state === 'paused') {
      if (game.cameraMode === 'cockpit') this.drawCockpitPanel(ctx, game);
      else this.drawChaseHud(ctx, game);
      this.drawPause(ctx, game);
    } else {
      if (game.cameraMode === 'cockpit') {
        this.drawCockpitPanel(ctx, game);
        this.drawTopPlates(ctx, game, true);
        this.drawTargetMarker(ctx, game);
      } else {
        this.drawChaseHud(ctx, game);
      }
      this.drawToast(ctx, game);
      if (game.state === 'flying' && game.introAlpha > 0) this.drawIntro(ctx, game);
    }
    ctx.restore();
    void W;
    void H;
  }

  // ------------------------------------------------------------------ chase HUD

  drawChaseHud(ctx, game) {
    this.drawTopPlates(ctx, game);
    this.drawBottomClusters(ctx, game);
    this.drawTargetMarker(ctx, game);
    this.drawMinimap(ctx, game);
  }

  drawTopPlates(ctx, game, compact = false) {
    const f = game.flight;
    const mission = game.mission;
    const accent = mission.accent;
    const S = game.stats;

    // ---- mission card ----
    this.plate(ctx, 24, 20, 380, 92);
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(24, 20, 5, 92, [10, 0, 0, 10]);
    ctx.fill();
    this.text(ctx, `${pad2(mission.index)} · ${mission.kicker.toUpperCase()}`, 42, 42, this.font(12, 700), accent);
    this.text(ctx, mission.title.toUpperCase(), 42, 70, this.font(29, 800), WHITE);
    // ring pips
    const pips = mission.rings.length;
    for (let i = 0; i < pips; i += 1) {
      const px = 44 + i * 17;
      const py = 91;
      const done = i < game.ringsPassed;
      const next = i === game.nextRing;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = done ? accent : next ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.22)';
      ctx.fillRect(-4.5, -4.5, 9, 9);
      if (next) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2;
        ctx.strokeRect(-7.5, -7.5, 15, 15);
      }
      ctx.restore();
    }
    const word = mission.id === 'storm' ? 'BEACON' : 'LANTERN';
    const status = game.nextRing < mission.rings.length
      ? `${word} ${game.nextRing + 1}/${pips}`
      : `ALL ${word}S LIT · LAND NOW`;
    this.text(ctx, status, 392, 96, this.font(12, 800), game.nextRing < pips ? WHITE : accent, 'right');

    // ---- heading tape ----
    const tx = 470;
    const tw = 340;
    this.plate(ctx, tx, 20, tw, 86);
    const cx = tx + tw / 2;
    const hdg = f.headingDeg;
    const pixelsPerDeg = 4.2;
    const range = tw / 2 / pixelsPerDeg;
    ctx.save();
    ctx.beginPath();
    ctx.rect(tx + 6, 24, tw - 12, 48);
    ctx.clip();
    for (let d = Math.ceil((hdg - range) / 5) * 5; d <= hdg + range; d += 5) {
      const x = cx + (d - hdg) * pixelsPerDeg;
      const off = Math.abs(d - hdg);
      const alpha = clamp(1.15 - off / range, 0.2, 1);
      const major = ((d % 15) + 15) % 15 === 0;
      ctx.strokeStyle = `rgba(230,240,255,${alpha})`;
      ctx.lineWidth = major ? 2 : 1.2;
      ctx.beginPath();
      ctx.moveTo(x, major ? 38 : 44);
      ctx.lineTo(x, 52);
      ctx.stroke();
      if (major) {
        const label = ((d % 360) + 360) % 360 === 0 ? 'N' : ((d % 360) + 360) % 360 === 90 ? 'E' : ((d % 360) + 360) % 360 === 180 ? 'S' : ((d % 360) + 360) % 360 === 270 ? 'W' : String((((d % 360) + 360) % 360) / 10 | 0).padStart(2, '0');
        this.text(ctx, label, x, 33, this.font(12, 700), `rgba(230,240,255,${alpha})`, 'center');
      }
    }
    ctx.restore();
    // centre caret
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(cx, 56);
    ctx.lineTo(cx - 7, 66);
    ctx.lineTo(cx + 7, 66);
    ctx.closePath();
    ctx.fill();
    // numeric heading
    this.text(ctx, 'HDG', tx + 18, 88, this.font(12, 700), MUTED);
    this.text(ctx, `${String(Math.round(hdg) % 360).padStart(3, '0')}°`, cx + 22, 91, this.font(31, 800), WHITE, 'center');
    // little plane pointer at the tape edge
    void compact;

    // ---- timer / camera plate ----
    this.plate(ctx, 1060, 20, 196, 72);
    this.text(ctx, 'ELAPSED', 1076, 40, this.font(11, 700), MUTED);
    this.text(ctx, fmtTime(S.elapsed), 1076, 70, this.font(29, 800), WHITE);
    this.text(ctx, `PAR ${fmtTime(mission.parTime)}`, 1240, 66, this.font(13, 700), S.elapsed > mission.parTime ? '#ff8f7a' : MUTED, 'right');
    if (S.elapsed > mission.parTime) this.text(ctx, 'OVER PAR', 1240, 80, this.font(10, 700), '#ff8f7a', 'right');
    else this.text(ctx, game.cameraMode === 'cockpit' ? 'COCKPIT [C]' : 'CHASE [C]', 1240, 80, this.font(10, 700), accent, 'right');
  }

  drawBottomClusters(ctx, game) {
    const f = game.flight;
    const mission = game.mission;
    const accent = mission.accent;
    const altFt = Math.round(f.y * 3.28084);
    const aglFt = Math.max(0, Math.round(f.agl * 3.28084));
    const speedKt = Math.round(f.speedKt);

    // ---- altitude cluster ----
    this.plate(ctx, 24, 566, 232, 130);
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(24, 566, 5, 130, [10, 0, 0, 10]);
    ctx.fill();
    this.text(ctx, 'ALT', 44, 594, this.font(13, 700), accent);
    this.text(ctx, `${altFt.toLocaleString('en-US')}`, 42, 646, this.font(50, 800), WHITE);
    this.text(ctx, 'FT', 42 + ctx.measureText(`${altFt.toLocaleString('en-US')}`).width + 58, 646, this.font(15, 700), MUTED);
    this.text(ctx, `AGL ${aglFt} FT`, 44, 674, this.font(14, 700), aglFt < 250 && !f.landed ? '#ffb37a' : MUTED);
    this.text(ctx, f.stalled ? 'STALL' : altFt < 900 ? 'LOW ALT' : 'MSL', 240, 674, this.font(12, 700), f.stalled ? '#ff6b5a' : altFt < 900 ? '#ffb37a' : MUTED, 'right');
    // vertical tape on the right edge of the plate
    const tapeX = 224;
    const tapeY = 590;
    const tapeH = 74;
    ctx.save();
    ctx.beginPath();
    ctx.rect(196, tapeY, 40, tapeH);
    ctx.clip();
    const span = 600; // ft shown across the tape
    for (let v = Math.floor((altFt - span / 2) / 100) * 100; v <= altFt + span / 2; v += 100) {
      const y = tapeY + tapeH / 2 - ((v - altFt) / span) * tapeH;
      const major = v % 500 === 0;
      ctx.strokeStyle = major ? 'rgba(240,246,255,0.92)' : 'rgba(220,232,250,0.5)';
      ctx.lineWidth = major ? 2 : 1.2;
      ctx.beginPath();
      ctx.moveTo(tapeX - (major ? 12 : 7), y);
      ctx.lineTo(tapeX, y);
      ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(tapeX - 16, tapeY + tapeH / 2);
    ctx.lineTo(tapeX - 26, tapeY + tapeH / 2 - 6);
    ctx.lineTo(tapeX - 26, tapeY + tapeH / 2 + 6);
    ctx.closePath();
    ctx.fill();

    // ---- speed cluster ----
    this.plate(ctx, 1024, 566, 232, 130);
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(1251, 566, 5, 130, [0, 10, 10, 0]);
    ctx.fill();
    this.text(ctx, 'SPD', 1238, 594, this.font(13, 700), accent, 'right');
    this.text(ctx, `${speedKt}`, 1238, 646, this.font(50, 800), WHITE, 'right');
    const sw = ctx.measureText(`${speedKt}`).width;
    this.text(ctx, 'KT', 1236 - sw - 8, 646, this.font(15, 700), MUTED, 'right');
    const vs = Math.round(f.verticalFpm);
    this.text(ctx, `V/S ${vs > 0 ? '+' : ''}${vs} FPM`, 1238, 674, this.font(14, 700), Math.abs(vs) > 900 ? '#ffb37a' : MUTED, 'right');
    this.text(ctx, `${Math.round(f.speed * 3.6)} KM/H`, 1040, 674, this.font(12, 700), MUTED);
    // speed tape on the left edge
    const spdTapeX = 1054;
    const spdTapeY = 590;
    const spdTapeH = 74;
    ctx.save();
    ctx.beginPath();
    ctx.rect(1042, spdTapeY, 38, spdTapeH);
    ctx.clip();
    const spanKt = 70;
    for (let v = Math.floor((speedKt - spanKt / 2) / 10) * 10; v <= speedKt + spanKt / 2; v += 10) {
      const y = spdTapeY + spdTapeH / 2 - ((v - speedKt) / spanKt) * spdTapeH;
      const major = v % 20 === 0;
      ctx.strokeStyle = v < 50 && v >= 0 ? 'rgba(255,150,110,0.9)' : major ? 'rgba(240,246,255,0.92)' : 'rgba(220,232,250,0.5)';
      ctx.lineWidth = major ? 2 : 1.2;
      ctx.beginPath();
      ctx.moveTo(spdTapeX + (major ? 12 : 7), y);
      ctx.lineTo(spdTapeX, y);
      ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(spdTapeX + 16, spdTapeY + spdTapeH / 2);
    ctx.lineTo(spdTapeX + 26, spdTapeY + spdTapeH / 2 - 6);
    ctx.lineTo(spdTapeX + 26, spdTapeY + spdTapeH / 2 + 6);
    ctx.closePath();
    ctx.fill();

    // ---- bottom centre: next target + throttle / fuel / hull bars ----
    const bx = 292;
    const by = 618;
    const bw = 696;
    const bh = 78;
    this.plate(ctx, bx, by, bw, bh);
    const throttlePct = Math.round(f.throttle * 100);
    const fuelPct = clamp((f.fuel / PLANE.fuelCapacity) * 100, 0, 100);
    const hullPct = clamp((f.hull / PLANE.hull) * 100, 0, 100);

    // Row 1: target readout and combo.
    const hasRing = game.nextRing < mission.rings.length;
    const ringWord = mission.id === 'storm' ? 'BEACON' : 'LANTERN';
    const targetLabel = hasRing ? `NEXT ◈ ${ringWord} ${game.nextRing + 1}/${mission.rings.length}` : `LAND AT ${mission.strip.name.toUpperCase()}`;
    this.text(ctx, targetLabel, bx + 16, by + 24, this.font(14, 700), hasRing ? WHITE : accent);
    const dist = game.targetDistance;
    this.text(ctx, dist > 1200 ? `${(dist / 1000).toFixed(2)} KM` : `${Math.round(dist)} M`, bx + bw - 16, by + 24, this.font(15, 800), accent, 'right');
    if (game.combo > 1) this.text(ctx, `COMBO ×${game.combo}`, bx + bw / 2 + 10, by + 24, this.font(13, 700), '#ffe08a', 'center');

    // Row 2: three labelled bars.
    const barY = by + 52;
    const barH = 9;
    const cols = [
      { label: `THR ${throttlePct}%`, value: throttlePct, color: accent },
      { label: `FUEL ${Math.ceil(f.fuel)} L`, value: fuelPct, color: fuelPct < 22 ? '#ff7a62' : '#ffd166' },
      { label: `HULL ${Math.round(f.hull)}%`, value: hullPct, color: hullPct < 35 ? '#ff7a62' : '#7ee89a' },
    ];
    cols.forEach((col, i) => {
      const x = bx + 16 + i * 226;
      const w = 204;
      this.text(ctx, col.label, x, by + 45, this.font(12, 700), col.color === '#ffd166' ? '#ffe2a0' : col.color);
      ctx.beginPath();
      ctx.roundRect(x, barY, w, barH, 4);
      ctx.fillStyle = 'rgba(210,228,255,0.14)';
      ctx.fill();
      const fillW = Math.max(col.value > 0 ? 6 : 0, (w * col.value) / 100);
      if (fillW > 0) {
        ctx.beginPath();
        ctx.roundRect(x, barY, fillW, barH, 4);
        ctx.fillStyle = col.color;
        ctx.fill();
      }
      // warning blink for fuel
      if (i === 1 && fuelPct < 22 && Math.sin(this.time * 8) > 0) {
        ctx.beginPath();
        ctx.arc(x + w + 4, by + 41, 3, 0, Math.PI * 2);
        ctx.fillStyle = '#ff7a62';
        ctx.fill();
      }
      if (i === 2 && hullPct < 35 && Math.sin(this.time * 8) > 0) {
        ctx.beginPath();
        ctx.arc(x + w + 4, by + 41, 3, 0, Math.PI * 2);
        ctx.fillStyle = '#ff7a62';
        ctx.fill();
      }
    });
  }

  drawTargetMarker(ctx, game) {
    const target = game.targetPoint;
    if (!target) return;
    const cam = game.camera;
    const p = cam.project(target.x, target.y, target.z, [0, 0, 0, 0]);
    if (!p[3]) return;
    let x = p[0];
    let y = p[1];
    const margin = 70;
    let clamped = false;
    if (x < margin) { x = margin; clamped = true; }
    if (x > 1280 - margin) { x = 1280 - margin; clamped = true; }
    if (y < 130) { y = 130; clamped = true; }
    if (y > 520) { y = 520; clamped = true; }
    const accent = game.mission.accent;
    const dist = game.targetDistance;
    const hasRing = game.nextRing < game.mission.rings.length;
    if (clamped) {
      // Off-screen pointer diamond near the edge.
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = 'rgba(7,14,28,0.72)';
      ctx.fillRect(-11, -11, 22, 22);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.5;
      ctx.strokeRect(-11, -11, 22, 22);
      ctx.restore();
      this.text(ctx, hasRing ? '◈' : '▲', x, y + 5, this.font(15, 800), accent, 'center');
    } else {
      // A small diamond halo just outside the ring centre.
      ctx.save();
      ctx.globalAlpha = 0.9;
      ctx.translate(x, y);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;
      const r = game.nextRing < game.mission.rings.length ? 40 : 26;
      ctx.beginPath();
      ctx.moveTo(0, -r); ctx.lineTo(r, 0); ctx.lineTo(0, r); ctx.lineTo(-r, 0); ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }
    const word = game.mission.id === 'storm' ? 'BEACON' : 'LANTERN';
    const label = hasRing ? `${word} ${game.nextRing + 1} · ${Math.round(dist)} M` : `RUNWAY · ${Math.round(dist)} M`;
    ctx.font = this.font(13, 700);
    const w = ctx.measureText(label).width + 18;
    this.plate(ctx, x - w / 2, y + 24, w, 24, 6, 'rgba(7,14,28,0.7)', null);
    this.text(ctx, label, x, y + 41, this.font(13, 700), accent, 'center');
  }

  drawMinimap(ctx, game) {
    const cx = 1184;
    const cy = 180;
    const r = 62;
    const plane = game.flight;
    const mission = game.mission;
    const scale = r / 2300; // shows ~4.6 km across
    const accent = mission.accent;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(7,14,28,0.66)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(210,228,255,0.28)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    // range rings
    ctx.strokeStyle = 'rgba(200,220,250,0.14)';
    ctx.lineWidth = 1;
    for (const rr of [r * 0.5, r]) {
      ctx.beginPath();
      ctx.arc(cx, cy, rr - 1, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r);
    ctx.stroke();
    const toMap = (wx, wz) => [cx + (wx - plane.x) * scale, cy - (wz - plane.z) * scale];
    // runway bars
    for (const s of game.world.strips) {
      const a = toMap(s.x - s.fwd[0] * s.length * 1.4, s.z - s.fwd[2] * s.length * 1.4);
      const b = toMap(s.x + s.fwd[0] * s.length * 1.4, s.z + s.fwd[2] * s.length * 1.4);
      const active = s.id === mission.stripId;
      ctx.strokeStyle = active ? '#ffffff' : 'rgba(220,232,250,0.4)';
      ctx.lineWidth = active ? 3.4 : 2;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }
    // rings
    mission.rings.forEach((ring, i) => {
      const m = toMap(ring.x, ring.z);
      const done = i < game.ringsPassed;
      const next = i === game.nextRing;
      ctx.beginPath();
      ctx.arc(m[0], m[1], next ? 4.2 + Math.sin(this.time * 6) * 0.8 : 3, 0, Math.PI * 2);
      ctx.fillStyle = done ? 'rgba(255,255,255,0.35)' : next ? accent : 'rgba(255,255,255,0.8)';
      ctx.fill();
      if (next) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(m[0], m[1], 7.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    });
    // boat at night
    if (mission.id === 'night') {
      const bp = game.world.boat.at(game.boatProgress);
      const m = toMap(bp.x, bp.z);
      ctx.fillStyle = '#ffd27a';
      ctx.fillRect(m[0] - 2.5, m[1] - 2.5, 5, 5);
    }
    // own aircraft arrow
    ctx.translate(cx, cy);
    ctx.rotate(plane.yaw);
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(6, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-6, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    this.text(ctx, 'N', cx, cy - r + 13, this.font(11, 800), MUTED, 'center');
    this.text(ctx, 'RADAR', cx - r - 8, cy - 44, this.font(10, 700), MUTED, 'right');
    this.text(ctx, `${Math.round(game.targetDistance / 10) * 10} M`, cx - r - 8, cy - 30, this.font(13, 800), accent, 'right');
  }

  drawToast(ctx, game) {
    const toast = game.toast;
    if (!toast) return;
    const age = this.time - toast.start;
    const life = toast.duration || 2.6;
    if (age > life) {
      game.toast = null;
      return;
    }
    const a = Math.min(1, age / 0.18) * Math.min(1, (life - age) / 0.4);
    ctx.save();
    ctx.globalAlpha = clamp(a, 0, 1);
    ctx.font = this.font(20, 800);
    const w = Math.max(ctx.measureText(toast.text).width, toast.sub ? ctx.measureText(toast.sub).width * 0.8 : 0) + 64;
    const x = 640 - w / 2;
    const y = 118 + (1 - ease(age / 0.3)) * -8;
    this.plate(ctx, x, y, w, toast.sub ? 64 : 40, 10, 'rgba(7,14,28,0.78)', toast.color || game.mission.accent);
    this.text(ctx, toast.text, 640, y + 26, this.font(20, 800), toast.color || game.mission.accent, 'center');
    if (toast.sub) this.text(ctx, toast.sub, 640, y + 48, this.font(13, 600), MUTED, 'center');
    ctx.restore();
  }

  drawIntro(ctx, game) {
    const a = clamp(game.introAlpha, 0, 1);
    const m = game.mission;
    ctx.save();
    ctx.globalAlpha = a;
    const w = 560;
    const x = 640 - w / 2;
    const y = 150;
    this.plate(ctx, x, y, w, 86, 12, 'rgba(7,14,28,0.72)', m.accent);
    this.text(ctx, m.kicker.toUpperCase(), 640, y + 28, this.font(12, 700), m.accent, 'center');
    this.text(ctx, m.title.toUpperCase(), 640, y + 56, this.font(26, 800), WHITE, 'center');
    this.text(ctx, 'W to open throttle · follow the glowing beacons · land on the strip', 640, y + 76, this.font(13, 600), MUTED, 'center');
    ctx.restore();
  }

  // ------------------------------------------------------------------ cockpit instrument panel

  drawCockpitPanel(ctx, game) {
    const f = game.flight;
    const scene = game.scene;
    const accent = game.mission.accent;
    const W = 1280;
    const H = 720;
    const panelY = 492;

    // Windshield frame: two pillars sweeping from the top corners to the glareshield.
    ctx.save();
    const pillar = (side) => {
      ctx.beginPath();
      ctx.moveTo(side < 0 ? 0 : W, 0);
      ctx.lineTo(side < 0 ? 92 : W - 92, 0);
      ctx.lineTo(side < 0 ? 150 : W - 150, panelY);
      ctx.lineTo(side < 0 ? 0 : W, panelY);
      ctx.closePath();
      const g = ctx.createLinearGradient(side < 0 ? 0 : W, 0, side < 0 ? 150 : W - 150, panelY);
      g.addColorStop(0, '#0b0e15');
      g.addColorStop(0.7, '#161b26');
      g.addColorStop(1, '#232936');
      ctx.fillStyle = g;
      ctx.fill();
    };
    pillar(-1);
    pillar(1);
    // Top canopy rail.
    ctx.fillStyle = '#0c1018';
    ctx.fillRect(0, 0, W, 10);
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(0, 10, W, 2);
    ctx.restore();

    // Glareshield: a dark hooded brow with a soft sky reflection.
    ctx.save();
    const hood = ctx.createLinearGradient(0, panelY - 30, 0, panelY + 16);
    hood.addColorStop(0, '#0a0d14');
    hood.addColorStop(0.55, '#1b2231');
    hood.addColorStop(1, '#2a3346');
    ctx.fillStyle = hood;
    ctx.beginPath();
    ctx.moveTo(92, panelY - 22);
    ctx.quadraticCurveTo(640, panelY - 48, W - 92, panelY - 22);
    ctx.lineTo(W - 46, panelY + 14);
    ctx.lineTo(46, panelY + 14);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(160,190,230,0.28)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // panel body
    const body = ctx.createLinearGradient(0, panelY + 10, 0, H);
    body.addColorStop(0, '#1a2233');
    body.addColorStop(0.45, '#101724');
    body.addColorStop(1, '#080c15');
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.moveTo(46, panelY + 14);
    ctx.lineTo(W - 46, panelY + 14);
    ctx.lineTo(W, panelY + 62);
    ctx.lineTo(W, H);
    ctx.lineTo(0, H);
    ctx.lineTo(0, panelY + 62);
    ctx.closePath();
    ctx.fill();
    // stitched seam
    ctx.strokeStyle = 'rgba(140,170,210,0.16)';
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.moveTo(60, panelY + 22);
    ctx.lineTo(W - 60, panelY + 22);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Annunciator strip across the top of the panel, shifted right of the attitude bezel.
    const annY = panelY + 18;
    const ann = [
      { label: 'STALL', on: f.stalled, color: '#ff5d4e' },
      { label: 'FUEL LOW', on: f.fuel < 22 && Math.sin(this.time * 9) > -0.2, color: '#ffb347' },
      { label: 'HULL', on: f.hull < 40, color: '#ff8a5c' },
      { label: 'GEAR DOWN', on: true, color: '#7ee89a' },
      { label: 'NAV LIGHTS', on: true, color: '#7ee89a' },
    ];
    this.plate(ctx, 472, annY, 420, 26, 6, 'rgba(4,8,16,0.72)', 'rgba(160,190,230,0.2)');
    ann.forEach((a, i) => {
      const x = 486 + i * 82;
      ctx.beginPath();
      ctx.roundRect(x, annY + 5, 74, 16, 4);
      ctx.fillStyle = a.on ? a.color : 'rgba(120,140,170,0.14)';
      ctx.fill();
      if (a.on) {
        ctx.save();
        ctx.shadowColor = a.color;
        ctx.shadowBlur = 10;
        ctx.fill();
        ctx.restore();
      }
      this.text(ctx, a.label, x + 37, annY + 17, this.font(10, 800), a.on ? '#12161f' : 'rgba(180,200,225,0.5)', 'center');
    });

    // Small numeric readouts flanking the annunciator.
    this.text(ctx, `OAT ${scene.id === 'night' ? '-2' : scene.id === 'storm' ? '11' : '18'}°C`, 64, annY + 17, this.font(13, 700), MUTED);
    this.text(ctx, `WIND ${Math.round(game.windNow.x)}/${Math.round(game.windNow.z)}`, 1216, annY + 17, this.font(13, 700), MUTED, 'right');

    // Instrument centres.
    const cy = 614;
    const r = 60;
    const speedKt = f.speedKt;
    const altFt = f.y * 3.28084;
    const hdg = f.headingDeg;
    const fuelPct = clamp((f.fuel / PLANE.fuelCapacity) * 100, 0, 100);
    const glow = scene.id === 'night' ? 1 : scene.id === 'storm' ? 0.85 : 0.7;

    this.dialBacklight(ctx, 142, cy, r, glow, accent);
    this.drawAirspeedDial(ctx, 142, cy, r, speedKt, glow);
    this.dialBacklight(ctx, 342, cy - 2, 74, glow, accent);
    this.drawAttitudeDial(ctx, 342, cy - 2, 74, f, glow);
    this.dialBacklight(ctx, 562, cy, r, glow, accent);
    this.drawAltimeterDial(ctx, 562, cy, r, altFt, glow);
    this.dialBacklight(ctx, 722, cy, 48, glow, accent);
    this.drawVsDial(ctx, 722, cy, 48, f.verticalFpm, glow);
    this.dialBacklight(ctx, 862, cy, 58, glow, accent);
    this.drawCompassDial(ctx, 862, cy, 58, hdg, glow, accent);
    this.dialBacklight(ctx, 1022, cy, 56, glow, accent);
    this.drawFuelDial(ctx, 1022, cy, 56, fuelPct, f.fuel, glow);
    this.dialBacklight(ctx, 1154, cy, 46, glow, accent);
    this.drawRpmDial(ctx, 1154, cy, 46, f.throttle, glow);

    // Labels under the dials.
    const labelY = 704;
    const labels = [
      [142, 'AIRSPEED · KT'],
      [342, 'ATTITUDE'],
      [562, 'ALTIMETER · FT'],
      [722, 'VERT SPEED'],
      [862, 'HEADING · MAG'],
      [1022, 'FUEL · LITRES'],
      [1154, 'THROTTLE'],
    ];
    for (const [x, label] of labels) this.text(ctx, label, x, labelY, this.font(11, 700), 'rgba(190,208,232,0.72)', 'center');

    // Instrument glow bloom over the panel at night.
    if (scene.id === 'night') {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const bloom = ctx.createLinearGradient(0, cy - 90, 0, cy + 90);
      bloom.addColorStop(0, 'rgba(255,196,110,0)');
      bloom.addColorStop(0.5, 'rgba(255,196,110,0.07)');
      bloom.addColorStop(1, 'rgba(255,196,110,0)');
      ctx.fillStyle = bloom;
      ctx.fillRect(40, cy - 90, 1200, 180);
      ctx.restore();
    }
  }

  dialBacklight(ctx, x, y, r, glow, accent) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r + 10, 0, Math.PI * 2);
    const g = ctx.createRadialGradient(x, y, r * 0.2, x, y, r + 10);
    g.addColorStop(0, '#1d2840');
    g.addColorStop(0.82, '#0c1322');
    g.addColorStop(1, '#05080f');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(170,196,232,0.42)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, r + 2, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0,0,0,0.65)';
    ctx.lineWidth = 3;
    ctx.stroke();
    // warm backlight ring
    ctx.beginPath();
    ctx.arc(x, y, r - 1, 0, Math.PI * 2);
    const ring = ctx.createRadialGradient(x, y, r * 0.5, x, y, r);
    ring.addColorStop(0, 'rgba(255,206,130,0)');
    ring.addColorStop(0.86, `rgba(255,206,130,${0.12 * glow})`);
    ring.addColorStop(1, `rgba(255,222,170,${0.32 * glow})`);
    ctx.fillStyle = ring;
    ctx.fill();
    // glass highlight
    ctx.beginPath();
    ctx.ellipse(x - r * 0.26, y - r * 0.4, r * 0.56, r * 0.24, -0.5, 0, Math.PI * 2);
    const glass = ctx.createLinearGradient(x - r, y - r, x + r, y + r);
    glass.addColorStop(0, `rgba(200,226,255,${0.14 * glow})`);
    glass.addColorStop(1, 'rgba(200,226,255,0)');
    ctx.fillStyle = glass;
    ctx.fill();
    ctx.restore();
    void accent;
  }

  needle(ctx, cx, cy, angle, length, color, width = 2.6, tail = 10) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.shadowColor = color;
    ctx.shadowBlur = 8;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-tail, 0);
    ctx.lineTo(length, 0);
    ctx.stroke();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(cx, cy, width * 1.7, 0, Math.PI * 2);
    ctx.fillStyle = '#2a3346';
    ctx.fill();
    ctx.strokeStyle = 'rgba(220,232,250,0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  digitBox(ctx, x, y, w, h, text, color = '#ffd9a0', size = 15) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 4);
    ctx.fillStyle = 'rgba(4,8,15,0.86)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(190,210,240,0.3)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
    this.text(ctx, text, x + w / 2, y + h / 2 + 1, this.font(size, 800), color, 'center', 'middle');
  }

  drawAirspeedDial(ctx, cx, cy, r, kt, glow) {
    ctx.save();
    // Coloured arcs: white flap band 40-90, amber caution 30-40, red line above 160.
    const a0 = -Math.PI * 1.15;
    const sweep = Math.PI * 1.65; // maps 0..180 kt
    const map = (v) => a0 + (clamp(v, 0, 180) / 180) * sweep;
    const arc = (v0, v1, color, width) => {
      ctx.beginPath();
      ctx.arc(cx, cy, r - 12, map(v0), map(v1));
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    };
    arc(45, 95, 'rgba(110,232,160,0.75)', 5);
    arc(26, 44, 'rgba(255,170,90,0.85)', 5);
    arc(160, 180, 'rgba(255,90,80,0.9)', 5);
    for (let v = 0; v <= 180; v += 10) {
      const a = map(v);
      const major = v % 20 === 0;
      ctx.strokeStyle = `rgba(228,236,250,${0.9 * (0.6 + glow * 0.4)})`;
      ctx.lineWidth = major ? 2 : 1.1;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 5), cy + Math.sin(a) * (r - 5));
      ctx.lineTo(cx + Math.cos(a) * (r - (major ? 14 : 9)), cy + Math.sin(a) * (r - (major ? 14 : 9)));
      ctx.stroke();
      if (major) {
        const tx = cx + Math.cos(a) * (r - 25);
        const ty = cy + Math.sin(a) * (r - 25);
        this.text(ctx, String(v), tx, ty + 4, this.font(11, 700), 'rgba(232,240,252,0.9)', 'center');
      }
    }
    this.text(ctx, 'KT', cx, cy - 12, this.font(11, 700), 'rgba(190,208,232,0.7)', 'center');
    this.digitBox(ctx, cx - 24, cy + 12, 48, 22, `${Math.round(kt)}`, '#ffd9a0', 15);
    this.needle(ctx, cx, cy, map(kt), r - 20, '#ffb24a', 2.8);
    ctx.restore();
  }

  drawAttitudeDial(ctx, cx, cy, r, f, glow) {
    ctx.save();
    const inner = r - 8;
    ctx.beginPath();
    ctx.arc(cx, cy, inner, 0, Math.PI * 2);
    ctx.clip();
    // Sky and ground rotate opposite the bank and slide with pitch.
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-f.roll);
    const pitchPx = clamp(f.pitch, -0.9, 0.9) * 120;
    const g = ctx.createLinearGradient(0, -260 + pitchPx, 0, 260 + pitchPx);
    g.addColorStop(0, '#2d6fb8');
    g.addColorStop(0.47, '#5ea7de');
    g.addColorStop(0.5, '#f2c078');
    g.addColorStop(0.53, '#c4783e');
    g.addColorStop(1, '#6f3d24');
    ctx.fillStyle = g;
    ctx.fillRect(-260, -320, 520, 640);
    // Horizon line.
    ctx.strokeStyle = '#fff8ea';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-200, pitchPx);
    ctx.lineTo(200, pitchPx);
    ctx.stroke();
    // Pitch ladder.
    for (let d = -60; d <= 60; d += 10) {
      if (d === 0) continue;
      const y = pitchPx - (d / 10) * 26;
      const half = d % 20 === 0 ? 34 : 18;
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-half, y);
      ctx.lineTo(half, y);
      ctx.stroke();
      if (d % 20 === 0) {
        this.text(ctx, String(Math.abs(d)), -half - 12, y + 4, this.font(10, 700), 'rgba(255,255,255,0.85)', 'center');
        this.text(ctx, String(Math.abs(d)), half + 12, y + 4, this.font(10, 700), 'rgba(255,255,255,0.85)', 'center');
      }
    }
    ctx.restore();
    // Fixed aircraft symbol.
    ctx.strokeStyle = '#ffb24a';
    ctx.lineWidth = 3.4;
    ctx.lineCap = 'round';
    ctx.shadowColor = '#ffb24a';
    ctx.shadowBlur = 6 * glow + 2;
    ctx.beginPath();
    ctx.moveTo(cx - 46, cy);
    ctx.lineTo(cx - 16, cy);
    ctx.moveTo(cx + 16, cy);
    ctx.lineTo(cx + 46, cy);
    ctx.moveTo(cx, cy - 8);
    ctx.lineTo(cx, cy + 4);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 4.4, 0, Math.PI * 2);
    ctx.fillStyle = '#ffb24a';
    ctx.fill();
    ctx.restore();

    // Bezel and roll scale.
    ctx.strokeStyle = '#0a0f1a';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(210,224,245,0.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    for (const deg of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
      const a = -Math.PI / 2 + (deg * Math.PI) / 180;
      const len = deg % 30 === 0 ? 11 : 6;
      ctx.strokeStyle = deg === 0 ? '#ffb24a' : 'rgba(230,238,250,0.9)';
      ctx.lineWidth = deg === 0 ? 2.6 : 1.8;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 1), cy + Math.sin(a) * (r - 1));
      ctx.lineTo(cx + Math.cos(a) * (r - 1 - len), cy + Math.sin(a) * (r - 1 - len));
      ctx.stroke();
    }
    // Roll pointer follows the bank.
    const pa = -Math.PI / 2 - f.roll;
    ctx.fillStyle = '#ffb24a';
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(pa) * (r - 12), cy + Math.sin(pa) * (r - 12));
    ctx.lineTo(cx + Math.cos(pa + 0.09) * (r - 2), cy + Math.sin(pa + 0.09) * (r - 2));
    ctx.lineTo(cx + Math.cos(pa - 0.09) * (r - 2), cy + Math.sin(pa - 0.09) * (r - 2));
    ctx.closePath();
    ctx.fill();
  }

  drawAltimeterDial(ctx, cx, cy, r, altFt, glow) {
    ctx.save();
    // 0..3000 ft one revolution of a long needle; inner needle counts thousands.
    for (let v = 0; v < 3000; v += 100) {
      const a = -Math.PI / 2 + (v / 3000) * Math.PI * 2;
      const major = v % 500 === 0;
      ctx.strokeStyle = `rgba(230,238,250,${0.9 * (0.6 + glow * 0.4)})`;
      ctx.lineWidth = major ? 2.2 : 1.1;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 5), cy + Math.sin(a) * (r - 5));
      ctx.lineTo(cx + Math.cos(a) * (r - (major ? 15 : 9)), cy + Math.sin(a) * (r - (major ? 15 : 9)));
      ctx.stroke();
      if (v % 1000 === 0) {
        this.text(ctx, String(v / 100), cx + Math.cos(a) * (r - 28), cy + Math.sin(a) * (r - 28) + 4, this.font(11, 700), 'rgba(232,240,252,0.9)', 'center');
      }
    }
    this.text(ctx, 'ALT', cx, cy - 24, this.font(10, 700), 'rgba(190,208,232,0.7)', 'center');
    this.digitBox(ctx, cx - 31, cy + 10, 62, 23, `${Math.round(altFt).toLocaleString('en-US')}`, '#ffd9a0', 13);
    this.needle(ctx, cx, cy, -Math.PI / 2 + ((altFt % 3000) / 3000) * Math.PI * 2, r - 20, '#ffd27a', 2.6);
    // thousands needle
    this.needle(ctx, cx, cy, -Math.PI / 2 + ((altFt % 10000) / 10000) * Math.PI * 2, r - 30, '#ff8e5a', 3.2, 6);
    ctx.restore();
  }

  drawVsDial(ctx, cx, cy, r, fpm, glow) {
    ctx.save();
    const map = (v) => Math.PI / 2 - (clamp(v, -2000, 2000) / 2000) * (Math.PI * 0.78);
    for (let v = -2000; v <= 2000; v += 500) {
      const a = map(v);
      ctx.strokeStyle = v === 0 ? 'rgba(255,255,255,0.95)' : `rgba(228,236,250,${0.8 * (0.6 + glow * 0.4)})`;
      ctx.lineWidth = v === 0 ? 2.4 : 1.3;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 4), cy + Math.sin(a) * (r - 4));
      ctx.lineTo(cx + Math.cos(a) * (r - 12), cy + Math.sin(a) * (r - 12));
      ctx.stroke();
    }
    // zero and labels
    this.text(ctx, '0', cx + r - 16, cy + 10, this.font(9, 700), MUTED, 'center');
    this.text(ctx, 'UP', cx, cy - 14, this.font(8, 700), 'rgba(150,230,180,0.8)', 'center');
    this.text(ctx, 'DN', cx, cy + 26, this.font(8, 700), 'rgba(255,160,140,0.8)', 'center');
    this.needle(ctx, cx, cy, map(fpm), r - 15, '#ffb24a', 2.2, 7);
    ctx.restore();
  }

  drawCompassDial(ctx, cx, cy, r, hdg, glow, accent) {
    ctx.save();
    ctx.translate(cx, cy);
    for (let d = 0; d < 360; d += 10) {
      const a = (d * Math.PI) / 180 - (hdg * Math.PI) / 180;
      const major = d % 30 === 0;
      ctx.strokeStyle = major ? `rgba(234,242,255,${0.92 * (0.65 + glow * 0.35)})` : 'rgba(220,232,250,0.45)';
      ctx.lineWidth = major ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(Math.sin(a) * (r - 5), -Math.cos(a) * (r - 5));
      ctx.lineTo(Math.sin(a) * (r - (major ? 13 : 8)), -Math.cos(a) * (r - (major ? 13 : 8)));
      ctx.stroke();
      if (d % 90 === 0) {
        const label = d === 0 ? 'N' : d === 90 ? 'E' : d === 180 ? 'S' : 'W';
        this.text(ctx, label, Math.sin(a) * (r - 23), -Math.cos(a) * (r - 23) + 4, this.font(13, 800), d === 0 ? accent : WHITE, 'center');
      } else if (major) {
        this.text(ctx, String(d / 10), Math.sin(a) * (r - 21), -Math.cos(a) * (r - 21) + 3.5, this.font(9, 700), MUTED, 'center');
      }
    }
    // Lubber line
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(0, -r + 15);
    ctx.lineTo(-5, -r + 25);
    ctx.lineTo(5, -r + 25);
    ctx.closePath();
    ctx.fill();
    // miniature aircraft
    ctx.strokeStyle = 'rgba(255,180,90,0.95)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(0, 9);
    ctx.moveTo(-11, 1);
    ctx.lineTo(11, 1);
    ctx.moveTo(-4, 10);
    ctx.lineTo(0, 9);
    ctx.lineTo(4, 10);
    ctx.stroke();
    ctx.restore();
    this.digitBox(ctx, cx - 26, cy + r - 4, 52, 20, `${String(Math.round(hdg) % 360).padStart(3, '0')}°`, '#ffd9a0', 13);
  }

  drawFuelDial(ctx, cx, cy, r, pct, litres, glow) {
    ctx.save();
    const a0 = Math.PI * 0.78;
    const a1 = Math.PI * 2.22;
    const map = (p) => a0 + (clamp(p, 0, 100) / 100) * (a1 - a0);
    // Red low zone and normal arc.
    ctx.beginPath();
    ctx.arc(cx, cy, r - 10, map(0), map(22));
    ctx.strokeStyle = 'rgba(255,96,80,0.85)';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, r - 10, map(22), map(100));
    ctx.strokeStyle = 'rgba(120,232,160,0.65)';
    ctx.lineWidth = 4;
    ctx.stroke();
    for (let p = 0; p <= 100; p += 12.5) {
      const a = map(p);
      const major = p % 25 === 0;
      ctx.strokeStyle = `rgba(232,240,252,${0.9 * (0.6 + glow * 0.4)})`;
      ctx.lineWidth = major ? 2 : 1.1;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 4), cy + Math.sin(a) * (r - 4));
      ctx.lineTo(cx + Math.cos(a) * (r - (major ? 13 : 8)), cy + Math.sin(a) * (r - (major ? 13 : 8)));
      ctx.stroke();
    }
    this.text(ctx, 'E', cx - r + 22, cy + r - 26, this.font(11, 800), '#ff9b84', 'center');
    this.text(ctx, 'F', cx + r - 22, cy + r - 26, this.font(11, 800), '#9df0b8', 'center');
    this.text(ctx, 'FUEL', cx, cy - 16, this.font(10, 700), 'rgba(190,208,232,0.7)', 'center');
    this.digitBox(ctx, cx - 24, cy + 8, 48, 22, `${Math.ceil(litres)}`, pct < 22 ? '#ff8e78' : '#ffd9a0', 14);
    this.needle(ctx, cx, cy, map(pct), r - 18, pct < 22 ? '#ff6b5a' : '#ffd166', 2.6);
    ctx.restore();
  }

  drawRpmDial(ctx, cx, cy, r, throttle, glow) {
    ctx.save();
    const a0 = Math.PI * 0.8;
    const a1 = Math.PI * 2.2;
    const map = (p) => a0 + clamp(p, 0, 1) * (a1 - a0);
    for (let i = 0; i <= 10; i += 1) {
      const a = map(i / 10);
      const major = i % 2 === 0;
      ctx.strokeStyle = `rgba(232,240,252,${0.9 * (0.6 + glow * 0.4)})`;
      ctx.lineWidth = major ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 4), cy + Math.sin(a) * (r - 4));
      ctx.lineTo(cx + Math.cos(a) * (r - (major ? 12 : 8)), cy + Math.sin(a) * (r - (major ? 12 : 8)));
      ctx.stroke();
      if (major) this.text(ctx, String(i / 2), cx + Math.cos(a) * (r - 21), cy + Math.sin(a) * (r - 21) + 3, this.font(9, 700), MUTED, 'center');
    }
    this.text(ctx, 'RPM ×100', cx, cy + r - 14, this.font(9, 700), MUTED, 'center');
    this.needle(ctx, cx, cy, map(throttle), r - 14, '#ffb24a', 2.2, 6);
    ctx.restore();
  }

  // ------------------------------------------------------------------ menu

  drawMenu(ctx, game) {
    const W = 1280;
    const H = 720;
    // Left-to-right readability veil over the live attract view.
    const veil = ctx.createLinearGradient(0, 0, W, 0);
    veil.addColorStop(0, 'rgba(6,11,24,0.9)');
    veil.addColorStop(0.46, 'rgba(6,11,24,0.72)');
    veil.addColorStop(0.72, 'rgba(6,11,24,0.12)');
    veil.addColorStop(1, 'rgba(6,11,24,0.36)');
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, W, H);
    const topVeil = ctx.createLinearGradient(0, 0, 0, 190);
    topVeil.addColorStop(0, 'rgba(4,8,18,0.7)');
    topVeil.addColorStop(1, 'rgba(4,8,18,0)');
    ctx.fillStyle = topVeil;
    ctx.fillRect(0, 0, W, 190);

    // ---- brand block ----
    const accent = '#ffb24a';
    ctx.save();
    // Stylised kestrel wing mark.
    ctx.translate(66, 66);
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(-26, 6);
    ctx.quadraticCurveTo(-8, -22, 28, -14);
    ctx.quadraticCurveTo(6, -6, 0, 10);
    ctx.quadraticCurveTo(-8, 2, -26, 6);
    ctx.fill();
    ctx.fillStyle = '#f4f8ff';
    ctx.beginPath();
    ctx.moveTo(-10, 10);
    ctx.quadraticCurveTo(8, 0, 30, 2);
    ctx.quadraticCurveTo(10, 6, 2, 20);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.letterSpacing = '2px';
    this.text(ctx, 'COASTAL AIR MAIL', 112, 50, this.font(14, 800), accent);
    ctx.letterSpacing = '0px';
    ctx.font = this.font(86, 800);
    const kestrelW = ctx.measureText('KESTREL').width;
    this.text(ctx, 'KESTREL', 62, 138, this.font(86, 800), WHITE);
    this.text(ctx, 'COURIER', 62 + kestrelW + 20, 138, this.font(86, 300), accent);
    this.text(ctx, 'Three sorties over one coast. One sunset-orange bush plane, a lantern-lit sky and a tank that is never quite full.', 68, 178, this.font(16, 500), 'rgba(224,234,248,0.86)');
    ctx.fillStyle = accent;
    ctx.fillRect(66, 194, 540, 3);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(606, 195, 60, 1.5);

    // ---- mission cards ----
    const missions = game.missions;
    const cardX = 62;
    const cardW = 588;
    const cardH = 118;
    const cardY = 218;
    const gap = 14;
    missions.forEach((m, i) => {
      const y = cardY + i * (cardH + gap);
      const id = `mission:${m.id}`;
      this.buttons.push({ id, x: cardX, y, w: cardW, h: cardH });
      const focus = game.menuIndex === i || this.hoverId === id;
      const sc = game.scenes[m.scene];
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(cardX, y, cardW, cardH, 14);
      // per-mission scene gradient swatch
      const g = ctx.createLinearGradient(cardX, y, cardX + cardW, y + cardH);
      if (sc.id === 'dusk') {
        g.addColorStop(0, 'rgba(44,54,104,0.94)');
        g.addColorStop(0.55, 'rgba(122,72,92,0.9)');
        g.addColorStop(1, 'rgba(196,112,62,0.82)');
      } else if (sc.id === 'storm') {
        g.addColorStop(0, 'rgba(26,46,56,0.94)');
        g.addColorStop(0.6, 'rgba(48,82,88,0.9)');
        g.addColorStop(1, 'rgba(78,132,128,0.78)');
      } else {
        g.addColorStop(0, 'rgba(8,16,42,0.95)');
        g.addColorStop(0.6, 'rgba(16,36,78,0.92)');
        g.addColorStop(1, 'rgba(44,72,128,0.8)');
      }
      ctx.fillStyle = g;
      ctx.fill();
      ctx.lineWidth = focus ? 2.5 : 1;
      ctx.strokeStyle = focus ? m.accent : 'rgba(220,234,252,0.22)';
      ctx.stroke();
      if (focus) {
        ctx.save();
        ctx.shadowColor = m.accent;
        ctx.shadowBlur = 22;
        ctx.strokeStyle = m.accent;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
      // inset scene badge
      this.drawMissionIcon(ctx, cardX + 50, y + 50, m, focus);
      ctx.letterSpacing = '1px';
      this.text(ctx, `SORTIE ${pad2(m.index)} · ${sc.label.toUpperCase()}`, cardX + 96, y + 32, this.font(12, 800), m.accent);
      ctx.letterSpacing = '0px';
      this.text(ctx, m.title.toUpperCase(), cardX + 96, y + 62, this.font(30, 800), WHITE);
      this.text(ctx, m.objective, cardX + 96, y + 84, this.font(13, 500), 'rgba(228,238,250,0.86)');
      this.text(ctx, focus ? 'CLICK TO FLY  ▸' : `PRESS ${m.index}`, cardX + cardW - 18, y + 108, this.font(11, 800), m.accent, 'right');
      // difficulty / fuel dots
      const dots = m.id === 'lantern' ? 1 : m.id === 'storm' ? 3 : 2;
      for (let d = 0; d < 3; d += 1) {
        ctx.beginPath();
        ctx.arc(cardX + cardW - 104 + d * 13, y + 31, 4, 0, Math.PI * 2);
        ctx.fillStyle = d < dots ? m.accent : 'rgba(255,255,255,0.22)';
        ctx.fill();
      }
    });

    // ---- controls card (right) ----
    const cx = 892;
    const cy = 392;
    const cw = 330;
    this.plate(ctx, cx, cy, cw, 264, 14, 'rgba(6,12,24,0.68)', 'rgba(214,230,252,0.2)');
    ctx.letterSpacing = '1.5px';
    this.text(ctx, 'FLIGHT MANUAL', cx + 20, cy + 30, this.font(12, 800), accent);
    ctx.letterSpacing = '0px';
    CONTROLS.forEach((row, i) => {
      const y = cy + 58 + i * 22;
      this.text(ctx, row[0], cx + 20, y, this.font(14, 800), WHITE);
      this.text(ctx, row[1], cx + 106, y, this.font(13, 500), 'rgba(220,232,248,0.82)');
    });
    this.text(ctx, 'Mouse: click cards & buttons · drag the sky to look around', cx + 20, cy + 250, this.font(11, 600), 'rgba(200,216,238,0.72)');

    // footer
    this.text(ctx, 'ORIGINAL ART · PROCEDURAL WORLD · NO ASSETS · NO NETWORK', 1246, 700, this.font(11, 700), 'rgba(220,232,248,0.5)', 'right');
    this.text(ctx, 'Kestrel Courier · v1.0', 62, 700, this.font(11, 700), 'rgba(220,232,248,0.5)');
  }

  drawMissionIcon(ctx, x, y, m, focus) {
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = focus ? 1 : 0.82;
    if (m.icon === 'lantern') {
      // glowing ring with a hanging lantern
      ctx.strokeStyle = m.accent;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(0, 0, 22, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,236,170,0.9)';
      ctx.beginPath();
      ctx.moveTo(0, -10); ctx.lineTo(7, 0); ctx.lineTo(0, 10); ctx.lineTo(-7, 0); ctx.closePath();
      ctx.fill();
    } else if (m.icon === 'storm') {
      // cloud with slanted rain and a beacon glint
      ctx.fillStyle = 'rgba(230,242,244,0.92)';
      ctx.beginPath();
      ctx.arc(-10, -4, 12, 0, Math.PI * 2);
      ctx.arc(4, -8, 15, 0, Math.PI * 2);
      ctx.arc(16, -2, 11, 0, Math.PI * 2);
      ctx.rect(-10, -4, 26, 12);
      ctx.fill();
      ctx.strokeStyle = m.accent;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      for (let i = -1; i <= 1; i += 1) {
        ctx.beginPath();
        ctx.moveTo(i * 12, 12);
        ctx.lineTo(i * 12 - 6, 25);
        ctx.stroke();
      }
    } else {
      // crescent moon over a lighthouse beam
      ctx.fillStyle = '#fff3cf';
      ctx.beginPath();
      ctx.arc(-2, -4, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(18,40,84,1)';
      ctx.beginPath();
      ctx.arc(7, -10, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = m.accent;
      ctx.beginPath();
      ctx.moveTo(16, 16); ctx.lineTo(26, 14); ctx.lineTo(24, 28); ctx.lineTo(16, 28); ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // ------------------------------------------------------------------ pause & result

  drawPause(ctx, game) {
    ctx.fillStyle = 'rgba(4,8,18,0.68)';
    ctx.fillRect(0, 0, 1280, 720);
    const w = 520;
    const h = 440;
    const x = 640 - w / 2;
    const y = 130;
    this.plate(ctx, x, y, w, h, 18, 'rgba(10,18,34,0.94)', 'rgba(214,230,252,0.25)');
    this.text(ctx, 'PAUSED', 640, y + 58, this.font(40, 800), WHITE, 'center');
    this.text(ctx, `${game.mission.title} · ${game.mission.kicker}`, 640, y + 84, this.font(14, 600), game.mission.accent, 'center');
    CONTROLS.slice(0, 7).forEach((row, i) => {
      const yy = y + 122 + i * 25;
      this.text(ctx, row[0], x + 86, yy, this.font(15, 800), WHITE);
      this.text(ctx, row[1], x + 190, yy, this.font(14, 500), 'rgba(220,232,248,0.84)');
    });
    this.button('resume', x + 40, y + h - 94, 200, 54, 'RESUME', 'P / Esc', game.mission.accent, game, true);
    this.button('restart', x + 252, y + h - 94, 104, 54, 'RESTART', 'R', game.mission.accent, game);
    this.button('menu', x + 368, y + h - 94, 112, 54, 'MENU', '', game.mission.accent, game);
  }

  drawResult(ctx, game) {
    const r = game.result;
    if (!r) return;
    const accent = game.mission.accent;
    ctx.fillStyle = 'rgba(4,8,18,0.6)';
    ctx.fillRect(0, 0, 1280, 720);
    const w = 760;
    const h = 500;
    const x = 640 - w / 2;
    const y = 110;
    const appear = ease(clamp(r.age / 0.45, 0, 1));
    ctx.save();
    ctx.globalAlpha = appear;
    ctx.translate(0, (1 - appear) * 18);
    this.plate(ctx, x, y, w, h, 20, 'rgba(8,15,30,0.94)', 'rgba(214,230,252,0.26)');
    // header band
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, w, 76, [20, 20, 0, 0]);
    ctx.fillStyle = r.win ? 'rgba(255,255,255,0.06)' : 'rgba(255,96,80,0.16)';
    ctx.fill();
    ctx.restore();
    this.text(ctx, r.win ? 'SORTIE COMPLETE' : r.headline.toUpperCase(), x + 34, y + 36, this.font(13, 800), r.win ? accent : '#ff8a78');
    this.text(ctx, r.win ? `${game.mission.title.toUpperCase()} · ${game.mission.kicker.toUpperCase()}` : 'KESTREL DOWN — READ THE SKY AND TRY AGAIN', x + 34, y + 60, this.font(22, 800), WHITE);

    if (r.win) {
      // Big rank badge.
      const bx = x + 130;
      const by = y + 186;
      ctx.save();
      const glow = ctx.createRadialGradient(bx, by, 10, bx, by, 118);
      glow.addColorStop(0, r.rank === 'S' ? 'rgba(255,206,120,0.4)' : 'rgba(126,232,154,0.3)');
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(bx - 120, by - 120, 240, 240);
      ctx.restore();
      this.text(ctx, r.rank, bx, by + 52, this.font(164, 800), r.rank === 'S' ? '#ffd166' : WHITE, 'center');
      const rankNote = r.rank === 'S' ? 'S-RANK COURIER' : `${r.rank}-RANK · ${r.note.toUpperCase()}`;
      ctx.letterSpacing = '1.5px';
      this.text(ctx, rankNote, bx, by + 92, this.font(15, 800), accent, 'center');
      ctx.letterSpacing = '0px';
      // stars
      for (let i = 0; i < 5; i += 1) {
        this.drawStar(ctx, bx - 60 + i * 30, by + 122, 11, i < r.stars ? '#ffd166' : 'rgba(255,255,255,0.18)');
      }
      const lines = (r.summary || '').split(' · ');
      if (lines.length >= 2) {
        this.text(ctx, lines[0], bx, by + 162, this.font(13, 600), 'rgba(224,236,250,0.86)', 'center');
        this.text(ctx, lines.slice(1).join(' · '), bx, by + 180, this.font(12, 500), 'rgba(204,220,242,0.72)', 'center');
      } else {
        this.text(ctx, r.summary || '', bx, by + 168, this.font(13, 600), 'rgba(224,236,250,0.86)', 'center');
      }

      // Stats grid.
      const sx = x + 300;
      const statRows = [
        ['FLIGHT TIME', fmtTime(r.stats.elapsed), `${r.stats.elapsed <= game.mission.parTime ? 'within par' : 'over par'}`],
        [game.mission.id === 'storm' ? 'BEACONS' : 'LANTERNS', `${r.stats.ringsPassed} / ${game.mission.rings.length}`, `combo best ×${r.stats.bestCombo}`],
        ['TOUCHDOWN', `${Math.round(r.stats.touchdownFpm)} fpm`, r.stats.touchdownFpm < 240 ? 'feather soft' : r.stats.touchdownFpm < 420 ? 'firm but safe' : 'heavy'],
        ['RUNWAY OFFSET', `${r.stats.centreOffset.toFixed(1)} m`, Math.abs(r.stats.centreOffset) < 6 ? 'nailed the centreline' : 'off centre'],
        ['HULL', `${Math.round(r.stats.hull)}%`, r.stats.hull > 85 ? 'shipshape' : 'patched up'],
        ['FUEL LEFT', `${Math.ceil(r.stats.fuel)} L`, r.stats.fuel < 8 ? ' fumes!' : 'reserve kept'],
      ];
      statRows.forEach((row, i) => {
        const yy = y + 128 + i * 40;
        this.plate(ctx, sx, yy - 24, 424, 34, 8, 'rgba(255,255,255,0.045)', null);
        this.text(ctx, row[0], sx + 12, yy - 2, this.font(12, 700), MUTED);
        this.text(ctx, row[1], sx + 182, yy - 1, this.font(18, 800), WHITE);
        this.text(ctx, row[2], sx + 412, yy - 2, this.font(12, 600), 'rgba(214,228,246,0.7)', 'right');
      });
      this.plate(ctx, sx, y + 334, 424, 40, 8, 'rgba(255,210,120,0.1)', 'rgba(255,210,120,0.4)');
      this.text(ctx, `COURIER SCORE  ${Math.round(r.score * 1000).toLocaleString('en-US')}  ·  RING BONUS ${r.bonus.toLocaleString('en-US')}`, sx + 212, y + 359, this.font(14, 800), '#ffe2a0', 'center');
    } else {
      this.text(ctx, r.reasonText, 640, y + 168, this.font(24, 700), WHITE, 'center');
      this.text(ctx, r.tip, 640, y + 206, this.font(16, 500), 'rgba(224,236,250,0.82)', 'center');
      // A simple flight hint row.
      ['W  throttle', '↑ ↓  pitch', '← →  bank', 'C  camera'].forEach((t, i) => {
        this.plate(ctx, x + 92 + i * 148, y + 240, 136, 40, 8, 'rgba(255,255,255,0.06)', 'rgba(214,230,252,0.18)');
        this.text(ctx, t, x + 160 + i * 148, y + 266, this.font(14, 700), 'rgba(228,238,252,0.9)', 'center');
      });
    }

    // Buttons.
    const by = y + h - 78;
    this.button('restart', x + 34, by, 190, 52, 'FLY AGAIN', 'R', accent, game, true);
    this.button('next', x + 238, by, 220, 52, r.win ? 'NEXT SORTIE' : 'TRY ANOTHER', 'N / 1-3', accent, game);
    this.button('menu', x + 472, by, 254, 52, 'RETURN TO MENU', 'Esc', accent, game);
    ctx.restore();
  }

  drawStar(ctx, x, y, r, fill) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rr = i % 2 === 0 ? r : r * 0.45;
      if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
      else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.restore();
  }
}

void DEG;
void SIM;
void wrapDegrees;
