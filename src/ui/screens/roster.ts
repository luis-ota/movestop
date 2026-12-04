import { SKINS } from '../../game/catalog';
import { coin, fmtCoins, skinPreview } from '../ui-shared';
import type { UI } from '../ui';

export function showRoster(ui: UI): void {
  const save = ui.getSave();
  const cards = SKINS.map((skin) => {
    const owned = save.owned.includes(skin.id);
    const equipped = save.skin === skin.id;
    let action = 'item';
    let target = skin.id;
    let label = `Comprar ${coin}${fmtCoins(skin.price)}`;
    let disabled = false;
    if (equipped) {
      action = 'noop';
      label = 'Equipado';
      disabled = true;
    } else if (owned) {
      action = 'equip';
      label = 'Equipar';
    }
    return `<article class="shop-card char-card ${equipped ? 'equipped' : ''}">
      ${skin.tag ? `<span class="tag ${skin.tag === 'FOUNDER' ? 'gold' : 'hot'}">${skin.tag}</span>` : ''}
      <div class="preview char-preview">${skinPreview(skin)}</div>
      <div class="info">
        <div class="char-head"><h3 class="s-name">${skin.name}</h3><span class="char-seal" aria-hidden="true">止</span><span class="perk-tag">${skin.perkName}</span></div>
        <p class="perk-desc">${skin.perkDesc}</p>
        <p class="s-desc">${skin.desc}</p>
        <button class="buy ${equipped ? 'owned' : ''}" data-action="${action}" data-id="${target}" ${disabled ? 'disabled' : ''}>${label}</button>
      </div>
    </article>`;
  }).join('');
  const el = ui.screen('roster');
  el.innerHTML = `
    ${ui.topbar(true)}
    <div class="page-head">
      <div>
        <h1 class="page-title">Personagens <em>do ronin</em></h1>
        <p class="page-sub">Cinco ronins, cinco formas de parar o tempo. Todos desbloqueáveis jogando.</p>
      </div>
      <div class="page-actions">
        <button class="btn sm" data-action="shop">Arsenal</button>
      </div>
    </div>
    <div class="scroll-area">
      <div class="shop-grid roster-grid">${cards}</div>
      <div class="roster-quote">
        <span class="rq-mark" aria-hidden="true">止</span>
        <p>“O tempo não é seu inimigo. É o seu ritmo.”</p>
        <small>Cinco posturas. Um único instante. Todos desbloqueáveis jogando.</small>
      </div>
      <div class="shop-note">Perks apply from the next level. Earn coins by playing to unlock characters.</div>
    </div>
  `;
  ui.activate('roster');
}
