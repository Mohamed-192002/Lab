/** Shared animation timeline in seconds (at 1× speed); every view reads the same clock. */
export const T = { approach: 1.6, shake: 3.2, brk: 4.4, rearr: 5.6, done: 8.0, end: 9.6 };

export const clamp = (v: number) => Math.min(1, Math.max(0, v));
export const ease = (v: number) => (v < 0.5 ? 2 * v * v : 1 - (-2 * v + 2) ** 2 / 2);
export const smooth = (v: number) => { const x = clamp(v); return x * x * (3 - 2 * x); };

/**
 * A clock that runs faster as the reaction heats up: speed(t) = 1 + k·heatUp(t), integrated exactly.
 * Use it instead of `t * speed` in sin()/motion: multiplying by a changing speed makes the phase jump (shaking).
 */
export function heatClock(t: number, k: number) {
  const a = T.approach;
  const d = T.done - T.approach;
  const u = clamp((t - a) / d);
  // ∫ smooth(u) du = u³ − u⁴/2
  const ramp = d * (u ** 3 - u ** 4 / 2) + Math.max(0, t - T.done);
  return t + k * ramp;
}

/** 0 → 1 while the reaction runs (from the collision to the products). */
export const progress = (t: number) => ease(clamp((t - T.shake) / (T.done - T.shake)));
