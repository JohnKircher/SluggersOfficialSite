import { ROSTER_SIZE, chemistryWithRoster } from '../scripts/mock-draft.mjs';

const nameForChemistry = player => player.draftSlotName ?? player.name;

export function availableDraftPlayers(state, chemistry, query = '', filter = 'all') {
  const { clubs, draft, catalog } = state;
  const current = clubs.find(({ id }) => id === draft.currentClubId);
  if (!current || draft.complete) return { all: [], options: [] };
  const chosen = new Set(draft.picks.map(({ playerId }) => playerId));
  const available = catalog.filter(({ id }) => !chosen.has(id));
  const hasCaptain = current.roster.some(({ captain }) => captain);
  const missingCaptains = clubs.filter(club => !club.roster.some(({ captain }) => captain)).length;
  const captainRequired = !hasCaptain && current.roster.length === ROSTER_SIZE - 1;
  const reserveCaptains = hasCaptain && available.filter(({ captain }) => captain).length <= missingCaptains;
  const all = available.filter(({ captain }) => (!captainRequired || captain) && (!reserveCaptains || !captain));
  const roster = current.roster.map(nameForChemistry);
  const needle = query.trim().toLowerCase();
  const options = all.filter(player => player.name.toLowerCase().includes(needle))
    .map(player => ({ player, links: chemistryWithRoster(chemistry ?? {}, nameForChemistry(player), roster) }))
    .filter(({ links }) => filter === 'all' || links[filter]?.length > 0)
    .sort((a, b) => (b.links.good.length - b.links.bad.length) - (a.links.good.length - a.links.bad.length)
      || a.player.name.localeCompare(b.player.name));
  return { all, captainRequired, options };
}

export function orderedMiiPicks({ draft, catalog, setup }) {
  const players = new Map(catalog.map(player => [player.id, player]));
  const queue = new Map((setup?.miiQueue ?? []).map(entry => [entry.slotId, entry]));
  return draft.picks.flatMap(({ clubId, playerId }, index) => {
    const player = players.get(playerId);
    if (!player?.mii) return [];
    const entry = queue.get(playerId) ?? {
      slotId: playerId, clubId, name: player.name, color: player.color, gender: player.gender,
      avatarId: setup?.miiAssignments?.[playerId] ?? null,
    };
    return [{ ...entry, pick: index + 1 }];
  });
}

export function availableAvatars(slots, queue) {
  const spent = new Set(queue.map(({ avatarId }) => avatarId).filter(Boolean));
  return slots.filter(avatar => !spent.has(avatar.avatarId));
}

function element(tag, className, ...contents) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...contents.filter(item => item !== null && item !== undefined));
  return node;
}

