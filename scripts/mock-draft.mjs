import { MAX_MIIS_PER_TEAM } from './season9-rules.mjs';

export const ROSTER_SIZE = 9;
const TEAM_LIMIT = 8;
const TEAM_NAME_LIMIT = 28;
const DEFAULT_TEAMS = ['BenR', 'BenT', 'Carby', 'Tom', 'HarryKirch', 'Jmo', 'Kircher', 'Julian'];
const STORAGE_KEY = 'sluggers_mock_draft_v3';
const LEGACY_KEY = 'sluggers_mock_draft_v2';

export function createMockDraft(teams = DEFAULT_TEAMS, snake = true) {
  return { teams: [...teams], snake, picks: [] };
}

function validTeamNames(teams) {
  if (!Array.isArray(teams) || teams.length !== TEAM_LIMIT) return false;
  if (!teams.every(name => typeof name === 'string' && name === name.trim()
    && name.length > 0 && name.length <= TEAM_NAME_LIMIT)) return false;
  return new Set(teams.map(name => name.toLowerCase())).size === TEAM_LIMIT;
}

export function mockRosters(draft) {
  const rosters = draft.teams.map(() => []);
  draft.picks.forEach(({ player, team }) => rosters[team].push(player));
  return rosters;
}

export function nextMockTurn(draft, rosters = mockRosters(draft)) {
  const order = draft.teams.map((_, index) => index);
  for (let round = 1; round <= ROSTER_SIZE; round += 1) {
    const firstTeamWithSpace = order.find(team => rosters[team].length < round);
    if (firstTeamWithSpace !== undefined) return { team: firstTeamWithSpace, round };
    if (draft.snake) order.reverse();
  }
  return null;
}

export function addMockPick(draft, player, playerPool) {
  const rosters = mockRosters(draft);
  const turn = nextMockTurn(draft, rosters);
  if (!turn || !playerPool.has(player) || draft.picks.some(pick => pick.player === player)) return null;
  if (isMii(player) && reachedMiiLimit(rosters[turn.team])) return null;
  const pick = { team: turn.team, player };
  draft.picks.push(pick);
  return pick;
}

export function restoreMockDraft(saved, legacy, playerPool) {
  const legacyTeams = validTeamNames(legacy?.order) ? legacy.order : legacy?.teams;
  if (!saved && validTeamNames(legacyTeams) && legacy?.teamRosters) {
    const teams = legacyTeams;
    const unverifiedRosters = teams.map(name => {
      const roster = Object.hasOwn(legacy.teamRosters, name) ? legacy.teamRosters[name] : null;
      return Array.isArray(roster) ? roster : [];
    });
    const order = teams.map((_, index) => index);
    const picks = [];
    for (let round = 0; round < ROSTER_SIZE; round += 1) {
      order.forEach(team => {
        const player = unverifiedRosters[team][round];
        if (player !== undefined) picks.push({ team, player });
      });
      if (legacy.keepSnake !== false) order.reverse();
    }
    saved = { teams, snake: legacy.keepSnake !== false, picks };
  }
  if (!validTeamNames(saved?.teams)) return createMockDraft();

  const draft = createMockDraft(saved.teams, saved.snake !== false);
  const rosterSizes = draft.teams.map(() => 0);
  const selected = new Set();
  for (const pick of Array.isArray(saved.picks) ? saved.picks : []) {
    const { team, player } = pick ?? {};
    if (!Number.isInteger(team) || team < 0 || team >= TEAM_LIMIT
      || rosterSizes[team] >= ROSTER_SIZE || !playerPool.has(player) || selected.has(player)) continue;
    rosterSizes[team] += 1;
    selected.add(player);
    draft.picks.push({ team, player });
  }
  return draft;
}

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

const portraitKey = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const isMii = name => /\bMii\b/i.test(name);
const reachedMiiLimit = roster => roster.filter(isMii).length >= MAX_MIIS_PER_TEAM;

export function chemistryWithRoster(chemistry, player, roster) {
  const good = [];
  const bad = [];
  roster.filter(teammate => teammate !== player).forEach(teammate => {
    if (chemistry[player]?.likes?.includes(teammate) || chemistry[teammate]?.likes?.includes(player)) {
      good.push(teammate);
    }
    if (chemistry[player]?.hates?.includes(teammate) || chemistry[teammate]?.hates?.includes(player)) {
      bad.push(teammate);
    }
  });
  return { good, bad };
}

async function readData(file) {
  const response = await fetch(new URL(`../data/${file}.json`, import.meta.url));
  if (!response.ok) throw new Error(`Could not load ${file} (${response.status}).`);
  return response.json();
}

