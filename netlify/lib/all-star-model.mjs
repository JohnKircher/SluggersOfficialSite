import { isDeepStrictEqual } from 'node:util';
import selectedPool from './all-star-pool.json' with { type: 'json' };
import gameRoster from './season9-catalog.json' with { type: 'json' };
import { CLASSES, STAT_RULES, TRAJECTORIES, validateSubmission } from '../../scripts/season9-rules.mjs';
import { retainsResultHistory, validateResultSnapshot } from './league-results.mjs';

export const EVENT_ID = 'all-star-2026';
export const EVENT_LABEL = '2026 All-Star Series';
export const STADIUM = Object.freeze({
  id: 'mario-stadium-night', label: 'Mario Stadium (Night)', venue: 'Mario Stadium', family: 'mario-stadium', time: 'night',
});
const ICE_GARDEN = Object.freeze({
  id: 'peach-ice-garden-day', label: 'Peach Ice Garden (Day)', venue: 'Peach Ice Garden', family: 'peach-ice-garden', time: 'day',
});
function gameRules(game) {
  return game.id === 'a26-03' ? { stadium: ICE_GARDEN, innings: 9 } : { stadium: STADIUM, innings: 7 };
}
export const LIMITS = Object.freeze({ roster: 9, stars: 3, points: 60, class: 2, trajectory: 2 });
const SIDES = ['home', 'away'];
// The first draft pick is independent of home field in the series.
const DRAFT_ORDER = Object.freeze(['jmo', 'carby']);
const TEAMS = [
  { id: 'carby', name: 'Team Carby', captain: 'Carby', members: ['Carby', 'BenT', 'Julian', 'Kircher'] },
  { id: 'jmo', name: 'Team Jmo', captain: 'Jmo', members: ['Jmo', 'HarryKirch', 'Tom', 'BenR'] },
];
const ID_ALIASES = new Map([['pianta', 'Pianta'], ['king-k-rool', 'King K Rool']]);
const engines = new Map(gameRoster.builtIn);
const miiSlotOptions = gameRoster.miiEngineSlots.map(engineName => {
  const [, color, female] = /^(.*) Mii( \(F\))?$/.exec(engineName);
  return { color, gender: female ? 'female' : 'male' };
});
const miiSlotKey = (color, gender) => `${color}:${gender}`;
const miiSlots = new Map(miiSlotOptions.map(slot => [miiSlotKey(slot.color, slot.gender), slot]));
const pool = selectedPool.map(player => {
  if (player.mii) return player;
  const canonical = ID_ALIASES.get(player.id) ?? player.name;
  const engineName = engines.get(canonical);
  if (!engineName) throw new Error(`Missing game character for ${player.name}.`);
  return { ...player, engineName };
});

export class AllStarError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function fail(status, message) {
  throw new AllStarError(status, message);
}

export function newAllStarEvent() {
  return {
    id: EVENT_ID,
    teams: TEAMS.map(team => ({ ...structuredClone(team), roster: [] })),
    picks: [],
    games: Array.from({ length: 3 }, (_, index) => ({
      id: `a26-0${index + 1}`, number: index + 1,
      homeId: TEAMS[index % 2].id, awayId: TEAMS[(index + 1) % 2].id, submissions: {},
    })),
    results: null,
    mvpOverrides: {},
  };
}

function getTeam(event, id) {
  return event.teams.find(team => team.id === id);
}

function getGame(event, id) {
  return event.games.find(game => game.id === id) ?? fail(404, 'Choose a game in this All-Star series.');
}

function draftComplete(event) {
  return event.picks.length === LIMITS.roster * TEAMS.length;
}

function currentTeamId(event) {
  return draftComplete(event) ? null : DRAFT_ORDER[event.picks.length % DRAFT_ORDER.length];
}

function draftedMiis(event) {
  return event.teams.flatMap(team => team.roster.filter(player => player.mii));
}

function miiSetupLocked(event) {
  return Boolean(event.results || event.games.some(game => game.claimId || game.queued));
}

