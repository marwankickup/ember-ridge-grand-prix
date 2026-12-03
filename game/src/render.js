// render.js — everything the player sees in Ember Ridge Grand Prix.
//
// The circuit's static layer is painted once per track onto an
// offscreen canvas: textured ground, a dirt apron, kerbs, asphalt with
// a worn racing surface, the start gantry and grandstand, tyre walls
// on the fast corners and all the scattered scenery. Each frame draws
// that layer under the skid marks, the cars and the particle effects,
// then the screen-space HUD on top: lap/position and a live timing
// tower top-left, race times top-right, the circuit map bottom-left
// and the speed/boost cluster bottom-right.

import { CAR_LENGTH, CAR_WIDTH, KMH_PER_PIXEL, PHYSICS, RACE_LAPS, VIEW_HEIGHT, VIEW_WIDTH } from './config.js';
import { TAU, clamp, formatTime, lerp, makeRng } from './util.js';

const FONT = 'system-ui, Arial, sans-serif';

// Times that do not exist yet (no lap set, no finish) read as dashes.
function fmt(seconds) {
  return seconds == null || !Number.isFinite(seconds) ? '--:--.---' : formatTime(seconds);
}

// Lighten (positive amount) or darken a #rrggbb colour.
function shade(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const f = v => clamp(v + amount, 0, 255);
  const r = f((n >> 16) & 255), g = f((n >> 8) & 255), b = f(n & 255);
  return `rgb(${r},${g},${b})`;
}

// Rounded-rectangle path; callers fill/stroke it themselves.
function rr(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

// Trace the closed centreline loop as the current path.
function traceRoad(ctx, samples) {
  ctx.beginPath();
  ctx.moveTo(samples[0].x, samples[0].y);
  for (let i = 1; i < samples.length; i++) ctx.lineTo(samples[i].x, samples[i].y);
  ctx.closePath();
}

function strokeRoad(ctx, samples, width, style) {
  traceRoad(ctx, samples);
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
}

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
  const hw = track.halfWidth;
  const rng = makeRng(theme.seed * 7 + 13);
  const W = maxX - minX + PAD * 2;
  const H = maxY - minY + PAD * 2;
  const ox = minX - PAD;
  const oy = minY - PAD;

  // --- Ground: base, mow checker, soft blotches, fine speckle --------
  ctx.fillStyle = theme.grass;
  ctx.fillRect(ox, oy, W, H);

  // Mown checkerboard, alternating light and dark squares.
  const cell = 176;
  for (let gy = 0; gy * cell < H; gy++) {
    for (let gx = 0; gx * cell < W; gx++) {
      if ((gx + gy) % 2 === 0) continue;
      ctx.fillStyle = 'rgba(255,255,255,0.045)';
      ctx.fillRect(ox + gx * cell, oy + gy * cell, cell, cell);
    }
  }
  // Large soft patches of the darker tone for a lived-in field.
  for (let i = 0; i < 110; i++) {
    const x = ox + rng() * W;
    const y = oy + rng() * H;
    const r = 90 + rng() * 300;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, theme.grassDark + '');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.globalAlpha = 1;
  // Fine grain so flat colour never reads as flat.
  for (let i = 0; i < 2600; i++) {
    const x = ox + rng() * W;
    const y = oy + rng() * H;
    ctx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(x, y, 2.4, 2.4);
  }

  // --- Dirt apron, kerbs, asphalt ------------------------------------
  strokeRoad(ctx, track.samples, hw * 2 + 58, theme.dirt);
  strokeRoad(ctx, track.samples, hw * 2 + 40, shade(theme.dirt.startsWith('#') ? theme.dirt : '#8a6b46', -14));
  // Kerbs: a pale base, then alternating blocks of the kerb colour.
  // The dash must use butt caps — with round caps each block grows by
  // half the (very wide) line width at both ends and the blocks merge
  // into a solid band.
  strokeRoad(ctx, track.samples, hw * 2 + 18, '#efe9dc');
  ctx.save();
  ctx.setLineDash([48, 48]);
  ctx.lineCap = 'butt';
  strokeRoad(ctx, track.samples, hw * 2 + 18, theme.kerb);
  ctx.restore();
  // Asphalt with a slightly polished centre where the racing line runs.
  strokeRoad(ctx, track.samples, hw * 2, '#33373e');
  strokeRoad(ctx, track.samples, hw * 1.15, 'rgba(255,255,255,0.045)');
  // Asphalt grain, clipped to the road surface.
  ctx.save();
  traceRoad(ctx, track.samples);
  ctx.lineWidth = hw * 2;
  ctx.strokeStyle = '#000';
  ctx.clip();
  for (let i = 0; i < 1500; i++) {
    const s = track.samples[Math.floor(rng() * track.count)];
    const x = s.x + (rng() - 0.5) * hw * 1.8;
    const y = s.y + (rng() - 0.5) * hw * 1.8;
    ctx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.09)';
    ctx.fillRect(x, y, 2.2, 2.2);
  }
  ctx.restore();
  // Dashed centre line.
  ctx.save();
  ctx.setLineDash([36, 42]);
  strokeRoad(ctx, track.samples, 5, 'rgba(255,255,255,0.30)');
  ctx.restore();

  paintStartLine(ctx, track);
  paintCornerTyres(ctx, track, rng);
  paintGantry(ctx, track);
  const standSpot = findGrandstandSpot(track);
  paintGrandstand(ctx, track, standSpot);
  paintFloodlights(ctx, track);
  paintScenery(ctx, track, rng, standSpot);
  return canvas;
}

