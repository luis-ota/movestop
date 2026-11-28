/**
 * Pure view-state derivations for the online duel UI. No DOM access here, so
 * the rules (lock states, result outcome, banner copy) can be unit-tested
 * without a browser. OnlineUI in ./online.ts applies these values to the DOM.
 */

import type { DuelRoundState, DuelSnapshot } from '../shared/duel';

export type OnlineStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'queued'
  | 'matched'
  | 'offline'
  | 'error';

export type Outcome = 'win' | 'loss' | 'draw';

export interface ResultView {
  outcome: Outcome;
  seal: string;
  title: string;
  sub: string;
  self: number;
  foe: number;
}

export type BannerMode = 'countdown' | 'round-end' | 'match-end';

export interface BannerView {
  mode: BannerMode;
  key: string;
  kicker: string;
  title: string;
  sub: string;
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    switch (char) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

/** Room codes are 6 uppercase alphanumerics; anything else is stripped. */
export function cleanCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export function cleanName(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, 24);
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function otherSide(side: 0 | 1): 0 | 1 {
  return side === 0 ? 1 : 0;
}

export function roundStateText(state: DuelRoundState, round: number): string {
  switch (state) {
    case 'waiting':
      return 'Aguardando';
    case 'countdown':
      return 'Contagem';
    case 'live':
      return `Ronda ${Math.max(1, round)}`;
    case 'roundEnd':
      return 'Ronda encerrada';
    case 'matchEnd':
      return 'Fim';
    default:
      return 'Aguardando';
  }
}

/**
 * Statuses in which the lobby inputs (create, join code) are disabled. The
 * quick-match button has its own rule: it stays enabled while offline/error
 * so it can act as "Tentar de novo".
 */
export function isStatusLocked(status: OnlineStatus): boolean {
  return (
    status === 'offline' ||
    status === 'error' ||
    status === 'connecting' ||
    status === 'queued' ||
    status === 'matched'
  );
}

export const FORFEIT_REASON = 'oponente saiu';
export const DISCONNECTED_REASON = 'conexão encerrada';

/**
 * Result card copy. `winner` is the id/name the server sent (null for a draw).
 * `isLocalWinner` decides whether that winner is the local player, so callers
 * can match by id or by name the way the live UI does.
 */
export function resultView(input: {
  winner: string | null;
  score: [number, number];
  side: 0 | 1;
  reason?: string;
  isLocalWinner: (winner: string) => boolean;
}): ResultView {
  const winnerId = typeof input.winner === 'string' && input.winner.trim() ? input.winner.trim() : null;
  const outcome: Outcome =
    winnerId === null ? 'draw' : input.isLocalWinner(winnerId) ? 'win' : 'loss';
  const titles: Record<Outcome, string> = { win: 'Vitória', loss: 'Derrota', draw: 'Empate' };
  const seals: Record<Outcome, string> = { win: '勝', loss: '負', draw: '分' };
  const subtitles: Record<Outcome, string> = {
    win: 'O servidor confirmou o último golpe.',
    loss: 'O servidor confirmou o resultado. Nada foi decidido no seu cliente.',
    draw: 'Nenhum dos lados fechou o duelo.',
  };
  const forfeit = input.reason === FORFEIT_REASON;
  const disconnected = input.reason === DISCONNECTED_REASON;
  const sub = forfeit
    ? outcome === 'win'
      ? 'O oponente saiu do duelo.'
      : 'A partida foi encerrada.'
    : disconnected
      ? 'A conexão terminou antes do fim. O placar é o último confirmado.'
      : subtitles[outcome];

  return {
    outcome,
    seal: disconnected ? '断' : seals[outcome],
    title: disconnected ? 'Conexão encerrada' : titles[outcome],
    sub,
    self: Math.max(0, Math.round(input.score[input.side] ?? 0)),
    foe: Math.max(0, Math.round(input.score[otherSide(input.side)] ?? 0)),
  };
}

/**
 * Center banner for countdown, round end and match end. Returns null while the
 * round is live or waiting. `key` identifies the banner so the caller only
 * rebuilds it when the key changes.
 */
export function bannerView(
  snapshot: DuelSnapshot,
  you: number,
  them: number,
  isLocalWinner: (winner: string) => boolean,
): BannerView | null {
  const state = snapshot.state;
  if (state !== 'countdown' && state !== 'roundEnd' && state !== 'matchEnd') return null;

  const roundWinner = snapshot.lastWinner;
  const matchWinner = snapshot.matchWinner;
  const roundTitle = roundWinner
    ? isLocalWinner(roundWinner)
      ? 'Você venceu'
      : 'Você caiu'
    : 'Empate';
  const matchTitle = matchWinner
    ? isLocalWinner(matchWinner)
      ? 'Você venceu'
      : 'Você caiu'
    : 'Empate';

  if (state === 'countdown') {
    return {
      mode: 'countdown',
      key: `countdown:${snapshot.round}`,
      kicker: `Ronda ${Math.max(1, snapshot.round)}`,
      title: String(Math.max(1, Math.ceil(snapshot.stateTimer))),
      sub: 'Prepare-se',
    };
  }
  if (state === 'roundEnd') {
    return {
      mode: 'round-end',
      key: `roundEnd:${roundWinner ?? 'draw'}`,
      kicker: 'Ronda encerrada',
      title: roundTitle,
      sub: `Placar ${you} — ${them}`,
    };
  }
  return {
    mode: 'match-end',
    key: `matchEnd:${matchWinner ?? 'draw'}`,
    kicker: 'Fim',
    title: matchTitle,
    sub: `Placar ${you} — ${them}`,
  };
}
