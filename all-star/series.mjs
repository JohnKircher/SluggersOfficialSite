import { POSITIONS, STAT_RULES, CLASSES, TRAJECTORIES } from '/scripts/season9-rules.mjs';
import { closePortraitPicker, enhancePortraitSelect } from '/season9/portraits.mjs';
import { loadChemistry, rosterLinks, miiSuggestion, renderFieldLinks, renderBattingLinks } from '/scripts/lineup-chemistry.mjs';
import { miiChemistry } from './mii-chemistry.mjs';
import { renderDiscordDraft } from './discord-panel.mjs';

const api = '/api/all-star';
const localRunner = 'http://127.0.0.1:8797/';
const byId = id => document.getElementById(id);
const descriptions = {
  'pending-draft': 'Draft pending', upcoming: 'Setup needed', ready: 'Lineups ready',
  queued: 'Queued', running: 'Runner connected', final: 'Final', 'not-needed': 'Series clinched',
};
const positions = ['Pitcher', 'Catcher', 'First base', 'Second base', 'Third base', 'Shortstop', 'Left field', 'Center field', 'Right field'];
const totals = {
  batting: [['G', 'games'], ['PA', 'pa'], ['AB', 'ab'], ['H', 'hits'], ['HR', 'homeRuns'], ['R', 'runs'], ['RBI', 'rbi'], ['AVG', 'avg', 3], ['OBP', 'obp', 3], ['SLG', 'slg', 3]],
  pitching: [['G', 'games'], ['IP', 'innings'], ['BF', 'battersFaced'], ['H', 'hitsAllowed'], ['ER', 'earnedRuns'], ['BB', 'walks'], ['SO', 'strikeouts'], ['ERA', 'era', 2], ['BAA', 'baa', 3], ['WHIP', 'whip', 2]],
};
const boxColumns = {
  batting: [['PA', 'Plate Appearances'], ['AB', 'At-Bats'], ['H', 'Hits'], ['2B', 'Doubles'], ['3B', 'Triples'], ['HR', 'Home Runs'], ['R', 'Runs'], ['RBI', 'RBI'], ['BB', 'Walks'], ['SO', 'Strikeouts']],
  pitching: [['BF', 'Batters Faced'], ['H', 'Hits Allowed'], ['R', 'Runs Allowed'], ['ER', 'Earned Runs'], ['BB', 'Walks'], ['SO', 'Strikeouts']],
};

let state;
let commissioner = false;
let selectedGame;
let selectedSide = 'away';
let statsMode = 'batting';
let polling = false;
let busy = false;
let dirty = false;
let signature = '';
let changeVersion = 0;
let fit = 'all';
const chemistry = await loadChemistry();
const miiDraftEdits = new Map();

function el(tag, css, ...children) {
  const node = document.createElement(tag);
  if (css) node.className = css;
  node.append(...children.filter(child => child !== null && child !== undefined));
  return node;
}

function button(text, action, css = '') {
  const node = el('button', css, text);
  node.type = 'button';
  if (action) node.addEventListener('click', action);
  return node;
}

function select(options, value, label) {
  const node = el('select', '');
  node.setAttribute('aria-label', label);
  for (const [id, name] of options) {
    const option = el('option', '', name);
    option.value = id;
    node.append(option);
  }
  if (value != null) node.value = value;
  return node;
}

const label = (title, input) => el('label', '', el('span', '', title), input);
const nameOf = row => row.displayName ?? row.name ?? row.playerId ?? 'Player';
const team = id => state.teams.find(row => row.id === id);
const player = id => state.pool.find(row => row.id === id);
const playerId = row => typeof row === 'string' ? row : row?.id ?? row?.playerId;
const format = (value, digits) => value == null ? '—' : digits === undefined ? String(value) : Number(value).toFixed(digits);
const innings = row => Number.isInteger(row.outs) ? `${Math.floor(row.outs / 3)}.${row.outs % 3}` : format(row.innings);

