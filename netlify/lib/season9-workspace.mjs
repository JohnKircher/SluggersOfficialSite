import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { resolveStadium } from '../../scripts/season9-rules.mjs';
import { applyAction, canResetDraft, migrateMiiDraft, miiDraftQueue, MiiDraftMigrationError, newSeason, refreshMiiInventory } from './season9-model.mjs';

const SEASON_ID = 'season-9';
const STATE_KEY = SEASON_ID;
const COOKIE = '__Host-sluggers-season9';
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const INVITE_MS = 7 * 24 * 60 * 60 * 1000;
const JSON_LIMIT = 65_536;
const SIDES = ['home', 'away'];
const COMMISSIONER_ACTIONS = new Set(['configure', 'pick', 'undo', 'choose-mii', 'undo-mii', 'finalize-setup', 'reschedule', 'move']);

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function respond(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...headers,
  } });
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function validSecret(secret) {
  return typeof secret === 'string' && /^[^\s]{32,256}$/.test(secret);
}

function sameSecret(expected, provided) {
  if (!validSecret(expected) || typeof provided !== 'string' || provided.length > 256) return false;
  return timingSafeEqual(Buffer.from(digest(expected), 'hex'), Buffer.from(digest(provided), 'hex'));
}

function tokenFrom(request) {
  return request.headers.get('cookie')?.match(/(?:^|;\s*)__Host-sluggers-season9=([A-Za-z0-9_-]{43})(?=;|$)/)?.[1];
}

function cookie(token = '', age = 0) {
  return `${COOKIE}=${token}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict`;
}

async function json(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    throw new HttpError(415, 'Send a JSON request.');
  }
  if (Number(request.headers.get('content-length')) > JSON_LIMIT) throw new HttpError(413, 'The request is too large.');
  let text = '';
  let size = 0;
  const decoder = new TextDecoder();
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > JSON_LIMIT) throw new HttpError(413, 'The request is too large.');
    text += decoder.decode(chunk, { stream: true });
  }
  let value;
  try { value = JSON.parse(text + decoder.decode()); } catch { throw new HttpError(400, 'Send valid JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Send a JSON object.');
  return value;
}

function initialRecord() {
  return { version: 1, season: newSeason(), invites: {}, sessions: {} };
}

async function readRecord(store) {
  const row = await store.getWithMetadata(STATE_KEY, { type: 'json', consistency: 'strong' });
  if (!row) return { data: initialRecord(), etag: null };
  if (!row.etag || row.data?.version !== 1 || row.data.season?.id !== SEASON_ID) {
    throw new Error('Season state has an incompatible revision.');
  }
  try { return { ...row, data: { ...row.data, season: migrateMiiDraft(row.data.season) } }; }
  catch (error) {
    if (error instanceof MiiDraftMigrationError) throw new HttpError(409, error.message);
    throw error;
  }
}

async function update(store, operation, { retries = 4 } = {}) {
  for (let index = 0; index < retries; index += 1) {
    const { data, etag } = await readRecord(store);
    const next = structuredClone(data);
    const { result, changed = true } = operation(next);
    if (!changed) return result;
    const condition = etag ? { onlyIfMatch: etag } : { onlyIfNew: true };
    if ((await store.setJSON(STATE_KEY, next, condition)).modified) return result;
  }
  throw new HttpError(409, 'Another season change was saved. Reload and try again.');
}

function validIdentity(state, identity) {
  return identity?.role === 'commissioner' ||
    (identity?.role === 'manager' && state.clubs.some(club => club.id === identity.clubId));
}

function identityFor(record, token, time, adminBinding) {
  const session = token && record.sessions[digest(token)];
  if (!session || session.expiresAt <= time || !validIdentity(record.season, session.identity)
    || (session.identity.role === 'commissioner' && (!adminBinding || session.adminBinding !== adminBinding))) {
    throw new HttpError(401, 'Sign in to Season 9.');
  }
  return session.identity;
}

function requireCommissioner(identity) {
  if (identity?.role !== 'commissioner') throw new HttpError(403, 'Only the commissioner can do that.');
}

function cleanAccess(record, time) {
  for (const map of [record.invites, record.sessions]) {
    for (const [key, row] of Object.entries(map)) {
      if (row.expiresAt <= time || !validIdentity(record.season, row.identity)) delete map[key];
    }
  }
}

function findFixture(state, matchId) {
  const match = state.fixtures.find(item => item.id === matchId);
  if (!match) throw new HttpError(404, 'This fixture does not exist.');
  return match;
}

