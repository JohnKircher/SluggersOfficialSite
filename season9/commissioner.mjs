import { loadPortraits, showLeagueBrand } from './portraits.mjs';
import { displayGameTime, localDateInput } from './schedule-time.mjs';
import { createOfficialDraftBoard, orderedMiiPicks } from './official-draft.mjs';

const byId = (id) => document.getElementById(id);
const api = '/api/season9';
const localRunner = 'http://127.0.0.1:8797/';
const routes = ['draft', 'setup', 'schedule', 'results'];
const phases = {
  queued: 'Queued for the local match runner', claimed: 'Local runner connected',
  boot: 'Dolphin setup', launching: 'Opening Dolphin', setup: 'Automatic setup',
  playing: 'Game in progress', review: 'Results ready for review',
  complete: 'Game recorded', completed: 'Game recorded', held: 'Check the match', stopped: 'Session closed',
};
const battingFields = [
  ['G', 'games'], ['PA', 'pa'], ['AB', 'ab'], ['H', 'hits'], ['2B', 'doubles'],
  ['3B', 'triples'], ['HR', 'homeRuns'], ['R', 'runs'], ['RBI', 'rbi'], ['AVG', 'avg', 3],
  ['OBP', 'obp', 3], ['SLG', 'slg', 3], ['MVP', 'mvps'],
];
const pitchingFields = [
  ['G', 'games'], ['IP', 'innings'], ['BF', 'battersFaced'], ['H', 'hitsAllowed'],
  ['ER', 'earnedRuns'], ['BB', 'walks'], ['K', 'strikeouts'], ['ERA', 'era', 2], ['BAA', 'baa', 3], ['WHIP', 'whip', 2],
];
const careerBattingFields = [
  ['G', 'games'], ['PA', 'pa'], ['H', 'hits'], ['2B', 'doubles'], ['3B', 'triples'], ['HR', 'homeRuns'], ['RBI', 'rbi'],
  ['AVG', 'avg', 3], ['OBP', 'obp', 3], ['SLG', 'slg', 3], ['MVP', 'recordedMvps'],
  ['Arch. AVG', 'archived.avg', 3], ['Arch. OBP', 'archived.obp', 3], ['Arch. SLG', 'archived.slg', 3],
];
const careerPitchingFields = [
  ['IP', 'innings'], ['K', 'strikeouts'], ['ERA', 'era', 2], ['BAA', 'baa', 3],
  ['Arch. ERA', 'archived.era', 2], ['Arch. BAA', 'archived.baa', 3],
];
const gameBattingFields = [
  ['AB', 'At-Bats'], ['H', 'Hits'], ['HR', 'Home Runs'], ['R', 'Runs'], ['RBI', 'RBI'], ['BB', 'Walks'], ['K', 'Strikeouts'],
];
const gamePitchingFields = [
  ['BF', 'Batters Faced'], ['H', 'Hits Allowed'], ['R', 'Runs Allowed'], ['ER', 'Earned Runs'], ['BB', 'Walks'], ['K', 'Strikeouts'],
];

let state;
let snapshot;
let currentRoute = 'draft';
let currentWeek = 1;
let currentMatchId;
let currentResultId;
let sending = false;
let polling = false;
let draftSignature = '';
let configurationSignature = '';
let scheduleSignature = '';
let runnerSignature = '';
let inviteSignature = '';
let loadedResults = false;
let draftBoard;

function node(tag, content, ...children) {
  const element = document.createElement(tag);
  if (content !== null && content !== undefined) element.append(document.createTextNode(String(content)));
  element.append(...children);
  return element;
}

function styled(tag, className, content, ...children) {
  const element = node(tag, content, ...children);
  element.className = className;
  return element;
}

function button(label, className, action, type = 'button') {
  const element = styled('button', className, label);
  element.type = type;
  if (action) element.addEventListener('click', action);
  return element;
}

function link(label, href) {
  const element = styled('a', 'button', label);
  element.href = href;
  return element;
}

function option(value, text) {
  const element = node('option', text);
  element.value = value;
  return element;
}

function select(entries) {
  return node('select', null, ...entries.map(([value, text]) => option(value, text)));
}

function input(type, value = '') {
  const element = node('input');
  element.type = type;
  element.value = value;
  return element;
}

