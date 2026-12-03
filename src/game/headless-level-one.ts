/** Offline experiment only. Not imported by the client or server entry points. */
import { arenaCollider, omitArenaCover } from './arena-colliders';
import { advanceCampaignFireCooldown, CAMPAIGN_EMPTY_FIRE_COOLDOWN, CAMPAIGN_FIRE_COOLDOWN, CAMPAIGN_MOVE_SPEED,
  CAMPAIGN_PLAYER_RADIUS, CAMPAIGN_WAVE_DELAY_SECONDS, campaignTimeScale, damp } from './campaign-rules';
import { LEVEL_ONE_SCORE_RULES, projectLevelOneScore } from './ranked-level-one-score';
import { enemyHpFor, getDifficulty, playerMaxHpFor, startingAmmoFor } from './difficulty';
import { consumeEnemySpawnGrace, ENEMY_SPAWN_GRACE_SECONDS, initialEnemyFireDelay, initialEnemyStrafe } from './enemy-activation';
import { clearEnemySight, steerKitingEnemy } from './enemy-steering';
import { enemyShotAngle, ENEMY_SHOT_OFFSET } from './enemy-shot';
import { enemyDropsAmmo } from './ammo-drop';
import { separateEnemyPair } from './enemy-separation';
import { ENEMY_DEFS, expandLevel, LEVELS } from './levels';
import { analogMoveVector, moveCircle, segAABB, type Box, type Point } from './movement';
import { NavGrid } from './navigation';
import { createSpawnRandom, FLOOR_GLYPHS, selectSpawnCell } from './spawn';

export const LEVEL_ONE_EXPERIMENT = Object.freeze({
  id: 'level-one-headless-poc-v10', level: 1, difficulty: 'normal', seed: 0x17_01,
  tickRate: LEVEL_ONE_SCORE_RULES.tickRate, maxTicks: LEVEL_ONE_SCORE_RULES.maxTicks, maxProjectiles: 96, baseHp: 1, upgrades: 0,
} as const);
const rules = LEVEL_ONE_EXPERIMENT;
const level = expandLevel(LEVELS[0], 9);
const difficulty = getDifficulty(rules.difficulty);
const gunner = ENEMY_DEFS.gunner;
const dt = 1 / rules.tickRate;
const rows = level.grid.length, cols = level.grid[0].length;
const halfWidth = (cols - 1) / 2, halfHeight = (rows - 1) / 2;
const cells = level.grid.flatMap((row, r) => Array.from(row, (tile, col) => ({ row: r, col, tile, x: col - halfWidth, z: r - halfHeight })));
const origin = cells.find(cell => cell.tile === 'P')!;
const floor = cells.filter(cell => FLOOR_GLYPHS.includes(cell.tile));
const walls = cells.flatMap(cell => {
  if (cell.tile === '#') return [arenaCollider('wall', cell.x, cell.z)];
  if (omitArenaCover(cell.x, cell.z, origin.x, origin.z)) return [];
  if (cell.tile === 'x') return [arenaCollider('crate', cell.x, cell.z)];
  if (cell.tile === 'b') return [arenaCollider('barrel', cell.x, cell.z)];
  if (cell.tile === 'R') return [arenaCollider('rock', cell.x, cell.z)];
  return [];
});
const arena = { colliders: walls, halfW: halfWidth, halfH: halfHeight };

export interface LevelOneIntent { moveX: number; moveZ: number; aimX: number; aimZ: number; fire: boolean }
export type LevelOneOutcome = { kind: 'clear'; ticks: number; elapsedMs: number; stars: 1 | 2 | 3 }
  | { kind: 'death' | 'timeout' | 'budget-exceeded'; ticks: number };
interface Gunner extends Point { id: number; hp: number; cooldown: number; windup: number; angle: number; strafeDir: number; grace: number }
interface Projectile extends Point { vx: number; vz: number; life: number; player: boolean; shooterId?: number }

