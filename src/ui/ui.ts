import {
  ACTS,
  LEVELS,
  LevelDef,
} from '../game/levels';
import {
  PACKS,
  SKINS,
  THEMES,
  TRAILS,
  UPGRADES,
  type CosmeticDef,
  type CoinPack,
  findItem,
  findPack,
  findSkin,
  findTheme,
  findTrail,
  REVIVE_COST,
  REVIVE_COST_STEP,
  SkinDef,
} from '../game/catalog';
import type { SaveData } from '../game/save';
import { applyMotionSetting, renderSettings } from './settings';
import type { CombatAction, ControlPreferences } from '../game/control-preferences';
import { updateBindingHints } from './binding-hints';
import { DIFFICULTIES, DIFFICULTY_ORDER, getDifficulty, isDifficulty, type Difficulty } from '../game/difficulty';
import type { HudState, LevelInfo } from '../game/game';
import { formatBRL, recoveryKey, restorePayments, syncPayments, paidWallet, savedRecoveryKey, RecoveryKeyReplacementError, paymentsAvailable } from '../game/payments';
import { purchaseSource, type PurchaseQuote } from '../game/shop-economy';
import * as THREE from 'three';
import { PlayerAvatar } from '../game/voxel';
import { bindTouchLifecycle, duelTouchHud, emptyTouchHud, renderTouchHud, TouchFireSources, loadDragToFire, saveDragToFire } from './mobile-controls';
import type { DuelSnapshot } from '../shared/duel';
import { LEADERBOARD_PATH } from '../shared/leaderboard';
import { leaderboardEnabled, renderLeaderboard } from './leaderboard';

import {
  coin,
  fmtTime,
  fmtCoins,
  breaks,
  starsRow,
  ICONS,
  upgradeIcon,
  skinThumbCache,
  skinThumb,
  skinPreview,
  themePreview,
  trailPreview,
  itemPreview,
  packPreview,
  iconButton,
  placeCrosshair,
  toSentenceAct,
  type ShopTab,
  type DeathView,
  type WinView,
  type UIActions,
} from './ui-shared';
import { handle } from './ui-actions';
import { bindTouch, clearTouchHud, resetTouch, setTouchIaiReady, updateDuelTouchHud } from './touch-hud';
import { showLeaderboard, showMenu } from './screens/menu';
import { showLevels } from './screens/levels';
import { showRoster } from './screens/roster';
import { showShop } from './screens/shop';
import { showBriefing } from './screens/briefing';
import { closeSettings, showDeath, showPause, showWin } from './screens/end';
import { buildHud, showHUD, updateHud } from './hud/hud';
import { closeModal, openCheckout, openItemModal } from './checkout-modal';
import { flashDeflect, flashHit, flashSpecial, showMouseFeedback, toast } from './effects';
export { placeCrosshair } from './ui-shared';
export type { ShopTab, DeathView, WinView, UIActions } from './ui-shared';

export class UI {
  root: HTMLElement;
  getSave: () => SaveData;
  actions: UIActions;
  active = '';
  leaderboardAvailable = false;
  settingsOrigin: 'menu' | 'pause' = 'menu';
  cleanupSettings: (() => void) | null = null;
  tab: ShopTab = 'personagens';
  modal!: HTMLElement;
  crosshair!: HTMLElement;
  vignette!: HTMLElement;
  hitFlash!: HTMLElement;
  specialFlash!: HTMLElement;
  deflectCallout!: HTMLElement;
  private touchUi!: HTMLElement;
  touchIai!: HTMLElement;
  touchAimId = -1;
  touchMoveId = -1;
  touchFireId = -1;
  dragToFire = false;
  touchFireSources: TouchFireSources;
  toasts!: HTMLElement;
  currentPackId: string | null = null;
  itemQuote: PurchaseQuote | null = null;
  /** Valid restore key waiting for explicit replacement confirmation; never persisted. */
  pendingRestoreKey: string | null = null;
  afterModalRefresh = false;
  hudRefs: Record<string, HTMLElement> = {};
  hudBuilt = false;
  lastHudKey = '';
  lastBossPct = 100;
  lastDeathView: DeathView | null = null;
  lastWinView: WinView | null = null;

