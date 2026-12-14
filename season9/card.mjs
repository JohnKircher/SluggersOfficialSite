import {
  CHANGE_BUDGET, CLASSES, POINT_BUDGET, POSITIONS, STADIUMS, STADIUM_FAMILIES,
  STAT_RULES, TRAJECTORIES, validateSubmission,
} from '/scripts/season9-rules.mjs';
import { displayGameTime } from './schedule-time.mjs';
import { previousCardSelections } from './reuse-card.mjs';
import { loadChemistry, renderFieldLinks, renderBattingLinks } from '/scripts/lineup-chemistry.mjs';

const positionNames = {
  P: 'P · Starting pitcher', C: 'C · Catcher', '1B': '1B · First base', '2B': '2B · Second base',
  '3B': '3B · Third base', SS: 'SS · Shortstop', LF: 'LF · Left field', CF: 'CF · Center field',
  RF: 'RF · Right field',
};
const get = id => document.getElementById(id);
const form = get('card');
const url = new URLSearchParams(location.search);
const matchId = url.get('matchId');
const side = url.get('side');
let roster;
let players;
let setup;
let previous;
let saved = false;
let locked = false;
let saving = false;
let portrait;
let enhancePortraitSelect;
let chemistry;

function make(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content !== undefined) element.textContent = content;
  return element;
}

function setOptions(select, entries, value, blankLabel) {
  const choices = entries.map(([id, label]) => new Option(label, id));
  if (blankLabel !== undefined) choices.unshift(new Option(blankLabel, ''));
  select.replaceChildren(...choices);
  select.value = String(value ?? '');
}

function selectField(id, label, entries, value, change, blankLabel) {
  const field = make('label', null, label);
  const select = make('select');
  select.id = id;
  setOptions(select, entries, value, blankLabel);
  select.addEventListener('change', () => change(select.value));
  field.append(select);
  return field;
}

function playerField(id, label, choices, value, change, blankLabel) {
  const field = selectField(id, label, entries(choices), value, change, blankLabel);
  if (enhancePortraitSelect) {
    enhancePortraitSelect(field.querySelector('select'), label, playerId => {
      const player = players.get(playerId);
      return player ? portrait(player) : null;
    });
  }
  return field;
}

function removeButton(label, action) {
  const button = make('button', 'secondary remove', 'Remove');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.addEventListener('click', action);
  return button;
}

function showStatus(message = '', error = false) {
  const notice = get('save-status');
  notice.textContent = message;
  notice.classList.toggle('error', error);
}

function edit(notice = '') {
  saved = false;
  showStatus(notice);
  render();
}

function entries(ids) {
  return ids.map(id => [id, players.get(id).name]);
}

function starters() {
  return setup.lineup.map(({ id }) => id);
}

function pitcher() {
  return setup.lineup.find(player => player.position === 'P').id;
}

function leadWith(order, player) {
  return [player, ...order.filter(id => player !== id)];
}

function positionChange(position, nextId) {
  const assigned = setup.lineup.find(player => player.position === position);
  const originalId = assigned.id;
  const elsewhere = setup.lineup.find(player => player.id === nextId);
  assigned.id = nextId;
  if (elsewhere) {
    elsewhere.id = originalId;
  } else {
    for (const order of [setup.battingOrder, setup.pitchingOrder]) {
      order[order.indexOf(originalId)] = nextId;
    }
    setup.statAdjustments = setup.statAdjustments.filter(row => row.playerId !== originalId);
    setup.changes = setup.changes.filter(row => row.playerId !== originalId);
    if (setup.starPlayerId === originalId) setup.starPlayerId = null;
  }
  setup.pitchingOrder = leadWith(setup.pitchingOrder, pitcher());
  edit(elsewhere ? '' : 'The new player takes the open spots in both orders.');
}

function renderLineup() {
  const choices = roster.map(player => player.id);
  const displayOrder = POSITIONS.map(position => setup.lineup.find(row => row.position === position));
  const fields = displayOrder.map(({ id, position }) => {
    const field = playerField('position-' + position, positionNames[position], choices, id,
      nextId => positionChange(position, nextId));
    return field;
  });
  const lineup = get('lineup');
  lineup.classList.toggle('diamond-lineup', Boolean(portrait));
  get('fielding-hint').hidden = !portrait;
  lineup.replaceChildren(...fields);
  if (portrait) renderFieldLinks(lineup, chemistry, displayOrder.map(({ id, position }) => ({ position, player: players.get(id) })));
}

function renderOrder(containerId, order, batting) {
  const positions = batting ? order : order.slice(1);
  get(containerId).replaceChildren(...positions.map((id, index) => {
    const absoluteIndex = batting ? index : index + 1;
    return playerField(containerId + '-' + index, batting ? 'Batter ' + (index + 1) : 'Reliever ' + (index + 1),
      positions, id, selected => {
        const from = order.indexOf(selected);
        [order[from], order[absoluteIndex]] = [order[absoluteIndex], order[from]];
        edit();
      });
  }));
}

