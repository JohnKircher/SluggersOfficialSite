const battingFields = [
  ['games', 'GP', 'Games played'], ['pa', 'PA', 'Plate appearances'], ['hits', 'H', 'Hits'],
  ['homeRuns', 'HR', 'Home runs'], ['rbi', 'RBI', 'Runs batted in'], ['doubles', '2B', 'Doubles'],
  ['triples', '3B', 'Triples'], ['avg', 'AVG', 'Batting average', 3], ['obp', 'OBP', 'On-base percentage', 3],
  ['slg', 'SLG', 'Slugging percentage', 3],
];
const pitchingFields = [
  ['innings', 'IP', 'Innings pitched'], ['strikeouts', 'SO', 'Strikeouts'],
  ['era', 'ERA', 'Earned run average', 2], ['baa', 'BAA', 'Batting average against', 3],
];
const awardFields = [['mvp', 'Career MVPs'], ['champion', 'Championships'], ['playoffMvp', 'Playoff MVPs']];
const archiveRates = new Set(['avg', 'obp', 'slg', 'era', 'baa']);
const estimatedPitchingFields = ['innings', 'era', 'baa'];
const lowerIsBetter = new Set(['era', 'baa']);

const keyOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const nameOf = (row) => row.displayName ?? row.name;
const number = (value) => typeof value === 'number' && Number.isFinite(value) ? value : null;

function namedValues(records = {}) {
  return new Map(Object.entries(records).map(([name, count]) => [keyOf(name), count]));
}

export function buildCast(league, totals, scope, { portraits = {}, classes = {}, awards = {} } = {}) {
  const players = new Map();
  const seasonAwards = new Map();
  const badgeCounts = Object.fromEntries(awardFields.map(([key]) => [key, namedValues(awards[key])]));
  const captains = new Set((awards.captains ?? []).map(keyOf));
  const miis = namedValues(awards.mii);

  for (const award of league.awards?.mvp ?? []) {
    const id = keyOf(nameOf(award));
    seasonAwards.set(id, (seasonAwards.get(id) ?? 0) + 1);
  }

  function add(row) {
    const name = nameOf(row);
    const id = keyOf(name);
    if (!players.has(id)) {
      const currentMvp = seasonAwards.get(id) ?? 0;
      players.set(id, {
        id, name, currentMvp,
        portrait: portraits[row.playerId] ?? portraits[row.id] ?? portraits[id],
        className: classes[id] ?? '—', captain: captains.has(id), mii: miis.has(id),
        mvp: (badgeCounts.mvp.get(id) ?? 0) + currentMvp,
        champion: badgeCounts.champion.get(id) ?? 0, playoffMvp: badgeCounts.playoffMvp.get(id) ?? 0,
      });
    }
    return players.get(id);
  }

  for (const discipline of ['batting', 'pitching']) {
    for (const row of totals[discipline] ?? []) add(row)[discipline] = row;
  }
  if (scope === 'all') {
    for (const club of league.clubs ?? []) {
      for (const player of club.roster ?? []) add(player);
    }
  }
  return [...players.values()];
}

export function castValue(player, discipline, field) {
  if (field === 'mvp' || field === 'champion' || field === 'playoffMvp') return player[field];
  const stats = player[discipline];
  const value = stats?.[field];
  if (field === 'innings' && typeof value === 'string' && /^\d+(?:\.[012])?$/.test(value)) return Number(value);
  return number(value) ?? (archiveRates.has(field) ? number(stats?.archived?.[field]) : null);
}

const comparisons = {
  gt: (actual, threshold) => actual > threshold,
  gte: (actual, threshold) => actual >= threshold,
  eq: (actual, threshold) => actual === threshold,
  lt: (actual, threshold) => actual < threshold,
  lte: (actual, threshold) => actual <= threshold,
};

