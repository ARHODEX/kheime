/**
 * Append-only log of shell (Khime) page loads for admin review.
 * Entries are capped; each write trims from the front (FIFO).
 */

import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const DOC_ID = 'shell_visit_log_v1';
const MAX_ENTRIES = 5000;

export type ShellVisitLogEntry = {
  at: number;
  ip: string;
  userAgent: string;
  path: string;
  /** Present when the session already had a logged-in user at request time. */
  username: string | null;
};

type VisitLogDoc = { version: 1; entries: ShellVisitLogEntry[] };

export async function appendShellVisitLog(
  store: MontiboxDataStore,
  entry: ShellVisitLogEntry,
): Promise<void> {
  const raw = await store.loadAppDocument<VisitLogDoc>(DOC_ID);
  const prev = raw?.version === 1 && Array.isArray(raw.entries) ? raw.entries : [];
  const next = [...prev, entry].slice(-MAX_ENTRIES);
  await store.saveAppDocument(DOC_ID, { version: 1, entries: next } satisfies VisitLogDoc);
}

export async function listShellVisitLog(store: MontiboxDataStore, limit: number): Promise<ShellVisitLogEntry[]> {
  const raw = await store.loadAppDocument<VisitLogDoc>(DOC_ID);
  const entries = raw?.version === 1 && Array.isArray(raw.entries) ? raw.entries : [];
  const n = Math.max(1, Math.min(2000, Math.floor(limit)));
  return entries.slice(-n).reverse();
}
