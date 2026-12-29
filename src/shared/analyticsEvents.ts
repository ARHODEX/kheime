/**
 * Centralized product analytics event definitions shared by server and client.
 *
 * Counting rules:
 * - page_view: Deduplicated per visitor + normalized path within 30s.
 * - landing_page_view: Recorded once per browser session on the first route opened.
 * - search_performed / search_no_results: Deduplicated per visitor + normalized query within 15s.
 * - track_play_requested: Fired when a listener intentionally starts/selects a track.
 * - playback_started: Fired when audio actually starts playing (deduped 20s per visitor+track).
 * - playback_progress: Meaningful listening delta seconds clamped to [1, 120] per flush.
 * - playback_completed: Fired once per visitor+track within 60s when track reaches end (>= 90%).
 * - playback_error: Fired on media/network playback error (deduped 15s per visitor+track).
 * - lyrics_viewed / artist_viewed / album_viewed / occasion_viewed: Deduped 30s per entity.
 * - registration_completed: Recorded authoritatively on the server upon account creation.
 */

export const PRODUCT_ANALYTICS_EVENTS = [
  'page_view',
  'landing_page_view',
  'search_performed',
  'search_no_results',
  'track_play_requested',
  'playback_started',
  'playback_progress',
  'playback_completed',
  'playback_error',
  'lyrics_viewed',
  'artist_viewed',
  'album_viewed',
  'occasion_viewed',
  'registration_completed',
] as const;

export type ProductAnalyticsEventName = (typeof PRODUCT_ANALYTICS_EVENTS)[number];

export const CLIENT_ALLOWED_EVENTS: ReadonlySet<string> = new Set([
  'page_view',
  'landing_page_view',
  'search_performed',
  'search_no_results',
  'track_play_requested',
  'playback_started',
  'playback_progress',
  'playback_completed',
  'playback_error',
  'lyrics_viewed',
  'artist_viewed',
  'album_viewed',
  'occasion_viewed',
]);

export type TrafficSourceCategory =
  | 'direct'
  | 'google'
  | 'search_other'
  | 'social'
  | 'referral';

export type BrowserCategory =
  | 'chrome'
  | 'safari'
  | 'firefox'
  | 'edge'
  | 'samsung'
  | 'opera'
  | 'webview'
  | 'other';

export interface ProductAnalyticsEventPayload {
  event: ProductAnalyticsEventName;
  /** Normalized route path (e.g. /, /track/..., /artist/..., /lyrics/...) */
  path?: string;
  /** Track path, artist username/name, album key, occasion slug, or playlist id */
  entityId?: string;
  /** Human-readable label for top-content tables (clamped server-side) */
  entityTitle?: string;
  /** Artist display name for tracks */
  artist?: string;
  /** Search query text (clamped & sanitized server-side) */
  query?: string;
  /** Number of results for search_performed */
  resultCount?: number;
  /** Listening duration delta in seconds for playback_progress */
  durationSeconds?: number;
  /** True when the track play originated from a search result */
  fromSearch?: boolean;
  /** True when the listener came directly from a landing page */
  fromLanding?: boolean;
  /** Error code/category for playback_error */
  errorCode?: string;
  /** External document.referrer (hostname only is persisted server-side) */
  referrer?: string;
  /** Client language tag (e.g. fa, fa-IR, en, ar, tr) */
  language?: string;
}

export interface ProductAnalyticsMetricDelta {
  current: number;
  previous: number;
  deltaPct: number | null;
}

export interface ProductAnalyticsOverviewReport {
  range: { from: string; to: string; days: number; previousFrom: string; previousTo: string };
  generatedAt: number;
  overview: {
    pageViews: ProductAnalyticsMetricDelta;
    uniqueVisitors: ProductAnalyticsMetricDelta;
    landingViews: ProductAnalyticsMetricDelta;
    playbackStarts: ProductAnalyticsMetricDelta;
    uniqueListeners: ProductAnalyticsMetricDelta;
    returningVisitors: number;
    newVisitors: number;
    guestListeners: number;
    authListeners: number;
    totalListenSeconds: ProductAnalyticsMetricDelta;
    avgListenSecondsPerStart: number;
    completions: ProductAnalyticsMetricDelta;
    completionRatePct: number;
    playbackErrors: number;
    searches: ProductAnalyticsMetricDelta;
    zeroResultSearches: number;
    registrations: ProductAnalyticsMetricDelta;
    lyricsViews: number;
    artistViews: number;
    albumViews: number;
    occasionViews: number;
  };
  series: Array<{
    date: string;
    pageViews: number;
    uniqueVisitors: number;
    playbackStarts: number;
    uniqueListeners: number;
    listenSeconds: number;
    completions: number;
    searches: number;
    zeroResultSearches: number;
    registrations: number;
    errors: number;
    guestPlays: number;
    authPlays: number;
  }>;
  audience: {
    byUserType: Array<{ key: 'guest' | 'auth'; visitors: number; plays: number; listenSeconds: number }>;
    byVisitorLoyalty: Array<{ key: 'new' | 'returning'; visitors: number }>;
    byDevice: Array<{ key: string; visitors: number; plays: number }>;
    byBrowser: Array<{ key: string; count: number }>;
    byTrafficSource: Array<{ key: TrafficSourceCategory; count: number }>;
    byCountry: Array<{ key: string; count: number }>;
    byLanguage: Array<{ key: string; count: number }>;
    topReferrers: Array<{ host: string; count: number }>;
    entryPages: Array<{ path: string; count: number; playConversions: number }>;
  };
  listening: {
    playRequests: number;
    playbackStarts: number;
    startSuccessRatePct: number;
    completions: number;
    completionRatePct: number;
    errors: number;
    errorBreakdown: Array<{ code: string; count: number }>;
    topTracks: Array<{
      path: string;
      title: string;
      artist: string;
      starts: number;
      completions: number;
      listenSeconds: number;
      errors: number;
      pageViews: number;
    }>;
    topArtists: Array<{ key: string; name: string; views: number; plays: number }>;
    topAlbums: Array<{ key: string; name: string; views: number; plays: number }>;
  };
  conversions: {
    organicToListenerPct: number;
    organicVisitors: number;
    organicListeners: number;
    landingToPlayPct: number;
    landingSessions: number;
    landingPlayConversions: number;
    searchToPlayPct: number;
    searchCount: number;
    searchToPlayCount: number;
    guestToRegisteredPct: number;
    guestVisitors: number;
    registrations: number;
    returningVisitorRatePct: number;
  };
  dataAvailability: {
    hasAnyEvents: boolean;
    earliestDate: string | null;
    retentionDays: number;
    notes: string[];
  };
}
