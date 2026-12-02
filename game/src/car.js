// car.js — one racing car and its arcade physics. The velocity is split
// every frame into a forward part (along the nose) and a sideways part;
// the tyres kill the sideways part at a rate set by grip, and the
// handbrake loosens that rate so the tail steps out into a drift. Grass
// caps the speed and drags. Drifting fills a boost meter that Shift
// spends on a burst of engine force.

import { CAR_LENGTH, CAR_WIDTH, KMH_PER_PIXEL, PHYSICS } from './config.js';
import { clamp } from './util.js';

export class Car {
  constructor(driver, gridSlot) {
    this.driver = driver;
    this.gridSlot = gridSlot;
    this.x = 0;
    this.y = 0;
    this.angle = 0;
    this.vx = 0;
    this.vy = 0;
    this.steerVisual = 0; // front-wheel angle for the renderer
    this.sampleIndex = 0; // nearest centreline sample, kept by race.js
    this.offroad = false;
    this.drifting = false;
    this.boostMeter = 0;
    this.boosting = false;
    this.driftTime = 0; // seconds spent sideways this frame chain
    this.slip = 0; // sideways speed, for effects and the drift readout
  }

  // Put the car on the centreline at a fractional sample index, facing
  // along the road, offset sideways by `lateral` pixels.
  placeOnGrid(track, indexFloat, lateral) {
    const p = track.pointAt(indexFloat);
    this.x = p.x + -p.ty * lateral;
    this.y = p.y + p.tx * lateral;
    this.angle = Math.atan2(p.ty, p.tx);
    this.vx = 0;
    this.vy = 0;
    this.sampleIndex = Math.round(indexFloat);
    this.boostMeter = 0;
    this.drifting = false;
  }

  get forwardSpeed() {
    return this.vx * Math.cos(this.angle) + this.vy * Math.sin(this.angle);
  }

  get speedKmh() {
    return Math.abs(this.forwardSpeed) * KMH_PER_PIXEL;
  }

  // Advance the car one step. `control` is {throttle, steer, drift,
  // boost} with throttle/steer in [-1, 1]; `surface` says whether the
  // car is on tarmac and how far its centre is from the centreline.
  update(dt, control, surface) {
    const P = PHYSICS;
    const fx = Math.cos(this.angle);
    const fy = Math.sin(this.angle);
    let vf = this.vx * fx + this.vy * fy; // forward speed
    let vl = this.vx * -fy + this.vy * fx; // sideways speed, + to the left

    // Steering: authority grows with speed and fades at the very top so
    // the car stays stable flat out; reversing flips the lock.
    const authority = clamp(Math.abs(vf) / 110, 0, 1) * clamp(1.25 - Math.abs(vf) / (P.topSpeed * 1.6), 0.45, 1);
    const direction = vf < -1 ? -1 : 1;
    const yawRate = control.steer * P.steerRate * authority * direction * (control.drift ? 1.22 : 1);
    this.angle += yawRate * dt;
    this.steerVisual += (control.steer * 0.42 - this.steerVisual) * Math.min(1, dt * 10);

    // Engine, brakes and reverse, with the force easing off near the
    // top speed so the car settles instead of bouncing off a hard cap.
    if (control.throttle > 0) {
      const headroom = clamp(1 - vf / P.topSpeed, 0, 1);
      vf += P.engineForce * control.throttle * (0.35 + 0.65 * headroom) * dt;
    } else if (control.throttle < 0) {
      if (vf > 12) vf -= P.brakeForce * dt;
      else vf = Math.max(vf - P.engineForce * 0.7 * dt, -P.reverseTop);
    }

    // Boost: spend the meter for a strong extra push.
    this.boosting = false;
    if (control.boost && this.boostMeter > 0.02 && vf > 40) {
      vf += P.boostForce * dt;
      this.boostMeter = Math.max(0, this.boostMeter - P.boostDrain * dt);
      this.boosting = true;
    }

    // Drag and the off-road penalty.
    let drag = P.drag;
    if (!surface.onRoad) {
      drag += P.offroadDrag;
      if (vf > P.offroadTop) vf = Math.max(P.offroadTop, vf - 320 * dt);
      if (vf < -P.offroadTop * 0.5) vf = -P.offroadTop * 0.5;
    }
    vf -= vf * drag * dt;

    // Grip: sideways velocity decays exponentially; the handbrake's
    // longer time constant is what makes a drift a drift.
    const tau = control.drift && Math.abs(vf) > 120 ? P.driftTau : P.gripTau;
    vl *= Math.exp(-dt / tau);

    this.drifting = Math.abs(vl) > 62 && Math.abs(vf) > 130;
    if (this.drifting) {
      this.driftTime += dt;
      this.boostMeter = Math.min(1, this.boostMeter + P.boostFill * dt * clamp(Math.abs(vl) / 150, 0.4, 1.4));
    } else {
      this.driftTime = 0;
    }
    this.slip = vl;
    this.offroad = !surface.onRoad;

    // Recompose in the (possibly turned) heading and integrate.
    const nfx = Math.cos(this.angle);
    const nfy = Math.sin(this.angle);
    this.vx = nfx * vf + -nfy * vl;
    this.vy = nfy * vf + nfx * vl;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
  }
}

// Simple circle collision between two cars: push them apart along the
// line of centres and trade a little velocity so a nudge costs speed.
export function collideCars(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const minDist = (CAR_LENGTH + CAR_WIDTH) / 2 + 4;
  const d2 = dx * dx + dy * dy;
  if (d2 === 0 || d2 >= minDist * minDist) return;
  const d = Math.sqrt(d2);
  const nx = dx / d;
  const ny = dy / d;
  const push = (minDist - d) / 2;
  a.x -= nx * push;
  a.y -= ny * push;
  b.x += nx * push;
  b.y += ny * push;
  const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (rel < 0) {
    const impulse = -rel * 0.42;
    a.vx -= nx * impulse;
    a.vy -= ny * impulse;
    b.vx += nx * impulse;
    b.vy += ny * impulse;
  }
}
