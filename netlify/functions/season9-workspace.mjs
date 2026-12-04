import { getDeployStore, getStore } from '@netlify/blobs';
import baseline from '../../data/season9-baseline.json' with { type: 'json' };
import { createSeasonWorkspace } from '../lib/season9-workspace.mjs';

export const config = { path: '/api/season9/*' };

export default async function season9Workspace(request, context) {
  const deploy = context?.deploy;
  const production = deploy?.context === 'production' && deploy.published === true;
  const preview = ['deploy-preview', 'branch-deploy'].includes(deploy?.context) && deploy.published !== true;
  const enabled = production ? process.env.SLUGGERS_ACTIVE_SEASON === 'season-9'
    : preview && /^[0-9a-f]{48}$/.test(process.env.SLUGGERS_PREVIEW_SEASON ?? '');
  if (!enabled) {
    return Response.json({ ok: false, error: 'The Season 9 workspace is unavailable.' }, {
      status: 404, headers: { 'Cache-Control': 'no-store' },
    });
  }
  const openStore = () => {
    const options = { name: 'season9-workspace', consistency: 'strong' };
    return production ? getStore(options) : getDeployStore(options);
  };
  const readResults = async () => {
    const options = { consistency: 'strong' };
    const store = production
      ? getStore({ ...options, name: 'league-results' })
      : getDeployStore({ ...options, name: 'league-rehearsal-results' });
    const key = production ? 'season/season-9' : 'season/season-9-rehearsal';
    const row = await store.getWithMetadata(key, { ...options, type: 'json' });
    const snapshot = row?.data?.snapshot;
    // The preview can read fixture-shaped rehearsal deliveries in the same deploy.
    // Discard unrelated test matches; they do not belong to this draft.
    if (!production && !snapshot?.matches?.every(match => /^s9-\d{2}$/.test(match.matchId))) return null;
    return snapshot ?? null;
  };
  return createSeasonWorkspace({
    openStore, readResults, baseline,
    adminSecret: production ? process.env.SLUGGERS_COMMISSIONER_SECRET : process.env.SLUGGERS_PREVIEW_COMMISSIONER_SECRET,
    runnerToken: production ? process.env.SLUGGERS_PUBLISH_TOKEN : process.env.SLUGGERS_PREVIEW_RUNNER_TOKEN,
  })(request);
}
