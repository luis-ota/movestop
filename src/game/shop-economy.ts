import type { PaidWallet } from './payments';

export type PurchaseSource = 'earned' | 'paid';
export interface PurchaseQuote { item: string; source: PurchaseSource; price: number; balance: number }

/** A single balance must cover the whole price; earned coins take priority. */
export function purchaseSource(price: number, earned: number, wallet: PaidWallet, available: boolean, paidEligible = true): PurchaseSource | null {
  if (price <= 0) return null;
  if (earned >= price) return 'earned';
  if (paidEligible && available && !wallet.review && wallet.balance >= price) return 'paid';
  return null;
}
