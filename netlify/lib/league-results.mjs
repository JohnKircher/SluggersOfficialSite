import { createHash, timingSafeEqual } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const MAX_BYTES = 4 * 1024 * 1024;
const SEASON_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EXHIBITION_ID = /(?:^|[^a-z0-9])(?:preview|pilot|exhibition)(?:$|[^a-z0-9])/i;
const PRACTICE_ID = /(?:^|[^a-z0-9])(?:test|rehearsal)(?:$|[^a-z0-9])/i;
const PUBLIC_MATCH_FIELDS = new Set([
  'matchId', 'attemptId', 'battingFirstTeam', 'day', 'innings', 'items',
  'mercy', 'mvp', 'playedAt', 'stadium', 'stars', 'teams',
]);
const SIDES = new Set(['home', 'away']);

function reply(status, body, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extraHeaders },
  });
}

function problem(status, error, extra = {}) {
  return reply(status, { ok: false, error, ...extra });
}

export function unavailable() {
  return problem(404, 'No official league results are published.');
}

function authorized(header, token) {
  const provided = /^Bearer ([^\s]+)$/i.exec(header ?? '')?.[1];
  if (!provided || !token) return false;
  const digest = value => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(provided), digest(token));
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function text(value) {
  return typeof value === 'string' && Boolean(value.trim());
}