export function filterCast(players, { discipline, scope, search, className, rules, sortBy }) {
  const query = search.trim().toLowerCase();
  const selected = players.filter((player) => (scope === 'all' || player[discipline])
    && (!query || player.name.toLowerCase().includes(query))
    && (!className || player.className === className)
    && rules.every(({ field, operator, threshold }) => {
      const value = castValue(player, discipline, field);
      return value != null && comparisons[operator](value, threshold);
    }));
  return selected.sort((a, b) => {
    if (!sortBy) return a.name.localeCompare(b.name);
    const left = castValue(a, discipline, sortBy);
    const right = castValue(b, discipline, sortBy);
    if (left == null || right == null) return Number(left == null) - Number(right == null) || a.name.localeCompare(b.name);
    return (lowerIsBetter.has(sortBy) ? left - right : right - left) || a.name.localeCompare(b.name);
  });
}

function node(tag, text, ...children) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  element.append(...children);
  return element;
}

function option(value, label) {
  const element = node('option', label);
  element.value = value;
  return element;
}

function statPresentation(player, discipline, [key, , , digits], career = false) {
  const value = castValue(player, discipline, key);
  const stats = player[discipline];
  const isRate = value != null && archiveRates.has(key);
  const archived = isRate && stats?.[key] == null;
  const reconstructed = isRate && !archived && discipline === 'batting' && stats?.rateSource === 'reconstructed';
  const estimated = career && value != null && !archived && discipline === 'pitching'
    && estimatedPitchingFields.includes(key) && stats?.[`${key}Estimated`] === true;
  return {
    text: value == null ? '—' : digits == null ? value : value.toFixed(digits),
    archived,
    estimated,
    source: archived ? 'Archived rate' : estimated ? 'Estimated career pitching value'
      : reconstructed ? 'Career rate calculated from verified batting counts' : null,
  };
}

function statLabel(player, discipline, field, career) {
  const [, short, label] = field;
  const { text, archived, estimated, source } = statPresentation(player, discipline, field, career);
  const name = node('dt', short);
  const value = node('dd', estimated ? `≈${text}` : text);
  if (archived) name.append(node('sup', '†'));
  if (source) {
    name.title = source;
    name.setAttribute('aria-label', `${label}. ${source}.`);
  }
  if (estimated) {
    value.title = source;
    value.setAttribute('aria-label', `Estimated ${text}`);
  }
  return node('div', null, name, value);
}

function playerCard(player, discipline, fields, career) {
  const picture = node('div', player.portrait ? null : player.name.slice(0, 1));
  picture.className = 'cast-portrait';
  if (player.portrait) {
    const image = node('img');
    image.src = player.portrait;
    image.alt = player.name;
    image.loading = 'lazy';
    image.decoding = 'async';
    picture.append(image);
  }
  const badges = node('div');
  badges.className = 'cast-badges';
  for (const [key, icon, label] of [['mvp', '⭐', 'Career MVP awards'], ['champion', '👑', 'Championships'], ['playoffMvp', '💎', 'Playoff MVP awards']]) {
    if (!player[key]) continue;
    const badge = node('span', `${player[key]} ${icon}`);
    const addition = key === 'mvp' && player.currentMvp ? `, including ${player.currentMvp} in Season 9` : '';
    badge.title = `${player[key]} ${label}${addition}`;
    badge.setAttribute('aria-label', badge.title);
    if (key === 'playoffMvp') badge.className = 'cast-playoff-badge';
    badges.append(badge);
  }
  if (player.mii) {
    const mii = node('span', 'Mii');
    mii.className = 'cast-mii-badge';
    badges.append(mii);
  }
  const playerClass = node('p', player.className === '—' ? 'Class unavailable' : `Class: ${player.className}`);
  playerClass.className = 'cast-class';
  const stats = player[discipline]
    ? node('dl', null, ...fields.map((field) => statLabel(player, discipline, field, career)))
    : node('p', discipline === 'batting' ? 'No recorded games' : 'No pitching stats');
  stats.className = player[discipline] ? `cast-player-stats cast-player-${discipline}` : 'cast-no-stats';
  const heading = node('h2', player.name);
  heading.id = `cast-player-${player.id}`;
  const card = node('article', null, picture, badges, heading, playerClass, stats);
  card.className = `character-card cast-card${player.captain ? ' captain-card' : ''}`;
  card.tabIndex = 0;
  card.setAttribute('aria-labelledby', heading.id);
  card.dataset.player = player.id;
  return card;
}

