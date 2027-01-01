import crypto from 'crypto';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import type { EitaaBotConfigService } from './eitaaBotConfig';
import type { TrackMeta } from './listeningIntelligence';
import {
  buildRichNotification,
  executeNotificationDelivery,
  type OrchestrationContext,
} from './notificationPlatform';
import { buildTrackSeoSlug } from '../../src/shared/seoSlug';
import { ensureTrackShareCode, getTrackShareCodeSync, warmUniversalShareCache } from './universalShare';
import { getEitaaAppUsername } from '../utils/eitaaAuth';

export type ReleaseNotifyOptions = {
  push?: boolean;
  eitaaChannel?: boolean;
  eitaaUsers?: boolean;
  customTitle?: string;
  customMessage?: string;
};

export type ReleaseNotificationSummary = {
  requested: boolean;
  push: {
    requested: boolean;
    notificationId?: string;
    targetedDevices: number;
    accepted: number;
    failed: number;
  };
  eitaaChannel: {
    requested: boolean;
    ok: boolean;
    error?: string;
  };
  eitaaUsers: {
    requested: boolean;
    attempted: number;
    sent: number;
    failed: number;
    error?: string;
  };
};

function sanitizeText(raw: unknown, maxLen: number): string {
  return String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function normalizeSiteOrigin(): string {
  const raw = String(process.env.APP_URL || process.env.SITE_URL || 'https://web.khime.app').trim();
  return raw.replace(/\/+$/, '') || 'https://web.khime.app';
}

export async function notifyCatalogReleaseAllChannels(params: {
  store: MontiboxDataStore;
  getMusicIndex: () => TrackMeta[];
  eitaaBot?: EitaaBotConfigService;
  tracks: Array<Record<string, unknown>>;
  options: ReleaseNotifyOptions;
  actor: string;
  emitSync?: OrchestrationContext['emitSync'];
  adapters?: OrchestrationContext['adapters'];
}): Promise<ReleaseNotificationSummary> {
  const { store, getMusicIndex, eitaaBot, tracks, options, actor, emitSync, adapters } = params;
  const wantPush = options.push === true;
  const wantChannel = options.eitaaChannel === true;
  const wantUsers = options.eitaaUsers === true;

  const summary: ReleaseNotificationSummary = {
    requested: wantPush || wantChannel || wantUsers,
    push: { requested: wantPush, targetedDevices: 0, accepted: 0, failed: 0 },
    eitaaChannel: { requested: wantChannel, ok: false },
    eitaaUsers: { requested: wantUsers, attempted: 0, sent: 0, failed: 0 },
  };

  if (!summary.requested || tracks.length === 0) {
    return summary;
  }

  // Sort newest first when multiple tracks are passed
  const ordered = [...tracks].sort((a, b) => {
    const ta = Number(a.createdDate || a.createdAt || a.modified || 0);
    const tb = Number(b.createdDate || b.createdAt || b.modified || 0);
    return tb - ta;
  });
  const primary = ordered[0];
  const primaryPath = String(primary.path || '').trim();
  const primaryTitle = sanitizeText(primary.title || primary.name || 'نوای جدید', 120) || 'نوای جدید';
  const primaryArtist = sanitizeText(primary.artist || '', 80);
  const slug = primaryPath
    ? buildTrackSeoSlug({
        path: primaryPath,
        trackId: typeof primary.trackId === 'string' ? primary.trackId : undefined,
        mediaAssetId: typeof primary.mediaAssetId === 'string' ? primary.mediaAssetId : undefined,
        title: primaryTitle,
        name: typeof primary.name === 'string' ? primary.name : undefined,
        artist: primaryArtist || undefined,
        lyricsSlug: typeof primary.lyricsSlug === 'string' ? primary.lyricsSlug : undefined,
      })
    : '';

  await warmUniversalShareCache(store).catch(() => null);
  const shareCode = primaryPath
    ? getTrackShareCodeSync({
        path: primaryPath,
        trackId: typeof primary.trackId === 'string' ? primary.trackId : undefined,
      }) ||
      (await ensureTrackShareCode(store, {
        path: primaryPath,
        trackId: typeof primary.trackId === 'string' ? primary.trackId : undefined,
        title: primaryTitle,
        artist: primaryArtist || undefined,
        slug: slug || undefined,
      }).catch(() => ''))
    : '';

  const deepLink = shareCode ? `/s/${encodeURIComponent(shareCode)}` : '/';
  const imageUrl = primary.hasCover && primaryPath
    ? `/api/cover?file=${encodeURIComponent(primaryPath)}`
    : undefined;

  const count = ordered.length;
  const defaultTitle = count === 1
    ? `نوای جدید: ${primaryTitle}`
    : `${count.toLocaleString('fa-IR')} نوای جدید در خیمه منتشر شد`;

  const defaultBody = count === 1
    ? `${primaryArtist ? `${primaryArtist} — ` : ''}«${primaryTitle}» اکنون در خیمه آماده شنیدن است.`
    : `«${primaryTitle}»${primaryArtist ? ` (${primaryArtist})` : ''} و ${(count - 1).toLocaleString('fa-IR')} نوای دیگر به خیمه اضافه شد.`;

  const finalTitle = sanitizeText(options.customTitle, 140) || defaultTitle;
  const finalBody = sanitizeText(options.customMessage, 600) || defaultBody;

  const siteOrigin = normalizeSiteOrigin();
  const webUrl = `${siteOrigin}${deepLink}`;
  const appUsername = (eitaaBot?.getEffectiveAppUsername() || getEitaaAppUsername()).replace(/^@+/, '').trim();
  const eitaaMiniUrl = appUsername && shareCode
    ? `https://eitaa.com/${appUsername}?startapp=${encodeURIComponent(`track_${shareCode}`)}`
    : appUsername
      ? `https://eitaa.com/${appUsername}`
      : '';

  const eitaaLines = [
    `🎧 ${finalTitle}`,
    '',
    finalBody,
    '',
    eitaaMiniUrl ? `▶️ شنیدن در ایتا: ${eitaaMiniUrl}` : '',
    `🌐 نسخه وب: ${webUrl}`,
  ].filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''));
  const eitaaText = eitaaLines.join('\n').trim().slice(0, 3800);

  if (wantPush) {
    const hashSeed = ordered.slice(0, 20).map((t) => String(t.path || '')).join('|');
    const bucket = Math.floor(Date.now() / (5 * 60 * 1000));
    const digest = crypto
      .createHash('sha256')
      .update(`${hashSeed}|${finalTitle}|${finalBody}|${bucket}`)
      .digest('hex')
      .slice(0, 16);
    const idempotencyKey = `catalog_release:${digest}`;

    const existing = (store.notifications || []).find((n) => n?.idempotencyKey === idempotencyKey);
    const note = existing || buildRichNotification({
      title: finalTitle,
      body: finalBody,
      type: 'info',
      category: 'release',
      priority: 'normal',
      imageUrl,
      deepLink,
      actionUrl: deepLink,
      relatedNawaId: primaryPath || undefined,
      channels: { inApp: true, push: true },
      target: { mode: 'all' },
      idempotencyKey,
      createdBy: actor || 'admin',
    });

    if (!existing) {
      store.notifications.unshift(note);
      await store.saveNotifications();
    }

    const executed = await executeNotificationDelivery(
      { store, getMusicIndex, emitSync, adapters },
      note.id,
    );
    summary.push.notificationId = note.id;
    summary.push.targetedDevices = executed?.pushSummary.targetedDevices ?? 0;
    summary.push.accepted = executed?.pushSummary.accepted ?? 0;
    summary.push.failed = executed?.pushSummary.failed ?? 0;
  }

  if (wantChannel) {
    if (!eitaaBot) {
      summary.eitaaChannel.error = 'سرویس ربات ایتا در دسترس نیست.';
    } else {
      const channelId = eitaaBot.getEffectiveChannelId();
      if (!channelId) {
        summary.eitaaChannel.error = 'شناسه کانال ایتا در تنظیمات ربات وارد نشده است.';
      } else {
        const res = await eitaaBot.sendMessageToTarget({
          chatId: channelId,
          text: eitaaText,
          actor: actor || 'admin',
        });
        summary.eitaaChannel.ok = res.ok;
        if (!res.ok) summary.eitaaChannel.error = res.error;
      }
    }
  }

  if (wantUsers) {
    if (!eitaaBot) {
      summary.eitaaUsers.error = 'سرویس ربات ایتا در دسترس نیست.';
    } else {
      const res = await eitaaBot.broadcastToOptedInUsers({
        text: eitaaText,
        actor: actor || 'admin',
      });
      summary.eitaaUsers.attempted = res.attempted;
      summary.eitaaUsers.sent = res.sent;
      summary.eitaaUsers.failed = res.failed;
      if (!res.ok && res.error) summary.eitaaUsers.error = res.error;
    }
  }

  return summary;
}
