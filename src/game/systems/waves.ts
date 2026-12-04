import * as THREE from 'three';
import { ENEMY_DEFS, EnemyType, totalWaves, type Spawn } from '../levels';
import { FLOOR_GLYPHS, selectSpawnCell } from '../spawn';
import { EnemyAvatar } from '../voxel';
import { audio } from '../audio';
import { carriedFocus, enemyHpFor } from '../difficulty';
import { createRoninState } from './ronin-boss';

import type { Game } from '../game';

export function spawnWave(g: Game, index: number): void {
  if (!g.level) return;
  g.waveIndex = index;
  g.nextWaveTimer = -1;
  const waves = totalWaves(g.level);
  g.events.onWave(index + 1, waves, Boolean(g.level.boss));

  if (g.level.boss) {
    g.fx.ring(g.boss!.x, g.boss!.z, 0xff3b2e, 3.2, 0.9);
    g.fx.debris(g.boss!.x, 0.4, g.boss!.z, 0xff3b2e, 16, 5);
    audio.spawn();
    return;
  }

  const spawns = g.level.waves[index];
  if (!spawns) return;
  for (const spawn of spawns) {
    const pos = placeSpawn(g, spawn);
    spawnEnemy(g, spawn.type, pos.x, pos.z);
  }
}

/**
 * Where a spawn appears (rules in spawn.ts): a seeded draw from its safe area,
 * or the authored cell if nothing in the level is safe. Judged against the
 * player's current cell, so reachability is checked fresh for every spawn.
 */
export function placeSpawn(g: Game, spawn: Spawn): { x: number; z: number } {
  const level = g.level!;
  const p = g.player;
  if (p) g.nav?.update(g.colliders, p.x, p.z);
  const nav = g.nav;
  const cell = selectSpawnCell(spawn, g.spawnRandom, {
    rows: level.grid.length,
    cols: level.grid[0].length,
    cells: g.floorCellList,
    player: p ? { x: p.x, z: p.z } : null,
    colliders: g.colliders,
    occupied: g.enemies.filter((e) => e.alive).map((e) => ({ x: e.x, z: e.z })),
    isFloor: (cell) => FLOOR_GLYPHS.includes(level.grid[cell.row][cell.col]),
    isReachable: (cell) => !nav || Number.isFinite(nav.distanceAt(nav.cellOf(cell.x, cell.z))),
  });
  return cell ?? { x: spawn.at[1] - g.halfW, z: spawn.at[0] - g.halfH };
}

export function spawnEnemy(g: Game, type: EnemyType, x: number, z: number): void {
  const def = ENEMY_DEFS[type];
  const avatar = new EnemyAvatar(def.color, def.body, def.scale * 1.55, type);
  avatar.group.position.set(x, 0, z);
  g.gameGroup.add(avatar.group);

  let laser: THREE.Line | null = null;
  let laserMat: THREE.LineBasicMaterial | null = null;
  if (type === 'sniper') {
    const geo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, 1.0, z), new THREE.Vector3(x, 0.6, z - 1)]);
    laserMat = new THREE.LineBasicMaterial({ color: 0xff3d6a, transparent: true, opacity: 0, depthWrite: false });
    laser = new THREE.Line(geo, laserMat);
    laser.visible = false;
    // its endpoints are rewritten every frame; the bounding sphere of the first two points would cull it
    laser.frustumCulled = false;
    g.gameGroup.add(laser);
  }

  g.enemies.push({
    type,
    x,
    z,
    angle: Math.atan2((g.player?.x ?? 0) - x, (g.player?.z ?? 0) - z),
    hp: enemyHpFor(type, g.loadout.difficulty),
    alive: true,
    avatar,
    fireTimer: 1.1 + Math.random() * 1.2,
    attackCd: 0,
    visibility: 1,
    trailTimer: 0,
    ronin: def.ronin ? createRoninState(g, def.ronin, def.color, x, z) : null,
    dodgeTime: 0,
    dodgeCd: 0,
    dodgeX: 0,
    dodgeZ: 0,
    windup: 0,
    windupMax: 0,
    windupClock: 'world',
    attackKind: 'shot',
    aimAngle: Math.atan2((g.player?.x ?? 0) - x, (g.player?.z ?? 0) - z),
    bashRecovery: 0,
    burstLeft: 0,
    burstTimer: 0,
    charge: 0,
    strafeDir: Math.random() < 0.5 ? -1 : 1,
    grace: 0.65,
    lungeTime: 0,
    lungeCd: 0,
    lungeX: 0,
    lungeZ: 0,
    laser,
    laserMat,
    def,
  });

  g.fx.ring(x, z, def.color, 0.9, 0.45);
  g.fx.debris(x, 0.3, z, def.color, 5, 2.4, 0.07);
}

export function spawnBossAdds(g: Game, count: number): void {
  if (!g.boss || !g.level) return;
  const spots: [number, number][] = [
    [5, 1],
    [5, 15],
    [10, 1],
    [10, 15],
    [7, 1],
    [7, 15],
  ];
  for (let i = 0; i < count; i++) {
    const spot = spots[(g.boss.addsSpawned + i) % spots.length];
    const pos = placeSpawn(g, { type: 'gunner', at: spot, fixed: true });
    spawnEnemy(g, i % 2 === 0 ? 'gunner' : 'burster', pos.x, pos.z);
    g.fx.ring(pos.x, pos.z, 0xffb02e, 1.4, 0.55);
    g.boss.addsSpawned++;
  }
  audio.spawn();
}

export function checkWaveProgress(g: Game, dt: number): void {
  if (!g.level || g.state !== 'playing') return;
  // the sandbox has no waves and is never "won"
  if (g.sandbox) return;
  if (g.boss) {
    // covers a boss killed on the very frame the player died, then revived
    if (!g.boss.alive || g.boss.hp <= 0) g.completeLevel();
    return;
  }
  const alive = g.enemies.filter((e) => e.alive).length;
  if (alive > 0) {
    g.nextWaveTimer = -1;
    return;
  }
  if (g.completionPending) return;
  if (g.waveIndex < g.level.waves.length - 1) {
    if (g.nextWaveTimer < 0) {
      g.nextWaveTimer = 1.05;
    } else {
      g.nextWaveTimer -= dt;
      if (g.nextWaveTimer <= 0) {
        spawnWave(g, g.waveIndex + 1);
      }
    }
  } else {
    g.completeLevel();
  }
}

export function completeLevel(g: Game): void {
  // the sandbox is never won, not even by killing the final boss there
  if (g.sandbox) return;
  if (g.completionPending) return;
  // a hit and the last kill can land in the same frame; dying wins, never "dead and won"
  if (g.state !== 'playing') return;
  g.completionPending = true;
  g.focusCarry = carriedFocus(g.focus, g.difficulty.id);
  g.state = 'won';
  g.stateTimer = 1.25;
  g.fx.confetti(g.player?.x ?? 0, g.player?.z ?? 0);
  g.shake = Math.max(g.shake, 0.5);
  audio.win();
  g.emitHud();
}
