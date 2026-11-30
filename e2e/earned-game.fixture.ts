import '../src/main';
import { paidWallet, syncPayments } from '../src/game/payments';
import { findItem } from '../src/game/catalog';

// In-memory test data only; the fixture does not create or persist entitlements.
Object.assign(window, { fixturePaidWallet: paidWallet(), fixtureGetPaidWallet: paidWallet, fixtureSyncPayments: syncPayments, fixtureFindItem: findItem });
