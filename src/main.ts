import './style.css';
import { Game, type GameResult, type Loadout } from './game/game';
import * as systems from './game/systems';
import { UI, placeCrosshair, type DeathView, type UIActions, type WinView } from './ui/ui';
import { loadSave, persist } from './game/save';
import { DEFAULT_SKIN, DEFAULT_THEME, DEFAULT_TRAIL, findItem, findPack, findSkin, findTheme, findTrail, REVIVE_COST, REVIVE_COST_STEP } from './game/catalog';
import { LEVELS } from './game/levels';
import { isDifficulty, type Difficulty } from './game/difficulty';
import { audio } from './game/audio';
import { purchasePack, paidWallet, observePayments, buyPaidItem, paymentsAvailable } from './game/payments';
import { purchaseSource, type PurchaseQuote } from './game/shop-economy';
import { DuelClient, type DuelEndInfo } from './multiplayer/duel-client';
import { DuelInput } from './multiplayer/duel-input';
import { ControllerInput, ControllerPoller } from './game/controller-input';
import { CampaignInput } from './game/campaign-input';
import { setTouchAim } from './game/touch-aim';
import type { OnlineUI } from './ui/online';
import { createDuelForfeit } from './ui/duel-forfeit';
import type { DuelSnapshot } from './shared/duel';
import { LEADERBOARD_PATH } from './shared/leaderboard';
import { installKeyboardMapping } from './game/keyboard-mapping';
import { guardGlobalKeyDown } from './game/keyboard-context';
import { loadControls, padKey } from './game/control-preferences';
import { installMouseInput } from './game/mouse-input';
import { reducedMotionEnabled } from './game/settings';
import { shouldShowFirstPlayTutorial, TutorialPreference } from './game/tutorial-preferences';
import type { FirstPlayTutorial } from './ui/first-play-tutorial';
import { tutorialController, type TutorialBindings, type TutorialInteraction } from './ui/tutorial-model';

try {
  await document.fonts.load('700 120px "Noto Serif JP"');
} catch {
  /* banner textures fall back to system serif */
}

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui') as HTMLElement;
const onlineRoot = document.getElementById('online-ui') as HTMLElement;

const save = loadSave();
const controls = loadControls();
const tutorialPreference = new TutorialPreference();
let firstPlayTutorial: FirstPlayTutorial | null = null;
let tutorialLoading = false;
let tutorialLastInteraction: TutorialInteraction = null;
let reviveCount = 0;
let currentLevelId = 1;
let lastDeath: DeathView | null = null;
let lastWin: WinView | null = null;
let onlineUI: OnlineUI | null = null;
let onlineUIPromise: Promise<OnlineUI> | null = null;
let onlineOpenGen = 0;
let duelClient: DuelClient | null = null;
let duelInput: DuelInput | null = null;
let duelActive = false;
let releaseKeyboard = () => {};
let duelResultShown = false;
let duelGeneration = 0;
let lastRoomCode: string | null = null;
let duelLocalId = '';
let lastDuelScore: [number, number] = [0, 0];
let lastQueueAt = 0;

function effectiveSave() {
  const owned = [...new Set([...save.owned, ...paidWallet().items])];
  const selected = (id: string, type: 'skin' | 'theme' | 'trail', fallback: string) =>
    owned.includes(id) && findItem(id)?.type === type ? id : fallback;
  return { ...save, owned, skin: selected(save.skin, 'skin', DEFAULT_SKIN),
    theme: selected(save.theme, 'theme', DEFAULT_THEME), trail: selected(save.trail, 'trail', DEFAULT_TRAIL) };
}

function buildLoadout(): Loadout {
  const effective = effectiveSave();
  return {
    skin: findSkin(effective.skin),
    theme: findTheme(effective.theme),
    trail: findTrail(effective.trail),
    upgrades: effective.owned.filter((id) => findItem(id)?.type === 'upgrade'),
    difficulty: save.difficulty,
  };
}

function setDifficulty(value: Difficulty): void {
  if (!isDifficulty(value) || value === save.difficulty) return;
  save.difficulty = value;
  persist(save);
  game.setLoadout(buildLoadout());
  if (game.getState() === 'briefing') {
    game.startLevel(game.getLevelIndex(), false);
  }
}

let triedAutoFullscreen = false;

/**
 * Phones held sideways lose part of the game under the browser bar (#9).
 * The first time a touch player starts a level, go fullscreen: it has to
 * happen inside that tap (browsers only allow it from a user gesture). Once
 * per session, so a player who leaves fullscreen is not pulled back in; an
 * installed app (Home Screen) is already fullscreen and is left alone.
 */
