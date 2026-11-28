import { describe, expect, it } from 'bun:test';
import { ACTION_TIME_SCALE, SLOWMO_SCALE, targetTimeScale, type TimeFlowInput } from '../src/game/timeflow';

const still: TimeFlowInput = { moving: false, dashing: false, actionPulse: 0, guarding: false, slowmo: 0 };

describe('regra do tempo', () => {
  it('parado e sem agir, o mundo para', () => {
    expect(targetTimeScale(still)).toBe(0);
  });

  it('andando ou no dash, o mundo anda inteiro', () => {
    expect(targetTimeScale({ ...still, moving: true })).toBe(1);
    expect(targetTimeScale({ ...still, dashing: true })).toBe(1);
  });

  it('toda ação faz o mundo andar um pouco, mesmo parado (#7)', () => {
    expect(targetTimeScale({ ...still, actionPulse: 0.2 })).toBe(ACTION_TIME_SCALE);
    expect(ACTION_TIME_SCALE).toBeGreaterThan(0.3);
    expect(ACTION_TIME_SCALE).toBeLessThan(1);
  });

  it('a guarda do aparo segura o tempo andando até a janela acabar', () => {
    expect(targetTimeScale({ ...still, guarding: true })).toBe(ACTION_TIME_SCALE);
  });

  it('andar vence o pulso; a câmera lenta limita tudo', () => {
    expect(targetTimeScale({ ...still, moving: true, actionPulse: 0.2 })).toBe(1);
    expect(targetTimeScale({ ...still, moving: true, slowmo: 1 })).toBe(SLOWMO_SCALE);
    expect(targetTimeScale({ ...still, actionPulse: 0.2, slowmo: 1 })).toBe(SLOWMO_SCALE);
  });
});
