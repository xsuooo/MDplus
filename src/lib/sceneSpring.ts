export interface SceneSpring {
  position: number;
  velocity: number;
}

/** A critically damped, bounded camera spring; time is in seconds. */
export function stepSceneSpring(state: SceneSpring, target: number, seconds: number): SceneSpring {
  const dt = Math.max(0, Math.min(seconds, 1 / 30));
  const goal = Math.max(-1, Math.min(target, 1));
  const rate = 16;
  const distance = state.position - goal;
  const slope = state.velocity + rate * distance;
  const decay = Math.exp(-rate * dt);
  // The closed-form solution follows the same curve at any display refresh rate.
  return {
    position: goal + (distance + slope * dt) * decay,
    velocity: (state.velocity - rate * slope * dt) * decay,
  };
}

export function sceneSpringSettled(state: SceneSpring, target: number): boolean {
  return Math.abs(state.position - target) < 0.001 && Math.abs(state.velocity) < 0.006;
}
