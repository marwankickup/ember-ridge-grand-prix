// config.js — every tuning constant for Ember Ridge Grand Prix lives here:
// view size, race format, physics feel, the driver roster and the two
// circuits' control points. Other modules import from this file and hold
// no magic numbers of their own.

export const VIEW_WIDTH = 1280;
export const VIEW_HEIGHT = 800;

export const RACE_LAPS = 3;
export const ROAD_HALF_WIDTH = 74;
export const CAR_LENGTH = 46;
export const CAR_WIDTH = 24;

// Arcade physics. Speeds are world pixels per second; the HUD converts
// with KMH_PER_PIXEL so the speedometer reads like a road car's.
export const KMH_PER_PIXEL = 0.36;
export const PHYSICS = {
  engineForce: 380, // px/s^2 at a standstill, easing off near the top speed
  brakeForce: 620, // px/s^2 while braking from speed
  reverseTop: 130, // px/s backwards
  topSpeed: 535, // px/s on tarmac, about 193 km/h on the dial
  drag: 0.5, // proportional speed loss per second
  steerRate: 2.85, // radians per second at full lock and full authority
  gripTau: 0.075, // seconds for sideways slide to die on tarmac grip
  driftTau: 0.4, // the same with the handbrake held: the tail hangs out
  offroadTop: 245, // px/s the grass and gravel allow
  offroadDrag: 2.1, // extra proportional loss off the road
  boostForce: 520, // px/s^2 while a boost charge burns
  boostFill: 0.4, // boost meter gained per second of clean drift
  boostDrain: 0.55, // boost meter spent per second of boosting
};

// The field. The player is first; the three rivals differ in colour,
// silhouette and skill so a race reads at a glance and plays differently
// each run. skill scales the rival's corner and straight speeds.
export const ROSTER = [
  { name: 'YOU', carName: 'Ember Comet', body: '#ff7a1a', trim: '#ffd23e', shape: 'wedge', skill: 1 },
  { name: 'VERA VOSS', carName: 'Teal Hornet', body: '#12b5a5', trim: '#e8fffb', shape: 'hatch', skill: 0.965 },
  { name: 'KOBALT REYES', carName: 'Violet Saber', body: '#7c4dff', trim: '#ffb3ec', shape: 'coupe', skill: 0.945 },
  { name: 'MIRA SOL', carName: 'Lime Wasp', body: '#9ccc1c', trim: '#263238', shape: 'roadster', skill: 0.925 },
];

// Circuit control points (world pixels). Each loop is smoothed with a
// closed Catmull-Rom spline in track.js. Ember Ridge is a flowing loop
// with one tight hairpin at its south-west; Serpent Canyon wriggles.
export const CIRCUITS = [
  {
    name: 'Ember Ridge Circuit',
    short: 'EMBER RIDGE',
    seed: 1123,
    grass: '#5d7a35',
    grassDark: '#526e2e',
    dirt: '#8a6b46',
    kerb: '#e33e2b',
    scenery: ['pine', 'pine', 'rock', 'cone'],
    points: [
      [430, 940], [640, 560], [1080, 400], [1620, 380], [2010, 560],
      [2070, 900], [1830, 1120], [1990, 1420], [1620, 1630], [1080, 1580],
      [700, 1420], [560, 1180], [330, 1150],
    ],
  },
  {
    name: 'Serpent Canyon Run',
    short: 'SERPENT CANYON',
    seed: 7741,
    grass: '#b39b62',
    grassDark: '#a38c55',
    dirt: '#977950',
    kerb: '#2b7de3',
    scenery: ['cactus', 'rock', 'rock', 'cone'],
    points: [
      [380, 480], [820, 350], [1180, 520], [1010, 830], [1240, 1120],
      [1690, 1010], [2030, 1260], [1900, 1600], [1330, 1680], [880, 1500],
      [520, 1640], [320, 1240], [520, 900], [300, 700],
    ],
  },
];
