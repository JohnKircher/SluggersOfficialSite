import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { createAllStarWorkspace } from '../lib/all-star-workspace.mjs';
import { POSITIONS } from '../../scripts/season9-rules.mjs';

const host = 'https://league.example';
const code = 'test-only-super-sluggers-commissioner-secret';
const runner = 'test-only-super-sluggers-runner-token';
const key = createHmac('sha256', code).update('sluggers/all-star/discord-draft/v1').digest('hex');
const id = n => '1234567890123456' + String(n).padStart(2, '0');
const config = {
  server: 'Super Sluggers League', guildId: id(1), testChannelId: id(2), ownerId: id(13), policy: 'captain',
  teams: {
    carby: { channelId: id(3), captainId: id(10), ids: [10, 11, 12, 13].map(id) },
    jmo: { channelId: id(4), captainId: id(20), ids: [20, 21, 22, 23].map(id) },
  },
};

async function setup() {
  let data, cookie, barrier;
  let version = 0, time = 1_000_000;
  const store = {
    async getWithMetadata(name, options) {
      assert.equal(name, 'all-star-2026');
      assert.equal(options.consistency, 'strong');
      const row = data ? { data: structuredClone(data), etag: String(version) } : null;
      // Let competing confirmations both read the same version before either writes.
      if (barrier) {
        const wait = barrier;
        if (++wait.count === 2) { barrier = null; wait.resolve(); }
        await wait.promise;
      }
      return row;
    },
    async setJSON(name, next, condition) {
      assert.equal(name, 'all-star-2026');
      if (data ? condition.onlyIfMatch !== String(version) : condition.onlyIfNew !== true) return { modified: false };
      data = structuredClone(next);
      version++;
      return { modified: true };
    },
  };
  const handle = createAllStarWorkspace({ openStore: () => store, adminSecret: code, runnerToken: runner, now: () => time });
  async function request(route, { body, auth, admin, status = 200 } = {}) {
    const result = await handle(new Request(host + '/api/all-star/' + route, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        ...(route !== 'discord' && { Origin: host }),
        ...(auth && { Authorization: 'Bearer ' + auth }),
        ...(admin && { Cookie: cookie }),
      },
      body: body && JSON.stringify(body),
    }));
    const response = await result.json();
    if (status === null) return result.status;
    assert.equal(result.status, status, route + ' ' + result.status + ' ' + (response.error ?? ''));
    if (route === 'sign-in') cookie = result.headers.get('set-cookie').split(';')[0];
    return response;
  }
  await request('sign-in', { body: { code } });
  const manage = async (body, status) => (await request('actions', { admin: true, body, status })).state;
  const bot = (body, status) => request('discord', { auth: key, body, status });
  return {
    request, manage, bot,
    state: () => request('state', { admin: true }),
    advance: ms => { time += ms; },
    race: () => { barrier = { ...Promise.withResolvers(), count: 0 }; },
    pulse: (settings = config, status) => bot({ action: 'pulse', config: settings }, status),
    async start(mode, options = {}) {
      const state = await manage({ action: 'discord-start', mode, expectedPick: 0, ...options });
      return state.discord;
    },
    async visible() {
      return { board: await request('public'), results: await request('results'), queue: await request('runner', { auth: runner }) };
    },
  };
}

const current = room => ({ id: room.id, turn: room.turn, expectedPick: room.draft.picks.length });
function confirm(room, playerId, teamId = room.draft.currentTeamId) {
  const team = config.teams[teamId];
  return {
    action: 'confirm', ...current(room), playerId, teamId, guildId: config.guildId,
    userId: room.mode === 'test' ? config.ownerId : team.captainId,
    channelId: room.mode === 'test' ? config.testChannelId : team.channelId,
  };
}

test('the Discord key, runner token and commissioner cookie cannot replace one another', async () => {
  const api = await setup();
  const body = { action: 'pulse', config };
  for (const auth of [undefined, code, runner, key.slice(1)]) await api.request('discord', { body, auth, admin: true, status: 401 });
  const start = { action: 'discord-start', mode: 'live', expectedPick: 0 };
  await api.request('actions', { body: start, auth: key, status: 401 });
  await api.request('runner', { auth: key, status: 401 });
  await api.request('state', { auth: key, status: 401 });
  await api.bot(start, 422);
  await api.manage(start, 409);
  await api.pulse({ ...config, teams: null });
  await api.manage(start, 409);
  await api.pulse({ ...config, policy: 'team' }, 422);
  for (const override of [{ channelId: config.testChannelId }, { captainId: config.teams.jmo.captainId },
    { ids: [10, 11, 12, 20].map(id) }, { ids: [10, 11, 12].map(id) }]) {
    const altered = structuredClone(config);
    Object.assign(altered.teams.carby, override);
    await api.pulse(altered, 422);
  }
  assert.equal((await api.state()).discord, null);
});

