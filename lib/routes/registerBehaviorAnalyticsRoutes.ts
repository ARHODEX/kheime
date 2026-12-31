import type { Express, Request, RequestHandler } from 'express';
import type { MontiboxDataStore } from '../persistence/montiboxDataStore';
import {
  buildBehaviorSummary,
  computePersonalizedRecommendations,
  loadBehaviorDoc,
  normalizePlatform,
  recordBehaviorEvent,
  sanitizeGuestId,
  type BehaviorEventType,
} from '../services/behaviorAnalytics';
import { listFollowingArtists } from '../services/artistFollows';

const VALID_EVENTS = new Set<BehaviorEventType>([
  'play',
  'progress',
  'complete',
  'playlist',
  'search',
  'like',
  'follow',
  'visit',
]);

function inferPlatform(req: Request, bodyPlatform: unknown): ReturnType<typeof normalizePlatform> {
  const explicit = normalizePlatform(bodyPlatform);
  if (explicit !== 'unknown') return explicit;
  const xClient = String(req.headers['x-khime-client'] || '').trim().toLowerCase();
  if (xClient === 'eitaa' || xClient === 'android' || xClient === 'ios' || xClient === 'pwa' || xClient === 'web') {
    return xClient;
  }
  const ua = String(req.headers['user-agent'] || '').toLowerCase();
  if (ua.includes('eitaa')) return 'eitaa';
  if (ua.includes('android') && (ua.includes('khime') || ua.includes('okhttp'))) return 'android';
  if ((ua.includes('iphone') || ua.includes('ipad')) && (ua.includes('khime') || ua.includes('cfnetwork'))) return 'ios';
  return 'web';
}

function getAuthenticatedUsername(req: Request): string | null {
  const r = req as Request & { session?: { user?: { username?: string } }; authUser?: { username?: string } };
  const u = r.authUser?.username || r.session?.user?.username;
  return u ? String(u).trim() : null;
}