function empty(message) { return styled('p', 'empty-state', message); }
function club(id) { return state.clubs.find((entry) => entry.id === id); }
function named(row) { return row.displayName || row.name || row.playerId || 'Player'; }
function teamName(id) { return club(id)?.name || id; }
function matchup(fixture) { return `${teamName(fixture.awayId)} at ${teamName(fixture.homeId)}`; }
function rosterOf(team) { return team.roster || []; }
function resultFor(id) { return snapshot?.matches?.find((entry) => entry.matchId === id); }
function scheduleInUse() {
  return state.fixtures.some(({ locked, scheduledAt, submissions }) => locked || scheduledAt || Object.keys(submissions || {}).length);
}

function setMessage(id, message = '') {
  const element = byId(id);
  element.textContent = message;
  element.hidden = !message;
}

async function fetchJson(path, init) {
  const response = await fetch(api + path, { cache: 'no-store', ...init });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.ok === false) {
    throw Object.assign(new Error(payload.error || payload.errors?.join(' ') || 'The league request could not be completed.'), { status: response.status });
  }
  return payload;
}

async function perform(action, data = {}, message = '') {
  if (sending) return;
  sending = true;
  byId('main').setAttribute('aria-busy', 'true');
  setMessage('request-error');
  setMessage('request-message');
  try {
    const response = await fetchJson('/actions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...data }),
    });
    applyState(response.state || response);
    if (message) setMessage('request-message', message);
    if (action === 'finalize-setup') location.hash = '#schedule';
    if (action === 'launch') byId('runner-panel').scrollIntoView?.({ block: 'center' });
    return true;
  } catch (error) {
    setMessage('request-error', error.message);
    if (error.status === 409) {
      const newest = await fetchJson('/state').catch(() => null);
      if (newest) applyState(newest.state || newest);
    }
  } finally {
    sending = false;
    byId('main').removeAttribute('aria-busy');
  }
}

function renderSetup() {
  const { clubs, draft } = state;
  const locked = draft.picks.length > 0;
  byId('team-fields').disabled = locked;
  byId('open-draft-setup').disabled = locked;
  if (locked && byId('draft-setup').open) byId('draft-setup').close();
  byId('team-config').replaceChildren(...clubs.map((team) => {
    const name = input('text', team.name);
    name.name = 'name';
    name.required = true;
    name.maxLength = 60;
    const division = select([['east', 'East'], ['west', 'West']]);
    division.name = 'division';
    division.value = team.division;
    const order = input('number', draft.order.indexOf(team.id) + 1);
    order.name = 'position';
    order.min = 1;
    order.max = clubs.length;
    order.required = true;
    const divisionField = node('label', 'Division', division);
    divisionField.hidden = true;
    const row = styled('div', 'team-config-row', null,
      node('label', 'Team name', name), divisionField, node('label', 'Pick order', order));
    row.dataset.club = team.id;
    return row;
  }));
}

function divisionSelections() {
  return [...byId('division-list').querySelectorAll('select')].map(field => ({ id: field.name, division: field.value }));
}

function updateDivisionCount() {
  const east = divisionSelections().filter(({ division }) => division === 'east').length;
  const west = state.clubs.length - east;
  byId('division-count').textContent = `${east} East · ${west} West`;
  byId('finalize-setup').disabled = east !== 4 || west !== 4 || orderedMiiPicks(state).some(({ avatarId }) => !avatarId) || scheduleInUse();
}

function renderPostDraftSetup() {
  if (!state.workspaceSite || !state.setup) return;
  const active = state.draft.complete;
  const { finalized } = state.setup;
  const miis = orderedMiiPicks(state);
  const locks = scheduleInUse();
  byId('setup-waiting').hidden = active;
  byId('mii-panel').hidden = !active || !miis.length;
  byId('division-panel').hidden = !active || miis.some(({ avatarId }) => !avatarId);
  if (!active) return;
  if (miis.length) draftBoard.renderMiiDraft();

  byId('division-list').replaceChildren(...state.clubs.map(team => {
    const division = select([['east', 'East'], ['west', 'West']]);
    division.name = team.id;
    division.value = team.division;
    division.disabled = locks;
    division.addEventListener('change', updateDivisionCount);
    return styled('label', 'setup-control', team.name, division);
  }));
  byId('finalize-setup').textContent = finalized ? 'Update divisions' : 'Create season schedule';
  updateDivisionCount();
}

