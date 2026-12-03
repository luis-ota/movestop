/** Offline projection rules. Do not silently change these when the campaign par changes. */
export const LEVEL_ONE_SCORE_RULES = Object.freeze({
  id: 'level-one-active-ticks-v1', level: 1, difficulty: 'normal', tickRate: 60,
  maxTicks: 3600, threeStarMs: 30_000, twoStarMs: 48_000,
} as const);

/**
 * Only pass a trusted simulator's observed outcome. This calculation does not
 * verify gameplay, authorize a result, or accept client-reported scores.
 */
export function projectLevelOneScore(outcome: { kind: string; ticks: number } | null) {
  const rules = LEVEL_ONE_SCORE_RULES;
  if (outcome?.kind !== 'clear' || !Number.isSafeInteger(outcome.ticks) ||
      outcome.ticks < 1 || outcome.ticks > rules.maxTicks) return null;
  const elapsedMs = Math.ceil((outcome.ticks * 1000) / rules.tickRate);
  const stars = elapsedMs <= rules.threeStarMs ? 3 : elapsedMs <= rules.twoStarMs ? 2 : 1;
  return { ruleset: rules.id, elapsedMs, stars } as const;
}