  constructor(root: HTMLElement, getSave: () => SaveData, actions: UIActions, readonly controls: ControlPreferences, readonly getSettingsSave: () => SaveData) {
    this.root = root;
    this.getSave = getSave;
    this.actions = actions;
    this.touchFireSources = new TouchFireSources((on) => this.actions.touchFire(on));
    try { this.dragToFire = loadDragToFire(window.localStorage); } catch { /* Use the default. */ }
    this.root.innerHTML = `
      <div class="screen menu-screen" data-screen="menu"></div>
      <div class="screen ranking-screen" data-screen="leaderboard"></div>
      <div class="screen" data-screen="settings"></div>
      <div class="screen" data-screen="levels"></div>
      <div class="screen" data-screen="roster"></div>
      <div class="screen shop-screen" data-screen="shop"></div>
      <div class="screen briefing" data-screen="briefing"></div>
      <div class="screen hud-screen" data-screen="hud" tabindex="-1" role="region" aria-label="Campaign HUD"></div>
      <div class="screen overlay-screen" data-screen="pause"></div>
      <div class="screen overlay-screen" data-screen="death"></div>
      <div class="screen overlay-screen" data-screen="win"></div>
      <div class="modal" id="modal"></div>
      <div class="toast-wrap"></div>
      <div class="time-vignette"></div>
      <div class="flash-red"></div>
      <div class="flash-special"></div>
      <div class="deflect-callout" aria-hidden="true">Deflexão</div>
      <div class="crosshair" id="crosshair"><span class="ring"></span><span class="dot"></span></div>
      <div class="touch-ui" id="touch-ui">
        <div class="touch-stick" id="touch-stick">
          <div class="stick-base"><i class="stick-knob"></i></div>
          <span class="stick-label">Mover</span>
        </div>
        <div class="touch-aim" id="touch-aim">
          <div class="aim-stick"><i class="aim-knob"></i></div>
          <span class="aim-hint">Drag to aim</span>
        </div>
        <div class="touch-actions">
          <button class="touch-btn t-fullscreen" type="button" data-touch="fullscreen" aria-label="Fullscreen">${ICONS.fullscreen}</button>
          <button class="touch-fire-mode" type="button" aria-pressed="${this.dragToFire}">Drag fire: ${this.dragToFire ? 'on' : 'off'}</button>
          <button class="touch-btn t-iai" type="button" data-touch="special" aria-label="Iai">Iai</button>
          <button class="touch-btn t-dash" type="button" data-touch="dash" aria-label="Dash"><span>Dash</span><span class="touch-cooldown"></span></button>
          <button class="touch-btn t-fire cooldown-unknown" type="button" data-touch="fire" aria-label="Fire, Unavailable"><span>Fire</span><span class="touch-ammo">0 ammo</span><span class="touch-cooldown">Unavailable</span></button>
          <button class="touch-btn t-parry" type="button" data-touch="parry" aria-label="Parry"><span>Parry</span><span class="touch-cooldown"></span></button>
          <button class="touch-btn t-slash cooldown-unknown" type="button" data-touch="slash" aria-label="Slash, Unavailable"><span>Slash</span><span class="touch-cooldown">Unavailable</span></button>
        </div>
      </div>
      <div class="desktop-note" id="desktop-note">
        <h3>Melhor com teclado</h3>
        <p>MOVESTOP foi desenhado para WASD + mouse. Em telas pequenas a experiência de mira fica limitada.</p>
        <button class="btn wide" data-action="desktop-ok">Entendi, continuar</button>
      </div>
    `;
    this.modal = this.root.querySelector('#modal') as HTMLElement;
    this.crosshair = this.root.querySelector('#crosshair') as HTMLElement;
    this.vignette = this.root.querySelector('.time-vignette') as HTMLElement;
    this.hitFlash = this.root.querySelector('.flash-red') as HTMLElement;
    this.specialFlash = this.root.querySelector('.flash-special') as HTMLElement;
    this.deflectCallout = this.root.querySelector('.deflect-callout') as HTMLElement;
    this.touchUi = this.root.querySelector('#touch-ui') as HTMLElement;
    this.touchIai = this.root.querySelector('.t-iai') as HTMLElement;
    this.toasts = this.root.querySelector('.toast-wrap') as HTMLElement;
    applyMotionSetting(this.getSave());

    this.bind();
    buildHud(this);
    void leaderboardEnabled().then(enabled => {
      this.leaderboardAvailable = enabled;
      const link = this.root.querySelector<HTMLElement>('[data-ranking-link]');
      if (link) link.hidden = !enabled;
    });
  }

