// track.js — a circuit is a closed Catmull-Rom spline through the control
// points in config.js, sampled densely once at load. Everything that
// needs the road (physics, AI, race progress, rendering) asks this class:
// where is the centreline, how far off it is a point, what does the
// corner ahead look like. Scenery is scattered here too, seeded, so the
// same trees stand in the same places on every visit.

import { ROAD_HALF_WIDTH } from './config.js';
import { TAU, makeRng } from './util.js';

const SAMPLES_PER_SEGMENT = 56;

// One point of the smoothed centreline: position, unit tangent and the
// distance travelled from the start line to reach it.
function buildSamples(points) {
  const samples = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p0 = points[(i + n - 1) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    for (let j = 0; j < SAMPLES_PER_SEGMENT; j++) {
      const t = j / SAMPLES_PER_SEGMENT;
      const t2 = t * t;
      const t3 = t2 * t;
      const x = 0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y = 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      samples.push({ x, y, tx: 0, ty: 0, dist: 0 });
    }
  }
  let travelled = 0;
  for (let i = 0; i < samples.length; i++) {
    const cur = samples[i];
    const nxt = samples[(i + 1) % samples.length];
    const prv = samples[(i + samples.length - 1) % samples.length];
    const dx = nxt.x - prv.x;
    const dy = nxt.y - prv.y;
    const len = Math.hypot(dx, dy) || 1;
    cur.tx = dx / len;
    cur.ty = dy / len;
    cur.dist = travelled;
    travelled += Math.hypot(nxt.x - cur.x, nxt.y - cur.y);
  }
  return { samples, length: travelled };
}

export class Track {
  constructor(definition) {
    this.name = definition.name;
    this.short = definition.short;
    this.theme = definition;
    const { samples, length } = buildSamples(definition.points);
    this.samples = samples;
    this.count = samples.length;
    this.length = length;
    this.halfWidth = ROAD_HALF_WIDTH;
    this.spacing = length / this.count; // average world px per sample

    // World bounds with room around the road for scenery and the camera.
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of samples) {
      minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
      minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y);
    }
    const margin = 300;
    this.bounds = { minX: minX - margin, minY: minY - margin, maxX: maxX + margin, maxY: maxY + margin };
    this.scenery = this.scatterScenery(definition);
  }

  // Position and heading at a fractional sample index, wrapping around.
  pointAt(indexFloat) {
    const n = this.count;
    const wrapped = ((indexFloat % n) + n) % n;
    const i0 = Math.floor(wrapped);
    const i1 = (i0 + 1) % n;
    const f = wrapped - i0;
    const a = this.samples[i0];
    const b = this.samples[i1];
    let tx = a.tx + (b.tx - a.tx) * f;
    let ty = a.ty + (b.ty - a.ty) * f;
    const len = Math.hypot(tx, ty) || 1;
    return {
      x: a.x + (b.x - a.x) * f,
      y: a.y + (b.y - a.y) * f,
      tx: tx / len,
      ty: ty / len,
    };
  }

  // The centreline sample nearest to (x, y). The search starts at the
  // hint (where the car was last frame) and walks outward, which keeps
  // it cheap and stops it snapping across a hairpin to the other leg.
  nearest(x, y, hint = 0) {
    const n = this.count;
    let best = ((hint % n) + n) % n;
    let bestD2 = Infinity;
    const d2 = (i) => {
      const s = this.samples[i];
      const dx = s.x - x;
      const dy = s.y - y;
      return dx * dx + dy * dy;
    };
    bestD2 = d2(best);
    for (let step = 1; step <= 90; step++) {
      const fwd = (best + 1) % n;
      const back = (best + n - 1) % n;
      const df = d2(fwd);
      const db = d2(back);
      if (df < bestD2 && df <= db) { best = fwd; bestD2 = df; }
      else if (db < bestD2) { best = back; bestD2 = db; }
      else break;
    }
    // Widen once with a coarse global pass if the walk ended far away
    // (a teleport, a reset, the first frame): the nearest coarse sample
    // seeds a second local walk.
    if (bestD2 > 260 * 260) {
      let coarse = best;
      let coarseD2 = bestD2;
      for (let i = 0; i < n; i += 16) {
        const dd = d2(i);
        if (dd < coarseD2) { coarseD2 = dd; coarse = i; }
      }
      let walk = coarse;
      let walkD2 = coarseD2;
      for (let step = 0; step < 40; step++) {
        const fwd = (walk + 1) % n;
        const back = (walk + n - 1) % n;
        const df = d2(fwd);
        const db = d2(back);
        if (df < walkD2 && df <= db) { walk = fwd; walkD2 = df; }
        else if (db < walkD2) { walk = back; walkD2 = db; }
        else break;
      }
      if (walkD2 < bestD2) { best = walk; bestD2 = walkD2; }
    }
    const s = this.samples[best];
    const lateral = (x - s.x) * -s.ty + (y - s.y) * s.tx; // + is left of travel
    return { index: best, dist: Math.sqrt(bestD2), lateral };
  }

  // Signed bend of the road between two sample indices, in radians:
  // how much the heading changes. The AI brakes on this.
  bendBetween(fromIndex, toIndex) {
    const a = this.samples[((fromIndex % this.count) + this.count) % this.count];
    const b = this.samples[((toIndex % this.count) + this.count) % this.count];
    return Math.atan2(a.tx * b.ty - a.ty * b.tx, a.tx * b.tx + a.ty * b.ty);
  }

  // Decorative set dressing outside the road: trees, rocks, cacti and
  // tyre stacks, placed by rejection sampling against the centreline.
  scatterScenery(definition) {
    const rng = makeRng(definition.seed);
    const items = [];
    const { minX, minY, maxX, maxY } = this.bounds;
    let guard = 0;
    while (items.length < 240 && guard < 6000) {
      guard++;
      const x = minX + rng() * (maxX - minX);
      const y = minY + rng() * (maxY - minY);
      const near = this.nearest(x, y, Math.floor(rng() * this.count));
      if (near.dist < this.halfWidth + 46) continue; // keep the road clear
      if (near.dist > 620) continue; // dress the neighbourhood, not the void
      const kind = definition.scenery[Math.floor(rng() * definition.scenery.length)];
      items.push({ x, y, kind, size: 0.7 + rng() * 0.9, rot: rng() * TAU });
    }
    return items;
  }

  isOnRoad(dist) {
    return dist <= this.halfWidth + 6;
  }
}

export function buildTracks(definitions) {
  return definitions.map((d) => new Track(d));
}
