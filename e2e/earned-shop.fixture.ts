import { UI } from '../src/ui/ui';
import { defaultSave } from '../src/game/save';

const save = defaultSave();
const actions = new Proxy({}, { get: () => () => false });
const ui = new UI(document.querySelector('#ui')!, () => save, actions as never);
Object.assign(window, { fixtureUI: ui, fixtureSave: save });
ui.showShop();
