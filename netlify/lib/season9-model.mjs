import captainsList from '../../data/captains.json' with { type: 'json' };
import mockPlayers from '../../data/players.json' with { type: 'json' };
import gameRoster from './season9-catalog.json' with { type: 'json' };
import { MAX_MIIS_PER_TEAM, validateSubmission } from '../../scripts/season9-rules.mjs';

const ROSTER_SIZE = 9;
const DIVISIONS = ['east', 'west'];
const DEFAULT_CLUBS = [
  ['east', ['HarryKirch', 'Julian', 'BenR', 'Carby']],
  ['west', ['BenT', 'Jmo', 'Kircher', 'Tom']],
];

// Season 8 as recorded in Matches, in home-first fixture order.
const MATCH_NIGHTS = [
  'E1E2 E3E4 W1W2 W3W4',
  'E1W1 W3E3 W4E2 W2E4',
  'E2E3 W3W2 W1W4 E4E1',
  'E3W4 E2W3 W2E1 E4W1',
  'W4W2 E3E1 E2E4 W3W1',
  'E1W3 E2W2 W1E3 E4W4',
  'E2E1 E4E3 W2W1 W4W3',
  'W4E1 W1E2 E3W2 W3E4',
  'E1E4 E3E2 W1W3 W2W4',
  'E4E2 W2W3 E1E3 W4W1',
];

function slug(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

const captains = new Set(captainsList.map(slug));
const miiNames = new Map(gameRoster.miis.map(name => [slug(name), name]));
const miiEngineSlots = new Set(gameRoster.miiEngineSlots);
const builtInEngineNames = new Map(gameRoster.builtIn);
const SLOT_PATTERN = /^(.+) Mii (Male|Female)$/;

function catalog() {
  const players = mockPlayers.map(name => {
    const id = slug(name);
    const match = SLOT_PATTERN.exec(name);
    if (!match) return { id, name, engineName: builtInEngineNames.get(name), captain: captains.has(id) };
    const [, color, label] = match;
    const gender = label.toLowerCase();
    const engineName = `${color} Mii${gender === 'female' ? ' (F)' : ''}`;
    if (!miiEngineSlots.has(engineName)) throw new Error(`The mock draft slot ${name} has no game character.`);
    return { id, name, engineName, captain: false, mii: true, color, gender };
  });
  if (players.length < 8 * ROSTER_SIZE || new Set(players.map(player => player.id)).size !== players.length
    || players.some(player => !player.id || !player.engineName)
    || new Set(players.map(player => player.engineName)).size !== players.length) {
    throw new Error('The draft catalog contains incompatible player IDs.');
  }
  return players;
}

export class MiiDraftMigrationError extends Error {}

export function migrateMiiDraft(state) {
  if (state.miiDraftVersion === 2) return state;
  const nextCatalog = catalog();
  const previousCatalog = new Map(state.catalog.map(player => [player.id, player]));
  const compatible = new Set(nextCatalog.filter(player => !player.mii).map(player => player.id));
  if (state.draft.picks.some(pick => previousCatalog.get(pick.playerId)?.mii || !compatible.has(pick.playerId))
    || state.setup.finalized || Object.keys(state.setup.miiAssignments).length || state.fixtures.length) {
    throw new MiiDraftMigrationError('This draft already includes old-format Mii or match data. Review it before changing to slot picks.');
  }
  return { ...state, miiDraftVersion: 2, catalog: nextCatalog };
}

export function newSeason() {
  const clubs = DEFAULT_CLUBS.flatMap(([division, names]) =>
    names.map((name, index) => ({ id: `${division}-${index + 1}`, name, division, roster: [] })));
  return {
    id: 'season-9',
    name: 'Season 9',
    miiDraftVersion: 2,
    clubs,
    catalog: catalog(),
    draft: { order: clubs.map(club => club.id), picks: [], currentClubId: clubs[0].id, complete: false },
    fixtures: [],
    setup: { finalized: false, miiSlots: [], miiAssignments: {} },
  };
}

function verifiedMiiSlots(inventory) {
  const draftIds = new Set(catalog().map(player => player.id));
  const shortText = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 80
    && !/[\u0000-\u001f\u007f]/.test(value);
  if (!Array.isArray(inventory) || inventory.length > 100 || new Set(inventory.map(row => row?.avatarId)).size !== inventory.length
      || inventory.some(row => !row || row.avatarId !== row.playerId || typeof row.avatarId !== 'string'
        || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row.avatarId) || row.avatarId.length > 100 || draftIds.has(row.avatarId)
        || !shortText(row.name) || row.name !== row.name.trim() || !shortText(row.pickerName)
        || (miiNames.has(row.avatarId) && miiNames.get(row.avatarId) !== row.name)
        || (miiNames.has(slug(row.name)) && slug(row.name) !== row.avatarId)
        || !Number.isSafeInteger(row.index) || row.index < 0 || row.index > 99 || !['male', 'female'].includes(row.gender)
        || !miiEngineSlots.has(row.engineName) || row.engineName !== `${row.color} Mii${row.gender === 'female' ? ' (F)' : ''}`)
      || new Set(inventory.map(row => row.index)).size !== inventory.length) {
    throw new Error('File 1 returned an invalid Mii inventory.');
  }
  return inventory.map(({ avatarId, playerId, name, pickerName, engineName, color, gender, index }) =>
    ({ avatarId, playerId, name, pickerName, engineName, color, gender, index }));
}