function aimDirection(x: number, z: number): Point {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return { x: 0, z: 0 };
  const largest = Math.max(Math.abs(x), Math.abs(z));
  if (largest === 0) return { x: 0, z: 0 };
  const scaledX = x / largest, scaledZ = z / largest;
  const length = Math.hypot(scaledX, scaledZ);
  return { x: scaledX / length, z: scaledZ / length };
}

export function levelOneMoveIntent(x: number, z: number): Point {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return { x: 0, z: 0 };
  return analogMoveVector(Math.max(-1, Math.min(1, x)), Math.max(-1, Math.min(1, z)));
}

function wallTime(x: number, z: number, dx: number, dz: number, boxes: readonly Box[]): number {
  let t = Infinity;
  for (const box of boxes) t = Math.min(t, segAABB(x, z, dx, dz, box.minX, box.maxX, box.minZ, box.maxZ));
  return t;
}

function circleTime(bullet: Projectile, dx: number, dz: number, target: Point, radius: number): number {
  const x = bullet.x - target.x, z = bullet.z - target.z;
  const distance = x * x + z * z - radius * radius;
  if (distance <= 0) return 0;
  const a = dx * dx + dz * dz, b = x * dx + z * dz;
  const discriminant = b * b - a * distance;
  if (a === 0 || discriminant < 0) return Infinity;
  const t = (-b - Math.sqrt(discriminant)) / a;
  return t >= 0 && t <= 1 ? t : Infinity;
}

