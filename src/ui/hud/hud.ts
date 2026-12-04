import { ACTS, LEVELS } from '../../game/levels';
import type { HudState } from '../../game/game';
import { renderTouchHud } from '../mobile-controls';
import { fmtTime, ICONS, iconButton, toSentenceAct } from '../ui-shared';
import { clearTouchHud } from '../touch-hud';
import { drawRadar } from './radar';
import type { UI } from '../ui';

export function buildHud(ui: UI): void {
  const el = ui.screen('hud');
  el.innerHTML = `
    <div class="hud-top">
      <div class="hud-left">
        <div class="ammo-card">
          <div class="ammo-label"><span>Munição</span><span class="js-level">Fase 01</span></div>
          <div class="ammo-value"><span class="js-ammo">6</span><small class="js-ammo-note">restantes</small></div>
          <div class="ammo-pips js-pips"></div>
          <div class="hp-row js-hp"></div>
          <div class="unarmed-tag js-unarmed" hidden>Sem balas · use a katana</div>
        </div>
        <div class="abilities">
          <div class="ability"><span class="ab-key" data-binding="dash"></span><span class="ab-name">Dash</span><div class="ab-bar"><i class="js-dash"></i></div></div>
          <div class="ability"><span class="ab-key" data-binding="parry"></span><span class="ab-name">Aparo</span><div class="ab-bar"><i class="js-parry"></i></div></div>
        </div>
        <div class="focus-meter js-focusbox">
          <div class="focus-head"><span class="focus-key" data-binding="special"></span><span class="focus-label js-focuslabel">Iai</span><span class="focus-pct js-focuspct">0</span></div>
          <div class="focus-track"><i class="js-focus"></i></div>
        </div>
      </div>
      <div class="hud-center">
        <div class="hud-objective">
          <span class="obj-label js-act">Ato I</span>
          <span class="obj-main"><span class="js-objective">Onda 1/3</span> · <b class="js-enemies">4</b> restantes</span>
        </div>
      </div>
      <div class="hud-right">
        <div class="hud-stat"><span class="k">Tempo</span><span class="v js-time">00:00</span></div>
        <div class="hud-stat"><span class="k">Fragmentos</span><span class="v gold js-frag">0/3</span></div>
        ${iconButton('pause', ICONS.pause, 'Pause')}
        ${iconButton('mute', ui.getSave().muted ? ICONS.mute : ICONS.sound, ui.getSave().muted ? 'Unmute' : 'Mute')}
      </div>
    </div>
    <div class="hud-bottom">
      <div class="time-meter js-timemeter">
        <div class="tm-head"><span>Tempo do mundo</span><span class="tm-state js-timestate">Parado</span></div>
        <div class="tm-bar"><div class="tm-fill js-timefill"></div></div>
      </div>
      <div class="boss-bar js-boss" hidden>
        <div class="boss-head"><span class="boss-name js-bossname">O RELOJOEIRO</span><span class="boss-hp js-bosshp">14 / 14</span></div>
        <div class="boss-track"><i class="boss-lag js-bosslag"></i><i class="boss-fill js-bossfill"></i></div>
      </div>
      <div class="hud-tools">
        <div class="radar" aria-label="Radar de inimigos">
          <canvas width="180" height="180"></canvas>
          <span class="radar-n">N</span>
        </div>
        <div class="hud-hints">
          <span class="hint-row"><kbd data-binding="move"></kbd> Move</span>
          <span class="hint-row"><kbd data-binding="shoot"></kbd> Shoot</span>
          <span class="hint-row"><kbd data-binding="slash"></kbd> Slash</span>
          <span class="hint-row"><kbd data-binding="parry"></kbd> Parry</span>
          <span class="hint-row"><kbd data-binding="dash"></kbd> Dash</span>
        </div>
      </div>
    </div>
  `;
  const q = (sel: string) => el.querySelector(sel) as HTMLElement;
  ui.hudRefs = {
    ammo: q('.js-ammo'),
    ammoNote: q('.js-ammo-note'),
    pips: q('.js-pips'),
    hp: q('.js-hp'),
    unarmed: q('.js-unarmed'),
    level: q('.js-level'),
    act: q('.js-act'),
    objective: q('.js-objective'),
    enemies: q('.js-enemies'),
    time: q('.js-time'),
    frag: q('.js-frag'),
    dash: q('.js-dash'),
    parry: q('.js-parry'),
    timeMeter: q('.js-timemeter'),
    timeState: q('.js-timestate'),
    timeFill: q('.js-timefill'),
    boss: q('.js-boss'),
    bossName: q('.js-bossname'),
    bossHp: q('.js-bosshp'),
    bossFill: q('.js-bossfill'),
    bossLag: q('.js-bosslag'),
    objectiveBox: q('.hud-objective'),
    radar: q('.radar canvas') as HTMLCanvasElement,
    focus: q('.js-focus'),
    focusBox: q('.js-focusbox'),
    focusLabel: q('.js-focuslabel'),
    focusPct: q('.js-focuspct'),
  };
  placeBossBar(ui, el);
  ui.hudBuilt = true;
}

/**
 * The boss bar lives low and centred in the bottom row; on windows both
 * narrow and short (e.g. 200% zoom) that row has no room left, so it moves
 * to the top row's centre lane, free during a boss fight (the objective hides).
 */
