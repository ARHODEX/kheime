import { Meilisearch } from 'meilisearch';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env'), quiet: true });

if (!process.env.MEILI_MASTER_KEY) {
  console.error('[Meilisearch] CRITICAL: MEILI_MASTER_KEY is undefined');
}

export const meili = new Meilisearch({
  host: process.env.MEILI_HOST || 'http://localhost:7700',
  apiKey: process.env.MEILI_MASTER_KEY,
});

export const LYRICS_INDEX = 'lyrics';
export const ARTISTS_INDEX = 'artists';
