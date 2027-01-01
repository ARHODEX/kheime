import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  canMintStreamToken,
  capUnauthenticatedRangeEnd,
  checkDistinctTrackStreamLimit,
  hasValidPlaybackCookie,
  isBotOrScraperUserAgent,
  issuePlaybackCookie,
  signStreamToken,
  UNAUTH_MAX_RANGE_BYTES,
  validateAudioStreamRequest,
  verifyStreamToken,
} from '../lib/utils/audioStreamGuard';

function makeMockReq(overrides: {
  headers?: Record<string, string>;
  query?: Record<string, string>;
  remoteAddress?: string;
  path?: string;
  session?: { user?: { username?: string } };
}): Request {
  return {
    headers: overrides.headers || {},
    query: overrides.query || {},
    socket: { remoteAddress: overrides.remoteAddress || '203.0.113.50' },
    ip: overrides.remoteAddress || '203.0.113.50',
    path: overrides.path || '/api/share/stream/trk_demo',
    originalUrl: overrides.path || '/api/share/stream/trk_demo',
    session: overrides.session,
  } as unknown as Request;
}

function makeMockRes(): { res: Response; cookies: string[] } {
  const cookies: string[] = [];
  const res = {
    append: (name: string, val: string) => {
      if (name.toLowerCase() === 'set-cookie') cookies.push(val);
    },
    setHeader: () => undefined,
  } as unknown as Response;
  return { res, cookies };
}