function portrait(row) {
  if (!row) return null;
  const display = nameOf(row);
  const art = player(row.id ?? row.playerId)?.art ?? row.art;
  const face = el('span', 'player-face', display[0] ?? '?');
  face.setAttribute('aria-hidden', 'true');
  if (typeof art === 'string' && /^\/?assets\/(?:images|draftimages)\//.test(art)) {
    const image = el('img');
    image.alt = '';
    image.src = '/' + art.replace(/^\//, '');
    image.loading = 'lazy';
    image.decoding = 'async';
    image.addEventListener('error', () => image.remove(), { once: true });
    face.replaceChildren(image);
    image.addEventListener('error', () => { face.textContent = display[0] ?? '?'; }, { once: true });
  }
  return face;
}

const playerName = row => el('span', 'as-player-name', portrait(row), el('span', '', nameOf(row)));

function feedback(text, error = false) {
  const message = byId('as-feedback');
  message.textContent = text;
  message.dataset.error = error;
  message.hidden = !text;
}

async function request(path, payload) {
  const response = await fetch(api + path, payload === undefined ? { cache: 'no-store' } : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error ?? `Request failed (${response.status}).`), { status: response.status });
  return data;
}

async function perform(action, fields, message) {
  if (busy) return false;
  const discord = action.startsWith('discord-');
  changeVersion++;
  busy = true;
  feedback('');
  byId('as-discord-error').hidden = true;
  try {
    const response = await request('/actions', { action, ...fields });
    if (!discord) dirty = false;
    if (action === 'assign-miis' || action === 'launch' || action === 'undo') miiDraftEdits.clear();
    applyState(response.state ?? await request('/state'), !discord);
    feedback(message);
    return true;
  } catch (error) {
    if (discord) {
      const notice = byId('as-discord-error');
      notice.textContent = error.message;
      notice.hidden = false;
    } else feedback(error.message, true);
    return false;
  } finally {
    busy = false;
  }
}

function table(headings, rows, description) {
  const header = el('tr', '', ...headings.map(heading => {
    const th = el('th', '', heading);
    th.scope = 'col';
    return th;
  }));
  const body = el('tbody', '', ...rows.map(row => el('tr', '', ...row.map(value => el('td', '', value)))));
  const grid = el('table', 'as-table', el('thead', '', header), body);
  grid.setAttribute('aria-label', description);
  const scroller = el('div', 'as-table-wrap', grid);
  scroller.tabIndex = 0;
  scroller.setAttribute('role', 'region');
  scroller.setAttribute('aria-label', description);
  return scroller;
}

function boxScore(game, open) {
  const match = game.result;
  const clubs = [...match.teams].sort((a, b) => a.side === b.side ? 0 : a.side === 'away' ? -1 : 1);
  const highest = Math.max(0, ...clubs.map(club => (club.inningRuns ?? []).length));
  const headings = ['Team', ...Array.from({ length: highest }, (_, i) => i + 1), 'Final'];
  const lines = clubs.map(club => [club.displayName ?? club.name, ...Array.from({ length: highest }, (_, i) => format(club.inningRuns?.[i])), club.score]);
  const details = el('details', 'as-box', el('summary', '', `Game ${game.number} box score`), table(headings, lines, 'Runs by inning'));
  details.dataset.gameBox = game.id;
  details.open = open;
  if (match.mvp) details.append(el('p', 'as-muted', `★ MVP · ${match.mvp.name}`));
  for (const club of clubs) {
    const name = club.displayName ?? club.name;
    for (const mode of ['batting', 'pitching']) {
      const rows = club[mode] ?? [];
      if (!rows.length) continue;
      const columns = boxColumns[mode];
      const prefix = mode === 'batting' ? ['Pos'] : ['IP'];
      details.append(el('h4', '', `${name} ${mode}`), table(['Player', ...prefix, ...columns.map(([heading]) => heading)],
        rows.map(row => [playerName(row), mode === 'batting' ? (row.positions ?? []).join(', ') : innings(row),
          ...columns.map(([, key]) => format(row.counts?.[key]))]), `${name} ${mode}`));
    }
  }
  return details;
}