export function placeBossBar(ui: UI, hud: HTMLElement): void {
  const bar = hud.querySelector<HTMLElement>('.js-boss');
  const center = hud.querySelector<HTMLElement>('.hud-center');
  const bottom = hud.querySelector<HTMLElement>('.hud-bottom');
  const tools = hud.querySelector<HTMLElement>('.hud-tools');
  if (!bar || !center || !bottom || !tools) return;
  const cramped = window.matchMedia('(max-width: 680px) and (max-height: 440px)');
  ui.placeBoss = () => {
    if (document.body.classList.contains('touch')) {
      if (bar.parentElement !== bottom) bottom.insertBefore(bar, tools);
      return;
    }
    // the bottom row keeps ~44rem for its sides (style.css): large text leaves the bar no room
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const top = cramped.matches || window.innerWidth - 44 * rem < 240;
    if (top && bar.parentElement !== center) center.appendChild(bar);
    else if (!top && bar.parentElement !== bottom) bottom.insertBefore(bar, tools);
  };
  ui.placeBoss();
  cramped.addEventListener('change', ui.placeBoss);
  window.addEventListener('resize', ui.placeBoss);
}

export function showHUD(ui: UI): void {
  if (!ui.hudBuilt) buildHud(ui);
  ui.placeBoss(); // text size may have changed since (accessibility settings)
  const returningFromPause = ui.active === 'pause';
  ui.activate('hud');
  if (returningFromPause) ui.screen('hud').focus({ preventScroll: true });
  clearTouchHud(ui);
  ui.lastHudKey = '';
}

export function updateHud(ui: UI, hud: HudState): void {
  if (ui.active !== 'hud' || !ui.hudRefs.ammo) return;
  const key = `${ui.currentLevelId}|${hud.ammo}|${hud.hp}|${hud.maxHp}|${hud.wave}|${hud.enemies}|${hud.fragments}|${hud.bossHp}|${hud.unarmed}`;
  if (key !== ui.lastHudKey) {
    ui.lastHudKey = key;
    ui.hudRefs.ammo.textContent = String(hud.ammo);
    ui.hudRefs.ammoNote.textContent = hud.ammo === 0 ? 'vazio' : 'restantes';
    ui.hudRefs.pips.innerHTML = Array.from({ length: Math.min(12, hud.ammo) }, () => '<i class="ammo-pip"></i>').join('');
    ui.hudRefs.hp.innerHTML = Array.from({ length: hud.maxHp }, (_, i) => `<i class="hp-cell ${i < hud.hp ? '' : 'lost'}"></i>`).join('');
    ui.hudRefs.unarmed.hidden = !hud.unarmed;
    ui.hudRefs.enemies.textContent = String(hud.enemies);
    ui.hudRefs.frag.textContent = `${hud.fragments}/${hud.fragmentsTotal}`;
    ui.hudRefs.objective.textContent = `Onda ${Math.max(1, hud.wave)}/${hud.waves}`;
    const boss = hud.bossMax > 0;
    ui.hudRefs.boss.hidden = !boss;
    // the boss bar takes the objective's slot in the top row (#9)
    ui.hudRefs.objectiveBox.hidden = boss;
    if (boss) {
      ui.hudRefs.bossName.textContent = hud.bossName;
      ui.hudRefs.bossHp.textContent = `${hud.bossHp} / ${hud.bossMax}`;
      const pct = Math.max(0, (hud.bossHp / hud.bossMax) * 100);
      // the pale segment is the damage just taken: it follows the bar after a
      // beat; a refill (the Ronin's second phase) jumps straight up instead
      const healed = pct > ui.lastBossPct;
      ui.hudRefs.boss.classList.toggle('heal', healed);
      ui.hudRefs.bossFill.style.width = `${pct}%`;
      ui.hudRefs.bossLag.style.width = `${pct}%`;
      ui.lastBossPct = pct;
    }
    const curLevel = LEVELS[Math.min(LEVELS.length - 1, Math.max(0, hud.wave - 1))];
    if (ui.currentLevelId) {
      const info = LEVELS.find((l) => l.id === ui.currentLevelId);
      if (info) {
        ui.hudRefs.level.textContent = `Fase ${String(info.id).padStart(2, '0')}`;
        ui.hudRefs.act.textContent = toSentenceAct(ACTS.find((a) => a.id === info.act)?.name ?? '');
      }
    } else if (curLevel) {
      ui.hudRefs.act.textContent = ACTS.find((a) => a.id === curLevel.act)?.name ?? '';
    }
  }
  ui.hudRefs.time.textContent = fmtTime(hud.time);
  ui.hudRefs.dash.style.width = `${Math.round(Math.max(0, Math.min(1, hud.dash)) * 100)}%`;
  ui.hudRefs.parry.style.width = `${Math.round(Math.max(0, Math.min(1, hud.parry)) * 100)}%`;
  renderTouchHud(ui.root, hud);
  const focus = Math.max(0, Math.min(100, hud.focus));
  ui.hudRefs.focus.style.width = `${Math.round(focus)}%`;
  ui.hudRefs.focusBox.classList.toggle('ready', focus >= 100);
  ui.hudRefs.focusLabel.textContent = focus >= 100 ? 'Iai pronto' : 'Iai';
  ui.hudRefs.focusPct.textContent = String(Math.floor(focus));
  if (ui.touchIai) ui.touchIai.classList.toggle('ready', focus >= 100);
  const stopped = hud.timeScale < 0.45;
  ui.hudRefs.timeMeter.classList.toggle('stopped', stopped);
  ui.hudRefs.timeState.textContent = stopped ? 'Parado' : 'Andando';
  ui.hudRefs.timeFill.style.width = `${Math.max(5, Math.round(hud.timeScale * 100))}%`;
  ui.vignette.classList.toggle('on', stopped && ui.active === 'hud');
  drawRadar(ui, hud);
}
