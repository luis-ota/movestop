import { findSkin, type SkinDef } from '../game/catalog';
import { DIFFICULTY_ORDER, isDifficulty } from '../game/difficulty';
import { LEVELS } from '../game/levels';
import {
  LEADERBOARD_API, NICKNAME_LIMIT, type RankingProfile,
} from '../shared/leaderboard';
import { RANKING_MODES, RANKING_DIFFICULTIES, type RankingMode, type StandingsState,
  createDuelStandings, initialRankingFilters, unavailableRankings } from './leaderboard-modes';
import './leaderboard.css';

type SkinPreview = (skin: SkinDef) => string;
const modeLabels: Record<RankingMode, string> = { campaign: 'Campaign', speed: 'Speed', duels: 'Duels' };
const standingsMarkup = `<p class="ranking-notice" role="status"></p>
  <ol class="ranking-podium" aria-label="Podium" hidden></ol>
  <ol class="ranking-list" aria-label="Ranks 4 to 10" start="4" hidden></ol>`;

interface DisplayStanding {
  nickname: string;
  skin: string;
  metrics: readonly (readonly [string, string | number])[];
}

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

function entry(player: DisplayStanding, rank: number, preview: SkinPreview): HTMLLIElement {
  const row = document.createElement('li');
  row.className = 'ranking-entry';
  row.dataset.rank = String(rank);
  row.innerHTML = `<span class="ranking-rank"><span class="ranking-sr">Rank </span></span>
    <div class="ranking-skin" aria-hidden="true"></div><strong class="ranking-nick"></strong>
    <dl class="ranking-stats"></dl>`;
  row.querySelector('.ranking-rank')?.append(`#${rank}`);
  // Only the local catalog renderer returns markup; API data is always text.
  row.querySelector('.ranking-skin')!.innerHTML = preview(findSkin(player.skin));
  row.querySelector('.ranking-nick')!.textContent = player.nickname;
  const stats = row.querySelector('dl')!;
  for (const [label, value] of player.metrics) {
    const metric = document.createElement('div');
    const name = document.createElement('dt');
    const detail = document.createElement('dd');
    name.textContent = label;
    detail.textContent = String(value);
    metric.append(name, detail);
    stats.append(metric);
  }
  return row;
}

function showStandings(board: HTMLElement, state: StandingsState<DisplayStanding>, message: string, preview: SkinPreview) {
  board.setAttribute('aria-busy', String(state.status === 'loading'));
  const notice = board.querySelector<HTMLElement>('.ranking-notice')!;
  notice.dataset.status = state.status;
  notice.hidden = state.status === 'ready';
  notice.textContent = message;
  const podium = board.querySelector<HTMLOListElement>('.ranking-podium')!;
  const list = board.querySelector<HTMLOListElement>('.ranking-list')!;
  const top = (state.status === 'ready' ? state.players : []).map((player, index) => entry(player, index + 1, preview));
  podium.replaceChildren(...top.slice(0, 3));
  list.replaceChildren(...top.slice(3));
  podium.hidden = top.length === 0;
  list.hidden = top.length <= 3;
}

