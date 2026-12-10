import * as webpushNs from 'web-push';

const webpush: typeof webpushNs = (
  (webpushNs as unknown as { default?: typeof webpushNs }).default ?? webpushNs
);

type DocStore = {
  loadAppDocument<T = unknown>(id: string): Promise<T | null>;
  saveAppDocument(id: string, payload: unknown): Promise<void>;
};

export type PushSubscriptionRecord = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  username: string;
  updatedAt: number;
};

type VapidPair = { publicKey: string; privateKey: string };

const SUBS_ID = 'push_subscriptions';
const VAPID_ID = 'web_push_vapid';
const MAX_SUBS = 20000;

let chain: Promise<unknown> = Promise.resolve();

function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function isPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.length > 0 && value.length <= 2000;
  } catch {
    return false;
  }
}

function keyOk(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 8 && value.length <= 200;
}

export function parsePushSubscription(
  raw: unknown,
  username: string,
): PushSubscriptionRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const body = raw as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : '';
  if (!isPushEndpoint(endpoint)) return null;
  if (!keyOk(body.keys?.p256dh) || !keyOk(body.keys?.auth)) return null;
  const name = username.trim();
  if (!name) return null;
  return {
    endpoint,
    keys: { p256dh: body.keys.p256dh, auth: body.keys.auth },
    username: name,
    updatedAt: Date.now(),
  };
}

async function readSubs(store: DocStore): Promise<PushSubscriptionRecord[]> {
  const saved = await store.loadAppDocument<PushSubscriptionRecord[]>(SUBS_ID);
  if (!Array.isArray(saved)) return [];
  return saved.filter((item) => item && isPushEndpoint(item.endpoint) && keyOk(item.keys?.p256dh) && keyOk(item.keys?.auth));
}

export async function ensureVapidKeys(store: DocStore): Promise<VapidPair> {
  const fromEnvPublic = process.env.VAPID_PUBLIC_KEY?.trim();
  const fromEnvPrivate = process.env.VAPID_PRIVATE_KEY?.trim();
  if (fromEnvPublic && fromEnvPrivate) {
    return { publicKey: fromEnvPublic, privateKey: fromEnvPrivate };
  }
  return serial(async () => {
    const saved = await store.loadAppDocument<VapidPair>(VAPID_ID);
    if (saved?.publicKey && saved.privateKey) return saved;
    const generated = webpush.generateVAPIDKeys();
    const pair = { publicKey: generated.publicKey, privateKey: generated.privateKey };
    await store.saveAppDocument(VAPID_ID, pair);
    return pair;
  });
}

export async function savePushSubscription(store: DocStore, record: PushSubscriptionRecord): Promise<void> {
  await serial(async () => {
    const current = await readSubs(store);
    const next = [record, ...current.filter((item) => item.endpoint !== record.endpoint)];
    await store.saveAppDocument(SUBS_ID, next.slice(0, MAX_SUBS));
  });
}

export async function removePushSubscription(store: DocStore, endpoint: string, username: string): Promise<void> {
  await serial(async () => {
    const current = await readSubs(store);
    const next = current.filter((item) => !(item.endpoint === endpoint && item.username === username));
    if (next.length !== current.length) await store.saveAppDocument(SUBS_ID, next);
  });
}

export async function broadcastPushDing(
  store: DocStore,
  note: { id: string; title: string; message: string },
): Promise<{ sent: number; failed: number; removed: number }> {
  const subs = await readSubs(store);
  if (!subs.length) return { sent: 0, failed: 0, removed: 0 };
  const vapid = await ensureVapidKeys(store);
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT?.trim() || 'mailto:push@khime.app',
    vapid.publicKey,
    vapid.privateKey,
  );
  const payload = JSON.stringify({
    id: String(note.id || Date.now()),
    title: String(note.title || 'خیمه').slice(0, 120),
    message: String(note.message || '').slice(0, 280),
  });
  const gone = new Set<string>();
  let sent = 0;
  let failed = 0;
  for (let i = 0; i < subs.length; i += 25) {
    const batch = subs.slice(i, i + 25);
    await Promise.all(batch.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: sub.keys },
          payload,
          { TTL: 12 * 60 * 60, urgency: 'high' },
        );
        sent += 1;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) gone.add(sub.endpoint);
        else failed += 1;
      }
    }));
  }
  if (gone.size) {
    await serial(async () => {
      const current = await readSubs(store);
      await store.saveAppDocument(SUBS_ID, current.filter((item) => !gone.has(item.endpoint)));
    });
  }
  console.log(`[push] ding sent=${sent} failed=${failed} removed=${gone.size}`);
  return { sent, failed, removed: gone.size };
}