function enterFullscreenOnFirstPlay(): void {
  if (triedAutoFullscreen || !document.body.classList.contains('touch')) return;
  triedAutoFullscreen = true;
  const installed = window.matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches;
  const doc = document as Document & { webkitFullscreenElement?: Element | null };
  if (installed || doc.fullscreenElement || doc.webkitFullscreenElement) return;
  const root = document.documentElement;
  if (!root.requestFullscreen) return; // iPhone Safari: Home Screen is the way (see toggleFullscreen)
  root
    .requestFullscreen({ navigationUI: 'hide' })
    .then(() => {
      const orientation = screen.orientation as ScreenOrientation & { lock?: (o: 'landscape') => Promise<void> };
      return orientation.lock?.('landscape');
    })
    .catch(() => {
      /* refused or unsupported: the fullscreen button stays available */
    });
}

async function toggleFullscreen(): Promise<void> {
  const root = document.documentElement as HTMLElement & {
    webkitRequestFullscreen?: () => void;
  };
  const doc = document as Document & {
    webkitFullscreenElement?: Element | null;
    webkitExitFullscreen?: () => void;
  };
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);

  try {
    if (doc.fullscreenElement || doc.webkitFullscreenElement) {
      if (doc.exitFullscreen) await doc.exitFullscreen();
      else doc.webkitExitFullscreen?.();
      return;
    }
    if (!root.requestFullscreen && isIOS) {
      ui.toast('No iPhone, adicione à Tela de Início e abra por lá para jogar em tela cheia.', true);
      return;
    }
    if (root.requestFullscreen) await root.requestFullscreen({ navigationUI: 'hide' });
    else if (root.webkitRequestFullscreen) root.webkitRequestFullscreen();
    else {
      ui.toast('Use o menu do navegador para ativar tela cheia e gire o celular.', true);
      return;
    }

    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (orientation: 'landscape') => Promise<void>;
    };
    try {
      await orientation.lock?.('landscape');
    } catch {
      /* iOS and some browsers do not expose orientation locking. */
    }
  } catch {
    ui.toast('Não foi possível ativar a tela cheia. Use o menu do navegador e gire o celular.', true);
  }
}

function syncFullscreenButton(): void {
  const doc = document as Document & { webkitFullscreenElement?: Element | null };
  const full = Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
  document.querySelectorAll<HTMLElement>('[data-touch="fullscreen"]').forEach((button) => {
    button.setAttribute('aria-label', full ? 'Exit fullscreen' : 'Fullscreen');
    button.classList.toggle('is-full', full);
  });
}

document.addEventListener('fullscreenchange', syncFullscreenButton);
document.addEventListener('webkitfullscreenchange', syncFullscreenButton);
window.addEventListener('pointerdown', (event) => {
  tutorialLastInteraction = event.pointerType === 'touch' ? 'touch' : 'mouse';
}, { capture: true, passive: true });
window.addEventListener('keydown', () => {
  tutorialLastInteraction = 'keyboard';
}, { capture: true, passive: true });

let ui!: UI;
let game!: Game;

game = new Game(
  canvas,
  {
    onHud: (hud) => {
      ui?.updateHud(hud);
    },
    onLevelReady: (info) => {
      currentLevelId = info.level.id;
      reviveCount = 0;
      ui.setLevel(info.level.id);
      ui.showBriefing(info);
    },
    onWave: (wave, waves, boss) => {
      if (boss) ui.toast('Chefe · O Relojoeiro', true);
      else if (wave > 1) ui.toast(`Onda ${wave}/${waves}`);
    },
    onWin: (result) => handleWin(result),
    onDeath: (result) => handleDeath(result),
    onPlayerHit: () => ui.flashHit(),
    onSpecial: () => ui.flashSpecial(),
    onDeflect: () => ui.flashDeflect(),
  },
  buildLoadout(),
);