export function refreshMiiInventory(state, miiInventory) {
  if (!state.setup) return state;
  return { ...state, setup: { ...state.setup, miiSlots: verifiedMiiSlots(miiInventory) } };
}

export function miiDraftQueue(state) {
  const players = new Map(state.catalog.filter(player => player.mii).map(player => [player.id, player]));
  return state.draft.picks.flatMap(({ clubId, playerId }) => {
    const slot = players.get(playerId);
    return slot ? [{
      slotId: slot.id, clubId, name: slot.name, engineName: slot.engineName, color: slot.color, gender: slot.gender,
      avatarId: state.setup.miiAssignments[slot.id] ?? null,
    }] : [];
  });
}

function nextDrafter(draft) {
  const size = draft.order.length;
  const round = Math.floor(draft.picks.length / size);
  if (round === ROSTER_SIZE) return null;
  const slot = draft.picks.length % size;
  return draft.order[round % 2 === 0 ? slot : size - slot - 1];
}

function generateFixtures(clubs) {
  const slots = new Map(DIVISIONS.flatMap(division => clubs.filter(club => club.division === division)
    .map((club, index) => [`${division[0].toUpperCase()}${index + 1}`, club.id])));
  return MATCH_NIGHTS.flatMap((pairs, index) => pairs.split(' ').map((pair, game) => ({
    id: `s9-${String(index * 4 + game + 1).padStart(2, '0')}`,
    week: Math.floor(index / 2) + 1,
    night: (index % 2) + 1,
    slot: game + 1,
    homeId: slots.get(pair.slice(0, 2)),
    awayId: slots.get(pair.slice(2)),
    scheduledAt: null,
    submissions: {},
  })));
}

function configure(state, clubs, order) {
  if (state.draft.picks.length) throw new Error('The draft order is locked after the first pick.');
  if (state.setup && Array.isArray(clubs)) {
    const defaults = new Map(state.clubs.map(club => [club.id, club.division]));
    if (clubs.some(club => !defaults.has(club?.id))) throw new Error('Keep the eight existing club IDs.');
    clubs = clubs.map(club => ({ ...club, division: club.division ?? defaults.get(club.id) }));
  }
  if (!Array.isArray(clubs) || clubs.length !== 8 || clubs.some(club =>
    typeof club?.id !== 'string' || !/^[a-z0-9-]+$/.test(club.id)
    || typeof club.name !== 'string' || !club.name.trim() || club.name.trim().length > 60
    || !DIVISIONS.includes(club.division))
    || DIVISIONS.some(division => clubs.filter(club => club.division === division).length !== 4)
    || new Set(clubs.map(club => club.name.trim().toLowerCase())).size !== clubs.length) {
    throw new Error('Name eight different clubs and place four in each division.');
  }
  const clubIds = new Set(clubs.map(club => club.id));
  if (!Array.isArray(order) || clubIds.size !== clubs.length || order.length !== clubs.length
      || new Set(order).size !== order.length || order.some(id => !clubIds.has(id))) {
    throw new Error('Place each of the eight clubs in the draft order once.');
  }
  state.clubs = clubs.map(({ id, name, division }) => ({ id, name: name.trim(), division, roster: [] }));
  state.draft.order = [...order];
  state.draft.currentClubId = nextDrafter(state.draft);
}

