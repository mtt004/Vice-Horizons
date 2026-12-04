/** Deterministic physics clock with a bounded catch-up budget. */
export const PHYSICS_STEP_SECONDS = 1 / 120;

export function gameplayFrameSeconds(frameSeconds: number): number {
  return Math.max(0, Math.min(frameSeconds, 0.1));
}

export interface FixedStepResult {
  remainder: number;
  steps: number;
  droppedTime: boolean;
}

export function advanceFixedSteps(
  remainder: number,
  frameSeconds: number,
  step: number,
  maxSteps: number,
  integrate: (dt: number) => void,
): FixedStepResult {
  let pending = remainder + gameplayFrameSeconds(frameSeconds);
  let steps = 0;
  while (pending + 1e-10 >= step && steps < maxSteps) {
    integrate(step);
    pending -= step;
    steps++;
  }
  const droppedTime = pending + 1e-10 >= step;
  if (droppedTime) pending %= step;
  return { remainder: Math.max(0, pending), steps, droppedTime };
}
