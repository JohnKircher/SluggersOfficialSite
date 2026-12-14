import { getDeployStore, getStore } from '@netlify/blobs';
import { createAllStarWorkspace } from '../lib/all-star-workspace.mjs';

export const config = { path: '/api/all-star/*' };

export default async function allStar(request, context) {
  const deploy = context?.deploy;
  const production = deploy?.context === 'production' && deploy.published === true;
  const preview = ['deploy-preview', 'branch-deploy'].includes(deploy?.context) && deploy.published !== true;
  if (!production && !preview) {
    return Response.json({ ok: false, error: 'The All-Star series is unavailable on this deployment.' }, {
      status: 404, headers: { 'Cache-Control': 'no-store' },
    });
  }
  const openStore = () => {
    // Preserve the completed rehearsal in the original production store.
    // The official series keeps the same game IDs used by the Windows runner.
    const options = { name: production ? 'all-star-2026-official' : 'all-star-2026', consistency: 'strong' };
    return production ? getStore(options) : getDeployStore(options);
  };
  return createAllStarWorkspace({
    openStore,
    adminSecret: production ? process.env.SLUGGERS_COMMISSIONER_SECRET : process.env.SLUGGERS_PREVIEW_COMMISSIONER_SECRET,
    runnerToken: production ? process.env.SLUGGERS_PUBLISH_TOKEN : process.env.SLUGGERS_PREVIEW_RUNNER_TOKEN,
  })(request);
}