const sideFor = (fixture, clubId) => SIDES.find(side => fixture[`${side}Id`] === clubId);

function readiness(match) {
  const submitted = Object.fromEntries(SIDES.map(side => [side, Boolean(match.submissions?.[side])]));
  return {
    submitted, ready: submitted.home && submitted.away, queued: Boolean(match.queued),
    claimed: Boolean(match.claimId && !match.completed), completed: Boolean(match.completed),
  };
}

function workspaceView(state, identity) {
  const official = { official: true, workspaceSite: true, id: state.id, name: state.name };
  if (identity.role === 'commissioner') {
    const active = state.fixtures.find(match => match.claimId && !match.completed);
    const waiting = state.fixtures.find(match => match.queued && !match.completed);
    const runner = active ? { phase: 'claimed', matchId: active.id, message: 'The Windows runner has this fixture.' }
      : waiting ? { phase: 'queued', matchId: waiting.id, message: 'Waiting for the Windows match runner.' } : null;
    return {
      ...state, ...official, runner,
      setup: { ...state.setup, miiQueue: miiDraftQueue(state) },
      fixtures: state.fixtures.map(({ claimId, previousClaimIds, ...match }) => ({ ...match, ...readiness({ ...match, claimId }) })),
    };
  }
  return {
    ...official,
    clubs: state.clubs.map(({ id, name, division, roster }) => ({
      id, name, division, roster: id === identity.clubId ? roster : [],
    })),
    draft: { complete: state.draft.complete },
    setup: { finalized: state.setup.finalized },
    fixtures: state.fixtures.flatMap(match => {
      const side = sideFor(match, identity.clubId);
      if (!side) return [];
      const { id, homeId, awayId, week, night, slot, scheduledAt, locked } = match;
      return [{
        id, homeId, awayId, week, night, slot, scheduledAt, locked: Boolean(locked), side, ...readiness(match),
        submissions: match.submissions[side] ? { [side]: match.submissions[side] } : {},
      }];
    }),
  };
}

function lockedFixture(state, match) {
  if (!state.setup.finalized || !state.draft.complete || !readiness(match).ready) {
    throw new HttpError(409, 'Finalize the season and save both match cards before launch.');
  }
  if (!resolveStadium(match.submissions.home.stadium, match.submissions.away.stadium)) {
    throw new HttpError(409, 'Neither home stadium choice is legal. Review the match cards before launch.');
  }
  const slots = new Map(state.setup.miiSlots.map(slot => [slot.avatarId, slot]));
  const draftSlots = new Map(state.catalog.filter(player => player.mii).map(player => [player.id, player]));
  const teams = SIDES.map(side => {
    const club = state.clubs.find(entry => entry.id === match[`${side}Id`]);
    if (!club) throw new HttpError(409, 'Both drafted teams are required.');
    if (club.roster.some(player => {
      if (!player.mii) return false;
      const avatar = slots.get(player.miiAvatar?.avatarId);
      const draftSlot = draftSlots.get(player.draftSlotId);
      if (!avatar || !draftSlot || state.setup.miiAssignments[draftSlot.id] !== player.id ||
        avatar.avatarId !== player.id || avatar.name !== player.name || draftSlot.engineName !== player.engineName) return true;
      return ['avatarId', 'name', 'pickerName', 'index', 'engineName', 'color', 'gender']
        .some(field => avatar[field] !== player.miiAvatar[field]);
    })) {
      throw new HttpError(409, 'A File 1 avatar changed after Mii assignment. Review the assignments before launch.');
    }
    return { teamId: club.id, teamName: club.name, roster: club.roster, submission: match.submissions[side] };
  });
  return { seasonId: state.id, matchId: match.id, home: teams[0], away: teams[1] };
}

function checkedAction(state, form) {
  try { return applyAction(state, form); } catch (error) { throw new HttpError(422, error.message); }
}

