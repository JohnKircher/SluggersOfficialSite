import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createAllStarWorkspace } from '../lib/all-star-workspace.mjs';
import { POSITIONS } from '../../scripts/season9-rules.mjs';

const host = 'https://league.example';
const code = 'commissioner-secret-for-all-star-tests';
const token = 'runner-publish-token-for-all-star-tests';

function setup() {
  let data = null;
  let version = 0;
  const store = {
    async getWithMetadata(key, options) {
      assert.equal(key, 'all-star-2026');
      assert.equal(options.consistency, 'strong');
      return data ? { data: structuredClone(data), etag: String(version) } : null;
    },
    async setJSON(key, next, condition) {
      assert.equal(key, 'all-star-2026');
      if (data ? condition.onlyIfMatch !== String(version) : condition.onlyIfNew !== true) return { modified: false };
      data = structuredClone(next);
      version += 1;
      return { modified: true };
    },
  };
  const handle = createAllStarWorkspace({ openStore: () => store, adminSecret: code, runnerToken: token });
  let cookie = '';
  async function request(route, { body, commissioner = false, runner = false, method, origin = host } = {}) {
    const response = await handle(new Request(host + '/api/all-star' + route, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json', Origin: origin }),
        ...(commissioner ? { Cookie: cookie } : {}),
        ...(runner ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
    return { status: response.status, data: await response.json(), cookie: response.headers.get('Set-Cookie') };
  }
  async function signIn() {
    const result = await request('/sign-in', { body: { code } });
    assert.equal(result.status, 200);
    assert.match(result.cookie, /HttpOnly; Secure; SameSite=Strict/);
    cookie = result.cookie.split(';')[0];
  }
  const action = body => request('/actions', { body, commissioner: true });
  const runnerAction = (name, matchId, attemptId) => request('/runner/' + name, { body: { matchId, attemptId }, runner: true });
  const publish = body => request('/results', { method: 'PUT', body, runner: true });
  return { action, request, runnerAction, signIn, publish };
}

async function draftLeague(api) {
  await api.signIn();
  let state = (await api.request('/public')).data;
  // Include all named Miis, plus the highest ranked twelve available built-in players.
  const picks = [...state.pool.filter(player => player.mii), ...state.pool.filter(player => !player.mii)].slice(0, 18);
  for (const [index, player] of picks.entries()) {
    const result = await api.action({ action: 'pick', expectedPick: index, playerId: player.id });
    assert.equal(result.status, 200, JSON.stringify(result.data));
    state = result.data.state;
    assert.equal(state.draft.picks.at(-1).teamId, index % 2 ? 'carby' : 'jmo');
  }
  return state;
}

function card(team) {
  const battingOrder = team.roster.map(player => player.id).toReversed();
  const pitchingOrder = [...battingOrder];
  return {
    battingOrder, pitchingOrder, lineup: POSITIONS.map((position, i) => ({ position, id: team.roster[i].id })),
    starPlayerIds: Array(3).fill(battingOrder[0]),
    statAdjustments: [{ playerId: battingOrder[1], stat: 'chargeContactSize', points: 60 }],
    changes: [
      { playerId: battingOrder[0], kind: 'class', value: 2 },
      { playerId: battingOrder[1], kind: 'class', value: 3 },
      { playerId: battingOrder[0], kind: 'trajectory', value: 'low' },
      { playerId: battingOrder[1], kind: 'trajectory', value: 'high' },
    ],
  };
}

async function saveCards(api, state, index) {
  const game = state.games[index];
  for (const side of ['home', 'away']) {
    const team = state.teams.find(entry => entry.id === game[side + 'Id']);
    const reply = await api.action({ action: 'submit', matchId: game.id, side, submission: card(team) });
    assert.equal(reply.status, 200, JSON.stringify(reply.data));
  }
  return game.id;
}

async function claimGame(api, matchId) {
  assert.equal((await api.action({ action: 'launch', matchId })).status, 200);
  const attemptId = randomUUID();
  const reply = await api.runnerAction('claim', matchId, attemptId);
  assert.equal(reply.status, 200, JSON.stringify(reply.data));
  assert.equal(reply.data.attemptId, attemptId);
  const third = matchId === 'a26-03';
  assert.equal(reply.data.fixture.stadium.id, third ? 'peach-ice-garden-day' : 'mario-stadium-night');
  assert.equal(reply.data.fixture.innings, third ? 9 : 7);
  return { fixture: reply.data.fixture, attemptId };
}

function boxScore(fixture, attemptId, winner) {
  const teams = ['home', 'away'].map(side => {
    const { teamId, teamName, roster, submission } = fixture[side];
    const lineup = submission.battingOrder.map(playerId => {
      const player = roster.find(row => row.id === playerId);
      return { playerId, name: player.mii ? 'Picker name' : player.name, displayName: player.name };
    });
    const score = teamId === winner ? 3 : 1;
    return {
      side, name: teamName, clubId: teamId, inningRuns: [score, ...Array(fixture.innings - 1).fill(0)], score, lineup,
      batting: lineup.map(row => ({ ...row, counts: { AB: 2, Hits: 1 }, positions: ['P'] })),
      pitching: [{ ...lineup[0], outs: fixture.innings * 3, counts: { Strikeouts: 4 } }],
    };
  });
  return {
    matchId: fixture.matchId, attemptId, teams, stadium: fixture.stadium.venue, day: fixture.stadium.time,
    playedAt: '2026-12-06T23:00:00Z', innings: fixture.innings, mvp: null,
  };
}

function envelope(...matches) {
  const player = matches[0].teams[0].lineup[0];
  return { revision: matches.length, snapshot: {
    season: { id: 'all-star-2026', label: '2026 All-Star Series' }, matches, standings: [],
    seasonStats: { batting: [{ playerId: player.playerId, name: player.displayName, hits: matches.length }], pitching: [] },
    allTimeStats: { batting: [], pitching: [], note: 'All-Star series only.' },
    leaders: { batting: [], pitching: [] }, awards: { mvp: [] },
  } };
}

test('the public board is independent and only the commissioner can draft', async () => {
  const api = setup();
  const { data: initial } = await api.request('/public');
  assert.equal(initial.pool.length, 30);
  assert.equal(initial.pool.filter(row => row.mii).length, 6);
  assert.deepEqual(initial.teams.map(row => row.members), [['Carby', 'BenT', 'Julian', 'Kircher'], ['Jmo', 'HarryKirch', 'Tom', 'BenR']]);
  assert.deepEqual(initial.draft.order, ['jmo', 'carby']);
  assert.equal(initial.draft.currentTeamId, 'jmo');
  assert.deepEqual(initial.games.map(game => game.homeId), ['carby', 'jmo', 'carby']);
  assert.ok(initial.games.every(game => game.status === 'pending-draft' && !Object.hasOwn(game, 'submissions')));
  assert.equal((await api.request('/state')).status, 401);
  assert.equal((await api.request('/runner')).status, 401);
  const pick = { action: 'pick', expectedPick: 0, playerId: initial.pool[0].id };
  assert.equal((await api.request('/actions', { body: pick })).status, 401);
  await api.signIn();
  assert.equal((await api.request('/actions', { body: pick, commissioner: true, origin: 'https://elsewhere.example' })).status, 403);
  const first = await api.action(pick);
  assert.equal(first.status, 200);
  assert.equal(first.data.state.draft.currentTeamId, 'carby');
  const board = (await api.request('/public')).data;
  assert.deepEqual(board.draft.picks, [{ teamId: 'jmo', playerId: pick.playerId }]);
  assert.equal(board.teams.find(team => team.id === 'jmo').roster[0].id, pick.playerId);
  assert.equal((await api.action(pick)).status, 409);
  assert.equal((await api.action({ ...pick, expectedPick: 1 })).status, 422);
  assert.equal((await api.action({ action: 'undo', expectedPick: 1 })).data.state.draft.currentTeamId, 'jmo');
  assert.equal((await api.request('/sign-out', { body: {}, commissioner: true })).status, 200);
  assert.equal((await api.request('/account', { commissioner: true })).status, 401);
});

test('cards support stacked stars and separate edit budgets with fixed stadium and private cards', async () => {
  const api = setup();
  const state = await draftLeague(api);
  assert.equal(state.draft.complete, true);
  assert.equal(state.draft.currentTeamId, null);
  assert.deepEqual(state.teams.map(team => team.roster.length), [9, 9]);
  const base = card(state.teams[0]);
  const save = submission => api.action({ action: 'submit', matchId: state.games[0].id, side: 'home', submission });
  assert.equal((await save({ ...base, starPlayerIds: [...base.starPlayerIds, base.battingOrder[1]] })).status, 422);
  assert.equal((await save({ ...base, starPlayerIds: ['not-drafted'] })).status, 422);
  assert.equal((await save({ ...base, statAdjustments: [...base.statAdjustments, { playerId: base.battingOrder[2], stat: 'speed', points: 1 }] })).status, 422);
  const changes = [...base.changes.slice(0, 3), { playerId: base.battingOrder[2], kind: 'class', value: 0 }];
  assert.equal((await save({ ...base, changes })).status, 422);
  assert.equal((await save({ ...base, stadium: { picks: ['yoshi-park-night'] } })).status, 200);
  const matchId = await saveCards(api, state, 0);
  const { fixture } = await claimGame(api, matchId);
  assert.equal(fixture.stadium.id, 'mario-stadium-night');
  assert.equal(fixture.home.submission.stadium.preferred, 'mario-stadium-night');
  assert.deepEqual(fixture.home.submission.starPlayerIds, base.starPlayerIds);
  assert.equal(fixture.home.submission.statAdjustments[0].points, 60);
  assert.equal(fixture.home.submission.changes.length, 4);
  assert.equal((await save(base)).status, 409);
  const { data: publicState } = await api.request('/public');
  assert.equal(publicState.games[0].status, 'running');
  assert.equal(publicState.games[0].submissions, undefined);
  assert.equal(publicState.games[0].claimId, undefined);
});

test('commissioner can repeat Mii chemistry across both teams and claimed cards retain each player', async () => {
  const api = setup();
  await api.signIn();
  const save = assignments => api.action({ action: 'assign-miis', assignments });
  assert.equal((await save([])).status, 409);

  const state = await draftLeague(api);
  const matchId = await saveCards(api, state, 0);
  const miis = state.teams.flatMap(team => team.roster.filter(player => player.mii));
  const { miiSetup } = state;
  assert.equal(miiSetup.options.length, 24);
  assert.equal(miiSetup.canEdit, true);
  assert.equal(miiSetup.locked, false);
  const assignments = miis.map(({ id }, index) => ({
    playerId: id, color: index % 3 === 0 ? 'Blue' : index % 3 === 1 ? 'Light Green' : 'Pink',
    gender: index < 3 ? 'female' : 'male',
  }));
  const duplicate = [...assignments.slice(0, 3), { ...assignments[0], playerId: assignments[3].playerId }, ...assignments.slice(4)];
  assert.equal((await api.request('/actions', { body: { action: 'assign-miis', assignments } })).status, 401);
  assert.equal((await save([...assignments.slice(0, -1), assignments[0]])).status, 422);
  assert.equal((await save(assignments.slice(1))).status, 422);
  assert.equal((await save([...assignments.slice(0, -1), { ...assignments.at(-1), color: 'Cyan' }])).status, 422);
  assert.ok((await api.request('/state', { commissioner: true })).data.teams.every(team =>
    team.roster.every(player => !player.miiSlot)));

  assert.equal((await save(duplicate)).status, 200);
  const saved = await save(assignments);
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  const swapped = assignments.map((row, index) => index < 2
    ? { ...assignments[1 - index], playerId: row.playerId } : row);
  for (const row of swapped) Object.assign(row, { color: 'Blue', gender: 'male' });
  const updated = await save(swapped);
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  const slots = new Map(swapped.map(({ playerId, ...slot }) => [playerId, slot]));
  const check = rows => {
    const avatars = rows.filter(player => player.mii);
    assert.equal(avatars.length, miis.length);
    for (const player of avatars) {
      assert.deepEqual(player.miiSlot, slots.get(player.id));
      assert.equal(player.name, miis.find(row => row.id === player.id).name);
    }
  };
  const publicState = (await api.request('/public')).data;
  assert.equal(publicState.miiSetup, undefined);
  check(publicState.teams.flatMap(team => team.roster));
  check(Object.values(updated.data.state.games[0].submissions).flatMap(card => card.lineup));
  assert.equal((await api.action({ action: 'launch', matchId })).data.state.miiSetup.locked, true);
  assert.equal((await save(assignments)).status, 409);
  assert.equal((await api.action({ action: 'cancel-launch', matchId })).data.state.miiSetup.canEdit, true);
  const { fixture } = await claimGame(api, matchId);
  check([fixture.home, fixture.away].flatMap(team => team.roster));
  check([fixture.home, fixture.away].flatMap(team => team.submission.lineup));
  assert.equal((await save(assignments)).status, 409);
});

test('runner publishes only claimed games and preserves the sweep through a bonus game', async () => {
  const api = setup();
  const state = await draftLeague(api);
  const firstId = await saveCards(api, state, 0);
  const secondId = await saveCards(api, state, 1);
  const thirdId = await saveCards(api, state, 2);
  assert.equal((await api.action({ action: 'launch', matchId: secondId })).status, 409);
  const first = await claimGame(api, firstId);
  const competing = await api.runnerAction('claim', firstId, randomUUID());
  assert.equal(competing.status, 409);
  assert.equal((await api.runnerAction('complete', firstId, first.attemptId)).status, 409);
  assert.equal((await api.runnerAction('release', firstId, first.attemptId)).status, 200);
  const late = boxScore(first.fixture, first.attemptId, 'carby');
  assert.equal((await api.publish(envelope(late))).status, 409);
  assert.equal((await api.runnerAction('claim', firstId, first.attemptId)).status, 409);
  const replay = await claimGame(api, firstId);
  const score = boxScore(replay.fixture, replay.attemptId, 'carby');
  const daylight = { ...score, day: 'day' };
  assert.equal((await api.publish(envelope(daylight))).status, 422);
  assert.equal((await api.publish(envelope({ ...score, innings: 9 }))).status, 422);
  assert.equal((await api.request('/results', { method: 'PUT', body: envelope(score) })).status, 401);
  assert.equal((await api.publish(envelope(score))).data.published, true);
  assert.equal((await api.publish(envelope(score))).data.published, false);
  assert.equal((await api.runnerAction('complete', firstId, replay.attemptId)).data.completed, true);
  assert.equal((await api.runnerAction('release', firstId, replay.attemptId)).status, 409);
  const mvp = score.teams[0].lineup[0];
  assert.equal((await api.action({ action: 'mvp', matchId: firstId, playerId: mvp.playerId })).status, 200);
  const second = await claimGame(api, secondId);
  const final = boxScore(second.fixture, second.attemptId, 'carby');
  assert.equal((await api.publish(envelope(score, final))).status, 200);
  const { data: publicState } = await api.request('/public');
  assert.deepEqual(publicState.games.map(game => game.status), ['final', 'final', 'ready']);
  assert.equal(publicState.games[2].bonus, true);
  assert.equal(publicState.games[2].canLaunch, true);
  assert.equal(publicState.games[2].stadium, 'Peach Ice Garden (Day)');
  assert.equal(publicState.games[2].innings, 9);
  assert.equal(publicState.winnerId, 'carby');
  assert.equal(publicState.standings[0].wins, 2);
  assert.equal(publicState.games[0].result.attemptId, undefined);
  assert.equal(publicState.games[0].result.mvp.playerId, mvp.playerId);
  assert.equal(publicState.stats.batting[0].mvps, 1);
  assert.equal((await api.action({ action: 'mvp', matchId: firstId, playerId: null })).data.state.games[0].result.mvp, null);
  assert.equal((await api.publish(envelope(score, final))).data.published, false);
  assert.equal((await api.request('/public')).data.stats.batting[0].mvps, 0);
  assert.equal((await api.action({ action: 'mvp', matchId: firstId, playerId: mvp.playerId })).data.state.games[0].result.mvp.playerId, mvp.playerId);
  assert.equal(await saveCards(api, state, 2), thirdId);
  const third = await claimGame(api, thirdId);
  const bonus = boxScore(third.fixture, third.attemptId, 'jmo');
  for (const invalid of [{ stadium: 'Mario Stadium' }, { day: 'night' }, { innings: 7 }]) {
    assert.equal((await api.publish(envelope(score, final, { ...bonus, ...invalid }))).status, 422);
  }
  assert.equal((await api.publish(envelope(score, final, bonus))).data.published, true);
  assert.equal((await api.publish(envelope(score, final, bonus))).data.published, false);
  assert.equal((await api.runnerAction('complete', thirdId, third.attemptId)).data.completed, true);
  assert.equal((await api.action({ action: 'mvp', matchId: thirdId, playerId: mvp.playerId })).status, 200);
  const after = (await api.request('/public')).data;
  assert.equal(after.winnerId, 'carby');
  assert.deepEqual(after.standings, publicState.standings);
  assert.equal(after.games[2].bonus, true);
  assert.equal(after.games[2].result.mvp.playerId, mvp.playerId);
  assert.equal(after.stats.batting[0].mvps, 2);
  assert.equal(after.stats.batting[0].hits, 3);
  assert.deepEqual(after.games.map(game => game.status), ['final', 'final', 'final']);
  assert.equal((await api.action({ action: 'launch', matchId: thirdId })).status, 409);
  assert.deepEqual((await api.request('/runner', { runner: true })).data.fixtures, []);
});

test('a Jmo sweep stays 2–0 even when Jmo also wins the bonus game', async () => {
  const api = setup();
  const state = await draftLeague(api);
  const scores = [];
  for (const index of [0, 1, 2]) {
    const matchId = await saveCards(api, state, index);
    const { fixture, attemptId } = await claimGame(api, matchId);
    scores.push(boxScore(fixture, attemptId, 'jmo'));
    assert.equal((await api.publish(envelope(...scores))).status, 200);
  }
  const { data } = await api.request('/public');
  assert.equal(data.winnerId, 'jmo');
  assert.deepEqual(data.standings.map(team => team.wins), [0, 2]);
  assert.equal(data.games[2].bonus, true);
  assert.equal(data.games[2].status, 'final');
});

test('a split series unlocks the deciding game and retains all three box scores', async () => {
  const api = setup();
  const state = await draftLeague(api);
  const scores = [];
  for (const [index, winner] of ['jmo', 'carby', 'jmo'].entries()) {
    const matchId = await saveCards(api, state, index);
    const { fixture, attemptId } = await claimGame(api, matchId);
    scores.push(boxScore(fixture, attemptId, winner));
    assert.equal((await api.publish(envelope(...scores))).status, 200);
  }
  const { data } = await api.request('/results');
  assert.equal(data.winnerId, 'jmo');
  assert.deepEqual(data.matches.map(game => game.matchId), ['a26-01', 'a26-02', 'a26-03']);
  const board = (await api.request('/public')).data;
  assert.equal(board.games[2].bonus, false);
  assert.deepEqual(board.standings.map(team => team.wins), [1, 2]);
});