function renderStats() {
  const left = POINT_BUDGET - setup.statAdjustments.reduce((sum, row) => sum + row.points, 0);
  get('points-left').textContent = left + ' points left';
  get('add-stat').disabled = left <= 0 || setup.statAdjustments.some(row => !row.playerId || !row.stat || !row.points);
  const types = Object.entries(STAT_RULES).map(([key, stat]) => [key, stat.label]);
  get('stat-rows').replaceChildren(...setup.statAdjustments.map((row, index) => {
    const wrapper = make('div', 'edit-row');
    const fields = make('div', 'row-fields');
    const amounts = Array.from({ length: Math.max(0, left + row.points) }, (_, i) => [i + 1, i + 1]);
    fields.append(
      playerField('stat-player-' + index, 'Player', starters(), row.playerId, value => {
        row.playerId = value;
        edit();
      }, 'Choose player'),
      selectField('stat-type-' + index, 'Stat', types, row.stat, value => {
        row.stat = value;
        edit();
      }, 'Choose stat'),
      selectField('stat-points-' + index, 'Points', amounts, row.points || '', value => {
        row.points = Number(value);
        edit();
      }, 'Choose points'),
    );
    const detail = make('div', 'row-meta');
    const stat = STAT_RULES[row.stat];
    const amount = stat && row.points ? '+' + (row.points * stat.multiplier) + ' requested · ' : '';
    detail.append(make('p', null, stat ? amount + 'Cap ' + stat.max : 'Choose a stat to see its cap.'),
      removeButton('Remove stat adjustment ' + (index + 1), () => {
        setup.statAdjustments.splice(index, 1);
        edit();
        get('add-stat').focus();
      }));
    wrapper.append(fields, detail);
    return wrapper;
  }));
}

function renderChanges() {
  get('add-change').disabled = setup.changes.length >= CHANGE_BUDGET;
  get('change-rows').replaceChildren(...setup.changes.map((row, index) => {
    const wrapper = make('div', 'edit-row');
    const fields = make('div', 'row-fields');
    const isClass = row.kind === 'class';
    const options = isClass ? Object.entries(CLASSES) : TRAJECTORIES.map(value => [value, value]);
    fields.append(
      playerField('change-player-' + index, 'Player', starters(), row.playerId, value => {
        row.playerId = value;
        edit();
      }, 'Choose player'),
      selectField('change-kind-' + index, 'Change', [['class', 'Class'], ['trajectory', 'Trajectory']], row.kind,
        value => {
          row.kind = value;
          row.value = '';
          edit();
        }),
      selectField('change-value-' + index, isClass ? 'Class' : 'Trajectory', options, row.value, value => {
        row.value = isClass && value !== '' ? Number(value) : value;
        edit();
      }, 'Choose value'),
    );
    const detail = make('div', 'row-meta');
    detail.append(removeButton('Remove change ' + (index + 1), () => {
      setup.changes.splice(index, 1);
      edit();
      get('add-change').focus();
    }));
    wrapper.append(fields, detail);
    return wrapper;
  }));
}

function renderStadium() {
  const stadium = setup.stadium;
  if (side === 'away') {
    get('stadium-label').textContent = 'Your ban applies to every time of day at that stadium.';
    get('stadium-fields').replaceChildren(
      selectField('stadium-ban', 'Away ban', Object.entries(STADIUM_FAMILIES), stadium.ban, value => {
        stadium.ban = value;
        edit();
      }),
    );
    return;
  }
  get('stadium-label').textContent = 'Pick two different venues and choose your preference.';
  const picks = stadium.picks.map((value, index) => {
    const other = STADIUMS.find(item => item.id === stadium.picks[1 - index]);
    const choices = STADIUMS.filter(item => item.family !== other.family).map(item => [item.id, item.label]);
    return selectField('stadium-pick-' + index, 'Home pick ' + (index + 1), choices, value, selected => {
      if (stadium.preferred === stadium.picks[index]) stadium.preferred = selected;
      stadium.picks[index] = selected;
      edit();
    });
  });
  const preferred = stadium.picks.map(id => [id, STADIUMS.find(item => item.id === id).label]);
  get('stadium-fields').replaceChildren(...picks,
    selectField('stadium-preferred', 'Preferred stadium', preferred, stadium.preferred, value => {
      stadium.preferred = value;
      edit();
    }));
}

function render() {
  const focused = document.activeElement?.id;
  renderLineup();
  renderOrder('batting-order', setup.battingOrder, true);
  if (portrait) renderBattingLinks(get('batting-order'), chemistry, setup.battingOrder.map(id => players.get(id)), portrait);
  renderOrder('pitching-order', setup.pitchingOrder, false);
  get('starter-label').textContent = players.get(pitcher()).name + ' starts from the P slot. Put relievers in the order you want them used.';
  get('star-field').replaceChildren(playerField('star-player', 'Fielded player', starters(), setup.starPlayerId, value => {
    setup.starPlayerId = value || null;
    edit();
  }, 'No Star player'));
  renderStats();
  renderChanges();
  renderStadium();
  get('card-inputs').disabled = locked || saving;
  get('reuse-card').disabled = locked || saving || !previous;
  get('save-card').disabled = locked || saving;
  get('save-card').textContent = saving ? 'Saving…' : (saved ? 'Save match card' : 'Submit match card');
  get('card-status').textContent = locked ? 'Locked' : (saved ? 'Submitted' : 'Draft');
  if (focused && focused !== document.activeElement?.id) get(focused)?.focus({ preventScroll: true });
}

