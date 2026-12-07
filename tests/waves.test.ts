import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { Game } from '../src/game/game';
import { carriedFocus, getDifficulty } from '../src/game/difficulty';
import type { LevelDef } from '../src/game/levels';
import { createSpawnRandom } from '../src/game/spawn';
import {
  checkWaveProgress,
  completeLevel,
  placeSpawn,
  spawnEnemy,
  spawnWave,
} from '../src/game/systems/waves';

function withCanvasStub(run: () => void): void {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => ({
        getContext: () => ({
          createRadialGradient: () => ({ addColorStop() {} }),
          fillRect() {},
        }),
      }),
    },
  });
  try {
    run();
  } finally {
    if (prior) Object.defineProperty(globalThis, 'document', prior);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

function makeTestLevel(overrides: Partial<LevelDef> = {}): LevelDef {
  return {
    id: 1,
    name: 'Test Courtyard',
    biome: 'sakura',
    subtitle: 'Test',
    ammo: 6,
    grid: [
      '#######',
      '#.....#',
      '#..P..#',
      '#.....#',
      '#######',
    ],
    waves: [
      [{ type: 'gunner', at: [1, 1], fixed: true }],
      [{ type: 'sniper', at: [3, 5], fixed: true }],
    ],
    ...overrides,
  };
}

function createWavesHarness(overrides: Record<string, unknown> = {}) {
  const game = Object.create(Game.prototype) as Game & Record<string, unknown>;
  const level = (overrides.level as LevelDef | null | undefined) ?? makeTestLevel();
  const waveCalls: Array<{ wave: number; waves: number; boss: boolean }> = [];
  let hudCalls = 0;
  let completeCalls = 0;
  const fxCalls: string[] = [];

  const fx = new Proxy(
    {},
    {
      get(_target, prop: string) {
        return () => {
          fxCalls.push(prop);
        };
      },
    },
  );

  Object.assign(game, {
    level,
    state: 'playing',
    sandbox: null,
    boss: null,
    player: { x: 0, z: 0 },
    enemies: [],
    colliders: [],
    nav: null,
    gameGroup: new THREE.Group(),
    spawnRandom: createSpawnRandom(12345),
    floorCellList: [
      { row: 1, col: 1, x: -2, z: -1 },
      { row: 1, col: 5, x: 2, z: -1 },
      { row: 3, col: 1, x: -2, z: 1 },
      { row: 3, col: 5, x: 2, z: 1 },
    ],
    halfW: 3,
    halfH: 2,
    waveIndex: 0,
    nextWaveTimer: -1,
    completionPending: false,
    focus: 80,
    focusCarry: 0,
    shake: 0,
    stateTimer: 0,
    difficulty: getDifficulty('normal'),
    loadout: { difficulty: 'normal' },
    fx,
    events: {
      onWave: (wave: number, waves: number, boss: boolean) => {
        waveCalls.push({ wave, waves, boss });
      },
    },
    emitHud: () => {
      hudCalls++;
    },
    completeLevel: () => {
      completeCalls++;
    },
    ...overrides,
  });

  return {
    game,
    waveCalls,
    fxCalls,
    getHudCalls: () => hudCalls,
    getCompleteCalls: () => completeCalls,
  };
}

describe('waves system', () => {
  test('spawnWave spawns enemies for a wave and notifies onWave', () => {
    const { game, waveCalls } = createWavesHarness({ waveIndex: -1 });
    withCanvasStub(() => {
      spawnWave(game, 0);
    });

    expect(game.waveIndex).toBe(0);
    expect(game.nextWaveTimer).toBe(-1);
    expect(waveCalls).toEqual([{ wave: 1, waves: 2, boss: false }]);
    expect(game.enemies.length).toBe(1);
    expect(game.enemies[0].type).toBe('gunner');
    expect(game.enemies[0].alive).toBe(true);
  });

  test('spawnWave triggers boss arrival effects without spawning wave enemies on boss levels', () => {
    const bossLevel = makeTestLevel({ boss: 'clockmaker', waves: [] });
    const { game, waveCalls, fxCalls } = createWavesHarness({
      level: bossLevel,
      boss: { x: 1, z: -2 },
    });

    spawnWave(game, 0);
    expect(waveCalls).toEqual([{ wave: 1, waves: 1, boss: true }]);
    expect(game.enemies.length).toBe(0);
    expect(fxCalls).toContain('ring');
    expect(fxCalls).toContain('debris');
  });

  test('placeSpawn falls back to authored coordinates when no floor cells are available', () => {
    const { game } = createWavesHarness({ floorCellList: [] });
    const pos = placeSpawn(game, { type: 'gunner', at: [3, 5] });
    expect(pos).toEqual({ x: 5 - game.halfW, z: 3 - game.halfH });
  });

  test('spawnEnemy creates sniper laser line with frustumCulled disabled', () => {
    const { game } = createWavesHarness();
    withCanvasStub(() => {
      spawnEnemy(game, 'sniper', 2, 1);
    });

    expect(game.enemies.length).toBe(1);
    const sniper = game.enemies[0];
    expect(sniper.type).toBe('sniper');
    expect(sniper.laser).not.toBeNull();
    expect(sniper.laserMat).not.toBeNull();
    expect(sniper.laser!.frustumCulled).toBe(false);
  });

  test('checkWaveProgress resets timer while enemies remain alive', () => {
    const { game } = createWavesHarness({
      nextWaveTimer: 0.5,
      enemies: [{ alive: true }],
    });

    checkWaveProgress(game, 0.2);
    expect(game.nextWaveTimer).toBe(-1);
  });

  test('checkWaveProgress counts down and spawns next wave when current wave is cleared', () => {
    const { game } = createWavesHarness({
      waveIndex: 0,
      nextWaveTimer: -1,
      enemies: [],
    });

    checkWaveProgress(game, 0.2);
    expect(game.nextWaveTimer).toBeCloseTo(1.05);

    withCanvasStub(() => {
      checkWaveProgress(game, 1.1);
    });
    expect(game.waveIndex).toBe(1);
    expect(game.enemies.length).toBe(1);
    expect(game.enemies[0].type).toBe('sniper');
  });

  test('checkWaveProgress completes level after final wave or defeated boss', () => {
    const finalWave = createWavesHarness({
      waveIndex: 1,
      enemies: [],
    });
    checkWaveProgress(finalWave.game, 0.1);
    expect(finalWave.getCompleteCalls()).toBe(1);

    const bossDefeated = createWavesHarness({
      boss: { alive: false, hp: 0 },
    });
    checkWaveProgress(bossDefeated.game, 0.1);
    expect(bossDefeated.getCompleteCalls()).toBe(1);
  });

  test('completeLevel transitions state to won, carries focus, and ignores sandbox', () => {
    const normal = createWavesHarness({ focus: 80 });
    completeLevel(normal.game);
    expect(normal.game.completionPending).toBe(true);
    expect(normal.game.state).toBe('won');
    expect(normal.game.stateTimer).toBe(1.25);
    expect(normal.game.focusCarry).toBe(carriedFocus(80, 'normal'));
    expect(normal.fxCalls).toContain('confetti');
    expect(normal.getHudCalls()).toBe(1);

    const sandbox = createWavesHarness({ sandbox: { invulnerable: false, infiniteAmmo: true } });
    completeLevel(sandbox.game);
    expect(sandbox.game.state).toBe('playing');
    expect(sandbox.game.completionPending).toBe(false);
  });
});