function pick(state, playerId) {
  const { draft, clubs } = state;
  if (draft.complete) throw new Error('All eight rosters are full.');
  const player = state.catalog.find(item => item.id === playerId);
  if (!player || draft.picks.some(item => item.playerId === playerId)) {
    throw new Error('Choose an available player.');
  }
  const club = clubs.find(item => item.id === draft.currentClubId);
  if (player.mii && club.roster.filter(member => member.mii).length >= MAX_MIIS_PER_TEAM) {
    throw new Error(`A team can draft up to ${MAX_MIIS_PER_TEAM} Miis. Choose a built-in player for the last roster spot.`);
  }
  club.roster.push(player);
  draft.picks.push({ clubId: club.id, playerId });
  draft.currentClubId = nextDrafter(draft);
  if (draft.currentClubId === null) {
    draft.complete = true;
  }
}

function undo(state) {
  if (scheduleInUse(state)) {
    throw new Error('The schedule is already in use.');
  }
  const previous = state.draft.picks.pop();
  if (!previous) throw new Error('There are no picks to undo.');
  // Finalized clubs use avatars' official identities. Restore the original slot cards when reopening the draft.
  const catalogById = new Map(state.catalog.map(player => [player.id, player]));
  for (const club of state.clubs) {
    club.roster = state.draft.picks.filter(pick => pick.clubId === club.id).map(pick => catalogById.get(pick.playerId));
  }
  state.draft.complete = false;
  state.draft.currentClubId = nextDrafter(state.draft);
  state.fixtures = [];
  if (state.setup) {
    state.setup.finalized = false;
    delete state.setup.miiAssignments[previous.playerId];
  }
}

export function canResetDraft(state) {
  return !state.setup.finalized && state.fixtures.length === 0 && !state.attempt && !state.runner;
}

function resetDraft(state) {
  if (!canResetDraft(state)) throw new Error('A finalized draft or a season with matches cannot be reset.');
  state.clubs.forEach(club => { club.roster = []; });
  state.draft.picks = [];
  state.draft.complete = false;
  state.draft.currentClubId = nextDrafter(state.draft);
  state.setup.miiAssignments = {};
}

function scheduleInUse(state) {
  return state.fixtures.some((match, index) => match.scheduledAt || match.locked || match.completed || match.result
    || Object.keys(match.submissions).length || (state.setup && match.slot !== index % 4 + 1));
}

function requireSetup(state) {
  if (!state.setup || !state.draft.complete) throw new Error('Complete the draft before finalizing Season 9 setup.');
}

function requireMiiDraftOpen(state) {
  requireSetup(state);
  if (state.setup.finalized || scheduleInUse(state)) throw new Error('The Mii draft is locked.');
}

function chooseMii(state, slotId, avatarId) {
  requireMiiDraftOpen(state);
  const nextPick = miiDraftQueue(state).find(pick => !pick.avatarId);
  if (!nextPick || nextPick.slotId !== slotId) throw new Error('Choose the avatar for the next slot in Mii pick order.');
  if (!state.setup.miiSlots.some(avatar => avatar.avatarId === avatarId)) throw new Error('Choose an available File 1 avatar.');
  if (Object.values(state.setup.miiAssignments).includes(avatarId)) throw new Error('That avatar was already drafted.');
  state.setup.miiAssignments[slotId] = avatarId;
}

function undoMii(state) {
  requireMiiDraftOpen(state);
  const lastPick = miiDraftQueue(state).findLast(pick => pick.avatarId);
  if (!lastPick) throw new Error('There are no Mii picks to undo.');
  delete state.setup.miiAssignments[lastPick.slotId];
}

function lockRosterPlayer(slot, avatar) {
  return {
    ...slot,
    id: avatar.avatarId, name: avatar.name,
    draftSlotId: slot.id, draftSlotName: slot.name,
    miiAvatar: {
      avatarId: avatar.avatarId, name: avatar.name, pickerName: avatar.pickerName, index: avatar.index,
      color: avatar.color, gender: avatar.gender, engineName: avatar.engineName,
    },
  };
}

