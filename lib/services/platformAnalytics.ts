import { createHash, randomBytes } from 'node:crypto';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';

const DOC_ID = 'platform_analytics_v1';
const MAX_VISITOR_HASHES = 8000;

export type DailyPlatformRow = {
    pageViews: number;
    uniqueVisitors: number;
    logins: number;
    registrations: number;
    listenSeconds: number;
    playlistsCreated: number;
    likesAdded: number;
    telpatCreates: number;
    telpatJoins: number;
    visitorHashes: string[];
};

export type PlatformAnalyticsDoc = {
    version: 1;
    salt: string;
    days: Record<string, DailyPlatformRow>;
};

export function utcDayKey(d = new Date()): string {
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function emptyDay(): DailyPlatformRow {
    return {
        pageViews: 0,
        uniqueVisitors: 0,
        logins: 0,
        registrations: 0,
        listenSeconds: 0,
        playlistsCreated: 0,
        likesAdded: 0,
        telpatCreates: 0,
        telpatJoins: 0,
        visitorHashes: [],
    };
}

async function loadDoc(store: MontiboxDataStore): Promise<PlatformAnalyticsDoc> {
    const raw = await store.loadAppDocument<PlatformAnalyticsDoc>(DOC_ID);
    if (raw && raw.version === 1 && typeof raw.salt === 'string' && raw.days && typeof raw.days === 'object') {
        return raw;
    }
    return {
        version: 1,
        salt: randomBytes(16).toString('hex'),
        days: {},
    };
}

async function saveDoc(store: MontiboxDataStore, doc: PlatformAnalyticsDoc): Promise<void> {
    await store.saveAppDocument(DOC_ID, doc);
}

export function hashVisitorIp(ip: string, salt: string): string {
    const norm = (ip || 'unknown').trim() || 'unknown';
    return createHash('sha256').update(`${salt}|${norm}`).digest('hex').slice(0, 40);
}

export async function bumpPlatformMetric(
    store: MontiboxDataStore,
    metric: keyof Omit<DailyPlatformRow, 'visitorHashes'>,
    amount = 1,
): Promise<void> {
    const doc = await loadDoc(store);
    const day = utcDayKey();
    if (!doc.days[day]) doc.days[day] = emptyDay();
    const row = doc.days[day];
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) return;
    (row as any)[metric] = Number((row as any)[metric] || 0) + Math.floor(n);
    const keys = Object.keys(doc.days).sort();
    while (keys.length > 400) {
        const oldest = keys.shift();
        if (oldest) delete doc.days[oldest];
    }
    await saveDoc(store, doc);
}

export async function recordShellPageView(store: MontiboxDataStore, ip: string): Promise<void> {
    const doc = await loadDoc(store);
    const day = utcDayKey();
    if (!doc.days[day]) doc.days[day] = emptyDay();
    const row = doc.days[day];
    row.pageViews += 1;
    const h = hashVisitorIp(ip, doc.salt);
    if (row.visitorHashes.length < MAX_VISITOR_HASHES && !row.visitorHashes.includes(h)) {
        row.visitorHashes.push(h);
    }
    row.uniqueVisitors = row.visitorHashes.length;
    const keys = Object.keys(doc.days).sort();
    while (keys.length > 400) {
        const oldest = keys.shift();
        if (oldest) delete doc.days[oldest];
    }
    await saveDoc(store, doc);
}

export async function summarizePlatformAnalytics(
    store: MontiboxDataStore,
    lastDays: number,
): Promise<{ days: { date: string; row: DailyPlatformRow }[]; totals: DailyPlatformRow }> {
    const doc = await loadDoc(store);
    const n = Math.max(1, Math.min(400, Math.floor(lastDays)));
    const dates: string[] = [];
    for (let i = 0; i < n; i++) {
        const d = new Date();
        d.setUTCDate(d.getUTCDate() - i);
        dates.push(utcDayKey(d));
    }
    const days = dates.map((date) => ({
        date,
        row: doc.days[date] ? { ...doc.days[date], visitorHashes: [] } : emptyDay(),
    }));
    const totals = emptyDay();
    for (const { row } of days) {
        totals.pageViews += row.pageViews;
        totals.uniqueVisitors += row.uniqueVisitors;
        totals.logins += row.logins;
        totals.registrations += row.registrations;
        totals.listenSeconds += row.listenSeconds;
        totals.playlistsCreated += row.playlistsCreated;
        totals.likesAdded += row.likesAdded;
        totals.telpatCreates += row.telpatCreates;
        totals.telpatJoins += row.telpatJoins;
    }
    totals.visitorHashes = [];
    return { days, totals };
}
