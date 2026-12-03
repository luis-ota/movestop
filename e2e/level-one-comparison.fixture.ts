import { Game } from '../src/game/game';
import { DEFAULT_SKIN, DEFAULT_THEME, DEFAULT_TRAIL, findSkin, findTheme, findTrail } from '../src/game/catalog';
import { type LevelOneIntent, LEVEL_ONE_EXPERIMENT } from '../src/game/headless-level-one';
import { createSpawnRandom } from '../src/game/spawn';
import { campaignStars } from '../src/game/campaign-rules';
import { LEVELS } from '../src/game/levels';
import { NavGrid } from '../src/game/navigation';
import { COMPLETION_TRACE_CAP, completionIntent } from '../tests/support/level-one-completion';
import { DEATH_AUTHOR_CAP, deathApproachIntent, type BrowserDefeatObservation } from '../tests/support/level-one-death';
import { COMBAT_SEED, TRACE_CAP, TRACE_DT, TRACE_SPAWN_SEED, type TraceSample } from '../tests/support/level-one-trace';

// TS-private Game members read through this adapter are fixture-only; no live
// object is exposed and the adapter never writes combat state. The manual
// step runs the existing playing branch without RAF pacing or render work.
interface GameProbe {
  raf: number;
  updateGame(dt: number): void;
  player: TraceSample['player'];
  enemies: Array<TraceSample['enemies'][number] & { alive: boolean; fireTimer: number }>;
  bullets: Array<TraceSample['projectiles'][number] & { alive: boolean }>;
  waveIndex: number;
  kills: number;
  levelTime: number;
  level: { grid: string[] };
  colliders: Parameters<typeof completionIntent>[1];
}

export type BrowserTraceRequest = { kind: 'historical' | 'completion-replay'; inputs: readonly LevelOneIntent[] }
  | { kind: 'completion-author' | 'death-author' };

function runComparisonTrace(request: BrowserTraceRequest) {
  const limit = request.kind === 'historical' ? TRACE_CAP : request.kind === 'death-author' ? DEATH_AUTHOR_CAP : COMPLETION_TRACE_CAP;
  if ('inputs' in request && request.inputs.length > limit) throw new Error('Trace exceeds fixture cap');
  const combat = createSpawnRandom(COMBAT_SEED);
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const noop = () => {};
  let tick = 0;
  const defeats: BrowserDefeatObservation[] = [];
  const game = new Game(canvas, {
    onHud: noop, onLevelReady: noop, onWave: noop, onWin: noop, onDeath: noop, onPlayerHit: noop, onSpecial: noop,
    onPlayerDefeated: source => defeats.push({ tick, source }),
  }, { skin: findSkin(DEFAULT_SKIN), theme: findTheme(DEFAULT_THEME), trail: findTrail(DEFAULT_TRAIL),
    upgrades: [], difficulty: LEVEL_ONE_EXPERIMENT.difficulty }, combat.next);
  const probe = game as unknown as GameProbe;
  cancelAnimationFrame(probe.raf);

  try {
    game.startLevel(0, false, TRACE_SPAWN_SEED);
    game.beginPlay();
    const authorNav = request.kind === 'completion-author' ? new NavGrid(probe.level.grid[0].length, probe.level.grid.length) : null;
    function sample(tick: number): TraceSample {
      const { x, z, hp, ammo, fireCd } = probe.player;
      const state = game.getState();
      return { tick, wave: probe.waveIndex + 1, kills: probe.kills, player: { x, z, hp, ammo, fireCd },
        enemies: probe.enemies.filter(e => e.alive).map(e => ({ x: e.x, z: e.z, hp: e.hp,
          cooldown: e.fireTimer, windup: e.windup, strafeDir: e.strafeDir, grace: e.grace })),
        playerShots: probe.bullets.filter(b => b.alive && b.owner === 'player').length,
        enemyShots: probe.bullets.filter(b => b.alive && b.owner === 'enemy').length,
        projectiles: probe.bullets.filter(b => b.alive).map(({ x, z, vx, vz, life, owner }) => ({ x, z, vx, vz, life, owner })),
        worldSeconds: probe.levelTime, activeSeconds: tick * TRACE_DT,
        outcome: state === 'won' ? 'clear' : state === 'dying' || state === 'dead' ? 'death' : null };
    }
    const samples = [sample(0)];
    const captured: LevelOneIntent[] = [];
    const count = 'inputs' in request ? request.inputs.length : limit;
    for (let i = 0; i < count; i++) {
      const input = 'inputs' in request ? request.inputs[i] : request.kind === 'death-author'
        ? deathApproachIntent(i, samples[i].player, samples[i].enemies)
        : completionIntent(samples[i], probe.colliders, authorNav!);
      captured.push(input);
      tick = i + 1;
      game.setTouchMove(input.moveX, input.moveZ);
      game.setTouchAim(input.aimX, input.aimZ);
      game.setTouchFire(input.fire);
      probe.updateGame(TRACE_DT);
      const state = sample(i + 1);
      samples.push(state);
      if (state.outcome) break;
    }
    const last = samples.at(-1)!;
    return { samples, inputs: captured, defeats, stars: last.outcome === 'clear' ? campaignStars(last.worldSeconds, LEVELS[0].par) : null };
  } finally {
    game.dispose();
    canvas.remove();
  }
}

Object.assign(window, { runComparisonTrace });
export type BrowserLevelOneTrace = ReturnType<typeof runComparisonTrace>;