async function fetchJson(url) {
  const reply = await fetch(url, { cache: 'no-store' });
  if (!reply.ok) throw new Error(`Unavailable: ${url}`);
  return reply.json();
}

async function initializeCast() {
  const official = window.SLUGGERS_OFFICIAL_SEASON9 === true;
  const practice = window.SLUGGERS_TEST_SITE === true;
  const root = document.getElementById('season-cast');
  if (!root || !(official || practice) || new URLSearchParams(location.search).has('archive')) return;
  const byId = (id) => document.getElementById(id);
  const season = byId('cast-season');
  const search = byId('cast-search');
  const classFilter = byId('cast-class');
  const sort = byId('cast-sort');
  const numeric = byId('cast-stat-filters');
  const grid = byId('cast-card-grid');
  const count = byId('cast-result-count');
  const comparison = byId('cast-compare');
  const compareContent = byId('cast-comparison');
  const controls = [...root.querySelectorAll('[data-discipline]')];
  let league, assets, archives;
  let selected = [];
  let players = [];
  let discipline = 'batting';
  let currentScope = 'all';
  let requestVersion = 0;
  const fields = () => discipline === 'batting' ? battingFields : pitchingFields;

  function showCompare() {
    if (!comparison.open) return;
    const headings = ['Player', ...fields().map(([, short]) => short)];
    const entries = selected.map((player) => {
      const playerName = node('th', player.name);
      playerName.scope = 'row';
      return node('tr', null, playerName, ...fields().map((field) => {
        const { text, archived, estimated, source } = statPresentation(player, discipline, field, currentScope === 'all');
        const cell = node('td', `${estimated ? '≈' : ''}${text}${archived ? '†' : ''}`);
        if (source) {
          cell.title = source;
          cell.setAttribute('aria-label', `${text}. ${source}.`);
        }
        return cell;
      }));
    });
    const headers = headings.map((heading) => {
      const header = node('th', heading);
      header.scope = 'col';
      return header;
    });
    compareContent.replaceChildren(node('table', null,
      node('thead', null, node('tr', null, ...headers)),
      node('tbody', null, ...entries)));
  }

  function render() {
    if (season.value !== currentScope) return;
    const rules = [...numeric.querySelectorAll('[data-stat]')].flatMap((control) => {
      const input = control.querySelector('input');
      if (!input.value.trim() || !Number.isFinite(input.valueAsNumber)) return [];
      return [{ field: control.dataset.stat, operator: control.querySelector('select').value, threshold: input.valueAsNumber }];
    });
    selected = filterCast(players, {
      discipline, scope: currentScope, search: search.value, className: classFilter.value, rules, sortBy: sort.value,
    });
    const eligible = players.filter((player) => currentScope === 'all' || player[discipline]).length;
    count.textContent = `${selected.length} of ${eligible} players`;
    const empty = node('p', eligible ? 'No players match these filters.' : 'No player statistics are available for this selection.');
    empty.className = 'cast-result-message';
    grid.replaceChildren(...(selected.length
      ? selected.map((player) => playerCard(player, discipline, fields(), currentScope === 'all')) : [empty]));
    showCompare();
  }

  function resetFilters() {
    search.value = '';
    classFilter.value = '';
    sort.value = '';
    for (const input of numeric.querySelectorAll('input')) input.value = '';
    for (const operator of numeric.querySelectorAll('select')) operator.value = 'gt';
  }

  function statControls() {
    sort.replaceChildren(option('', 'Player name'), ...fields().map(([key, , label]) => option(key, label)),
      ...awardFields.map(([key, label]) => option(key, label)));
    numeric.replaceChildren(...fields().map(([key, , label, digits]) => {
      const select = node('select', null, option('gt', 'More than'), option('gte', 'At least'), option('eq', 'Exactly'),
        option('lt', 'Less than'), option('lte', 'At most'));
      select.setAttribute('aria-label', `${label} comparison`);
      const input = node('input');
      input.type = 'number';
      input.setAttribute('aria-label', label);
      input.step = digits === 3 ? '.001' : digits === 2 ? '.01' : key === 'innings' ? '.1' : '1';
      input.min = '0';
      input.placeholder = digits ? '0.000' : '0';
      const inputs = node('span', null, select, input);
      inputs.className = 'cast-comparison-controls';
      const control = node('div', null, node('span', label), inputs);
      control.className = 'cast-stat-filter';
      control.dataset.stat = key;
      return control;
    }));
  }

  async function loadScope() {
    const intended = season.value;
    const version = ++requestVersion;
    count.textContent = 'Loading player statistics…';
    grid.replaceChildren();
    compareContent.replaceChildren();
    try {
      let totals;
      if (intended === 'all') totals = league.allTimeStats;
      else if (intended === '9') totals = league.seasonStats;
      else {
        archives ??= fetchJson(official ? '/data/season9-character-seasons.json' : '/api/character-seasons')
          .catch((error) => { archives = undefined; throw error; });
        totals = (await archives).seasons[intended];
      }
      if (version !== requestVersion) return;
      if (!totals) throw new Error('Season statistics are unavailable.');
      currentScope = intended;
      players = buildCast(league, totals, currentScope, assets);
      const rateNote = totals.batting?.some((row) => row.rateSource === 'reconstructed')
        ? ' Career batting rates use verified historical batting counts and tracked games.' : '';
      const estimateNote = totals.pitching?.some((row) => estimatedPitchingFields.some((field) => row[`${field}Estimated`] === true))
        ? ' ≈ marks a career pitching estimate.' : '';
      byId('cast-scope-note').textContent = currentScope === 'all'
        ? `Career totals combine all recorded seasons.${rateNote}${estimateNote} † marks an archived rate when a combined rate is unavailable.`
        : currentScope === '9' ? (practice ? 'Stats from verified Season 9 test games.' : 'Stats from verified Season 9 games.')
        : `Season ${currentScope} stats from the league archive. Rates use the historical source’s calculations.`;
      render();
    } catch {
      if (version !== requestVersion) return;
      count.textContent = `Season ${intended} statistics are unavailable.`;
      byId('cast-scope-note').textContent = 'Choose another season to keep browsing.';
    }
  }

  byId('league-archive').hidden = true;
  root.hidden = false;
  document.body.classList.add('cast-test-page');
  if (practice) season.querySelector('option[value="9"]').textContent = 'Season 9 Test';
  try {
    const [data, portraits, classes] = await Promise.all([
      window.leagueResults.load(), fetchJson('/data/character-art.json'), fetchJson('/data/character-classes.json'),
    ]);
    if (!data) throw new Error('No verified league data.');
    league = data;
    assets = { portraits, classes, awards: window.leagueCharacterAwards };
    statControls();
    season.addEventListener('change', () => { resetFilters(); loadScope(); });
    root.querySelector('.cast-toolbar').addEventListener('input', render);
    root.querySelector('.cast-toolbar').addEventListener('change', render);
    const filterToggle = byId('cast-filter-toggle');
    filterToggle.addEventListener('click', () => {
      filterToggle.setAttribute('aria-expanded', String(filterToggle.getAttribute('aria-expanded') === 'false'));
    });
    byId('cast-reset').addEventListener('click', () => { resetFilters(); render(); });
    comparison.addEventListener('toggle', showCompare);
    for (const control of controls) {
      control.addEventListener('click', () => {
        if (control.dataset.discipline === discipline) return;
        discipline = control.dataset.discipline;
        controls.forEach((button) => button.setAttribute('aria-pressed', String(button === control)));
        statControls();
        render();
      });
    }
    await loadScope();
  } catch {
    count.textContent = 'Character statistics could not be loaded. Reload this page to try again.';
  } finally {
    window.hideLoader?.();
  }
}

if (typeof window !== 'undefined') initializeCast();