  private bind(): void {
    this.root.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
      if (!target) return;
      const action = target.dataset.action;
      if (!action) return;
      handle(this, action, target);
    });

    this.screen('pause').addEventListener('keydown', (e) => {
      // The global shortcut intentionally ignores focused controls. Escape is
      // local to this pause screen; leave native activation and Tab alone.
      if (this.active !== 'pause' || this.isModalOpen() || e.defaultPrevented || e.repeat ||
          e.code !== 'Escape' || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      this.actions.resume();
    });

    window.addEventListener('pointermove', (e) => {
      if (this.active !== 'hud') return;
      placeCrosshair(this.crosshair, e.clientX, e.clientY);
    });

    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const touch = coarse || (window.innerWidth < 900 && navigator.maxTouchPoints > 0);
    document.body.classList.toggle('touch', touch);
    if (touch) {
      bindTouch(this);
      bindTouchLifecycle(window, document, () => resetTouch(this));
    }
  }

  showMouseFeedback(action: CombatAction): void {
    return showMouseFeedback(this, action);
  }

  resetTouch(): void {
    return resetTouch(this);
  }

  refreshCurrent(): void {
    if (this.active === 'shop') showShop(this, this.tab);
    else if (this.active === 'roster') showRoster(this);
    else if (this.active === 'levels') showLevels(this);
    else if (this.active === 'menu') showMenu(this);
  }

  screen(name: string): HTMLElement {
    return this.root.querySelector(`[data-screen="${name}"]`) as HTMLElement;
  }

  activate(name: string): void {
    if (name !== 'hud') resetTouch(this);
    this.active = name;
    this.root.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    const target = this.screen(name);
    if (target) updateBindingHints(target, this.getSave().accessibility.keys, this.controls.mouse);
    if (target) target.classList.add('active');
    document.body.classList.toggle('playing', name === 'hud');
    this.crosshair.classList.toggle('active', name === 'hud');
    if (name !== 'hud') this.vignette.classList.remove('on');
  }

  topbar(showBack = false): string {
    const save = this.getSave();
    return `<header class="topbar">
      <div class="topbar-left">
        <span class="brand-chip"><i class="sq"></i>MOVESTOP</span>
        <span class="version-chip">Protótipo · 0.1</span>
      </div>
      <div class="topbar-right">
        ${showBack ? `<button class="btn ghost sm" data-action="menu">← Menu</button>` : ''}
        <button class="coin-pill" data-action="shop" aria-label="Abrir loja">${coin}<span class="js-coins">${fmtCoins(save.coins)}</span></button>
        ${iconButton('mute', save.muted ? ICONS.mute : ICONS.sound, 'Som')}
      </div>
    </header>`;
  }

  showMenu(): void {
    return showMenu(this);
  }

  showLeaderboard(): void {
    return showLeaderboard(this);
  }

  showLevels(): void {
    return showLevels(this);
  }

  showRoster(): void {
    return showRoster(this);
  }

  showShop(tab: ShopTab = 'personagens'): void {
    return showShop(this, tab);
  }

  showBriefing(info: LevelInfo): void {
    return showBriefing(this, info);
  }

  placeBoss: () => void = () => {};

  showHUD(): void {
    return showHUD(this);
  }

  clearTouchHud(): void {
    return clearTouchHud(this);
  }

  updateDuelTouchHud(snapshot: DuelSnapshot, localId: string): void {
    return updateDuelTouchHud(this, snapshot, localId);
  }

  updateHud(hud: HudState): void {
    return updateHud(this, hud);
  }

  currentLevelId: number | null = null;

  setLevel(levelId: number): void {
    this.currentLevelId = levelId;
  }

  showPause(): void {
    return showPause(this);
  }

  closeSettings(): void {
    return closeSettings(this);
  }

  showDeath(view: DeathView): void {
    return showDeath(this, view);
  }

  showWin(view: WinView): void {
    return showWin(this, view);
  }

  openItemModal(id: string): void {
    return openItemModal(this, id);
  }

  openCheckout(packId: string): Promise<void> {
    return openCheckout(this, packId);
  }

  /** In-modal replacement step: shows the saved key so the player can back it up first. */

  closeModal(): void {
    return closeModal(this);
  }

  isModalOpen(): boolean {
    return this.modal.classList.contains('active');
  }

  getActiveScreen(): string {
    return this.active;
  }

  setTouchIaiReady(ready: boolean): void {
    return setTouchIaiReady(this, ready);
  }

  setCoins(coins: number): void {
    this.root.querySelectorAll('.js-coins').forEach((el) => {
      el.textContent = fmtCoins(coins);
    });
  }

  setMuted(muted: boolean): void {
    this.root.querySelectorAll('[data-action="mute"]').forEach((el) => {
      const btn = el as HTMLButtonElement;
      btn.innerHTML = muted ? ICONS.mute : ICONS.sound;
      btn.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
    });
  }

  toast(message: string, gold = false): void {
    return toast(this, message, gold);
  }

  flashHit(): void {
    return flashHit(this);
  }

  flashDeflect(): void {
    return flashDeflect(this);
  }

  flashSpecial(): void {
    return flashSpecial(this);
  }

  getLastDeath(): DeathView | null {
    return this.lastDeathView;
  }

  getLastWin(): WinView | null {
    return this.lastWinView;
  }

  hideScreens(): void {
    this.activate('none');
    this.root.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
    document.body.classList.remove('playing');
    this.crosshair.classList.remove('active');
    this.vignette.classList.remove('on');
  }
}
