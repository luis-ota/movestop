import '../src/main';
import { paidWallet, syncPayments } from '../src/game/payments';

// In-memory test data only; the fixture does not create or persist entitlements.
Object.assign(window, { fixturePaidWallet: paidWallet(), fixtureSyncPayments: syncPayments });
