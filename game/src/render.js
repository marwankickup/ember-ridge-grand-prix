// render.js — everything the player sees. The circuit's static layer
// (grass, kerbs, asphalt, start line, scenery, gantry) is painted once
// per track onto an offscreen canvas; each frame draws that layer under
// the skid marks, dust, cars and the HUD. The HUD is screen-space and
// stays off the road: lap and position top-left, times top-right, the
// speedometer bottom-right, the circuit map bottom-left.

import { CAR_LENGTH, CAR_WIDTH, RACE_LAPS, VIEW_HEIGHT, VIEW_WIDTH } from './config.js';
import { clamp, formatTime, makeRng } from './util.js';

const FONT = 'system-ui, Arial, sans-serif';

// ---------------------------------------------------------------------------
// Static circuit layer
// ---------------------------------------------------------------------------

export function buildStaticLayer(track) {
  const { minX, minY, maxX, maxY } = track.bounds;
  // The layer is padded well past the circuit bounds so the camera can
  // never see past its edge into the void: the padding is plain ground.
  const PAD = 560;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(maxX - minX) + PAD * 2;
  canvas.height = Math.ceil(maxY - minY) + PAD * 2;
  const ctx = canvas.getContext('2d');
  ctx.translate(-(minX - PAD), -(minY - PAD));
  const theme = track.theme;

  // Grass with mown patches.
  ctx.fillStyle = theme.grass;
  ctx.fillRect(minX - PAD, minY - PAD, canvas.width, canvas.height);
  const rng = makeRng(theme.seed + 5);
  for (let i = 0; i < 340; i++) {
    ctx.fillStyle = rng() > 0.5 ? theme.grassDark : theme.grass;
    ctx.globalAlpha = 0.25 + rng() * 0.3;
    const x = minX - PAD + rng() * canvas.width;
    const y = minY - PAD + rng() * canvas.height;
    ctx.beginPath();
    ctx.ellipse(x, y, 40 + rng() * 130, 26 + rng() * 80, rng() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  const tracePath = () => {
    ctx.beginPath();
    track.samples.forEach((s, i) => (i === 0 ? ctx.moveTo(s.x, s.y) : ctx.lineTo(s.x, s.y)));
    ctx.closePath();
  };

  // Dirt apron, kerb band (white, then red dashes over it), asphalt.
  ctx.lineJoin = 'round';
  ctx.strokeStyle = theme.dirt;
  ctx.lineWidth = track.halfWidth * 2 + 52;
  tracePath();
  ctx.stroke();
  ctx.strokeStyle = '#ece7db';
  ctx.lineWidth = track.halfWidth * 2 + 18;
  tracePath();
  ctx.stroke();
  ctx.strokeStyle = theme.kerb;
  ctx.setLineDash([34, 34]);
  tracePath();
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = '#3a3d43';
  ctx.lineWidth = track.halfWidth * 2;
  tracePath();
  ctx.stroke();
  // Worn centre line.
  ctx.strokeStyle = 'rgba(240,240,230,0.28)';
  ctx.lineWidth = 3;
  ctx.setLineDash([20, 30]);
  tracePath();
  ctx.stroke();
  ctx.setLineDash([]);

  drawStartLine(ctx, track);
  for (const item of track.scenery) drawSceneryItem(ctx, item, theme);
  drawGantry(ctx, track);
  return canvas;
}

function drawStartLine(ctx, track) {
  const s = track.samples[0];
  const nx = -s.ty;
  const ny = s.tx;
  const cols = 10;
  const rows = 2;
  const cellW = (track.halfWidth * 2) / cols;
  const cellL = 11;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#f4f1e8' : '#17181c';
      const cx = s.x + nx * (-track.halfWidth + c * cellW) + s.tx * (r - 1) * cellL;
      const cy = s.y + ny * (-track.halfWidth + c * cellW) + s.ty * (r - 1) * cellL;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.atan2(s.ty, s.tx));
      ctx.fillRect(0, 0, cellL, cellW);
      ctx.restore();
    }
  }
}

