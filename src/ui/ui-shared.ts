// Shared view types, formatting helpers and item previews used by the UI screens.
import { LevelDef } from '../game/levels';
import { type CosmeticDef, type CoinPack, findTheme, findTrail, SkinDef } from '../game/catalog';
import type { Difficulty } from '../game/difficulty';
import type { PurchaseQuote } from '../game/shop-economy';
import * as THREE from 'three';
import { PlayerAvatar } from '../game/voxel';

export type ShopTab = 'personagens' | 'temas' | 'rastros' | 'melhorias' | 'moedas';

export interface DeathView {
  level: LevelDef;
  kills: number;
  time: number;
  reviveCost: number;
}

export interface WinView {
  level: LevelDef;
  stars: number;
  time: number;
  fragments: number;
  fragmentsTotal: number;
  coinsEarned: number;
  firstClear: boolean;
  nextIndex: number | null;
  newlyUnlocked: LevelDef | null;
  allDone: boolean;
}

export interface UIActions {
  play: () => void;
  menu: () => void;
  selectLevel: (index: number) => void;
  begin: () => void;
  setDifficulty: (difficulty: Difficulty) => void;
  pause: () => void;
  resume: () => void;
  restart: () => void;
  quitToMenu: () => void;
  nextLevel: () => void;
  retry: () => void;
  revive: () => void;
  reviveShop: () => void;
  buyItem: (id: string, quote: PurchaseQuote) => Promise<boolean>;
  equipItem: (id: string) => boolean;
  confirmPack: (id: string) => Promise<{ ok: boolean; pending?: boolean; error?: string }>;
  toggleMute: () => void;
  toggleEconomy: () => void;
  closeShop: () => void;
  touchMove: (x: number, z: number) => void;
  touchAim: (x: number, z: number, fire: boolean) => void;
  touchFire: (on: boolean) => void;
  touchSlash: () => void;
  touchParry: () => void;
  touchDash: () => void;
  touchSpecial: () => void;
  online: () => void;
  fullscreen: () => void;
}

export const coin = '<i class="coin-glyph"></i>';

export function fmtTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function fmtCoins(n: number): string {
  return Math.max(0, Math.round(n)).toLocaleString('pt-BR');
}

export function breaks(s: string): string {
  return s.replace(/\n/g, '<br>');
}

export function starsRow(n: number): string {
  return `<span class="stars">${[0, 1, 2].map((i) => `<i class="star ${i < n ? 'on' : ''}"></i>`).join('')}</span>`;
}

export const ICONS = {
  sound: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16.5 8.5a5 5 0 010 7"/><path d="M19 6a8 8 0 010 12"/></svg>`,
  mute: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M17 9l4 6M21 9l-4 6"/></svg>`,
  pause: `<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14"/><rect x="14" y="5" width="4" height="14"/></svg>`,
  lock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="10" width="16" height="11"/><path d="M8 10V7a4 4 0 018 0v3"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="#111114" stroke-width="3" stroke-linecap="square"><path d="M4 13l5 5L20 6"/></svg>`,
  shield: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/></svg>`,
  dash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square"><path d="M3 7h9M3 12h7M3 17h9M14 7l7 5-7 5"/></svg>`,
  ammo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="7" y="3" width="4" height="14"/><path d="M7 17h4v4H7zM15 8h3v9h-3z"/></svg>`,
  parry: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 19L17 7l2-4 1 1 1 1-4 2L7 19H5z"/><path d="M4 21h6"/></svg>`,
  fullscreen: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 3H3v5M16 3h5v5M21 16v5h-5M8 21H3v-5"/></svg>`,
};

export function upgradeIcon(name: string): string {
  if (name === 'shield') return ICONS.shield;
  if (name === 'dash') return ICONS.dash;
  if (name === 'ammo') return ICONS.ammo;
  return ICONS.parry;
}

export const skinThumbCache = new Map<string, string>();
let thumbRenderer: THREE.WebGLRenderer | null = null;
let thumbScene: THREE.Scene | null = null;
let thumbCamera: THREE.PerspectiveCamera | null = null;
let thumbWarmLight: THREE.PointLight | null = null;
let thumbRing: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> | null = null;
let thumbAvatar: PlayerAvatar | null = null;

/**
 * The roster used to show a tiny CSS mosaic. Render the actual voxel ronin
 * once per skin instead, lit like the game, so the shop looks like the game.
 */
