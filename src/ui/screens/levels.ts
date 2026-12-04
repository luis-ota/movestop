import { ACTS, LEVELS } from '../../game/levels';
import { fmtTime, breaks, starsRow, ICONS } from '../ui-shared';
import { nextLevel } from './menu';
import type { UI } from '../ui';

export function showLevels(ui: UI): void {
  const save = ui.getSave();
  const next = nextLevel(ui, save);
  let cards = '';
  for (const act of ACTS) {
    const levels = LEVELS.filter((l) => l.act === act.id);
    cards += `<section class="act-block">
      <div class="act-label"><span>${act.name}</span><em>${act.subtitle}</em></div>
      <div class="levels-grid">${levels
        .map((level) => {
          const idx = LEVELS.indexOf(level);
          const locked = idx >= save.unlocked;
          const stars = save.stars[level.id] ?? 0;
          const best = save.best[level.id];
          return `<button class="level-card ${locked ? 'locked' : ''} ${next.id === level.id ? 'next' : ''}" data-action="level" data-index="${idx}" ${locked ? 'disabled' : ''}>
            ${next.id === level.id ? '<span class="card-flag">Próxima</span>' : ''}
            <div class="card-top">
              <span class="num">${String(level.id).padStart(2, '0')}</span>
              <span class="status">${locked ? 'Bloqueada' : stars > 0 ? 'Concluída' : 'Aberta'}</span>
            </div>
            <div class="card-body">
              <h3 class="name">${breaks(level.name)}</h3>
              <p class="desc">${level.subtitle}</p>
              <div class="card-foot">
                <div>${starsRow(stars)}</div>
                <span class="best">${best ? `Melhor ${fmtTime(best)}` : 'Sem recorde'}</span>
                <span class="go">${locked ? '—' : 'Jogar →'}</span>
              </div>
            </div>
            ${locked ? `<span class="lock-badge">${ICONS.lock}</span>` : ''}
          </button>`;
        })
        .join('')}</div>
    </section>`;
  }
  const el = ui.screen('levels');
  el.innerHTML = `
    ${ui.topbar(true)}
    <div class="page-head">
      <div>
        <h1 class="page-title">Fases <em>da campanha</em></h1>
        <p class="page-sub">Três atos. Nove encontros. Uma regra: o tempo obedece ao seu movimento.</p>
      </div>
      <div class="page-actions">
        <button class="btn ghost sm" data-action="roster">Personagens</button>
        <button class="btn sm" data-action="shop">Arsenal</button>
      </div>
    </div>
    <div class="scroll-area">
      ${cards}
      <div class="levels-side">
        <p class="side-note">As 3 estrelas dependem do tempo: complete dentro do par, sem correr. Morrer não apaga seu melhor tempo.</p>
        <div class="controls-mini">
          <span class="hint-row"><kbd data-binding="move"></kbd> Move</span>
          <span class="hint-row"><kbd data-binding="shoot"></kbd> Shoot</span>
          <span class="hint-row"><kbd data-binding="slash"></kbd> Slash</span>
          <span class="hint-row"><kbd data-binding="parry"></kbd> Parry</span>
          <span class="hint-row"><kbd data-binding="dash"></kbd> Dash</span>
          <span class="hint-row"><kbd data-binding="special"></kbd> Special</span>
        </div>
      </div>
    </div>
  `;
  ui.activate('levels');
}