/** One input per tick, no wall clock, frame state, transcript, save or score input. */
export function createLevelOneExperiment(options?: Readonly<{ projectileLimitForTest: number }>) {
  // Offline fixtures may lower the limit to exercise overflow. Capture it once;
  // neither tick inputs nor later edits to the options can change it.
  const projectileLimit = options?.projectileLimitForTest ?? rules.maxProjectiles;
  if (!Number.isInteger(projectileLimit) || projectileLimit < 1 || projectileLimit > rules.maxProjectiles) {
    throw new RangeError('Projectile limit must be a positive integer within the ruleset budget');
  }
  const spawnRandom = createSpawnRandom(rules.seed);
  const combat = createSpawnRandom(rules.seed ^ 0xa168);
  const nav = new NavGrid(cols, rows);
  const player = { x: origin.x, z: origin.z, vx: 0, vz: 0, fireCd: 0,
    hp: playerMaxHpFor(rules.baseHp, rules.difficulty), ammo: startingAmmoFor(level.ammo, rules.difficulty) };
  let tick = 0, wave = 0, kills = 0, scale = 0.04, nextWave = -1, vulnerableAt = 0;
  let outcome: LevelOneOutcome | null = null;
  let enemies: Gunner[] = [], bullets: Projectile[] = [];
  let ammoPickups: Point[] = [];
  let nextEnemyId = 0;

  function spawnWave() {
    nav.update(walls, player.x, player.z);
    enemies = level.waves[wave].map(spawn => {
      const pos: Point = selectSpawnCell(spawn, spawnRandom, { rows, cols, cells: floor, player, colliders: walls,
        isFloor: cell => FLOOR_GLYPHS.includes(level.grid[cell.row][cell.col]),
        isReachable: cell => Number.isFinite(nav.distanceAt(nav.cellOf(cell.x, cell.z))),
      }) ?? { x: spawn.at[1] - halfWidth, z: spawn.at[0] - halfHeight };
      return { id: nextEnemyId++, x: pos.x, z: pos.z, hp: enemyHpFor('gunner', rules.difficulty), cooldown: initialEnemyFireDelay(combat.next()),
        strafeDir: initialEnemyStrafe(combat.next()), grace: ENEMY_SPAWN_GRACE_SECONDS, windup: -1, angle: 0 };
    });
  }

  function shoot(from: Point, angle: number, speed: number, margin: number, player: boolean, shooterId?: number) {
    if (bullets.length >= projectileLimit) {
      outcome = { kind: 'budget-exceeded', ticks: tick };
      return;
    }
    const x = Math.sin(angle), z = Math.cos(angle);
    bullets.push({ x: from.x + x * margin, z: from.z + z * margin, vx: x * speed, vz: z * speed, life: 4, player, shooterId });
  }

  function updateEnemies(worldDt: number) {
    nav.update(walls, player.x, player.z);
    for (const enemy of enemies) {
      if (!enemy.hp || outcome || consumeEnemySpawnGrace(enemy, worldDt)) continue;
      const dx = player.x - enemy.x, dz = player.z - enemy.z;
      const dist = Math.hypot(dx, dz) || 1e-6;
      const sees = clearEnemySight(walls, enemy.x, enemy.z, player.x, player.z) && dist < gunner.sightRange;
      if (enemy.windup >= 0) {
        if (!sees) { enemy.windup = -1; enemy.cooldown = 0.5; continue; }
        enemy.windup -= worldDt;
        if (enemy.windup <= 0) {
          enemy.windup = -1;
          // Match the browser's release draw before it rolls the next cooldown.
          shoot(enemy, enemyShotAngle(enemy, player, gunner.lead, gunner.spread, combat.next()),
            gunner.bulletSpeed * level.speedScale * difficulty.enemyBulletSpeedMult, ENEMY_SHOT_OFFSET, false, enemy.id);
          enemy.cooldown = gunner.fireEvery * difficulty.enemyFireMult + combat.next() * 0.7;
        }
      } else {
        if (gunner.kite) steerKitingEnemy(arena, nav, enemy, player, gunner, gunner.kite,
          sees, dist, dx / dist, dz / dist, difficulty.enemySpeedMult, worldDt);
        if ((enemy.cooldown -= worldDt) <= 0 && sees) {
          enemy.angle = Math.atan2(dx, dz);
          enemy.windup = gunner.windup * difficulty.enemyWindupMult;
        }
      }
    }
  }

  function damageGunner(victim: Gunner) {
    if (--victim.hp !== 0) return;
    kills++;
    // At most one pickup per authored gunner; its decision shares the combat stream.
    if (enemyDropsAmmo('gunner', difficulty.ammoDropMult, combat.next, level)) {
      ammoPickups.push({ x: victim.x, z: victim.z });
    }
  }

  function updateProjectiles(worldDt: number) {
    if (worldDt <= 0) return;
    bullets = bullets.filter(bullet => {
      if ((bullet.life -= worldDt) <= 0) return false;
      const dx = bullet.vx * worldDt, dz = bullet.vz * worldDt;
      const wall = wallTime(bullet.x, bullet.z, dx, dz, walls);
      if (bullet.player) {
        let victim: Gunner | undefined;
        let nearest = wall;
        for (const enemy of enemies) {
          if (!enemy.hp) continue;
          const hit = circleTime(bullet, dx, dz, enemy, gunner.radius + 0.06);
          if (hit < nearest) { nearest = hit; victim = enemy; }
        }
        if (victim) {
          damageGunner(victim);
          return false;
        }
      } else {
        // Game checks friendly fire in enemy order before testing the player.
        // Match its projected-distance test here, without changing other hits.
        if (Math.abs(dx) >= 1e-9 || Math.abs(dz) >= 1e-9) {
          const len2 = dx * dx + dz * dz;
          for (const enemy of enemies) {
            if (!enemy.hp || enemy.id === bullet.shooterId) continue;
            const t = len2 < 1e-9 ? 0 : Math.max(0, Math.min(1,
              ((enemy.x - bullet.x) * dx + (enemy.z - bullet.z) * dz) / len2));
            if (t > wall) continue;
            if (Math.hypot(bullet.x + dx * t - enemy.x, bullet.z + dz * t - enemy.z) <= gunner.radius + 0.05) {
              damageGunner(enemy);
              return false;
            }
          }
        }
        if (circleTime(bullet, dx, dz, player, 0.34) < wall) {
          if (player.hp > 0 && tick >= vulnerableAt) {
            player.hp--;
            vulnerableAt = tick + Math.ceil(difficulty.invulnTime * rules.tickRate);
          }
          return false;
        }
      }
      if (wall <= 1) return false;
      bullet.x += dx;
      bullet.z += dz;
      return true;
    });
  }

  spawnWave();
  return {
    snapshot: () => ({ tick, wave: wave + 1, scale, kills, player: { ...player },
      enemies: enemies.map(enemy => ({ ...enemy })), bullets: bullets.map(bullet => ({ ...bullet })),
      ammoPickups: ammoPickups.map(pickup => ({ ...pickup })), outcome: outcome && { ...outcome } }),
    tick(input: LevelOneIntent): LevelOneOutcome | null {
      if (outcome) return { ...outcome };
      tick++;
      const move = levelOneMoveIntent(input.moveX, input.moveZ);
      const aim = aimDirection(input.aimX, input.aimZ);
      scale = campaignTimeScale(scale, move.x !== 0 || move.z !== 0 ? 1 : 0, dt);
      player.fireCd = advanceCampaignFireCooldown(player.fireCd, dt);
      if (input.fire === true && (aim.x || aim.z) && player.fireCd === 0) {
        if (player.ammo === 0) player.fireCd = CAMPAIGN_EMPTY_FIRE_COOLDOWN;
        else {
          player.ammo--;
          player.fireCd = CAMPAIGN_FIRE_COOLDOWN;
          shoot(player, Math.atan2(aim.x, aim.z) + (combat.next() - 0.5) * 0.01, 17.5, 0.58, true);
        }
      }
      if (!outcome) {
        player.vx = damp(player.vx, move.x * CAMPAIGN_MOVE_SPEED, 14, dt);
        player.vz = damp(player.vz, move.z * CAMPAIGN_MOVE_SPEED, 14, dt);
        moveCircle(player, player.vx * dt, player.vz * dt, CAMPAIGN_PLAYER_RADIUS, walls);
        updateEnemies(dt * scale);
        if (!outcome) updateProjectiles(dt * scale);
        ammoPickups = ammoPickups.filter(pickup => {
          if (Math.hypot(pickup.x - player.x, pickup.z - player.z) >= 0.6) return true;
          player.ammo = Math.min(16, player.ammo + 1);
          return false;
        });
        // Like Game, separate surviving pairs after projectiles and pickups,
        // before advancing the wave. Do not move newly spawned enemies here.
        for (let i = 0; i < enemies.length; i++) {
          if (!enemies[i].hp) continue;
          for (let j = i + 1; j < enemies.length; j++) {
            if (enemies[j].hp) separateEnemyPair(enemies[i], enemies[j], gunner.radius, gunner.radius);
          }
        }
        if (!outcome && player.hp <= 0) outcome = { kind: 'death', ticks: tick };
        if (!outcome && enemies.every(enemy => enemy.hp === 0)) {
          if (wave + 1 === level.waves.length) {
            const score = projectLevelOneScore({ kind: 'clear', ticks: tick });
            if (!score) throw new Error('Simulation finished outside the Level 1 score rules');
            outcome = { kind: 'clear', ticks: tick, elapsedMs: score.elapsedMs, stars: score.stars };
          } else if (nextWave === -1) nextWave = tick + Math.ceil(CAMPAIGN_WAVE_DELAY_SECONDS * rules.tickRate);
          else if (tick >= nextWave) { wave++; nextWave = -1; spawnWave(); }
        }
        if (!outcome && tick >= rules.maxTicks) outcome = { kind: 'timeout', ticks: tick };
      }
      return outcome && { ...outcome };
    },
  };
}
