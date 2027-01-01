import type { MontiboxDataStore } from '../persistence/montiboxDataStore.ts';
import { loadArtistFollows } from './artistFollows.ts';
import {
  buildRichNotification,
  executeNotificationDelivery,
  type OrchestrationContext,
} from './notificationPlatform.ts';
import type { TrackMeta } from './listeningIntelligence.ts';
import { ensureTrackShareCode, getTrackShareCodeSync, warmUniversalShareCache } from './universalShare.ts';

function normalizeArtistKey(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\s+/g, ' ');
}

export type NotifyArtistReleaseInput = {
  store: MontiboxDataStore;
  getMusicIndex: () => TrackMeta[];
  uploaderUsername: string;
  track: {
    path: string;
    trackId?: string;
    title?: string;
    name?: string;
    artist?: string;
    hasCover?: boolean;
    slug?: string;
  };
  emitSync?: OrchestrationContext['emitSync'];
  adapters?: OrchestrationContext['adapters'];
};

/**
 * Notify all users following an artist when a new track is published.
 * Uses idempotency keys so duplicate triggers never spam followers.
 */
export async function notifyFollowersOfNewRelease(
  input: NotifyArtistReleaseInput,
): Promise<{ notified: boolean; followerCount: number; notificationId?: string }> {
  const { store, getMusicIndex, uploaderUsername, track, emitSync, adapters } = input;
  const cleanTrackPath = String(track?.path || '').trim();
  if (!cleanTrackPath) return { notified: false, followerCount: 0 };

  const followsDoc = await loadArtistFollows(store);
  const byArtist = followsDoc.byArtist || {};
  const candidateArtistUsernames = new Set<string>();

  const cleanUploader = String(uploaderUsername || '').trim();
  if (cleanUploader) candidateArtistUsernames.add(cleanUploader);

  // Also match any followed artist whose username, stage name, or display name matches track.artist
  const targetArtistNorm = normalizeArtistKey(track.artist);
  if (targetArtistNorm && targetArtistNorm !== 'unknown artist') {
    const followedArtistKeys = Object.keys(byArtist).filter(
      (k) => Array.isArray(byArtist[k]) && byArtist[k].length > 0,
    );
    await Promise.all(
      followedArtistKeys.map(async (uname) => {
        if (candidateArtistUsernames.has(uname)) return;
        const unameNorm = normalizeArtistKey(uname);
        if (unameNorm === targetArtistNorm) {
          candidateArtistUsernames.add(uname);
          return;
        }
        const row = await store.getUserRow(uname);
        if (!row) return;
        const profile = (row.profile || {}) as Record<string, unknown>;
        const stageNorm = normalizeArtistKey(profile.stageName || profile.artistName);
        const displayNorm = normalizeArtistKey(profile.displayName);
        if (stageNorm === targetArtistNorm || displayNorm === targetArtistNorm) {
          candidateArtistUsernames.add(uname);
        }
      }),
    );
  }

  const followers = new Set<string>();
  for (const artistKey of candidateArtistUsernames) {
    const list = byArtist[artistKey];
    if (Array.isArray(list)) {
      for (const follower of list) {
        const f = String(follower || '').trim();
        if (f && f !== cleanUploader) {
          followers.add(f);
        }
      }
    }
  }

  if (followers.size === 0) {
    return { notified: false, followerCount: 0 };
  }

  const artistLabel = String(track.artist || cleanUploader || 'مداح').trim();
  const trackLabel = String(track.title || track.name || 'نوای جدید').trim();
  const primaryArtistKey = [...candidateArtistUsernames][0] || cleanUploader;
  const idempotencyKey = `artist_release:${primaryArtistKey}:${cleanTrackPath}`;

  // Avoid duplicate notification for same artist + track
  const existing = (store.notifications || []).find((n) => n?.idempotencyKey === idempotencyKey);
  if (existing) {
    return { notified: false, followerCount: followers.size, notificationId: existing.id };
  }

  await warmUniversalShareCache(store).catch(() => null);
  const shareCode =
    getTrackShareCodeSync(track) ||
    (await ensureTrackShareCode(store, track).catch(() => ''));

  const deepLink = shareCode
    ? `/s/${encodeURIComponent(shareCode)}`
    : `/artist/${encodeURIComponent(primaryArtistKey)}`;
  const imageUrl = track.hasCover
    ? `/api/cover?file=${encodeURIComponent(cleanTrackPath)}`
    : undefined;

  const notification = buildRichNotification({
    title: `نوای جدید از ${artistLabel}`,
    body: `«${trackLabel}» منتشر شد. برای شنیدن ضربه بزنید.`,
    type: 'info',
    category: 'release',
    priority: 'normal',
    imageUrl,
    deepLink,
    actionUrl: deepLink,
    relatedNawaId: cleanTrackPath,
    relatedArtistId: primaryArtistKey,
    channels: { inApp: true, push: true },
    target: {
      mode: 'users',
      usernames: [...followers],
    },
    idempotencyKey,
    createdBy: 'system:artist_release',
  });

  store.notifications.unshift(notification);
  await store.saveNotifications();

  await executeNotificationDelivery(
    {
      store,
      getMusicIndex,
      emitSync,
      adapters,
    },
    notification.id,
  );

  return { notified: true, followerCount: followers.size, notificationId: notification.id };
}
