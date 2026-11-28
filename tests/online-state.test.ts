import { describe, expect, it } from 'bun:test';
import {
  DISCONNECTED_REASON,
  FORFEIT_REASON,
  bannerView,
  clampNumber,
  cleanCode,
  cleanName,
  escapeHtml,
  isStatusLocked,
  otherSide,
  resultView,
  roundStateText,
  type OnlineStatus,
} from '../src/ui/online-state';
import type { DuelSnapshot } from '../src/shared/duel';

/*
 * Pure UI-state rules for the online duel screens (queue, HUD, result,
 * rematch and forfeit copy). Synthetic data only; no DOM is involved.
 */

const isLocal = (localId: string) => (winner: string) => winner === localId;

function snapshot(extra: Partial<DuelSnapshot> = {}): DuelSnapshot {
  return {
    t: 'snapshot',
    tick: 1,
    serverTime: 1000,
    round: 1,
    score: [0, 0],
    state: 'live',
    stateTimer: 0,
    timeScale: 1,
    lastWinner: null,
    matchWinner: null,
    players: [],
    bullets: [],
    ...extra,
  };
}

describe('online UI — text helpers', () => {
  it('cleanCode keeps only uppercase letters and digits, capped at six characters', () => {
    expect(cleanCode(' ab-c1 2 ')).toBe('ABC12');
    expect(cleanCode('abcdefgh')).toBe('ABCDEF');
    expect(cleanCode('---')).toBe('');
  });

  it('cleanName collapses whitespace, trims and caps at 24 characters', () => {
    expect(cleanName('  Ana   Maria  ')).toBe('Ana Maria');
    expect(cleanName('x'.repeat(40))).toHaveLength(24);
    expect(cleanName(null)).toBe('');
    expect(cleanName(undefined)).toBe('');
    expect(cleanName(7 as unknown as string)).toBe('');
  });

  it('clampNumber clamps and falls back to the minimum for non-finite input', () => {
    expect(clampNumber(5, 0, 3)).toBe(3);
    expect(clampNumber(-5, 0, 3)).toBe(0);
    expect(clampNumber(Number.NaN, 2, 3)).toBe(2);
    expect(clampNumber(Number.POSITIVE_INFINITY, 0, 3)).toBe(0);
  });

  it('escapeHtml neutralizes markup characters', () => {
    expect(escapeHtml(`<b class="x">'&'</b>`)).toBe('&lt;b class=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/b&gt;');
  });

  it('otherSide flips between the two sides', () => {
    expect(otherSide(0)).toBe(1);
    expect(otherSide(1)).toBe(0);
  });

  it('roundStateText maps each state to its HUD label', () => {
    expect(roundStateText('waiting', 1)).toBe('Aguardando');
    expect(roundStateText('countdown', 2)).toBe('Contagem');
    expect(roundStateText('live', 3)).toBe('Ronda 3');
    expect(roundStateText('live', 0)).toBe('Ronda 1');
    expect(roundStateText('roundEnd', 3)).toBe('Ronda encerrada');
    expect(roundStateText('matchEnd', 3)).toBe('Fim');
  });
});

describe('online UI — lock rules', () => {
  it('locks create and join while connecting, queued, matched, offline or in error', () => {
    const locked: OnlineStatus[] = ['offline', 'error', 'connecting', 'queued', 'matched'];
    const open: OnlineStatus[] = ['idle', 'connected'];

    for (const status of locked) expect(isStatusLocked(status), status).toBe(true);
    for (const status of open) expect(isStatusLocked(status), status).toBe(false);
  });
});