function miiSetupReady(miis) {
  // Previously drafted series can still use the named avatars' original File 1 slots.
  return miis.every(player => !player.miiSlot) || miis.every(player => player.miiSlot);
}

function saveMiiSetup(event, assignments) {
  if (!draftComplete(event)) fail(409, 'Complete the draft before assigning Mii chemistry slots.');
  if (miiSetupLocked(event)) fail(409, 'Mii chemistry slots are locked when a game is queued or played.');

  const miis = draftedMiis(event);
  if (!miis.length || !Array.isArray(assignments) || assignments.length !== miis.length) {
    fail(422, 'Choose a color and gender for every drafted Mii.');
  }
  const drafted = new Set(miis.map(player => player.id));
  const assigned = new Map();
  for (const row of assignments) {
    if (!drafted.has(row?.playerId) || assigned.has(row.playerId)) fail(422, 'Choose each drafted Mii once.');
    if (typeof row.color !== 'string' || typeof row.gender !== 'string') fail(422, 'Choose a supported Mii color and gender.');
    const key = miiSlotKey(row.color, row.gender);
    const slot = miiSlots.get(key);
    if (!slot) fail(422, 'Choose a supported Mii color and gender.');
    assigned.set(row.playerId, slot);
  }

  const updated = player => assigned.has(player.id) ? { ...player, miiSlot: assigned.get(player.id) } : player;
  for (const team of event.teams) team.roster = team.roster.map(updated);
  for (const game of event.games) {
    for (const side of SIDES) {
      const card = game.submissions[side];
      if (card) card.lineup = card.lineup.map(updated);
    }
  }
}

function resultsWithAwards(event) {
  const matches = event.results?.snapshot.matches ?? [];
  return matches.map(({ attemptId, ...match }) => ({
    ...match, mvp: Object.hasOwn(event.mvpOverrides, match.matchId) ? event.mvpOverrides[match.matchId] : match.mvp ?? null,
  }));
}

function standingsFor(event, matches) {
  const rows = new Map(event.teams.map(({ id, name }) => [id, { id, name, wins: 0, losses: 0, runsFor: 0, runsAgainst: 0 }]));
  for (const { teams } of matches) {
    for (const [index, team] of teams.entries()) {
      const other = teams[1 - index];
      const standing = rows.get(team.clubId);
      standing.runsFor += team.score;
      standing.runsAgainst += other.score;
      standing[team.score > other.score ? 'wins' : 'losses'] += 1;
    }
  }
  return [...rows.values()];
}

function seriesStatus(event, matches = resultsWithAwards(event)) {
  // Only title games determine the series score. All three count toward player totals.
  const opening = standingsFor(event, matches.filter(match => match.matchId !== 'a26-03'));
  const sweep = opening.some(team => team.wins === 2);
  const standings = sweep ? opening : standingsFor(event, matches);
  const winnerId = standings.find(team => team.wins === 2)?.id ?? null;
  const finished = new Map(matches.map(match => [match.matchId, match]));
  const nextId = !draftComplete(event) ? null : event.games.find(game => !finished.has(game.id))?.id ?? null;
  return { standings, winnerId, finished, nextId, sweep };
}

function isReady(game) {
  return SIDES.every(side => Boolean(game.submissions[side]));
}

function gameStatus(event, game, result) {
  if (result) return 'final';
  if (!draftComplete(event)) return 'pending-draft';
  if (game.claimId) return 'running';
  if (game.queued) return 'queued';
  return isReady(game) ? 'ready' : 'upcoming';
}

