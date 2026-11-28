/** Server-owned purchase definitions. Never accept prices or rewards from a client. */
export const PAYMENT_PACKS = {
  'pack-500': { name: 'KOBAN', amount: 490, coins: 500, items: [] as string[] },
  'pack-1300': { name: 'BOLSO', amount: 990, coins: 1300, items: [] as string[] },
  'pack-3200': { name: 'ARSENAL', amount: 2490, coins: 3200, items: [] as string[] },
  'pack-founder': { name: 'FOUNDER PACK', amount: 1990, coins: 1500, items: ['skin-daimyo', 'theme-neon', 'trail-plasma'] },
} as const;

export type PaymentPackId = keyof typeof PAYMENT_PACKS;
export function isPaymentPack(value: unknown): value is PaymentPackId {
  return typeof value === 'string' && Object.hasOwn(PAYMENT_PACKS, value);
}