export function skinThumb(skin: SkinDef): string {
  const cached = skinThumbCache.get(skin.id);
  if (cached) return cached;
  try {
    if (!thumbRenderer) {
      const canvas = document.createElement('canvas');
      thumbRenderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
      thumbRenderer.setPixelRatio(1);
      thumbRenderer.setSize(512, 512, false);
      thumbRenderer.outputColorSpace = THREE.SRGBColorSpace;
      thumbRenderer.toneMapping = THREE.NeutralToneMapping;
      thumbRenderer.toneMappingExposure = 1.16;
    }
    if (!thumbScene || !thumbCamera || !thumbWarmLight || !thumbRing || !thumbAvatar) {
      thumbScene = new THREE.Scene();
      thumbCamera = new THREE.PerspectiveCamera(34, 1, 0.1, 24);
      thumbCamera.position.set(2.9, 1.82, 5.55);
      thumbCamera.lookAt(0, 1.04, 0);

      thumbScene.add(new THREE.HemisphereLight(0xfff7ea, 0x423a32, 1.3));
      thumbScene.add(new THREE.AmbientLight(0xfff2de, 0.18));
      const key = new THREE.DirectionalLight(0xfff1d4, 3.2);
      key.position.set(-3.2, 5.2, 4.0);
      thumbScene.add(key);
      const fill = new THREE.DirectionalLight(0xfff6e8, 1.45);
      fill.position.set(3.6, 2.4, 5.6);
      thumbScene.add(fill);
      const rim = new THREE.DirectionalLight(0x9cc3d6, 1.7);
      rim.position.set(-4.2, 3.2, -4.4);
      thumbScene.add(rim);
      thumbWarmLight = new THREE.PointLight(skin.accent, 3.0, 8, 2);
      thumbWarmLight.position.set(1.8, 1.2, 2.4);
      thumbScene.add(thumbWarmLight);

      thumbRing = new THREE.Mesh(
        new THREE.RingGeometry(0.58, 0.64, 56),
        new THREE.MeshBasicMaterial({
          color: skin.accent,
          transparent: true,
          opacity: 0.9,
          side: THREE.DoubleSide,
          forceSinglePass: true, // flat ring: one pass draws both faces
          toneMapped: false,
        }),
      );
      thumbRing.rotation.x = -Math.PI / 2;
      thumbRing.position.y = 0.012;
      thumbScene.add(thumbRing);

      thumbAvatar = new PlayerAvatar(skin);
      thumbAvatar.group.scale.setScalar(1.78);
      thumbAvatar.group.rotation.y = 0.42;
      thumbAvatar.group.position.y = 0.0;
      thumbScene.add(thumbAvatar.group);
    } else {
      thumbWarmLight.color.set(skin.accent);
      thumbRing.material.color.set(skin.accent);
      thumbAvatar.setSkin(skin);
    }

    thumbAvatar.animate(0.016, false, 0.2);
    thumbAvatar.stance();

    thumbRenderer.render(thumbScene, thumbCamera);
    const url = thumbRenderer.domElement.toDataURL('image/png');
    skinThumbCache.set(skin.id, url);
    return url;
  } catch {
    return '';
  }
}

export function skinPreview(skin: SkinDef): string {
  const url = skinThumb(skin);
  if (url) {
    return `<div class="pv-skin-shot"><img src="${url}" alt="${skin.name}" draggable="false" /></div>`;
  }
  return `<div class="pv-skin" style="--pv-body:${skin.cssBody};--pv-accent:${skin.cssAccent};--pv-weapon:${skin.cssWeapon}">
    <i class="pv-shadow"></i>
    <i class="pv-kasa"></i><i class="pv-kasa-top"></i>
    <i class="pv-head"></i><i class="pv-visor"></i>
    <i class="pv-torso"></i><i class="pv-stripe"></i>
    <i class="pv-arm"></i><i class="pv-gun"></i>
    <i class="pv-leg l"></i><i class="pv-leg r"></i>
  </div>`;
}

export function themePreview(themeId: string): string {
  const theme = findTheme(themeId);
  const c = theme.css;
  const colors = [c.floor, c.floor2, c.floor, c.wall, c.floor2, c.floor, c.accent, c.floor2];
  return `<div class="pv-theme">${colors.map((col) => `<i style="background:${col}"></i>`).join('')}</div>`;
}

export function trailPreview(trailId: string): string {
  const trail = findTrail(trailId);
  return `<div class="pv-trail" style="--pv-trail:${trail.css}"><i></i><i></i><i></i><i></i></div>`;
}

export function itemPreview(item: CosmeticDef): string {
  if (item.type === 'skin') return skinPreview(item);
  if (item.type === 'theme') return themePreview(item.id);
  if (item.type === 'trail') return trailPreview(item.id);
  return `<div class="pv-upgrade">${upgradeIcon(item.icon)}</div>`;
}

export function packPreview(pack: CoinPack): string {
  if (pack.id === 'pack-founder') {
    return `<div class="pv-founder"><div class="crown"></div><div class="pv-coins"><i class="c"></i><i class="c"></i><i class="c"></i><i class="c"></i><i class="c"></i></div></div>`;
  }
  return `<div class="pv-coins"><i class="c"></i><i class="c"></i><i class="c"></i><i class="c"></i><i class="c"></i></div>`;
}

export function iconButton(action: string, icon: string, label: string): string {
  return `<button class="icon-btn" data-action="${action}" aria-label="${label}" title="${label}">${icon}</button>`;
}

/**
 * Moves the crosshair with a transform (composited) instead of left/top, which
 * re-ran layout and its drop-shadow filter on every mouse move.
 */
export function placeCrosshair(el: HTMLElement, x: number, y: number): void {
  el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
}

export function toSentenceAct(name: string): string {
  return name.replace(/^ATO\s+([IVX]+)$/i, 'Ato $1');
}
