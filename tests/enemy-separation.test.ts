import { expect, test } from 'bun:test';
import { separateEnemyPair } from '../src/game/enemy-separation';
import { ENEMY_DEFS } from '../src/game/levels';

test('one separation pass maps the logged tick-321 overlap to the logged browser positions', () => {
  // Prototype and browser checkpoints from Instabox run 47055980473.
  const a = { x: -15.025569420327983, z: 12.23668657752981 };
  const b = { x: -15.026323309753279, z: 12.226156808966474 };
  const radius = ENEMY_DEFS.gunner.radius;
  separateEnemyPair(a, b, radius, radius);
  expect(a).toEqual({ x: -15.007587205645534, z: 12.487848820305876 });
  expect(b).toEqual({ x: -15.044305524435728, z: 11.974994566190407 });
});

test('the separation pass leaves coincident and already separated bodies alone', () => {
  const a = { x: 0, z: 0 };
  for (const b of [{ x: 0, z: 0 }, { x: 1, z: 0 }]) {
    const original = { ...b };
    separateEnemyPair(a, b, 0.34, 0.34);
    expect(a).toEqual({ x: 0, z: 0 });
    expect(b).toEqual(original);
  }
});

test('sequential separation uses updated positions and both radii for each pair', () => {
  const a = { x: 0, z: 0 }, b = { x: 0.1, z: 0 }, c = { x: 0.3, z: 0 };
  separateEnemyPair(a, b, 0.2, 0.3);
  separateEnemyPair(a, c, 0.2, 0.5);
  separateEnemyPair(b, c, 0.3, 0.5);
  expect(a.x).toBeCloseTo(-0.259875, 12);
  expect(b.x).toBeCloseTo(0.01070625, 12);
  expect(c.x).toBeCloseTo(0.64916875, 12);
});
