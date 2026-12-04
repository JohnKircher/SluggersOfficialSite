import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { applyAction, newSeason, refreshMiiInventory } from '../lib/season9-model.mjs';
import { createSeasonWorkspace } from '../lib/season9-workspace.mjs';
import { POSITIONS } from '../../scripts/season9-rules.mjs';

const host = 'https://league.example';
const adminSecret = 'example-commissioner-secret-for-tests-only';
const runnerToken = 'example-windows-runner-secret-for-tests-only';

function setup(season) {
  let data = season ? { version: 1, season, invites: {}, sessions: {} } : null;
  let revision = data ? 1 : 0;
  let results = null;
  const store = {
    async getWithMetadata() {
      return data ? { data: structuredClone(data), etag: String(revision) } : null;
    },
    async setJSON(key, next, condition) {
      assert.equal(key, 'season-9');
      if ((condition.onlyIfNew && data) || (condition.onlyIfMatch && condition.onlyIfMatch !== String(revision))) {
        return { modified: false };
      }
      data = structuredClone(next);
      revision += 1;
      return { modified: true };
    },
  };
  const makeHandler = (commissionerCode = adminSecret) => createSeasonWorkspace({
    openStore: () => store, adminSecret: commissionerCode, runnerToken, readResults: async () => results,
    baseline: { allTimeStats: { batting: [{ name: 'Historical Player' }], pitching: [] } },
  });
  let handler = makeHandler();
  async function request(route, { body, cookie, runner = false, origin = host } = {}) {
    const response = await handler(new Request(host + '/api/season9' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json', Origin: origin }),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(runner ? { Authorization: 'Bearer ' + runnerToken } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
    const header = response.headers.get('set-cookie');
    return { status: response.status, data: await response.json(), header, cookie: header?.split(';')[0] };
  }
  return { request, stored: () => data, restart: commissionerCode => { handler = makeHandler(commissionerCode); },
    saveResults: value => { results = value; } };
}

function draftedSeason() {
  let season = newSeason();
  while (!season.draft.complete) {
    const picked = new Set(season.draft.picks.map(row => row.playerId));
    const club = season.clubs.find(row => row.id === season.draft.currentClubId);
    const open = season.catalog.filter(row => !picked.has(row.id));
    const player = open.find(row => row.captain && !club.roster.some(row => row.captain))
      ?? open.find(row => !row.captain && !row.mii) ?? open.find(row => !row.captain);
    assert.ok(player);
    season = applyAction(season, { action: 'pick', playerId: player.id });
  }
  const miis = season.clubs.flatMap(club => club.roster).filter(player => player.mii);
  const colors = ['Red', 'Blue', 'Yellow', 'Green', 'White', 'Pink', 'Black', 'Brown', 'Purple', 'Orange', 'Light Blue', 'Light Green'];
  const inventory = miis.map(({ id, name }, index) => ({
    avatarId: id, playerId: id, name, pickerName: name.slice(0, 10), index,
    engineName: `${colors[index]} Mii`, color: colors[index], gender: 'male',
  }));
  season = refreshMiiInventory(season, inventory);
  season = applyAction(season, { action: 'assign-miis', assignments: Object.fromEntries(miis.map(({ id }) => [id, id])) });
  season = applyAction(season, { action: 'finalize-setup' });
  return { season, inventory };
}

function card(side, club) {
  const order = club.roster.map(player => player.id);
  const captain = club.roster.find(player => player.captain).id;
  return {
    side, lineup: POSITIONS.map((position, index) => ({ position, id: order[index] })),
    battingOrder: [captain, ...order.filter(id => id !== captain)], pitchingOrder: order,
    starPlayerId: order[2], statAdjustments: [{ playerId: order[2], stat: 'speed', points: 6 }],
    changes: [],
    stadium: side === 'home' ? { picks: ['mario-stadium-day', 'yoshi-park-night'], preferred: 'yoshi-park-night' }
      : { ban: 'yoshi-park' },
  };
}

test('public pregame snapshot exposes schedule and archive, never authentication or unplayed cards', async () => {
  const { season } = draftedSeason();
  const home = season.clubs.find(club => club.id === season.fixtures[0].homeId);
  const withCard = applyAction(season, { action: 'submit', matchId: 's9-01', side: 'home', submission: card('home', home) });
  const time = '2027-01-07T22:00:00.000Z';
  const { request } = setup(applyAction(withCard, { action: 'reschedule', matchId: 's9-01', scheduledAt: time }));
  const response = await request('/public');
  assert.equal(response.status, 200);
  assert.equal(response.data.season.id, 'season-9');
  assert.equal(response.data.fixtures.length, 40);
  assert.equal(response.data.fixtures[0].id, 's9-01');
  assert.equal(response.data.fixtures[0].scheduledAt, time);
  assert.equal(response.data.draft.picks.length, 72);
  assert.equal(response.data.matches.length, 0);
  assert.equal(response.data.standings.length, 8);
  assert.equal(response.data.allTimeStats.batting[0].name, 'Historical Player');
  const dumped = JSON.stringify(response.data);
  assert.doesNotMatch(dumped, /statAdjustments|battingOrder|miiAvatar|invite|claimId|pickerName/);
});

test('single-use invites and sessions survive handler restarts, and browser mutations require the site origin', async () => {
  const backend = setup();
  const { request } = backend;
  assert.equal((await request('/account')).status, 401);
  assert.equal((await request('/sign-in', { body: { code: adminSecret }, origin: 'https://other.example' })).status, 403);
  assert.equal((await request('/sign-in', { body: { practiceCommissioner: true } })).status, 401);
  const admin = await request('/sign-in', { body: { code: adminSecret } });
  assert.equal(admin.data.identity.role, 'commissioner');
  assert.match(admin.header, /Path=\/; Max-Age=604800; HttpOnly; Secure; SameSite=Strict/);
  const invite = (await request('/invites', { cookie: admin.cookie, body: { clubId: 'east-1' } })).data.invites[0];
  const listing = await request('/invites', { cookie: admin.cookie });
  assert.doesNotMatch(JSON.stringify(listing.data), new RegExp(invite.code));
  assert.doesNotMatch(JSON.stringify(backend.stored()), new RegExp(invite.code));
  backend.restart();
  const signIns = await Promise.all([1, 2].map(() => request('/sign-in', { body: { code: invite.code } })));
  assert.deepEqual(signIns.map(value => value.status).sort(), [200, 401]);
  const manager = signIns.find(value => value.status === 200);
  assert.equal(manager.data.identity.clubId, 'east-1');
  assert.equal((await request('/invites', { cookie: manager.cookie, body: {} })).status, 403);
  assert.equal((await request('/sign-out', { cookie: manager.cookie, body: {} })).status, 200);
  assert.equal((await request('/account', { cookie: manager.cookie })).status, 401);
  backend.restart('example-replacement-commissioner-secret-for-tests');
  assert.equal((await request('/account', { cookie: admin.cookie })).status, 401);
});

test('match card permissions, commissioner lock, scoped runner claims and durable completion work together', async () => {
  const { season, inventory } = draftedSeason();
  const backend = setup(season);
  const { request } = backend;
  const admin = await request('/sign-in', { body: { code: adminSecret } });
  const match = season.fixtures[0];
  const invites = (await request('/invites', { cookie: admin.cookie, body: {} })).data.invites;
  const managers = {};
  for (const side of ['home', 'away']) {
    const id = match[side + 'Id'];
    const { code } = invites.find(value => value.identity.clubId === id);
    managers[side] = await request('/sign-in', { body: { code } });
  }
  const submit = (side, cookie) => request('/actions', { cookie, body: {
    action: 'submit', matchId: match.id, side, submission: card(side, season.clubs.find(club => club.id === match[side + 'Id'])),
  } });
  assert.equal((await submit('away', managers.home.cookie)).status, 403);
  assert.equal((await submit('home', managers.home.cookie)).status, 200);
  assert.equal((await submit('away', managers.away.cookie)).status, 200);
  const homeState = await request('/state', { cookie: managers.home.cookie });
  assert.deepEqual(Object.keys(homeState.data.fixtures.find(row => row.id === match.id).submissions), ['home']);
  assert.equal((await request('/actions', { cookie: managers.home.cookie, body: { action: 'launch', matchId: match.id } })).status, 403);
  const queued = await request('/actions', { cookie: admin.cookie, body: { action: 'launch', matchId: match.id } });
  assert.equal(queued.data.state.runner.phase, 'queued');
  assert.equal((await request('/runner')).status, 401);
  const queue = await request('/runner', { runner: true });
  assert.equal(queue.data.fixtures[0].id, match.id);
  assert.equal(queue.data.fixtures[0].ready, true);
  assert.equal(queue.data.fixtures[0].homeName, season.clubs.find(row => row.id === match.homeId).name);
  assert.equal((await request('/runner/miis', { runner: true, body: { inventory } })).status, 200);
  const operation = (route, attemptId) => request('/runner/' + route, { runner: true, body: { matchId: match.id, attemptId } });
  const attempts = [randomUUID(), randomUUID()];
  const claims = await Promise.all(attempts.map(attempt => operation('claim', attempt)));
  assert.deepEqual(claims.map(result => result.status).sort(), [200, 409]);
  const claimed = claims.find(result => result.status === 200).data;
  assert.equal(claimed.fixture.seasonId, 'season-9');
  assert.equal(claimed.fixture.home.submission.lineup.length, 9);
  assert.equal((await operation('complete', claimed.attemptId)).status, 409);
  assert.equal((await operation('release', claimed.attemptId)).data.released, true);
  assert.equal((await operation('release', claimed.attemptId)).data.released, true);
  assert.equal((await operation('claim', claimed.attemptId)).status, 409);
  const second = randomUUID();
  assert.equal((await operation('claim', second)).status, 200);
  assert.equal((await operation('claim', second)).status, 200);
  backend.saveResults({ matches: [{ matchId: match.id, stadium: 'Mario Stadium', day: 'Day', attemptId: 'private-test-attempt' }] });
  assert.equal((await operation('release', second)).status, 409);
  assert.equal((await operation('complete', second)).data.completed, true);
  assert.equal((await operation('complete', second)).data.completed, true);
  assert.equal((await request('/runner', { runner: true })).data.fixtures.length, 0);
  const publicView = await request('/public');
  assert.equal(publicView.data.fixtures[0].matchCard.stadium, 'Mario Stadium');
  assert.doesNotMatch(JSON.stringify(publicView.data), /private-test-attempt|statAdjustments|claimId/);
});

test('stale commissioner draft operations fail instead of changing the next club', async () => {
  const { request } = setup();
  const admin = await request('/sign-in', { body: { code: adminSecret } });
  const pick = (playerId, expectedPick) => request('/actions', { cookie: admin.cookie, body: { action: 'pick', playerId, expectedPick } });
  const first = await pick('mario', 0);
  assert.equal(first.status, 200);
  assert.equal((await pick('luigi', 0)).status, 409);
  assert.equal((await pick('luigi', 1)).status, 200);
  assert.equal((await request('/actions', { cookie: admin.cookie, body: { action: 'seed-draft' } })).status, 400);
});