function renderSeries() {
  const winner = team(state.winnerId);
  byId('as-score').replaceChildren(...state.teams.map(club => {
    const wins = state.standings?.find(row => row.id === club.id)?.wins ?? 0;
    return el('div', `as-${club.id}`, el('span', '', club.name), el('strong', '', String(wins)), el('small', 'as-muted', wins === 1 ? 'win' : 'wins'));
  }));
  byId('as-series-status').textContent = winner ? `${winner.name} wins the series` : 'First to two wins';
  const target = byId('as-games');
  const expanded = new Set([...target.querySelectorAll('details[open]')].map(item => item.dataset.gameBox));
  const cards = state.games.map(game => {
    const status = descriptions[game.status] ?? game.status;
    const name = side => team(game[`${side}Id`])?.name ?? side;
    const score = side => format(game.result?.teams.find(club => club.side === side)?.score);
    const match = el('div', 'as-matchup', el('span', '', name('away')), el('strong', '', score('away')),
      el('span', '', name('home')), el('strong', '', score('home')));
    return el('article', 'as-game', el('div', 'as-heading', el('h3', '', `Game ${game.number}`), el('span', 'as-pill', status)), match,
      game.result?.mvp ? el('span', 'as-muted', `★ ${game.result.mvp.name}`) : null,
      game.result ? button('View box score', () => {
        const details = target.querySelector(`[data-game-box="${game.id}"]`);
        details.open = true;
        details.querySelector('summary').focus();
      }) : null);
  });
  const scores = state.games.filter(game => game.result).map(game => boxScore(game, expanded.has(game.id)));
  target.replaceChildren(...cards, ...scores);
}

function manualDraftAllowed() {
  return commissioner && (!state.discord || (state.discord.mode === 'live' && state.discord.status === 'complete'));
}

function renderDraft() {
  const { draft } = state;
  const current = team(draft.currentTeamId);
  byId('as-draft-status').textContent = draft.complete ? 'Draft complete' : `Pick ${draft.picks.length + 1} of 18 · ${current?.name ?? 'Waiting'}`;
  byId('as-rosters').replaceChildren(...state.teams.map(club => {
    const roster = club.roster ?? [];
    return el('article', `as-panel as-roster as-${club.id}`, el('h3', '', club.name),
      el('p', 'as-muted', `${club.captain} (captain) · ${club.members.filter(name => name !== club.captain).join(' · ')}`),
      el('p', 'as-muted', `${roster.length} / 9 drafted`), roster.length ? el('ol', '', ...roster.map(entry => {
        const row = player(playerId(entry)) ?? entry;
        return el('li', '', playerName(row), entry.miiSlot ? miiBadge(entry.miiSlot) : null,
          fitBadges(rosterLinks(chemistry, entry, roster)));
      })) : null);
  }));
  const controls = byId('as-draft-controls');
  controls.replaceChildren();
  if (manualDraftAllowed() && draft.picks.length && state.games.every(game => ['pending-draft', 'upcoming'].includes(game.status))) {
    controls.append(button('Undo last pick', () => perform('undo', { expectedPick: draft.picks.length }, 'Last pick removed.')));
  }
  renderPool();
}

const colorSwatches = {
  Red: '#ef5558', Orange: '#f79850', Yellow: '#f6d45f', 'Light Green': '#a3d861', Green: '#48ae71',
  Blue: '#477df0', 'Light Blue': '#87d9f2', Pink: '#fa9ec2', Purple: '#ae7be8', Brown: '#a77960', White: '#f2f2f1', Black: '#151619',
};
const slotLabel = ({ color, gender }) => `${color} · ${gender === 'female' ? 'Female' : 'Male'}`;
const slotKey = ({ color, gender }) => `${color}/${gender}`;

function miiBadge(slot) {
  const badge = el('small', 'as-mii-badge', slotLabel(slot));
  badge.style.setProperty('--as-mii-color', colorSwatches[slot.color] ?? 'transparent');
  return badge;
}

function chemistryPreview(row, teammates, assignments, container) {
  const slot = assignments.get(row.id);
  if (!slot?.color || !slot.gender) {
    container.textContent = 'Choose a color and gender to see chemistry.';
    return;
  }
  const links = teammates.flatMap(teammate => {
    if (teammate.id === row.id) return [];
    const ratings = miiChemistry(slot, teammate, assignments.get(teammate.id));
    return ratings?.toTeammate === 2 && ratings.fromTeammate === 2 ? [`Good chemistry with ${teammate.name}`] : [];
  });
  container.replaceChildren(links.length ? el('ul', 'as-mii-links', ...links.map(link => el('li', '', link)))
    : document.createTextNode('Neutral with the teammates shown so far.'));
}

