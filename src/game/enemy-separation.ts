import type { Point } from './movement';

/** Push an overlapping live pair apart in place, preserving the campaign's pair order. */
export function separateEnemyPair(a: Point, b: Point, radiusA: number, radiusB: number): void {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const d = Math.hypot(dx, dz);
  const min = radiusA + radiusB + 0.05;
  if (d > 1e-5 && d < min) {
    const push = ((min - d) / 2) * 0.7;
    a.x -= (dx / d) * push;
    a.z -= (dz / d) * push;
    b.x += (dx / d) * push;
    b.z += (dz / d) * push;
  }
}
