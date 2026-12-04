import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import mockPlayers from '../../data/players.json' with { type: 'json' };
import { applyAction, migrateMiiDraft, miiDraftQueue, MiiDraftMigrationError, newSeason, refreshMiiInventory } from '../lib/season9-model.mjs';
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

const namedInventory = [
  { avatarId: 'borat', playerId: 'borat', name: 'Borat', pickerName: 'Borat', index: 9,
    engineName: 'Yellow Mii', color: 'Yellow', gender: 'male' },
  { avatarId: 'mj-heehee', playerId: 'mj-heehee', name: 'MJ HeeHee', pickerName: 'MJ', index: 3,
    engineName: 'Red Mii (F)', color: 'Red', gender: 'female' },
  { avatarId: 'miss-hot', playerId: 'miss-hot', name: 'Miss hot', pickerName: 'Miss hot ', index: 24,
    engineName: 'Pink Mii (F)', color: 'Pink', gender: 'female' },
];

function draftedSeason({ finalized = true } = {}) {
  let season = newSeason();
  while (!season.draft.complete) {
    const picked = new Set(season.draft.picks.map(row => row.playerId));
    const club = season.clubs.find(row => row.id === season.draft.currentClubId);
    const open = season.catalog.filter(row => !picked.has(row.id));
    const forcedSlot = { 9: 'red-mii-female', 15: 'blue-mii-male' }[season.draft.picks.length];
    const player = (forcedSlot && open.find(row => row.id === forcedSlot))
      || open.find(row => row.captain && !club.roster.some(row => row.captain))
      || open.find(row => !row.captain && !row.mii) || open.find(row => !row.mii) || open.find(row => !row.captain);
    assert.ok(player);
    season = applyAction(season, { action: 'pick', playerId: player.id });
  }
  const inventory = namedInventory;
  season = refreshMiiInventory(season, inventory);
  if (finalized) {
    for (const [index, pick] of miiDraftQueue(season).entries()) {
      season = applyAction(season, { action: 'choose-mii', slotId: pick.slotId, avatarId: inventory[index].avatarId });
    }
    season = applyAction(season, { action: 'finalize-setup' });
  }
  return { season, inventory };
}