function statusFor(fixture) {
  if (resultFor(fixture.id) || fixture.result || fixture.completed) return ['Final', 'final'];
  if (fixture.claimed) return ['Runner connected', 'ready'];
  if (fixture.queued) return ['Queued', 'ready'];
  if (fixture.locked) return ['Locked', 'ready'];
  const ready = Number(Boolean(fixture.submissions?.home)) + Number(Boolean(fixture.submissions?.away));
  if (ready === 2) return ['Ready', 'ready'];
  return [`${ready}/2 cards`, 'pending'];
}

function chooseMatch(fixture) {
  currentWeek = fixture.week;
  currentMatchId = fixture.id;
  if (location.hash !== `#schedule/${fixture.id}`) location.hash = `#schedule/${fixture.id}`;
  else renderSchedule();
}

function renderOrderControls(fixture) {
  const controls = styled('div', 'card-buttons');
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Order within this match night');
  const movable = (match) => match && !match.locked && statusFor(match)[0] !== 'Final';
  for (const [direction, offset] of [['earlier', -1], ['later', 1]]) {
    const adjacent = state.fixtures.find((match) => match.week === fixture.week && match.night === fixture.night
      && match.slot === fixture.slot + offset);
    const control = button(`Move ${direction}`, 'secondary', () => (
      perform('move', { matchId: fixture.id, direction }, 'Game order updated.')
    ));
    control.disabled = !movable(fixture) || !movable(adjacent);
    controls.append(control);
  }
  return controls;
}

function renderMatchDetail(fixture) {
  const detail = byId('match-detail');
  detail.replaceChildren();
  if (!fixture) return;
  const [status] = statusFor(fixture);
  detail.append(node('h3', matchup(fixture)), styled('p', 'muted', `Week ${fixture.week} · Night ${fixture.night} · Game ${fixture.slot} · ${status}`));

  const date = input('datetime-local', localDateInput(fixture.scheduledAt));
  const timeButton = button('Save time', 'secondary', null, 'submit');
  date.disabled = timeButton.disabled = fixture.locked || status === 'Final';
  const dateForm = styled('form', 'date-form', null, node('label', 'Game date and time (your local time)', date), timeButton);
  dateForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const scheduledAt = date.value ? new Date(date.value).toISOString() : null;
    return perform('reschedule', { matchId: fixture.id, scheduledAt }, 'Game time updated.');
  });
  detail.append(dateForm, renderOrderControls(fixture));

  const cards = styled('div', 'card-buttons');
  for (const side of ['away', 'home']) {
    const submitted = Boolean(fixture.submissions?.[side]);
    if (submitted) cards.append(link(`View ${side} card`,
      `/season9/card.html?${new URLSearchParams({ matchId: fixture.id, side })}`));
  }
  detail.append(cards);
  if (fixture.submissions?.away || fixture.submissions?.home) {
    const pitching = styled('details', 'result-game', null, node('summary', 'Submitted pitching orders'));
    const orders = styled('div', 'result-game-body value-columns');
    for (const side of ['away', 'home']) {
      const submission = fixture.submissions[side];
      if (!submission?.pitchingOrder) continue;
      const starter = submission.lineup.find((person) => person.position === 'P')?.id;
      const clubEntry = club(fixture[`${side}Id`]);
      const players = new Map(rosterOf(clubEntry).map((person) => [person.id, person.name]));
      const order = [starter, ...submission.pitchingOrder.filter((id) => id !== starter)].filter(Boolean);
      orders.append(node('div', null, node('h3', clubEntry.name), node('ol', null,
        ...order.map((id, index) => node('li', `${players.get(id) || id}${index ? '' : ' (starter)'}`)))));
    }
    pitching.append(orders);
    detail.append(pitching);
  }
  if (status === 'Final') {
    detail.append(link('View box score', `#results/${fixture.id}`));
    return;
  }
  if (fixture.locked || status === 'Queued' || status === 'Runner connected') {
    detail.append(empty(status === 'Runner connected' ? 'The local runner has claimed this match.' : 'Both cards are locked. Start the match from the local runner.'),
      runnerLink());
    if (fixture.queued && !fixture.claimed) detail.append(button('Remove from queue', 'secondary', () =>
      perform('cancel-launch', { matchId: fixture.id }, 'Match removed from the runner queue.')));
    return;
  }
  const launch = button('Queue for runner', 'primary', () =>
    perform('launch', { matchId: fixture.id }, 'Both cards are locked. Ready on the local match runner.'));
  launch.disabled = status !== 'Ready';
  detail.append(launch);
  if (status !== 'Ready') detail.append(empty('Both managers need to submit their cards first.'));
}

