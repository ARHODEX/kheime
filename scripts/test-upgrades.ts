import assert from 'node:assert/strict';
import {
  parseUserAgentRich,
  computeDeviceSignature,
  computeIpPrefixHash,
  resolveOrRecoverGuestProfile,
  buildBehaviorSummary,
  type BehaviorAnalyticsDoc,
} from '../lib/services/behaviorAnalytics';
import {
  buildFlashLitePrecisionOverlay,
  isFlashLitePrecisionModel,
  resolveStudioGeminiRuntime,
} from '../lib/services/aiLyrics/geminiAudioEngine';
import {
  isRateLimitError,
  parseRetryAfterMs,
  recordGeminiRateLimitHit,
  resetGeminiRateLimiterForTests,
  scheduleGeminiSlot,
} from '../lib/services/aiLyrics/geminiRateLimiter';
import {
  parseAndValidateVpnConfig,
  maskProfileForClient,
  isDisallowedHostSyntax,
} from '../lib/services/vpnProxyManager';
import {
  GEMINI_FREE_FALLBACK_MODEL,
  buildFlashLiteTextPrecisionOverlay,
  isHeliumModel,
  resetHeliumCooldownForTests,
  resolveEffectiveTextModelAndThinking,
} from '../lib/services/geminiTextExecutor';
import { getDefaultGeminiConfig } from '../lib/services/geminiSettings';

