import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createRehearsalResults } from '../functions/rehearsal-results.mjs';

const preview = { deploy: { context: 'deploy-preview', published: false } };
const token = 'private-rehearsal-results-test-token';
const epoch = 1_800_000_000;
const digest = createHash('sha256').update(token).digest('hex');
const access = `${epoch + 300}.${digest}`;
const now = () => epoch * 1000;
const url = 'https://private-preview.invalid/.netlify/functions/rehearsal-results';

function request(method, bearer, payload) {
  const headers = {};
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  if (payload) headers['Content-Type'] = 'application/json';
  return new Request(url, { method, headers, body: payload ? JSON.stringify(payload) : undefined });
}

function report(seasonId = 'season-9-rehearsal') {
  const matches = [{
    matchId: 's9-test-01', stadium: 'Mario Stadium', playedAt: '2026-12-03T23:00:00Z', innings: 4,
    teams: ['home', 'away'].map((side, index) => {
      const lineup = Array.from({ length: 9 }, (_, slot) => ({ playerId: `${side}-${slot}`, name: `${side} ${slot}` }));
      return {
        side, clubId: side, name: side, score: 3 - index, lineup, inningRuns: [3 - index, 0, 0, 0],
        batting: lineup.map(player => ({ ...player, counts: {}, positions: ['P'] })),
        pitching: [{ ...lineup[0], outs: 12, counts: {} }],
      };
    }),
  }];
  return { revision: 1, snapshot: {
    season: { id: seasonId, label: 'Season 9 Rehearsal' }, matches, standings: [],
    seasonStats: { batting: [], pitching: [] }, allTimeStats: { batting: [], pitching: [], note: 'Career baseline' },
    leaders: { batting: [], pitching: [] }, awards: { mvp: [] },
  } };
}

test('the rehearsal route is unavailable outside unpublished Deploy Previews', async () => {
  const handler = createRehearsalResults({
    readAccess: () => assert.fail('Disabled deployments must not read the rehearsal credential'),
  });
  for (const deploy of [undefined, { context: 'production', published: true },
    { context: 'branch-deploy', published: false }, { context: 'deploy-preview', published: true }]) {
    const response = await handler(request('GET', token), { deploy });
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
});

test('both reads and writes require a valid unexpired bearer before touching storage', async () => {
  const openStore = () => assert.fail('Denied rehearsal requests must not open storage');
  const handler = createRehearsalResults({ readAccess: () => access, now, openStore });
  for (const method of ['GET', 'PUT']) {
    for (const bearer of [undefined, 'untrusted-rehearsal-results-test-token']) {
      const response = await handler(request(method, bearer), preview);
      assert.equal(response.status, 401);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
  }
  for (const setting of [undefined, token, `${epoch}.${digest}`, `${epoch + 86_401}.${digest}`]) {
    const disabled = createRehearsalResults({ readAccess: () => setting, now, openStore });
    assert.equal((await disabled(request('GET', token), preview)).status, 404);
  }
});

test('authorized rehearsal results round-trip once and the official season is rejected', async () => {
  let entry;
  let writes = 0;
  const store = {
    async getWithMetadata(key) {
      assert.equal(key, 'season/season-9-rehearsal');
      return structuredClone(entry);
    },
    async setJSON(key, data, condition) {
      assert.equal(key, 'season/season-9-rehearsal');
      assert.deepEqual(condition, { onlyIfNew: true });
      entry = { data: structuredClone(data), etag: String(++writes) };
      return { modified: true };
    },
  };
  const handler = createRehearsalResults({ readAccess: () => access, now, openStore: () => store });
  const envelope = report();
  assert.equal((await handler(request('PUT', token, report('season-9')), preview)).status, 422);
  assert.equal((await handler(request('GET', token), preview)).status, 404);
  const publish = () => handler(request('PUT', token, envelope), preview);
  assert.deepEqual(await (await publish()).json(), { ok: true, revision: 1, published: true });
  assert.deepEqual(await (await publish()).json(), { ok: true, revision: 1, published: false });
  const response = await handler(request('GET', token), preview);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), envelope.snapshot);
  assert.equal(writes, 1);
});