const campaignInputs = new CampaignInput(game);
let mouseFireTarget: 'campaign' | 'duel' | null = null;
const mouseInput = installMouseInput(window, canvas, () => duelActive ? Boolean(duelInput) : game.getState() === 'playing' && ui.getActiveScreen() === 'hud', () => controls.mouse, {
  aim: (x, y) => { if (duelActive && duelInput) { const aim = game.screenAim(x, y); duelInput.setAim(aim.x, aim.z, 'mouse', true); } else campaignInputs.pointerActivity(x, y); },
  fire: on => { if (on) mouseFireTarget = duelActive && duelInput ? 'duel' : 'campaign'; if (mouseFireTarget === 'duel') duelInput?.setFiring(on, 'mouse'); else if (mouseFireTarget === 'campaign') campaignInputs.setFire('mouse', on); if (!on) mouseFireTarget = null; },
  action: action => { if (duelActive && duelInput) duelInput.action(action); else if (action === 'slash') game.inputSlash(); else if (action === 'parry') game.inputParry(); else if (action === 'dash') game.inputDash(); else game.inputSpecial(); },
  feedback: action => { if (!duelActive) ui.showMouseFeedback(action); },
});
function campaignPointer(e: PointerEvent): void {
  if (e.pointerType === 'touch' || duelActive || game.getState() !== 'playing') return;
  if (e.type === 'pointerdown' && e.target !== canvas) return;
  campaignInputs.pointerActivity(e.clientX, e.clientY);
}
window.addEventListener('pointermove', campaignPointer, true);
window.addEventListener('pointerdown', campaignPointer, true);

const actions: UIActions = {
  play: () => startNextLevel(),
  menu: () => {
    game.showMenu();
    ui.showMenu();
  },
  selectLevel: (index) => {
    if (index < 0 || index >= LEVELS.length) return;
    if (index >= save.unlocked) return;
    startLevel(index);
  },
  begin: () => {
    enterFullscreenOnFirstPlay();
    beginCampaignPlay();
  },
  setDifficulty: (difficulty) => setDifficulty(difficulty),
  pause: () => {
    if (game.getState() !== 'playing' && game.getState() !== 'briefing') return;
    releaseKeyboard();
    mouseInput.release();
    game.pause();
    ui.showPause();
  },
  resume: () => {
    game.resume();
    ui.showHUD();
  },
  restart: () => {
    releaseKeyboard();
    if (game.isSandbox()) {
      startSandboxArena();
      return;
    }
    reviveCount = 0;
    const idx = game.getLevelIndex();
    ui.setLevel(LEVELS[idx].id);
    ui.showHUD();
    game.startLevel(idx, true);
  },
  quitToMenu: () => {
    releaseKeyboard();
    game.showMenu();
    ui.showMenu();
  },
  nextLevel: () => {
    if (lastWin && lastWin.nextIndex !== null) {
      startLevel(lastWin.nextIndex);
    } else {
      ui.showLevels();
    }
  },
  retry: () => {
    reviveCount = 0;
    const idx = game.getLevelIndex();
    ui.setLevel(LEVELS[idx].id);
    ui.showHUD();
    game.startLevel(idx, true);
  },
  revive: () => doRevive(),
  reviveShop: () => {
    const cost = REVIVE_COST + reviveCount * REVIVE_COST_STEP;
    const missing = Math.max(0, cost - save.coins);
    ui.showShop('moedas');
    ui.toast(`Faltam ${missing.toLocaleString('pt-BR')} moedas`, true);
  },
  buyItem: (id, source) => buyItem(id, source),
  equipItem: (id) => equipItem(id),
  confirmPack: (id) => confirmPack(id),
  toggleMute: () => toggleMute(),
  toggleEconomy: () => {
    save.economy = !save.economy;
    persist(save);
    game.setEconomy(save.economy);
    // refresh the button label on the pause screen it was pressed from
    if (ui.getActiveScreen() === 'pause') ui.showPause();
  },
  closeShop: () => closeShop(),
  touchMove: (x, z) => {
    if (duelActive && duelInput) duelInput.setMove(x, z, 'touch');
    else campaignInputs.setMove('touch', x, z);
  },
  touchAim: (x, z) => {
    setTouchAim(campaignInputs, duelActive ? duelInput : null, x, z);
  },
  touchFire: (on) => {
    if (duelActive && duelInput) {
      duelInput.setFiring(on, 'touch');
    } else {
      campaignInputs.setFire('touch', on);
    }
  },
  touchSlash: () => {
    if (duelActive && duelInput) duelInput.action('slash');
    else game.inputSlash();
  },
  touchParry: () => {
    if (duelActive && duelInput) duelInput.action('parry');
    else game.inputParry();
  },
  touchDash: () => {
    if (duelActive && duelInput) duelInput.action('dash');
    else game.inputDash();
  },
  touchSpecial: () => {
    if (duelActive && duelInput) duelInput.action('special');
    else game.inputSpecial();
  },
  online: () => void openOnline(),
  fullscreen: () => toggleFullscreen(),
};

