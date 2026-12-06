import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const season = 'season-9';
const resultsKey = 'season/season-9';
const expectedMatches = new Map([
  ['s9-01', { playedAt: '2026-12-04T20:19:00.900673+00:00', away: 8, home: 4 }],
  ['s9-02', { playedAt: '2026-12-05T02:02:27.847014+00:00', away: 15, home: 6 }],
]);

class ResetError extends Error {
  constructor(status, message, backupId) {
    super(message);
    this.status = status;
    this.backupId = backupId;
  }
}

function reply(status, body) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

function authorized(header, secret) {
  const supplied = /^Bearer ([^\s]{32,256})$/i.exec(header ?? '')?.[1];
  if (!supplied || !/^[^\s]{32,256}$/.test(secret ?? '')) return false;
  const digest = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(supplied), digest(secret));
}

function read(store, key) {
  return store.getWithMetadata(key, { consistency: 'strong', type: 'json' });
}

function timestampMicros(value) {
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(value ?? '');
  if (!parts) return null;
  const secondMillis = Date.parse(parts[1] + parts[3]);
  return Number.isFinite(secondMillis) ? BigInt(secondMillis) * 1000n + BigInt((parts[2] ?? '').padEnd(6, '0')) : null;
}

function sameTestMatch(match) {
  const expected = expectedMatches.get(match?.matchId);
  return !!expected && timestampMicros(match.playedAt) === timestampMicros(expected.playedAt) && match.teams?.length === 2
    && match.teams.find(team => team.side === 'home')?.score === expected.home
    && match.teams.find(team => team.side === 'away')?.score === expected.away;
}

function exactTests(matches) {
  return Array.isArray(matches) && matches.length === expectedMatches.size
    && new Set(matches.map(match => match?.matchId)).size === expectedMatches.size && matches.every(sameTestMatch);
}

function compatibleWorkspace(record) {
  const state = record?.season;
  if (record?.version !== 1 || record.season9PracticeReset || state?.id !== season || !state.setup?.finalized
      || state.draft?.picks?.length !== 72 || state.draft.order?.length !== 8 || state.clubs?.length !== 8
      || state.fixtures?.length !== 40 || state.runner || state.attempt) return false;
  const completed = state.fixtures.filter(fixture => fixture.completed);
  return completed.length === expectedMatches.size && new Set(completed.map(fixture => fixture.id)).size === completed.length
    && completed.every(fixture => expectedMatches.has(fixture.id))
    && state.fixtures.every(fixture => expectedMatches.has(fixture.id) ||
      (!fixture.claimId && !fixture.queued && !Object.values(fixture.submissions ?? {}).some(Boolean)));
}

function preservesArchive(current, baseline) {
  const archive = rows => new Map(rows.filter(row => row.archived != null).map(row => [
    row.name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase(), row.archived,
  ]));
  return ['batting', 'pitching'].every(group => isDeepStrictEqual(
    archive(current.allTimeStats[group]), archive(baseline.allTimeStats[group]),
  ));
}

function freshWorkspace(record, backupId) {
  const previous = record.season;
  return { ...record, season9PracticeReset: backupId, season: {
    ...previous,
    clubs: previous.clubs.map(club => ({ ...club, roster: [] })),
    draft: { ...previous.draft, picks: [], complete: false, currentClubId: previous.draft.order[0] },
    fixtures: [],
    setup: { ...previous.setup, finalized: false, miiAssignments: {} },
  } };
}

async function replace(store, key, data, previous) {
  return store.setJSON(key, data, { onlyIfMatch: previous.etag, metadata: previous.metadata });
}

async function backup(store, key, row) {
  if (!(await store.setJSON(key, row, { onlyIfNew: true })).modified) {
    throw new Error('The reset backup already exists.');
  }
}

