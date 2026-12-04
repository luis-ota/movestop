import { LEVELS } from '../../game/levels';
import { getDifficulty } from '../../game/difficulty';
import { coin, fmtTime, fmtCoins, type DeathView, type WinView } from '../ui-shared';
import { showMenu } from './menu';
import type { UI } from '../ui';

export function showPause(ui: UI): void {
  const enteringFromHud = ui.active === 'hud';
  const level = ui.currentLevelId ? LEVELS.find((l) => l.id === ui.currentLevelId) : null;
  const save = ui.getSave();
  const difficulty = getDifficulty(save.difficulty);
  const el = ui.screen('pause');
  const focused = document.activeElement as HTMLElement | null;
  const hadPauseFocus = el.contains(focused);
  const focusedAction = hadPauseFocus ? focused?.dataset.action : undefined;
  el.innerHTML = `<div class="dark-card pause-card">
    <div class="kicker">${level ? `Fase ${String(level.id).padStart(2, '0')} · ${level.name.replace(/\n/g, ' ')}` : 'MOVESTOP'} · ${difficulty.label}</div>
    <h2>Pausa.</h2>
    <p>O tempo está do seu lado. Ele também espera.</p>
    <div class="pause-actions">
      <button class="btn lg wide" data-action="resume">Resume</button>
      <div class="row"><button class="btn ghost" data-action="restart">Recomeçar</button><button class="btn ghost" data-action="quit">Sair</button></div>
      <button class="btn ghost sm wide" data-action="mute">${save.muted ? 'Som desligado' : 'Som ligado'}</button>
      <button class="btn ghost sm wide" data-action="economy" aria-pressed="${save.economy}" title="Render at 30 frames per second to use less CPU and battery">Energy saving · ${save.economy ? '30' : '60'} fps</button>
      <button class="btn ghost sm wide" data-action="settings">Controls</button>
    </div>
  </div>`;
  ui.activate('pause');
  if (enteringFromHud || hadPauseFocus) {
    const next = Array.from(el.querySelectorAll<HTMLButtonElement>('button[data-action]:not(:disabled)'))
      .find((button) => button.dataset.action === focusedAction);
    (next ?? el.querySelector<HTMLButtonElement>('[data-action="resume"]'))?.focus({ preventScroll: true });
  }
}

export function closeSettings(ui: UI): void {
  ui.cleanupSettings?.(); ui.cleanupSettings = null;
  if (ui.settingsOrigin === 'pause') showPause(ui); else showMenu(ui);
  ui.screen(ui.settingsOrigin).querySelector<HTMLElement>('[data-action="settings"]')?.focus();
}

export function showDeath(ui: UI, view: DeathView): void {
  ui.lastDeathView = view;
  const save = ui.getSave();
  const canRevive = save.coins >= view.reviveCost;
  const missing = Math.max(0, view.reviveCost - save.coins);
  const el = ui.screen('death');
  el.innerHTML = `<div class="dark-card death-card">
    <div class="kicker">Fase ${String(view.level.id).padStart(2, '0')} · ${view.level.name.replace(/\n/g, ' ')}</div>
    <h2>Você<br><em>parou.</em></h2>
    <p>O relógio não perdoa hesitação. Mas o ronin ainda pode voltar.</p>
    <div class="death-stats">
      <div class="ds">Abates<b>${view.kills}</b></div>
      <div class="ds">Tempo<b>${fmtTime(view.time)}</b></div>
      <div class="ds">Saldo<b>${fmtCoins(save.coins)}</b></div>
    </div>
    <div class="death-actions">
      <button class="btn lg wide" data-action="retry">Recomeçar</button>
      <button class="btn revive-btn wide" data-action="${canRevive ? 'revive' : 'revive-shop'}">Reviver · ${coin}${view.reviveCost}</button>
      ${!canRevive ? `<span class="revive-note">Faltam ${fmtCoins(missing)} moedas · ver pacotes</span>` : `<span class="revive-note">Você volta na hora, com o mundo congelado</span>`}
      <div class="row">
        <button class="btn ghost" data-action="shop">Loja</button>
        <button class="btn ghost" data-action="quit">Menu</button>
      </div>
    </div>
  </div>`;
  ui.activate('death');
}

export function showWin(ui: UI, view: WinView): void {
  ui.lastWinView = view;
  const save = ui.getSave();
  const el = ui.screen('win');
  const bossDone = view.level.id === LEVELS.length;
  el.innerHTML = `<div class="dark-card win-card">
    <div class="kicker">Fase ${String(view.level.id).padStart(2, '0')} · concluída</div>
    <h2>${bossDone ? 'O relógio<br><em>parou.</em>' : 'Tempo<br><em>limpo.</em>'}</h2>
    <div class="win-stars">${[0, 1, 2].map((i) => `<i class="star ${i < view.stars ? 'on' : ''}"></i>`).join('')}</div>
    <div class="win-rewards">
      <div><span class="k">Tempo</span><span class="v">${fmtTime(view.time)}</span></div>
      <div><span class="k">Fragmentos</span><span class="v">${view.fragments}/${view.fragmentsTotal}</span></div>
      <div><span class="k">Moedas</span><span class="v gold">+${fmtCoins(view.coinsEarned)}</span></div>
    </div>
    ${
      view.allDone
        ? `<div class="unlock-note">Campanha concluída. Obrigado por jogar o protótipo.</div>`
        : view.newlyUnlocked
          ? `<div class="unlock-note">Nova fase desbloqueada · ${view.newlyUnlocked.name.replace(/\n/g, ' ')}</div>`
          : ''
    }
    <div class="win-actions">
      ${
        view.nextIndex !== null
          ? `<button class="btn lg wide" data-action="next">Próxima fase <span class="arr">→</span></button>`
          : `<button class="btn lg wide" data-action="levels">Ver todas as fases</button>`
      }
      <div class="row">
        <button class="btn ghost" data-action="retry">Repetir</button>
        <button class="btn ghost" data-action="shop">Loja</button>
      </div>
      <button class="btn ghost sm" data-action="quit">Menu</button>
    </div>
    <p class="revive-note" style="margin-top:10px">Saldo: ${fmtCoins(save.coins)} moedas</p>
  </div>`;
  ui.activate('win');
}