export function createOfficialDraftBoard({ chemistry, getState, perform, portrait }) {
  const byId = id => document.getElementById(id);
  const turnHeading = byId('draft-turn');
  const rosterTabs = byId('draft-teams');
  const chemistryFilter = byId('catalog-chemistry');
  const search = byId('catalog-search');
  let viewedClubId;
  let previousPickCount;
  let previousClubId;

  function face(player) {
    return portrait(player);
  }

  function chemistryChips(links, roster) {
    if (!links.good.length && !links.bad.length) return null;
    const groups = [['good', 'Good chemistry'], ['bad', 'Hate links']]
      .filter(([kind]) => links[kind].length)
      .map(([kind, label]) => {
        const chips = links[kind].map(name => {
          const player = roster.find(entry => nameForChemistry(entry) === name) ?? { name };
          return element('li', '', face(player), element('span', '', name));
        });
        return element('div', `mock-chem-group mock-chem-${kind}`, element('p', '', label), element('ul', '', ...chips));
      });
    return element('div', 'mock-chem-links', ...groups);
  }

  function playerCard(player, { action, label, tagline, links, roster = [] }) {
    const add = element('span', 'mock-add', '+');
    add.setAttribute('aria-hidden', 'true');
    const caption = element('span', 'mock-player-caption', element('span', '', player.name,
      tagline ? element('small', '', tagline) : null), add);
    const pick = element('button', 'mock-player', element('span', 'mock-player-art', face(player)), caption);
    pick.type = 'button';
    pick.setAttribute('aria-label', label);
    pick.addEventListener('click', action);
    return element('article', 'mock-player-card', pick, links ? chemistryChips(links, roster) : null);
  }

  function renderCandidates() {
    const state = getState();
    if (!state) return;
    const { draft, clubs, catalog } = state;
    const current = clubs.find(({ id }) => id === draft.currentClubId);
    const available = byId('draft-available');
    const note = byId('draft-note');
    const board = byId('catalog');
    if (!current || draft.complete) {
      available.textContent = `${catalog.length - draft.picks.length} players left unpicked`;
      note.textContent = 'Select a team above to review its picks.';
      board.replaceChildren();
      return;
    }
    const { all, captainRequired, options } = availableDraftPlayers(state, chemistry, search.value, chemistryFilter.value);
    available.textContent = `${options.length} of ${all.length} available players`;
    note.textContent = captainRequired ? `${current.name} needs a captain for the last roster spot.`
      : !chemistry ? 'Chemistry is temporarily unavailable.'
        : current.roster.length ? `Chemistry is based on ${current.name}’s current roster.` : `Choose a player for ${current.name}.`;
    board.replaceChildren(...(options.length ? options.map(({ player, links }) => playerCard(player, {
      label: `Draft ${player.name} for ${current.name}`, tagline: player.captain ? 'Captain' : player.mii ? 'Mii slot' : '',
      links, roster: current.roster,
      action: async event => {
        const index = [...board.querySelectorAll('button')].indexOf(event.currentTarget);
        const saved = await perform('pick', { playerId: player.id, expectedPick: draft.picks.length }, `${player.name} drafted by ${current.name}.`);
        if (saved && event.detail === 0) {
          const options = board.querySelectorAll('button');
          (options[Math.min(index, options.length - 1)] ?? turnHeading).focus({ preventScroll: true });
        }
      },
    })) : [element('p', 'mock-empty', 'No available players match these filters.')]));
  }

  function renderDraft() {
    const state = getState();
    if (!state) return;
    const { draft, clubs } = state;
    const maximum = clubs.length * ROSTER_SIZE;
    const current = clubs.find(({ id }) => id === draft.currentClubId);
    const round = Math.floor(draft.picks.length / clubs.length);
    const nextRound = Math.floor((draft.picks.length + 1) / clubs.length);
    const nextPosition = (draft.picks.length + 1) % clubs.length;
    const nextId = nextRound % 2 === 0 ? draft.order[nextPosition] : draft.order[clubs.length - 1 - nextPosition];
    const nextClub = draft.picks.length + 1 < maximum ? clubs.find(({ id }) => id === nextId) : null;
    const changed = previousPickCount !== draft.picks.length || previousClubId !== current?.id;
    if (!viewedClubId || changed) viewedClubId = current?.id ?? draft.picks.at(-1)?.clubId ?? draft.order[0];
    previousPickCount = draft.picks.length;
    previousClubId = current?.id;
    const selected = clubs.find(({ id }) => id === viewedClubId) ?? clubs[0];
    const roster = selected?.roster ?? [];
    turnHeading.textContent = current && !draft.complete ? `${current.name} is on the clock` : 'Draft complete';
    byId('draft-round').textContent = draft.complete ? `${ROSTER_SIZE} rounds finished` : `Round ${round + 1} of ${ROSTER_SIZE}`;
    byId('draft-next').textContent = draft.complete ? `All ${clubs.length} teams have ${ROSTER_SIZE} players.`
      : `Pick ${draft.picks.length + 1} of ${maximum}${nextClub ? ` · Next up: ${nextClub.name}` : ''}`;
    byId('draft-progress-text').textContent = `${draft.picks.length} / ${maximum} picks made`;
    byId('draft-progress').max = maximum;
    byId('draft-progress').value = draft.picks.length;
    byId('mii-next-link').hidden = !draft.complete;
    search.disabled = draft.complete;
    chemistryFilter.disabled = draft.complete || !chemistry;
    rosterTabs.replaceChildren(...draft.order.map((id, index) => {
      const club = clubs.find(team => team.id === id);
      const tab = element('button', `mock-team${current?.id === id ? ' mock-on-clock' : ''}`,
        element('span', 'mock-team-order', String(index + 1)), element('span', 'mock-team-name', club.name),
        element('span', 'mock-team-count', `${club.roster.length}/${ROSTER_SIZE}`));
      tab.type = 'button';
      tab.setAttribute('aria-pressed', String(selected?.id === id));
      tab.addEventListener('click', () => {
        viewedClubId = id;
        renderDraft();
        rosterTabs.children[index].focus({ preventScroll: true });
      });
      return tab;
    }));
    byId('draft-roster-title').textContent = selected ? `${selected.name} roster` : 'Team Roster';
    byId('draft-roster-count').textContent = `${roster.length}/${ROSTER_SIZE}`;
    const names = roster.map(nameForChemistry);
    byId('draft-roster').replaceChildren(...Array.from({ length: ROSTER_SIZE }, (_, index) => {
      const player = roster[index];
      return player ? element('li', '', element('div', 'mock-roster-player', face(player), element('span', '', player.name)),
        chemistryChips(chemistryWithRoster(chemistry ?? {}, nameForChemistry(player), names), roster))
        : element('li', 'mock-unfilled', 'Open roster spot');
    }));
    const miiPicks = orderedMiiPicks(state);
    byId('draft-mii-count').textContent = miiPicks.length;
    byId('draft-mii-empty').hidden = miiPicks.length > 0;
    byId('draft-miis').replaceChildren(...miiPicks.map(entry => element('li', '', face({ id: entry.slotId, name: entry.name }),
      element('div', '', element('strong', '', entry.name),
        element('span', '', `${clubs.find(({ id }) => id === entry.clubId)?.name ?? ''} · Pick ${entry.pick}`)))));
    renderCandidates();
  }

  function renderMiiDraft() {
    const state = getState();
    const { clubs, setup } = state;
    if (!setup) return;
    const queue = orderedMiiPicks(state);
    const assigned = queue.filter(({ avatarId }) => avatarId).length;
    const turn = queue.find(({ avatarId }) => !avatarId);
    const avatars = new Map(setup.miiSlots.map(avatar => [avatar.avatarId, avatar]));
    const options = turn ? availableAvatars(setup.miiSlots, queue) : [];
    const teamName = id => clubs.find(team => team.id === id)?.name ?? '';
    const heading = byId('mii-turn');
    byId('mii-progress').textContent = `${assigned} / ${queue.length} Mii avatars chosen`;
    byId('mii-queue-count').textContent = queue.length;
    byId('undo-mii').disabled = !assigned || Boolean(setup.finalized);
    byId('reload-miis').disabled = Boolean(setup.finalized);
    heading.textContent = turn ? `${teamName(turn.clubId)} chooses next` : 'Mii avatar draft complete';
    byId('mii-note').textContent = turn
      ? options.length ? `Choose an available File 1 avatar for ${turn.name}.`
        : state.miiInventoryError || 'No unassigned File 1 avatars are available. Refresh File 1 Miis on the Dolphin PC.'
      : setup.finalized ? 'Divisions and the regular-season schedule are set.' : 'Continue to East and West divisions.';
    byId('mii-candidates').replaceChildren(...options.map(avatar => playerCard({ ...avatar, id: avatar.avatarId }, {
      label: `Choose ${avatar.name} for ${turn.name} on ${teamName(turn.clubId)}`,
      action: async event => {
        const saved = await perform('choose-mii', { slotId: turn.slotId, avatarId: avatar.avatarId }, `${avatar.name} chosen by ${teamName(turn.clubId)}.`);
        if (saved && event.detail === 0) heading.focus({ preventScroll: true });
      },
    })));
    byId('mii-list').replaceChildren(...queue.map(entry => {
      const avatar = avatars.get(entry.avatarId);
      const slot = { id: entry.slotId, name: entry.name };
      const message = avatar ? `Pick ${entry.pick} · ${avatar.name}`
        : entry.avatarId ? `Pick ${entry.pick} · Avatar saved`
          : `Pick ${entry.pick} · ${entry.slotId === turn?.slotId ? 'On the clock' : 'Waiting'}`;
      const row = element('li', '', face(avatar ? { ...avatar, id: avatar.avatarId } : slot),
        element('div', '', element('strong', '', `${teamName(entry.clubId)} · ${entry.name}`), element('span', '', message)));
      if (entry.slotId === turn?.slotId) row.setAttribute('aria-current', 'step');
      return row;
    }));
  }

  search.addEventListener('input', renderCandidates);
  chemistryFilter.addEventListener('change', renderCandidates);
  byId('undo-mii').addEventListener('click', () => perform('undo-mii', {}, 'Last Mii avatar reopened.'));
  return { renderDraft, renderMiiDraft };
}
