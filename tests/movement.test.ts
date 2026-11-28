import { describe, expect, it } from 'bun:test';
import {
  analogMoveVector,
  angleDiff,
  BULLET_PARRY_HALF_ARC,
  BULLET_PARRY_REACH,
  canParryBullet,
  capSpeed,
  inCone,
  keyMoveVector,
  liveCount,
  moveCircle,
  nextCombo,
  resolveCircle,
  segAABB,
  type Box,
} from '../src/game/movement';

const wall = (x: number, z: number, h = 0.5): Box => ({
  minX: x - h,
  maxX: x + h,
  minZ: z - h,
  maxZ: z + h,
  active: true,
});

describe('combo da katana', () => {
  it('percorre 0, 1, 2 e volta a 0 depois do finisher', () => {
    let window = 0;
    let stored = 0;
    const seen: number[] = [];
    for (let i = 0; i < 4; i++) {
      const combo = nextCombo(window, stored);
      seen.push(combo);
      const finisher = combo === 2;
      stored = finisher ? 0 : combo + 1;
      window = 0.58;
    }
    expect(seen).toEqual([0, 1, 2, 0]);
  });

  it('reinicia quando a janela expira', () => {
    expect(nextCombo(0, 2)).toBe(0);
    expect(nextCombo(0.3, 1)).toBe(1);
  });
});

describe('aparo', () => {
  it('só deflete projétil comum à frente e ainda em aproximação', () => {
    // player faces -Z; bullet comes from -Z toward +Z
    expect(canParryBullet(0, 0, Math.PI, 0, -1, 0, 6, 1.8)).toBe(true);
    expect(canParryBullet(0, 0, Math.PI, 0, 1, 0, -6, 1.8)).toBe(false);
    expect(canParryBullet(0, 0, Math.PI, 0, -1, 0, -6, 1.8)).toBe(false);
    expect(canParryBullet(0, 0, Math.PI, 0, -2.2, 0, 6, 1.8)).toBe(false);
  });

  it('tem cone frontal e não aceita projétil parado', () => {
    expect(canParryBullet(0, 0, Math.PI, 1, -1, -1, 1, 1.8)).toBe(true);
    expect(canParryBullet(0, 0, Math.PI, 1, 1, -1, -1, 1.8)).toBe(false);
    expect(canParryBullet(0, 0, Math.PI, 0, -1, 0, 0, 1.8)).toBe(false);
    // swept contact uses the impact point for range, but the previous position for facing
    expect(canParryBullet(0, 0, Math.PI, 0, -2.2, 0, 6, 1.8, 0, 0)).toBe(true);
    expect(canParryBullet(0, 0, Math.PI, 0, 2.2, 0, -6, 1.8, 0, 0)).toBe(false);
  });
});

describe('colisão', () => {
  it('detecta parede entre dois pontos e ignora linha livre', () => {
    const box = wall(2, 0, 0.5);
    expect(segAABB(0, 0, 4, 0, box.minX, box.maxX, box.minZ, box.maxZ)).toBeCloseTo(0.375, 6);
    expect(segAABB(0, 2, 4, 0, box.minX, box.maxX, box.minZ, box.maxZ)).toBe(Infinity);
    expect(segAABB(2, -2, 0, 4, box.minX, box.maxX, box.minZ, box.maxZ)).toBeCloseTo(0.375, 6);
  });

  it('desliza ao longo de uma parede feita de várias células sem chute diagonal', () => {
    const boxes = [wall(0, 0), wall(1, 0), wall(2, 0), wall(3, 0)];
    const pos = { x: 0.3, z: -0.75 };
    // encosta na parede e anda ao longo dela
    for (let i = 0; i < 60; i++) {
      moveCircle(pos, 0.05, 0.02, 0.3, boxes);
    }
    expect(pos.x).toBeGreaterThan(3);
    expect(pos.z).toBeLessThanOrEqual(-0.8 + 1e-6);
    expect(pos.z).toBeGreaterThan(-0.81);
  });

  it('não atravessa parede fina com passo grande (dash, Iai, quadro lento)', () => {
    const boxes = [wall(2, 0, 0.5)];
    const pos = { x: 0, z: 0 };
    moveCircle(pos, 4.4, 0, 0.3, boxes);
    expect(pos.x).toBeLessThanOrEqual(1.2 + 1e-6);
  });

  it('expulsa um centro enterrado pelo lado mais raso, sem atravessar', () => {
    const boxes = [wall(0, 0)];
    const pos = { x: 0.4, z: 0.05 };
    resolveCircle(pos, 0.3, boxes);
    expect(pos.x).toBeCloseTo(0.8, 5);
  });

  it('ignora colisores inativos', () => {
    const b = wall(0, 0);
    b.active = false;
    const pos = { x: 0, z: 0 };
    moveCircle(pos, 1, 0, 0.3, [b]);
    expect(pos.x).toBeCloseTo(1, 5);
  });
});

