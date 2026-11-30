import { describe, expect, test } from 'bun:test';
import { DEFAULT_OWNED, SKINS, THEMES, TRAILS, UPGRADES } from '../src/game/catalog';
import { STRIPE_ENABLED, buyPaidItem, observePayments, purchasePack, recoveryKey, restorePayments, syncPayments } from '../src/game/payments';
import { purchaseSource } from '../src/game/shop-economy';

describe('earned-only shop', () => {
  test('purchase source never combines balances and prefers earned coins', () => {
    const wallet = { balance: 500, items: [], review: false };
    expect(purchaseSource(420, 420, wallet, true)).toBe('earned');
    expect(purchaseSource(420, 100, wallet, true)).toBe('paid');
    expect(purchaseSource(420, 100, wallet, false)).toBeNull();
    expect(purchaseSource(600, 100, wallet, true)).toBeNull();
    expect(purchaseSource(420, 100, { ...wallet, review: true }, true)).toBeNull();
    expect(purchaseSource(420, 100, wallet, true, false)).toBeNull();
    expect(purchaseSource(0, 100, wallet, true)).toBeNull();
  });
  test('all non-default items have a positive earned-coin price', () => {
    for (const item of [...SKINS, ...THEMES, ...TRAILS, ...UPGRADES]) {
      if (!DEFAULT_OWNED.includes(item.id)) expect(item.price).toBeGreaterThan(0);
    }
    expect(SKINS.find((item) => item.id === 'skin-daimyo')?.price).toBe(800);
  });

  test('disabled client payment functions do not touch browser storage or network', async () => {
    if (STRIPE_ENABLED) {
      const run = Bun.spawnSync([process.execPath, 'test', 'tests/earned-shop.test.ts'], {
        env: { ...process.env, VITE_STRIPE_ENABLED: '0' }, timeout: 30_000,
      });
      if (run.exitCode !== 0) throw new Error(new TextDecoder().decode(run.stderr));
      expect(run.exitCode).toBe(0);
      return;
    }
    // No browser globals are installed: touching storage, window, crypto, or fetch
    // before the disabled gate would reject or throw rather than pass this test.
    observePayments(() => { throw new Error('Unexpected wallet notification'); });
    expect(await syncPayments()).toEqual([]);
    await expect(purchasePack({ id: 'pack-founder' })).rejects.toThrow('unavailable');
    await expect(buyPaidItem('skin-kitsune')).rejects.toThrow('unavailable');
    await expect(restorePayments('a'.repeat(64))).rejects.toThrow('unavailable');
    expect(() => recoveryKey()).toThrow('unavailable');
  });
});