// The chequered start band, plus the circuit name painted on the road.
function paintStartLine(ctx, track) {
  const hw = track.halfWidth;
  const p = track.samples[0];
  const ang = Math.atan2(p.ty, p.tx);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(ang);
  const cols = 8;
  const cw = (hw * 2) / cols;
  for (let row = 0; row < 2; row++) {
    for (let c = 0; c < cols; c++) {
      ctx.fillStyle = (c + row) % 2 === 0 ? '#15161a' : '#f2efe8';
      ctx.fillRect(-5 + row * 10, -hw + c * cw, 10, cw);
    }
  }
  ctx.restore();

  // Name on the tarmac just past the line, worn and pale.
  const q = track.pointAt(11);
  ctx.save();
  ctx.translate(q.x, q.y);
  ctx.rotate(Math.atan2(q.ty, q.tx));
  ctx.font = `900 52px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255,255,255,0.17)';
  ctx.fillText(track.theme.short, 0, 0);
  ctx.restore();
}

// A single tyre of a tyre wall: dark rubber with a painted centre.
function paintTyre(ctx, x, y, r, colour) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fillStyle = '#22242a';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r * 0.45, 0, TAU);
  ctx.fillStyle = colour;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x - r * 0.3, y - r * 0.3, r * 0.22, 0, TAU);
  ctx.fillStyle = 'rgba(255,255,255,0.20)';
  ctx.fill();
}

// Tyre walls stacked on the outside of the quick corners, where a car
// that gets it wrong would end up. Curvature is read off the sample
// tangents; every placement is checked against the whole circuit so a
// wall never lands on another part of the road.
function paintCornerTyres(ctx, track, rng) {
  const hw = track.halfWidth;
  let placed = 0;
  for (let i = 4; i < track.count && placed < 170; i += 2) {
    const a = track.pointAt(i - 4);
    const b = track.pointAt(i + 4);
    const bend = Math.atan2(b.ty, b.tx) - Math.atan2(a.ty, a.tx);
    const wrapped = Math.atan2(Math.sin(bend), Math.cos(bend));
    if (Math.abs(wrapped) < 0.14) continue;
    // Outside of the bend is opposite the turn centre.
    const side = -Math.sign(wrapped);
    for (let j = -1; j <= 1 && placed < 170; j++) {
      const q = track.pointAt(i + j * 2);
      const x = q.x + (-q.ty * side) * (hw + 27);
      const y = q.y + (q.tx * side) * (hw + 27);
      if (track.nearest(x, y, i).dist < hw + 8) continue;
      paintTyre(ctx, x, y, 10.5, track.theme.kerb);
      placed++;
    }
  }
}

// A banner gantry straddling the start line.
function paintGantry(ctx, track) {
  const hw = track.halfWidth;
  const p = track.samples[0];
  const ang = Math.atan2(p.ty, p.tx);
  const nx = -p.ty;
  const ny = p.tx;
  ctx.save();
  // Posts just off each kerb.
  for (const s of [-1, 1]) {
    const x = p.x + nx * (hw + 13) * s;
    const y = p.y + ny * (hw + 13) * s;
    ctx.beginPath();
    ctx.arc(x, y, 8, 0, TAU);
    ctx.fillStyle = '#2b2e35';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, 3.4, 0, TAU);
    ctx.fillStyle = '#c8ccd4';
    ctx.fill();
  }
  // The beam and its banner, square across the road.
  ctx.translate(p.x, p.y);
  ctx.rotate(ang);
  ctx.fillStyle = '#2b2e35';
  ctx.fillRect(-4, -hw - 13, 8, (hw + 13) * 2);
  const bw = Math.min(hw * 1.5, 230);
  rr(ctx, -16, -bw / 2, 32, bw, 6);
  ctx.fillStyle = '#171a26';
  ctx.fill();
  ctx.strokeStyle = '#ffd23e';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.save();
  ctx.rotate(Math.PI / 2);
  ctx.font = `900 21px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffd23e';
  ctx.fillText(track.theme.short, 0, 1);
  ctx.restore();
  ctx.restore();
}

// One grandstand on a straight in the first half of the lap, on
// whichever side has room: stepped rows of crowd dots under a roof,
// with a hoarding along the front. A straight matters — on a bend the
// road curves into the stand's footprint even when its centre clears.
function findGrandstandSpot(track) {
  const hw = track.halfWidth;
  // Score every candidate spot in the first 60% of the lap by how
  // straight the road is there, and keep the best one that has room.
  let spot = null;
  let bestBend = Infinity;
  for (let f = 0.02; f < 0.60; f += 0.01) {
    const idx = Math.floor(track.count * f);
    const a = track.pointAt(idx - 26);
    const b = track.pointAt(idx + 26);
    const dh = Math.atan2(b.ty, b.tx) - Math.atan2(a.ty, a.tx);
    const bend = Math.abs(Math.atan2(Math.sin(dh), Math.cos(dh)));
    if (bend >= bestBend) continue;
    const p = track.pointAt(idx);
    const nx = -p.ty;
    const ny = p.tx;
    for (const s of [1, -1]) {
      const x = p.x + nx * (hw + 138) * s;
      const y = p.y + ny * (hw + 138) * s;
      // Centre and both ends of the footprint must clear the road.
      const ends = [-125, 0, 125].every(along => {
        const px = p.x + p.tx * along + nx * (hw + 138) * s;
        const py = p.y + p.ty * along + ny * (hw + 138) * s;
        return track.nearest(px, py, idx).dist > hw + 78;
      });
      if (ends && track.nearest(x, y, idx).dist > hw + 84) {
        spot = { x, y, s, ang: Math.atan2(p.ty, p.tx) };
        bestBend = bend;
        break;
      }
    }
  }
  return spot;
}