describe('movimento por teclado', () => {
  it('normaliza diagonais e cancela teclas opostas', () => {
    const d = keyMoveVector(true, false, false, true);
    expect(Math.hypot(d.x, d.z)).toBeCloseTo(1, 6);
    expect(d.x).toBeGreaterThan(0);
    expect(d.z).toBeLessThan(0);
    expect(keyMoveVector(true, true, false, false)).toEqual({ x: 0, z: 0 });
    expect(keyMoveVector(false, false, true, true)).toEqual({ x: 0, z: 0 });
  });

  it('limita a velocidade herdada do dash sem mexer em velocidades normais', () => {
    const fast = capSpeed(13.5, 0, 6);
    expect(fast.x).toBeCloseTo(6, 6);
    expect(capSpeed(3, 4, 6)).toEqual({ x: 3, z: 4 });
  });

  it('preserva a magnitude analógica do joystick e aplica zona morta', () => {
    const half = analogMoveVector(0.5, 0);
    expect(half.x).toBeCloseTo(0.5, 6);
    expect(half.z).toBe(0);
    expect(Math.hypot(analogMoveVector(0.6, 0.8).x, analogMoveVector(0.6, 0.8).z)).toBeCloseTo(1, 6);
    expect(analogMoveVector(0.1, 0)).toEqual({ x: 0, z: 0 });
  });
});

describe('arco da katana', () => {
  it('acerta à frente e dentro do arco, ignora atrás', () => {
    // angle 0 olha para +z
    expect(inCone(0, 0, 0, 0, 1, 1.35)).toBe(true);
    expect(inCone(0, 0, 0, 1, 1, 1.35)).toBe(true);
    expect(inCone(0, 0, 0, 0, -1, 1.35)).toBe(false);
  });

  it('atravessa a emenda de -PI/PI e o finisher cobre 360 graus', () => {
    const behind = Math.PI - 0.1;
    expect(inCone(0, 0, behind, Math.sin(-Math.PI + 0.1), Math.cos(-Math.PI + 0.1), 0.5)).toBe(true);
    expect(inCone(0, 0, 0, 0, -3, Math.PI)).toBe(true);
    expect(angleDiff(3.1, -3.1)).toBeLessThan(0.1);
  });
});

describe('munição no chão', () => {
  it('conta só o que ainda não foi coletado', () => {
    const items = Array.from({ length: 20 }, (_, i) => ({ taken: i < 15 }));
    expect(liveCount(items)).toBe(5);
  });

  // #15: deflecting takes the blade, not the whole guard
  const GUARD = 1.9;
  const reach = GUARD * BULLET_PARRY_REACH;
  const deflects = (bx: number, bz: number, vx: number, vz: number) =>
    canParryBullet(0, 0, Math.PI, bx, bz, vx, vz, reach, bx, bz, BULLET_PARRY_HALF_ARC);

  it('deflexão exige a bala colada na lâmina, não a 1,5 m', () => {
    expect(reach).toBeLessThan(1);
    expect(deflects(0, -0.7, 0, 9.6)).toBe(true);
    expect(deflects(0, -1.5, 0, 9.6)).toBe(false); // the old guard took this one
    expect(canParryBullet(0, 0, Math.PI, 0, -1.5, 0, 9.6, GUARD)).toBe(true);
  });

  it('deflexão exige estar de frente para o tiro', () => {
    // 50 degrees off the facing: the old guard cone took it, the blade does not
    const a = (50 * Math.PI) / 180;
    const bx = -Math.sin(a) * 0.7;
    const bz = -Math.cos(a) * 0.7;
    expect(deflects(bx, bz, -bx * 10, -bz * 10)).toBe(false);
    expect(canParryBullet(0, 0, Math.PI, bx, bz, -bx * 10, -bz * 10, GUARD)).toBe(true);
    expect(BULLET_PARRY_HALF_ARC).toBeLessThan((45 * Math.PI) / 180);
  });
});
