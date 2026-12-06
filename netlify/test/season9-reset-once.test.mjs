import assert from 'node:assert/strict';
import test from 'node:test';
import { createSeason9Reset } from '../lib/season9-reset-once.mjs';

const origin = 'https://www.sluggersleague.com';
const token = 'fixture-only-commissioner-token-value';
const deploy = { deploy: { context: 'production', published: true } };
const season = { id: 'season-9' };
const players = { batting: [{ name: 'Mario', archived: { hits: 161 } }], pitching: [] };
const baseline = { season, matches: [], allTimeStats: players };

function game(matchId, playedAt, away, home) {
  return { matchId, playedAt, teams: [{ side: 'away', score: away }, { side: 'home', score: home }] };
}

function setup() {
  const results = { revision: 4, snapshot: { season, allTimeStats: players, matches: [
    game('s9-01', '2026-12-04T15:19:00.900673-05:00', 8, 4),
    game('s9-02', '2026-12-04T21:02:27.847014-05:00', 15, 6),
  ] } };
  const clubs = Array.from({ length: 8 }, (_, index) => ({ id: `club-${index}`, roster: ['drafted-player'] }));
  const workspace = { version: 1, invites: { inviter: {} }, sessions: { manager: {} }, season: {
    ...season,
    clubs,
    draft: { complete: true, order: clubs.map(club => club.id), picks: Array(72).fill('pick'), currentClubId: null },
    setup: { finalized: true, miiAssignments: { 'my-slot': 'my-avatar' }, miiSlots: ['my-avatar'] },
    fixtures: Array.from({ length: 40 }, (_, index) => ({
      id: `s9-${String(index + 1).padStart(2, '0')}`, completed: index < 2, submissions: index < 2 ? { home: {} } : {},
    })),
  } };
  const allStar = { matches: ['hold-aside'] };
  const previousSeason = { matches: ['archived-game'] };
  const bytes = value => ({ etag: 'before', data: structuredClone(value) });
  const records = new Map([
    ['season9-workspace/season-9', bytes(workspace)],
    ['league-results/season/season-9', bytes(results)],
    ['league-results/season/all-star', bytes(allStar)],
    ['league-results/season/season-8', bytes(previousSeason)],
  ]);
  let serial = 0;
  let concurrentResult = false;
  const handler = createSeason9Reset({ baseline, config: () => ({ season: 'season-9', secret: token }), openStore: name => ({
    async getWithMetadata(key) { return structuredClone(records.get(`${name}/${key}`)); },
    async setJSON(key, value, { onlyIfMatch, onlyIfNew }) {
      const path = `${name}/${key}`;
      if (concurrentResult && path === 'league-results/season/season-9') return { modified: false };
      const previous = records.get(path);
      if (onlyIfNew ? !!previous : previous?.etag !== onlyIfMatch) return { modified: false };
      const etag = String(++serial);
      records.set(path, { etag, data: structuredClone(value) });
      return { modified: true, etag };
    },
  }) });
  const request = (headers = {}) => new Request(origin + '/.netlify/functions/season9-reset-once', {
    method: 'POST', headers: { Origin: origin, Authorization: `Bearer ${token}`,
      'X-Sluggers-Reset': 'confirmed-december-4-test-games', ...headers },
  });
  return { allStar, handler, previousSeason, records, request, results, workspace,
    run: () => handler(request(), deploy), changeResults: () => { concurrentResult = true; } };
}

test('backup and reset only the two confirmed Season 9 tests and keep league setup', async () => {
  const sample = setup();
  const response = await sample.run();
  assert.equal(response.status, 200);
  const { backupId, removedMatches } = await response.json();
  assert.deepEqual(removedMatches, ['s9-01', 's9-02']);
  const { records } = sample;
  const actual = records.get('season9-workspace/season-9').data;
  assert.equal(actual.season.draft.currentClubId, 'club-0');
  assert.equal(actual.season.draft.complete, false);
  assert.deepEqual(actual.season.draft.picks, []);
  assert.deepEqual(actual.season.fixtures, []);
  assert.equal(actual.season.clubs.every(club => club.roster.length === 0), true);
  assert.deepEqual(actual.season.setup, { finalized: false, miiAssignments: {}, miiSlots: ['my-avatar'] });
  assert.deepEqual(actual.invites, sample.workspace.invites);
  assert.deepEqual(actual.sessions, sample.workspace.sessions);
  assert.deepEqual(records.get('league-results/season/season-9').data, { revision: 0, snapshot: baseline });
  assert.deepEqual(records.get('league-results/season/season-8').data, sample.previousSeason);
  assert.deepEqual(records.get('league-results/season/all-star').data, sample.allStar);
  assert.deepEqual(records.get(`season9-reset-backups/${backupId}/workspace`).data.data, sample.workspace);
  assert.deepEqual(records.get(`season9-reset-backups/${backupId}/results`).data.data, sample.results);
  assert.equal((await sample.run()).status, 409);
});

test('refuse anonymous, preview, and changed test data before writing', async () => {
  const sample = setup();
  assert.equal((await sample.handler(sample.request({ Authorization: '' }), deploy)).status, 401);
  assert.equal((await sample.handler(sample.request(), { deploy: { context: 'deploy-preview', published: false } })).status, 404);
  sample.records.get('league-results/season/season-9').data.snapshot.matches[1].playedAt = 'different';
  assert.equal((await sample.run()).status, 409);
  assert.equal(sample.records.size, 4);
});

test('recognize exact UTC game times and reject a different microsecond', async () => {
  const sample = setup();
  const [first, second] = sample.records.get('league-results/season/season-9').data.snapshot.matches;
  first.playedAt = '2026-12-04T20:19:00.900673Z';
  second.playedAt = '2026-12-05T02:02:27.847015+00:00';
  assert.equal((await sample.run()).status, 409);
  second.playedAt = '2026-12-05T02:02:27.847014+00:00';
  assert.equal((await sample.run()).status, 200);
});

test('restore the draft if a concurrent results change blocks the reset', async () => {
  const sample = setup();
  sample.changeResults();
  const response = await sample.run();
  assert.equal(response.status, 409);
  const { backupId } = await response.json();
  assert.deepEqual(sample.records.get('season9-workspace/season-9').data, sample.workspace);
  assert.deepEqual(sample.records.get(`season9-reset-backups/${backupId}/workspace`).data.data, sample.workspace);
});
