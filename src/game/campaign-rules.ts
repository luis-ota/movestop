export const CAMPAIGN_MOVE_SPEED = 4.75;
export const CAMPAIGN_PLAYER_RADIUS = 0.3;
export const CAMPAIGN_WAVE_DELAY_SECONDS = 1.05;
export const CAMPAIGN_FIRE_COOLDOWN = 0.2;
export const CAMPAIGN_EMPTY_FIRE_COOLDOWN = 0.22;

/** Preserve the campaign's real-time subtraction, including a positive rounding remainder. */
export function advanceCampaignFireCooldown(remaining: number, dt: number): number {
  return Math.max(0, remaining - dt);
}

export const damp = (value: number, target: number, rate: number, dt: number): number =>
  value + (target - value) * (1 - Math.exp(-rate * dt));

export function campaignTimeScale(current: number, target: number, dt: number): number {
  const scale = damp(current, target, 9, dt);
  return scale < 0.005 ? 0 : scale;
}

export function campaignStars(seconds: number, par: number): 1 | 2 | 3 {
  return seconds <= par ? 3 : seconds <= par * 1.6 ? 2 : 1;
}
