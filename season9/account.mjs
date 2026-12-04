import { loadPortraits, showLeagueBrand } from './portraits.mjs';
import { displayGameTime } from './schedule-time.mjs';

const get = id => document.getElementById(id);
const errorBox = get('workspace-error');
const signIn = get('workspace-signin');
const account = get('workspace-account');
const api = '/api/season9';
showLeagueBrand();
const portrait = await loadPortraits();
const codeFromLink = new URLSearchParams(location.hash.slice(1)).get('code');
if (codeFromLink) {
  get('workspace-code').value = codeFromLink;
  history.replaceState(null, '', location.pathname);
}

function element(tag, text, className) {
  const item = document.createElement(tag);
  item.textContent = text;
  if (className) item.className = className;
  return item;
}

async function request(path, options) {
  const response = await fetch(api + path, { cache: 'no-store', ...options });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || 'The sign-in service could not respond.'), { status: response.status });
  return data;
}

function post(path, payload = {}) {
  return request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

function showError(error) {
  errorBox.hidden = !error;
  errorBox.textContent = error?.message ?? '';
}

function matchLink(fixture, names) {
  const submitted = fixture.submitted[fixture.side];
  const bothSaved = fixture.completed ? 'Final' : fixture.locked ? 'Locked' : fixture.ready ? 'Ready' : submitted ? 'Card saved' : 'Card needed';
  const ownAction = fixture.locked ? 'View card' : submitted ? 'Edit card' : 'Open card';
  const label = `${names[fixture.awayId]} at ${names[fixture.homeId]}`;
  const item = element('div', '', 'match-row');
  const link = element('a', ownAction, 'button');
  link.href = `/season9/card.html?${new URLSearchParams({ matchId: fixture.id, side: fixture.side })}`;
  const info = element('span', '');
  const time = displayGameTime(fixture.scheduledAt) || 'Time to be set';
  info.append(element('strong', label), element('small', `${fixture.side === 'home' ? 'Home' : 'Away'} · ${time}`));
  const actions = element('div', '', 'workspace-match-actions');
  actions.append(element('span', bothSaved, `match-state ${fixture.ready ? 'ready' : 'pending'}`), link);
  item.append(info, actions);
  return item;
}

async function render() {
  try {
    const { identity } = await request('/account');
    const state = await request('/state');
    account.hidden = false;
    signIn.hidden = true;
    const matches = get('workspace-matches');
    const roster = get('workspace-roster');
    roster.hidden = true;
    if (identity.role === 'commissioner') {
      get('workspace-name').textContent = 'Commissioner';
      get('workspace-role').textContent = 'Set up Season 9, review match cards, and manage results.';
      const link = element('a', 'Open commissioner dashboard', 'button');
      link.href = '/season9/commissioner.html#draft';
      matches.replaceChildren(link);
    } else {
      const names = Object.fromEntries(state.clubs.map(club => [club.id, club.name]));
      const club = state.clubs.find(entry => entry.id === identity.clubId);
      get('workspace-name').textContent = names[identity.clubId];
      get('workspace-role').textContent = 'Your scheduled games and match cards.';
      if (club?.roster.length) {
        const rosterList = element('ul', '', 'manager-roster-list');
        for (const player of club.roster) {
          const row = element('li', '', 'player-name');
          if (portrait) row.append(portrait(player));
          row.append(element('span', player.name));
          rosterList.append(row);
        }
        roster.replaceChildren(element('h3', 'Your roster'), rosterList);
        roster.hidden = false;
      }
      const weeks = new Map();
      for (const fixture of state.fixtures) {
        if (!weeks.has(fixture.week)) weeks.set(fixture.week, []);
        weeks.get(fixture.week).push(fixture);
      }
      matches.replaceChildren(...[...weeks].flatMap(([week, fixtures]) => [
        element('h3', `Week ${week}`, 'workspace-week'), ...fixtures.map(fixture => matchLink(fixture, names)),
      ]));
      if (!state.fixtures.length) matches.append(element('p', 'Games will appear when the commissioner creates the schedule.'));
    }
  } catch (error) {
    account.hidden = true;
    signIn.hidden = false;
    if (error.status !== 401) showError(error);
  }
}

signIn.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault();
  showError();
  try {
    await post('/sign-in', { code: get('workspace-code').value.trim() });
    get('workspace-code').value = '';
    await render();
  } catch (error) {
    showError(error);
  }
});

get('workspace-signout').addEventListener('click', async () => {
  showError();
  try {
    await post('/sign-out');
    await render();
  } catch (error) {
    showError(error);
  }
});

await render();