function miiSetup() {
  const setup = state.miiSetup;
  if (!setup) return null;
  const teams = state.teams.filter(club => club.roster.some(row => row.mii));
  if (!teams.length) return null;
  const choices = [...new Set(setup.options.map(({ color }) => color))].map(color => [color, color]);
  const genders = [['male', 'Male'], ['female', 'Female']];
  const status = el('output', 'as-muted');
  status.setAttribute('aria-live', 'polite');
  const fields = new Map();
  const groups = teams.map(club => el('fieldset', '', el('legend', '', club.name), ...club.roster.filter(row => row.mii).map(row => {
    const existing = (setup.canEdit ? miiDraftEdits.get(row.id) : undefined) ?? row.miiSlot;
    const color = select([['', 'Select color'], ...choices], existing?.color ?? '', `${row.name} color`);
    const gender = select([['', 'Select gender'], ...genders], existing?.gender ?? '', `${row.name} gender`);
    color.disabled = gender.disabled = !setup.canEdit;
    const preview = el('div', 'as-mii-preview as-muted');
    fields.set(row.id, { row, color, gender, preview, teammates: club.roster });
    return el('div', 'as-mii-row', playerName(row), el('div', 'as-form-columns', label('Color', color), label('Gender', gender)), preview);
  })));
  const save = el('button', 'as-primary', 'Save Mii colors and genders');
  save.type = 'submit';
  const assignments = () => [...fields].map(([playerId, { color, gender }]) => ({ playerId, color: color.value, gender: gender.value }));
  const configured = assignments().every(({ color, gender }) => color && gender);
  function update() {
    const values = assignments();
    const present = values.filter(({ color, gender }) => color && gender);
    const duplicate = new Set(present.map(slotKey)).size !== present.length;
    const valid = present.length === values.length;
    save.disabled = !setup.canEdit || !valid;
    status.textContent = !setup.canEdit ? 'Mii slots are locked for the series.'
      : !valid ? 'Select a color and gender for every drafted Mii to save.'
        : duplicate ? 'Shared choices are allowed. Dolphin may show a different jersey color to keep player stats separate.'
          : 'Ready to save.';
    const selected = new Map(present.map(slot => [slot.playerId, slot]));
    for (const { row, teammates, preview } of fields.values()) chemistryPreview(row, teammates, selected, preview);
  }
  const form = el('form', 'as-editor', el('p', 'as-muted', 'Choose each Mii’s chemistry for the series. Any number of Miis on either team can share a color and gender.'),
    el('p', 'as-muted', 'Same color and opposite genders give good chemistry. Identical choices are neutral with each other.'),
    el('div', 'as-form-columns', ...groups), el('div', 'as-actions', status, setup.canEdit ? save : null));
  form.addEventListener('change', () => {
    for (const option of assignments()) miiDraftEdits.set(option.playerId, option);
    update();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (save.disabled || (dirty && !window.confirm('Save Mii slots and discard unsaved lineup changes?'))) return;
    await perform('assign-miis', { assignments: assignments() }, 'Mii slots saved for both teams.');
  });
  update();
  const section = el('details', 'as-panel as-mii-panel', el('summary', '', 'Mii colors, genders, and chemistry'), form);
  section.open = setup.canEdit && (!configured || miiDraftEdits.size > 0);
  return section;
}

function fitBadges(links) {
  const badges = el('div', 'as-fit-badges');
  for (const [kind, title] of [['good', 'Good'], ['bad', 'Hate']]) {
    if (!links[kind].length) continue;
    const names = links[kind].map(row => row.name).join(', ');
    const tag = el('span', 'as-fit-tag chem-' + kind, el('b', '', title + ' ' + links[kind].length),
      ...links[kind].map(row => portrait(row)));
    tag.title = title + ' · ' + names;
    tag.setAttribute('role', 'img');
    tag.setAttribute('aria-label', tag.title);
    badges.append(tag);
  }
  return badges.childElementCount ? badges : null;
}

