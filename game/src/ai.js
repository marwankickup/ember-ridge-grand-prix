// ai.js — the rival drivers. Each one steers for a point on the
// centreline ahead of its car, offset to its own racing line, and picks
// a target speed from how sharply the road bends ahead: brake early for
// the hairpin, stay flat through the sweeps. Skill scales a driver
// everywhere, and a gentle rubber band keeps the field close — a rival
// far behind the player finds a little pace, one far ahead loses a
// little — without ever making the order feel fixed.

import { PHYSICS } from './config.js';
import { angleDelta, clamp } from './util.js';

export class AiDriver {
  constructor(driver, seedPhase) {
    this.driver = driver;
    this.phase = seedPhase; // personal rhythm for line changes
    this.lineOffset = 0; // current sideways target, in pixels
    this.elapsed = 0;
  }

  // Produce the control object car.js consumes. `context` carries the
  // player's race progress and this car's, in samples, for the rubber
  // band; both come from race.js.
  control(dt, car, track, context) {
    this.elapsed += dt;
    const spacing = track.spacing;
    const vf = car.forwardSpeed;

    // Aim further ahead the faster the car goes.
    const lookahead = clamp((Math.abs(vf) * 0.62) / spacing, 10, 64);
    // The racing line wanders slowly across the road width, per driver.
    const targetLine = Math.sin(this.elapsed * 0.23 + this.phase) * (track.halfWidth - 34);
    this.lineOffset += (targetLine - this.lineOffset) * Math.min(1, dt * 0.7);

    const aim = track.pointAt(car.sampleIndex + lookahead);
    const tx = aim.x + -aim.ty * this.lineOffset;
    const ty = aim.y + aim.tx * this.lineOffset;
    const wanted = Math.atan2(ty - car.y, tx - car.x);
    const steer = clamp(angleDelta(car.angle, wanted) / 0.42, -1, 1);

    // Corner speed from the bend over the next stretch of road.
    const bend = Math.abs(track.bendBetween(car.sampleIndex + 6, car.sampleIndex + 48));
    let target = PHYSICS.topSpeed * this.driver.skill * clamp(1.22 - bend * 1.5, 0.36, 1);

    // Rubber band: at most a few percent either way, by progress gap.
    const gap = context.playerProgress - context.myProgress; // samples
    target *= clamp(1 + gap * 0.000045, 0.965, 1.05);
    // Never ask for more than the surface allows.
    if (car.offroad) target = Math.min(target, PHYSICS.offroadTop + 20);

    let throttle = 0;
    if (vf < target - 6) throttle = 1;
    else if (vf > target + 30) throttle = -1; // properly late braking
    else if (vf > target + 8) throttle = -0.4;

    // On the sharpest bends, a skilled rival kicks the tail out rather
    // than lifting all the way off.
    const drift = bend > 0.62 && vf > 235 && this.driver.skill > 0.94;

    return { throttle, steer, drift, boost: car.boostMeter > 0.85 && bend < 0.2 };
  }
}
