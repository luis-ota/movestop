import { findSkin, type SkinDef } from '../game/catalog';
import {
  LEADERBOARD_API, LEADERBOARD_LIMIT, NICKNAME_LIMIT, type RankedPlayer, type RankingProfile,
} from '../shared/leaderboard';
import './leaderboard.css';

type SkinPreview = (skin: SkinDef) => string;

export async function leaderboardEnabled(): Promise<boolean> {
  try {
    const response = await fetch(`${LEADERBOARD_API}/status`);
    return response.ok && (await response.json()).enabled === true;
  } catch {
    return false;
  }
}

async function load<T>(path: string): Promise<T> {
  const response = await fetch(`${LEADERBOARD_API}${path}`);
  if (!response.ok) throw new Error('Leaderboard unavailable');
  return response.json();
}

function entry(player: RankedPlayer, rank: number, preview: SkinPreview): HTMLLIElement {
  const row = document.createElement('li');
  row.className = 'ranking-entry';
  row.dataset.rank = String(rank);
  row.innerHTML = `<span class="ranking-rank"><span class="ranking-sr">Rank </span></span>
    <div class="ranking-skin" aria-hidden="true"></div><strong class="ranking-nick"></strong>
    <dl class="ranking-stats"><div><dt>Wins</dt><dd></dd></div>
    <div><dt>Matches</dt><dd></dd></div><div><dt>Win rate</dt><dd></dd></div></dl>`;
  row.querySelector('.ranking-rank')?.append(`#${rank}`);
  // Only the local catalog renderer returns markup; API data is always text.
  row.querySelector('.ranking-skin')!.innerHTML = preview(findSkin(player.skin));
  row.querySelector('.ranking-nick')!.textContent = player.nickname;
  const values = [player.wins, player.matches, `${Math.round(100 * player.wins / player.matches)}%`];
  row.querySelectorAll('dd').forEach((dd, i) => { dd.textContent = String(values[i]); });
  return row;
}