function renderSchedule() {
  const { fixtures } = state;
  const weeks = [...new Set(fixtures.map(({ week }) => week))].sort((left, right) => left - right);
  const matchesInWeek = (week) => fixtures.filter((match) => match.week === week)
    .sort((a, b) => a.night - b.night || a.slot - b.slot);
  if (weeks.length && !weeks.includes(currentWeek)) currentWeek = weeks[0];
  const ready = fixtures.filter((match) => statusFor(match)[0] === 'Ready').length;
  const waiting = state.workspaceSite ? 'Finish the draft, Mii assignments, and divisions to create the schedule.' : 'The schedule appears when the draft finishes.';
  byId('schedule-progress').textContent = fixtures.length ? `${fixtures.length} games · ${ready} ready to play` : waiting;
  byId('weeks').replaceChildren(...weeks.map((week) => {
    const tab = button(`Week ${week}`, 'secondary', () => {
      currentWeek = week;
      const [first] = matchesInWeek(week);
      if (first) chooseMatch(first);
    });
    tab.setAttribute('aria-pressed', String(week === currentWeek));
    return tab;
  }));

  const active = matchesInWeek(currentWeek);
  const selected = active.find((match) => match.id === currentMatchId) || active[0];
  currentMatchId = selected?.id;
  const list = byId('match-list');
  list.replaceChildren();
  if (!active.length && state.workspaceSite) list.append(link(state.draft.complete ? 'Open Miis and divisions' : 'Open the draft', state.draft.complete ? '#setup' : '#draft'));
  else if (!active.length) list.append(empty('Complete a draft to create the fixture list.'));
  let night;
  for (const fixture of active) {
    if (night !== fixture.night) list.append(styled('p', 'match-night', `Night ${fixture.night}`));
    night = fixture.night;
    const [stage, style] = statusFor(fixture);
    const item = button(null, 'match-row', () => chooseMatch(fixture));
    item.setAttribute('aria-pressed', String(fixture.id === selected?.id));
    item.append(node('span', null, node('strong', matchup(fixture)), node('small', `Game ${fixture.slot} · ${displayGameTime(fixture.scheduledAt) || 'Time to be set'}`)),
      styled('span', `match-state ${style}`, stage));
    list.append(item);
  }
  renderMatchDetail(selected);
}

function runnerLink() {
  const local = link('Open local runner on this PC', localRunner);
  local.target = '_blank';
  local.rel = 'noopener noreferrer';
  return local;
}

function renderRunner() {
  const panel = byId('runner-panel');
  const status = byId('runner-match');
  panel.replaceChildren();
  const runner = state.runner;
  panel.append(node('p', 'On the Dolphin PC, double-click Sluggers Match Runner on the desktop before opening the local runner. The link reconnects to a running app.'), runnerLink());
  if (!runner) {
    status.textContent = '';
    return;
  }
  const fixture = state.fixtures.find(({ id }) => id === runner.matchId);
  status.textContent = fixture ? matchup(fixture) : runner.matchId || '';
  panel.prepend(node('b', phases[runner.phase] || runner.phase || 'Preparing match'));
  if (runner.message) panel.append(node('p', runner.message));
  if (runner.matchId && resultFor(runner.matchId)) panel.append(link('View box score', `#results/${runner.matchId}`));
}

function metric(value, digits) {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'number' && digits !== undefined) return value.toFixed(digits);
  return String(value);
}

function statValue(row, field) {
  if (field === 'recordedMvps') return row.recordedMvps ?? row.mvps;
  if (field.startsWith('archived.')) return row.archived?.[field.slice(9)];
  return row[field];
}

