// main.js — boots the game, owns the screen state (menu, racing,
// results), runs the fixed-step loop, follows the player with the
// camera, feeds the effects (skid marks where the tyres slide, dust
// where a car runs wide or drifts) and turns race events into sound and
// banners. A `?scene=` URL parameter stages the game for screenshots:
// grid, race, canyon and finish set up real races the AI then drives.

import { CIRCUITS, RACE_LAPS, VIEW_HEIGHT, VIEW_WIDTH } from './config.js';
import { attachInput, clearPresses, readDriveControl, wasPressed } from './input.js';
import { buildTracks } from './track.js';
import { Race } from './race.js';
import { AiDriver } from './ai.js';
import { Effects, buildStaticLayer, drawCar, drawHud, drawMenu, drawResults, menuCardRects } from './render.js';
import { SoundBank } from './audio.js';
import { clamp } from './util.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const tracks = buildTracks(CIRCUITS);
const layers = new Map(); // track -> static layer canvas, built on demand
const sound = new SoundBank();
const effects = new Effects();

let screen = 'menu'; // menu | race
let menuTrack = 0;
let menuTime = 0;
let race = null;
let staticLayer = null;
let goFlash = 0;
let lapFlash = 0;
let lapFlashText = '';
let lastTs = 0;
let accumulator = 0;
const STEP = 1 / 120;

const params = new URLSearchParams(location.search);
const scene = params.get('scene');
// In a staged scene an AI stand-in drives the player's car, at the
// player's own skill, so the frame races without a keyboard.
const demoDriver = new AiDriver({ name: 'YOU', skill: 1 }, 0.7);

function layerFor(track) {
  if (!layers.has(track)) layers.set(track, buildStaticLayer(track));
  return layers.get(track);
}

function startRace(trackIndex) {
  const track = tracks[trackIndex];
  race = new Race(track);
  staticLayer = layerFor(track);
  effects.skids.length = 0;
  effects.particles.length = 0;
  goFlash = 0;
  lapFlash = 0;
  screen = 'race';
  clearPresses();
}

// Stage a screenshot scene: a real race, set up mid-action, with the
// player's car driven by an AI stand-in so the frame is alive.
function stageScene(name) {
  if (name === 'grid') {
    startRace(0);
    return;
  }
  if (name === 'race' || name === 'canyon') {
    startRace(name === 'race' ? 0 : 1);
    race.state = 'running';
    race.countdownT = 0;
    race.lightsShown = 4;
    // Put the field mid-lap, bunched at a corner: the player (car 0)
    // sits third, one rival ahead on each side of the road and the
    // fastest closer behind.
    const spots = [
      { at: 266, lat: -28, speed: 330 },
      { at: 300, lat: -14, speed: 322 },
      { at: 283, lat: 22, speed: 338 },
      { at: 247, lat: 6, speed: 352 },
    ];
    race.cars.forEach((car, i) => {
      const spot = spots[i];
      const p = race.track.pointAt(spot.at);
      car.placeOnGrid(race.track, spot.at, spot.lat);
      car.vx = p.tx * spot.speed;
      car.vy = p.ty * spot.speed;
      car.sampleIndex = Math.round(spot.at);
      race.progress.set(car, spot.at);
      race.prevIndex.set(car, car.sampleIndex);
      race.lapMark.set(car, race.track.count);
    });
    race.time = 41.2;
    return;
  }
  if (name === 'finish') {
    startRace(0);
    race.state = 'running';
    race.countdownT = 0;
    race.lightsShown = 4;
    // Player on the last lap, a few car-lengths from the line, rivals
    // already home: the next frames cross it and trigger the finish.
    const n = race.track.count;
    const player = race.player;
    const p = race.track.pointAt(n - 26);
    player.placeOnGrid(race.track, n - 26, -10);
    player.vx = p.tx * 430;
    player.vy = p.ty * 430;
    player.sampleIndex = n - 26;
    race.progress.set(player, (RACE_LAPS - 1) * n + (n - 26));
    race.prevIndex.set(player, n - 26);
    race.lapMark.set(player, RACE_LAPS * n);
    race.lapTimes.get(player).push(61.204, 59.873);
    race.lapStart.set(player, 96.4);
    race.time = 158.9;
    race.cars.forEach((car, i) => {
      if (i === 0) return;
      // Vera (i=1) has already won. Mira (i=2) and Kobalt (i=3) are
      // still out on their final lap, a few hundred metres of road
      // behind the line, so their result gaps read as real distances.
      const at = i === 1 ? (i * 173) % n : n - (i === 2 ? 120 : 265);
      const q = race.track.pointAt(at);
      car.placeOnGrid(race.track, at, (i - 2) * 22);
      car.vx = q.tx * 240;
      car.vy = q.ty * 240;
      car.sampleIndex = at;
      race.progress.set(car, (RACE_LAPS - 1) * n + at);
      race.prevIndex.set(car, at);
      race.lapMark.set(car, RACE_LAPS * n);
      const times = i === 1 ? [57.552, 58.104, 60.552] : i === 2 ? [58.441, 59.873] : [60.318, 61.204];
      race.lapTimes.get(car).push(...times);
      if (i === 1) race.finishTime.set(car, 156.208);
    });
  }
}