export function viewAllStarEvent(event, commissioner = false) {
  const matches = resultsWithAwards(event);
  const { standings, winnerId, finished, nextId, sweep } = seriesStatus(event, matches);
  const miis = draftedMiis(event);
  const chemistryReady = miiSetupReady(miis);
  const mvps = new Map();
  for (const { mvp } of matches) if (mvp) mvps.set(mvp.playerId, (mvps.get(mvp.playerId) ?? 0) + 1);
  const totals = event.results?.snapshot.seasonStats;
  return {
    season: { id: EVENT_ID, label: EVENT_LABEL },
    teams: event.teams,
    pool,
    draft: {
      order: DRAFT_ORDER, picks: event.picks,
      currentTeamId: currentTeamId(event), complete: draftComplete(event),
    },
    games: event.games.map(game => {
      const { id, number, homeId, awayId, submissions } = game;
      const result = finished.get(id) ?? null;
      const status = gameStatus(event, game, result);
      const { stadium, innings } = gameRules(game);
      return {
        stadium: stadium.label, innings, bonus: sweep && id === 'a26-03',
        id, number, homeId, awayId, status, result, ready: isReady(game), canLaunch: chemistryReady && nextId === id && status === 'ready',
        ...(commissioner ? { submissions } : {}),
      };
    }),
    standings, winnerId, stadium: nextId ? gameRules(getGame(event, nextId)).stadium.label : null, limits: LIMITS,
    ...(commissioner ? { miiSetup: {
      options: miiSlotOptions, locked: miiSetupLocked(event), ready: chemistryReady,
      canEdit: draftComplete(event) && miis.length > 0 && !miiSetupLocked(event),
    } } : {}),
    stats: {
      batting: (totals?.batting ?? []).map(row => ({ ...row, mvps: mvps.get(row.playerId) ?? 0 })),
      pitching: totals?.pitching ?? [],
    },
  };
}

function fixedCardStadium(side) {
  return side === 'home' ? { picks: [STADIUM.id, 'yoshi-park-night'], preferred: STADIUM.id } : { ban: 'yoshi-park' };
}

function checkedCard(side, input, roster) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail(422, 'Enter a game card.');
  const base = validateSubmission({
    ...input, side, starPlayerId: null, statAdjustments: [], changes: [], stadium: fixedCardStadium(side),
  }, roster);
  if (!base.ok) fail(422, base.errors.join(' '));
  const fielded = new Set(base.submission.lineup.map(player => player.id));
  const starPlayerIds = input.starPlayerIds ?? [];
  if (!Array.isArray(starPlayerIds) || starPlayerIds.length > LIMITS.stars || starPlayerIds.some(id => !fielded.has(id))) {
    fail(422, 'Use up to three Star boosts on fielded players.');
  }

  const statAdjustments = input.statAdjustments ?? [];
  const buffKeys = new Set();
  let spent = 0;
  if (!Array.isArray(statAdjustments) || statAdjustments.length > LIMITS.points) fail(422, 'Enter valid stat adjustments.');
  const buffs = statAdjustments.map(row => {
    if (!fielded.has(row?.playerId) || !Object.hasOwn(STAT_RULES, row.stat)
        || !Number.isSafeInteger(row.points) || row.points < 1 || row.points > LIMITS.points) {
      fail(422, 'Each buff needs a fielded player, a league stat, and whole points from 1 to 60.');
    }
    const { playerId, stat, points } = row;
    const key = `${playerId}:${stat}`;
    if (buffKeys.has(key)) fail(422, 'Combine repeated buffs for the same player and stat.');
    buffKeys.add(key);
    spent += points;
    return { playerId, stat, points };
  });
  if (spent > LIMITS.points) fail(422, 'Each team can spend up to 60 buff points.');

  const inputChanges = input.changes ?? [];
  const changedFields = new Set();
  const used = { class: 0, trajectory: 0 };
  if (!Array.isArray(inputChanges) || inputChanges.length > LIMITS.class + LIMITS.trajectory) {
    fail(422, 'Each team can choose up to two class changes and two trajectory changes.');
  }
  const changes = inputChanges.map(row => {
    const validClass = row?.kind === 'class' && Number.isInteger(row.value) && Object.hasOwn(CLASSES, row.value);
    const validTrajectory = row?.kind === 'trajectory' && TRAJECTORIES.includes(row.value);
    if (!fielded.has(row?.playerId) || (!validClass && !validTrajectory)) fail(422, 'Use a fielded player and a valid change.');
    const { playerId, kind, value } = row;
    const key = `${playerId}:${kind}`;
    if (changedFields.has(key)) fail(422, 'Choose only one class and one trajectory per player.');
    changedFields.add(key);
    used[kind] += 1;
    if (used[kind] > LIMITS[kind]) fail(422, 'Each team can choose up to two class changes and two trajectory changes.');
    return { playerId, kind, value };
  });

  const { starPlayerId, ...submission } = base.submission;
  return { ...submission, starPlayerIds: [...starPlayerIds], statAdjustments: buffs, changes };
}