async function initMockDraft() {
  const byId = id => document.getElementById(id);
  const status = byId('mockLoad');
  const storageStatus = byId('mockStorage');
  const teams = byId('mockTeams');
  const board = byId('mockPlayers');
  const undo = byId('mockUndo');
  const setup = byId('mockSetup');
  const search = byId('mockSearch');
  const chemistryFilter = byId('mockChemistry');
  const dialog = byId('mockSetupDialog');
  const setupForm = byId('mockSetupForm');

  let names, chemistry, art;
  try {
    [names, chemistry, art] = await Promise.all([
      readData('players'), readData('chemistry'), readData('character-art')
    ]);
    if (!Array.isArray(names) || new Set(names).size < TEAM_LIMIT * ROSTER_SIZE) {
      throw new Error('The player pool is incomplete.');
    }
  } catch (error) {
    status.textContent = 'The draft board could not load. Reload the page to try again.';
    console.error(error);
    return;
  }
  const playerPool = new Set(names);
  const load = (key) => {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch {
      return null;
    }
  };
  let draft = restoreMockDraft(load(STORAGE_KEY), load(LEGACY_KEY), playerPool);
  let viewedTeam = nextMockTurn(draft)?.team ?? 0;

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
      storageStatus.hidden = true;
    } catch {
      storageStatus.textContent = 'This browser could not save your mock. Your picks will stay here until you close or reload this page.';
      storageStatus.hidden = false;
    }
  }

  function portrait(name) {
    const path = art[portraitKey(name)] || `/assets/draftimages/${encodeURIComponent(name)}.PNG`;
    return `<img src="${escapeHtml(path)}" alt="" width="96" height="96" loading="lazy" decoding="async">`;
  }

  function chemistryRows({ good, bad }) {
    if (!good.length && !bad.length) return '';

    const relationshipGroup = (label, type, players) => players.length ? `
      <div class="mock-chem-group mock-chem-${type}">
        <p>${label}</p>
        <ul>
          ${players.map(player => `<li>${portrait(player)}<span>${escapeHtml(player)}</span></li>`).join('')}
        </ul>
      </div>
    ` : '';

    return `<div class="mock-chem-links">
      ${relationshipGroup('Good chemistry', 'good', good)}
      ${relationshipGroup('Hate links', 'bad', bad)}
    </div>`;
  }

  function renderBoard(turn, rosters) {
    if (!turn) {
      byId('mockAvailable').textContent = `${playerPool.size - draft.picks.length} players left unpicked`;
      byId('mockBoardNote').textContent = 'Select a team above to review its picks.';
      board.innerHTML = '';
      return;
    }
    const selected = new Set(draft.picks.map(({ player }) => player));
    const term = search.value.trim().toLowerCase();
    const filter = chemistryFilter.value;
    const needsBuiltIn = reachedMiiLimit(rosters[turn.team]);
    const available = [...playerPool].filter(player => !selected.has(player) && !(needsBuiltIn && isMii(player)));
    const options = available
      .filter(player => player.toLowerCase().includes(term))
      .map(player => ({ player, links: chemistryWithRoster(chemistry, player, rosters[turn.team]) }))
      .filter(({ links }) => filter === 'all' || links[filter].length > 0)
      .sort((a, b) => (b.links.good.length - b.links.bad.length) - (a.links.good.length - a.links.bad.length)
        || a.player.localeCompare(b.player));

    byId('mockAvailable').textContent = `${options.length} of ${available.length} available players`;
    byId('mockBoardNote').textContent = needsBuiltIn
      ? `${draft.teams[turn.team]} already has ${MAX_MIIS_PER_TEAM} Miis. Choose any built-in character.`
      : rosters[turn.team].length ? `Chemistry is based on ${draft.teams[turn.team]}’s current roster.`
        : `Choose a player for ${draft.teams[turn.team]}.`;
    board.innerHTML = options.map(({ player, links }, index) => `
      <article class="mock-player-card" aria-labelledby="mockCandidate${index}">
        <button class="mock-player" type="button" data-player="${escapeHtml(player)}" aria-label="${escapeHtml('Draft ' + player + ' for ' + draft.teams[turn.team])}">
          <span class="mock-player-art">${portrait(player)}</span>
          <span class="mock-player-caption"><span id="mockCandidate${index}">${escapeHtml(player)}</span><span class="mock-add" aria-hidden="true">+</span></span>
        </button>
        ${chemistryRows(links)}
      </article>
    `).join('') || '<p class="mock-empty">No available players match these filters.</p>';
  }

  function render() {
    const rosters = mockRosters(draft);
    const turn = nextMockTurn(draft, rosters);
    const roster = rosters[viewedTeam];
    const maximum = draft.teams.length * ROSTER_SIZE;
    byId('mockRound').textContent = turn ? `Round ${turn.round} of ${ROSTER_SIZE}` : `${ROSTER_SIZE} rounds finished`;
    byId('mockOnClock').textContent = turn ? `${draft.teams[turn.team]} is on the clock` : 'Draft complete';
    byId('mockNext').textContent = turn
      ? `Pick ${draft.picks.length + 1} of ${maximum} · ${draft.snake ? 'Snake' : 'Straight'} order`
      : `All ${draft.teams.length} teams have ${ROSTER_SIZE} players.`;
    byId('mockProgressText').textContent = `${draft.picks.length} / ${maximum} picks made`;
    byId('mockProgress').max = maximum;
    byId('mockProgress').value = draft.picks.length;
    undo.disabled = draft.picks.length === 0;
    search.disabled = chemistryFilter.disabled = !turn;
    teams.innerHTML = draft.teams.map((name, index) => `
      <button class="mock-team${turn?.team === index ? ' mock-on-clock' : ''}" type="button" data-team="${index}" aria-pressed="${viewedTeam === index}">
        <span class="mock-team-order">${index + 1}</span>
        <span class="mock-team-name">${escapeHtml(name)}</span>
        <span class="mock-team-count">${rosters[index].length}/${ROSTER_SIZE}</span>
      </button>
    `).join('');
    byId('mockRosterTitle').textContent = `${draft.teams[viewedTeam]} roster`;
    byId('mockRosterCount').textContent = `${roster.length}/${ROSTER_SIZE}`;
    byId('mockRoster').innerHTML = Array.from({ length: ROSTER_SIZE }, (_, index) => {
      const player = roster[index];
      return player ? `<li>
        <div class="mock-roster-player">${portrait(player)}<span>${escapeHtml(player)}</span></div>
        ${chemistryRows(chemistryWithRoster(chemistry, player, roster))}
      </li>`
        : '<li class="mock-unfilled">Open roster spot</li>';
    }).join('');
    const miiPicks = draft.picks.flatMap(({ team, player }, index) => {
      if (!isMii(player)) return [];
      return `<li>${portrait(player)}<div><strong>${escapeHtml(player)}</strong><span>${escapeHtml(draft.teams[team])} · Pick ${index + 1}</span></div></li>`;
    });
    byId('mockMiiCount').textContent = miiPicks.length;
    byId('mockMiiEmpty').hidden = miiPicks.length > 0;
    byId('mockMiis').innerHTML = miiPicks.join('');
    renderBoard(turn, rosters);
  }

  function filterBoard() {
    const rosters = mockRosters(draft);
    renderBoard(nextMockTurn(draft, rosters), rosters);
  }

  function announce(message) {
    byId('mockAnnounce').textContent = message;
  }

  teams.addEventListener('click', event => {
    const button = event.target.closest('button[data-team]');
    if (!button) return;
    viewedTeam = Number(button.dataset.team);
    render();
    teams.children[viewedTeam].focus({ preventScroll: true });
  });
  board.addEventListener('click', event => {
    const button = event.target.closest('button[data-player]');
    if (!button) return;
    const previousIndex = [...board.querySelectorAll('button[data-player]')].indexOf(button);
    const pick = addMockPick(draft, button.dataset.player, playerPool);
    if (!pick) return;
    const next = nextMockTurn(draft);
    viewedTeam = next?.team ?? pick.team;
    save();
    render();
    announce(`${pick.player} drafted by ${draft.teams[pick.team]}. ${next ? draft.teams[next.team] + ' is on the clock.' : 'Draft complete.'}`);
    if (event.detail === 0) {
      const updated = board.querySelectorAll('button[data-player]');
      const focus = updated[Math.min(previousIndex, updated.length - 1)] ?? byId('mockOnClock');
      focus.focus({ preventScroll: true });
    }
  });
  undo.addEventListener('click', () => {
    const pick = draft.picks.pop();
    if (!pick) return;
    viewedTeam = nextMockTurn(draft)?.team ?? 0;
    save();
    render();
    announce(`${pick.player} returned to the draft board.`);
  });
  search.addEventListener('input', filterBoard);
  chemistryFilter.addEventListener('change', filterBoard);
  setup.addEventListener('click', () => {
    byId('mockSetupTeams').innerHTML = draft.teams.map((name, index) => `
      <label for="mockTeam${index}">Team ${index + 1}
        <input id="mockTeam${index}" maxlength="${TEAM_NAME_LIMIT}" value="${escapeHtml(name)}" required>
      </label>
    `).join('');
    byId('mockOrder').value = draft.snake ? 'snake' : 'straight';
    byId('mockRestartWarning').hidden = draft.picks.length === 0;
    dialog.showModal();
  });
  byId('mockCancel').addEventListener('click', () => dialog.close());
  setupForm.addEventListener('input', () => {
    byId('mockTeam0').setCustomValidity('');
  });
  setupForm.addEventListener('submit', event => {
    event.preventDefault();
    const teamNames = draft.teams.map((_, index) => byId(`mockTeam${index}`).value.trim());
    if (!validTeamNames(teamNames)) {
      byId('mockTeam0').setCustomValidity('Enter eight different team names.');
      setupForm.reportValidity();
      return;
    }
    draft = createMockDraft(teamNames, byId('mockOrder').value === 'snake');
    viewedTeam = 0;
    search.value = '';
    chemistryFilter.value = 'all';
    save();
    render();
    dialog.close();
    announce(`New mock started. ${draft.teams[0]} is on the clock.`);
  });

  render();
  save();
  setup.disabled = false;
  status.hidden = true;
  byId('mockWorkspace').hidden = false;
}

if (typeof document !== 'undefined' && document.getElementById('mockWorkspace')) void initMockDraft();
