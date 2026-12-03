// ai.js — rival drivers for Ember Ridge Grand Prix.
//
// Each AiDriver steers with pure pursuit: it aims at a point on the
// centreline a lookahead distance ahead, pulled toward the inside of
// the coming bend so the car traces a rough racing line instead of
// hugging the middle of the road. Corner speeds come from probing how
// fast the centreline heading changes ahead of the car, so a driver
// brakes for the hairpin and stays flat through the sweeps on its own.
//
// Two touches keep the racing close and characterful. A pace factor
// derived from the progress gap to the player (rubber-banding, capped
// at ±8%) stops the field stringing out over three laps, and every
// driver carries a personal rhythm — a slow wander of its line and its
// own nerve for late braking — seeded at construction, so no two runs
// unfold quite the same way.

import { PHYSICS } from './config.js';
import { angleDelta, clamp } from './util.js';

const TOP = PHYSICS.topSpeed;

// How sharply the road bends ahead, as a single score: ~0 on a
// straight, ~1 through a gentle sweeper, 3+ in the hairpin. Several
// probe windows are checked and the worst wins, which keeps the driver
// honest about a corner that is still two seconds away.
function bendinessAhead(track, fromIndex, speed) {
  const reach = clamp(speed * 0.011, 5, 26); // samples of foresight
  let worst = 0;
  for (const span of [6, 12, 20]) {
    const a = track.pointAt(fromIndex + reach * 0.4);
    const b = track.pointAt(fromIndex + reach * 0.4 + span);
    const turn = Math.abs(angleDelta(Math.atan2(b.ty, b.tx), Math.atan2(a.ty, a.tx)));
    worst = Math.max(worst, turn / span);
  }
  return worst * 100;
}

// Deterministic 0..1 hash of a seed, for per-driver flavour that stays
// stable across frames (unlike Math.random, which would jitter).
function hash01(n) {
  const s = Math.sin(n * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}

export class AiDriver {
  constructor(driver, seedPhase = 0) {
    this.driver = driver;
    this.skill = clamp(driver && driver.skill ? driver.skill : 0.95, 0.8, 1.05);
    this.phase = seedPhase; // personal rhythm for line changes
    this.lineOffset = 0; // current sideways target, in pixels
    this.elapsed = 0;
    this.nerve = 0.93 + hash01(seedPhase + 3.7) * 0.12; // braking nerve
  }

  // Produce the control object car.js consumes. `context` carries the
  // player's race progress and this car's, in centreline samples, for
  // the rubber band; both come from race.js and may be absent when a
  // stand-in driver is used outside a race.
  control(dt, car, track, context) {
    this.elapsed += dt;
    const ctx = context || {};
    const forward = car.forwardSpeed;
    const speed = Math.abs(forward);

    // Rubber-band pace: a rival adrift behind the player finds a
    // little extra; one running away eases off a touch. ~220 samples
    // of gap buys the full swing.
    let pace = 1;
    let gap = 0;
    if (Number.isFinite(ctx.playerProgress) && Number.isFinite(ctx.myProgress)) {
      gap = ctx.playerProgress - ctx.myProgress;
      pace = clamp(1 + gap * 0.00038, 0.92, 1.08);
    }
    const skillPace = this.skill * pace;

    // --- Where to aim ------------------------------------------------
    // Pure-pursuit lookahead grows with speed so the car settles on
    // the straights and bites into corners.
    const bend = bendinessAhead(track, car.sampleIndex, Math.max(speed, 120));
    const lookPx = clamp(84 + speed * 0.46, 88, 250);
    const aheadIndex = car.sampleIndex + lookPx / track.spacing;
    const probeA = track.pointAt(aheadIndex);
    const probeB = track.pointAt(aheadIndex + 14);
    const turnSign = Math.sign(probeA.tx * probeB.ty - probeA.ty * probeB.tx);

    // Racing line: shade toward the inside of the coming bend, plus a
    // slow personal wander so the line breathes over the lap.
    const inside = -turnSign * clamp(bend * 15, 0, track.halfWidth * 0.42);
    const wander = Math.sin(this.elapsed * 0.23 + this.phase * 5.1) * 13;
    const wanted = clamp(inside + wander, -track.halfWidth + 17, track.halfWidth - 17);
    this.lineOffset += (wanted - this.lineOffset) * Math.min(1, dt * 2.2);

    const aimX = probeA.x + -probeA.ty * this.lineOffset;
    const aimY = probeA.y + probeA.tx * this.lineOffset;
    const desired = Math.atan2(aimY - car.y, aimX - car.x);
    // angleDelta(from, to): the signed turn from the car's nose to the
    // aim point. Positive steer must turn the car toward the point.
    const steer = clamp(angleDelta(car.angle, desired) * 2.35, -1, 1);

    // --- How fast to go ----------------------------------------------
    // Corner speed falls away as bendiness rises; nerve and skill set
    // how much of that pace this driver dares to use. The surface has
    // the final say — nobody is quick on the grass.
    let target = TOP * skillPace * this.nerve * clamp(1.22 - bend * 0.30, 0.30, 1);
    if (car.offroad) target = Math.min(target, PHYSICS.offroadTop + 24);

    let throttle;
    if (forward < target - 14) throttle = 1;
    else if (forward > target + 64) throttle = -1; // proper late braking
    else if (forward > target + 18) throttle = -0.45;
    else throttle = 0.12; // rolling on, holding speed

    // Handbrake when the corner is sharp, the car is quick and the
    // wheel is already wound on — the slide charges the boost meter.
    const drift = bend > 1.55 && forward > 265 && Math.abs(steer) > 0.55;

    // Boost down anything straight enough once the meter is healthy;
    // a driver trailing the pack fires it a little earlier.
    const boost = !drift
      && bend < 0.55
      && forward > 215
      && car.boostMeter > (gap > 160 ? 0.38 : 0.55);

    return { steer, throttle, boost, drift };
  }
}