export function registerBehaviorAnalyticsRoutes(
  app: Express,
  deps: {
    store: MontiboxDataStore;
    adminAuthenticate: RequestHandler;
    getMusicIndex: () => Array<Record<string, unknown>>;
  },
): void {
  const { store, adminAuthenticate, getMusicIndex } = deps;

  /**
   * Public tracking endpoint for Web, PWA, Eitaa, Android & iOS.
   * Tracks both guest users (via guestId body or X-Khime-Guest-Id header) and signed-in users.
   */
  app.post('/api/behavior/event', async (req, res) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const rawType = String(body.eventType || '').trim().toLowerCase() as BehaviorEventType;
      if (!VALID_EVENTS.has(rawType)) {
        res.status(400).json({ error: 'invalid_event_type' });
        return;
      }
      const username = getAuthenticatedUsername(req);
      const guestId = sanitizeGuestId(body.guestId || req.headers['x-khime-guest-id']);
      if (!username && !guestId) {
        res.status(400).json({ error: 'guest_id_required' });
        return;
      }
      await recordBehaviorEvent(store, {
        eventType: rawType,
        username,
        guestId,
        platform: inferPlatform(req, body.platform),
        trackPath: typeof body.trackPath === 'string' ? body.trackPath : undefined,
        title: typeof body.title === 'string' ? body.title : undefined,
        artist: typeof body.artist === 'string' ? body.artist : undefined,
        genres: Array.isArray(body.genres) ? body.genres.map(String) : undefined,
        playlistId: typeof body.playlistId === 'string' ? body.playlistId : undefined,
        playlistName: typeof body.playlistName === 'string' ? body.playlistName : undefined,
        query: typeof body.query === 'string' ? body.query : undefined,
        listenSec: Number(body.listenSec) || 0,
        userAgent: String(req.headers['user-agent'] || '').slice(0, 140),
      });
      res.json({ ok: true });
    } catch (err) {
      console.error('[behavior/event]', err);
      res.status(500).json({ error: 'event_record_failed' });
    }
  });

  /** Personalized tracks/artists/genres feed for BOTH signed-in users and guest users. */
  app.get('/api/recommendations/personalized', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const doc = await loadBehaviorDoc(store);
      const username = getAuthenticatedUsername(req);
      const guestId = sanitizeGuestId(req.query.guestId || req.headers['x-khime-guest-id']);
      const profile = (username && doc.users[username]) || (guestId && doc.guests[guestId]) || null;
      const limit = Math.min(40, Math.max(4, Number(req.query.limit) || 16));
      const recs = computePersonalizedRecommendations(profile, getMusicIndex(), limit);
      res.json({
        ok: true,
        audience: username ? 'user' : guestId ? 'guest' : 'anonymous',
        ...recs,
      });
    } catch (err) {
      console.error('[recommendations/personalized]', err);
      res.status(500).json({ error: 'recommendations_failed' });
    }
  });

  /** Admin: paginated & filterable list of Guest Users (strictly separate from registered users). */
  app.get('/api/admin/users/guests', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const doc = await loadBehaviorDoc(store);
      const q = String(req.query.q || '').trim().toLowerCase();
      const platformFilter = String(req.query.platform || 'all').trim().toLowerCase();
      const limit = Math.min(120, Math.max(10, Number(req.query.limit) || 60));
      const allGuests = Object.values(doc.guests || {});

      const nowMs = Date.now();
      const dayAgo = nowMs - 24 * 60 * 60 * 1000;
      const weekAgo = nowMs - 7 * 24 * 60 * 60 * 1000;
      const platformCounts: Record<string, number> = {};
      const globalGenres: Record<string, number> = {};
      let active24h = 0;
      let active7d = 0;
      let totalPlays = 0;
      let totalListenSec = 0;
      let convertedCount = 0;

      for (const g of allGuests) {
        if (g.lastSeenAt >= dayAgo) active24h += 1;
        if (g.lastSeenAt >= weekAgo) active7d += 1;
        totalPlays += g.totalPlays || 0;
        totalListenSec += g.totalListenSec || 0;
        if (g.linkedUsername) convertedCount += 1;
        platformCounts[g.platform || 'unknown'] = (platformCounts[g.platform || 'unknown'] || 0) + 1;
        for (const [gn, sc] of Object.entries(g.genres || {})) {
          globalGenres[gn] = (globalGenres[gn] || 0) + sc;
        }
      }

      const filtered = allGuests
        .filter((g) => {
          if (platformFilter && platformFilter !== 'all') {
            if (g.platform !== platformFilter && !g.platformsSeen?.includes(platformFilter)) return false;
          }
          if (q) {
            const hay = [
              g.id,
              g.linkedUsername || '',
              g.platform,
              ...Object.keys(g.genres || {}),
              ...Object.keys(g.artists || {}),
              ...(g.searches || []).map((s) => s.query),
            ]
              .join(' ')
              .toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
        .sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0))
        .slice(0, limit)
        .map((g) => buildBehaviorSummary(g));

      const topGlobalGenres = Object.entries(globalGenres)
        .map(([name, score]) => ({ name, score: Math.round(score) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 8);

      res.json({
        guests: filtered,
        total: allGuests.length,
        summary: {
          totalGuests: allGuests.length,
          active24h,
          active7d,
          totalPlays,
          totalListenHours: Math.round((totalListenSec / 3600) * 10) / 10,
          convertedCount,
          platformCounts,
          topGenres: topGlobalGenres,
        },
      });
    } catch (err) {
      console.error('[admin/users/guests]', err);
      res.status(500).json({ error: 'guests_load_failed' });
    }
  });

  /** Admin: deep guest behavioral profile + tailored recommendation preview. */
  app.get('/api/admin/users/guests/:guestId', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const guestId = sanitizeGuestId(req.params.guestId);
      if (!guestId) {
        res.status(400).json({ error: 'invalid_guest_id' });
        return;
      }
      const doc = await loadBehaviorDoc(store);
      const profile = doc.guests[guestId];
      if (!profile) {
        res.status(404).json({ error: 'guest_not_found' });
        return;
      }
      res.json({
        guest: buildBehaviorSummary(profile),
        recommendations: computePersonalizedRecommendations(profile, getMusicIndex(), 8),
      });
    } catch (err) {
      console.error('[admin/users/guests/:guestId]', err);
      res.status(500).json({ error: 'guest_detail_failed' });
    }
  });

  /** Admin: complete behavioral profile, followed artists & recommendation preview for a registered user. */
  app.get('/api/admin/users/:username/behavior', adminAuthenticate, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const username = String(req.params.username || '').trim();
      if (!username) {
        res.status(400).json({ error: 'username_required' });
        return;
      }
      const doc = await loadBehaviorDoc(store);
      const profile = doc.users[username] || null;
      const followingRaw = await listFollowingArtists(store, username);
      const followingDetails = await Promise.all(
        followingRaw.map(async (artistUsername) => {
          const aRow = await store.getUserRow(artistUsername).catch(() => null);
          const ap = (aRow?.profile || {}) as Record<string, unknown>;
          return {
            username: artistUsername,
            displayName: String(ap.stageName || ap.displayName || artistUsername),
            profilePic: ap.profilePic ? String(ap.profilePic) : null,
            verified: Boolean(ap.artistVerified || ap.verified),
          };
        }),
      );
      res.json({
        behavior: profile ? buildBehaviorSummary(profile) : null,
        followingArtists: followingDetails,
        recommendations: computePersonalizedRecommendations(profile, getMusicIndex(), 8),
      });
    } catch (err) {
      console.error('[admin/users/:username/behavior]', err);
      res.status(500).json({ error: 'user_behavior_failed' });
    }
  });
}