function drawGantry(ctx, track) {
  const s = track.samples[6];
  const nx = -s.ty;
  const ny = s.tx;
  const reach = track.halfWidth + 16;
  ctx.fillStyle = '#22242a';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(s.x + nx * reach * side, s.y + ny * reach * side, 7, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(Math.atan2(s.ty, s.tx));
  ctx.fillStyle = '#22242a';
  ctx.fillRect(-8, -reach, 16, reach * 2);
  ctx.fillStyle = '#ffd23e';
  ctx.font = `800 25px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.save();
  ctx.rotate(Math.PI / 2);
  ctx.fillText(track.short, 0, 0);
  ctx.restore();
  ctx.restore();
}

function drawSceneryItem(ctx, item, theme) {
  ctx.save();
  ctx.translate(item.x, item.y);
  ctx.rotate(item.rot);
  const s = item.size;
  if (item.kind === 'pine') {
    ctx.fillStyle = '#5a4632';
    ctx.fillRect(-2.5 * s, 0, 5 * s, 9 * s);
    ctx.fillStyle = '#2e5d33';
    for (let i = 0; i < 3; i++) {
      const w = (26 - i * 6) * s;
      const y = (2 - i * 9) * s;
      ctx.beginPath();
      ctx.moveTo(0, y - 12 * s);
      ctx.lineTo(-w / 2, y + 4 * s);
      ctx.lineTo(w / 2, y + 4 * s);
      ctx.closePath();
      ctx.fill();
    }
  } else if (item.kind === 'rock') {
    ctx.fillStyle = '#8d8578';
    ctx.beginPath();
    ctx.moveTo(-14 * s, 6 * s);
    ctx.lineTo(-6 * s, -9 * s);
    ctx.lineTo(5 * s, -12 * s);
    ctx.lineTo(15 * s, 2 * s);
    ctx.lineTo(9 * s, 8 * s);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.beginPath();
    ctx.moveTo(-6 * s, -9 * s);
    ctx.lineTo(5 * s, -12 * s);
    ctx.lineTo(9 * s, 8 * s);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fill();
  } else if (item.kind === 'cactus') {
    ctx.fillStyle = '#3f7d44';
    ctx.beginPath();
    ctx.roundRect(-5 * s, -18 * s, 10 * s, 36 * s, 5 * s);
    ctx.roundRect(-14 * s, -8 * s, 7 * s, 16 * s, 3.5 * s);
    ctx.roundRect(7 * s, -12 * s, 7 * s, 18 * s, 3.5 * s);
    ctx.fill();
  } else {
    // A stack of three tyres, seen from above: dark rubber rings with
    // one painted ring in the circuit's kerb colour on top.
    for (let i = 0; i < 3; i++) {
      const r = (11 - i * 1.6) * s;
      const oy = (i - 1) * 6.5 * s;
      ctx.fillStyle = i === 2 ? theme.kerb : '#2a2b30';
      ctx.beginPath();
      ctx.arc(0, oy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#101114';
      ctx.beginPath();
      ctx.arc(0, oy, r * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Effects: skid marks and dust, owned by the renderer, fed by main.js.
// ---------------------------------------------------------------------------

export class Effects {
  constructor() {
    this.skids = [];
    this.particles = [];
  }

  addSkid(x1, y1, x2, y2) {
    this.skids.push({ x1, y1, x2, y2, alpha: 0.5 });
    if (this.skids.length > 1100) this.skids.splice(0, this.skids.length - 1100);
  }

  puff(x, y, vx, vy, colour) {
    this.particles.push({
      x, y,
      vx: vx + (Math.random() - 0.5) * 30,
      vy: vy + (Math.random() - 0.5) * 30,
      life: 0,
      maxLife: 0.55 + Math.random() * 0.5,
      size: 5 + Math.random() * 9,
      colour,
    });
    if (this.particles.length > 420) this.particles.splice(0, this.particles.length - 420);
  }

  update(dt) {
    for (const s of this.skids) s.alpha = Math.max(0.14, s.alpha - dt * 0.008);
    for (const p of this.particles) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.92;
      p.vy *= 0.92;
    }
    this.particles = this.particles.filter((p) => p.life < p.maxLife);
  }

  drawUnderCars(ctx) {
    ctx.lineCap = 'round';
    for (const s of this.skids) {
      ctx.strokeStyle = `rgba(20,20,22,${s.alpha})`;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();
    }
  }

  drawOverCars(ctx) {
    for (const p of this.particles) {
      const t = p.life / p.maxLife;
      ctx.fillStyle = p.colour;
      ctx.globalAlpha = 0.34 * (1 - t);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.6 + t), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------------------
// Cars
// ---------------------------------------------------------------------------

export function drawCar(ctx, car, isPlayer, time) {
  const d = car.driver;
  ctx.save();
  ctx.translate(car.x, car.y);
  // Soft shadow, offset against the light.
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.ellipse(3, 5, CAR_LENGTH * 0.58, CAR_WIDTH * 0.62, car.angle, 0, Math.PI * 2);
  ctx.fill();
  ctx.rotate(car.angle);

  // Boost flames.
  if (car.boosting) {
    ctx.fillStyle = '#ffb703';
    ctx.beginPath();
    ctx.moveTo(-CAR_LENGTH / 2, -5);
    ctx.lineTo(-CAR_LENGTH / 2 - 16 - Math.random() * 10, 0);
    ctx.lineTo(-CAR_LENGTH / 2, 5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#fb8500';
    ctx.beginPath();
    ctx.moveTo(-CAR_LENGTH / 2, -3);
    ctx.lineTo(-CAR_LENGTH / 2 - 10 - Math.random() * 6, 0);
    ctx.lineTo(-CAR_LENGTH / 2, 3);
    ctx.closePath();
    ctx.fill();
  }

  // Wheels; the front pair turns with the steering.
  ctx.fillStyle = '#141519';
  const wx = CAR_LENGTH * 0.31;
  const wy = CAR_WIDTH * 0.52;
  for (const [x, y, front] of [[wx, -wy, 1], [wx, wy, 1], [-wx, -wy, 0], [-wx, wy, 0]]) {
    ctx.save();
    ctx.translate(x, y);
    if (front) ctx.rotate(car.steerVisual);
    ctx.fillRect(-6, -3.4, 12, 6.8);
    ctx.restore();
  }

  // Body by silhouette.
  ctx.fillStyle = d.body;
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 1.5;
  const L = CAR_LENGTH / 2;
  const W = CAR_WIDTH / 2;
  ctx.beginPath();
  if (d.shape === 'wedge') {
    ctx.moveTo(L, 0);
    ctx.lineTo(L * 0.2, -W);
    ctx.lineTo(-L, -W * 0.92);
    ctx.lineTo(-L, W * 0.92);
    ctx.lineTo(L * 0.2, W);
  } else if (d.shape === 'hatch') {
    ctx.roundRect(-L, -W, CAR_LENGTH, CAR_WIDTH, 8);
  } else if (d.shape === 'coupe') {
    ctx.moveTo(L, -W * 0.4);
    ctx.quadraticCurveTo(L * 1.02, 0, L, W * 0.4);
    ctx.lineTo(L * 0.1, W);
    ctx.lineTo(-L, W * 0.8);
    ctx.lineTo(-L, -W * 0.8);
    ctx.lineTo(L * 0.1, -W);
  } else {
    ctx.roundRect(-L, -W, CAR_LENGTH, CAR_WIDTH, 10);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Cabin / cockpit and trim stripe.
  ctx.fillStyle = 'rgba(16,20,28,0.88)';
  if (d.shape === 'roadster') {
    ctx.beginPath();
    ctx.ellipse(-L * 0.08, 0, L * 0.42, W * 0.58, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = d.trim;
    ctx.beginPath();
    ctx.arc(-L * 0.3, -W * 0.3, 3.4, 0, Math.PI * 2);
    ctx.arc(-L * 0.3, W * 0.3, 3.4, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const cabinW = d.shape === 'hatch' ? L * 1.05 : L * 0.8;
    ctx.beginPath();
    ctx.roundRect(-L * 0.18 - cabinW / 2, -W * 0.66, cabinW, W * 1.32, 5);
    ctx.fill();
    ctx.fillStyle = d.trim;
    ctx.fillRect(-L, -2.2, CAR_LENGTH, 4.4);
  }
  // Spoiler on the wedge, headlights on everything.
  if (d.shape === 'wedge') {
    ctx.fillStyle = d.trim;
    ctx.fillRect(-L - 2, -W, 4.5, CAR_WIDTH);
  }
  ctx.fillStyle = '#fff6c9';
  ctx.beginPath();
  ctx.arc(L - 2.5, -W * 0.55, 2.3, 0, Math.PI * 2);
  ctx.arc(L - 2.5, W * 0.55, 2.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // A bobbing chevron marks the player's car in a crowd.
  if (isPlayer) {
    const bob = Math.sin(time * 5) * 3;
    ctx.fillStyle = '#ffd23e';
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.moveTo(car.x, car.y - 40 + bob);
    ctx.lineTo(car.x - 9, car.y - 52 + bob);
    ctx.lineTo(car.x + 9, car.y - 52 + bob);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}

// ---------------------------------------------------------------------------
// HUD and screens
// ---------------------------------------------------------------------------

function panel(ctx, x, y, w, h) {
  ctx.fillStyle = 'rgba(12,14,18,0.62)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10);
  ctx.fill();
}

export function drawHud(ctx, race, ui) {
  const player = race.player;
  ctx.textBaseline = 'alphabetic';

  // Lap and position, top-left.
  panel(ctx, 16, 16, 168, 92);
  ctx.fillStyle = '#f5f2e8';
  ctx.font = `800 30px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.fillText(`LAP ${race.currentLap(player)}/${RACE_LAPS}`, 30, 54);
  ctx.font = `800 24px ${FONT}`;
  ctx.fillStyle = '#ffd23e';
  const pos = race.playerPosition();
  ctx.fillText(`POS ${pos}/4`, 30, 90);
  if (race.state === 'running' && race.lapsDone(player) === RACE_LAPS - 1) {
    ctx.fillStyle = '#ff5d3b';
    ctx.font = `800 19px ${FONT}`;
    ctx.fillText('FINAL LAP', 30, 116);
  }

  // Times, top-right.
  panel(ctx, VIEW_WIDTH - 252, 16, 236, 92);
  ctx.fillStyle = '#f5f2e8';
  ctx.font = `700 19px ${FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText(`TIME  ${formatTime(race.time)}`, VIEW_WIDTH - 30, 46);
  const times = race.lapTimes.get(player);
  const last = times.length ? times[times.length - 1] : Infinity;
  const best = race.bestLap(player);
  ctx.fillText(`LAST  ${formatTime(last)}`, VIEW_WIDTH - 30, 72);
  ctx.fillText(`BEST  ${formatTime(best)}`, VIEW_WIDTH - 30, 98);

  // Speedometer and boost, bottom-right.
  panel(ctx, VIEW_WIDTH - 216, VIEW_HEIGHT - 128, 200, 112);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 52px ${FONT}`;
  ctx.fillText(`${Math.round(player.speedKmh)}`, VIEW_WIDTH - 66, VIEW_HEIGHT - 66);
  ctx.font = `700 16px ${FONT}`;
  ctx.fillStyle = '#cfd4da';
  ctx.fillText('km/h', VIEW_WIDTH - 26, VIEW_HEIGHT - 66);
  // Boost meter.
  ctx.textAlign = 'left';
  ctx.font = `700 12px ${FONT}`;
  ctx.fillStyle = '#cfd4da';
  ctx.fillText('BOOST', VIEW_WIDTH - 200, VIEW_HEIGHT - 44);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(VIEW_WIDTH - 200, VIEW_HEIGHT - 38, 168, 10);
  ctx.fillStyle = player.boostMeter > 0.98 ? '#ffd23e' : '#fb8500';
  ctx.fillRect(VIEW_WIDTH - 200, VIEW_HEIGHT - 38, 168 * clamp(player.boostMeter, 0, 1), 10);

  drawMinimap(ctx, race);

  // Centre banners.
  ctx.textAlign = 'center';
  if (race.state === 'countdown') drawCountdownLights(ctx, race.lightsShown);
  if (ui.goFlash > 0) {
    ctx.globalAlpha = clamp(ui.goFlash, 0, 1);
    ctx.fillStyle = '#37d67a';
    ctx.font = `900 84px ${FONT}`;
    ctx.fillText('GO!', VIEW_WIDTH / 2, 190);
    ctx.globalAlpha = 1;
  }
  if (race.wrongWayT > 0.6 && race.state === 'running') {
    ctx.fillStyle = '#ff3b30';
    ctx.font = `900 44px ${FONT}`;
    ctx.fillText('WRONG WAY!', VIEW_WIDTH / 2, 190);
  } else if (player.drifting && race.state === 'running') {
    ctx.fillStyle = '#ffd23e';
    ctx.font = `900 30px ${FONT}`;
    ctx.fillText('DRIFT!', VIEW_WIDTH / 2, VIEW_HEIGHT - 150);
  }
  if (ui.lapFlash > 0) {
    ctx.globalAlpha = clamp(ui.lapFlash, 0, 1);
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 40px ${FONT}`;
    ctx.fillText(ui.lapFlashText, VIEW_WIDTH / 2, 150);
    ctx.globalAlpha = 1;
  }
}

function drawCountdownLights(ctx, lit) {
  const cx = VIEW_WIDTH / 2;
  const cy = 120;
  panel(ctx, cx - 120, cy - 44, 240, 88);
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc(cx - 62 + i * 62, cy, 24, 0, Math.PI * 2);
    ctx.fillStyle = lit > i ? '#ff3b30' : 'rgba(255,255,255,0.14)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.stroke();
  }
}

function drawMinimap(ctx, race) {
  const track = race.track;
  const w = 232;
  const h = 168;
  const x = 16;
  const y = VIEW_HEIGHT - h - 16;
  panel(ctx, x, y, w, h);
  const { minX, minY, maxX, maxY } = track.bounds;
  const sx = (w - 24) / (maxX - minX);
  const sy = (h - 24) / (maxY - minY);
  const scale = Math.min(sx, sy);
  const ox = x + (w - (maxX - minX) * scale) / 2;
  const oy = y + (h - (maxY - minY) * scale) / 2;
  ctx.strokeStyle = 'rgba(245,242,232,0.85)';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  track.samples.forEach((s, i) => {
    const px = ox + (s.x - minX) * scale;
    const py = oy + (s.y - minY) * scale;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.stroke();
  for (const car of race.cars) {
    const px = ox + (car.x - minX) * scale;
    const py = oy + (car.y - minY) * scale;
    ctx.beginPath();
    ctx.arc(px, py, car === race.player ? 4.6 : 3.6, 0, Math.PI * 2);
    ctx.fillStyle = car.driver.body;
    ctx.fill();
    if (car === race.player) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
  }
}

// ---------------------------------------------------------------------------
// Menu and results
// ---------------------------------------------------------------------------

export function menuCardRects() {
  return [
    { x: 150, y: 300, w: 460, h: 250 },
    { x: 670, y: 300, w: 460, h: 250 },
  ];
}

export function drawMenu(ctx, tracks, selected, time) {
  const grad = ctx.createLinearGradient(0, 0, 0, VIEW_HEIGHT);
  grad.addColorStop(0, '#1c2340');
  grad.addColorStop(0.55, '#3a2b4d');
  grad.addColorStop(1, '#7a3b2e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
  // Ember specks drifting up.
  const rng = makeRng(42);
  ctx.fillStyle = 'rgba(255,170,60,0.5)';
  for (let i = 0; i < 46; i++) {
    const px = rng() * VIEW_WIDTH;
    const py = (rng() * VIEW_HEIGHT - time * (12 + rng() * 22)) % VIEW_HEIGHT;
    ctx.beginPath();
    ctx.arc(px, py < 0 ? py + VIEW_HEIGHT : py, 1.6 + rng() * 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd23e';
  ctx.font = `900 74px ${FONT}`;
  ctx.fillText('EMBER RIDGE', VIEW_WIDTH / 2, 138);
  ctx.fillStyle = '#f5f2e8';
  ctx.font = `900 54px ${FONT}`;
  ctx.fillText('GRAND PRIX', VIEW_WIDTH / 2, 198);
  ctx.font = `600 21px ${FONT}`;
  ctx.fillStyle = '#d8d2c4';
  ctx.fillText('Three laps. Three rivals. One hairpin with your name on it.', VIEW_WIDTH / 2, 244);

  const rects = menuCardRects();
  tracks.forEach((track, i) => {
    const r = rects[i];
    const active = i === selected;
    ctx.fillStyle = active ? 'rgba(255,210,62,0.16)' : 'rgba(10,12,16,0.55)';
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, 14);
    ctx.fill();
    ctx.strokeStyle = active ? '#ffd23e' : 'rgba(255,255,255,0.25)';
    ctx.lineWidth = active ? 3.4 : 1.6;
    ctx.stroke();
    drawTrackOutline(ctx, track, r.x + 30, r.y + 22, r.w - 60, 140);
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 27px ${FONT}`;
    ctx.fillText(track.name, r.x + r.w / 2, r.y + 196);
    ctx.fillStyle = '#cfd4da';
    ctx.font = `600 17px ${FONT}`;
    ctx.fillText(`press ${i + 1} or click — ${Math.round(track.length)} m of road`, r.x + r.w / 2, r.y + 224);
  });

  ctx.fillStyle = '#f5f2e8';
  ctx.font = `600 19px ${FONT}`;
  ctx.fillText('Drive: WASD or arrows · Handbrake: SPACE (drift to charge boost) · Boost: SHIFT · Reset car: R', VIEW_WIDTH / 2, 606);
  if (Math.sin(time * 3.2) > -0.25) {
    ctx.fillStyle = '#ffd23e';
    ctx.font = `800 25px ${FONT}`;
    ctx.fillText('PRESS ENTER TO RACE', VIEW_WIDTH / 2, 668);
  }
}