test('private site rehearsal is invisible to the bot, public board, results, and match runner', async () => {
  const api = await setup();
  const baseline = await api.visible();
  const room = await api.start('test');
  assert.equal(room.siteOnly, true);
  assert.equal((await api.pulse()).session, null);
  await api.bot(confirm(room, 'bowser'), 403);
  const state = await api.manage({ action: 'discord-test-pick', ...current(room), teamId: 'carby', playerId: 'bowser' });
  assert.equal(state.discord.draft.picks.length, 1);
  assert.equal(state.draft.picks.length, 0);
  assert.equal((await api.pulse()).session, null);
  await api.manage({ action: 'pick', expectedPick: 0, playerId: 'bowser' }, 409);
  await api.manage({ action: 'discord-start', mode: 'live', expectedPick: 0 }, 409);
  await api.manage({ action: 'discord-delete-test', ...current(state.discord) });
  const privateRoom = await api.start('test', { siteOnly: true });
  assert.equal(privateRoom.siteOnly, true);
  assert.equal((await api.pulse()).session, null);
  assert.deepEqual(await api.visible(), baseline);
});

test('owner alone can test both sides in the test room and resetting or deleting invalidates outstanding confirms', async () => {
  const api = await setup();
  const before = await api.visible();
  await api.pulse();
  const testRoom = await api.start('test');
  assert.equal(testRoom.siteOnly, false);
  const first = confirm(testRoom, 'bowser');
  await api.bot({ ...first, userId: config.teams.carby.captainId }, 403);
  await api.bot({ ...first, channelId: config.teams.carby.channelId }, 403);
  const { session } = await api.bot(first);
  const second = await api.bot(confirm(session, 'daisy'));
  assert.deepEqual(second.session.draft.picks.map(p => p.teamId), ['carby', 'jmo']);
  assert.deepEqual(await api.visible(), before);
  const reset = await api.manage({ action: 'discord-reset-test', ...current(second.session) });
  assert.notEqual(reset.discord.id, first.id);
  assert.equal(reset.discord.draft.picks.length, 0);
  await api.bot(first, 409);
  const pending = confirm(reset.discord, 'daisy');
  await api.manage({ action: 'discord-delete-test', ...current(reset.discord) });
  assert.equal((await api.pulse()).session, null);
  await api.bot(pending, 409);
  await api.start('live');
  await api.bot(pending, 409);
  assert.deepEqual(await api.visible(), before);
});

test('a completed 18-pick rehearsal can be wiped without changing a partial official draft', async () => {
  const api = await setup();
  await api.manage({ action: 'pick', playerId: 'bowser', expectedPick: 0 });
  const before = await api.visible();
  await api.pulse({ ...config, teams: null });
  let room = await api.start('test', { expectedPick: 1 });
  assert.equal(room.draft.picks.length, 0);
  for (const player of before.board.pool.slice(0, 18)) {
    ({ session: room } = await api.bot(confirm(room, player.id)));
  }
  assert.equal(room.status, 'complete');
  assert.deepEqual(room.teams.map(team => team.roster.length), [9, 9]);
  assert.deepEqual(await api.visible(), before);
  const { discord } = await api.manage({ action: 'discord-reset-test', ...current(room) });
  assert.equal(discord.status, 'active');
  assert.deepEqual(discord.teams.map(team => team.roster.length), [0, 0]);
  const state = await api.manage({ action: 'discord-delete-test', ...current(discord) });
  assert.equal(state.discord, null);
  assert.deepEqual(await api.visible(), before);
});

test('live picks require the on-clock captain, correct guild, correct private room, and an unused pick', async () => {
  const api = await setup();
  await api.pulse();
  const live = await api.start('live');
  const pick = confirm(live, 'bowser');
  for (const userId of [config.ownerId, id(12), config.teams.jmo.captainId, id(99)]) await api.bot({ ...pick, userId }, 403);
  await api.bot({ ...pick, channelId: config.teams.jmo.channelId }, 403);
  await api.bot({ ...pick, guildId: id(91) }, 403);
  await api.bot(confirm(live, 'bowser', 'jmo'), 409);
  await api.bot({ ...pick, playerId: 'not-in-pool' }, 422);
  await api.manage({ ...pick, action: 'discord-test-pick' }, 409);
  await api.manage({ ...current(live), action: 'discord-delete-test' }, 409);
  await api.manage({ ...current(live), action: 'discord-reset-test' }, 409);
  api.race();
  const statuses = await Promise.all([pick, { ...pick, playerId: 'daisy' }].map(body => api.bot(body, null)));
  assert.deepEqual(statuses.sort(), [200, 409]);
  const { session } = await api.pulse();
  assert.equal(session.draft.picks.length, 1);
  await api.bot(pick, 409);
  await api.bot(confirm(session, session.draft.picks[0].playerId), 422);
  assert.deepEqual((await api.request('public')).draft, session.draft);
});