function paintGrandstand(ctx, track, spot) {
  if (!spot) return;
  const crowd = makeRng(track.theme.seed * 3 + 31);
  ctx.save();
  ctx.translate(spot.x, spot.y);
  ctx.rotate(spot.ang + (spot.s > 0 ? 0 : Math.PI));
  // Shadow, base and stepped rows.
  rr(ctx, -148, -34, 296, 108, 8);
  ctx.fillStyle = 'rgba(0,0,0,0.20)';
  ctx.fill();
  rr(ctx, -150, -52, 300, 108, 8);
  ctx.fillStyle = '#3a3f4a';
  ctx.fill();
  const rowColours = ['#ffd23e', '#e8ecf2', '#e33e2b', '#7fb2ff', '#ffb3ec', '#9ccc1c'];
  for (let row = 0; row < 6; row++) {
    const y = 26 - row * 13;
    ctx.fillStyle = row % 2 ? '#454b58' : '#4d5462';
    ctx.fillRect(-140, y - 6, 280, 11);
    for (let x = -132; x <= 132; x += 11) {
      if (crowd() < 0.24) continue;
      ctx.beginPath();
      ctx.arc(x + crowd() * 4, y - 1, 3.1, 0, TAU);
      ctx.fillStyle = rowColours[Math.floor(crowd() * rowColours.length)];
      ctx.fill();
    }
  }
  // Roof on slim posts.
  ctx.fillStyle = '#22242c';
  ctx.fillRect(-156, -66, 312, 16);
  ctx.fillStyle = track.theme.kerb;
  ctx.fillRect(-156, -52, 312, 4);
  // Front hoarding with the circuit name.
  rr(ctx, -150, 44, 300, 30, 5);
  ctx.fillStyle = '#14161d';
  ctx.fill();
  ctx.font = `900 19px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f2efe8';
  ctx.fillText(`${track.theme.short} · GRAND PRIX`, 0, 60);
  ctx.restore();
}

// Floodlight pylons dotted around the lap: a glowing halo, a base and
// a cross of lamp heads, all read from directly overhead.
function paintFloodlights(ctx, track) {
  const hw = track.halfWidth;
  for (let k = 0; k < 6; k++) {
    const idx = Math.floor((track.count * (k + 0.5)) / 6);
    const p = track.pointAt(idx);
    const side = k % 2 === 0 ? 1 : -1;
    const x = p.x + -p.ty * (hw + 62) * side;
    const y = p.y + p.tx * (hw + 62) * side;
    if (track.nearest(x, y, idx).dist < hw + 30) continue;
    const g = ctx.createRadialGradient(x, y, 4, x, y, 95);
    g.addColorStop(0, 'rgba(255,246,200,0.20)');
    g.addColorStop(1, 'rgba(255,246,200,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - 95, y - 95, 190, 190);
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, TAU);
    ctx.fillStyle = '#2b2e35';
    ctx.fill();
    ctx.fillStyle = '#ffeeb0';
    for (const [dx, dy] of [[-5, -5], [5, -5], [-5, 5], [5, 5]]) {
      ctx.beginPath();
      ctx.arc(x + dx, y + dy, 2.4, 0, TAU);
      ctx.fill();
    }
  }
}

// The scattered scenery the track was seeded with, drawn rich: pines
// with layered canopies, faceted rocks, painted tyre stacks and cacti,
// each with a soft shadow. A second, lighter scatter of bushes and
// flower dots dresses the ground near the road.
function paintScenery(ctx, track, rng, standSpot) {
  const hw = track.halfWidth;
  // True when a point falls inside the grandstand's footprint, so no
  // tree or rock ends up sitting on the crowd.
  const inStand = (x, y) => {
    if (!standSpot) return false;
    const rot = standSpot.ang + (standSpot.s > 0 ? 0 : Math.PI);
    const dx = x - standSpot.x;
    const dy = y - standSpot.y;
    const lx = dx * Math.cos(-rot) - dy * Math.sin(-rot);
    const ly = dx * Math.sin(-rot) + dy * Math.cos(-rot);
    return Math.abs(lx) < 180 && ly > -90 && ly < 100;
  };
  for (const item of track.scenery) {
    if (inStand(item.x, item.y)) continue;
    ctx.beginPath();
    ctx.ellipse(item.x + 7, item.y + 9, 15 * item.size, 6.5 * item.size, 0, 0, TAU);
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fill();
    if (item.kind === 'pine') paintPine(ctx, item);
    else if (item.kind === 'rock') paintRock(ctx, item);
    else if (item.kind === 'cone') paintTyreStack(ctx, item, track.theme.kerb);
    else if (item.kind === 'cactus') paintCactus(ctx, item);
  }
  // Bushes and flower flecks in the road's neighbourhood.
  for (let i = 0; i < 130; i++) {
    const s = track.samples[Math.floor(rng() * track.count)];
    const side = rng() > 0.5 ? 1 : -1;
    const off = hw + 24 + rng() * 130;
    const x = s.x + -s.ty * off * side;
    const y = s.y + s.tx * off * side;
    if (track.nearest(x, y, 0).dist < hw + 14) continue;
    if (inStand(x, y)) continue;
    if (rng() > 0.45) {
      for (let b = 0; b < 3; b++) {
        ctx.beginPath();
        ctx.arc(x + (rng() - 0.5) * 16, y + (rng() - 0.5) * 10, 6 + rng() * 7, 0, TAU);
        ctx.fillStyle = b === 1 ? track.theme.grassDark : shade(track.theme.grass.startsWith('#') ? track.theme.grass : '#5d7a35', 12);
        ctx.fill();
      }
    } else {
      for (let f = 0; f < 4; f++) {
        ctx.beginPath();
        ctx.arc(x + (rng() - 0.5) * 18, y + (rng() - 0.5) * 12, 2.1, 0, TAU);
        ctx.fillStyle = ['#ffffff', '#ffd23e', track.theme.kerb][Math.floor(rng() * 3)];
        ctx.fill();
      }
    }
  }
}

function paintPine(ctx, item) {
  const s = item.size;
  ctx.save();
  ctx.translate(item.x, item.y);
  ctx.rotate(item.rot * 0.15);
  ctx.fillStyle = '#5d4630';
  ctx.fillRect(-2.4 * s, -2 * s, 4.8 * s, 9 * s);
  const tiers = [['#2c4f2e', 36], ['#376335', 28], ['#427a3e', 20]];
  tiers.forEach(([colour, w], i) => {
    const top = (-30 + i * 11) * s;
    ctx.beginPath();
    ctx.moveTo(0, top);
    ctx.lineTo(-w * s * 0.5, top + 20 * s);
    ctx.lineTo(w * s * 0.5, top + 20 * s);
    ctx.closePath();
    ctx.fillStyle = colour;
    ctx.fill();
  });
  ctx.restore();
}

function paintRock(ctx, item) {
  const s = item.size;
  const rockRng = makeRng(Math.floor(item.x * 3 + item.y));
  ctx.save();
  ctx.translate(item.x, item.y);
  ctx.rotate(item.rot);
  const pts = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU;
    const r = (11 + rockRng() * 7) * s;
    pts.push([Math.cos(a) * r, Math.sin(a) * r * 0.78]);
  }
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
  ctx.fillStyle = '#8d8d94';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  ctx.lineTo(pts[1][0], pts[1][1]);
  ctx.lineTo(0, 0);
  ctx.closePath();
  ctx.fillStyle = '#a9a9b0';
  ctx.fill();
  ctx.restore();
}

function paintTyreStack(ctx, item, colour) {
  const s = item.size;
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.ellipse(item.x, item.y - i * 5.5 * s, 13.5 * s, 6.4 * s, 0, 0, TAU);
    ctx.fillStyle = i === 2 ? '#2e3036' : '#26282e';
    ctx.fill();
  }
  ctx.beginPath();
  ctx.ellipse(item.x, item.y - 11 * s, 6 * s, 2.8 * s, 0, 0, TAU);
  ctx.fillStyle = colour;
  ctx.fill();
}

function paintCactus(ctx, item) {
  const s = item.size;
  ctx.save();
  ctx.translate(item.x, item.y);
  ctx.rotate(item.rot * 0.1);
  ctx.fillStyle = '#3e7c39';
  rr(ctx, -6.5 * s, -22 * s, 13 * s, 42 * s, 6.5 * s);
  ctx.fill();
  rr(ctx, -15 * s, -14 * s, 7 * s, 16 * s, 3.5 * s);
  ctx.fill();
  rr(ctx, 8 * s, -18 * s, 7 * s, 20 * s, 3.5 * s);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  rr(ctx, -3.4 * s, -20 * s, 3.4 * s, 38 * s, 1.7 * s);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, -23.5 * s, 3 * s, 0, TAU);
  ctx.fillStyle = '#ffd23e';
  ctx.fill();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Frame effects: skid marks and particles
// ---------------------------------------------------------------------------

export class Effects {
  constructor() {
    this.skids = []; // {x1, y1, x2, y2, life} — rubber laid on the road
    this.particles = []; // {x, y, vx, vy, life, max, size, color}
  }

  addSkid(x1, y1, x2, y2) {
    this.skids.push({ x1, y1, x2, y2, life: 7 });
    if (this.skids.length > 1000) this.skids.splice(0, this.skids.length - 1000);
  }

  puff(x, y, vx, vy, color) {
    this.particles.push({
      x, y,
      vx: vx + (Math.random() - 0.5) * 16,
      vy: vy + (Math.random() - 0.5) * 16,
      life: 0,
      max: 0.5 + Math.random() * 0.45,
      size: 5 + Math.random() * 7,
      color,
    });
    if (this.particles.length > 460) this.particles.splice(0, this.particles.length - 460);
  }

  update(dt) {
    for (const s of this.skids) s.life -= dt;
    this.skids = this.skids.filter(s => s.life > 0);
    for (const p of this.particles) {
      p.life += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const drag = Math.max(0, 1 - 2.1 * dt);
      p.vx *= drag;
      p.vy *= drag;
    }
    this.particles = this.particles.filter(p => p.life < p.max);
  }

  drawUnderCars(ctx) {
    ctx.lineCap = 'round';
    for (const s of this.skids) {
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.strokeStyle = `rgba(18,16,14,${clamp(s.life / 7, 0, 1) * 0.44})`;
      ctx.lineWidth = 5.2;
      ctx.stroke();
    }
  }

  drawOverCars(ctx) {
    for (const p of this.particles) {
      const t = p.life / p.max;
      ctx.globalAlpha = (1 - t) * 0.5;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (1 + t * 1.7), 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------------------
// Cars
// ---------------------------------------------------------------------------

// Silhouette paths per body shape, in car space: +x is the nose, the
// car is CAR_LENGTH long and CAR_WIDTH wide.
function bodyPath(ctx, shape) {
  const L = CAR_LENGTH;
  const W = CAR_WIDTH;
  ctx.beginPath();
  if (shape === 'wedge') {
    ctx.moveTo(-L / 2, -W * 0.42);
    ctx.lineTo(L * 0.18, -W * 0.5);
    ctx.lineTo(L / 2, -W * 0.10);
    ctx.lineTo(L / 2, W * 0.10);
    ctx.lineTo(L * 0.18, W * 0.5);
    ctx.lineTo(-L / 2, W * 0.42);
    ctx.quadraticCurveTo(-L / 2 - 2, 0, -L / 2, -W * 0.42);
  } else if (shape === 'hatch') {
    ctx.moveTo(-L / 2, -W * 0.46);
    ctx.lineTo(L * 0.30, -W * 0.5);
    ctx.quadraticCurveTo(L / 2, -W * 0.44, L / 2, -W * 0.16);
    ctx.lineTo(L / 2, W * 0.16);
    ctx.quadraticCurveTo(L / 2, W * 0.44, L * 0.30, W * 0.5);
    ctx.lineTo(-L / 2, W * 0.46);
    ctx.quadraticCurveTo(-L / 2 - 2, 0, -L / 2, -W * 0.46);
  } else if (shape === 'roadster') {
    ctx.moveTo(-L / 2, -W * 0.40);
    ctx.lineTo(L * 0.22, -W * 0.5);
    ctx.quadraticCurveTo(L / 2, -W * 0.3, L / 2, 0);
    ctx.quadraticCurveTo(L / 2, W * 0.3, L * 0.22, W * 0.5);
    ctx.lineTo(-L / 2, W * 0.40);
    ctx.quadraticCurveTo(-L / 2 - 3, 0, -L / 2, -W * 0.40);
  } else { // coupe
    ctx.moveTo(-L / 2, -W * 0.44);
    ctx.quadraticCurveTo(L * 0.1, -W * 0.52, L * 0.36, -W * 0.38);
    ctx.quadraticCurveTo(L / 2, -W * 0.2, L / 2, 0);
    ctx.quadraticCurveTo(L / 2, W * 0.2, L * 0.36, W * 0.38);
    ctx.quadraticCurveTo(L * 0.1, W * 0.52, -L / 2, W * 0.44);
    ctx.quadraticCurveTo(-L / 2 - 2, 0, -L / 2, -W * 0.44);
  }
  ctx.closePath();
}

export function drawCar(ctx, car, isPlayer, time) {
  const L = CAR_LENGTH;
  const W = CAR_WIDTH;
  const d = car.driver;

  // Ground shadow, offset down-light and turned with the car.
  ctx.save();
  ctx.translate(car.x + 4, car.y + 6);
  ctx.rotate(car.angle);
  ctx.beginPath();
  ctx.ellipse(0, 0, L * 0.56, W * 0.66, 0, 0, TAU);
  ctx.fillStyle = 'rgba(10,12,8,0.26)';
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.translate(car.x, car.y);
  ctx.rotate(car.angle);

  // Boost flame: a flickering tongue of fire off the tail.
  if (car.boosting) {
    const flick = 15 + Math.sin(time * 43 + car.gridSlot * 7) * 5 + Math.random() * 3;
    const grad = ctx.createLinearGradient(-L / 2, 0, -L / 2 - flick - 12, 0);
    grad.addColorStop(0, 'rgba(255,214,90,0.95)');
    grad.addColorStop(0.45, 'rgba(255,122,26,0.75)');
    grad.addColorStop(1, 'rgba(255,60,10,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-L / 2 + 2, -4.6);
    ctx.lineTo(-L / 2 - flick - 12, 0);
    ctx.lineTo(-L / 2 + 2, 4.6);
    ctx.closePath();
    ctx.fill();
  }

  // Wheels; the front pair turns with the steering.
  ctx.fillStyle = '#141519';
  const wheel = (x, y, steer) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(steer);
    rr(ctx, -5.4, -2.9, 10.8, 5.8, 2);
    ctx.fill();
    ctx.restore();
  };
  wheel(L * 0.31, -W / 2 + 0.6, car.steerVisual);
  wheel(L * 0.31, W / 2 - 0.6, car.steerVisual);
  wheel(-L * 0.31, -W / 2 + 0.6, 0);
  wheel(-L * 0.31, W / 2 - 0.6, 0);

  // Rear wing on the shapes that carry one.
  if (d.shape === 'wedge' || d.shape === 'coupe') {
    ctx.fillStyle = '#1d1f26';
    rr(ctx, -L / 2 - 1.5, -W * 0.58, 5.4, W * 1.16, 2);
    ctx.fill();
  }

  // Body: shaded paint with a lighter crown down the middle.
  bodyPath(ctx, d.shape);
  const paint = ctx.createLinearGradient(0, -W / 2, 0, W / 2);
  paint.addColorStop(0, shade(d.body, -34));
  paint.addColorStop(0.5, shade(d.body, 26));
  paint.addColorStop(1, shade(d.body, -34));
  ctx.fillStyle = paint;
  ctx.fill();
  ctx.strokeStyle = 'rgba(10,10,14,0.35)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Livery: a trim stripe nose-to-tail, clipped to the body.
  ctx.save();
  bodyPath(ctx, d.shape);
  ctx.clip();
  ctx.fillStyle = d.trim;
  ctx.fillRect(-L / 2, -3.1, L, 6.2);
  ctx.fillStyle = 'rgba(255,255,255,0.20)';
  ctx.fillRect(-L / 2, -W * 0.30, L, 3.4);
  ctx.fillRect(-L / 2, W * 0.30 - 3.4, L, 3.4);
  ctx.restore();

  // Cockpit: dark glasshouse with a windshield glint.
  ctx.beginPath();
  ctx.ellipse(-1, 0, 10.6, 7.6, 0, 0, TAU);
  ctx.fillStyle = '#14161d';
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(2.6, 0, 5.6, 5.9, 0, 0, TAU);
  ctx.fillStyle = 'rgba(140,190,235,0.55)';
  ctx.fill();
  if (d.shape === 'roadster') {
    ctx.strokeStyle = '#1d1f26';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(-8.5, 0, 5.4, Math.PI * 0.5, Math.PI * 1.5);
    ctx.stroke();
  }

  // Number roundel on the rear deck.
  ctx.beginPath();
  ctx.arc(-L * 0.335, 0, 6.4, 0, TAU);
  ctx.fillStyle = '#f5f2ea';
  ctx.fill();
  ctx.font = `900 9.5px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#17181d';
  ctx.fillText(String(car.gridSlot + 1), -L * 0.335, 0.4);

  // Lights: pale headlights at the nose, a red strip at the tail.
  ctx.fillStyle = '#fff3bf';
  ctx.beginPath();
  ctx.arc(L / 2 - 2.4, -W * 0.27, 2.3, 0, TAU);
  ctx.arc(L / 2 - 2.4, W * 0.27, 2.3, 0, TAU);
  ctx.fill();
  ctx.fillStyle = car.boosting ? '#ff5a3c' : '#c22e2e';
  ctx.fillRect(-L / 2 - 0.6, -W * 0.30, 2.6, W * 0.60);
  ctx.restore();

  // The player's marker: a bobbing gold chevron and a YOU tag, kept
  // upright in world space so it never spins with the car.
  if (isPlayer) {
    const bob = Math.sin(time * 3.4) * 3;
    const y = car.y - 42 + bob;
    ctx.save();
    ctx.font = `900 11px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3.4;
    ctx.strokeStyle = 'rgba(20,16,4,0.85)';
    ctx.strokeText('YOU', car.x, y - 13);
    ctx.fillStyle = '#ffd23e';
    ctx.fillText('YOU', car.x, y - 13);
    ctx.beginPath();
    ctx.moveTo(car.x - 8, y);
    ctx.lineTo(car.x + 8, y);
    ctx.lineTo(car.x, y + 10);
    ctx.closePath();
    ctx.fillStyle = '#ffd23e';
    ctx.fill();
    ctx.strokeStyle = 'rgba(20,16,4,0.85)';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------

let vignetteCache = null;
function vignette(ctx) {
  if (!vignetteCache) {
    vignetteCache = ctx.createRadialGradient(
      VIEW_WIDTH / 2, VIEW_HEIGHT / 2, VIEW_HEIGHT * 0.42,
      VIEW_WIDTH / 2, VIEW_HEIGHT / 2, VIEW_HEIGHT * 0.95,
    );
    vignetteCache.addColorStop(0, 'rgba(0,0,0,0)');
    vignetteCache.addColorStop(1, 'rgba(0,0,0,0.20)');
  }
  return vignetteCache;
}

// The gap shown beside a car in the tower and the results. A finisher
// reads as its total time; on the grid it is simply GRID; once the
// winner is home, an unfinished car reads as the metres of road it
// still has to cover; otherwise it is the metres behind the leader.
function gapText(race, car, rank) {
  if (race.finishTime.has(car)) return fmt(race.finishTime.get(car));
  if (race.state === 'countdown') return 'GRID';
  const leader = race.standings()[0];
  const spacing = race.track.spacing;
  if (race.finishTime.has(leader)) {
    const remaining = RACE_LAPS * race.track.count - (race.progress.get(car) || 0);
    if (remaining <= 0.5) return 'FINISHED';
    return `+${Math.round(remaining * spacing)} m`;
  }
  if (rank === 0) return 'LEADER';
  const gap = (race.progress.get(leader) || 0) - (race.progress.get(car) || 0);
  return `+${Math.max(0, Math.round(gap * spacing))} m`;
}

function panel(ctx, x, y, w, h) {
  rr(ctx, x, y, w, h, 12);
  ctx.fillStyle = 'rgba(12,15,21,0.78)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

export function drawHud(ctx, race, ui) {
  const player = race.player;
  const pos = race.playerPosition();

  // --- Top-left: lap, position, and the live tower -------------------
  panel(ctx, 16, 16, 196, 88);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.font = `800 27px ${FONT}`;
  ctx.fillStyle = '#f5f2ea';
  ctx.fillText(`LAP ${race.currentLap(player)}/${RACE_LAPS}`, 32, 54);
  ctx.font = `800 21px ${FONT}`;
  ctx.fillStyle = '#ffd23e';
  ctx.fillText(`POS ${pos}/4`, 32, 84);
  if (race.state === 'running' && race.lapsDone(player) === RACE_LAPS - 1) {
    rr(ctx, 128, 62, 72, 24, 6);
    ctx.fillStyle = '#c22e2e';
    ctx.fill();
    ctx.font = `800 12.5px ${FONT}`;
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.fillText('FINAL LAP', 164, 79);
    ctx.textAlign = 'left';
  }

  // Timing tower: every car, with its gap behind the leader.
  const order = race.standings();
  panel(ctx, 16, 114, 216, 10 + order.length * 24);
  order.forEach((car, i) => {
    const y = 114 + 24 + i * 24;
    const isP = car === player;
    ctx.font = `${isP ? '800' : '600'} 13px ${FONT}`;
    ctx.fillStyle = isP ? '#ffd23e' : '#dfe4ec';
    ctx.fillText(String(i + 1), 28, y);
    rr(ctx, 44, y - 10, 15, 10, 2);
    ctx.fillStyle = car.driver.body;
    ctx.fill();
    ctx.fillText(car.driver.name, 66, y);
    ctx.textAlign = 'right';
    ctx.font = `600 11.5px ${FONT}`;
    ctx.fillStyle = '#9aa3b2';
    ctx.fillText(gapText(race, car, i), 222, y);
    ctx.textAlign = 'left';
  });

  // --- Top-right: race, lap, last and best times ----------------------
  panel(ctx, VIEW_WIDTH - 212, 16, 196, 88);
  const lapStart = race.lapStart.get(player) || 0;
  const laps = race.lapTimes.get(player) || [];
  const rows = [
    ['TIME', fmt(race.time)],
    ['LAP', fmt(race.state === 'countdown' ? 0 : race.time - lapStart)],
    ['LAST', fmt(laps.length ? laps[laps.length - 1] : null)],
    ['BEST', fmt(race.bestLap(player))],
  ];
  rows.forEach(([label, value], i) => {
    const y = 40 + i * 19;
    ctx.font = `700 12px ${FONT}`;
    ctx.fillStyle = '#9aa3b2';
    ctx.textAlign = 'left';
    ctx.fillText(label, VIEW_WIDTH - 196, y);
    ctx.font = `700 14.5px ${FONT}`;
    ctx.fillStyle = '#f5f2ea';
    ctx.textAlign = 'right';
    ctx.fillText(value, VIEW_WIDTH - 32, y);
  });
  ctx.textAlign = 'left';

  drawMinimap(ctx, race);
  drawSpeedCluster(ctx, race);
  drawCenterOverlays(ctx, race, ui);

  // Speed streaks at the screen edges once the car is really moving.
  const speed = Math.abs(player.forwardSpeed);
  if (race.state === 'running' && speed > 330) {
    const a = clamp((speed - 330) / 900, 0, 0.16);
    ctx.strokeStyle = `rgba(255,255,255,${a})`;
    ctx.lineWidth = 2;
    const tick = Math.floor(race.time * 22);
    for (let i = 0; i < 10; i++) {
      const h = Math.sin((tick + i * 7.3) * 12.9898) * 43758.5453;
      const frac = h - Math.floor(h);
      const left = i % 2 === 0;
      const y = 90 + frac * 620;
      const len = 26 + frac * 46;
      ctx.beginPath();
      ctx.moveTo(left ? 6 : VIEW_WIDTH - 6, y);
      ctx.lineTo(left ? 6 + len : VIEW_WIDTH - 6 - len, y);
      ctx.stroke();
    }
  }

  ctx.fillStyle = vignette(ctx);
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
}

function drawMinimap(ctx, race) {
  const track = race.track;
  panel(ctx, 16, VIEW_HEIGHT - 204, 224, 188);
  ctx.font = `700 10.5px ${FONT}`;
  ctx.fillStyle = '#9aa3b2';
  ctx.textAlign = 'left';
  ctx.fillText('C I R C U I T   M A P', 30, VIEW_HEIGHT - 178);
  // Fit to the road itself, not the padded world bounds, so the
  // outline fills its panel.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of track.samples) {
    if (s.x < minX) minX = s.x;
    if (s.y < minY) minY = s.y;
    if (s.x > maxX) maxX = s.x;
    if (s.y > maxY) maxY = s.y;
  }
  const px = 30;
  const py = VIEW_HEIGHT - 168;
  const pw = 196;
  const ph = 138;
  const scale = Math.min(pw / (maxX - minX), ph / (maxY - minY));
  const cx = px + pw / 2;
  const cy = py + ph / 2;
  const mx = (minX + maxX) / 2;
  const my = (minY + maxY) / 2;
  const toMap = (x, y) => [cx + (x - mx) * scale, cy + (y - my) * scale];
  ctx.beginPath();
  track.samples.forEach((s, i) => {
    const [x, y] = toMap(s.x, s.y);
    if (i === 0) ctx.moveTo(x, y);
    else if (i % 3 === 0) ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.strokeStyle = 'rgba(245,242,234,0.85)';
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.stroke();
  const [sx, sy] = toMap(track.samples[0].x, track.samples[0].y);
  ctx.fillStyle = '#ffd23e';
  ctx.fillRect(sx - 4, sy - 1.4, 8, 2.8);
  for (const car of race.cars) {
    const [x, y] = toMap(car.x, car.y);
    ctx.beginPath();
    ctx.arc(x, y, car === race.player ? 4 : 3, 0, TAU);
    ctx.fillStyle = car === race.player ? '#ffffff' : car.driver.body;
    ctx.fill();
    if (car === race.player) {
      ctx.strokeStyle = '#ffd23e';
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }
  }
}

function drawSpeedCluster(ctx, race) {
  const player = race.player;
  const x = VIEW_WIDTH - 232;
  const y = VIEW_HEIGHT - 176;
  panel(ctx, x, y, 216, 160);
  const kmh = Math.round(Math.abs(player.forwardSpeed) * KMH_PER_PIXEL);
  ctx.textAlign = 'left';
  ctx.font = `800 55px ${FONT}`;
  ctx.fillStyle = '#f5f2ea';
  ctx.fillText(String(kmh), x + 20, y + 66);
  const numW = ctx.measureText(String(kmh)).width;
  ctx.font = `700 15px ${FONT}`;
  ctx.fillStyle = '#9aa3b2';
  ctx.fillText('km/h', x + 30 + numW, y + 66);

  // A slim arc gauge for speed against the car's top end.
  const frac = clamp(Math.abs(player.forwardSpeed) / PHYSICS.topSpeed, 0, 1);
  ctx.beginPath();
  ctx.arc(x + 172, y + 44, 27, Math.PI * 0.75, Math.PI * 2.25);
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x + 172, y + 44, 27, Math.PI * 0.75, Math.PI * (0.75 + 1.5 * frac));
  ctx.strokeStyle = frac > 0.85 ? '#ff9f2e' : '#ffd23e';
  ctx.stroke();

  // Boost meter: segmented, gold, and loud when it is full.
  const meter = clamp(player.boostMeter, 0, 1);
  ctx.font = `700 11.5px ${FONT}`;
  ctx.fillStyle = player.boosting ? '#ff9f2e' : '#9aa3b2';
  ctx.fillText(player.boosting ? 'BOOST!' : 'BOOST', x + 20, y + 102);
  if (meter >= 0.999 && !player.boosting) {
    ctx.fillStyle = '#ffd23e';
    ctx.textAlign = 'right';
    ctx.fillText('READY — SHIFT', x + 196, y + 102);
    ctx.textAlign = 'left';
  }
  rr(ctx, x + 20, y + 112, 176, 15, 4);
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fill();
  if (meter > 0) {
    rr(ctx, x + 20, y + 112, 176 * meter, 15, 4);
    ctx.fillStyle = player.boosting ? '#ff9f2e' : '#ffd23e';
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(12,15,21,0.55)';
  for (let i = 1; i < 6; i++) ctx.fillRect(x + 20 + (176 / 6) * i - 1, y + 112, 2, 15);
  // Drift state gets a word too — it is how the meter fills.
  ctx.font = `700 11.5px ${FONT}`;
  ctx.fillStyle = player.drifting ? '#7fb2ff' : player.offroad ? '#e0a458' : '#6b7482';
  ctx.fillText(
    player.drifting ? 'DRIFTING — CHARGING' : player.offroad ? 'OFF ROAD' : 'GRIP',
    x + 20, y + 146,
  );
}

function drawCenterOverlays(ctx, race, ui) {
  const cx = VIEW_WIDTH / 2;
  // Countdown lamps in their housing.
  if (race.state === 'countdown') {
    rr(ctx, cx - 86, 108, 172, 62, 14);
    ctx.fillStyle = 'rgba(10,12,17,0.82)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.stroke();
    for (let i = 0; i < 3; i++) {
      const lit = race.lightsShown > i;
      ctx.beginPath();
      ctx.arc(cx - 52 + i * 52, 139, 17, 0, TAU);
      if (lit) {
        ctx.shadowColor = '#ff3b30';
        ctx.shadowBlur = 22;
        ctx.fillStyle = '#ff3b30';
      } else {
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#3d2126';
      }
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  }
  // GO! flash as the lights drop.
  if (ui.goFlash > 0.02) {
    ctx.save();
    ctx.globalAlpha = clamp(ui.goFlash, 0, 1);
    ctx.font = `900 54px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(20,16,4,0.8)';
    ctx.strokeText('GO!', cx, 152);
    ctx.fillStyle = '#ffd23e';
    ctx.fillText('GO!', cx, 152);
    ctx.restore();
  }
  // Lap banner (LAP 2, FINAL LAP, and friends) from the race events.
  if (ui.lapFlash > 0.02 && ui.lapFlashText) {
    ctx.save();
    ctx.globalAlpha = clamp(ui.lapFlash, 0, 1);
    ctx.font = `900 40px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 7;
    ctx.strokeStyle = 'rgba(20,16,4,0.75)';
    ctx.strokeText(ui.lapFlashText, cx, 236);
    ctx.fillStyle = '#f5f2ea';
    ctx.fillText(ui.lapFlashText, cx, 236);
    ctx.fillRect(cx - 74, 252, 148, 4);
    ctx.restore();
  }
  if (race.wrongWayT > 0.35) {
    ctx.save();
    ctx.globalAlpha = 0.65 + 0.35 * Math.sin(performance.now() / 90);
    ctx.font = `900 34px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ff5147';
    ctx.fillText('WRONG WAY!', cx, 316);
    ctx.restore();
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

// Ember motes for the menu backdrop, seeded once so the field is
// stable and only the drift is animated.
const EMBERS = (() => {
  const rng = makeRng(4242);
  return Array.from({ length: 80 }, () => ({
    x: rng() * VIEW_WIDTH,
    y: rng() * VIEW_HEIGHT,
    s: 0.5 + rng(),
    phase: rng() * TAU,
  }));
})();

export function drawMenu(ctx, tracks, selected, time) {
  // Dusk sky, deep blue up top burning down to ember orange.
  const sky = ctx.createLinearGradient(0, 0, 0, VIEW_HEIGHT);
  sky.addColorStop(0, '#131a36');
  sky.addColorStop(0.52, '#3a2140');
  sky.addColorStop(1, '#77391f');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
  const glow = ctx.createRadialGradient(640, 300, 40, 640, 300, 480);
  glow.addColorStop(0, 'rgba(255,176,66,0.28)');
  glow.addColorStop(1, 'rgba(255,176,66,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);

  // Drifting embers.
  for (const e of EMBERS) {
    const y = ((e.y - time * 16 * e.s) % VIEW_HEIGHT + VIEW_HEIGHT) % VIEW_HEIGHT;
    const flick = 0.45 + 0.4 * Math.sin(time * 2.2 + e.phase);
    ctx.globalAlpha = clamp(flick, 0.08, 0.85);
    ctx.fillStyle = '#ffb054';
    ctx.beginPath();
    ctx.arc(e.x + Math.sin(time * 0.6 + e.phase) * 9, y, 1.1 + e.s * 1.1, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // The ridge itself, a dark silhouette along the bottom.
  ctx.beginPath();
  ctx.moveTo(0, 800);
  ctx.lineTo(0, 706);
  const ridge = [[120, 676], [250, 700], [390, 664], [520, 694], [660, 668], [800, 698], [930, 672], [1080, 700], [1190, 682], [1280, 700]];
  for (const [x, y] of ridge) ctx.lineTo(x, y);
  ctx.lineTo(1280, 800);
  ctx.closePath();
  ctx.fillStyle = '#0c0e17';
  ctx.fill();
  // Pine silhouettes standing on the ridge.
  ctx.fillStyle = '#0c0e17';
  for (const [x, y, s] of [[86, 700, 1], [330, 690, 0.7], [590, 688, 0.9], [905, 694, 0.75], [1150, 700, 1.05]]) {
    ctx.beginPath();
    ctx.moveTo(x, y - 44 * s);
    ctx.lineTo(x - 13 * s, y);
    ctx.lineTo(x + 13 * s, y);
    ctx.closePath();
    ctx.fill();
  }

  // Title block.
  ctx.textAlign = 'center';
  const titleGrad = ctx.createLinearGradient(0, 62, 0, 150);
  titleGrad.addColorStop(0, '#ffe259');
  titleGrad.addColorStop(1, '#ff9a3c');
  ctx.font = `900 84px ${FONT}`;
  ctx.lineWidth = 10;
  ctx.strokeStyle = 'rgba(24,10,2,0.55)';
  ctx.strokeText('EMBER RIDGE', 640, 138);
  ctx.fillStyle = titleGrad;
  ctx.fillText('EMBER RIDGE', 640, 138);
  ctx.font = `800 52px ${FONT}`;
  try { ctx.letterSpacing = '14px'; } catch { /* older canvas: no-op */ }
  ctx.lineWidth = 7;
  ctx.strokeText('GRAND PRIX', 640, 202);
  ctx.fillStyle = '#f5f2ea';
  ctx.fillText('GRAND PRIX', 640, 202);
  try { ctx.letterSpacing = '0px'; } catch { /* no-op */ }
  // A chequered strip under the title.
  for (let i = 0; i < 25; i++) {
    ctx.fillStyle = i % 2 ? '#14161c' : '#f2efe8';
    ctx.fillRect(440 + i * 16, 228, 16, 9);
    ctx.fillStyle = i % 2 ? '#f2efe8' : '#14161c';
    ctx.fillRect(440 + i * 16, 237, 16, 9);
  }
  ctx.font = `italic 600 19px ${FONT}`;
  ctx.fillStyle = '#e9dcc4';
  ctx.fillText('Three laps. Three rivals. One hairpin with your name on it.', 640, 278);

  // Circuit cards.
  const rects = menuCardRects();
  tracks.forEach((track, i) => {
    const r = rects[i];
    const isSel = i === selected;
    ctx.save();
    if (isSel) {
      ctx.shadowColor = 'rgba(255,190,60,0.55)';
      ctx.shadowBlur = 22;
    }
    rr(ctx, r.x, r.y, r.w, r.h, 16);
    ctx.fillStyle = 'rgba(13,16,26,0.86)';
    ctx.fill();
    ctx.restore();
    rr(ctx, r.x, r.y, r.w, r.h, 16);
    ctx.strokeStyle = isSel ? '#ffd23e' : 'rgba(255,255,255,0.20)';
    ctx.lineWidth = isSel ? 3 : 1.5;
    ctx.stroke();
    // Circuit outline, fitted into the card's upper half.
    const b = track.bounds;
    const scale = Math.min((r.w - 90) / (b.maxX - b.minX), 104 / (b.maxY - b.minY));
    const cx = r.x + r.w / 2;
    const cy = r.y + 76;
    const mx = (b.minX + b.maxX) / 2;
    const my = (b.minY + b.maxY) / 2;
    ctx.beginPath();
    track.samples.forEach((s, j) => {
      const x = cx + (s.x - mx) * scale;
      const y = cy + (s.y - my) * scale;
      if (j === 0) ctx.moveTo(x, y);
      else if (j % 3 === 0) ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.strokeStyle = '#f5f2ea';
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.stroke();
    const s0 = track.samples[0];
    ctx.beginPath();
    ctx.arc(cx + (s0.x - mx) * scale, cy + (s0.y - my) * scale, 4.4, 0, TAU);
    ctx.fillStyle = '#ffd23e';
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.font = `800 28px ${FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(track.name, r.x + 36, r.y + 182);
    ctx.font = `600 15.5px ${FONT}`;
    ctx.fillStyle = '#b9c0cc';
    ctx.fillText(`${Math.round(track.length)} m of road · ${RACE_LAPS} laps · 4 drivers`, r.x + 36, r.y + 210);
    ctx.font = `600 13px ${FONT}`;
    ctx.fillStyle = '#7e8798';
    ctx.fillText(i === 0 ? 'press 1 or click' : 'press 2 or click', r.x + 36, r.y + 234);
  });

  // Footer: controls and the call to race.
  ctx.textAlign = 'center';
  ctx.font = `600 16.5px ${FONT}`;
  ctx.fillStyle = '#d8dce4';
  ctx.fillText('Drive: WASD or arrows · Handbrake: SPACE (drift to charge boost) · Boost: SHIFT · Reset car: R', 640, 606);
  ctx.font = `900 26px ${FONT}`;
  ctx.globalAlpha = 0.68 + 0.32 * Math.sin(time * 3.4);
  ctx.fillStyle = '#ffd23e';
  ctx.fillText('PRESS ENTER TO RACE', 640, 656);
  ctx.globalAlpha = 1;
}

export function drawResults(ctx, race) {
  const order = race.standings();
  const pos = order.indexOf(race.player) + 1;

  ctx.fillStyle = 'rgba(5,7,11,0.60)';
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);

  const x = 330;
  const y = 138;
  const w = 620;
  const h = 506;
  rr(ctx, x, y, w, h, 20);
  ctx.fillStyle = 'rgba(15,18,26,0.97)';
  ctx.fill();
  ctx.strokeStyle = pos === 1 ? '#ffd23e' : 'rgba(255,255,255,0.22)';
  ctx.lineWidth = pos === 1 ? 2.5 : 1.5;
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.font = `900 45px ${FONT}`;
  ctx.fillStyle = pos === 1 ? '#ffd23e' : '#f5f2ea';
  ctx.fillText(pos === 1 ? 'VICTORY!' : `FINISH — P${pos}`, x + w / 2, y + 72);
  ctx.font = `600 16.5px ${FONT}`;
  ctx.fillStyle = '#aeb6c2';
  ctx.fillText(`${race.track.name} · ${RACE_LAPS} laps`, x + w / 2, y + 102);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(x + 40, y + 122, w - 80, 1.5);

  order.forEach((car, i) => {
    const ry = y + 168 + i * 56;
    const isP = car === race.player;
    if (isP) {
      rr(ctx, x + 22, ry - 27, w - 44, 46, 9);
      ctx.fillStyle = 'rgba(255,210,62,0.10)';
      ctx.fill();
    }
    ctx.textAlign = 'left';
    ctx.font = `800 23px ${FONT}`;
    ctx.fillStyle = isP ? '#ffd23e' : '#dfe4ec';
    ctx.fillText(String(i + 1), x + 42, ry);
    rr(ctx, x + 76, ry - 15, 27, 17, 3);
    ctx.fillStyle = car.driver.body;
    ctx.fill();
    ctx.font = `${isP ? '800' : '600'} 20px ${FONT}`;
    ctx.fillStyle = isP ? '#ffd23e' : '#f0f3f8';
    ctx.fillText(car.driver.name, x + 118, ry);
    ctx.font = `600 13.5px ${FONT}`;
    ctx.fillStyle = '#8b95a5';
    ctx.fillText(car.driver.carName, x + 118, ry + 21);
    ctx.textAlign = 'right';
    ctx.font = `700 20px ${FONT}`;
    ctx.fillStyle = '#f5f2ea';
    ctx.fillText(gapText(race, car, i), x + w - 42, ry);
    ctx.font = `600 13px ${FONT}`;
    ctx.fillStyle = '#8b95a5';
    ctx.fillText(`best ${fmt(race.bestLap(car))}`, x + w - 42, ry + 21);
  });

  ctx.textAlign = 'center';
  ctx.font = `600 15.5px ${FONT}`;
  ctx.fillStyle = '#cfd6df';
  ctx.fillText('ENTER — race again · M — change circuit', x + w / 2, y + h - 26);
}
