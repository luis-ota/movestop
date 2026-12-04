import { totalWaves } from '../levels';
import type { RadarBlip } from '../game-types';
import type { Game } from '../game';

export function emitHud(g: Game): void {
  const p = g.player;
  if (!p) return;
  const radar: RadarBlip[] = [
    ...g.enemies
      // a cloaked enemy only shows on the radar when it shows in the world
      .filter((e) => e.alive && e.visibility >= (e.def.cloak?.radarAbove ?? 0))
      .map((e) => ({ x: e.x, z: e.z, kind: e.ronin ? ('boss' as const) : ('enemy' as const) })),
    ...g.coins.filter((c) => !c.taken).map((c) => ({ x: c.x, z: c.z, kind: 'coin' as const })),
  ];
  if (g.boss?.alive) radar.push({ x: g.boss.x, z: g.boss.z, kind: 'boss' });
  const bar = bossBar(g);
  g.events.onHud({
    ammo: p.ammo,
    radar,
    playerX: p.x,
    playerZ: p.z,
    playerAngle: p.angle,
    enemies: g.enemies.filter((e) => e.alive).length + (g.boss?.alive ? 1 : 0),
    wave: g.waveIndex + 1,
    waves: g.level ? totalWaves(g.level) : 1,
    fragments: g.fragments,
    fragmentsTotal: g.fragmentsTotal,
    time: g.levelTime,
    timeScale: g.timeScale,
    hp: p.hp,
    maxHp: p.maxHp,
    dash: p.dashMax > 0 ? 1 - p.dashCd / p.dashMax : 1,
    parry: p.parryMax > 0 ? 1 - p.parryCd / p.parryMax : 1,
    fireCooldown: p.fireCd,
    slashCooldown: p.slashCd,
    unarmed: p.ammo <= 0 && (g.level?.ammo ?? 0) === 0,
    focus: g.focus,
    bossHp: bar.hp,
    bossMax: bar.max,
    bossName: bar.name,
  });
}

/**
 * The top bar: the final boss when there is one (as before), otherwise a
 * living ronin, whose two phases read as one bar of 2 × hpPerPhase hits.
 */
export function bossBar(g: Game): { hp: number; max: number; name: string } {
  if (g.boss) {
    return {
      hp: g.boss.alive ? g.boss.hp : 0,
      max: g.boss.maxHp,
      name: g.level?.bossName || 'O Relojoeiro',
    };
  }
  const ronin = g.enemies.find((e) => e.alive && e.ronin);
  if (ronin?.ronin) {
    const r = ronin.ronin;
    const per = r.tuning.hpPerPhase;
    return {
      hp: ronin.hp + (r.phase === 1 ? per : 0),
      max: per * 2,
      name: `Ronin · ${r.phase === 1 ? 'I' : 'II'}`,
    };
  }
  return { hp: 0, max: 0, name: '' };
}

export function emitWin(g: Game): void {
  if (g.winSent || !g.level) return;
  g.winSent = true;
  g.events.onWin({
    level: g.levelIndex + 1,
    time: g.levelTime,
    fragments: g.fragments,
    fragmentsTotal: g.fragmentsTotal,
    kills: g.kills,
    deaths: g.deaths,
  });
}

export function emitDeath(g: Game): void {
  if (g.deathSent || !g.level) return;
  g.deathSent = true;
  g.events.onDeath({
    level: g.levelIndex + 1,
    time: g.levelTime,
    fragments: g.fragments,
    fragmentsTotal: g.fragmentsTotal,
    kills: g.kills,
    deaths: g.deaths,
  });
}