function applyWorkspaceAction(state, identity, form, now) {
  if (identity.role === 'manager') {
    if (form.action !== 'submit') throw new HttpError(403, 'Managers can only save their own match cards.');
    const match = findFixture(state, form.matchId);
    if (sideFor(match, identity.clubId) !== form.side || !SIDES.includes(form.side)) {
      throw new HttpError(403, 'This card belongs to a different team.');
    }
    if (match.locked || match.completed) throw new HttpError(409, 'The match card is locked.');
    return checkedAction(state, form);
  }
  requireCommissioner(identity);
  if (['pick', 'undo'].includes(form.action) && form.expectedPick != null && form.expectedPick !== state.draft.picks.length) {
    throw new HttpError(409, 'The draft changed. Reload before saving this pick.');
  }
  if (form.action === 'reset-draft') {
    if (!Number.isInteger(form.expectedPick) || form.expectedPick !== state.draft.picks.length) {
      throw new HttpError(409, 'The draft changed. Reload before resetting it.');
    }
    if (!canResetDraft(state)) throw new HttpError(409, 'A finalized draft or a season with matches cannot be reset.');
    return checkedAction(state, form);
  }
  if (COMMISSIONER_ACTIONS.has(form.action)) {
    if (['reschedule', 'move'].includes(form.action) && findFixture(state, form.matchId).locked) {
      throw new HttpError(409, 'A locked match cannot be moved or rescheduled.');
    }
    return checkedAction(state, form);
  }
  if (form.action === 'refresh-miis') {
    state.setup.inventoryRequestedAt = new Date(now).toISOString();
    return state;
  }
  if (['launch', 'lock', 'cancel-launch'].includes(form.action)) {
    const match = findFixture(state, form.matchId);
    if (match.completed || match.claimId) throw new HttpError(409, 'This match already has a runner or a result.');
    if (form.action === 'cancel-launch') {
      match.queued = false;
      match.locked = false;
    } else {
      lockedFixture(state, match);
      match.queued = true;
      match.locked = true;
    }
    return state;
  }
  throw new HttpError(400, 'Choose an official Season 9 action.');
}

function runnerQueue(state) {
  const names = new Map(state.clubs.map(club => [club.id, club.name]));
  return {
    ok: true, seasonId: state.id,
    inventoryRequestedAt: state.setup.inventoryRequestedAt ?? null,
    inventoryUpdatedAt: state.setup.inventoryUpdatedAt ?? null,
    fixtures: state.fixtures.filter(match => (match.queued || match.claimId) && !match.completed)
      .map(match => {
        const { id, homeId, awayId, week, night, slot, scheduledAt, locked } = match;
        return { id, homeId, awayId, homeName: names.get(homeId), awayName: names.get(awayId),
          week, night, slot, scheduledAt, locked: Boolean(locked), ...readiness(match) };
      }),
  };
}

function operateRunner(state, action, form, now, verifiedResults) {
  if (action === 'miis') {
    const inventory = form.inventory ?? form.miiInventory;
    if (!Array.isArray(inventory) || inventory.length > 100) throw new HttpError(422, 'Send the File 1 Mii inventory.');
    let next;
    try { next = refreshMiiInventory(state, inventory); } catch (error) { throw new HttpError(422, error.message); }
    state.setup = { ...next.setup, inventoryUpdatedAt: new Date(now).toISOString() };
    return { ok: true, count: state.setup.miiSlots.length };
  }
  const claimId = form.claimId ?? form.attemptId;
  if (typeof claimId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(claimId)) {
    throw new HttpError(422, 'Send a valid runner attempt ID.');
  }
  const verified = verifiedResults.some(result => result.matchId === form.matchId);
  const match = findFixture(state, form.matchId);
  const response = { ok: true, matchId: match.id, attemptId: claimId, claimId };
  if (action === 'claim') {
    if (match.completed || verified || !match.queued || (match.claimId && match.claimId !== claimId)
      || match.previousClaimIds?.includes(claimId)) {
      throw new HttpError(409, 'The fixture is completed, unavailable, or assigned to another attempt.');
    }
    if (state.fixtures.some(item => item !== match && item.claimId && !item.completed)) {
      throw new HttpError(409, 'Another fixture already has an active runner.');
    }
    const fixture = lockedFixture(state, match);
    match.claimId = claimId;
    match.locked = true;
    return { ...response, fixture };
  }
  if (action === 'release' && match.previousClaimIds?.includes(claimId)) return { ...response, released: true };
  if (match.claimId !== claimId) throw new HttpError(409, 'This attempt does not own the fixture.');
  if (action === 'complete') {
    if (!verified) throw new HttpError(409, 'A verified official game must be published before completing the fixture.');
    match.completed = true;
    match.queued = false;
    return { ...response, completed: true };
  }
  if (action === 'release') {
    if (verified || match.completed) throw new HttpError(409, 'A published official result cannot be released.');
    match.previousClaimIds = [...(match.previousClaimIds ?? []), claimId].slice(-10);
    delete match.claimId;
    match.queued = true;
    return { ...response, released: true };
  }
  throw new HttpError(404, 'Unknown Windows runner action.');
}

