import { ACTS } from '../../game/levels';
import { DIFFICULTIES, DIFFICULTY_ORDER, getDifficulty } from '../../game/difficulty';
import type { LevelInfo } from '../../game/game';
import { breaks } from '../ui-shared';
import type { UI } from '../ui';

export function showBriefing(ui: UI, info: LevelInfo): void {
  const level = info.level;
  const difficulty = getDifficulty(ui.getSave().difficulty);
  const difficultyOptions = DIFFICULTY_ORDER.map((id) => {
    const def = DIFFICULTIES[id];
    return `<button class="difficulty-btn ${id === difficulty.id ? 'is-active' : ''}" type="button" data-action="difficulty" data-difficulty="${id}" aria-pressed="${id === difficulty.id}">
      <b>${def.label}</b><span>${def.short}</span>
    </button>`;
  }).join('');
  const el = ui.screen('briefing');
  el.innerHTML = `<div class="briefing-card">
    <div class="brief-scroll">
      <div class="kicker">Fase ${String(level.id).padStart(2, '0')} · ${ACTS.find((a) => a.id === level.act)?.name ?? ''}</div>
      <h2>${breaks(level.name)}</h2>
      <p class="sub">${level.subtitle}</p>
      <div class="brief-grid">
        <div><span class="k">Munição</span><span class="v ${info.ammo === 0 ? 'red' : ''}">${info.ammo === 0 ? 'Sem balas' : `${info.ammo} balas`}</span></div>
        <div><span class="k">Vida</span><span class="v">${info.maxHp}</span></div>
        <div><span class="k">Ondas</span><span class="v">${info.waves}</span></div>
      </div>
      <div class="difficulty-picker" role="group" aria-label="Dificuldade">
        <div class="difficulty-head"><span class="k">Dificuldade</span><em>${difficulty.description}</em></div>
        <div class="difficulty-options">${difficultyOptions}</div>
      </div>
      <div class="brief-char"><span>Personagem</span><b>${info.character.name}</b><em>${info.character.perkDesc}</em></div>
      <div class="brief-controls">
        <span class="hint-row"><kbd data-binding="move"></kbd> Move = time moves</span>
        <span class="hint-row"><kbd data-binding="shoot"></kbd> Shoot</span>
        <span class="hint-row"><kbd data-binding="slash"></kbd> Slash</span>
        <span class="hint-row"><kbd data-binding="parry"></kbd> Parry</span>
        <span class="hint-row"><kbd data-binding="dash"></kbd> Dash</span>
        <span class="hint-row"><kbd data-binding="special"></kbd> Special</span>
      </div>
      <div class="brief-touch">
        <span><b>Mover</b> joystick esquerdo</span>
        <span><b>Mirar e atirar</b> arraste na direita</span>
        <span><b>Ações</b> Cortar · Aparo · Dash · Iai</span>
      </div>
      <p class="brief-hint">${level.hint}</p>
    </div>
    <div class="brief-actions">
      <button class="btn ghost sm brief-fullscreen" type="button" data-action="fullscreen">Tela cheia · jogar deitado</button>
      <button class="btn lg" data-action="begin">Entrar <span class="arr">→</span></button>
    </div>
  </div>`;
  ui.activate('briefing');
}