function drawTrackOutline(ctx, track, x, y, w, h) {
  const { minX, minY, maxX, maxY } = track.bounds;
  const scale = Math.min(w / (maxX - minX), h / (maxY - minY));
  const ox = x + (w - (maxX - minX) * scale) / 2;
  const oy = y + (h - (maxY - minY) * scale) / 2;
  ctx.strokeStyle = '#f5f2e8';
  ctx.lineWidth = 5;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  track.samples.forEach((s, i) => {
    const px = ox + (s.x - minX) * scale;
    const py = oy + (s.y - minY) * scale;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.stroke();
  const s0 = track.samples[0];
  ctx.fillStyle = '#37d67a';
  ctx.beginPath();
  ctx.arc(ox + (s0.x - minX) * scale, oy + (s0.y - minY) * scale, 5, 0, Math.PI * 2);
  ctx.fill();
}

export function drawResults(ctx, race) {
  ctx.fillStyle = 'rgba(8,10,14,0.66)';
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
  const w = 640;
  const h = 430;
  const x = (VIEW_WIDTH - w) / 2;
  const y = (VIEW_HEIGHT - h) / 2 - 20;
  ctx.fillStyle = 'rgba(16,19,26,0.95)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 16);
  ctx.fill();
  ctx.strokeStyle = '#ffd23e';
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.textAlign = 'center';
  const pos = race.playerPosition();
  ctx.fillStyle = '#ffd23e';
  ctx.font = `900 46px ${FONT}`;
  ctx.fillText(`FINISH — P${pos}`, VIEW_WIDTH / 2, y + 66);
  ctx.fillStyle = '#d8d2c4';
  ctx.font = `600 18px ${FONT}`;
  ctx.fillText(`${race.track.name} · ${RACE_LAPS} laps`, VIEW_WIDTH / 2, y + 96);

  const order = race.standings();
  ctx.textAlign = 'left';
  order.forEach((car, i) => {
    const ry = y + 138 + i * 56;
    if (car === race.player) {
      ctx.fillStyle = 'rgba(255,210,62,0.14)';
      ctx.fillRect(x + 18, ry - 30, w - 36, 46);
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 23px ${FONT}`;
    ctx.fillText(`${i + 1}`, x + 40, ry);
    ctx.fillStyle = car.driver.body;
    ctx.fillRect(x + 74, ry - 19, 26, 14);
    ctx.fillStyle = '#f5f2e8';
    ctx.fillText(car.driver.name, x + 116, ry);
    ctx.font = `600 19px ${FONT}`;
    ctx.fillStyle = '#cfd4da';
    const total = race.finishTime.get(car);
    let label;
    if (total !== undefined) {
      label = formatTime(total);
    } else {
      const behind = (race.playerProgress - race.progress.get(car)) * race.track.spacing;
      label = behind >= race.track.length * 0.92
        ? `+${Math.max(1, Math.round(behind / race.track.length))} LAP`
        : `+${Math.max(0, Math.round(behind))} m`;
    }
    ctx.textAlign = 'right';
    ctx.fillText(label, x + w - 170, ry);
    ctx.fillText(`best ${formatTime(race.bestLap(car))}`, x + w - 34, ry);
    ctx.textAlign = 'left';
  });

  ctx.textAlign = 'center';
  ctx.fillStyle = '#f5f2e8';
  ctx.font = `700 20px ${FONT}`;
  ctx.fillText('ENTER — race again · M — change circuit', VIEW_WIDTH / 2, y + h - 24);
}