export function commissionerAction(event, form) {
  const { action, playerId, expectedPick } = form;
  if (action === 'assign-miis') return saveMiiSetup(event, form.assignments);
  if (action === 'pick' || action === 'undo') {
    if (expectedPick !== event.picks.length) fail(409, 'The draft changed. Reload before continuing.');
    if (event.games.some(game => game.queued || game.claimId) || event.results) fail(409, 'The series is already in use.');
    if (action === 'pick') {
      const teamId = currentTeamId(event);
      if (!teamId) fail(409, 'Both rosters already have nine players.');
      const player = pool.find(row => row.id === playerId);
      if (!player || event.picks.some(pick => pick.playerId === playerId)) fail(422, 'Choose an available All-Star.');
      getTeam(event, teamId).roster.push(player);
      event.picks.push({ teamId, playerId });
    } else {
      const previous = event.picks.pop();
      if (!previous) fail(409, 'There are no picks to undo.');
      getTeam(event, previous.teamId).roster.pop();
      // Cards are tied to the finalized roster and may no longer carry the same player IDs.
      for (const game of event.games) game.submissions = {};
    }
    return;
  }
  if (!['submit', 'launch', 'cancel-launch', 'mvp'].includes(action)) fail(400, 'Choose an All-Star action.');
  const game = getGame(event, form.matchId);
  const { finished, nextId } = seriesStatus(event);
  if (action === 'mvp') {
    const result = finished.get(game.id);
    if (!result) fail(409, 'Wait until this game has a box score.');
    if (playerId === null) {
      event.mvpOverrides[game.id] = null;
      return;
    }
    const team = result.teams.find(row => row.lineup.some(player => player.playerId === playerId));
    if (!team) fail(422, 'Choose a player in this game.');
    const player = team.lineup.find(row => row.playerId === playerId);
    event.mvpOverrides[game.id] = { playerId, name: player.displayName ?? player.name, side: team.side, source: 'commissioner' };
    return;
  }
  if (!draftComplete(event)) fail(409, 'Complete the draft first.');
  if (finished.has(game.id) || game.claimId) fail(409, 'This game is locked or already complete.');
  if (action === 'submit') {
    const { side, submission } = form;
    if (!SIDES.includes(side)) fail(422, 'Choose the home or away team.');
    if (game.queued) fail(409, 'Cancel the launch before changing game cards.');
    game.submissions[side] = checkedCard(side, submission, getTeam(event, game[`${side}Id`]).roster);
    if (game.id === 'a26-03') game.submissions[side].stadium = ICE_GARDEN;
  } else if (action === 'cancel-launch') {
    game.queued = false;
  } else {
    if (nextId !== game.id) fail(409, 'Complete the previous game first.');
    if (!isReady(game)) fail(409, 'Save both game cards before launch.');
    if (!miiSetupReady(draftedMiis(event))) fail(409, 'Finish assigning Mii chemistry slots before launch.');
    game.queued = true;
  }
}

function lockedFixture(event, game) {
  const teams = Object.fromEntries(SIDES.map(side => {
    const team = getTeam(event, game[`${side}Id`]);
    return [side, { teamId: team.id, teamName: team.name, roster: team.roster, submission: game.submissions[side] }];
  }));
  return { seasonId: EVENT_ID, matchId: game.id, ...gameRules(game), ...teams };
}

export function allStarRunnerQueue(event) {
  const { nextId } = seriesStatus(event);
  const game = event.games.find(row => row.id === nextId && (row.queued || row.claimId));
  return { ok: true, seasonId: EVENT_ID, fixtures: game ? [{
    id: game.id, homeId: game.homeId, awayId: game.awayId,
    homeName: getTeam(event, game.homeId).name, awayName: getTeam(event, game.awayId).name,
    week: 1, night: 1, slot: game.number, scheduledAt: null, locked: true,
    submitted: { home: true, away: true }, ready: true, queued: true, claimed: Boolean(game.claimId), completed: false,
  }] : [] };
}

