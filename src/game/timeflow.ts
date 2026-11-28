/**
 * The time rule (pure): the world clock runs at full speed while the player
 * moves or dashes, and stops when the player stands still.
 *
 * Actions count as moving a little (issue #7). A slash, a shot, a parry or
 * the special starts an "action pulse": while it lasts the world runs at
 * ACTION_TIME_SCALE. Each pulse lasts as long as the action's own cooldown,
 * so chaining actions while standing still keeps the world running at that
 * pace. Slashing in place to travel, or stacking shots in a frozen world,
 * always gives enemies time to answer.
 */

/** World speed during an action pulse (1 = walking). */
export const ACTION_TIME_SCALE = 0.6;
/** The world jumps to at least this speed the instant an action starts, so the pulse is felt at once. */
export const ACTION_KICK = 0.35;
/** Below this the world counts as fully stopped. */
export const STOPPED_BELOW = 0.005;
/** World speed cap during slow motion. */
export const SLOWMO_SCALE = 0.18;

export interface TimeFlowInput {
  moving: boolean;
  dashing: boolean;
  /** real seconds left on the current action pulse */
  actionPulse: number;
  /** a parry guard is up (its window runs on the world clock, so it must keep time running) */
  guarding: boolean;
  /** real seconds of slow motion left */
  slowmo: number;
}

/** The world speed the time scale eases toward this frame. */
export function targetTimeScale(input: TimeFlowInput): number {
  let target = input.moving || input.dashing ? 1 : input.actionPulse > 0 || input.guarding ? ACTION_TIME_SCALE : 0;
  if (input.slowmo > 0) target = Math.min(target, SLOWMO_SCALE);
  return target;
}