function table(title, columns, rows) {
  const starts = node('tr', null, ...columns.map((column) => {
    const th = node('th', column);
    th.scope = 'col';
    return th;
  }));
  const body = node('tbody', null, ...rows.map((row) => node('tr', null, ...row.map((value, index) => {
    const cell = node(index ? 'td' : 'th', metric(value));
    if (!index) cell.scope = 'row';
    return cell;
  }))));
  const wrap = styled('div', 'table-wrap', null, node('table', null, node('caption', title), node('thead', null, starts), body));
  wrap.tabIndex = 0;
  wrap.setAttribute('role', 'region');
  wrap.setAttribute('aria-label', title);
  return wrap;
}

function alignTeams(match) {
  return ['away', 'home'].map((side) => match.teams.find((team) => team.side === side)).filter(Boolean);
}

function gameScore(match) {
  return alignTeams(match).map((team) => `${named(team)} ${metric(team.score)}`).join(' · ');
}

function buildGameTables(match) {
  const teams = alignTeams(match);
  const result = [];
  const innings = Math.max(0, ...teams.map((team) => team.inningRuns?.length || 0));
  if (innings) result.push(table('Runs by inning', ['Team', ...Array.from({ length: innings }, (_, i) => i + 1), 'Final'],
    teams.map((team) => [named(team), ...Array.from({ length: innings }, (_, i) => team.inningRuns?.[i]), team.score])));
  for (const team of teams) {
    if (team.batting?.length) result.push(table(`${named(team)} batting`, ['Player', ...gameBattingFields.map(([label]) => label)],
      team.batting.map((person) => [named(person), ...gameBattingFields.map(([, field]) => person.counts?.[field])])));
    if (team.pitching?.length) result.push(table(`${named(team)} pitching`, ['Player', 'IP', ...gamePitchingFields.map(([label]) => label)],
      team.pitching.map((person) => [named(person), person.outs === undefined ? null : `${Math.floor(person.outs / 3)}.${person.outs % 3}`,
        ...gamePitchingFields.map(([, field]) => person.counts?.[field])])));
  }
  return result;
}

function renderResults() {
  const root = byId('results');
  root.replaceChildren();
  byId('player-totals').hidden = !snapshot?.seasonStats;
  if (!snapshot) {
    root.append(styled('section', 'panel', null, node('h2', 'Verified results'), empty('Loading results…')));
    return;
  }

  const standings = snapshot.standings || [];
  const section = styled('section', 'panel', null, node('h2', 'Match results'),
    node('p', 'Record the MVP or correct RBI on the Dolphin PC. Verified updates appear here.'), runnerLink());
  const matches = snapshot.matches || [];
  if (!matches.length) section.append(empty('Completed games appear here after the tracker verifies them.'));
  else {
    const selectedId = currentResultId || matches[0].matchId;
    for (const match of matches) {
      const result = styled('details', 'result-game', null, node('summary', gameScore(match)));
      result.open = selectedId === match.matchId;
      const body = styled('div', 'result-game-body');
      body.append(node('p', match.mvp ? `MVP · ${match.mvp.name}` : 'MVP pending'), ...buildGameTables(match));
      result.addEventListener('toggle', () => { if (result.open) currentResultId = match.matchId; });
      section.append(node('div', null, result));
      result.append(body);
    }
  }
  root.append(section);
  if (standings.length) root.append(styled('section', 'panel', null, table('Season 9 standings', ['Team', 'W', 'L', 'RS', 'RA', 'Diff'],
    standings.map((team) => [named(team), team.wins, team.losses, team.runsFor, team.runsAgainst, team.runDiff]))));
  const leaders = [...(snapshot.leaders?.batting || []), ...(snapshot.leaders?.pitching || [])];
  if (leaders.length) root.append(styled('section', 'panel', null, table('Stat leaders', ['Category', 'Player', 'Value'],
    leaders.map(({ label, value, ...player }) => [label, named(player), metric(value, label === 'ERA' ? 2 : label === 'Batting average' ? 3 : undefined)]))));
  renderPlayerStats();
}