test('pause, offline bot and changed rooms block picks. Manual handoff keeps the existing roster', async () => {
  const api = await setup();
  await api.pulse();
  const live = await api.start('live');
  const first = confirm(live, 'bowser');
  const { discord: paused } = await api.manage({ action: 'discord-pause', ...current(live) });
  await api.bot(first, 409);
  await api.bot(confirm(paused, 'bowser'), 409);
  api.advance(65_001);
  assert.equal((await api.state()).discordBot.online, false);
  const resume = { action: 'discord-resume', ...current(paused) };
  await api.manage(resume, 409);
  const changed = structuredClone(config);
  changed.teams.jmo.channelId = id(98);
  const mismatch = await api.pulse(changed);
  assert.equal(mismatch.mismatch, true);
  assert.equal(mismatch.session, null);
  await api.manage(resume, 409);
  await api.pulse();
  const { discord: resumed } = await api.manage(resume);
  assert.notEqual(resumed.turn, live.turn);
  await api.bot(first, 409);
  api.advance(70_000);
  await api.bot(confirm(resumed, 'bowser'), 403);
  await api.pulse();
  const { session } = await api.bot(confirm(resumed, 'bowser'));
  await api.manage({ action: 'undo', expectedPick: 1 }, 409);
  const pending = confirm(session, 'daisy');
  const ended = await api.manage({ action: 'discord-end', ...current(session) });
  assert.equal(ended.discord, null);
  assert.deepEqual(ended.draft, session.draft);
  await api.bot(pending, 409);
  const manual = await api.manage({ action: 'pick', expectedPick: 1, playerId: 'daisy' });
  assert.equal(manual.draft.picks[1].teamId, 'jmo');
  const continued = await api.start('live', { expectedPick: 2 });
  assert.deepEqual(continued.draft, manual.draft);
  assert.equal(continued.draft.currentTeamId, 'carby');
});

test('all 18 live picks update the public draft and support Mii setup, lineups and the Game 1 queue', async () => {
  const api = await setup();
  await api.pulse();
  await api.start('live');
  let { session } = await api.pulse();
  assert.equal(session.pool.length, 30);
  const picks = [...session.pool.filter(row => row.mii), ...session.pool.filter(row => !row.mii)].slice(0, 18);
  for (const [index, player] of picks.entries()) {
    assert.equal(session.draft.currentTeamId, index % 2 ? 'jmo' : 'carby');
    ({ session } = await api.bot(confirm(session, player.id)));
    assert.equal(session.draft.picks.length, index + 1);
    const publicState = await api.request('public');
    assert.deepEqual(publicState.draft, session.draft);
    assert.ok(!('discord' in publicState) && !('discordBot' in publicState));
  }
  assert.equal(session.status, 'complete');
  assert.equal(session.draft.currentTeamId, null);
  assert.deepEqual(session.teams.map(t => t.roster.length), [9, 9]);
  await api.bot(confirm(session, 'wario', 'carby'), 409);
  const assignments = picks.filter(p => p.mii).map(p => ({ playerId: p.id, color: 'Blue', gender: 'male' }));
  const state = await api.manage({ action: 'assign-miis', assignments });
  const game = state.games[0];
  for (const side of ['home', 'away']) {
    const team = state.teams.find(t => t.id === game[side + 'Id']);
    const order = team.roster.map(p => p.id);
    await api.manage({ action: 'submit', side, matchId: game.id, submission: {
      lineup: POSITIONS.map((position, i) => ({ position, id: order[i] })), battingOrder: order, pitchingOrder: order,
      starPlayerIds: [order[0]], statAdjustments: [], changes: [],
    } });
  }
  assert.deepEqual((await api.visible()).queue.fixtures, []);
  await api.manage({ action: 'launch', matchId: game.id });
  const visible = await api.visible();
  assert.deepEqual(visible.queue.fixtures.map(f => f.id), ['a26-01']);
  assert.doesNotMatch(JSON.stringify(visible), /discord|captainId|guildId|channelId|submissions/i);
  for (const payload of [await api.state(), visible, (await api.pulse()).session]) {
    const json = JSON.stringify(payload);
    for (const secret of [key, code, config.ownerId, config.guildId, config.teams.carby.captainId, config.teams.jmo.channelId]) {
      assert.ok(!json.includes(secret));
    }
  }
});
