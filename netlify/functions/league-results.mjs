import { getStore } from '@netlify/blobs';
import { createLeagueResultsHandler, unavailable } from '../lib/league-results.mjs';

export default async function leagueResults(request, context) {
  if (context.deploy?.context !== 'production' || context.deploy.published !== true) {
    return unavailable();
  }
  const handler = createLeagueResultsHandler({
    activeSeason: process.env.SLUGGERS_ACTIVE_SEASON,
    publishToken: process.env.SLUGGERS_PUBLISH_TOKEN,
    official: true,
    openStore: () => getStore({ name: 'league-results', consistency: 'strong' }),
  });
  return handler(request);
}