function renderPlayerStats() {
  if (!snapshot) return;
  const career = byId('stats-scope').value === 'allTimeStats';
  const group = byId('stats-type').value;
  const query = byId('stats-filter').value.trim().toLowerCase();
  const groupData = snapshot[career ? 'allTimeStats' : 'seasonStats'];
  const rows = (groupData?.[group] || []).filter((player) => named(player).toLowerCase().includes(query));
  setMessage('stats-note', career ? groupData?.note : '');
  const fields = group === 'batting' ? (career ? careerBattingFields : battingFields) : (career ? careerPitchingFields : pitchingFields);
  byId('stats-table').replaceChildren(rows.length ? table(group === 'batting' ? 'Batting totals' : 'Pitching totals',
    ['Player', ...fields.map(([label]) => label)], rows.map((player) => [named(player), ...fields.map(([, key, digits]) => {
      const value = statValue(player, key);
      const formatted = metric(value, digits);
      return career && value != null && player[`${key}Estimated`] ? `≈${formatted}` : formatted;
    })])) :
    empty(query ? 'No players match your search.' : 'No stats for this view yet.'));
}

async function refreshResults() {
  try {
    snapshot = await fetchJson('/results');
    loadedResults = true;
    if (currentRoute === 'results') renderResults();
    if (currentRoute === 'schedule' && state) {
      renderSchedule();
      renderRunner();
    }
  } catch (error) {
    if (currentRoute === 'results') setMessage('request-error', error.message);
  }
}

function applyState(next) {
  const previousRunner = state?.runner;
  state = next;
  const { draft, clubs, fixtures, runner } = state;
  document.querySelector('[data-route="setup"]').hidden = !state.workspaceSite;
  byId('manager-invites').hidden = false;
  const inviteKey = JSON.stringify(clubs.map(({ id, name }) => [id, name]));
  if (inviteKey !== inviteSignature) {
    inviteSignature = inviteKey;
    renderInvites(clubs);
  }
  byId('season-progress').textContent = !draft.complete ? `${clubs.length} teams · ${draft.picks.length} draft picks made`
    : state.workspaceSite && !state.setup?.finalized ? `${clubs.length} drafted teams · Mii and division setup pending`
    : `${clubs.length} drafted teams · ${fixtures.length} regular-season games`;
  const configurationKey = JSON.stringify([draft.order, Boolean(draft.picks.length), clubs.map(({ id, name, division }) => [id, name, division])]);
  if (configurationKey !== configurationSignature) {
    configurationSignature = configurationKey;
    renderSetup();
  }
  const draftKey = JSON.stringify([draft, clubs, state.setup, state.miiInventoryError]);
  if (draftKey !== draftSignature) {
    draftSignature = draftKey;
    draftBoard.renderDraft();
    renderPostDraftSetup();
  }
  const scheduleKey = JSON.stringify([fixtures, draft.complete, runner?.matchId, runner?.phase]);
  if (scheduleKey !== scheduleSignature) {
    scheduleSignature = scheduleKey;
    byId('undo-pick').disabled = !draft.picks.length || Boolean(state.setup?.finalized) || scheduleInUse();
    if (currentRoute === 'setup') renderPostDraftSetup();
    if (currentRoute === 'schedule') renderSchedule();
  }
  const runnerKey = JSON.stringify(runner);
  if (runnerKey !== runnerSignature) {
    runnerSignature = runnerKey;
    renderRunner();
  }
  if (runner?.phase !== previousRunner?.phase && ['complete', 'review'].includes(runner?.phase)) refreshResults();
}

function route() {
  if (!state) return;
  const [target, id] = (location.hash.slice(1) || 'draft').split('/');
  currentRoute = routes.includes(target) && (target !== 'setup' || state?.workspaceSite) ? target : 'draft';
  byId('commissioner-heading').hidden = currentRoute === 'draft';
  for (const name of routes) byId(`view-${name}`).hidden = name !== currentRoute;
  for (const navigation of document.querySelectorAll('[data-route]')) {
    if (navigation.dataset.route === currentRoute) navigation.setAttribute('aria-current', 'page');
    else navigation.removeAttribute('aria-current');
  }
  if (currentRoute === 'schedule' && state) {
    const requested = id && state.fixtures.find((fixture) => fixture.id === id);
    if (requested) {
      currentWeek = requested.week;
      currentMatchId = requested.id;
    }
    renderSchedule();
    renderRunner();
    if (!loadedResults) refreshResults();
  }
  if (currentRoute === 'setup') renderPostDraftSetup();
  if (currentRoute === 'results') {
    currentResultId = id || currentResultId;
    renderResults();
    refreshResults();
  }
}

