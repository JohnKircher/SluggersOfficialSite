import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  AllStarError, EVENT_ID, allStarRunnerAction, allStarRunnerQueue,
  newAllStarEvent, publishAllStarResults, viewAllStarEvent,
} from './all-star-model.mjs';
import { botAction, manageDraft, privateView } from './discord-draft.mjs';

const PREFIX = '/api/all-star';
const COOKIE = '__Host-sluggers-all-star';
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const ACTION_LIMIT = 128 * 1024;
const RESULT_LIMIT = 4 * 1024 * 1024;
const IDENTITY = Object.freeze({ role: 'commissioner' });

function reply(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: {
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...headers,
  } });
}

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

function hasSecret(secret) {
  return typeof secret === 'string' && /^[^\s]{32,256}$/.test(secret);
}

function authenticate(secret, provided) {
  return hasSecret(secret) && typeof provided === 'string' && provided.length <= 256
    && timingSafeEqual(Buffer.from(hash(secret), 'hex'), Buffer.from(hash(provided), 'hex'));
}

function bearer(request) {
  return /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
}

function sessionKey(request) {
  const token = request.headers.get('cookie')?.match(/(?:^|;\s*)__Host-sluggers-all-star=([A-Za-z0-9_-]{43})(?=;|$)/)?.[1];
  return token ? hash(token) : null;
}

function cookie(token = '', age = 0) {
  return `${COOKIE}=${token}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict`;
}

function requireSession(record, key, binding, time) {
  const session = key && record.sessions[key];
  if (!session || session.expiresAt <= time || !binding || session.binding !== binding) {
    throw new AllStarError(401, 'Sign in as commissioner to manage the All-Star series.');
  }
}

async function readJSON(request, limit) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    throw new AllStarError(415, 'Send a JSON request.');
  }
  if (Number(request.headers.get('content-length')) > limit) throw new AllStarError(413, 'The request is too large.');
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for await (const chunk of request.body ?? []) {
    size += chunk.byteLength;
    if (size > limit) throw new AllStarError(413, 'The request is too large.');
    text += decoder.decode(chunk, { stream: true });
  }
  let body;
  try { body = JSON.parse(text + decoder.decode()); } catch {
    throw new AllStarError(400, 'Send a valid JSON object.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AllStarError(400, 'Send a JSON object.');
  return body;
}

async function readRecord(store) {
  const row = await store.getWithMetadata(EVENT_ID, { type: 'json', consistency: 'strong' });
  if (!row) return { data: { version: 1, event: newAllStarEvent(), sessions: {} }, etag: null };
  if (!row.etag || row.data?.version !== 1 || row.data.event?.id !== EVENT_ID) {
    throw new Error('The All-Star state version is incompatible.');
  }
  return row;
}

async function update(store, operation) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const { data, etag } = await readRecord(store);
    const next = structuredClone(data);
    const { changed = true, result } = operation(next);
    if (!changed) return result;
    const condition = etag ? { onlyIfMatch: etag } : { onlyIfNew: true };
    if ((await store.setJSON(EVENT_ID, next, condition)).modified) return result;
  }
  throw new AllStarError(409, 'Another All-Star change was saved. Reload and try again.');
}

