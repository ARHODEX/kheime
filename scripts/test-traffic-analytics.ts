/**
 * Verification test for real UTC traffic & error analytics service.
 * Uses strictly in-memory mock store — zero real DB mutations.
 * Run: npx tsx scripts/test-traffic-analytics.ts
 */
import assert from 'node:assert/strict';
import type { Request } from 'express';
import type { MontiboxDataStore } from '../lib/persistence/montiboxDataStore';
import {
  buildTrafficAnalyticsReport,
  recordTrafficEvent,
} from '../lib/services/trafficAnalytics';

function makeMockStore(): MontiboxDataStore {
  const docs = new Map<string, unknown>();
  return {
    async loadAppDocument<T>(id: string): Promise<T | null> {
      return (docs.get(id) as T | undefined) ?? null;
    },
    async saveAppDocument(id: string, doc: unknown): Promise<void> {
      docs.set(id, doc);
    },
  } as unknown as MontiboxDataStore;
}

function makeReq(opts: {
  method?: string;
  path?: string;
  ua?: string;
  country?: string;
  client?: string;
  accept?: string;
  ip?: string;
}): Request {
  const headers: Record<string, string> = {
    accept: opts.accept ?? 'text/html,application/xhtml+xml',
    'user-agent': opts.ua ?? 'Mozilla/5.0 (Linux; Android 14) Mobile Safari/537.36',
  };
  if (opts.country) headers['cf-ipcountry'] = opts.country;
  if (opts.client) headers['x-khime-client'] = opts.client;
  return {
    method: opts.method ?? 'GET',
    path: opts.path ?? '/',
    originalUrl: opts.path ?? '/',
    headers,
    socket: { remoteAddress: opts.ip ?? '203.0.113.10' },
  } as unknown as Request;
}

async function main() {
  const store = makeMockStore();
  const now = Date.now();

  // Visits across devices and countries (different IPs/paths to avoid dedupe)
  await recordTrafficEvent(store, makeReq({ path: '/', country: 'IR', ip: '198.51.100.1', ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile' }), 200, now);
  await recordTrafficEvent(store, makeReq({ path: '/eitaa', country: 'IR', client: 'eitaa', ip: '198.51.100.2' }), 200, now);
  await recordTrafficEvent(store, makeReq({ path: '/explore', country: 'DE', ip: '198.51.100.3', ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0' }), 200, now);
  // Duplicate reload should be deduped
  await recordTrafficEvent(store, makeReq({ path: '/explore', country: 'DE', ip: '198.51.100.3', ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0' }), 200, now + 1000);
  // Real server & client errors
  await recordTrafficEvent(store, makeReq({ path: '/api/broken', method: 'GET', accept: 'application/json' }), 500, now);
  await recordTrafficEvent(store, makeReq({ path: '/missing-page', accept: 'text/html' }), 404, now);
  // Health check / static asset must be ignored
  await recordTrafficEvent(store, makeReq({ path: '/assets/app.js' }), 200, now);
  await recordTrafficEvent(store, makeReq({ path: '/api/health', accept: 'application/json' }), 200, now);

  const report = await buildTrafficAnalyticsReport(store, 7);
  assert.equal(report.range.timezone, 'UTC');
  assert.equal(report.range.days, 7);
  assert.equal(report.series.length, 7);
  assert.equal(report.totals.visits, 3, 'expected 3 unique visits (reload deduped, static/health ignored)');
  assert.equal(report.totals.errors, 2, 'expected 2 errors (500 + 404)');
  assert.equal(report.totals.knownCountriesCount, 2, 'expected IR and DE');
  assert.equal(report.countries[0].code, 'IR');
  assert.equal(report.countries[0].visits, 2);
  assert.equal(report.totals.busiestDay.visits, 3);
  assert.ok(report.devices.some((d) => d.key === 'eitaa' && d.visits === 1));
  assert.ok(report.devices.some((d) => d.key === 'mobile' && d.visits === 1));
  assert.ok(report.devices.some((d) => d.key === 'desktop' && d.visits === 1));

  console.log('PASS: traffic analytics tests (visits, dedupe, errors, UTC, countries, devices)');
}

void main();
