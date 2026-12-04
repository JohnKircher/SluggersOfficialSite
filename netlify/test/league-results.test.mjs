import assert from 'node:assert/strict';
import test from 'node:test';
import { createLeagueResultsHandler } from '../lib/league-results.mjs';

const token = 'integration-test-token';
const activeSeason = 'season-9';
const url = 'http://localhost/.netlify/functions/league-results';

function memoryStore() {
  let entry = null;
  let changes = 0;
  return {
    writes: () => changes,
    async getWithMetadata(key, options) {
      assert.equal(key, 'season/season-9');
      assert.deepEqual(options, { type: 'json', consistency: 'strong' });
      return structuredClone(entry);
    },
    async setJSON(key, data, condition) {
      assert.equal(key, 'season/season-9');
      assert.equal(Object.keys(condition).length, 1);
      const matches = condition.onlyIfNew === true ? !entry : entry?.etag === condition.onlyIfMatch;
      if (!matches) return { modified: false };
      entry = { data: structuredClone(data), etag: `etag-${++changes}` };
      return { modified: true, etag: entry.etag };
    },
  };
}

function player(playerId, name = playerId) {
  return { playerId, name };
}

function match(matchId = 'fixture-1') {
  const teams = ['away', 'home'].map((side, index) => {
    const lineup = Array.from({ length: 9 }, (_, spot) => player(`${side}-${spot}`));
    const score = index + 1;
    return {
      side, name: side, clubId: side, inningRuns: [score, 0, null], score, lineup,
      batting: lineup.map(row => ({ ...row, counts: {}, positions: ['P'] })),
      pitching: [{ ...lineup[0], outs: 21, counts: {} }],
    };
  });
  return { matchId, teams, stadium: 'Mario Stadium', playedAt: '2026-12-03T23:00:00Z', innings: 7, mvp: null };
}

function report(matches = [match()]) {
  const mvp = matches.filter(row => row.mvp).map(row => ({ matchId: row.matchId, ...row.mvp }));
  return {
    revision: matches.length + mvp.length,
    snapshot: {
      season: { id: activeSeason, label: 'Season 9' },
      matches, standings: [], seasonStats: { batting: [], pitching: [] },
      allTimeStats: { batting: [{ ...player('archived:mario', 'Mario'), archived: { hits: 141 } }],
        pitching: [], note: 'Archived totals' },
      leaders: { batting: [], pitching: [] }, awards: { mvp },
    },
  };
}

function setup(config = {}) {
  const store = memoryStore();
  const handle = createLeagueResultsHandler({ activeSeason, publishToken: token, openStore: () => store, ...config });
  const get = () => handle(new Request(url));
  const put = (value, bearer = token) => handle(new Request(url, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
    body: JSON.stringify(value),
  }));
  return { get, put, store, handle };
}

test('the feed is empty until an authorized official publication', async () => {
  const { get, put, store } = setup();
  assert.equal((await get()).status, 404);
  assert.equal((await put(report(), 'bad-token')).status, 401);
  assert.equal((await put(report([match('exhibition-sample')]))).status, 422);
  assert.equal((await put(report([match('season-8-pilot')]))).status, 422);
  assert.equal(store.writes(), 0);
  assert.deepEqual(await (await put(report())).json(), { ok: true, revision: 1, published: true });
  const response = await get();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), report().snapshot);
});

test('a replay has no effect and a stale revision cannot replace a new one', async () => {
  const { put, store } = setup();
  await put(report());
  assert.deepEqual(await (await put(report())).json(), { ok: true, revision: 1, published: false });
  assert.equal((await put(report([match(), match('fixture-2')]))).status, 200);
  const rejected = await put(report());
  assert.equal(rejected.status, 409);
  assert.equal((await rejected.json()).revision, 2);
  assert.equal(store.writes(), 2);
});

test('existing box scores cannot be replaced in a newer snapshot', async () => {
  const { put } = setup();
  await put(report());
  const revised = match();
  revised.teams[0].score = 4;
  revised.teams[0].inningRuns[0] = 4;
  assert.equal((await put(report([revised, match('fixture-2')]))).status, 409);
});

