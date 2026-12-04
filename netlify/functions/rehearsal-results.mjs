import { createHash, timingSafeEqual } from 'node:crypto';
import { getDeployStore } from '@netlify/blobs';
import { createLeagueResultsHandler } from '../lib/league-results.mjs';

const rehearsalSeason = 'season-9-rehearsal';
const maximumLifetimeSeconds = 24 * 60 * 60;

function problem(status, error, extraHeaders = {}) {
  return Response.json({ ok: false, error }, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

function configuredDigest(value, time) {
  const match = /^(\d{1,12})\.([a-f0-9]{64})$/.exec(value ?? '');
  if (!match) return null;
  const remaining = Number(match[1]) - Math.floor(time / 1000);
  return remaining > 0 && remaining <= maximumLifetimeSeconds ? Buffer.from(match[2], 'hex') : null;
}

export function createRehearsalResults({
  openStore = () => getDeployStore({ name: 'league-rehearsal-results', consistency: 'strong' }),
  readAccess = () => process.env.SLUGGERS_REHEARSAL_ACCESS,
  now = Date.now,
} = {}) {
  return async function rehearsalResults(request, context) {
    const deploy = context?.deploy;
    if (deploy?.context !== 'deploy-preview' || deploy.published === true) {
      return problem(404, 'Rehearsal results are unavailable.');
    }

    const expectedDigest = configuredDigest(readAccess(), now());
    if (!expectedDigest) return problem(404, 'Rehearsal results are unavailable.');

    const bearer = /^Bearer ([A-Za-z0-9._~-]{32,128})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!bearer || !timingSafeEqual(createHash('sha256').update(bearer).digest(), expectedDigest)) {
      return problem(401, 'Rehearsal authorization required.', { 'WWW-Authenticate': 'Bearer' });
    }

    // Reuse results validation and replay rules after authorizing both reads and writes.
    const handler = createLeagueResultsHandler({ activeSeason: rehearsalSeason, publishToken: bearer, openStore });
    return handler(request);
  };
}

export default createRehearsalResults();