function renderPool() {
  if (!state) return;
  const search = byId('as-search').value.trim().toLowerCase();
  const active = team(state.draft.currentTeamId);
  const roster = active?.roster ?? [];
  const canFilter = Boolean(active && roster.length);
  if (!canFilter) fit = 'all';
  byId('as-fit-switch').hidden = !canFilter;
  for (const control of byId('as-fit-switch').querySelectorAll('button')) {
    control.setAttribute('aria-pressed', String(control.dataset.fit === fit));
  }
  byId('as-fit-note').textContent = !chemistry ? 'The character chemistry table could not load.'
    : state.draft.complete ? 'Draft complete. Each player’s links reflect their own team.'
      : canFilter ? 'Available players show links to ' + active.name + '. Mii color suggestions are previews.'
        : 'Chemistry appears once the team on the clock has a teammate.';
  const picks = new Map(state.draft.picks.map(pick => [pick.playerId, pick.teamId]));
  const list = state.pool.filter(row => row.name.toLowerCase().includes(search)).map(row => {
    const drafted = team(picks.get(row.id));
    const entry = drafted?.roster.find(member => member.id === row.id) ?? row;
    return { row, drafted, links: rosterLinks(chemistry, entry, drafted?.roster ?? roster) };
  }).filter(({ drafted, links }) => fit === 'all' || (!drafted && links[fit].length));
  byId('as-pool').replaceChildren(...list.map(({ row, drafted, links }) => {
    const caption = drafted?.name ?? row.role;
    const item = el('article', `as-player-tile${drafted ? ` is-picked as-${drafted.id}` : ''}`,
      portrait(row), el('strong', '', row.name), el('small', '', caption), row.tag ? el('small', '', row.tag) : null,
      fitBadges(links));
    if (row.mii && !drafted && roster.length) {
      const suggestion = miiSuggestion(chemistry, row, roster, Object.keys(colorSwatches));
      item.append(el('small', 'as-fit-preview', suggestion
        ? 'Try ' + suggestion.color + ' for links to ' + suggestion.targets.map(player => player.name).join(', ')
        : 'Chemistry depends on the Mii color and gender.'));
    }
    if (manualDraftAllowed() && !drafted && !state.draft.complete) item.append(button('Draft', () =>
      perform('pick', { playerId: row.id, expectedPick: state.draft.picks.length }, `${row.name} drafted.`), 'as-primary'));
    return item;
  }));
  if (!list.length) byId('as-pool').append(el('p', 'as-muted', 'No players match these filters.'));
}

function renderStats() {
  const rows = state?.stats?.[statsMode] ?? [];
  const columns = totals[statsMode];
  byId('as-stats').replaceChildren(rows.length ? table(['Player', ...columns.map(([heading]) => heading)], rows.map(row =>
    [playerName(row), ...columns.map(([, key, digits]) => key === 'innings' ? innings(row) : format(row[key], digits))]), `All-Star ${statsMode} totals`)
    : el('p', 'as-panel as-muted', 'Player totals will appear after the first game.'));
}

function choosePlayer(roster, title, value, { optional = false } = {}) {
  const field = select([...(optional ? [['', 'Unused']] : []), ...roster.map(row => [row.id, row.name])], value, title);
  const wrapper = label(title, field);
  enhancePortraitSelect(field, title, id => portrait(player(id)));
  return { field, wrapper };
}

function orderFields(roster, heading, names, values) {
  const fields = names.map((name, index) => choosePlayer(roster, name, values[index]));
  for (const current of fields) {
    current.field.addEventListener('focus', () => { current.field.dataset.previous = current.field.value; });
    current.field.dataset.previous = current.field.value;
    current.field.addEventListener('change', () => {
      if (current.field.value === current.field.dataset.previous) return;
      const twin = fields.find(row => row !== current && row.field.value === current.field.value);
      if (twin) {
        twin.field.value = current.field.dataset.previous;
        twin.field.dataset.previous = twin.field.value;
        twin.field.dispatchEvent(new Event('change'));
      }
      current.field.dataset.previous = current.field.value;
    });
  }
  return { fieldset: el('fieldset', '', el('legend', '', heading), el('div', 'as-order', ...fields.map(row => row.wrapper))),
    values: () => fields.map(row => row.field.value) };
}

