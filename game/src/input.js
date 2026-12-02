// input.js — keyboard state for the game. Driving uses the arrow keys or
// WASD, Space is the handbrake that breaks the rear loose, Shift spends
// boost, and a few letter keys run the menus. Held keys live in `held`;
// one-shot presses are queued so a fast tap is never lost between frames.

const held = new Set();
const pressedQueue = new Set();

const DRIVING_KEYS = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight',
]);

export function attachInput(windowTarget) {
  windowTarget.addEventListener('keydown', (event) => {
    if (DRIVING_KEYS.has(event.code)) event.preventDefault();
    if (!event.repeat) pressedQueue.add(event.code);
    held.add(event.code);
  });
  windowTarget.addEventListener('keyup', (event) => {
    held.delete(event.code);
  });
  windowTarget.addEventListener('blur', () => {
    held.clear();
  });
}

export function isHeld(code) {
  return held.has(code);
}

// True once per physical press; reading consumes it.
export function wasPressed(code) {
  if (!pressedQueue.has(code)) return false;
  pressedQueue.delete(code);
  return true;
}

export function clearPresses() {
  pressedQueue.clear();
}

// The player's driving control for this frame, in the shape car.js eats:
// throttle and steer in [-1, 1], plus the drift and boost buttons.
export function readDriveControl() {
  const up = isHeld('ArrowUp') || isHeld('KeyW');
  const down = isHeld('ArrowDown') || isHeld('KeyS');
  const left = isHeld('ArrowLeft') || isHeld('KeyA');
  const right = isHeld('ArrowRight') || isHeld('KeyD');
  return {
    throttle: (up ? 1 : 0) - (down ? 1 : 0),
    steer: (right ? 1 : 0) - (left ? 1 : 0),
    drift: isHeld('Space'),
    boost: isHeld('ShiftLeft') || isHeld('ShiftRight'),
  };
}