function count(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function list(value, rowTest) {
  return Array.isArray(value) && value.every(rowTest);
}

function unique(rows, field) {
  return new Set(rows.map(row => row[field])).size === rows.length;
}

function player(row) {
  return object(row) && text(row.playerId) && text(row.name);
}

function team(row) {
  return object(row) && text(row.clubId) && text(row.name) && SIDES.has(row.side)
    && count(row.score) && list(row.inningRuns, value => value === null || count(value))
    && row.inningRuns.reduce((total, inning) => total + (inning ?? 0), 0) === row.score
    && list(row.lineup, player) && row.lineup.length === 9 && unique(row.lineup, 'playerId')
    && list(row.batting, line => player(line) && object(line.counts) && list(line.positions, text))
    && row.batting.length === row.lineup.length
    && row.batting.every((line, index) => line.playerId === row.lineup[index].playerId)
    && list(row.pitching, line => player(line) && count(line.outs) && object(line.counts))
    && row.pitching.length > 0;
}

function match(row) {
  return object(row) && text(row.matchId) && !EXHIBITION_ID.test(row.matchId)
    && Object.keys(row).every(key => PUBLIC_MATCH_FIELDS.has(key))
    && text(row.playedAt) && Number.isFinite(Date.parse(row.playedAt))
    && text(row.stadium) && Number.isSafeInteger(row.innings) && row.innings > 0
    && list(row.teams, team) && row.teams.length === 2 && unique(row.teams, 'side')
    && unique(row.teams, 'clubId') && unique(row.teams, 'score')
    && (row.mvp == null || (player(row.mvp) && row.mvp.source === 'commissioner'
      && row.teams.some(club => club.side === row.mvp.side && club.lineup.some(
        line => line.playerId === row.mvp.playerId && (line.displayName ?? line.name) === row.mvp.name,
      ))));
}

function tables(value, rowTest) {
  return object(value) && list(value.batting, rowTest) && list(value.pitching, rowTest);
}

function standingsRow(row) {
  return object(row) && text(row.id) && text(row.name)
    && [row.wins, row.losses, row.runsFor, row.runsAgainst].every(count)
    && row.runDiff === row.runsFor - row.runsAgainst
    && Number.isFinite(row.winPct) && row.winPct >= 0 && row.winPct <= 1;
}

function leader(row) {
  return player(row) && text(row.label) && (Number.isFinite(row.value) || text(row.value));
}

function archiveName(name) {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function archivedRows(rows) {
  return rows.filter(row => row.archived != null);
}

function careerTable(snapshot) {
  return tables(snapshot, row => player(row) && (row.archived == null || object(row.archived)))
    && text(snapshot.note)
    && [snapshot.batting, snapshot.pitching].every(rows => {
      const archive = archivedRows(rows);
      return new Set(archive.map(row => archiveName(row.name))).size === archive.length;
    });
}

function rbiCorrection(event) {
  return object(event) && Object.keys(event).length === 6 && text(event.matchId) && text(event.playerId)
    && SIDES.has(event.side) && count(event.previous) && count(event.value) && event.previous !== event.value
    && text(event.recordedAt) && Number.isFinite(Date.parse(event.recordedAt));
}

function applyRbiCorrection(match, event, reverse = false) {
  const team = match?.teams.find(row => row.side === event.side);
  const player = team?.batting.find(row => row.playerId === event.playerId);
  const [previous, value] = reverse ? [event.value, event.previous] : [event.previous, event.value];
  if (!player || player.counts.RBI !== previous) return false;
  const otherRbi = team.batting.reduce((sum, row) => sum + (row === player ? 0 : row.counts.RBI), 0);
  if (!count(otherRbi) || otherRbi + value > team.score) return false;
  player.counts.RBI = value;
  return true;
}

function validate(envelope, activeSeason, official) {
  if (!object(envelope) || !count(envelope.revision) || envelope.revision === 0 || !object(envelope.snapshot)) {
    return 'Expected a positive revision and an official league snapshot.';
  }
  const { revision, snapshot } = envelope;
  if (!object(snapshot.season) || snapshot.season.id !== activeSeason || !text(snapshot.season.label)) {
    return 'This snapshot does not belong to the active official season.';
  }
  if (!list(snapshot.matches, match) || !snapshot.matches.length || !unique(snapshot.matches, 'matchId')) {
    return 'Expected completed official matches with unique match IDs.';
  }
  if (official && snapshot.matches.some(row => PRACTICE_ID.test(row.matchId))) {
    return 'Practice games cannot be published as official results.';
  }
  if (!list(snapshot.standings, standingsRow) || !unique(snapshot.standings, 'id')
      || !tables(snapshot.seasonStats, player) || !careerTable(snapshot.allTimeStats)
      || !tables(snapshot.leaders, leader) || !object(snapshot.awards) || !list(snapshot.awards.mvp, player)) {
    return 'The official standings, player totals, leaders, or awards are incomplete.';
  }
  const awards = new Map(snapshot.matches.filter(row => row.mvp).map(row => [row.matchId, row.mvp]));
  if (snapshot.awards.mvp.length !== awards.size || !unique(snapshot.awards.mvp, 'matchId')
      || !snapshot.awards.mvp.every(row => {
        const award = awards.get(row.matchId);
        return award && ['side', 'playerId', 'name'].every(field => award[field] === row[field]);
      })) {
    return 'The MVP list does not match the commissioner-confirmed game awards.';
  }
  const corrections = snapshot.corrections === undefined ? [] : snapshot.corrections;
  if (!list(corrections, rbiCorrection) || corrections.length > 1000 || (!official && corrections.length)) {
    return 'Expected an ordered audit of approved RBI corrections.';
  }
  if (corrections.length) {
    const games = new Map(snapshot.matches.map(row => [row.matchId, structuredClone(row)]));
    for (const event of corrections.toReversed()) {
      if (!applyRbiCorrection(games.get(event.matchId), event, true)) return 'An RBI correction does not match the box score.';
    }
  }
  if (revision !== snapshot.matches.length + awards.size + corrections.length) {
    return 'Count one revision per official match, confirmed MVP, and approved correction.';
  }
  return null;
}

function retainsHistory(previous, next) {
  const priorCorrections = previous.corrections ?? [];
  const nextCorrections = next.corrections ?? [];
  if (!isDeepStrictEqual(priorCorrections, nextCorrections.slice(0, priorCorrections.length))) return false;
  const adjusted = new Map(previous.matches.map(row => [row.matchId, structuredClone(row)]));
  for (const event of nextCorrections.slice(priorCorrections.length)) {
    const game = adjusted.get(event.matchId);
    if (game && !applyRbiCorrection(game, event)) return false;
  }
  const nextMatches = new Map(next.matches.map(match => [match.matchId, match]));
  for (const { mvp, ...match } of adjusted.values()) {
    const update = nextMatches.get(match.matchId);
    if (!update) return false;
    const { mvp: updatedMvp, ...updatedMatch } = update;
    if (!isDeepStrictEqual(match, updatedMatch) || (mvp != null && !isDeepStrictEqual(mvp, updatedMvp))) return false;
  }
  for (const group of ['batting', 'pitching']) {
    const updatedArchive = new Map(archivedRows(next.allTimeStats[group]).map(row => [archiveName(row.name), row.archived]));
    for (const row of archivedRows(previous.allTimeStats[group])) {
      if (!isDeepStrictEqual(row.archived, updatedArchive.get(archiveName(row.name)))) return false;
    }
  }
  return true;
}

async function readRevision(store, key) {
  return store.getWithMetadata(key, { type: 'json', consistency: 'strong' });
}

export { validate as validateResultSnapshot, retainsHistory as retainsResultHistory };

async function writeRevision(store, key, incoming) {
  let current;
  for (let attempt = 0; attempt < 3; attempt++) {
    current = await readRevision(store, key);
    if (current) {
      const { data } = current;
      if (incoming.revision === data.revision && isDeepStrictEqual(incoming.snapshot, data.snapshot)) {
        return reply(200, { ok: true, revision: data.revision, published: false });
      }
      if (incoming.revision <= data.revision || !retainsHistory(data.snapshot, incoming.snapshot)) {
        return problem(409, 'This revision conflicts with results already published.', { revision: data.revision });
      }
      if (!current.etag) throw new Error('Missing results fingerprint.');
    }
    const condition = current ? { onlyIfMatch: current.etag } : { onlyIfNew: true };
    const { modified } = await store.setJSON(key, incoming, condition);
    if (modified) return reply(200, { ok: true, revision: incoming.revision, published: true });
  }
  return problem(409, 'Another official publication is in progress.', { revision: current?.data.revision ?? 0 });
}

export function createLeagueResultsHandler({ activeSeason, publishToken, openStore, official = false }) {
  return async function handler(request) {
    if (!text(activeSeason) || !SEASON_ID.test(activeSeason) || EXHIBITION_ID.test(activeSeason)
      || (official && PRACTICE_ID.test(activeSeason))) return unavailable();
    const key = `season/${activeSeason}`;
    try {
      if (request.method === 'GET') {
        const record = await readRevision(openStore(), key);
        return record ? reply(200, record.data.snapshot) : unavailable();
      }
      if (request.method !== 'PUT') {
        return reply(405, { ok: false, error: 'Method not allowed.' }, { Allow: 'GET, PUT' });
      }
      if (!authorized(request.headers.get('authorization'), publishToken)) {
        return problem(401, 'Publisher authorization required.');
      }
      const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
      if (contentType !== 'application/json') {
        return problem(415, 'Expected application/json.');
      }
      if (Number(request.headers.get('content-length')) > MAX_BYTES) {
        return problem(413, 'The season snapshot exceeds 4 MiB.');
      }
      const body = await request.arrayBuffer();
      if (body.byteLength > MAX_BYTES) return problem(413, 'The season snapshot exceeds 4 MiB.');
      let incoming;
      try {
        incoming = JSON.parse(new TextDecoder().decode(body));
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        return problem(400, 'The submitted JSON could not be read.');
      }
      const error = validate(incoming, activeSeason, official);
      if (error) return problem(422, error);
      return await writeRevision(openStore(), key, { revision: incoming.revision, snapshot: incoming.snapshot });
    } catch {
      return problem(503, 'Official league results storage is temporarily unavailable.');
    }
  };
}
