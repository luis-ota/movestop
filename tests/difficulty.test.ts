import { describe, expect, it } from 'bun:test';
import {
  DIFFICULTIES,
  DIFFICULTY_ORDER,
  bossHpFor,
  carriedFocus,
  enemyHpFor,
  getDifficulty,
  isDifficulty,
  playerMaxHpFor,
  startingAmmoFor,
} from '../src/game/difficulty';

describe('difficulty', () => {
  it('expõe os quatro modos na ordem esperada', () => {
    expect(DIFFICULTY_ORDER).toEqual(['easy', 'normal', 'hard', 'impossible']);
    expect(DIFFICULTIES.easy.label).toBe('Fácil');
    expect(DIFFICULTIES.normal.label).toBe('Normal');
    expect(DIFFICULTIES.hard.label).toBe('Difícil');
    expect(DIFFICULTIES.impossible.label).toBe('Impossível');
  });

  it('valida e normaliza ids', () => {
    expect(isDifficulty('easy')).toBe(true);
    expect(isDifficulty('normal')).toBe(true);
    expect(isDifficulty('hard')).toBe(true);
    expect(isDifficulty('impossible')).toBe(true);
    expect(isDifficulty('medium')).toBe(false);
    expect(getDifficulty(undefined).id).toBe('normal');
    expect(getDifficulty('easy').id).toBe('easy');
    expect(getDifficulty('hard').id).toBe('hard');
  });

  it('cada valor numérico do Normal fica entre o do Fácil e o do Difícil', () => {
    const { easy, normal, hard } = DIFFICULTIES;
    const numericKeys = (Object.keys(normal) as (keyof typeof normal)[]).filter(
      (key) => typeof normal[key] === 'number',
    );
    expect(numericKeys.length).toBeGreaterThan(0);
    for (const key of numericKeys) {
      const low = Math.min(easy[key] as number, hard[key] as number);
      const high = Math.max(easy[key] as number, hard[key] as number);
      expect(normal[key] as number).toBeGreaterThanOrEqual(low);
      expect(normal[key] as number).toBeLessThanOrEqual(high);
    }
  });

  it('o Normal não muda os booleanos: sem contato, sem desvio', () => {
    expect(DIFFICULTIES.normal.contactDamage).toBe(false);
    expect(DIFFICULTIES.normal.enemyDodge).toBe(false);
    expect(DIFFICULTIES.normal.enemyHpBonus).toBe(DIFFICULTIES.easy.enemyHpBonus);
  });

  it('escudo leva dois tiros, ou um corte que ainda usa killEnemy', () => {
    expect(enemyHpFor('shield', 'easy')).toBe(2);
    expect(enemyHpFor('shield', 'hard')).toBe(2);
    expect(enemyHpFor('shield', 'impossible')).toBe(2);
    expect(enemyHpFor('gunner', 'hard')).toBe(1);
    expect(enemyHpFor('gunner', 'impossible')).toBe(3);
    expect(enemyHpFor('mortar', 'hard')).toBe(2);
    expect(enemyHpFor('warden', 'impossible')).toBe(4);
  });

  it('a estátua de pedra tem vida fixa; o ninja escala como os outros', () => {
    expect(enemyHpFor('statue', 'easy')).toBe(2);
    expect(enemyHpFor('statue', 'impossible')).toBe(2);
    expect(enemyHpFor('ninja', 'hard')).toBe(1);
    expect(enemyHpFor('ninja', 'impossible')).toBe(3);
  });

  it('o ronin tem 3 acertos por fase em qualquer dificuldade', () => {
    expect(enemyHpFor('ronin', 'easy')).toBe(3);
    expect(enemyHpFor('ronin', 'impossible')).toBe(3);
  });

  it('aperta aparo, invulnerabilidade e contato no Impossível', () => {
    expect(DIFFICULTIES.easy.parryWindow).toBeGreaterThan(DIFFICULTIES.hard.parryWindow);
    expect(DIFFICULTIES.hard.parryWindow).toBeGreaterThan(DIFFICULTIES.impossible.parryWindow);
    expect(DIFFICULTIES.impossible.parryRecovery).toBeGreaterThan(DIFFICULTIES.hard.parryRecovery);
    expect(DIFFICULTIES.impossible.invulnTime).toBeLessThan(DIFFICULTIES.hard.invulnTime);
    expect(DIFFICULTIES.easy.contactDamage).toBe(false);
    expect(DIFFICULTIES.hard.contactDamage).toBe(false);
    expect(DIFFICULTIES.impossible.contactDamage).toBe(true);
  });

  it('defletir bala exige mais precisão que aparar golpe, e aperta com a dificuldade (#15)', () => {
    for (const d of DIFFICULTY_ORDER) {
      expect(DIFFICULTIES[d].bulletParryWindow).toBeLessThan(DIFFICULTIES[d].parryWindow);
    }
    expect(DIFFICULTIES.easy.bulletParryWindow).toBeGreaterThan(DIFFICULTIES.hard.bulletParryWindow);
    expect(DIFFICULTIES.hard.bulletParryWindow).toBeGreaterThan(DIFFICULTIES.impossible.bulletParryWindow);
  });

  it('aplica bônus de vida e munição sem valores inválidos', () => {
    expect(playerMaxHpFor(1, 'easy')).toBe(2);
    expect(playerMaxHpFor(1, 'hard')).toBe(1);
    expect(playerMaxHpFor(0, 'impossible')).toBe(1);
    expect(playerMaxHpFor(1, 'normal')).toBe(2);
    expect(startingAmmoFor(6, 'easy')).toBe(8);
    expect(startingAmmoFor(6, 'normal')).toBe(7);
    expect(startingAmmoFor(6, 'hard')).toBe(6);
    expect(startingAmmoFor(6, 'impossible')).toBe(4);
    expect(startingAmmoFor(2, 'impossible')).toBe(3);
    // unarmed levels stay unarmed on every difficulty (the 3-bullet floor used to arm them)
    for (const d of ['easy', 'normal', 'hard', 'impossible'] as const) expect(startingAmmoFor(0, d)).toBe(0);
  });

  it('aumenta agressividade e resistência do chefe progressivamente', () => {
    expect(DIFFICULTIES.hard.enemyFireMult).toBeLessThan(DIFFICULTIES.easy.enemyFireMult);
    expect(DIFFICULTIES.impossible.enemyFireMult).toBeLessThan(DIFFICULTIES.hard.enemyFireMult);
    expect(DIFFICULTIES.impossible.enemySpeedMult).toBeGreaterThan(DIFFICULTIES.hard.enemySpeedMult);
    expect(bossHpFor(14, 'easy')).toBeLessThan(bossHpFor(14, 'normal'));
    expect(bossHpFor(14, 'normal')).toBeLessThan(bossHpFor(14, 'hard'));
    expect(bossHpFor(14, 'impossible')).toBeGreaterThan(bossHpFor(14, 'hard'));
  });

  it('o especial passa de fase com uma parte por dificuldade', () => {
    expect(carriedFocus(80, 'easy')).toBe(80);
    expect(carriedFocus(80, 'normal')).toBe(68);
    expect(carriedFocus(80, 'hard')).toBe(56);
    expect(carriedFocus(80, 'impossible')).toBe(40);
    expect(carriedFocus(100, 'easy')).toBe(100);
    // never outside 0..100, never NaN
    expect(carriedFocus(250, 'easy')).toBe(100);
    expect(carriedFocus(-5, 'hard')).toBe(0);
    expect(carriedFocus(Number.NaN, 'normal')).toBe(0);
  });
});