export function renderLeaderboard(root: HTMLElement, preview: SkinPreview) {
  root.innerHTML = `<main class="ranking-page" lang="en">
    <header class="ranking-header"><a class="btn ghost sm" href="/">← Home</a>
      <span class="ranking-label">MOVESTOP / ONLINE DUELS</span></header>
    <h1 tabindex="-1">Duel leaderboard</h1>
    <p class="ranking-intro">The top 10 fighters in public duels. Sign-in is optional and only needed to rank.</p>
    <section class="ranking-board" aria-label="Public leaderboard" aria-busy="true">
      <p class="ranking-notice" role="status">Loading rankings…</p>
      <ol class="ranking-podium" aria-label="Podium" hidden></ol>
      <ol class="ranking-list" aria-label="Ranks 4 to 10" start="4" hidden></ol>
    </section>
    <section class="ranking-profile" aria-labelledby="ranking-profile-title" hidden>
      <h2 id="ranking-profile-title">Your ranking profile</h2>
      <div class="ranking-controls"></div><p class="ranking-feedback" role="status"></p>
    </section>
  </main>`;
  root.querySelector<HTMLElement>('h1')?.focus();
  const board = root.querySelector<HTMLElement>('.ranking-board')!;
  const notice = root.querySelector<HTMLElement>('.ranking-notice')!;
  const podium = root.querySelector<HTMLOListElement>('.ranking-podium')!;
  const list = root.querySelector<HTMLOListElement>('.ranking-list')!;
  const panel = root.querySelector<HTMLElement>('.ranking-profile')!;
  const controls = panel.querySelector<HTMLElement>('.ranking-controls')!;
  const feedback = panel.querySelector<HTMLElement>('.ranking-feedback')!;
  const login = new URLSearchParams(window.location.search).get('login');
  if (login) window.history.replaceState(null, '', window.location.pathname);

  async function refresh() {
    board.setAttribute('aria-busy', 'true');
    try {
      const { players } = await load<{ players: RankedPlayer[] }>('');
      const top = players.slice(0, LEADERBOARD_LIMIT);
      podium.replaceChildren(...top.slice(0, 3).map((player, i) => entry(player, i + 1, preview)));
      list.replaceChildren(...top.slice(3).map((player, i) => entry(player, i + 4, preview)));
      podium.hidden = top.length === 0;
      list.hidden = top.length <= 3;
      notice.hidden = top.length > 0;
      notice.textContent = 'No ranked duels yet.';
    } catch {
      podium.hidden = list.hidden = true;
      notice.hidden = false;
      notice.textContent = 'The leaderboard is unavailable right now.';
    } finally {
      board.setAttribute('aria-busy', 'false');
    }
  }

  function showProfile(profile: RankingProfile | null) {
    if (!profile) {
      controls.innerHTML = `<p>Choose a public nickname and opt in after signing in. Your Google identity stays private.</p>
        <button class="btn" type="button">Sign in with Google</button>`;
      const start = controls.querySelector('button')!;
      start.addEventListener('click', async () => {
        start.disabled = true;
        feedback.textContent = 'Opening Google sign-in…';
        try {
          const response = await fetch(`${LEADERBOARD_API}/auth/google/start`, { method: 'POST' });
          if (response.status === 429) {
            feedback.textContent = 'Too many sign-in attempts. Try again in a minute.';
            return;
          }
          if (!response.ok) throw new Error('Sign-in unavailable');
          const { authorize } = await response.json();
          const target = new URL(authorize);
          if (target.origin !== 'https://accounts.google.com' || target.pathname !== '/o/oauth2/v2/auth') throw new Error('Unexpected provider');
          window.location.assign(target.href);
        } catch {
          feedback.textContent = 'Sign-in could not be started. Please try again.';
        } finally {
          start.disabled = false;
        }
      });
      return;
    }
    controls.innerHTML = `<form class="ranking-form">
      <label for="ranking-nickname">Public nickname</label>
      <div class="ranking-form-row"><input id="ranking-nickname" name="nickname" type="text" required
        autocomplete="off" maxlength="${NICKNAME_LIMIT * 2}" aria-describedby="ranking-nickname-hint">
        <button class="btn" type="submit"></button></div>
      <p id="ranking-nickname-hint">Use 1–24 characters, starting with a letter or number. Do not use personal information.</p>
      <p>Opting in makes your nickname, game skin and duel stats public. Only eligible public duels count.</p>
      <p>Removing your profile hides it and clears your nickname. Opting in again restores your previous ranked stats.</p>
      <div class="ranking-form-row">
        <button class="btn ghost" type="button" data-ranking-remove>Remove me from the leaderboard</button>
        <button class="btn ghost" type="button" data-ranking-sign-out>Sign out</button>
      </div>
    </form>`;
    const form = controls.querySelector('form')!;
    const input = form.querySelector('input')!;
    const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
    const remove = form.querySelector<HTMLButtonElement>('[data-ranking-remove]')!;
    const signOut = form.querySelector<HTMLButtonElement>('[data-ranking-sign-out]')!;
    let listed = profile.nickname !== null;
    input.value = profile.nickname ?? '';

    function sync() {
      submit.textContent = listed ? 'Save nickname' : 'Opt in and publish nickname';
      remove.hidden = !listed;
    }

    async function change(action: 'publish' | 'remove' | 'sign-out') {
      const button = action === 'sign-out' ? signOut : action === 'remove' ? remove : submit;
      const refocus = document.activeElement === button;
      for (const control of [input, submit, remove, signOut]) control.disabled = true;
      feedback.textContent = 'Saving…';
      try {
        const response = await fetch(`${LEADERBOARD_API}${action === 'sign-out' ? '/sign-out' : '/profile'}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Movestop-Ranking': '1' },
          body: action === 'sign-out' ? undefined : JSON.stringify({ action, nickname: input.value }),
        });
        if (response.status === 401 || (response.ok && action === 'sign-out')) {
          showProfile(null);
          controls.querySelector('button')?.focus();
          feedback.textContent = response.ok ? 'Signed out. Signing out does not remove a public profile.' : 'Session expired. Sign in again.';
          return;
        }
        if (response.status === 400) {
          feedback.textContent = 'Invalid nickname. Use letters, numbers, spaces, periods, underscores, apostrophes or hyphens.';
          return;
        }
        if (!response.ok) throw new Error('Profile unavailable');
        const { profile: updated } = await response.json() as { profile: RankingProfile };
        listed = updated.nickname !== null;
        input.value = updated.nickname ?? '';
        sync();
        feedback.textContent = listed ? 'Nickname saved. Finish an eligible duel to rank.' : 'Your profile is no longer public.';
        void refresh();
      } catch {
        feedback.textContent = 'The change could not be confirmed. Reload the page to check your profile.';
      } finally {
        for (const control of [input, submit, remove, signOut]) control.disabled = false;
        if (refocus && button.isConnected) (button.hidden ? submit : button).focus();
      }
    }

    sync();
    form.addEventListener('submit', event => { event.preventDefault(); void change('publish'); });
    remove.addEventListener('click', () => { void change('remove'); });
    signOut.addEventListener('click', () => { void change('sign-out'); });
  }

  void refresh();
  void load<{ profile: RankingProfile | null }>('/profile').then(({ profile }) => {
    panel.hidden = false;
    showProfile(profile);
    if (login === 'failed') feedback.textContent = 'Sign-in could not be completed. Please try again.';
  }).catch(() => {
    panel.hidden = false;
    feedback.textContent = 'Your ranking profile is unavailable right now. Reload to try again.';
  });
}