function renderInvites(clubs) {
  byId('invite-list').replaceChildren(...clubs.map(({ id, name }) => {
    const result = styled('div', 'invite-row');
    const generate = button('Generate sign-in link', 'secondary', async () => {
      generate.disabled = true;
      setMessage('request-error');
      try {
        const { invites } = await fetchJson('/invites', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clubId: id }),
        });
        const invite = invites.find(entry => entry.identity.clubId === id);
        if (!invite?.code) throw new Error('No sign-in code was returned.');
        const url = new URL('/season9/', location.origin);
        url.hash = new URLSearchParams({ code: invite.code });
        const field = input('text', url.href);
        field.readOnly = true;
        field.setAttribute('aria-label', `Sign-in link for ${name}`);
        const copy = button('Copy link', 'secondary', async () => {
          try {
            await navigator.clipboard.writeText(field.value);
            setMessage('request-message', `Sign-in link copied for ${name}.`);
          } catch {
            field.focus({ preventScroll: true });
            field.select();
          }
        });
        result.replaceChildren(field, copy);
      } catch (error) {
        setMessage('request-error', error.message);
      } finally {
        generate.disabled = false;
      }
    });
    return styled('div', 'setup-control', null, node('strong', name), generate, result);
  }));
}

byId('open-draft-setup').addEventListener('click', () => {
  setMessage('draft-setup-error');
  byId('draft-setup').showModal();
});
byId('close-draft-setup').addEventListener('click', () => byId('draft-setup').close());
byId('configure-form').addEventListener('submit', async event => {
  event.preventDefault();
  const settings = [...byId('team-config').children].map((row) => ({
    id: row.dataset.club,
    name: row.querySelector('[name=name]').value.trim(),
    division: row.querySelector('[name=division]').value,
    position: Number(row.querySelector('[name=position]').value),
  }));
  if (settings.some(({ name }) => !name) || new Set(settings.map(({ position }) => position)).size !== settings.length) {
    setMessage('draft-setup-error', 'Enter team names and use each draft position once.');
    return;
  }
  const saved = await perform('configure', { clubs: settings.map(({ id, name, division }) => ({ id, name, division })),
    order: settings.slice().sort((a, b) => a.position - b.position).map(({ id }) => id) }, 'Draft order saved.');
  if (saved) byId('draft-setup').close();
  else setMessage('draft-setup-error', byId('request-error').textContent);
});
byId('division-form').addEventListener('submit', (event) => {
  event.preventDefault();
  return perform('finalize-setup', { clubs: divisionSelections() }, 'Divisions saved. The schedule is ready.');
});
byId('reload-miis').addEventListener('click', () => perform('refresh-miis', {}, 'The local runner will refresh the File 1 avatar list when connected.'));
byId('undo-pick').addEventListener('click', () => perform('undo', { expectedPick: state.draft.picks.length }, 'Last pick removed.'));
byId('stats-scope').addEventListener('change', renderPlayerStats);
byId('stats-type').addEventListener('change', renderPlayerStats);
byId('stats-filter').addEventListener('input', renderPlayerStats);
window.addEventListener('hashchange', route);

showLeagueBrand();
try {
  const { identity } = await fetchJson('/account');
  if (identity?.role !== 'commissioner') throw new Error('Sign in with a commissioner account to open this dashboard.');
  const initial = await fetchJson('/state');
  const firstState = initial.state || initial;
  const chemistryData = fetch('/data/chemistry.json').then(response => response.ok ? response.json() : null).catch(() => null);
  const [portrait, chemistry] = await Promise.all([loadPortraits(), chemistryData]);
  draftBoard = createOfficialDraftBoard({ chemistry, getState: () => state, perform, portrait });
  applyState(firstState);
  document.querySelector('.view-nav').hidden = false;
  route();
} catch (error) {
  byId('season-progress').textContent = 'The commissioner workspace could not open.';
  if (error.status === 401 || error.status === 403) byId('season-progress').append(' ', link('Sign in', '/season9/'));
  setMessage('request-error', error.message);
}

window.setInterval(async () => {
  if (!state || polling || sending) return;
  polling = true;
  try {
    const newest = await fetchJson('/state');
    if (!sending) applyState(newest.state || newest);
  } catch {
    // Keep the last successful state during a connection interruption.
  } finally {
    polling = false;
  }
}, 7000);
