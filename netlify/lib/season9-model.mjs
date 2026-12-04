import captainsList from '../../data/captains.json' with { type: 'json' };
import gameRoster from './season9-catalog.json' with { type: 'json' };
import { validateSubmission } from '../../scripts/season9-rules.mjs';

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

function catalog() {
  const characters = gameRoster.builtIn.map(([name, engineName]) => ({
    id: slug(name), name, engineName, captain: captains.has(slug(name)),
  }));
  const miis = [...miiNames].map(([id, name]) => ({ id, name, engineName: null, captain: false, mii: true }));
  const players = [...characters, ...miis];
  if (players.length < 8 * ROSTER_SIZE || new Set(players.map(player => player.id)).size !== players.length) {
    throw new Error('The draft catalog contains incompatible player IDs.');
  }
  return players;
}

export function newSeason() {
  const clubs = DEFAULT_CLUBS.flatMap(([division, names]) =>
    names.map((name, index) => ({ id: `${division}-${index + 1}`, name, division, roster: [] })));
  return {
    id: 'season-9',
    name: 'Season 9',
    clubs,
    catalog: catalog(),
    draft: { order: clubs.map(club => club.id), picks: [], currentClubId: clubs[0].id, complete: false },
    fixtures: [],
    setup: { finalized: false, miiSlots: [], miiAssignments: {} },
  };
}

function verifiedMiiSlots(inventory) {
  if (!Array.isArray(inventory) || new Set(inventory.map(row => row?.avatarId)).size !== inventory.length
      || inventory.some(row => !row || row.avatarId !== row.playerId || !miiNames.has(row.avatarId)
        || miiNames.get(row.avatarId) !== row.name || typeof row.pickerName !== 'string' || !row.pickerName.trim()
        || !Number.isSafeInteger(row.index) || row.index < 0 || !['male', 'female'].includes(row.gender)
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
  const missingCaptain = clubs.filter(item => !item.roster.some(member => member.captain)).length;
  const clubHasCaptain = club.roster.some(member => member.captain);
  const captainCount = state.catalog.filter(item => item.captain).length
    - draft.picks.filter(item => state.catalog.find(member => member.id === item.playerId)?.captain).length;
  if (!clubHasCaptain && !player.captain && club.roster.length === ROSTER_SIZE - 1) {
    throw new Error(`${club.name} needs a captain for its last roster spot.`);
  }
  if (clubHasCaptain && player.captain && captainCount <= missingCaptain) {
    throw new Error('Save the remaining captains for clubs that still need one.');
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
  const club = state.clubs.find(item => item.id === previous.clubId);
  club.roster = club.roster.filter(player => player.id !== previous.playerId);
  state.draft.complete = false;
  state.draft.currentClubId = nextDrafter(state.draft);
  state.fixtures = [];
  if (state.setup) {
    state.setup.finalized = false;
    delete state.setup.miiAssignments[previous.playerId];
  }
}

function scheduleInUse(state) {
  return state.fixtures.some((match, index) => match.scheduledAt || match.locked || match.completed || match.result
    || Object.keys(match.submissions).length || (state.setup && match.slot !== index % 4 + 1));
}

function requireSetup(state) {
  if (!state.setup || !state.draft.complete) throw new Error('Complete the draft before finalizing Season 9 setup.');
}

function chosenAvatars(state, assignments) {
  if (!assignments || typeof assignments !== 'object' || Array.isArray(assignments)) {
    throw new Error('Choose File 1 avatars for the drafted Miis.');
  }
  const drafted = new Set(state.clubs.flatMap(club => club.roster.filter(player => player.mii).map(player => player.id)));
  const slots = new Map(state.setup.miiSlots.map(slot => [slot.avatarId, slot]));
  const chosen = new Map();
  const used = new Set();
  for (const [playerId, avatarId] of Object.entries(assignments)) {
    const slot = slots.get(avatarId);
    if (!drafted.has(playerId) || !slot) throw new Error('Choose an available File 1 avatar for a drafted Mii.');
    if (used.has(slot.engineName)) throw new Error('Choose a different color and gender slot for each drafted Mii.');
    used.add(slot.engineName);
    chosen.set(playerId, slot);
  }
  return { drafted, chosen };
}

function assignMiis(state, assignments) {
  requireSetup(state);
  const { chosen } = chosenAvatars(state, assignments);
  const previous = state.setup.miiAssignments;
  if (chosen.size === Object.keys(previous).length && [...chosen].every(([id, slot]) => previous[id] === slot.avatarId)) return;
  if (scheduleInUse(state)) throw new Error('Mii assignments are locked because the schedule is already in use.');
  state.setup.miiAssignments = Object.fromEntries([...chosen].map(([id, slot]) => [id, slot.avatarId]));
  state.setup.finalized = false;
  state.fixtures = [];
}

function finalizeSetup(state, clubs = state.clubs) {
  requireSetup(state);
  const { drafted, chosen } = chosenAvatars(state, state.setup.miiAssignments);
  if (chosen.size !== drafted.size) throw new Error('Assign a verified File 1 avatar to every drafted Mii.');
  const byId = Array.isArray(clubs) ? new Map(clubs.map(club => [club?.id, club?.division])) : new Map();
  if (!Array.isArray(clubs) || clubs.length !== 8 || byId.size !== 8
      || state.clubs.some(club => !DIVISIONS.includes(byId.get(club.id)))
      || DIVISIONS.some(division => clubs.filter(club => club.division === division).length !== 4)) {
    throw new Error('Place four of the existing clubs in each division.');
  }
  const rosterChanged = player => {
    const slot = chosen.get(player.id);
    return slot && (slot.engineName !== player.engineName || slot.pickerName !== player.miiAvatar?.pickerName
      || slot.avatarId !== player.miiAvatar?.avatarId);
  };
  if (state.setup.finalized && state.clubs.every(club =>
    byId.get(club.id) === club.division && !club.roster.some(rosterChanged))) return;
  if (scheduleInUse(state)) throw new Error('Season setup is locked because the schedule is already in use.');
  state.clubs = state.clubs.map(club => ({
    ...club,
    division: byId.get(club.id),
    roster: club.roster.map(player => {
      const slot = chosen.get(player.id);
      return slot ? { ...player, engineName: slot.engineName,
        miiAvatar: { avatarId: slot.avatarId, name: slot.name, pickerName: slot.pickerName } } : player;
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
  if (!club.roster.some(player => player.id === checked.submission.battingOrder[0] && player.captain)) {
    throw new Error('Put an eligible captain first in the batting order for AutoPlay.');
  }
  match.submissions[side] = checked.submission;
}

export function applyAction(previous, { action, ...args }) {
  const state = structuredClone(previous);
  switch (action) {
    case 'configure': configure(state, args.clubs, args.order); break;
    case 'pick': pick(state, args.playerId); break;
    case 'undo': undo(state); break;
    case 'assign-miis': assignMiis(state, args.assignments); break;
    case 'finalize-setup': finalizeSetup(state, args.clubs); break;
    case 'reschedule': reschedule(fixture(state, args.matchId), args.scheduledAt); break;
    case 'move': move(state, fixture(state, args.matchId), args.direction); break;
    case 'submit': submit(state, fixture(state, args.matchId), args.side, args.submission); break;
    default: throw new Error('Choose a season action.');
  }
  return state;
}