async function ensureOnlineUI(): Promise<OnlineUI> {
  if (onlineUI) return onlineUI;
  if (!onlineUIPromise) {
    onlineUIPromise = import('./ui/online').then(({ OnlineUI }) => {
      const instance = new OnlineUI(onlineRoot, {
        quickMatch: () => void queueOnline(),
        createRoom: () => void queueOnline(null, true),
        joinRoom: (code) => void queueOnline(code),
        leave: () => cancelQueue(),
        retry: () => void queueOnline(lastRoomCode),
        back: () => closeOnline(),
      }, () => save.accessibility.keys, () => controls.mouse);
      instance.hide();
      onlineUI = instance;
      return instance;
    }).catch((err) => {
      onlineUIPromise = null;
      throw err;
    });
  }
  return onlineUIPromise;
}

ui = new UI(uiRoot, effectiveSave, actions, controls, () => save);
observePayments(() => {
  if (!paymentsAvailable()) return;
  ui.setCoins(save.coins);
  applyLoadout();
  ui.refreshCurrent();
});
ui.setLevel(currentLevelId);
ui.setMuted(save.muted);
audio.setMuted(save.muted);
game.setEconomy(save.economy);
if (window.location.pathname === LEADERBOARD_PATH) ui.showLeaderboard();
else ui.showMenu();

document.getElementById('boot')?.classList.add('gone');

let controllerTarget: 'campaign' | 'duel' | null = null;
let controllerFocused = true;
const controller = new ControllerInput({
  move: (x, z) => controllerTarget === 'duel' ? duelInput?.setMove(x, z, 'controller') : campaignInputs.setMove('controller', x, z),
  aim: (x, z) => controllerTarget === 'duel' ? duelInput?.setAim(x, z, 'controller') : campaignInputs.setAim('controller', x, z),
  fire: (on) => controllerTarget === 'duel' ? duelInput?.setFiring(on, 'controller') : campaignInputs.setFire('controller', on),
  action: (kind) => {
    if (controllerTarget === 'duel') duelInput?.action(kind);
    else if (kind === 'slash') game.inputSlash();
    else if (kind === 'parry') game.inputParry();
    else if (kind === 'dash') game.inputDash();
    else game.inputSpecial();
  },
  clear: () => {
    if (controllerTarget === 'duel') duelInput?.clearSource('controller');
    else if (controllerTarget === 'campaign') campaignInputs.clear('controller');
  },
}, pad => controls.profiles[padKey(pad.id ?? '', pad.mapping)]);
function suspendController(): void {
  controller.suspend();
  controllerTarget = null;
}
window.addEventListener('blur', () => {
  controllerFocused = false;
  suspendController();
  campaignInputs.clear('touch');
  campaignInputs.clear('mouse');
});
window.addEventListener('focus', () => { controllerFocused = true; });
window.addEventListener('gamepaddisconnected', suspendController);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    mouseInput.release();
    suspendController();
    campaignInputs.clear('touch');
    campaignInputs.clear('mouse');
    duelInput?.releaseInputs();
  }
});

function readController(): readonly (Gamepad | null)[] | null {
  const target = controllerFocused && !document.hidden
    ? duelActive && duelInput ? 'duel' : game.getState() === 'playing' && !duelActive ? 'campaign' : null
    : null;
  if (target !== controllerTarget) {
    controller.suspend();
    if (controllerTarget === 'campaign') {
      campaignInputs.clear('touch');
      campaignInputs.clear('mouse');
    }
    controllerTarget = target;
  }
  if (!target) return null;
  return typeof navigator.getGamepads === 'function' ? Array.from(navigator.getGamepads()) : [];
}
const controllerPoller = new ControllerPoller(readController, (pads) => controller.update(pads), suspendController, (frame) => { requestAnimationFrame(frame); });
requestAnimationFrame(controllerPoller.frame);