export function allStarRunnerAction(event, action, form) {
  const claimId = form.claimId ?? form.attemptId;
  if (typeof claimId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(claimId)) {
    fail(422, 'Send a valid runner attempt ID.');
  }
  const game = getGame(event, form.matchId);
  const { finished, nextId } = seriesStatus(event);
  const saved = finished.has(game.id);
  const receipt = { ok: true, matchId: game.id, attemptId: claimId, claimId };
  if (action === 'claim') {
    if (nextId !== game.id || !isReady(game) || !game.queued || (game.claimId && game.claimId !== claimId)
        || game.previousClaimIds?.includes(claimId)) fail(409, 'This game is unavailable for this attempt.');
    if (game.claimId === claimId) return { changed: false, result: { ...receipt, fixture: lockedFixture(event, game) } };
    game.claimId = claimId;
    return { result: { ...receipt, fixture: lockedFixture(event, game) } };
  }
  if (action === 'release' && game.previousClaimIds?.includes(claimId)) {
    return { changed: false, result: { ...receipt, released: true } };
  }
  if (game.claimId !== claimId) fail(409, 'This attempt does not own the game.');
  if (action === 'complete') {
    if (!saved) fail(409, 'Publish the box score before completing the game.');
    return { changed: false, result: { ...receipt, completed: true } };
  }
  if (action === 'release') {
    if (saved) fail(409, 'A published game cannot be released.');
    game.previousClaimIds = [...(game.previousClaimIds ?? []), claimId].slice(-20);
    delete game.claimId;
    return { result: { ...receipt, released: true } };
  }
  fail(404, 'Choose an All-Star runner action.');
}

function checkedResult(game, match) {
  if (game.claimId !== match.attemptId || !game.queued || !isReady(game)) {
    fail(409, 'The box score must come from the attempt that claimed this game.');
  }
  const { stadium, innings } = gameRules(game);
  if (match.stadium !== stadium.venue || match.day !== stadium.time || match.innings !== innings) {
    fail(422, `Game ${game.number} requires ${stadium.label} and ${innings} innings.`);
  }
  for (const team of match.teams) {
    const { side, clubId, lineup, batting, pitching } = team;
    const expected = game.submissions[side];
    const ids = expected.battingOrder;
    const roster = new Map(expected.lineup.map(player => [player.id, player.name]));
    if (clubId !== game[`${side}Id`] || !lineup.every((player, index) => player.playerId === ids[index])
        || [...lineup, ...batting, ...pitching].some(player => (player.displayName ?? player.name) !== roster.get(player.playerId))) {
      fail(422, 'The box score does not match the locked teams and batting orders.');
    }
  }
}

export function publishAllStarResults(event, incoming) {
  const invalid = validateResultSnapshot(incoming, EVENT_ID, true);
  if (invalid) fail(422, invalid);
  const { revision, snapshot } = incoming;
  if (snapshot.matches.length > event.games.length) fail(422, 'The All-Star series has at most three games.');
  const current = event.results;
  if (current) {
    if (revision === current.revision && isDeepStrictEqual(snapshot, current.snapshot)) {
      return { changed: false, result: { ok: true, revision, published: false } };
    }
    if (revision <= current.revision || !retainsResultHistory(current.snapshot, snapshot)) {
      fail(409, 'This revision conflicts with a published All-Star box score.');
    }
  }
  const { nextId, finished } = seriesStatus(event);
  const added = snapshot.matches.filter(match => !finished.has(match.matchId));
  if (added.length > 1 || (added.length && added[0].matchId !== nextId)) {
    fail(409, 'Only the next scheduled All-Star game can be published.');
  }
  if (added.length) {
    const match = added[0];
    const game = getGame(event, match.matchId);
    checkedResult(game, match);
    game.queued = false;
  }
  event.results = { revision, snapshot };
  return { result: { ok: true, revision, published: true } };
}