export function createAllStarWorkspace({ openStore, adminSecret, runnerToken, now = Date.now }) {
  const binding = hasSecret(adminSecret) ? hash(adminSecret) : null;
  const draftKey = binding && createHmac('sha256', adminSecret).update('sluggers/all-star/discord-draft/v1').digest('hex');
  return async function allStarWorkspace(request) {
    try {
      const url = new URL(request.url);
      if (!url.pathname.startsWith(PREFIX + '/')) throw new AllStarError(404, 'This All-Star route is unavailable.');
      const route = url.pathname.slice(PREFIX.length).replace(/\/$/, '');
      const method = request.method;
      if (method === 'POST' && route === '/discord') {
        if (!authenticate(draftKey, bearer(request))) throw new AllStarError(401, 'Draft bot authorization required.');
        const form = await readJSON(request, ACTION_LIMIT);
        return reply(await update(openStore(), record => botAction(record, form, now())));
      }
      const runnerRoute = route === '/runner' || route.startsWith('/runner/') || (route === '/results' && method === 'PUT');
      if (runnerRoute && !authenticate(runnerToken, bearer(request))) {
        throw new AllStarError(401, 'Windows runner authorization required.');
      }
      if (!runnerRoute && method !== 'GET' && request.headers.get('origin') !== url.origin) {
        throw new AllStarError(403, 'Submit changes from the league website.');
      }
      const store = openStore();
      const key = sessionKey(request);
      const time = now();

      if (method === 'GET' && route === '/public') {
        return reply(viewAllStarEvent((await readRecord(store)).data.event));
      }
      if (method === 'GET' && route === '/results') {
        const state = viewAllStarEvent((await readRecord(store)).data.event);
        return reply({
          season: state.season, standings: state.standings, winnerId: state.winnerId,
          matches: state.games.flatMap(game => game.result ? [game.result] : []), seasonStats: state.stats,
        });
      }
      if (method === 'GET' && ['/runner', '/runner/fixtures'].includes(route)) {
        return reply(allStarRunnerQueue((await readRecord(store)).data.event));
      }
      if (method === 'PUT' && route === '/results') {
        const body = await readJSON(request, RESULT_LIMIT);
        return reply(await update(store, ({ event }) => publishAllStarResults(event, body)));
      }
      if (method === 'POST' && ['/runner/claim', '/runner/release', '/runner/complete'].includes(route)) {
        const form = await readJSON(request, ACTION_LIMIT);
        return reply(await update(store, ({ event }) => allStarRunnerAction(event, route.split('/').at(-1), form)));
      }

      if (method === 'POST' && route === '/sign-in') {
        const { code } = await readJSON(request, ACTION_LIMIT);
        if (!authenticate(adminSecret, typeof code === 'string' ? code.trim() : null)) {
          throw new AllStarError(401, 'Enter a valid commissioner code.');
        }
        const token = randomBytes(32).toString('base64url');
        await update(store, record => {
          if (key) delete record.sessions[key];
          const sessions = Object.entries(record.sessions).filter(([, row]) => row.expiresAt > time && row.binding === binding)
            .sort(([, a], [, b]) => b.expiresAt - a.expiresAt);
          record.sessions = Object.fromEntries(sessions.slice(0, 7));
          record.sessions[hash(token)] = { binding, expiresAt: time + SESSION_MS };
          return {};
        });
        return reply({ ok: true, identity: IDENTITY }, 200, { 'Set-Cookie': cookie(token, SESSION_MS / 1000) });
      }
      if (method === 'POST' && route === '/sign-out') {
        if (key) await update(store, record => {
          if (!record.sessions[key]) return { changed: false };
          delete record.sessions[key];
          return {};
        });
        return reply({ ok: true }, 200, { 'Set-Cookie': cookie() });
      }
      if (method === 'GET' && ['/account', '/state'].includes(route)) {
        const { data } = await readRecord(store);
        requireSession(data, key, binding, time);
        return route === '/account' ? reply({ ok: true, identity: IDENTITY }) : reply(privateView(data, time));
      }
      if (method === 'POST' && route === '/actions') {
        const form = await readJSON(request, ACTION_LIMIT);
        const state = await update(store, record => {
          requireSession(record, key, binding, time);
          manageDraft(record, form, time);
          return { result: privateView(record, time) };
        });
        return reply({ ok: true, state });
      }
      throw new AllStarError(404, 'This All-Star route is unavailable.');
    } catch (error) {
      if (error instanceof AllStarError) return reply({ ok: false, error: error.message }, error.status);
      console.error('All-Star series storage unavailable.', error?.name);
      return reply({ ok: false, error: 'The All-Star series is temporarily unavailable.' }, 503);
    }
  };
}
