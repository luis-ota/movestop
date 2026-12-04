import { LEVELS, LevelDef } from '../../game/levels';
import type { SaveData } from '../../game/save';
import { getDifficulty } from '../../game/difficulty';
import { LEADERBOARD_PATH } from '../../shared/leaderboard';
import { renderLeaderboard } from '../leaderboard';
import { skinPreview } from '../ui-shared';
import type { UI } from '../ui';

export function nextLevel(ui: UI, save: SaveData): LevelDef {
  for (let i = 0; i < Math.max(1, save.unlocked); i++) {
    const l = LEVELS[i];
    if (!l) break;
    if (!(save.stars[l.id] > 0)) return l;
  }
  return LEVELS[Math.min(Math.max(1, save.unlocked) - 1, LEVELS.length - 1)];
}

export function showMenu(ui: UI): void {
  const save = ui.getSave();
  const difficulty = getDifficulty(save.difficulty);
  const next = nextLevel(ui, save);
  const nextIdx = LEVELS.findIndex((l) => l.id === next.id);
  const cleared = Object.values(save.stars).filter((s) => s > 0).length;
  const el = ui.screen('menu');
  el.innerHTML = `
    ${ui.topbar()}
    <main class="menu-hero">
      <p class="eyebrow"><span class="seal" aria-hidden="true">止</span> Um duelo contra o tempo</p>
      <h1 class="game-title" aria-label="Movestop"><span class="line">MOVE</span><span class="line line-2">STOP</span></h1>
      <div class="title-meta">
        <p class="tagline">O tempo só anda <b>quando você anda.</b></p>
      </div>
      <nav class="menu-actions" aria-label="Menu principal">
        <button class="btn lg" data-action="play">${cleared > 0 ? 'Continuar' : 'Jogar'} <span class="arr">→</span></button>
        <button class="btn ghost" data-action="online">Duelo online <span class="beta">beta</span></button>
        <a class="btn ghost ranking-link" data-ranking-link href="${LEADERBOARD_PATH}"${ui.leaderboardAvailable ? '' : ' hidden'}>Leaderboard</a>
        <button class="btn ghost" data-action="levels">Campanha</button>
        <button class="btn ghost" data-action="roster">Personagens</button>
        <button class="btn ghost" data-action="settings">Controls</button>
      </nav>
      <div class="next-line">
        <span class="next-chip">Fase ${String(next.id).padStart(2, '0')}</span>
        <strong>${next.name.replace(/\n/g, ' ')}</strong>
        <span class="next-sub">${cleared}/${LEVELS.length} concluídas · ${difficulty.label}</span>
      </div>
    </main>
    <footer class="menu-footer">
      <div class="controls-mini">
        <span class="hint-row"><kbd data-binding="move"></kbd> Move</span>
        <span class="hint-row"><kbd data-binding="shoot"></kbd> Shoot</span>
        <span class="hint-row"><kbd data-binding="slash"></kbd> Slash</span>
        <span class="hint-row"><kbd data-binding="parry"></kbd> Parry</span>
        <span class="hint-row"><kbd data-binding="dash"></kbd> Dash</span>
        <span class="hint-row"><kbd data-binding="special"></kbd> Special</span>
      </div>
      <div class="meta">Uma campanha em três atos</div>
    </footer>
  `;
  ui.activate('menu');
  void nextIdx;
}

export function showLeaderboard(ui: UI): void {
  ui.activate('leaderboard');
  renderLeaderboard(ui.screen('leaderboard'), skinPreview);
}
