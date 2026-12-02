# Ember Ridge Grand Prix

[![make.fun · best-racing-game-20261202-2000](https://make.fun/badge/best-racing-game-20261202-2000.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![rank](https://make.fun/badge/best-racing-game-20261202-2000/marwankickup/ember-ridge-grand-prix/rank.svg)](https://make.fun/bounty/best-racing-game-20261202-2000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)
[![reward](https://make.fun/badge/best-racing-game-20261202-2000/marwankickup/ember-ridge-grand-prix/reward.svg)](https://make.fun/bounty/best-racing-game-20261202-2000?utm_source=github&utm_medium=readme&utm_campaign=best-racing-game-20261202-2000)

A top-down circuit racer in plain static files: three laps against three
rival drivers on two hand-drawn circuits, with drift physics, a boost
meter that drifting charges, live lap/position/speed instruments and a
circuit map. No libraries, no build step, no network — open `game/` in a
browser and race.

Entered in the make.fun bounty
[best-racing-game-20261202-2000](https://make.fun/bounty/best-racing-game-20261202-2000).

## Play

Serve the folder any way you like, for example:

```
npx serve game
```

or open the hosted page. Controls:

- **WASD / arrow keys** — steer, accelerate, brake and reverse
- **SPACE** — handbrake: break the rear loose into a drift (drifting charges boost)
- **SHIFT** — spend boost
- **R** — reset the car onto the racing line after a spin
- **1 / 2 / click a card** — choose a circuit on the menu, **ENTER** to race
- **M** — back to the menu

## The circuits

- **Ember Ridge Circuit** — a flowing loop through pine country with one
  tight hairpin at its south-west corner that rewards braking early.
- **Serpent Canyon Run** — a wriggling canyon course where the road
  changes direction too often to ever settle at full throttle.

## Layout

- `game/index.html` — the page; everything hangs off it.
- `game/src/` — the game's own source, one job per file: `config.js`
  (tuning and the circuits), `track.js` (spline geometry and scenery),
  `car.js` (physics), `ai.js` (the rival drivers), `race.js` (laps,
  positions, timing), `render.js` (track, cars, HUD, screens),
  `audio.js` (synthesised engine and beeps), `input.js`, `util.js`,
  and `main.js` to wire it together.
- `screenshots/` — four renders of the game itself, taken by its maker.
- `main.ts` — the hand-in program: copies `game/` and `screenshots/` to
  the output directory and writes `dossier.json` with the vendored
  library in `vendor/makefun-game.ts` (the kit's copy, unchanged).

## License

MIT — see `LICENSE`.