function duelUrl(): string {
  const configured = (import.meta.env.VITE_DUEL_URL as string | undefined)?.trim();
  if (configured) return configured;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

function createDuelClient(): DuelClient {
  const generation = ++duelGeneration;
  const client = new DuelClient(duelUrl(), {
    onStatus: (status, detail) => {
      if (generation !== duelGeneration) return;
      if (status === 'reconnecting') {
        lastRoomCode = null;
        onlineUI?.showRetryQueue();
        return;
      }
      if (status === 'closed') {
        if (duelResultShown) return;
        if (duelActive) {
          endDuelMatch({
            winner: null,
            score: lastDuelScore,
            reason: 'conexão encerrada',
          });
        } else if (onlineUI?.visible) {
          onlineUI.showLobby('offline', detail || 'A conexão com o servidor foi encerrada.');
        }
        return;
      }
      onlineUI?.setStatus(status, detail);
    },
    onWelcome: (info) => {
      if (generation !== duelGeneration) return;
      duelLocalId = info.id;
      lastRoomCode = info.room;
    },
    onQueue: (room) => {
      if (generation !== duelGeneration) return;
      lastRoomCode = room;
      onlineUI?.showQueue(room, 1);
    },
    onMatched: (info) => {
      if (generation !== duelGeneration) return;
      lastRoomCode = info.room;
      startDuelMatch(info.side);
    },
    onSnapshot: (snapshot) => {
      if (generation !== duelGeneration || !duelActive) return;
      duelLocalId = client.localId ?? duelLocalId;
      lastDuelScore = snapshot.score;
      game.applyDuelSnapshot(snapshot, duelLocalId);
      onlineUI?.updateDuel(snapshot, duelLocalId, client.rtt);
      const self = snapshot.players.find((player) => player.id === duelLocalId);
      ui.updateDuelTouchHud(snapshot, duelLocalId);
      ui.setTouchIaiReady(Boolean(self && self.focus >= 100));
    },
    onEvent: (event) => {
      if (generation !== duelGeneration || !duelActive) return;
      game.duelEvent(event);
    },
    onEnd: (info) => {
      if (generation !== duelGeneration) return;
      endDuelMatch(info);
    },
    onError: (code, message) => {
      if (generation !== duelGeneration) return;
      // A stale/closed room must not trap "Tentar de novo" in a loop.
      if (code.startsWith('ROOM_') || code === 'BAD_ROOM_CODE' || code === 'SERVER_FULL') {
        lastRoomCode = null;
      }
      if (!duelActive) onlineUI?.setStatus('error', message || code);
    },
  });
  duelClient = client;
  return client;
}

async function queueOnline(room: string | null = null, create = false): Promise<void> {
  if (duelActive) return;
  const now = performance.now();
  if (now - lastQueueAt < 420) return;
  lastQueueAt = now;
  const activeOnlineUI = await ensureOnlineUI();
  if (duelActive) return;
  if (!room && !create) lastRoomCode = null;
  duelGeneration += 1;
  duelClient?.disconnect();
  duelClient = null;
  duelResultShown = false;
  lastDuelScore = [0, 0];
  activeOnlineUI.showLobby('connecting');
  const client = createDuelClient();
  client.connect(findSkin(effectiveSave().skin).name, effectiveSave().skin);
  if (room) {
    lastRoomCode = room;
    client.joinRoom(room);
  } else if (create) {
    client.createRoom();
  }
}

function cancelQueue(): void {
  duelGeneration += 1;
  duelClient?.leave();
  duelClient = null;
  onlineUI?.showLobby('idle', 'Escolha uma partida rápida ou entre com um código de sala.');
  document.body.classList.remove('playing', 'duel');
}

function startDuelMatch(side: 0 | 1): void {
  if (duelActive || !duelClient) return;
  onlineOpenGen += 1;
  ui.resetTouch();
  ui.clearTouchHud();
  releaseKeyboard();
  mouseInput.release();
  duelActive = true;
  duelResultShown = false;
  duelLocalId = duelClient.localId ?? duelLocalId;
  ui.hideScreens();
  game.startDuel(side, findSkin(effectiveSave().skin));
  onlineUI?.showDuel();
  document.body.classList.add('playing', 'duel');
  const crosshair = document.getElementById('crosshair');
  if (crosshair) {
    crosshair.classList.add('active');
    placeCrosshair(crosshair, window.innerWidth / 2, window.innerHeight * 0.46);
  }
  duelInput?.detach();
  duelInput = new DuelInput(duelClient, game);
  duelInput.attach();
  duelInput.setAim(side === 0 ? 1 : -1, 0);
  ui.setTouchIaiReady(false);
  const hud = onlineRoot.querySelector('.online-hud');
  hud?.querySelector('.online-forfeit')?.remove();
  if (hud) {
    const leave = createDuelForfeit(closeOnline);
    (hud.querySelector('.online-foe-group') ?? hud).appendChild(leave);
  }
}

function endDuelMatch(info: DuelEndInfo): void {
  if (!duelActive && duelResultShown) return;
  ui.resetTouch();
  ui.clearTouchHud();
  releaseKeyboard();
  mouseInput.release();
  duelActive = false;
  duelResultShown = true;
  duelInput?.detach();
  duelInput = null;
  duelClient?.setFiring(false);
  if (onlineUI?.visible) {
    onlineUI.showResult(info.winner, info.score, duelLocalId, info.reason);
  }
  lastDuelScore = info.score;
  document.body.classList.remove('playing', 'duel');
  document.getElementById('crosshair')?.classList.remove('active');
  ui.setTouchIaiReady(false);
}

function closeOnline(): void {
  onlineOpenGen += 1;
  ui.resetTouch();
  ui.clearTouchHud();
  releaseKeyboard();
  mouseInput.release();
  duelGeneration += 1;
  duelInput?.detach();
  duelInput = null;
  duelClient?.leave();
  duelClient = null;
  duelActive = false;
  duelResultShown = false;
  duelLocalId = '';
  document.getElementById('crosshair')?.classList.remove('active');
  onlineUI?.hide();
  document.body.classList.remove('playing', 'duel');
  game.showMenu();
  ui.showMenu();
}

async function openOnline(): Promise<void> {
  if (duelActive) return;
  const gen = ++onlineOpenGen;
  lastRoomCode = null;
  lastDuelScore = [0, 0];
  duelGeneration += 1;
  duelClient?.disconnect();
  duelClient = null;
  duelResultShown = false;
  ui.hideScreens();
  document.body.classList.remove('playing', 'duel');
  game.showMenu();
  try {
    const activeOnlineUI = await ensureOnlineUI();
    if (gen !== onlineOpenGen) return;
    activeOnlineUI.showLobby('idle', 'Escolha uma partida rápida ou entre com um código. A conexão começa ao entrar.');
  } catch {
    if (gen === onlineOpenGen) ui.showMenu();
  }
}

function applyLoadout(): void {
  game.setLoadout(buildLoadout());
}

function startLevel(index: number): void {
  onlineOpenGen += 1;
  releaseKeyboard();
  const level = LEVELS[index];
  if (!level) return;
  currentLevelId = level.id;
  reviveCount = 0;
  lastDeath = null;
  lastWin = null;
  ui.setLevel(level.id);
  game.startLevel(index);
}

function tutorialBindings(): TutorialBindings {
  let detected: TutorialBindings['controller'] = null;
  try {
    for (const pad of navigator.getGamepads?.() ?? []) {
      detected = tutorialController(pad, controls);
      if (detected) break;
    }
  } catch { /* Controller access is optional; keyboard and pointer hints remain available. */ }
  return { keys: save.accessibility.keys, mouse: controls.mouse, controller: detected };
}

/** The first campaign entry stays paused from briefing, before wave/input activation. */
async function beginCampaignPlay(): Promise<void> {
  if (firstPlayTutorial || tutorialLoading || duelActive || game.getState() !== 'briefing') return;
  if (!shouldShowFirstPlayTutorial(tutorialPreference.hasSeen, 'briefing', Boolean(onlineUI?.visible))) {
    game.beginPlay();
    ui.showHUD();
    return;
  }
  tutorialLoading = true;
  try {
    const { mountFirstPlayTutorial } = await import('./ui/first-play-tutorial');
    if (firstPlayTutorial || duelActive || game.getState() !== 'briefing') return;
    releaseKeyboard();
    mouseInput.release();
    suspendController();
    ui.hideScreens();
    game.pause();
    firstPlayTutorial = mountFirstPlayTutorial({
      getBindings: tutorialBindings,
      getReducedMotion: () => reducedMotionEnabled(save.accessibility.reducedMotion, window.matchMedia('(prefers-reduced-motion: reduce)').matches),
      getLastInteraction: () => tutorialLastInteraction,
      onFinish: () => {
        const persisted = tutorialPreference.markSeen();
        firstPlayTutorial = null;
        releaseKeyboard();
        mouseInput.release();
        suspendController();
        game.releaseInputs();
        game.resume(); // Restores briefing, never an unrelated playing/paused state.
        game.beginPlay();
        ui.showHUD();
        canvas.tabIndex = -1;
        canvas.focus({ preventScroll: true });
        if (!persisted) ui.toast('Tutorial finished for this session. Browser storage is unavailable; it may return after reload.');
      },
    });
  } catch {
    if (!duelActive && game.getState() === 'briefing') {
      game.beginPlay();
      ui.showHUD();
    }
  } finally {
    tutorialLoading = false;
  }
}

function startNextLevel(): void {
  const cleared = (id: number) => (save.stars[id] ?? 0) > 0;
  let next = 0;
  let found = false;
  for (let i = 0; i < save.unlocked; i++) {
    if (!cleared(LEVELS[i].id)) {
      next = i;
      found = true;
      break;
    }
  }
  if (!found) next = Math.min(save.unlocked - 1, LEVELS.length - 1);
  startLevel(next);
}

function equipItem(id: string, doPersist = true): boolean {
  const item = findItem(id);
  if (!item || ![...save.owned, ...paidWallet().items].includes(id)) return false;
  if (item.type === 'skin') save.skin = id;
  else if (item.type === 'theme') save.theme = id;
  else if (item.type === 'trail') save.trail = id;
  else return false;
  if (doPersist) persist(save);
  applyLoadout();
  return true;
}

async function buyItem(id: string, quote: PurchaseQuote): Promise<boolean> {
  const item = findItem(id);
  if (!item) return false;
  if ([...save.owned, ...paidWallet().items].includes(id)) return equipItem(id);
  if (item.price <= 0) {
    ui.toast('This item is not available for purchase.', true);
    return false;
  }
  const quoteValid = () => {
    const current = findItem(id);
    if (!current || quote.item !== id || !Number.isSafeInteger(quote.price) || !Number.isSafeInteger(quote.balance)) return false;
    const source = purchaseSource(current.price, save.coins, paidWallet(), paymentsAvailable(), current.id !== 'skin-daimyo');
    return source === quote.source && current.price === quote.price &&
      (source === 'paid' ? paidWallet().balance : save.coins) === quote.balance;
  };
  if (!quoteValid()) {
    ui.toast('Purchase quote changed. Reopen the item and confirm again.', true);
    return false;
  }
  if (quote.source === 'paid') {
    try {
      await buyPaidItem(id, quoteValid);
      if (item.type !== 'upgrade') equipItem(id);
      applyLoadout();
      return true;
    } catch {
      ui.toast('Purchase could not be confirmed. Refresh purchases, reopen the item and confirm again.', true);
      return false;
    }
  }
  save.coins -= item.price;
  save.owned.push(id);
  persist(save);
  ui.setCoins(save.coins);
  if (item.type === 'skin' || item.type === 'theme' || item.type === 'trail') {
    equipItem(id, false);
  } else {
    applyLoadout();
  }
  persist(save);
  return true;
}

async function confirmPack(id: string): Promise<{ ok: boolean; pending?: boolean; error?: string }> {
  const pack = findPack(id);
  if (!pack) return { ok: false, error: 'Pack not found.' };
  try {
    const result = await purchasePack(pack);
    return { ok: result.ok, pending: true };
  } catch {
    return { ok: false, error: 'Checkout is unavailable. Refresh purchases before retrying.' };
  }
}

function doRevive(): void {
  if (!lastDeath) return;
  const cost = lastDeath.reviveCost;
  if (save.coins < cost) {
    ui.showShop('moedas');
    ui.toast(`Faltam ${(cost - save.coins).toLocaleString('pt-BR')} moedas`, true);
    return;
  }
  save.coins -= cost;
  save.purchases.push(`revive:${Date.now()}`);
  persist(save);
  ui.setCoins(save.coins);
  reviveCount++;
  lastDeath = null;
  ui.showHUD();
  game.revive();
}

function handleWin(result: GameResult): void {
  releaseKeyboard();
  mouseInput.release();
  const level = LEVELS[result.level - 1];
  if (!level) return;
  const previousStars = save.stars[level.id] ?? 0;
  const stars = result.time <= level.par ? 3 : result.time <= level.par * 1.6 ? 2 : 1;
  const firstClear = previousStars === 0;
  save.stars[level.id] = Math.max(previousStars, stars);
  if (!save.best[level.id] || result.time < save.best[level.id]) save.best[level.id] = result.time;
  const unlockedBefore = save.unlocked;
  save.unlocked = Math.min(LEVELS.length, Math.max(save.unlocked, level.id + 1));
  const base = firstClear ? level.reward : 40;
  const coinMult = findSkin(effectiveSave().skin).coinMult ?? 1;
  const coinsEarned = Math.round((base + result.fragments * 15) * coinMult);
  save.coins += coinsEarned;
  save.plays += 1;
  save.kills += result.kills;
  persist(save);
  ui.setCoins(save.coins);
  reviveCount = 0;
  const nextIndex = result.level < LEVELS.length ? result.level : null;
  const newlyUnlocked = save.unlocked > unlockedBefore ? LEVELS[save.unlocked - 1] : null;
  const allDone = LEVELS.every((l) => (save.stars[l.id] ?? 0) > 0);
  lastWin = {
    level,
    stars,
    time: result.time,
    fragments: result.fragments,
    fragmentsTotal: result.fragmentsTotal,
    coinsEarned,
    firstClear,
    nextIndex,
    newlyUnlocked,
    allDone,
  };
  ui.showWin(lastWin);
}

function handleDeath(result: GameResult): void {
  releaseKeyboard();
  mouseInput.release();
  const level = LEVELS[result.level - 1];
  if (!level) return;
  const cost = REVIVE_COST + reviveCount * REVIVE_COST_STEP;
  lastDeath = { level, kills: result.kills, time: result.time, reviveCost: cost };
  ui.showDeath(lastDeath);
}

function closeShop(): void {
  const state = game.getState();
  if (state === 'dead' && lastDeath) {
    ui.showDeath(lastDeath);
    return;
  }
  if (state === 'won' && lastWin) {
    ui.showWin(lastWin);
    return;
  }
  if (state === 'paused') {
    ui.showPause();
    return;
  }
  game.showMenu();
  ui.showMenu();
}

function toggleMute(): void {
  save.muted = !save.muted;
  persist(save);
  audio.setMuted(save.muted);
  ui.setMuted(save.muted);
}

// Translate physical bindings into the existing campaign and duel input vocabulary.
// The game remains responsible for all action validation and online authority.
let keyboardFireTarget: 'duel' | 'campaign' | null = null;
releaseKeyboard = installKeyboardMapping(window, () => firstPlayTutorial ? '' : duelActive ? 'duel' : ui.getActiveScreen() === 'hud' ? 'campaign' : '', () => save.accessibility.keys, undefined, on => {
  if (on) keyboardFireTarget = duelActive && duelInput ? 'duel' : 'campaign';
  if (keyboardFireTarget === 'duel') duelInput?.setFiring(on, 'keyboard');
  else if (keyboardFireTarget === 'campaign') campaignInputs.setFire('keyboard', on);
  if (!on) keyboardFireTarget = null;
}).release;

window.addEventListener('keydown', guardGlobalKeyDown((e) => {
  if (firstPlayTutorial) return;
  if (ui.getActiveScreen() === 'settings') {
    if (e.code === 'Escape') {
      ui.closeSettings();
    }
    return;
  }
  if (onlineUI?.visible) {
    if (e.code === 'Escape') {
      if (duelActive) return;
      closeOnline();
      return;
    }
    if (e.code === 'Enter') return;
  }
  if (e.code === 'KeyM') {
    toggleMute();
    return;
  }
  if (e.code === 'Escape') {
    if (ui.isModalOpen()) {
      ui.closeModal();
      return;
    }
    const screen = ui.getActiveScreen();
    if (screen === 'hud') {
      actions.pause();
    } else if (screen === 'pause') {
      actions.resume();
    } else if (screen === 'briefing') {
      game.showMenu();
      ui.showMenu();
    } else if (screen === 'shop') {
      closeShop();
    } else if (screen === 'levels' || screen === 'roster') {
      ui.showMenu();
    } else if (screen === 'death' || screen === 'win') {
      game.showMenu();
      ui.showMenu();
    }
    return;
  }
  if (e.code === 'Enter') {
    if (ui.getActiveScreen() === 'briefing') {
      actions.begin();
    }
  }
}));

window.addEventListener('pointermove', (e) => {
  if (!duelActive) return;
  const crosshair = document.getElementById('crosshair');
  if (!crosshair) return;
  placeCrosshair(crosshair, e.clientX, e.clientY);
});

window.addEventListener('pointerdown', () => audio.init(), { once: true });

// Switching tabs/apps must not leave the campaign running (or keys "held") behind the user's back.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  releaseKeyboard();
  if (duelActive) return;
  game.releaseInputs();
  if (game.getState() === 'playing') actions.pause();
});

function startSandboxArena(): void {
  releaseKeyboard();
  game.startSandbox();
  ui.showHUD();
}

// Dev-only enemy sandbox: `bun run dev`, then open http://localhost:5173/?sandbox
if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('sandbox')) {
  const { mountSandbox } = await import('./ui/sandbox');
  mountSandbox({
    game,
    getDifficulty: () => save.difficulty,
    setDifficulty: (difficulty) => setDifficulty(difficulty),
    restart: () => startSandboxArena(),
  });
  startSandboxArena();
}

if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__MOVESTOP__ = {
    game,
    systems,
    ui,
    save,
    startLevel,
    handleWin,
    handleDeath,
    LEVELS,
    applyLoadout,
    get onlineUI() { return onlineUI; },
    queueOnline,
    cancelQueue,
    closeOnline,
    get duelClient() { return duelClient; },
    get duelInput() { return duelInput; },
    get duelActive() { return duelActive; },
    get lastDuelScore() { return lastDuelScore; },
  };
}