async function reset(openStore, baseline) {
  const workspace = openStore('season9-workspace');
  const results = openStore('league-results');
  const [workspaceRow, resultsRow] = await Promise.all([read(workspace, season), read(results, resultsKey)]);
  if (!workspaceRow?.etag || !resultsRow?.etag || !compatibleWorkspace(workspaceRow.data)
      || resultsRow.data?.snapshot?.season?.id !== season || !exactTests(resultsRow.data.snapshot.matches)) {
    throw new ResetError(409, 'The Season 9 data no longer matches the confirmed test games.');
  }
  if (baseline.season?.id !== season || baseline.matches?.length !== 0 || !preservesArchive(resultsRow.data.snapshot, baseline)) {
    throw new ResetError(409, 'The Season 9 historical baseline could not be confirmed.');
  }

  const backupId = `season9-practice-reset/${randomUUID()}`;
  const backups = openStore('season9-reset-backups');
  await Promise.all([
    backup(backups, `${backupId}/workspace`, workspaceRow),
    backup(backups, `${backupId}/results`, resultsRow),
  ]);
  const nextWorkspace = freshWorkspace(workspaceRow.data, backupId);
  const nextResults = { revision: 0, snapshot: baseline };
  let workspaceWrite;
  try { workspaceWrite = await replace(workspace, season, nextWorkspace, workspaceRow); }
  catch {
    const latest = await read(workspace, season).catch(() => null);
    if (!latest?.etag || !isDeepStrictEqual(latest.data, nextWorkspace)) {
      throw new ResetError(503, 'Could not confirm the workspace replacement. Check the protected backup.', backupId);
    }
    workspaceWrite = { modified: true, etag: latest.etag };
  }
  if (!workspaceWrite.modified) throw new ResetError(409, 'The draft changed during backup. Retry the reset.');

  let resultsWrite;
  try { resultsWrite = await replace(results, resultsKey, nextResults, resultsRow); }
  catch {
    const latest = await read(results, resultsKey).catch(() => null);
    if (!latest) throw new ResetError(503, 'Could not confirm the results replacement. Check the protected backup.', backupId);
    resultsWrite = { modified: isDeepStrictEqual(latest.data, nextResults) };
  }
  if (!resultsWrite.modified) {
    const current = workspaceWrite.etag ? workspaceWrite : await read(workspace, season);
    const unchanged = workspaceWrite.etag || isDeepStrictEqual(current?.data, nextWorkspace);
    const restored = unchanged && (await replace(workspace, season, workspaceRow.data, {
      etag: current.etag, metadata: workspaceRow.metadata,
    }).catch(() => null))?.modified;
    throw new ResetError(restored ? 409 : 503, restored ? 'The results changed and the draft was restored.'
      : 'The results changed and the draft could not be restored. Check the protected backup.', backupId);
  }
  return { ok: true, removedMatches: [...expectedMatches.keys()], backupId };
}

export function createSeason9Reset({ openStore, baseline, config }) {
  return async function season9Reset(request, context) {
    const deploy = context?.deploy;
    const settings = config();
    if (deploy?.context !== 'production' || deploy.published !== true || settings.season !== season) {
      return reply(404, { ok: false, error: 'The Season 9 reset is unavailable.' });
    }
    if (request.method !== 'POST') return reply(405, { ok: false, error: 'Use POST for the Season 9 reset.' });
    if (request.headers.get('origin') !== new URL(request.url).origin ||
        !authorized(request.headers.get('authorization'), settings.secret)) {
      return reply(401, { ok: false, error: 'Commissioner authorization is required.' });
    }
    if (request.headers.get('x-sluggers-reset') !== 'confirmed-december-4-test-games') {
      return reply(400, { ok: false, error: 'The confirmed Season 9 test reset was not selected.' });
    }
    try { return reply(200, await reset(openStore, baseline)); }
    catch (error) {
      return error instanceof ResetError
        ? reply(error.status, { ok: false, error: error.message, ...(error.backupId ? { backupId: error.backupId } : {}) })
        : reply(503, { ok: false, error: 'The Season 9 reset could not be completed.' });
    }
  };
}