function card(side, club, leadoffId) {
  const order = club.roster.map(player => player.id);
  return {
    side, lineup: POSITIONS.map((position, index) => ({ position, id: order[index] })),
    battingOrder: leadoffId ? [leadoffId, ...order.filter(id => id !== leadoffId)] : order, pitchingOrder: order,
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
  const blueMiiPick = response.data.draft.picks.find(pick => pick.playerId === 'blue-mii-male');
  assert.equal(blueMiiPick.playerName, 'Blue Mii Male');
  assert.equal(blueMiiPick.avatarName, 'MJ HeeHee');
  assert.ok(response.data.clubs.some(club => club.roster.some(player => player.id === 'mj-heehee' &&
    player.name === 'MJ HeeHee' && player.draftSlotId === 'blue-mii-male')));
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
  const mj = [claimed.fixture.home, claimed.fixture.away].flatMap(team => team.roster).find(player => player.id === 'mj-heehee');
  assert.equal(mj.engineName, 'Blue Mii');
  assert.equal(mj.gender, 'male');
  assert.equal(mj.miiAvatar.engineName, 'Red Mii (F)');
  assert.equal(mj.miiAvatar.gender, 'female');
  assert.equal(mj.miiAvatar.index, 3);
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

test('official draft uses the exact mock pool and safely preserves compatible prior picks', () => {
  const season = newSeason();
  assert.deepEqual(season.catalog.map(player => player.name), mockPlayers);
  assert.equal(season.catalog.filter(player => player.mii).length, 19);
  assert.deepEqual(season.catalog.find(player => player.id === 'purple-mii-female'), {
    id: 'purple-mii-female', name: 'Purple Mii Female', engineName: 'Purple Mii (F)',
    captain: false, mii: true, color: 'Purple', gender: 'female',
  });
  const old = applyAction(season, { action: 'pick', playerId: 'mario' });
  delete old.miiDraftVersion;
  old.catalog = [...old.catalog.filter(player => !player.mii), { id: 'borat', name: 'Borat', mii: true }];
  const migrated = migrateMiiDraft(old);
  assert.deepEqual(migrated.draft.picks, old.draft.picks);
  assert.deepEqual(migrated.clubs, old.clubs);
  assert.deepEqual(migrated.catalog.map(player => player.name), mockPlayers);
  old.draft.picks.push({ clubId: 'east-2', playerId: 'borat' });
  assert.throws(() => migrateMiiDraft(old), MiiDraftMigrationError);
});

test('Mii assignments follow pick order across teams and preserve both slots and original identities', () => {
  let { season } = draftedSeason({ finalized: false });
  const queue = miiDraftQueue(season);
  assert.deepEqual(queue.map(({ clubId, slotId }) => [clubId, slotId]), [
    ['west-3', 'red-mii-female'], ['east-1', 'blue-mii-male'],
  ]);
  assert.throws(() => applyAction(season, { action: 'choose-mii', slotId: queue[1].slotId, avatarId: 'borat' }), /pick order/);
  assert.throws(() => applyAction(season, { action: 'finalize-setup' }), /every drafted Mii/);
  season = applyAction(season, { action: 'choose-mii', slotId: queue[0].slotId, avatarId: 'borat' });
  assert.throws(() => applyAction(season, { action: 'choose-mii', slotId: queue[1].slotId, avatarId: 'borat' }), /already drafted/);
  season = applyAction(season, { action: 'choose-mii', slotId: queue[1].slotId, avatarId: 'mj-heehee' });
  season = applyAction(season, { action: 'undo-mii' });
  assert.deepEqual(miiDraftQueue(season).map(({ avatarId }) => avatarId), ['borat', null]);
  season = applyAction(season, { action: 'choose-mii', slotId: queue[1].slotId, avatarId: 'miss-hot' });
  season = applyAction(season, { action: 'finalize-setup' });
  assert.throws(() => applyAction(season, { action: 'undo-mii' }), /locked/);
  const borat = season.clubs.flatMap(club => club.roster).find(player => player.id === 'borat');
  const missHot = season.clubs.flatMap(club => club.roster).find(player => player.id === 'miss-hot');
  assert.equal(borat.engineName, 'Red Mii (F)');
  assert.equal(borat.miiAvatar.engineName, 'Yellow Mii');
  assert.equal(missHot.engineName, 'Blue Mii');
  assert.equal(missHot.miiAvatar.pickerName, 'Miss hot ');
});

test('captains are optional, an ordinary character can join eight Miis, and a Mii can lead off', async () => {
  let season = newSeason();
  const available = () => {
    const picked = new Set(season.draft.picks.map(({ playerId }) => playerId));
    return season.catalog.filter(player => !picked.has(player.id));
  };
  for (let pick = 0; pick < 64; pick += 1) {
    const chooseMii = season.draft.currentClubId === 'east-1';
    const player = available().find(player => Boolean(player.mii) === chooseMii && !player.captain);
    assert.ok(player);
    season = applyAction(season, { action: 'pick', playerId: player.id });
  }
  assert.equal(season.draft.currentClubId, 'east-1');
  assert.equal(season.clubs[0].roster.filter(player => player.mii).length, 8);
  assert.throws(() => applyAction(season, {
    action: 'pick', playerId: available().find(player => player.mii).id,
  }), /up to 8 Miis/);
  const ordinary = available().find(player => !player.mii && !player.captain);
  season = applyAction(season, { action: 'pick', playerId: ordinary.id });
  assert.equal(season.clubs[0].roster.length, 9);
  assert.ok(season.clubs[0].roster.every(player => !player.captain));
  while (!season.draft.complete) {
    season = applyAction(season, { action: 'pick', playerId: available().find(player => !player.mii).id });
  }
  const inventory = Array.from({ length: 8 }, (_, index) => ({
    avatarId: 'test-avatar-' + index, playerId: 'test-avatar-' + index,
    name: 'Test Avatar ' + index, pickerName: 'Avatar ' + index, index,
    engineName: 'Pink Mii (F)', color: 'Pink', gender: 'female',
  }));
  season = refreshMiiInventory(season, inventory);
  for (const [index, pick] of miiDraftQueue(season).entries()) {
    season = applyAction(season, { action: 'choose-mii', slotId: pick.slotId, avatarId: inventory[index].avatarId });
  }
  season = applyAction(season, { action: 'finalize-setup' });
  const { request } = setup(season);
  const admin = await request('/sign-in', { body: { code: adminSecret } });
  const [{ code }] = (await request('/invites', { cookie: admin.cookie, body: { clubId: 'east-1' } })).data.invites;
  const manager = await request('/sign-in', { body: { code } });
  const match = season.fixtures.find(fixture => fixture.homeId === 'east-1');
  const home = season.clubs.find(club => club.id === 'east-1');
  const mii = home.roster.find(player => player.mii);
  const submit = await request('/actions', { cookie: manager.cookie, body: {
    action: 'submit', matchId: match.id, side: 'home', submission: card('home', home, mii.id),
  } });
  assert.equal(submit.status, 200);
  assert.equal(submit.data.state.fixtures.find(fixture => fixture.id === match.id).submissions.home.battingOrder[0], mii.id);
});

test('an available captain stays draftable even when other teams have none', () => {
  let season = newSeason();
  for (let index = 0; index < 48; index += 1) {
    const claimed = new Set(season.draft.picks.map(({ playerId }) => playerId));
    const chooseCaptain = ['east-1', 'east-2'].includes(season.draft.currentClubId);
    const choice = season.catalog.find(player => Boolean(player.captain) === chooseCaptain &&
      !player.mii && !claimed.has(player.id));
    assert.ok(choice);
    season = applyAction(season, { action: 'pick', playerId: choice.id });
  }
  assert.equal(season.draft.picks.filter(pick => season.catalog.find(player => player.id === pick.playerId).captain).length, 12);
  assert.equal(season.clubs.filter(club => !club.roster.some(player => player.captain)).length, 6);
});

test('commissioner reset clears partial Mii setup and draft cards, preserving configured clubs and private access', async () => {
  let { season } = draftedSeason({ finalized: false });
  const renamed = season.clubs[0];
  renamed.name = 'Commissioner Team Name';
  season.draft.order = [...season.draft.order].reverse();
  season.setup.inventoryRequestedAt = '2026-12-05T10:20:30Z';
  season.setup.inventoryUpdatedAt = '2026-12-05T10:21:00Z';
  const slotId = miiDraftQueue(season)[0].slotId;
  season = applyAction(season, { action: 'choose-mii', slotId, avatarId: 'borat' });
  const backend = setup(season);
  const { request } = backend;
  const admin = await request('/sign-in', { body: { code: adminSecret } });
  const invites = (await request('/invites', { cookie: admin.cookie, body: {} })).data.invites;
  const manager = await request('/sign-in', { body: { code: invites[0].code } });
  const reset = (cookie, expectedPick) => request('/actions', { cookie, body: { action: 'reset-draft', expectedPick } });
  assert.equal((await reset(manager.cookie, 72)).status, 403);
  assert.equal((await reset(admin.cookie)).status, 409);
  assert.equal((await reset(admin.cookie, 71)).status, 409);
  assert.equal(backend.stored().season.draft.picks.length, 72);
  backend.saveResults({ matches: [{ matchId: 's9-01' }] });
  assert.equal((await reset(admin.cookie, 72)).status, 409);
  assert.equal(backend.stored().season.draft.picks.length, 72);
  backend.saveResults(null);
  const snapshot = await reset(admin.cookie, 72);
  assert.equal(snapshot.status, 200);
  const resetSeason = snapshot.data.state;
  assert.equal(resetSeason.clubs[0].name, 'Commissioner Team Name');
  assert.ok(resetSeason.clubs.every((club, index) => club.roster.length === 0 && club.division === season.clubs[index].division));
  assert.deepEqual(resetSeason.draft.order, season.draft.order);
  assert.equal(resetSeason.draft.currentClubId, season.draft.order[0]);
  assert.deepEqual(resetSeason.draft.picks, []);
  assert.equal(resetSeason.draft.complete, false);
  assert.deepEqual(resetSeason.setup.miiAssignments, {});
  assert.deepEqual(resetSeason.setup.miiSlots, season.setup.miiSlots);
  assert.deepEqual(resetSeason.setup.miiQueue, []);
  assert.equal(resetSeason.setup.inventoryRequestedAt, season.setup.inventoryRequestedAt);
  assert.equal(resetSeason.setup.inventoryUpdatedAt, season.setup.inventoryUpdatedAt);
  assert.equal((await request('/account', { cookie: manager.cookie })).status, 200);
  assert.equal((await request('/sign-in', { body: { code: invites[1].code } })).status, 200);
});

test('commissioner reset refuses a finalized schedule or an existing fixture or runner', async () => {
  const { season } = draftedSeason();
  for (const blocked of [season, { ...season, setup: { ...season.setup, finalized: false } }, {
    ...newSeason(), attempt: { matchId: 's9-01' },
  }]) {
    const backend = setup(blocked);
    const { request } = backend;
    const admin = await request('/sign-in', { body: { code: adminSecret } });
    const denied = await request('/actions', { cookie: admin.cookie, body: {
      action: 'reset-draft', expectedPick: blocked.draft.picks.length,
    } });
    assert.equal(denied.status, 409);
    assert.deepEqual(backend.stored().season, blocked);
  }
});
