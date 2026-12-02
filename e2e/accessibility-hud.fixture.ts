import { UI } from '../src/ui/ui';
import { OnlineUI } from '../src/ui/online';
import { createDuelForfeit } from '../src/ui/duel-forfeit';
import { loadSave } from '../src/game/save';
import { loadControls } from '../src/game/control-preferences';
import { installKeyboardMapping } from '../src/game/keyboard-mapping';
import { reducedMotionEnabled } from '../src/game/settings';
import type { DuelPlayerSnapshot } from '../src/shared/duel';

const save = loadSave(), controls = loadControls();
const actions: string[] = [];
let mode = '';
const ui = new UI(document.querySelector('#ui')!, () => save, new Proxy({
  pause: () => { mode = ''; ui.showPause(); },
  resume: () => { mode = 'campaign'; ui.showHUD(); },
  toggleEconomy: () => { save.economy = !save.economy; ui.showPause(); },
  // Record raw UI requests, including idle releases that the live source mixer drops.
  touchFire: (on: boolean) => actions.push(`fire:${on}`),
  touchSlash: () => actions.push('slash'), touchParry: () => actions.push('parry'),
  touchDash: () => actions.push('dash'), touchSpecial: () => actions.push('iai'),
  fullscreen: () => actions.push('fullscreen'),
}, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) }) as never, controls, () => save);
const online = new OnlineUI(document.querySelector('#online-ui')!, new Proxy({}, { get: () => () => {} }) as never, () => save.accessibility.keys, () => controls.mouse);
installKeyboardMapping(window, () => mode, () => save.accessibility.keys, undefined, on => actions.push(`keyFire:${on}`));
for (const type of ['keydown', 'keyup']) {
  window.addEventListener(type, event => {
    if (event.target === window && event instanceof KeyboardEvent && !event.isTrusted) actions.push(`${type}:${event.code}`);
  });
}
const player: DuelPlayerSnapshot = { id: 'local', side: 0, name: 'Local', skin: '', x: 0, z: 0, angle: 0, hp: 1, ammo: 5, focus: 100, alive: true, invuln: 0, dash: 1, parry: 1, firing: false };
const show = (kind: 'campaign' | 'boss' | 'duel') => {
  mode = kind;
  if (kind === 'duel') {
    ui.hideScreens();
    online.showDuel();
    document.body.classList.add('playing', 'duel');
    document.querySelector('.online-forfeit')?.remove();
    document.querySelector('.online-foe-group')!.append(createDuelForfeit(() => actions.push('leave')));
    online.updateDuel({ t: 'snapshot', tick: 30, serverTime: 30, round: 3, score: [1, 1], state: 'live', stateTimer: 0, timeScale: 1, lastWinner: null, matchWinner: null, players: [player, { ...player, id: 'foe', side: 1, name: 'Long opponent name' }], bullets: [] }, 'local', 245);
  } else {
    online.hide();
    document.body.classList.remove('duel');
    ui.showHUD();
    ui.updateHud({ ammo: 0, radar: [], playerX: 0, playerZ: 0, playerAngle: 0, enemies: 4, wave: 2, waves: 3, fragments: 2, fragmentsTotal: 3, time: 120, timeScale: 0.35, hp: 2, maxHp: 3, dash: 0.5, parry: 0.5, fireCooldown: 0, slashCooldown: 0, unarmed: true, focus: 100, bossHp: 9, bossMax: kind === 'boss' ? 14 : 0, bossName: 'THE CLOCKMAKER' });
  }
  ui.flashHit();
  ui.flashSpecial();
};
Object.assign(window, { fixture: { show, ui, save, actions, motion: () => reducedMotionEnabled(save.accessibility.reducedMotion, matchMedia('(prefers-reduced-motion: reduce)').matches) } });