function spectatorView(state, results, baseline) {
  const source = results ?? baseline;
  const players = new Map(state.catalog.map(player => [player.id, player.name]));
  const avatars = new Map(state.setup.finalized ? state.clubs.flatMap(club => club.roster)
    .filter(player => player.draftSlotId).map(player => [player.draftSlotId, player]) : []);
  const matches = (source.matches ?? []).map(({ attemptId, ...match }) => match);
  const finished = new Map(matches.map(match => [match.matchId, match]));
  const clubs = state.clubs.map(({ id, name, division, roster }) => ({
    id, name, division, roster: roster.map(({ id: playerId, name: playerName, captain, draftSlotId, draftSlotName }) => ({
      id: playerId, name: playerName, captain, ...(draftSlotId ? { draftSlotId, draftSlotName } : {}),
    })),
  }));
  const standings = new Map((source.standings ?? []).map(row => [row.id, row]));
  return {
    season: { id: state.id, label: state.name },
    clubs,
    fixtures: state.fixtures.map(({ id, week, night, slot, homeId, awayId, scheduledAt }) => {
      const match = finished.get(id);
      const publicFixture = { id, week, night, slot, homeId, awayId, scheduledAt };
      if (match) publicFixture.matchCard = { stadium: match.stadium, day: match.day };
      return publicFixture;
    }),
    draft: {
      complete: state.draft.complete, currentClubId: state.draft.currentClubId, order: state.draft.order,
      picks: state.draft.picks.map(({ clubId, playerId }) => {
        const avatar = avatars.get(playerId);
        return { clubId, playerId, playerName: players.get(playerId),
          ...(avatar ? { avatarId: avatar.id, avatarName: avatar.name } : {}) };
      }),
    },
    standings: (state.setup.finalized ? clubs : []).map(({ id, name, division }) => ({
      id, name, division, wins: 0, losses: 0, runsFor: 0, runsAgainst: 0, runDiff: 0,
      ...standings.get(id),
    })),
    matches,
    seasonStats: source.seasonStats ?? { batting: [], pitching: [] },
    allTimeStats: source.allTimeStats ?? { batting: [], pitching: [] },
    leaders: source.leaders ?? { batting: [], pitching: [] },
    awards: source.awards ?? { mvp: [] },
  };
}