function main() {
  console.log('=== Khime Anti-Scraper & Stream Protection Verification ===');

  const BROWSER_UA =
    'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

  // 1. Known scraper/headless/downloader UAs blocked
  for (const badUa of [
    'python-requests/2.31.0',
    'curl/8.4.0',
    'yt-dlp/2025.01.01',
    'Mozilla/5.0 HeadlessChrome/125.0',
    'TelegramBot (like TwitterBot)',
    'node-fetch/3.3.2',
    'axios/1.7.0',
    'Playwright/1.44',
    '',
  ]) {
    assert.equal(isBotOrScraperUserAgent(badUa), true, `Must block UA: ${badUa}`);
  }
  assert.equal(isBotOrScraperUserAgent(BROWSER_UA), false, 'Real Chrome Android UA must pass');

  // 2. Spoofed Referer + Mozilla UA WITHOUT cookie/token/Sec-Fetch-Site must be BLOCKED
  const spoofedRefererReq = makeMockReq({
    headers: {
      'user-agent': BROWSER_UA,
      host: 'web.khime.app',
      referer: 'https://web.khime.app/s/AB12CD34',
    },
  });
  assert.equal(
    canMintStreamToken(spoofedRefererReq, false),
    false,
    'External scraper spoofing Referer without Accept-Language/Sec-Fetch must NOT get streamUrl',
  );
  const spoofGuard = validateAudioStreamRequest(spoofedRefererReq, { ref: 'trk_1', strictShare: true });
  assert.equal(spoofGuard.allowed, false, 'Spoofed Referer alone must be denied');
  assert.equal(spoofGuard.status, 403);

  // 3. Real browser same-origin audio request passes seamlessly
  const realBrowserReq = makeMockReq({
    headers: {
      'user-agent': BROWSER_UA,
      host: 'web.khime.app',
      referer: 'https://web.khime.app/s/AB12CD34',
      'accept-language': 'fa-IR,fa;q=0.9',
      'sec-fetch-site': 'same-origin',
      'sec-fetch-dest': 'audio',
      'sec-fetch-mode': 'no-cors',
      range: 'bytes=0-',
    },
  });
  assert.equal(canMintStreamToken(realBrowserReq, false), true);
  assert.equal(validateAudioStreamRequest(realBrowserReq, { ref: 'trk_1', strictShare: true }).allowed, true);

  // 4. Direct navigation / Save-As blocked even for real browser UA
  const directNavReq = makeMockReq({
    headers: {
      'user-agent': BROWSER_UA,
      host: 'web.khime.app',
      'sec-fetch-dest': 'document',
      'sec-fetch-mode': 'navigate',
      'sec-fetch-site': 'same-origin',
    },
  });
  assert.equal(validateAudioStreamRequest(directNavReq, { ref: 'trk_1' }).allowed, false);

  // 5. Bound signed stream token works for same IP/24 + UA, REJECTED on replay from different IP or UA
  const boundTok = signStreamToken('trk_secret', 600, realBrowserReq);
  assert.ok(boundTok.startsWith('b.'), 'Token minted with req must use bound format');
  assert.equal(verifyStreamToken('trk_secret', boundTok, realBrowserReq), true);

  const otherIpReq = makeMockReq({
    remoteAddress: '198.51.100.77',
    headers: { 'user-agent': BROWSER_UA, host: 'web.khime.app' },
    query: { st: boundTok },
  });
  assert.equal(verifyStreamToken('trk_secret', boundTok, otherIpReq), false, 'Replayed token from different IP must fail');

  const otherUaReq = makeMockReq({
    remoteAddress: '203.0.113.50',
    headers: {
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15',
      host: 'web.khime.app',
    },
    query: { st: boundTok },
  });
  assert.equal(verifyStreamToken('trk_secret', boundTok, otherUaReq), false, 'Replayed token from different UA must fail');

  // 6. Cross-site hotlink blocked even WITH valid bound token
  const crossSiteReq = makeMockReq({
    headers: {
      'user-agent': BROWSER_UA,
      host: 'web.khime.app',
      'sec-fetch-site': 'cross-site',
    },
    query: { st: boundTok },
  });
  assert.equal(validateAudioStreamRequest(crossSiteReq, { ref: 'trk_secret' }).allowed, false);

  // 7. Bound playback cookie rejected on different IP/UA
  const mock = makeMockRes();
  issuePlaybackCookie(realBrowserReq, mock.res);
  assert.equal(mock.cookies.length, 1, 'Real browser should get playback cookie');
  const cookiePair = mock.cookies[0].split(';')[0];
  const sameClientWithCookie = makeMockReq({
    headers: { 'user-agent': BROWSER_UA, host: 'web.khime.app', cookie: cookiePair },
  });
  assert.equal(hasValidPlaybackCookie(sameClientWithCookie), true);
  const stolenCookieReq = makeMockReq({
    remoteAddress: '198.51.100.99',
    headers: { 'user-agent': BROWSER_UA, host: 'web.khime.app', cookie: cookiePair },
  });
  assert.equal(hasValidPlaybackCookie(stolenCookieReq), false, 'Stolen cookie replayed from another IP must fail');

  // Bot without Accept-Language/Sec-Fetch does NOT receive cookie
  const botNoSignals = makeMockReq({ headers: { 'user-agent': BROWSER_UA } });
  const botRes = makeMockRes();
  issuePlaybackCookie(botNoSignals, botRes.res);
  assert.equal(botRes.cookies.length, 0, 'Bot missing browser nav signals must not receive playback cookie');

  // 8. Unauthenticated 206 Range cap prevents one-shot multi-MB downloads
  const fileSize = 12 * 1024 * 1024;
  assert.equal(capUnauthenticatedRangeEnd(0, fileSize - 1, fileSize, false), UNAUTH_MAX_RANGE_BYTES - 1);
  assert.equal(capUnauthenticatedRangeEnd(0, fileSize - 1, fileSize, true), fileSize - 1);

  // 9. Distinct-track anti-extraction cap triggers 429 on bulk unauthenticated ripping
  const scraperIp = '203.0.113.200';
  for (let i = 0; i < 10; i++) {
    const r = makeMockReq({ remoteAddress: scraperIp, headers: { 'user-agent': BROWSER_UA } });
    assert.equal(checkDistinctTrackStreamLimit(r, `trk_rip_${i}`, false).allowed, true);
  }
  const eleventhReq = makeMockReq({ remoteAddress: scraperIp, headers: { 'user-agent': BROWSER_UA } });
  const blocked = checkDistinctTrackStreamLimit(eleventhReq, 'trk_rip_10', false);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.status, 429);

  // Signed-in users are NOT blocked by the unauthenticated distinct-track limit
  const authedReq = makeMockReq({
    remoteAddress: scraperIp,
    headers: { 'user-agent': BROWSER_UA },
    session: { user: { username: 'ali' } },
  });
  assert.equal(checkDistinctTrackStreamLimit(authedReq, 'trk_rip_99', true).allowed, true);

  console.log('✓ ALL ANTI-SCRAPER & STREAM PROTECTION TESTS PASSED.');
}

main();