test('official publication allows only audited RBI corrections and rejects practice fixtures', async () => {
  const { get, put } = setup({ official: true });
  assert.equal((await put(report([match('s9-test-01')]))).status, 422);
  const base = match('s9-01');
  for (const team of base.teams) for (const row of team.batting) row.counts.RBI = 0;
  assert.equal((await put(report([base]))).status, 200);

  const revised = structuredClone(base);
  revised.teams[1].batting[0].counts.RBI = 1;
  const update = report([revised]);
  update.snapshot.corrections = [{ matchId: 's9-01', side: 'home', playerId: 'home-0',
    previous: 0, value: 1, recordedAt: '2026-12-04T08:00:00Z' }];
  update.revision += 1;
  const unrecordedChange = structuredClone(update);
  unrecordedChange.snapshot.matches[0].teams[0].batting[0].counts.RBI = 1;
  assert.equal((await put(unrecordedChange)).status, 409);
  assert.equal((await put(update)).status, 200);
  assert.equal((await (await get()).json()).matches[0].teams[1].batting[0].counts.RBI, 1);
  const erasedAudit = report([revised, match('s9-02'), match('s9-03')]);
  assert.equal((await put(erasedAudit)).status, 409);
});

test('a confirmed MVP can be appended once and must belong to the match', async () => {
  const { get, put } = setup();
  await put(report());
  const revised = match();
  revised.mvp = { ...player('home-99'), side: 'home', source: 'commissioner' };
  assert.equal((await put(report([revised]))).status, 422);
  revised.mvp = { ...player('home-0'), side: 'home', source: 'commissioner' };
  assert.equal((await put(report([revised]))).status, 200);
  assert.equal((await (await get()).json()).matches[0].mvp.playerId, 'home-0');
  revised.mvp = { ...player('home-1'), side: 'home', source: 'commissioner' };
  assert.equal((await put(report([revised, match('fixture-2')]))).status, 409);
});

test('historical inputs survive appends even when a player gets a league identity', async () => {
  const { put } = setup();
  await put(report());
  const update = report([match(), match('fixture-2')]);
  update.snapshot.allTimeStats.batting[0].archived.hits = 12;
  assert.equal((await put(update)).status, 409);
  update.snapshot.allTimeStats.batting[0] = { ...player('mario', 'Mario'), archived: { hits: 141 } };
  assert.equal((await put(update)).status, 200);
});

test('atomic creation handles simultaneous identical uploads', async () => {
  const { put, store } = setup();
  const responses = await Promise.all([put(report()), put(report()), put(report())]);
  assert.deepEqual(await Promise.all(responses.map(async response => response.status)), [200, 200, 200]);
  const results = await Promise.all(responses.map(response => response.json()));
  assert.equal(results.filter(result => result.published).length, 1);
  assert.equal(store.writes(), 1);
});

test('an existing snapshot cannot be overwritten without a storage fingerprint', async () => {
  const store = memoryStore();
  const { put } = setup({ openStore: () => store });
  assert.equal((await put(report())).status, 200);
  const originalRead = store.getWithMetadata;
  store.getWithMetadata = async (...args) => ({ ...await originalRead(...args), etag: undefined });
  assert.equal((await put(report([match(), match('fixture-2')]))).status, 503);
  assert.equal(store.writes(), 1);
});

test('invalid publication shapes leave storage untouched', async () => {
  const { put, store, handle } = setup();
  const malformed = report();
  malformed.snapshot.awards.mvp = [null];
  assert.equal((await put(malformed)).status, 422);
  malformed.snapshot.awards.mvp = [];
  malformed.snapshot.season.id = 'season-9-preview';
  assert.equal((await put(malformed)).status, 422);
  malformed.snapshot.season.id = 'season-9';
  malformed.revision += 1;
  assert.equal((await put(malformed)).status, 422);
  const badMethod = await handle(new Request(url, { method: 'POST' }));
  assert.equal(badMethod.status, 405);
  assert.equal(store.writes(), 0);
});

test('no requests touch storage when the official season is not configured', async () => {
  const { get, put } = setup({ activeSeason: undefined, openStore: () => assert.fail('Unexpected store access') });
  assert.equal((await get()).status, 404);
  assert.equal((await put(report())).status, 404);
});