function finalizeSetup(state, clubs = state.clubs) {
  requireSetup(state);
  const inventory = new Map(state.setup.miiSlots.map(avatar => [avatar.avatarId, avatar]));
  const queue = miiDraftQueue(state);
  const chosen = new Map(queue.map(pick => [pick.slotId, inventory.get(pick.avatarId)]));
  if ([...chosen.values()].some(avatar => !avatar) ||
      new Set(queue.map(pick => pick.avatarId)).size !== queue.length) {
    throw new Error('Choose a different verified File 1 avatar for every drafted Mii slot.');
  }
  const byId = Array.isArray(clubs) ? new Map(clubs.map(club => [club?.id, club?.division])) : new Map();
  if (!Array.isArray(clubs) || clubs.length !== 8 || byId.size !== 8
      || state.clubs.some(club => !DIVISIONS.includes(byId.get(club.id)))
      || DIVISIONS.some(division => clubs.filter(club => club.division === division).length !== 4)) {
    throw new Error('Place four of the existing clubs in each division.');
  }
  if (state.setup.finalized && state.clubs.every(club => byId.get(club.id) === club.division)) return;
  if (scheduleInUse(state)) throw new Error('Season setup is locked because the schedule is already in use.');
  const players = new Map(state.catalog.map(player => [player.id, player]));
  state.clubs = state.clubs.map(club => ({
    ...club,
    division: byId.get(club.id),
    roster: state.draft.picks.filter(pick => pick.clubId === club.id).map(({ playerId }) => {
      const slot = players.get(playerId);
      return slot.mii ? lockRosterPlayer(slot, chosen.get(playerId)) : slot;
    }),
  }));
  state.setup.finalized = true;
  state.fixtures = generateFixtures(state.clubs);
}

function fixture(state, matchId) {
  const match = state.fixtures.find(item => item.id === matchId);
  if (!match) throw new Error('Choose a matchup from the generated schedule.');
  return match;
}

function reschedule(match, scheduledAt) {
  if (scheduledAt === null || scheduledAt === '') {
    match.scheduledAt = null;
    return;
  }
  if (typeof scheduledAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(scheduledAt)) {
    throw new Error('Choose a valid date and time.');
  }
  const utcCheck = new Date(scheduledAt);
  if (!Number.isFinite(utcCheck.getTime()) || utcCheck.toISOString() !== scheduledAt) {
    throw new Error('Choose a valid date and time.');
  }
  match.scheduledAt = scheduledAt;
}

function move(state, match, direction) {
  if (!['earlier', 'later'].includes(direction)) throw new Error('Choose earlier or later.');
  if (match.locked) throw new Error('This game is locked in its match-night slot.');
  const targetSlot = match.slot + (direction === 'earlier' ? -1 : 1);
  const neighbor = state.fixtures.find(item =>
    item.week === match.week && item.night === match.night && item.slot === targetSlot);
  if (!neighbor) throw new Error('A game can only move within its match night.');
  if (neighbor.locked) throw new Error('A game cannot move past a locked game.');
  neighbor.slot = match.slot;
  match.slot = targetSlot;
}

function submit(state, match, side, submission) {
  if (match.locked) throw new Error('Both cards are locked for this game.');
  if (!['home', 'away'].includes(side) || side !== submission?.side
      || !Array.isArray(submission.battingOrder) || !Array.isArray(submission.pitchingOrder)) {
    throw new Error('Submit the match side and both player orders.');
  }
  const club = state.clubs.find(item => item.id === match[`${side}Id`]);
  const checked = validateSubmission(submission, club.roster);
  if (!checked.ok) throw new Error(checked.errors.join(' '));
  if (checked.submission.lineup.filter(player => player.mii).length > MAX_MIIS_PER_TEAM) {
    throw new Error(`A lineup can field up to ${MAX_MIIS_PER_TEAM} Miis.`);
  }
  match.submissions[side] = checked.submission;
}

export function applyAction(previous, { action, ...args }) {
  const state = structuredClone(previous);
  switch (action) {
    case 'configure': configure(state, args.clubs, args.order); break;
    case 'pick': pick(state, args.playerId); break;
    case 'undo': undo(state); break;
    case 'reset-draft': resetDraft(state); break;
    case 'choose-mii': chooseMii(state, args.slotId, args.avatarId); break;
    case 'undo-mii': undoMii(state); break;
    case 'finalize-setup': finalizeSetup(state, args.clubs); break;
    case 'reschedule': reschedule(fixture(state, args.matchId), args.scheduledAt); break;
    case 'move': move(state, fixture(state, args.matchId), args.direction); break;
    case 'submit': submit(state, fixture(state, args.matchId), args.side, args.submission); break;
    default: throw new Error('Choose a season action.');
  }
  return state;
}