export function renderLeaderboard(root: HTMLElement, preview: SkinPreview) {
  const difficultyOptions = DIFFICULTY_ORDER.map(id => `<option value="${id}">${RANKING_DIFFICULTIES[id]}</option>`).join('');
  root.innerHTML = `<main class="ranking-page" lang="en">
    <header class="ranking-header"><a class="btn ghost sm" href="/">← Home</a>
      <span class="ranking-label">MOVESTOP / RANKINGS</span></header>
    <h1 tabindex="-1">Leaderboard</h1>
    <p class="ranking-intro">Browse as a guest. Sign in only if you want to participate in rankings.</p>
    <div class="ranking-tabs" role="tablist" aria-label="Ranking modes">
      ${RANKING_MODES.map(mode => `<button type="button" role="tab" id="ranking-tab-${mode}"
        aria-controls="ranking-view-${mode}">${modeLabels[mode]}</button>`).join('')}
    </div>
    <section class="ranking-board" id="ranking-view-campaign" role="tabpanel" aria-labelledby="ranking-tab-campaign">
      <p>Campaign standings will compare levels cleared, stars, then total clear time.</p>
      <div class="ranking-filters"><label for="ranking-campaign-difficulty">Difficulty</label>
        <select id="ranking-campaign-difficulty">${difficultyOptions}</select></div>
      ${standingsMarkup}
    </section>
    <section class="ranking-board" id="ranking-view-speed" role="tabpanel" aria-labelledby="ranking-tab-speed" hidden>
      <p>Speed standings will compare the fastest verified clear for each level and difficulty.</p>
      <div class="ranking-filters"><label for="ranking-speed-level">Level</label>
        <select id="ranking-speed-level">${LEVELS.map(level => `<option value="${level.id}">Level ${String(level.id).padStart(2, '0')}</option>`).join('')}</select>
        <label for="ranking-speed-difficulty">Difficulty</label>
        <select id="ranking-speed-difficulty">${difficultyOptions}</select></div>
      ${standingsMarkup}
    </section>
    <section class="ranking-board" id="ranking-view-duels" role="tabpanel" aria-labelledby="ranking-tab-duels" tabindex="0" hidden>
      <p>The top 10 fighters in eligible public duels.</p>
      ${standingsMarkup}
    </section>
    <section class="ranking-profile" aria-labelledby="ranking-profile-title" hidden>
      <h2 id="ranking-profile-title">Your Duels ranking profile</h2>
      <div class="ranking-controls"></div><p class="ranking-feedback" role="status"></p>
    </section>
  </main>`;
  root.querySelector<HTMLElement>('h1')?.focus();
  const board = root.querySelector<HTMLElement>('#ranking-view-duels')!;
  const panel = root.querySelector<HTMLElement>('.ranking-profile')!;
  const controls = panel.querySelector<HTMLElement>('.ranking-controls')!;
  const feedback = panel.querySelector<HTMLElement>('.ranking-feedback')!;
  const login = new URLSearchParams(window.location.search).get('login');
  if (login) window.history.replaceState(null, '', window.location.pathname);

  function showDuels(state: StandingsState) {
    const message = state.status === 'ready' ? '' : {
      loading: 'Loading duel rankings…', empty: 'No ranked duels yet.',
      unavailable: 'Public duel standings are not available.',
      error: 'Could not load duel rankings. Switch tabs and try again.',
    }[state.status];
    showStandings(board, state.status === 'ready' ? {
      status: 'ready', players: state.players.map(player => ({ nickname: player.nickname, skin: player.skin,
        metrics: [['Wins', player.wins], ['Matches', player.matches], ['Win rate', `${Math.round(100 * player.wins / player.matches)}%`]],
      })),
    } : state, message, preview);
  }

  const duels = createDuelStandings(() => fetch(LEADERBOARD_API), showDuels);
  const filters = initialRankingFilters();
  let activeMode: RankingMode = 'campaign';
  const tabs = RANKING_MODES.map(mode => root.querySelector<HTMLButtonElement>(`#ranking-tab-${mode}`)!);
  const views = RANKING_MODES.map(mode => root.querySelector<HTMLElement>(`#ranking-view-${mode}`)!);
  const campaignDifficulty = root.querySelector<HTMLSelectElement>('#ranking-campaign-difficulty')!;
  const speedDifficulty = root.querySelector<HTMLSelectElement>('#ranking-speed-difficulty')!;
  const speedLevel = root.querySelector<HTMLSelectElement>('#ranking-speed-level')!;
  campaignDifficulty.value = filters.campaignDifficulty;
  speedDifficulty.value = filters.speedDifficulty;
  speedLevel.value = String(filters.speedLevel);

  function showUnavailable(mode: 'campaign' | 'speed') {
    showStandings(views[mode === 'campaign' ? 0 : 1], { status: 'unavailable' },
      unavailableRankings(mode, mode === 'campaign' ? filters.campaignDifficulty : filters.speedDifficulty, filters.speedLevel), preview);
  }

  function activate(mode: RankingMode) {
    activeMode = mode;
    tabs.forEach((tab, index) => {
      const selected = RANKING_MODES[index] === mode;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      views[index].hidden = !selected;
    });
    if (mode === 'duels') void duels.refresh();
    else {
      duels.invalidate();
      showUnavailable(mode);
    }
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => { if (activeMode !== RANKING_MODES[index]) activate(RANKING_MODES[index]); });
    tab.addEventListener('keydown', event => {
      // Manual activation: moving focus does not fetch the Duels board.
      const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length
        : event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
          : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : null;
      if (next === null) return;
      event.preventDefault();
      tabs[next].focus();
    });
  });
  campaignDifficulty.addEventListener('change', () => {
    if (isDifficulty(campaignDifficulty.value)) filters.campaignDifficulty = campaignDifficulty.value;
    showUnavailable('campaign');
  });
  speedDifficulty.addEventListener('change', () => {
    if (isDifficulty(speedDifficulty.value)) filters.speedDifficulty = speedDifficulty.value;
    showUnavailable('speed');
  });
  speedLevel.addEventListener('change', () => {
    const level = Number(speedLevel.value);
    if (LEVELS.some(item => item.id === level)) filters.speedLevel = level;
    showUnavailable('speed');
  });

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
        if (activeMode === 'duels') void duels.refresh();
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

  activate('campaign');
  void load<{ profile: RankingProfile | null }>('/profile').then(({ profile }) => {
    panel.hidden = false;
    showProfile(profile);
    if (login === 'failed') feedback.textContent = 'Sign-in could not be completed. Please try again.';
  }).catch(() => {
    panel.hidden = false;
    feedback.textContent = 'Your ranking profile is unavailable right now. Reload to try again.';
  });
}
