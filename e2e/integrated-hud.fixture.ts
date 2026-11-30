import { UI } from '../src/ui/ui';
import { OnlineUI } from '../src/ui/online';
import { defaultSave } from '../src/game/save';
import { loadControls } from '../src/game/control-preferences';
import { createDuelForfeit } from '../src/ui/duel-forfeit';

const save = defaultSave();
const ui = new UI(document.querySelector('#ui')!, () => save, new Proxy({}, { get: () => () => {} }) as never, loadControls(), () => save);
const online = new OnlineUI(document.querySelector('#online-ui')!, new Proxy({}, { get: () => () => {} }) as never);
Object.assign(window, { fixtureUI: ui, fixtureOnline: online, createDuelForfeit });