describe('online UI — result card', () => {
  it('a winner that matches the local id is a win and the scores are seen from the local side', () => {
    const view = resultView({
      winner: 'me',
      score: [3, 1],
      side: 0,
      isLocalWinner: isLocal('me'),
    });

    expect(view).toEqual({
      outcome: 'win',
      seal: '勝',
      title: 'Vitória',
      sub: 'O servidor confirmou o último golpe.',
      self: 3,
      foe: 1,
    });
  });

  it('scores are read from the local side, so a side-1 player sees their own score first', () => {
    const view = resultView({
      winner: 'foe',
      score: [3, 1],
      side: 1,
      isLocalWinner: isLocal('me'),
    });

    expect(view.outcome).toBe('loss');
    expect(view.self).toBe(1);
    expect(view.foe).toBe(3);
    expect(view.title).toBe('Derrota');
  });

  it('a null winner is a draw', () => {
    const view = resultView({ winner: null, score: [2, 2], side: 0, isLocalWinner: isLocal('me') });

    expect(view.outcome).toBe('draw');
    expect(view.title).toBe('Empate');
    expect(view.sub).toBe('Nenhum dos lados fechou o duelo.');
  });

  it('a blank winner string is treated as a draw, and the winner is trimmed before matching', () => {
    expect(resultView({ winner: '   ', score: [0, 0], side: 0, isLocalWinner: isLocal('me') }).outcome).toBe('draw');

    const seen: string[] = [];
    resultView({
      winner: '  me  ',
      score: [0, 0],
      side: 0,
      isLocalWinner: (name) => {
        seen.push(name);
        return name === 'me';
      },
    });
    expect(seen).toEqual(['me']);
  });

  it('a forfeit by the opponent shows the forfeit copy to the winner', () => {
    const view = resultView({
      winner: 'me',
      score: [1, 0],
      side: 0,
      reason: FORFEIT_REASON,
      isLocalWinner: isLocal('me'),
    });

    expect(view.outcome).toBe('win');
    expect(view.sub).toBe('O oponente saiu do duelo.');
  });

  it('a forfeit seen by the player who left reads as an ended match', () => {
    const view = resultView({
      winner: 'foe',
      score: [0, 0],
      side: 0,
      reason: FORFEIT_REASON,
      isLocalWinner: isLocal('me'),
    });

    expect(view.outcome).toBe('loss');
    expect(view.sub).toBe('A partida foi encerrada.');
  });

  it('a dropped connection shows the disconnected title, seal and last confirmed score', () => {
    const view = resultView({
      winner: null,
      score: [2, 1],
      side: 0,
      reason: DISCONNECTED_REASON,
      isLocalWinner: isLocal('me'),
    });

    expect(view.seal).toBe('断');
    expect(view.title).toBe('Conexão encerrada');
    expect(view.sub).toBe('A conexão terminou antes do fim. O placar é o último confirmado.');
    expect(view.self).toBe(2);
    expect(view.foe).toBe(1);
  });

  it('negative scores are clamped to zero and fractional scores are rounded', () => {
    const view = resultView({
      winner: 'me',
      score: [2.6, -4.6],
      side: 0,
      isLocalWinner: isLocal('me'),
    });

    expect(view.self).toBe(3);
    expect(view.foe).toBe(0);
  });
});

describe('online UI — center banner', () => {
  it('is hidden while the round is waiting or live', () => {
    expect(bannerView(snapshot({ state: 'waiting' }), 0, 0, isLocal('me'))).toBeNull();
    expect(bannerView(snapshot({ state: 'live' }), 0, 0, isLocal('me'))).toBeNull();
  });

  it('countdown shows the rounded-up seconds and keeps the same key for the whole countdown', () => {
    const early = bannerView(snapshot({ state: 'countdown', round: 2, stateTimer: 1.2 }), 0, 0, isLocal('me'));
    const late = bannerView(snapshot({ state: 'countdown', round: 2, stateTimer: 0.1 }), 0, 0, isLocal('me'));

    expect(early).toEqual({
      mode: 'countdown',
      key: 'countdown:2',
      kicker: 'Ronda 2',
      title: '2',
      sub: 'Prepare-se',
    });
    expect(late?.title).toBe('1');
    expect(late?.key).toBe(early?.key);
  });

  it('round end names the local winner and the score line', () => {
    const banner = bannerView(
      snapshot({ state: 'roundEnd', lastWinner: 'me' }),
      2,
      1,
      isLocal('me'),
    );

    expect(banner).toEqual({
      mode: 'round-end',
      key: 'roundEnd:me',
      kicker: 'Ronda encerrada',
      title: 'Você venceu',
      sub: 'Placar 2 — 1',
    });
  });

  it('round end with a losing or no winner uses the matching copy', () => {
    expect(bannerView(snapshot({ state: 'roundEnd', lastWinner: 'foe' }), 0, 1, isLocal('me'))?.title).toBe('Você caiu');
    expect(bannerView(snapshot({ state: 'roundEnd', lastWinner: null }), 0, 0, isLocal('me'))).toMatchObject({
      title: 'Empate',
      key: 'roundEnd:draw',
    });
  });

  it('match end shows the match winner and a key that changes with the winner', () => {
    const won = bannerView(snapshot({ state: 'matchEnd', matchWinner: 'me' }), 3, 1, isLocal('me'));
    const lost = bannerView(snapshot({ state: 'matchEnd', matchWinner: 'foe' }), 1, 3, isLocal('me'));

    expect(won).toEqual({
      mode: 'match-end',
      key: 'matchEnd:me',
      kicker: 'Fim',
      title: 'Você venceu',
      sub: 'Placar 3 — 1',
    });
    expect(lost?.title).toBe('Você caiu');
    expect(lost?.key).not.toBe(won?.key);
  });
});
