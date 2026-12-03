import assert from 'node:assert/strict';
import { createLevelOneExperiment, type LevelOneIntent } from '../../src/game/headless-level-one';
import { LEVEL_ONE_SCORE_RULES, projectLevelOneScore } from '../../src/game/ranked-level-one-score';
import { deathApproachIntent } from './level-one-death';
import { createLevelOneIngress } from './level-one-ingress';

export const PROCESS_TRACE_CAP = 800;
const CHECKPOINT_INTERVAL = 30;
type Snapshot = ReturnType<ReturnType<typeof createLevelOneExperiment>['snapshot']>;
type Trace = ReadonlyArray<Readonly<LevelOneIntent>>;
export type ReplayInputs = readonly [Trace, Trace];
type Checkpoint = { tick: number; sha256: string };

function clearIntent({ tick, player, enemies, kills }: Snapshot): LevelOneIntent {
  const target = enemies.find(enemy => enemy.hp > 0);
  if (!target) return { moveX: 0, moveZ: 0, aimX: 0, aimZ: -1, fire: false };
  const dx = target.x - player.x, dz = target.z - player.z;
  const range = Math.hypot(dx, dz);
  // Same approach as the scheduler clear fixture: flank the first wall,
  // then go around the lower end of the maze to reach the final gunner.
  const [x, z] = tick < 95 ? [0, -1] : kills < 3 ? [dx, dz]
    : player.z <= 3 ? [0, 1] : player.x >= -3 ? [-1, 0] : [dx, dz];
  const magnitude = Math.max(1, Math.hypot(x, z));
  return { moveX: x / magnitude, moveZ: z / magnitude, aimX: dx / (range || 1), aimZ: dz / (range || 1),
    fire: tick >= 95 && range < 2.5 && range > 0.8 };
}

export function captureProcessReplayInputs(): ReplayInputs {
  function capture(verdict: 'clear' | 'death'): Trace {
    const game = createLevelOneExperiment();
    const inputs = [];
    for (let tick = 0; tick < PROCESS_TRACE_CAP; tick++) {
      const snapshot = game.snapshot();
      const input = Object.freeze(verdict === 'clear' ? clearIntent(snapshot)
        : deathApproachIntent(tick, snapshot.player, snapshot.enemies.filter(enemy => enemy.hp > 0)));
      inputs.push(input);
      const result = game.tick(input);
      if (result) {
        assert.equal(result.kind, verdict);
        return Object.freeze(inputs);
      }
    }
    throw new Error(`The ${verdict} fixture did not finish within the input cap`);
  }
  return Object.freeze([capture('clear'), capture('death')] as const);
}

function record(checkpoints: Checkpoint[], snapshot: Snapshot): void {
  if (snapshot.tick % CHECKPOINT_INTERVAL === 0 || snapshot.outcome) {
    checkpoints.push({ tick: snapshot.tick, sha256: new Bun.CryptoHasher('sha256').update(JSON.stringify(snapshot)).digest('hex') });
  }
}

export function directReplayBaseline(inputs: ReplayInputs) {
  return inputs.map((trace, i) => {
    const game = createLevelOneExperiment();
    const checkpoints: Checkpoint[] = [];
    for (const [index, input] of trace.entries()) {
      const outcome = game.tick(input);
      record(checkpoints, game.snapshot());
      if (outcome) {
        assert.equal(index + 1, trace.length, 'The trace must stop at its actual terminal tick');
        return { checkpoints, result: { id: i + 1, ticks: outcome.ticks, verdict: outcome.kind, score: projectLevelOneScore(outcome) } };
      }
    }
    throw new Error('Direct replay did not produce a terminal result');
  });
}

export function replayThroughIngress(inputs: ReplayInputs) {
  assert.equal(inputs.length, 2);
  assert.ok(inputs.every(trace => trace.length > 0 && trace.length <= PROCESS_TRACE_CAP));
  const checkpoints = new Map<number, Checkpoint[]>();
  const ingress = createLevelOneIngress((id, snapshot) => record(checkpoints.get(id)!, snapshot));
  const attempts = inputs.map(trace => {
    const connection = ingress.connect();
    const { id } = connection.admit();
    assert.ok(id !== null);
    checkpoints.set(id, []);
    return { id, connection, trace };
  });
  const terminal = new Map<number, ReturnType<typeof ingress.flush>[number]>();
  let lastUs = 0;
  for (let tick = 1; tick <= Math.max(...inputs.map(trace => trace.length)); tick++) {
    for (const { id, connection, trace } of attempts) {
      if (tick <= trace.length) assert.deepEqual(connection.offer(id, tick, trace[tick - 1]), { status: 'accepted', settled: [] });
    }
    const nowUs = Math.ceil(tick * 1_000_000 / LEVEL_ONE_SCORE_RULES.tickRate);
    ingress.advanceBy(nowUs - lastUs);
    lastUs = nowUs;
    for (const result of ingress.flush()) {
      assert.ok(!terminal.has(result.id));
      terminal.set(result.id, result);
    }
  }
  return attempts.map(({ id, trace }) => {
    const result = terminal.get(id);
    assert.equal(result?.ticks, trace.length);
    assert.equal(ingress.inspect(id), null);
    return { checkpoints: checkpoints.get(id)!, result };
  });
}