function cameraFor(car, dt) {
  const look = 0.34;
  const tx = car.x + car.vx * look;
  const ty = car.y + car.vy * look;
  const b = race.track.bounds;
  const cam = {
    x: clamp(tx, b.minX + VIEW_WIDTH / 2 - 260, b.maxX - VIEW_WIDTH / 2 + 260),
    y: clamp(ty, b.minY + VIEW_HEIGHT / 2 - 260, b.maxY - VIEW_HEIGHT / 2 + 260),
  };
  if (car.offroad && Math.abs(car.forwardSpeed) > 120) {
    cam.x += Math.sin(performance.now() * 0.09) * 2.2;
    cam.y += Math.cos(performance.now() * 0.11) * 2.2;
  }
  return cam;
}

function feedEffects(dt) {
  for (const car of race.cars) {
    const fx = Math.cos(car.angle);
    const fy = Math.sin(car.angle);
    // Rear axle midpoint and the car's last position are kept on the car
    // object by this loop, so skid segments join up frame to frame.
    const rx = car.x - fx * 14;
    const ry = car.y - fy * 14;
    if ((car.drifting || Math.abs(car.slip) > 40) && !car.offroad && Math.abs(car.forwardSpeed) > 120) {
      if (car.lastRear) effects.addSkid(car.lastRear.x, car.lastRear.y, rx, ry);
    }
    car.lastRear = { x: rx, y: ry };
    if ((car.offroad && Math.abs(car.forwardSpeed) > 60) || car.drifting) {
      const rate = car.offroad ? 26 : 12;
      if (Math.random() < rate * dt) {
        effects.puff(rx, ry, -car.vx * 0.12, -car.vy * 0.12, car.offroad ? 'rgba(196,164,110,1)' : 'rgba(210,210,205,1)');
      }
    }
  }
}

function drainEvents() {
  for (const ev of race.events) {
    if (ev.type === 'light') sound.light();
    else if (ev.type === 'go') { sound.go(); goFlash = 1; }
    else if (ev.type === 'lap') {
      sound.lap();
      lapFlash = 1.6;
      lapFlashText = ev.lap >= RACE_LAPS - 1 ? 'FINAL LAP' : `LAP ${ev.lap + 1}`;
    } else if (ev.type === 'finish') {
      sound.finish();
      lapFlash = 2.4;
      lapFlashText = `FINISH — P${ev.position}`;
    }
  }
  race.events.length = 0;
}