function changeFields(roster, type, saved) {
  const fields = Array.from({ length: 2 }, (_, index) => {
    const previous = saved.filter(row => row.kind === type)[index];
    const who = choosePlayer(roster, `${type} change ${index + 1}`, previous?.playerId ?? '', { optional: true });
    const choices = type === 'class' ? Object.entries(CLASSES) : TRAJECTORIES.map(value => [value, value[0].toUpperCase() + value.slice(1)]);
    const value = select(choices, previous?.value, `${type} value ${index + 1}`);
    return { who, value };
  });
  return { fieldset: el('fieldset', '', el('legend', '', type === 'class' ? 'Class changes' : 'Trajectory changes'),
    ...fields.map(({ who, value }) => el('div', 'as-form-columns', who.wrapper, label('New value', value)))),
    values: () => fields.filter(({ who }) => who.field.value).map(({ who, value }) =>
      ({ playerId: who.field.value, kind: type, value: type === 'class' ? Number(value.value) : value.value })) };
}

function lineupEditor(game, club) {
  const roster = club.roster.map(entry => ({ ...player(playerId(entry)), ...entry }));
  const current = game.submissions?.[selectedSide];
  const batting = current?.battingOrder ?? roster.map(row => row.id);
  const fielded = POSITIONS.map((position, index) => current?.lineup.find(row => row.position === position)?.id ?? roster[index].id);
  const fielding = orderFields(roster, 'Fielding positions', POSITIONS.map((position, i) => `${position} · ${positions[i]}`), fielded);
  const bat = orderFields(roster, 'Batting order', batting.map((_, i) => `Batter ${i + 1}`), batting);
  const relief = orderFields(roster, 'Pitching order', batting.map((_, i) => `Pitching priority ${i + 1}`), current?.pitchingOrder ?? batting);
  const findPlayer = id => roster.find(row => row.id === id);
  const diamond = fielding.fieldset.querySelector('.as-order');
  diamond.classList.add('diamond-lineup');
  const updateField = () => renderFieldLinks(diamond, chemistry,
    fielding.values().map((id, index) => ({ player: findPlayer(id), position: POSITIONS[index] })));
  const updateOrder = () => renderBattingLinks(bat.fieldset.querySelector('.as-order'), chemistry,
    bat.values().map(findPlayer), portrait);
  diamond.addEventListener('change', updateField);
  bat.fieldset.addEventListener('change', updateOrder);
  updateField();
  updateOrder();
  const stars = Array.from({ length: 3 }, (_, i) => choosePlayer(roster, `Star boost ${i + 1}`, current?.starPlayerIds?.[i] ?? '', { optional: true }));
  const star = el('fieldset', '', el('legend', '', 'Star boosts'), el('p', 'as-muted', 'Assign up to three boosts. Pick a player again to stack another Star.'), el('div', 'as-order', ...stars.map(row => row.wrapper)));
  const classes = changeFields(roster, 'class', current?.changes ?? []);
  const trajectories = changeFields(roster, 'trajectory', current?.changes ?? []);
  const rows = [];
  const statArea = el('div', 'as-admin-stack');
  const pointsLeft = el('output');
  const updatePoints = () => {
    const spent = rows.reduce((sum, row) => sum + Number(row.points.value || 0), 0);
    pointsLeft.textContent = spent <= 60 ? `${60 - spent} points left` : `${spent - 60} points over budget`;
  };
  const addStat = (saved = {}) => {
    if (rows.length >= 60) return;
    const who = choosePlayer(roster, 'Player', saved.playerId);
    const stat = select(Object.entries(STAT_RULES).map(([id, rule]) => [id, rule.label]), saved.stat, 'Stat');
    const points = el('input');
    Object.assign(points, { type: 'number', required: true, min: 1, max: 60, step: 1, value: saved.points ?? 1 });
    const row = { who, stat, points };
    const remove = button('Remove', () => {
      rows.splice(rows.indexOf(row), 1);
      row.node.remove();
      dirty = true;
      updatePoints();
    });
    row.node = el('div', 'as-edit-row', who.wrapper, label('Stat', stat), label('Points', points), remove);
    rows.push(row);
    statArea.append(row.node);
    points.addEventListener('input', updatePoints);
    updatePoints();
  };
  const stats = el('fieldset', '', el('legend', '', 'Stat adjustments'), pointsLeft,
    el('p', 'as-muted', 'Spend up to 60 points. Contact size increases by 3 per point. Other stats increase by 1.'),
    statArea, el('div', 'as-actions', button('Add stat adjustment', () => { addStat(); dirty = true; })));
  (current?.statAdjustments ?? []).forEach(addStat);
  updatePoints();
  const save = el('button', 'as-primary', current ? 'Update lineup' : 'Save lineup');
  save.type = 'submit';
  const form = el('form', 'as-editor', el('p', 'as-muted', 'The P position starts. Follow the pitching order for manual relief changes.'),
    el('div', 'as-lineup-columns', fielding.fieldset, bat.fieldset), relief.fieldset,
    star, el('div', 'as-form-columns', classes.fieldset, trajectories.fieldset), stats, el('div', 'as-actions', save));
  form.addEventListener('change', () => { dirty = true; });
  form.addEventListener('input', () => { dirty = true; });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const submission = {
      side: selectedSide, lineup: fielding.values().map((id, index) => ({ id, position: POSITIONS[index] })),
      battingOrder: bat.values(), pitchingOrder: relief.values(), starPlayerIds: stars.map(row => row.field.value).filter(Boolean),
      statAdjustments: rows.map(({ who, stat, points }) => ({ playerId: who.field.value, stat: stat.value, points: Number(points.value) })),
      changes: [...classes.values(), ...trajectories.values()],
    };
    await perform('submit', { matchId: game.id, side: selectedSide, submission }, `${club.name} lineup saved for Game ${game.number}.`);
  });
  return form;
}