export function createSeasonWorkspace({ openStore, adminSecret, runnerToken, readResults = async () => null,
  baseline = {}, now = Date.now }) {
  const adminBinding = validSecret(adminSecret) ? digest(adminSecret) : null;
  return async function seasonWorkspace(request) {
    try {
      const url = new URL(request.url);
      const prefix = '/api/season9';
      if (!url.pathname.startsWith(prefix + '/')) throw new HttpError(404, 'This Season 9 route is unavailable.');
      const route = url.pathname.slice(prefix.length).replace(/\/$/, '');
      const method = request.method;
      const runner = route === '/runner' || route.startsWith('/runner/');
      if (runner) {
        const bearer = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
        if (!sameSecret(runnerToken, bearer)) throw new HttpError(401, 'Windows runner authorization required.');
      } else if (method === 'POST' && request.headers.get('origin') !== url.origin) {
        throw new HttpError(403, 'Submit changes from the league website.');
      }
      if (!['GET', 'POST'].includes(method)) throw new HttpError(405, 'Choose GET or POST.');
      const token = tokenFrom(request);
      const time = now();
      const store = openStore();
      if (method === 'GET' && route === '/public') {
        const [{ data }, results] = await Promise.all([readRecord(store), readResults()]);
        return respond(spectatorView(data.season, results, baseline));
      }
      if (method === 'GET' && (route === '/runner' || route === '/runner/fixtures')) {
        const { data } = await readRecord(store);
        return respond(runnerQueue(data.season));
      }
      if (method === 'POST' && ['/runner/claim', '/runner/release', '/runner/complete', '/runner/miis'].includes(route)) {
        const form = await json(request);
        const action = route.split('/').at(-1);
        const results = action === 'miis' ? [] : (await readResults())?.matches ?? [];
        const result = await update(store, ({ season }) => ({ result: operateRunner(season, action, form, time, results) }));
        return respond(result);
      }
      if (method === 'POST' && route === '/sign-in') {
        const form = await json(request);
        const code = typeof form.code === 'string' ? form.code.trim() : '';
        const signIn = await update(store, record => {
          cleanAccess(record, time);
          const key = /^[A-Za-z0-9_-]{24}$/.test(code) && digest(code);
          const invite = key && record.invites[key];
          const identity = sameSecret(adminSecret, code) ? { role: 'commissioner' } : invite?.identity;
          if (!validIdentity(record.season, identity)) throw new HttpError(401, 'Enter a valid unused invitation or commissioner code.');
          if (invite) delete record.invites[key];
          if (token) delete record.sessions[digest(token)];
          // Limit saved sessions while retaining several devices per league member.
          const active = Object.entries(record.sessions).filter(([, row]) => row.identity.role === identity.role &&
            row.identity.clubId === identity.clubId).sort(([, a], [, b]) => a.expiresAt - b.expiresAt);
          for (const [old] of active.slice(0, Math.max(0, active.length - 3))) delete record.sessions[old];
          const session = randomBytes(32).toString('base64url');
          record.sessions[digest(session)] = { identity, expiresAt: time + SESSION_MS,
            ...(identity.role === 'commissioner' ? { adminBinding } : {}) };
          return { result: { identity, session } };
        });
        return respond({ ok: true, identity: signIn.identity, official: true, workspaceSite: true }, 200,
          { 'Set-Cookie': cookie(signIn.session, SESSION_MS / 1000) });
      }
      if (method === 'POST' && route === '/sign-out') {
        if (token) await update(store, record => {
          const key = digest(token);
          if (!record.sessions[key]) return { changed: false };
          delete record.sessions[key];
          return {};
        });
        return respond({ ok: true }, 200, { 'Set-Cookie': cookie() });
      }
      if (method === 'GET') {
        const { data } = await readRecord(store);
        const identity = identityFor(data, token, time, adminBinding);
        if (route === '/account') return respond({ ok: true, identity, official: true, workspaceSite: true });
        if (route === '/state') return respond(workspaceView(data.season, identity));
        if (route === '/invites') {
          requireCommissioner(identity);
          return respond({ invites: Object.values(data.invites).filter(row => row.expiresAt > time) });
        }
        if (route === '/results') {
          requireCommissioner(identity);
          return respond(spectatorView(data.season, await readResults(), baseline));
        }
      }
      if (method === 'POST' && route === '/invites') {
        const form = await json(request);
        const result = await update(store, record => {
          requireCommissioner(identityFor(record, token, time, adminBinding));
          cleanAccess(record, time);
          const clubs = form.clubId == null ? record.season.clubs : record.season.clubs.filter(club => club.id === form.clubId);
          if (!clubs.length) throw new HttpError(404, 'Choose a team in Season 9.');
          const clubIds = new Set(clubs.map(club => club.id));
          for (const [key, invite] of Object.entries(record.invites)) if (clubIds.has(invite.identity.clubId)) delete record.invites[key];
          const invites = clubs.map(club => {
            const code = randomBytes(18).toString('base64url');
            const invite = { identity: { role: 'manager', clubId: club.id }, expiresAt: time + INVITE_MS };
            record.invites[digest(code)] = invite;
            return { ...invite, code };
          });
          return { result: { invites } };
        });
        return respond(result);
      }
      if (method === 'POST' && route === '/actions') {
        const form = await json(request);
        if (form.action === 'reset-draft') {
          const { data } = await readRecord(store);
          requireCommissioner(identityFor(data, token, time, adminBinding));
          const snapshot = await readResults();
          if (snapshot && !Array.isArray(snapshot.matches)) throw new Error('Could not verify the official results.');
          if (snapshot?.matches.length) throw new HttpError(409, 'A season with official results cannot be reset.');
        }
        const state = await update(store, record => {
          const identity = identityFor(record, token, time, adminBinding);
          record.season = applyWorkspaceAction(record.season, identity, form, time);
          return { result: workspaceView(record.season, identity) };
        }, { retries: 1 });
        return respond({ ok: true, state });
      }
      throw new HttpError(404, 'This Season 9 route is unavailable.');
    } catch (error) {
      if (error instanceof HttpError) return respond({ ok: false, error: error.message }, error.status);
      console.error('Season 9 workspace storage unavailable.', error?.name);
      return respond({ ok: false, error: 'The Season 9 workspace is temporarily unavailable.' }, 503);
    }
  };
}