async function main() {
  console.log('=== Khime Upgrade Verification Suite ===');

  // 1. Guest UA parsing, device signature, and cross-cache-wipe recovery
  const uaAndroid =
    'Mozilla/5.0 (Linux; Android 14; SM-S928B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.122 Mobile Safari/537.36 Eitaa/6.5';
  const tel = {
    screen: { width: 412, height: 915, pixelRatio: 3 },
    timezone: 'Asia/Tehran',
    language: 'fa-IR',
    hardwareConcurrency: 8,
    deviceMemory: 8,
    touchPoints: 5,
  };
  const parsedUa = parseUserAgentRich(uaAndroid, tel);
  assert.equal(parsedUa.osName, 'Android');
  assert.equal(parsedUa.deviceModel, 'Samsung SM-S928B');
  assert.equal(parsedUa.browserName, 'Eitaa');
  assert.equal(parsedUa.isWebView, true);

  const sig = computeDeviceSignature(parsedUa, tel);
  assert.ok(sig && sig.length >= 20, 'deviceSignature must be generated');
  const ipHash = computeIpPrefixHash('185.120.44.99');
  const ipHashSameSubnet = computeIpPrefixHash('185.120.44.12');
  assert.equal(ipHash, ipHashSameSubnet, 'same /24 subnet must hash identically');
  assert.notEqual(ipHash, computeIpPrefixHash('185.120.45.99'), 'different subnet must hash differently');

  const doc: BehaviorAnalyticsDoc = { version: 1, updatedAt: Date.now(), guests: {}, users: {} };
  const created = resolveOrRecoverGuestProfile(doc, {
    guestId: 'g_111122223333',
    platform: 'eitaa',
    deviceSignature: sig,
    ipPrefixHash: ipHash,
    createIfMissing: true,
  });
  assert.ok(created.profile);
  created.profile.deviceInfo = parsedUa;
  created.profile.deviceSignature = sig;
  created.profile.ipPrefixHash = ipHash;
  created.profile.ipPrefixHashes = ipHash ? [ipHash] : [];
  created.profile.screen = tel.screen;
  created.profile.timezone = tel.timezone;
  created.profile.language = tel.language;

  // Simulate cache wipe (brand-new guestId, no cookie) -> should recover by signature + subnet hash!
  const recoveredBySig = resolveOrRecoverGuestProfile(doc, {
    guestId: 'g_999988887777',
    cookieGuestId: null,
    platform: 'eitaa',
    deviceSignature: sig,
    ipPrefixHash: ipHashSameSubnet,
    createIfMissing: true,
  });
  assert.equal(recoveredBySig.recovered, true);
  assert.equal(recoveredBySig.canonicalId, 'g_111122223333');

  const summary = buildBehaviorSummary(created.profile);
  assert.equal(summary.recoveryCount, 1);
  assert.ok(summary.completenessScore >= 60);
  console.log('✓ Guest profile parsing, signature hashing & cross-wipe recovery verified');

  // 2. Gemini 3.5 Flash Lite optimization & rate-limit protection
  assert.equal(isFlashLitePrecisionModel('gemini-3.5-flash-lite'), true);
  const overlay = buildFlashLitePrecisionOverlay('ar');
  assert.ok(overlay.includes('اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ'), 'must enforce full Arabic tashkeel example');
  assert.ok(overlay.includes('ZWNJ'), 'must enforce Persian ZWNJ rules');
  assert.ok(overlay.includes('AZERBAIJANI vs TURKISH'), 'must include AZ/TR contrast table');

  const flashRuntime = await resolveStudioGeminiRuntime({
    overrideModel: 'gemini-3.5-flash-lite',
    overrideThinkingLevel: 'low',
  });
  assert.equal(flashRuntime.model, 'gemini-3.5-flash-lite', 'must respect explicit flash-lite choice');
  assert.equal(flashRuntime.thinkingLevel, 'high', 'must force HIGH thinking on flash-lite in studio');

  resetGeminiRateLimiterForTests();
  assert.equal(isRateLimitError(new Error('429 RESOURCE_EXHAUSTED')), true);
  assert.equal(parseRetryAfterMs(new Error('Please retry in 14.5s')), 14500);
  assert.equal(parseRetryAfterMs({ headers: { 'retry-after': '12' } }), 12000);
  const slot1 = await scheduleGeminiSlot({ minIntervalMsOverride: 10 });
  assert.equal(slot1.waitedMs, 0);
  const cooldownDelay = recordGeminiRateLimitHit(new Error('retry in 1s'), 100);
  assert.ok(cooldownDelay >= 1000);
  resetGeminiRateLimiterForTests();
  console.log('✓ Gemini 3.5 Flash Lite high-thinking, overlay & rate-limiter verified');

  // 3. VPN URI parser, secret masking & SSRF/private-IP blocking
  const vless = parseAndValidateVpnConfig(
    'vless://11111111-2222-3333-4444-555555555555@example.com:443?type=ws&security=tls&sni=example.com#Tehran-Edge',
  );
  assert.equal(vless.protocol, 'vless');
  assert.equal(vless.host, 'example.com');
  assert.equal(vless.port, 443);
  assert.equal(vless.name, 'Tehran-Edge');
  const masked = maskProfileForClient(vless);
  assert.ok(!JSON.stringify(masked).includes('11111111-2222'), 'UUID must be masked in client payload');

  const vmessJson = Buffer.from(
    JSON.stringify({ v: '2', ps: 'Frankfort', add: '1.1.1.1', port: '443', id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', net: 'ws', tls: 'tls' }),
  ).toString('base64');
  const vmess = parseAndValidateVpnConfig(`vmess://${vmessJson}`);
  assert.equal(vmess.protocol, 'vmess');
  assert.equal(vmess.name, 'Frankfort');

  const trojan = parseAndValidateVpnConfig('trojan://mySuperSecret@edge.example.org:8443?sni=edge.example.org#TR');
  assert.equal(trojan.protocol, 'trojan');
  assert.equal(trojan.port, 8443);

  const ss = parseAndValidateVpnConfig(`ss://${Buffer.from('aes-256-gcm:pass1234').toString('base64')}@8.8.8.8:8388#SS1`);
  assert.equal(ss.protocol, 'ss');
  assert.equal(ss.method, 'aes-256-gcm');

  // Security rejections
  assert.ok(isDisallowedHostSyntax('127.0.0.1'), 'loopback must be blocked');
  assert.ok(isDisallowedHostSyntax('169.254.169.254'), 'metadata IP must be blocked');
  assert.ok(isDisallowedHostSyntax('10.0.0.5'), 'RFC1918 10/8 must be blocked');
  assert.ok(isDisallowedHostSyntax('192.168.1.1'), 'RFC1918 192.168/16 must be blocked');
  assert.ok(isDisallowedHostSyntax('localhost'), 'localhost must be blocked');
  assert.ok(isDisallowedHostSyntax('evil.com;rm -rf /'), 'shell metacharacters must be blocked');
  assert.throws(() => parseAndValidateVpnConfig('vless://abc@127.0.0.1:443#bad'));
  assert.throws(() => parseAndValidateVpnConfig('http://example.com'));
  console.log('✓ VPN URI parsing, masking, and private/malicious-host rejection verified');

  // 4. Text AI Gemini 3.5 Flash Lite defaults, multilingual overlays & Helium detection
  const defaults = getDefaultGeminiConfig();
  assert.equal(defaults.model, 'gemini-3.5-flash-lite', 'default Gemini model should be flash-lite');
  assert.equal(defaults.thinkingLevel, 'high', 'default Gemini thinking level should be high');

  const trOverlay = buildFlashLiteTextPrecisionOverlay('translation');
  assert.ok(trOverlay.includes('اللَّهُمَّ رَبَّ النُّورِ الْعَظِيمِ'), 'translation overlay must enforce Arabic dua tashkeel');
  assert.ok(trOverlay.includes('ZWNJ'), 'translation overlay must enforce Persian ZWNJ');
  assert.ok(trOverlay.includes('AZERBAIJANI') && trOverlay.includes('TURKISH'), 'translation overlay must separate AZ and TR');
  assert.ok(trOverlay.includes('single clean Persian-script title line'));

  const auditOverlay = buildFlashLiteTextPrecisionOverlay('bilingual_audit');
  assert.ok(auditOverlay.includes('fake_or_mismatch'), 'audit overlay must check fake English titles');

  const assistantOverlay = buildFlashLiteTextPrecisionOverlay('assistant');
  assert.ok(assistantOverlay.includes('strictly valid JSON'), 'assistant overlay must require valid JSON');

  resetHeliumCooldownForTests();
  assert.equal(isHeliumModel('gemini-helium'), true);
  assert.equal(isHeliumModel(GEMINI_FREE_FALLBACK_MODEL), false);
  const flResolved = resolveEffectiveTextModelAndThinking('gemini-3.5-flash-lite', 'low');
  assert.equal(flResolved.model, 'gemini-3.5-flash-lite');
  assert.equal(flResolved.thinkingLevel, 'high', 'flash-lite text calls must upgrade low->high thinking');
  const heliumResolved = resolveEffectiveTextModelAndThinking('gemini-helium', 'high');
  assert.equal(heliumResolved.model, 'gemini-helium');
  assert.equal(heliumResolved.bypassedHeliumCooldown, false);
  console.log('✓ Gemini text defaults, multilingual overlays & Helium resolution verified');

  console.log('ALL UPGRADE VERIFICATION TESTS PASSED.');
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