function step(dt) {
  if (screen === 'menu') {
    menuTime += dt;
    if (wasPressed('Digit1')) menuTrack = 0;
    if (wasPressed('Digit2')) menuTrack = 1;
    if (wasPressed('Enter')) { sound.unlock(); startRace(menuTrack); }
    return;
  }
  // Racing screens.
  if (race.state === 'finished') {
    if (wasPressed('Enter')) startRace(tracks.indexOf(race.track));
    if (wasPressed('KeyM')) { screen = 'menu'; race = null; clearPresses(); }
  } else {
    if (wasPressed('KeyM')) { screen = 'menu'; race = null; clearPresses(); return; }
    if (wasPressed('KeyR')) resetPlayerCar();
  }
  const control = scene
    ? demoDriver.control(dt, race.player, race.track, { playerProgress: race.playerProgress, myProgress: race.playerProgress })
    : readDriveControl();
  race.update(dt, control);
  feedEffects(dt);
  effects.update(dt);
  drainEvents();
  goFlash = Math.max(0, goFlash - dt * 1.4);
  lapFlash = Math.max(0, lapFlash - dt * 0.8);
  const p = race.player;
  sound.engine(clamp(Math.abs(p.forwardSpeed) / 535, 0, 1), race.state !== 'finished', p.drifting);
}

// Put the player back on the centreline, facing the right way, at a
// crawl: the classic reset after a spin into the scenery.
function resetPlayerCar() {
  const car = race.player;
  const p = race.track.pointAt(car.sampleIndex);
  car.x = p.x;
  car.y = p.y;
  car.angle = Math.atan2(p.ty, p.tx);
  car.vx = p.tx * 40;
  car.vy = p.ty * 40;
}

function draw() {
  if (screen === 'menu') {
    drawMenu(ctx, tracks, menuTrack, menuTime);
    return;
  }
  const cam = cameraFor(race.player, STEP);
  ctx.fillStyle = '#20242c';
  ctx.fillRect(0, 0, VIEW_WIDTH, VIEW_HEIGHT);
  ctx.save();
  ctx.translate(VIEW_WIDTH / 2 - cam.x, VIEW_HEIGHT / 2 - cam.y);
  const b = race.track.bounds;
  ctx.drawImage(staticLayer, b.minX - 560, b.minY - 560);
  effects.drawUnderCars(ctx);
  // Rivals first, player last so the chevron sits on top.
  const order = [...race.cars].sort((a, z) => (a === race.player ? 1 : 0) - (z === race.player ? 1 : 0));
  for (const car of order) drawCar(ctx, car, car === race.player, performance.now() / 1000);
  effects.drawOverCars(ctx);
  ctx.restore();
  drawHud(ctx, race, { goFlash, lapFlash, lapFlashText });
  if (race.state === 'finished') drawResults(ctx, race);
}

function frame(ts) {
  requestAnimationFrame(frame);
  if (!lastTs) lastTs = ts;
  let elapsed = (ts - lastTs) / 1000;
  lastTs = ts;
  elapsed = Math.min(elapsed, 0.1);
  accumulator += elapsed;
  while (accumulator >= STEP) {
    step(STEP);
    accumulator -= STEP;
  }
  draw();
}

canvas.addEventListener('pointerdown', (event) => {
  sound.unlock();
  if (screen !== 'menu') return;
  const rect = canvas.getBoundingClientRect();
  const mx = ((event.clientX - rect.left) / rect.width) * VIEW_WIDTH;
  const my = ((event.clientY - rect.top) / rect.height) * VIEW_HEIGHT;
  menuCardRects().forEach((r, i) => {
    if (mx >= r.x && mx <= r.x + r.w && my >= r.y && my <= r.y + r.h) {
      menuTrack = i;
      startRace(i);
    }
  });
});
window.addEventListener('keydown', () => sound.unlock(), { once: false });
attachInput(window);

if (scene) stageScene(scene);
requestAnimationFrame(frame);
