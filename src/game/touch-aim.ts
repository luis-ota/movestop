import type { CampaignInput } from './campaign-input';
import type { DuelInput } from '../multiplayer/duel-input';

/** Aim ownership is independent from the UI's aggregated touch-fire state. */
export function setTouchAim(campaign: CampaignInput, duel: DuelInput | null, x: number, z: number): void {
  if (duel) duel.setAim(x, z, 'touch');
  else campaign.setAim('touch', x, z);
}