function makeDefault() {
  const order = roster.slice(0, POSITIONS.length).map(player => player.id);
  return {
    side, lineup: POSITIONS.map((position, index) => ({ position, id: order[index] })),
    battingOrder: [...order],
    pitchingOrder: order, starPlayerId: null, statAdjustments: [], changes: [],
    stadium: side === 'home'
      ? { picks: ['mario-stadium-day', 'daisy-cruiser-night'], preferred: 'mario-stadium-day' }
      : { ban: 'yoshi-park' },
  };
}

async function getJson(path, options) {
  const response = await fetch(path, { cache: 'no-store', ...options });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.ok === false) throw new Error(body.error || 'The match card service could not respond.');
  return body;
}

get('reuse-card').addEventListener('click', () => {
  if (locked || saving || !previous) return;
  setup = { ...setup, ...structuredClone(previous.selections) };
  setup.pitchingOrder = leadWith(setup.pitchingOrder, pitcher());
  edit();
  get('reuse-note').textContent = `Week ${previous.week} selections loaded. Your stadium choice is unchanged. Submit when ready.`;
});
get('add-stat').addEventListener('click', () => {
  setup.statAdjustments.push({ playerId: '', stat: '', points: 0 });
  edit();
  get('stat-player-' + (setup.statAdjustments.length - 1)).focus();
});
get('add-change').addEventListener('click', () => {
  setup.changes.push({ playerId: '', kind: 'class', value: '' });
  edit();
  get('change-player-' + (setup.changes.length - 1)).focus();
});
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (locked || saving) return;
  const verdict = validateSubmission(setup, roster);
  if (!verdict.ok) {
    showStatus(verdict.errors.join(' '), true);
    return;
  }
  saving = true;
  showStatus('');
  render();
  try {
    await getJson('/api/season9/actions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'submit', matchId, side, submission: verdict.submission }),
    });
    saved = true;
    showStatus('Match card saved for this team.');
  } catch (error) {
    showStatus(error.message, true);
  } finally {
    saving = false;
    render();
  }
});

try {
  if (side !== 'home' && side !== 'away') throw new Error('Open a home or away match card from the schedule.');
  const response = await getJson('/api/season9/state');
  const state = response.state ?? response;
  if (state.workspaceSite) {
    const portraits = await import('./portraits.mjs');
    portraits.showLeagueBrand();
    [portrait, chemistry] = await Promise.all([portraits.loadPortraits(), loadChemistry()]);
    enhancePortraitSelect = portraits.enhancePortraitSelect;
  }
  const match = state.fixtures.find(fixture => fixture.id === matchId);
  if (!match) throw new Error('This matchup is unavailable. Choose a game from the schedule.');
  const commissionerPreview = !match.side;
  if (match.side && match.side !== side) throw new Error('Open the card for your own team from the schedule.');
  const submitted = match.submissions?.[side];
  if (commissionerPreview && !submitted) throw new Error('This manager has not submitted a card yet.');
  const club = state.clubs.find(team => team.id === match[side + 'Id']);
  const opponent = state.clubs.find(team => team.id === match[(side === 'home' ? 'away' : 'home') + 'Id']);
  if (!club || !opponent || club.roster.length < POSITIONS.length) throw new Error('Finalize the draft before opening this card.');
  roster = club.roster;
  players = new Map(roster.map(player => [player.id, player]));
  setup = submitted ? structuredClone(submitted) : makeDefault();
  if (submitted) setup.pitchingOrder = leadWith(setup.pitchingOrder, pitcher());
  saved = Boolean(submitted);
  locked = Boolean(match.locked || match.completed || commissionerPreview);
  if (!locked && match.week > 1) {
    previous = previousCardSelections(state.fixtures, match, roster);
    get('reuse-row').hidden = false;
    get('reuse-note').textContent = previous
      ? `Copy from Week ${previous.week}, Night ${previous.night}, Game ${previous.slot}. Keep this match’s stadium selection.`
      : 'No earlier submitted match card is available to re-use.';
  }
  const scheduleLink = document.querySelector('.schedule-link');
  if (commissionerPreview) scheduleLink.href = `/season9/commissioner.html#schedule/${encodeURIComponent(matchId)}`;
  get('club-name').textContent = club.name + ' match card';
  const time = displayGameTime(match.scheduledAt);
  get('fixture-label').textContent = [
    'Week ' + match.week, 'Night ' + match.night, side === 'home' ? 'Home vs ' + opponent.name : 'Away at ' + opponent.name, time,
  ].filter(Boolean).join(' · ');
  if (match.locked || match.completed) showStatus('This match card is locked.');
  else if (commissionerPreview) showStatus('The manager submitted this match card.');
  get('card-status').hidden = false;
  form.hidden = false;
  render();
} catch (error) {
  const message = get('load-error');
  message.textContent = error.message;
  message.hidden = false;
}
