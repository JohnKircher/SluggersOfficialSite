import { getStore } from '@netlify/blobs';
import baseline from '../../data/season9-baseline.json' with { type: 'json' };
import { createSeason9Reset } from '../lib/season9-reset-once.mjs';

export default createSeason9Reset({
  baseline,
  openStore: name => getStore({ name, consistency: 'strong' }),
  config: () => ({ season: process.env.SLUGGERS_ACTIVE_SEASON, secret: process.env.SLUGGERS_COMMISSIONER_SECRET }),
});
