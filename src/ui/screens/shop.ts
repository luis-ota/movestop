import { PACKS, SKINS, THEMES, TRAILS, UPGRADES, type CosmeticDef, type CoinPack } from '../../game/catalog';
import { formatBRL, paidWallet, paymentsAvailable } from '../../game/payments';
import { coin, fmtCoins, ICONS, itemPreview, packPreview, iconButton, type ShopTab } from '../ui-shared';
import type { UI } from '../ui';

export function showShop(ui: UI, tab: ShopTab = 'personagens'): void {
  if (tab === 'moedas' && !paymentsAvailable()) tab = 'personagens';
  ui.tab = tab;
  const save = ui.getSave();
  const tabs: { id: ShopTab; label: string }[] = [
    { id: 'personagens', label: 'Personagens' },
    { id: 'temas', label: 'Temas' },
    { id: 'rastros', label: 'Rastros' },
    { id: 'melhorias', label: 'Melhorias' },
    ...(paymentsAvailable() ? [{ id: 'moedas' as ShopTab, label: 'Coins' }] : []),
  ];
  const tabHtml = tabs
    .map(
      (t) =>
        `<button class="shop-tab ${ui.tab === t.id ? 'active' : ''}" data-action="shop-tab" data-tab="${t.id}"><span class="tab-dot"></span>${t.label}</button>`,
    )
    .join('');

  let content = '';
  if (tab === 'moedas') {
    content = `<div class="founder-banner">
        <div>
          <div class="fb-kicker">Founder Pack · edição limitada</div>
          <h3>Vista-se de ouro.<br>E de neon.</h3>
          <p>1500 moedas + personagem DAIMYO + tema NEON + rastro PLASMA. Um agradecimento a quem financiou o protótipo.</p>
        </div>
        <div class="fb-side">
          <div class="fb-price">${formatBRL(1990)}<small>Pagamento único</small></div>
          <button class="btn gold" data-action="buy-pack" data-id="pack-founder">Ver pacote</button>
        </div>
      </div>
      <div class="shop-grid">${PACKS.map((p) => packCard(ui, p)).join('')}</div>
      <p class="shop-note"><b>Stripe hosted checkout.</b> Paid coins are stored on the server and kept separate from earned coins. An item must be covered by either balance; balances cannot be combined. Revives use earned coins only. Save your recovery key before checkout.</p>
      <p class="shop-note">Paid balance: ${fmtCoins(paidWallet().balance)}${paidWallet().review ? ' · Account requires support review' : ''}</p>
      <button class="btn ghost sm" data-action="restore-payments">Restore purchases</button>
      <button class="btn ghost sm" data-action="refresh-payments">Refresh purchases</button>`;
  } else {
    const items = tab === 'personagens' ? SKINS : tab === 'temas' ? THEMES : tab === 'rastros' ? TRAILS : UPGRADES;
    content = `<div class="shop-grid">${items.map((item) => itemCard(ui, item)).join('')}</div>
      <p class="shop-note">Moedas são ganhas jogando: 120–600 por fase + 15 por fragmento. Nada aqui é pay-to-win: perks são alternativas, não upgrades infinitos.</p>`;
  }

  const el = ui.screen('shop');
  el.innerHTML = `
    <header class="topbar shop-head">
      <div class="topbar-left">
        <button class="btn ghost sm" data-action="close-shop">← Voltar</button>
        <span class="brand-chip"><i class="sq"></i>Loja</span>
      </div>
      <div class="topbar-right">
        <span class="shop-balance">${coin}<span class="js-coins">${fmtCoins(save.coins)}</span></span>
        ${iconButton('mute', save.muted ? ICONS.mute : ICONS.sound, 'Som')}
      </div>
    </header>
    <div class="page-head" style="margin-top:14px">
      <div>
        <h1 class="page-title">Arsenal <em>do ronin</em></h1>
        <p class="page-sub">Aparências, perks e moedas. Fragmentos são ganhos em campo.</p>
      </div>
    </div>
    <div class="shop-tabs">${tabHtml}</div>
    <div class="scroll-area">${content}</div>
  `;
  ui.activate('shop');
}

export function itemCard(ui: UI, item: CosmeticDef): string {
  const save = ui.getSave();
  const owned = save.owned.includes(item.id);
  const equipped =
    (item.type === 'skin' && save.skin === item.id) ||
    (item.type === 'theme' && save.theme === item.id) ||
    (item.type === 'trail' && save.trail === item.id);
  let action = 'item';
  let target = item.id;
  let label = `Comprar ${coin}${fmtCoins(item.price)}`;
  let disabled = false;
  if (owned) {
    if (item.type === 'upgrade') {
      action = 'noop';
      label = 'Ativo';
      disabled = true;
    } else if (equipped) {
      action = 'noop';
      label = 'Equipado';
      disabled = true;
    } else {
      action = 'equip';
      label = 'Equipar';
    }
  }
  const perk =
    item.type === 'skin'
      ? `<p class="perk-line"><b>${item.perkName}</b> · ${item.perkDesc}</p>`
      : '';
  return `<article class="shop-card ${item.type === 'skin' ? 'skin-card' : ''} ${equipped ? 'equipped' : ''}">
    ${item.tag ? `<span class="tag ${item.tag === 'NOVO' ? 'hot' : ''}">${item.tag}</span>` : ''}
    <div class="preview">${itemPreview(item)}</div>
    <div class="info">
      <div class="shop-name-row"><h3 class="s-name">${item.name}</h3>${item.type === 'skin' ? '<span class="char-seal" aria-hidden="true">止</span>' : ''}</div>
      ${perk}
      <p class="s-desc">${item.desc}</p>
      <button class="buy ${equipped ? 'owned' : ''}" data-action="${action}" data-id="${target}" ${disabled ? 'disabled' : ''}>${label}</button>
    </div>
  </article>`;
}

export function packCard(ui: UI, pack: CoinPack): string {
  return `<article class="shop-card pack-card ${pack.best ? 'best' : ''}">
    ${pack.tag ? `<span class="tag ${pack.tag === 'LIMITADO' ? 'hot' : pack.best ? 'gold' : ''}">${pack.tag}</span>` : ''}
    <div class="preview">
      ${packPreview(pack)}
      <span class="pack-amount">${coin}${fmtCoins(pack.coins)}</span>
    </div>
    <div class="info">
      <h3 class="s-name">${pack.name} ${pack.bonus ? `<span class="bonus">${pack.bonus}</span>` : ''}</h3>
      <p class="s-desc">${pack.desc}</p>
      <button class="buy" data-action="buy-pack" data-id="${pack.id}">${formatBRL(pack.priceCents)}</button>
    </div>
  </article>`;
}