function runnerLink() {
  const link = el('a', 'as-button', 'Open local runner on this PC');
  link.href = localRunner;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function renderAdmin(preserveLineup = false) {
  if (!preserveLineup) closePortraitPicker();
  const panel = byId('as-admin');
  byId('as-signin').hidden = commissioner;
  byId('as-signout').hidden = !commissioner;
  panel.hidden = !commissioner;
  if (!commissioner) {
    panel.replaceChildren();
    for (const id of ['as-discord', 'as-discord-error']) {
      byId(id).hidden = true;
      byId(id).replaceChildren();
    }
    return;
  }
  renderDiscordDraft(byId('as-discord'), state, { el, button, label, select, playerName, perform });
  if (preserveLineup) return;
  if (!state.draft.complete) {
    const link = el('a', 'as-button', 'Go to the draft board');
    link.href = '#draft';
    const note = state.discord ? 'The public board shows official picks only.' : 'You can also draft directly on the board as commissioner.';
    panel.replaceChildren(el('div', 'as-actions', el('p', 'as-muted', note), link));
    return;
  }
  const game = state.games.find(row => row.id === selectedGame) ?? state.games.find(row => !row.result) ?? state.games[0];
  selectedGame = game.id;
  const club = team(game[`${selectedSide}Id`]);
  const gameSelect = select(state.games.map(row => [row.id, `Game ${row.number} · ${descriptions[row.status] ?? row.status}`]), game.id, 'Game');
  const sideSelect = select(['away', 'home'].map(side => [side, `${team(game[`${side}Id`]).name} (${side})`]), selectedSide, 'Team');
  for (const selectNode of [gameSelect, sideSelect]) selectNode.addEventListener('change', () => {
    if (dirty && !window.confirm('Discard unsaved lineup changes?')) {
      gameSelect.value = selectedGame;
      sideSelect.value = selectedSide;
      return;
    }
    dirty = false;
    selectedGame = gameSelect.value;
    selectedSide = sideSelect.value;
    renderAdmin();
  });
  const launch = button('Queue game', () => {
    if (miiDraftEdits.size && !window.confirm('Queue the game using the last saved Mii settings?')) return;
    perform('launch', { matchId: game.id }, `Game ${game.number} queued for the local runner.`);
  }, 'as-primary');
  launch.disabled = !game.canLaunch;
  const controls = el('div', 'as-admin-toolbar', label('Game', gameSelect), label('Team', sideSelect), launch, runnerLink());
  if (game.status === 'queued') controls.append(button('Remove from queue', () => perform('cancel-launch', { matchId: game.id }, 'Game removed from the queue.')));
  const body = [miiSetup(), controls, el('p', 'as-muted', 'On the Dolphin PC, double-click Sluggers Match Runner on the desktop before opening the local runner. The link reconnects to a running app.')];
  if (['ready', 'upcoming'].includes(game.status) && club?.roster.length === 9) {
    body.push(el('p', 'as-muted', `Saved lineups · ${['away', 'home'].map(side => `${team(game[`${side}Id`]).name}: ${game.submissions?.[side] ? 'ready' : 'pending'}`).join(' · ')}`), lineupEditor(game, club));
  } else if (game.result) {
    const played = game.result.teams.flatMap(row => row.lineup);
    const mvp = select([['', 'No MVP selected'], ...played.map(row => [row.playerId, nameOf(row)])], game.result.mvp?.playerId ?? '', 'MVP');
    const save = button('Save MVP', () => perform('mvp', { matchId: game.id, playerId: mvp.value || null }, 'MVP saved.'), 'as-primary');
    body.push(el('div', 'as-admin-toolbar', label('Game MVP', mvp), save));
  } else if (game.status === 'not-needed') {
    body.push(el('p', 'as-muted', 'The series winner has already clinched.'));
  } else {
    body.push(el('p', 'as-muted', 'The lineups are locked for the runner.'));
  }
  panel.replaceChildren(el('div', 'as-admin-stack', ...body));
}

function applyState(data, force = false) {
  // Test picks and bot status can change while a commissioner edits an
  // official lineup. Keep that form mounted and the two drafts independent.
  const incoming = data.state ?? data;
  const roomOnly = !force && commissioner && state
    ? { ...state, discord: incoming.discord, discordBot: incoming.discordBot } : null;
  const next = dirty && roomOnly ? roomOnly : incoming;
  const key = JSON.stringify(next);
  if (!force && key === signature) return;
  signature = key;
  if (roomOnly && JSON.stringify(roomOnly) === key) {
    const hadControls = manualDraftAllowed();
    state = next;
    if (hadControls !== manualDraftAllowed()) renderDraft();
    renderAdmin(state.draft.complete);
    return;
  }
  state = next;
  byId('as-load').hidden = true;
  renderSeries();
  renderDraft();
  renderStats();
  renderAdmin();
}

async function refresh(initial = false) {
  if (polling || busy || (dirty && !state?.discord) || (!initial && document.hidden)) return;
  // A slower poll from before a pick or sign-out must not restore stale controls.
  const version = changeVersion;
  polling = true;
  try {
    if (commissioner || initial) {
      try {
        const data = await request('/state');
        if (busy || version !== changeVersion) return;
        commissioner = true;
        applyState(data, initial);
        return;
      } catch (error) {
        if (version !== changeVersion) return;
        if (error.status !== 401 && error.status !== 403) throw error;
        if (commissioner) clearCommissionerView();
      }
    }
    const data = await request('/public');
    if (!busy && !dirty && version === changeVersion) applyState(data, initial);
  } catch (error) {
    if (!state) byId('as-load').textContent = `The All-Star Series could not be loaded. ${error.message}`;
    else if (initial) feedback(error.message, true);
  } finally {
    polling = false;
  }
}

function clearCommissionerView() {
  dirty = false;
  miiDraftEdits.clear();
  commissioner = false;
  feedback('');
  renderAdmin();
  renderDraft();
}

byId('as-search').addEventListener('input', renderPool);
for (const control of byId('as-fit-switch').querySelectorAll('button')) {
  control.addEventListener('click', () => { fit = control.dataset.fit; renderPool(); });
}
for (const toggle of document.querySelectorAll('[data-stats]')) toggle.addEventListener('click', () => {
  statsMode = toggle.dataset.stats;
  for (const row of document.querySelectorAll('[data-stats]')) row.setAttribute('aria-pressed', String(row === toggle));
  renderStats();
});
byId('as-signin').addEventListener('submit', async event => {
  event.preventDefault();
  if (busy) return;
  changeVersion++;
  busy = true;
  const code = event.currentTarget.elements.code;
  try {
    await request('/sign-in', { code: code.value });
    code.value = '';
    commissioner = true;
    applyState(await request('/state'), true);
    feedback('Signed in as commissioner.');
  } catch (error) {
    feedback(error.message, true);
  } finally {
    busy = false;
  }
});
byId('as-signout').addEventListener('click', async () => {
  if (busy) return;
  if (dirty && !window.confirm('Sign out and discard unsaved lineup changes?')) return;
  changeVersion++;
  busy = true;
  try {
    await request('/sign-out', {});
    clearCommissionerView();
    applyState(await request('/public'), true);
    feedback('Signed out.');
  } catch (error) {
    feedback(error.message, true);
  } finally {
    busy = false;
  }
});

await refresh(true);
window.setInterval(refresh, 5000);
