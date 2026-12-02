// race.js — the running race: grid, countdown, laps, positions, timing.
// Cars carry their own physics (car.js); this class keeps the score.
// Progress is measured in centreline samples travelled since the grid,
// unwrapped across the start line, so a lap is exactly one track-length
// of progress and the order is a sort away. Events (lights, laps,
// finishes) are queued for main.js to turn into sound and banners.

import { RACE_LAPS, ROSTER } from './config.js';
import { Car, collideCars } from './car.js';
import { AiDriver } from './ai.js';

const GRID_SLOTS = [
  { back: 16, lateral: -27 },
  { back: 16, lateral: 27 },
  { back: 40, lateral: -27 },
  { back: 40, lateral: 27 },
];
const GRID_ORDER = [1, 2, 3, 0]; // roster indices per slot: the player starts last

export class Race {
  constructor(track) {
    this.track = track;
    this.state = 'countdown'; // countdown -> running -> finished
    this.countdownT = 3.4;
    this.lightsShown = 0;
    this.time = 0;
    this.events = [];
    this.cars = ROSTER.map((driver, i) => new Car(driver, i));
    this.drivers = ROSTER.map((driver, i) => (i === 0 ? null : new AiDriver(driver, i * 2.39)));
    this.progress = new Map(); // car -> continuous samples travelled
    this.prevIndex = new Map(); // car -> centreline sample last frame
    this.lapMark = new Map(); // car -> progress at which the current lap ends
    this.lapStart = new Map(); // car -> race time the current lap began
    this.lapTimes = new Map(); // car -> [lap times]
    this.finishTime = new Map(); // car -> total time, once finished
    this.wrongWayT = 0;

    GRID_ORDER.forEach((rosterIndex, slot) => {
      const car = this.cars[rosterIndex];
      const { back, lateral } = GRID_SLOTS[slot];
      car.placeOnGrid(track, track.count - back, lateral);
      this.progress.set(car, -back);
      this.prevIndex.set(car, car.sampleIndex);
      this.lapMark.set(car, track.count);
      this.lapStart.set(car, 0);
      this.lapTimes.set(car, []);
    });
    this.player = this.cars[0];
  }

  get playerProgress() {
    return this.progress.get(this.player);
  }

  lapsDone(car) {
    return this.lapTimes.get(car).length;
  }

  currentLap(car) {
    return Math.min(this.lapsDone(car) + 1, RACE_LAPS);
  }

  bestLap(car) {
    const times = this.lapTimes.get(car);
    return times.length ? Math.min(...times) : Infinity;
  }

  // Order: finishers by time, then everyone else by progress.
  standings() {
    return [...this.cars].sort((a, b) => {
      const fa = this.finishTime.get(a);
      const fb = this.finishTime.get(b);
      if (fa !== undefined && fb !== undefined) return fa - fb;
      if (fa !== undefined) return -1;
      if (fb !== undefined) return 1;
      return this.progress.get(b) - this.progress.get(a);
    });
  }

  playerPosition() {
    return this.standings().indexOf(this.player) + 1;
  }

  update(dt, playerControl) {
    if (this.state === 'countdown') {
      this.countdownT -= dt;
      const lit = this.countdownT > 2.4 ? 1 : this.countdownT > 1.6 ? 2 : this.countdownT > 0.8 ? 3 : 4;
      if (lit !== this.lightsShown) {
        this.lightsShown = lit;
        this.events.push({ type: lit < 4 ? 'light' : 'go' });
      }
      if (this.countdownT <= 0) {
        this.state = 'running';
        for (const car of this.cars) this.lapStart.set(car, 0);
      }
      return; // nobody moves until the lights go out
    }
    if (this.state === 'finished') dt *= 0.25; // the field rolls home in slow motion
    this.time += dt;

    // Controls: the player's from input, the rivals' from their drivers.
    const controls = this.cars.map((car, i) => {
      if (i === 0) return this.finishTime.has(car) ? cruiseControl(car) : playerControl;
      const ai = this.drivers[i];
      if (this.finishTime.has(car)) return cruiseControl(car);
      return ai.control(dt, car, this.track, {
        playerProgress: this.playerProgress,
        myProgress: this.progress.get(car),
      });
    });

    // Physics and surface for every car. The surface lookup uses last
    // frame's sample as its hint; one frame of lag on the grass edge is
    // invisible at these speeds.
    for (let i = 0; i < this.cars.length; i++) {
      const car = this.cars[i];
      const near = this.track.nearest(car.x, car.y, car.sampleIndex);
      car.update(dt, controls[i], { onRoad: this.track.isOnRoad(near.dist) });
    }
    for (let i = 0; i < this.cars.length; i++) {
      for (let j = i + 1; j < this.cars.length; j++) collideCars(this.cars[i], this.cars[j]);
    }

    // Progress, laps and finishes, from each car's fresh position.
    let playerMovingBackwards = false;
    for (const car of this.cars) {
      const near = this.track.nearest(car.x, car.y, car.sampleIndex);
      car.sampleIndex = near.index;
      let delta = near.index - this.prevIndex.get(car);
      const n = this.track.count;
      if (delta > n / 2) delta -= n;
      if (delta < -n / 2) delta += n;
      this.prevIndex.set(car, near.index);
      const after = this.progress.get(car) + delta;
      this.progress.set(car, after);
      if (car === this.player && delta < -0.5 && this.state === 'running') playerMovingBackwards = true;

      while (after >= this.lapMark.get(car) && !this.finishTime.has(car)) {
        const lapTime = this.time - this.lapStart.get(car);
        this.lapTimes.get(car).push(lapTime);
        this.lapStart.set(car, this.time);
        this.lapMark.set(car, this.lapMark.get(car) + this.track.count);
        if (car === this.player) this.events.push({ type: 'lap', lap: this.lapsDone(car), lapTime });
        if (this.lapsDone(car) >= RACE_LAPS && this.state === 'running') {
          this.finishTime.set(car, this.time);
          if (car === this.player) {
            this.events.push({ type: 'finish', position: this.playerPosition() });
            this.state = 'finished';
          }
        }
      }
    }
    this.wrongWayT = playerMovingBackwards ? this.wrongWayT + dt : 0;
  }
}

// A finished car just rolls on gently so the results scene stays alive.
function cruiseControl(car) {
  return { throttle: car.forwardSpeed > 130 ? 0 : 0.5, steer: 0, drift: false, boost: false };
}
