# Khime API Reference

**Swagger UI (curated):** [`/api/docs`](https://web.khime.app/api/docs)

**OpenAPI (mobile/public):** `/api/docs/openapi.yaml`

**Full route index:** `/api/docs/routes.json` (541 endpoints)

**Auth:** Cookie session (`connect.sid` with `credentials: include`) OR Mobile/API Bearer token (`Authorization: Bearer khm_...`).

Regenerate route index: `npm run openapi`

## Admin

| Method | Path | Source |
|--------|------|--------|
| `DELETE` | `/api/admin/admins/:username` | `server.ts` |
| `DELETE` | `/api/admin/artists/:username/albums` | `lib/routes/registerAdminArtistRoutes.ts` |
| `DELETE` | `/api/admin/artists/:username/tracks` | `lib/routes/registerAdminArtistRoutes.ts` |
| `DELETE` | `/api/admin/backup-platform/backups/:id` | `lib/routes/registerBackupPlatformRoutes.ts` |
| `DELETE` | `/api/admin/backups/:filename` | `lib/routes/registerAdminBackupRoutes.ts` |
| `DELETE` | `/api/admin/bilingual/items` | `lib/routes/registerAdminBilingualRoutes.ts` |
| `DELETE` | `/api/admin/catalog/category` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `DELETE` | `/api/admin/catalog/genre` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `DELETE` | `/api/admin/catalog/track` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `DELETE` | `/api/admin/feedback/:id` | `server.ts` |
| `DELETE` | `/api/admin/home-promo/slides/:id/banner` | `lib/routes/registerHomePromoRoutes.ts` |
| `DELETE` | `/api/admin/khimeban/calendar/:id` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `DELETE` | `/api/admin/khimeban/recommendations` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `DELETE` | `/api/admin/lyrics/entry` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `DELETE` | `/api/admin/lyrics/review-queue/:id` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `DELETE` | `/api/admin/lyrics/review-queue` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `DELETE` | `/api/admin/managers/:username` | `lib/routes/registerAdminManagerRoutes.ts` |
| `DELETE` | `/api/admin/namayeh/:id` | `lib/routes/registerAdminNamayehRoutes.ts` |
| `DELETE` | `/api/admin/notifications/:id` | `lib/routes/adminRoutes.ts` |
| `DELETE` | `/api/admin/security/sessions/:sid` | `server.ts` |
| `DELETE` | `/api/admin/suggestions-config/playlist-cover/:id` | `server.ts` |
| `DELETE` | `/api/admin/suggestions-config/playlist-cover` | `server.ts` |
| `DELETE` | `/api/admin/telpat/ceremonies/:id` | `lib/routes/registerTelpatRoutes.ts` |
| `DELETE` | `/api/admin/uploads/:fileName` | `server.ts` |
| `DELETE` | `/api/admin/users/:username` | `server.ts` |
| `DELETE` | `/api/manager/albums/:name` | `lib/routes/registerManagerRoutes.ts` |
| `DELETE` | `/api/manager/music/:encodedPath` | `lib/routes/registerManagerRoutes.ts` |
| `DELETE` | `/api/manager/namayeh/:id` | `lib/routes/registerManagerRoutes.ts` |
| `GET` | `/api/admin/admins` | `server.ts` |
| `GET` | `/api/admin/ai/non-persian-titles` | `lib/routes/registerAdminAiRoutes.ts` |
| `GET` | `/api/admin/ai/settings` | `lib/routes/registerAdminAiRoutes.ts` |
| `GET` | `/api/admin/analytics/active-now` | `lib/routes/registerAdminAnalyticsRoutes.ts` |
| `GET` | `/api/admin/analytics/activity` | `lib/routes/registerAdminAnalyticsRoutes.ts` |
| `GET` | `/api/admin/analytics/content` | `lib/routes/registerProductAnalyticsRoutes.ts` |
| `GET` | `/api/admin/analytics/deep-listening` | `lib/routes/registerAdminAnalyticsRoutes.ts` |
| `GET` | `/api/admin/analytics/export` | `lib/routes/registerProductAnalyticsRoutes.ts` |
| `GET` | `/api/admin/analytics/google/report` | `lib/routes/registerProductAnalyticsRoutes.ts` |
| `GET` | `/api/admin/analytics/google/status` | `lib/routes/registerProductAnalyticsRoutes.ts` |
| `GET` | `/api/admin/analytics/intelligence/overview` | `lib/routes/registerListeningIntelligenceRoutes.ts` |
| `GET` | `/api/admin/analytics/intelligence/users/:username` | `lib/routes/registerListeningIntelligenceRoutes.ts` |
| `GET` | `/api/admin/analytics/leaderboard` | `lib/routes/registerAdminAnalyticsRoutes.ts` |
| `GET` | `/api/admin/analytics/overview` | `lib/routes/registerAdminAnalyticsRoutes.ts` |
| `GET` | `/api/admin/analytics/product` | `lib/routes/registerProductAnalyticsRoutes.ts` |
| `GET` | `/api/admin/analytics/search` | `lib/routes/registerProductAnalyticsRoutes.ts` |
| `GET` | `/api/admin/analytics/series` | `lib/routes/registerAdminAnalyticsRoutes.ts` |
| `GET` | `/api/admin/analytics/signups` | `lib/routes/registerAdminAnalyticsRoutes.ts` |
| `GET` | `/api/admin/analytics` | `lib/routes/adminRoutes.ts` |
| `GET` | `/api/admin/app-deep-links` | `lib/routes/registerAppDeepLinksRoutes.ts` |
| `GET` | `/api/admin/app-version` | `lib/routes/registerAppVersionRoutes.ts` |
| `GET` | `/api/admin/artists/:username/catalog-search` | `lib/routes/registerAdminArtistRoutes.ts` |
| `GET` | `/api/admin/artists/:username/details` | `lib/routes/registerAdminArtistRoutes.ts` |
| `GET` | `/api/admin/artists/find` | `lib/routes/registerAdminArtistRoutes.ts` |
| `GET` | `/api/admin/artists` | `lib/routes/registerAdminArtistRoutes.ts` |
| `GET` | `/api/admin/backup-platform/audit` | `lib/routes/registerBackupPlatformRoutes.ts` |
| `GET` | `/api/admin/backup-platform/backups/:id/download` | `lib/routes/registerBackupPlatformRoutes.ts` |
| `GET` | `/api/admin/backup-platform/backups/:id/preview-restore` | `lib/routes/registerBackupPlatformRoutes.ts` |
| `GET` | `/api/admin/backup-platform/backups` | `lib/routes/registerBackupPlatformRoutes.ts` |
| `GET` | `/api/admin/backup-platform/job` | `lib/routes/registerBackupPlatformRoutes.ts` |
| `GET` | `/api/admin/backup-platform/overview` | `lib/routes/registerBackupPlatformRoutes.ts` |
| `GET` | `/api/admin/backup-platform/policy` | `lib/routes/registerBackupPlatformRoutes.ts` |
| `GET` | `/api/admin/backups/:filename/download` | `lib/routes/registerAdminBackupRoutes.ts` |
| `GET` | `/api/admin/backups` | `lib/routes/registerAdminBackupRoutes.ts` |
| `GET` | `/api/admin/bilingual/overview` | `lib/routes/registerAdminBilingualRoutes.ts` |
| `GET` | `/api/admin/catalog/artist-albums` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `GET` | `/api/admin/catalog/batch-complete/preview` | `lib/services/batchCatalogCompletion.ts` |
| `GET` | `/api/admin/catalog/batch-complete/status` | `lib/services/batchCatalogCompletion.ts` |
| `GET` | `/api/admin/catalog/browse` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `GET` | `/api/admin/catalog/categories` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `GET` | `/api/admin/catalog/genres` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `GET` | `/api/admin/catalog/summary` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `GET` | `/api/admin/catalog/track` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `GET` | `/api/admin/catalog/tracks` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `GET` | `/api/admin/catalog/version` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `GET` | `/api/admin/config` | `server.ts` |
| `GET` | `/api/admin/database/export` | `lib/routes/registerPreRegistrationRoutes.ts` |
| `GET` | `/api/admin/donate-link` | `lib/routes/registerDonateLinkRoutes.ts` |
| `GET` | `/api/admin/feedback` | `server.ts` |
| `GET` | `/api/admin/health-timeline` | `server.ts` |
| `GET` | `/api/admin/home-explore/catalog-artists` | `lib/routes/registerHomeExploreAdminRoutes.ts` |
| `GET` | `/api/admin/home-explore/curation` | `lib/routes/registerHomeExploreAdminRoutes.ts` |
| `GET` | `/api/admin/home-explore/pickables` | `lib/routes/registerHomeExploreAdminRoutes.ts` |
| `GET` | `/api/admin/home-explore/search-artists` | `lib/routes/registerHomeExploreAdminRoutes.ts` |
| `GET` | `/api/admin/home-promo/config` | `lib/routes/registerHomePromoRoutes.ts` |
| `GET` | `/api/admin/incidents` | `server.ts` |
| `GET` | `/api/admin/integrations` | `lib/routes/registerAdminIntegrationsRoutes.ts` |
| `GET` | `/api/admin/khimeban/actions/:id/report.md` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `GET` | `/api/admin/khimeban/artist-support-staging` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `GET` | `/api/admin/khimeban/cache-policy` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `GET` | `/api/admin/khimeban/calendar` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `GET` | `/api/admin/khimeban/report.md` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `GET` | `/api/admin/khimeban/status` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `GET` | `/api/admin/logs` | `server.ts` |
| `GET` | `/api/admin/lyrics-count` | `server.ts` |
| `GET` | `/api/admin/lyrics-settings` | `server.ts` |
| `GET` | `/api/admin/lyrics/export` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `GET` | `/api/admin/lyrics/overview` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `GET` | `/api/admin/lyrics/review-queue` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `GET` | `/api/admin/lyrics/scan-status` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `GET` | `/api/admin/lyrics/search` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `GET` | `/api/admin/managers/:username` | `lib/routes/registerAdminManagerRoutes.ts` |
| `GET` | `/api/admin/managers` | `lib/routes/registerAdminManagerRoutes.ts` |
| `GET` | `/api/admin/monitoring/stream` | `server.ts` |
| `GET` | `/api/admin/monitoring` | `server.ts` |
| `GET` | `/api/admin/namayeh/reports` | `lib/routes/registerAdminNamayehRoutes.ts` |
| `GET` | `/api/admin/namayeh/stats` | `lib/routes/registerAdminNamayehRoutes.ts` |
| `GET` | `/api/admin/namayeh` | `lib/routes/registerAdminNamayehRoutes.ts` |
| `GET` | `/api/admin/notifications/deliveries` | `lib/routes/registerNotificationRoutes.ts` |
| `GET` | `/api/admin/notifications/providers/status` | `lib/routes/registerNotificationRoutes.ts` |
| `GET` | `/api/admin/notifications` | `lib/routes/adminRoutes.ts` |
| `GET` | `/api/admin/online-users` | `server.ts` |
| `GET` | `/api/admin/readiness` | `server.ts` |
| `GET` | `/api/admin/request-metrics` | `server.ts` |
| `GET` | `/api/admin/security/profile` | `server.ts` |
| `GET` | `/api/admin/security/sessions` | `server.ts` |
| `GET` | `/api/admin/seo/overview` | `lib/routes/registerAdminSeoRoutes.ts` |
| `GET` | `/api/admin/seo/settings` | `lib/routes/registerAdminSeoRoutes.ts` |
| `GET` | `/api/admin/site-links` | `lib/routes/registerSiteLinksRoutes.ts` |
| `GET` | `/api/admin/spotify-jams/audit` | `lib/routes/adminRoutes.ts` |
| `GET` | `/api/admin/spotify-jams/rooms` | `lib/routes/adminRoutes.ts` |
| `GET` | `/api/admin/suggestions-config` | `server.ts` |
| `GET` | `/api/admin/system-stats` | `server.ts` |
| `GET` | `/api/admin/telegram-bot/config` | `lib/routes/registerAdminTelegramBotRoutes.ts` |
| `GET` | `/api/admin/telegram-bot/metrics` | `lib/routes/registerAdminTelegramBotRoutes.ts` |
| `GET` | `/api/admin/telpat/access/check` | `lib/routes/registerTelpatRoutes.ts` |
| `GET` | `/api/admin/telpat/access` | `lib/routes/registerTelpatRoutes.ts` |
| `GET` | `/api/admin/telpat/ceremonies` | `lib/routes/registerTelpatRoutes.ts` |
| `GET` | `/api/admin/telpat/metrics` | `lib/routes/registerTelpatRoutes.ts` |
| `GET` | `/api/admin/telpat/policy` | `lib/routes/registerTelpatRoutes.ts` |
| `GET` | `/api/admin/telpat/rooms/:jamId` | `lib/routes/registerTelpatRoutes.ts` |
| `GET` | `/api/admin/telpat/settings` | `lib/routes/registerTelpatRoutes.ts` |
| `GET` | `/api/admin/telpat/users/search` | `lib/routes/registerTelpatRoutes.ts` |
| `GET` | `/api/admin/track-identity` | `server.ts` |
| `GET` | `/api/admin/uploads` | `server.ts` |
| `GET` | `/api/admin/user-reports` | `lib/routes/registerAdminUserReportsRoutes.ts` |
| `GET` | `/api/admin/users/:username/history` | `server.ts` |
| `GET` | `/api/admin/users/:username` | `server.ts` |
| `GET` | `/api/admin/users/leaderboard` | `lib/routes/registerPreRegistrationRoutes.ts` |
| `GET` | `/api/admin/users/stats` | `server.ts` |
| `GET` | `/api/admin/users` | `server.ts` |
| `GET` | `/api/admin/visit-log` | `server.ts` |
| `GET` | `/api/docs/openapi.json` | `server.ts` |
| `GET` | `/api/docs/openapi.yaml` | `server.ts` |
| `GET` | `/api/docs/routes.json` | `server.ts` |
| `GET` | `/api/docs` | `server.ts` |
| `GET` | `/api/manager/album-cover/:artistUsername/:albumName` | `lib/routes/registerManagerRoutes.ts` |
| `GET` | `/api/manager/albums` | `lib/routes/registerManagerRoutes.ts` |
| `GET` | `/api/manager/analytics` | `lib/routes/registerManagerRoutes.ts` |
| `GET` | `/api/manager/auth/me` | `lib/routes/registerManagerRoutes.ts` |
| `GET` | `/api/manager/genres` | `lib/routes/registerManagerRoutes.ts` |
| `GET` | `/api/manager/music` | `lib/routes/registerManagerRoutes.ts` |
| `GET` | `/api/manager/namayeh` | `lib/routes/registerManagerRoutes.ts` |
| `GET` | `/api/manager/profile` | `lib/routes/registerManagerRoutes.ts` |
| `GET` | `/api/manager/stats` | `lib/routes/registerManagerRoutes.ts` |
| `PATCH` | `/api/admin/artists/:username/albums` | `lib/routes/registerAdminArtistRoutes.ts` |
| `PATCH` | `/api/admin/artists/:username/tracks` | `lib/routes/registerAdminArtistRoutes.ts` |
| `PATCH` | `/api/admin/artists/:username` | `lib/routes/registerAdminArtistRoutes.ts` |
| `PATCH` | `/api/admin/bilingual/items/:id` | `lib/routes/registerAdminBilingualRoutes.ts` |
| `PATCH` | `/api/admin/catalog/category` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `PATCH` | `/api/admin/catalog/genre` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `PATCH` | `/api/admin/catalog/track` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `PATCH` | `/api/admin/khimeban/recommendations/:id` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `PATCH` | `/api/admin/namayeh/:id` | `lib/routes/registerAdminNamayehRoutes.ts` |
| `PATCH` | `/api/admin/seo/track` | `lib/routes/registerAdminSeoRoutes.ts` |
| `PATCH` | `/api/admin/suggestions-config/playlist-reorder` | `server.ts` |
| `PATCH` | `/api/admin/suggestions-config/playlist-sort` | `server.ts` |
| `PATCH` | `/api/admin/suggestions-config/playlist-track` | `server.ts` |
| `PATCH` | `/api/manager/namayeh/:id` | `lib/routes/registerManagerRoutes.ts` |
| `POST` | `/api/admin/admins` | `server.ts` |
| `POST` | `/api/admin/ai/cache/clear` | `lib/routes/registerAdminAiRoutes.ts` |
| `POST` | `/api/admin/ai/non-persian-titles/apply` | `lib/routes/registerAdminAiRoutes.ts` |
| `POST` | `/api/admin/ai/non-persian-titles/suggest` | `lib/routes/registerAdminAiRoutes.ts` |
| `POST` | `/api/admin/ai/test` | `lib/routes/registerAdminAiRoutes.ts` |
| `POST` | `/api/admin/ai/usage/reset` | `lib/routes/registerAdminAiRoutes.ts` |
| `POST` | `/api/admin/analytics/google/sync` | `lib/routes/registerProductAnalyticsRoutes.ts` |
| `POST` | `/api/admin/analytics/intelligence/recalculate` | `lib/routes/registerListeningIntelligenceRoutes.ts` |
| `POST` | `/api/admin/analytics/intelligence/segments/preview` | `lib/routes/registerListeningIntelligenceRoutes.ts` |
| `POST` | `/api/admin/artists/:username/albums/reorder` | `lib/routes/registerAdminArtistRoutes.ts` |
| `POST` | `/api/admin/artists/:username/photo` | `lib/routes/registerAdminArtistRoutes.ts` |
| `POST` | `/api/admin/artists/:username/revoke` | `lib/routes/registerAdminArtistRoutes.ts` |
| `POST` | `/api/admin/artists/:username/tracks/assign` | `lib/routes/registerAdminArtistRoutes.ts` |
| `POST` | `/api/admin/artists/:username/tracks/cover` | `lib/routes/registerAdminArtistRoutes.ts` |
| `POST` | `/api/admin/artists/:username/tracks/upload` | `lib/routes/registerAdminArtistRoutes.ts` |
| `POST` | `/api/admin/artists/:username/verify` | `lib/routes/registerAdminArtistRoutes.ts` |
| `POST` | `/api/admin/artists/merge` | `lib/routes/registerAdminArtistRoutes.ts` |
| `POST` | `/api/admin/artists/sync-catalog` | `lib/routes/registerAdminArtistRoutes.ts` |
| `POST` | `/api/admin/artists/verify` | `lib/routes/registerAdminArtistRoutes.ts` |
| `POST` | `/api/admin/backup-platform/backups/:id/restore` | `lib/routes/registerBackupPlatformRoutes.ts` |
| `POST` | `/api/admin/backup-platform/backups/:id/signed-link` | `lib/routes/registerBackupPlatformRoutes.ts` |
| `POST` | `/api/admin/backup-platform/backups/:id/verify` | `lib/routes/registerBackupPlatformRoutes.ts` |
| `POST` | `/api/admin/backup-platform/backups` | `lib/routes/registerBackupPlatformRoutes.ts` |
| `POST` | `/api/admin/backup-platform/retention/run` | `lib/routes/registerBackupPlatformRoutes.ts` |
| `POST` | `/api/admin/backups/import` | `lib/routes/registerAdminBackupRoutes.ts` |
| `POST` | `/api/admin/backups/run` | `lib/routes/registerAdminBackupRoutes.ts` |
| `POST` | `/api/admin/bilingual/apply` | `lib/routes/registerAdminBilingualRoutes.ts` |
| `POST` | `/api/admin/bilingual/scan` | `lib/routes/registerAdminBilingualRoutes.ts` |
| `POST` | `/api/admin/broadcast-capacity` | `server.ts` |
| `POST` | `/api/admin/catalog-artist-cover` | `lib/routes/registerHomeExploreAdminRoutes.ts` |
| `POST` | `/api/admin/catalog-artists/delete` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `POST` | `/api/admin/catalog-artists/rename` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `POST` | `/api/admin/catalog/album-delete` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `POST` | `/api/admin/catalog/batch-category` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `POST` | `/api/admin/catalog/batch-complete/start` | `lib/services/batchCatalogCompletion.ts` |
| `POST` | `/api/admin/catalog/batch-complete/stop` | `lib/services/batchCatalogCompletion.ts` |
| `POST` | `/api/admin/catalog/batch-genres` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `POST` | `/api/admin/catalog/batch-metadata` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `POST` | `/api/admin/catalog/category` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `POST` | `/api/admin/catalog/cleanup-artists` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `POST` | `/api/admin/catalog/cover` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `POST` | `/api/admin/catalog/folder` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `POST` | `/api/admin/catalog/genre` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `POST` | `/api/admin/catalog/publish` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `POST` | `/api/admin/catalog/upload` | `lib/routes/registerCatalogAdminRoutes.ts` |
| `POST` | `/api/admin/database/import` | `lib/routes/registerPreRegistrationRoutes.ts` |
| `POST` | `/api/admin/feedback/:id/seen` | `server.ts` |
| `POST` | `/api/admin/home-promo/slides/:id/banner` | `lib/routes/registerHomePromoRoutes.ts` |
| `POST` | `/api/admin/khimeban/actions/:id/decide` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `POST` | `/api/admin/khimeban/actions/approve-all-safe` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `POST` | `/api/admin/khimeban/actions/generate` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `POST` | `/api/admin/khimeban/audit` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `POST` | `/api/admin/khimeban/calendar/:id/create-playlist` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `POST` | `/api/admin/khimeban/calendar` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `POST` | `/api/admin/khimeban/chat` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `POST` | `/api/admin/khimeban/full-review` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `POST` | `/api/admin/khimeban/recommendations/:id/execute` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `POST` | `/api/admin/khimeban/recommendations/execute-all` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `POST` | `/api/admin/khimeban/weekly-report` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `POST` | `/api/admin/login` | `server.ts` |
| `POST` | `/api/admin/lyrics-settings/reset` | `server.ts` |
| `POST` | `/api/admin/lyrics-settings/test` | `server.ts` |
| `POST` | `/api/admin/lyrics/auto-fetch-one` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `POST` | `/api/admin/lyrics/generate-static` | `server.ts` |
| `POST` | `/api/admin/lyrics/import` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `POST` | `/api/admin/lyrics/review-queue/approve` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `POST` | `/api/admin/lyrics/scan-pause` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `POST` | `/api/admin/lyrics/scan-resume` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `POST` | `/api/admin/lyrics/scan-start` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `POST` | `/api/admin/lyrics/scan-stop` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `POST` | `/api/admin/lyrics/search-lrclib` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `POST` | `/api/admin/managers` | `lib/routes/registerAdminManagerRoutes.ts` |
| `POST` | `/api/admin/meili/sync-lyrics` | `lib/routes/registerAdminLyricsRoutes.ts` |
| `POST` | `/api/admin/monitoring/disk-rescan` | `server.ts` |
| `POST` | `/api/admin/music-reindex` | `server.ts` |
| `POST` | `/api/admin/notifications/:id/cancel` | `lib/routes/registerNotificationRoutes.ts` |
| `POST` | `/api/admin/notifications/:id/resend` | `lib/routes/adminRoutes.ts` |
| `POST` | `/api/admin/notifications/:id/retry` | `lib/routes/registerNotificationRoutes.ts` |
| `POST` | `/api/admin/notifications/segments/estimate` | `lib/routes/registerNotificationRoutes.ts` |
| `POST` | `/api/admin/notifications/send` | `lib/routes/registerNotificationRoutes.ts` |
| `POST` | `/api/admin/notifications` | `lib/routes/adminRoutes.ts` |
| `POST` | `/api/admin/referral-codes` | `server.ts` |
| `POST` | `/api/admin/security/2fa/disable` | `server.ts` |
| `POST` | `/api/admin/security/2fa/enable` | `server.ts` |
| `POST` | `/api/admin/security/2fa/setup` | `server.ts` |
| `POST` | `/api/admin/security/change-credentials` | `server.ts` |
| `POST` | `/api/admin/security/sessions/revoke-others` | `server.ts` |
| `POST` | `/api/admin/seo/regenerate-lyrics` | `lib/routes/registerAdminSeoRoutes.ts` |
| `POST` | `/api/admin/spotify-jams/rooms/:jamId/clear-queue` | `lib/routes/registerTelpatRoutes.ts` |
| `POST` | `/api/admin/spotify-jams/rooms/:jamId/close` | `lib/routes/adminRoutes.ts` |
| `POST` | `/api/admin/spotify-jams/rooms/:jamId/kick` | `lib/routes/registerTelpatRoutes.ts` |
| `POST` | `/api/admin/spotify-jams/rooms/:jamId/lock` | `lib/routes/registerTelpatRoutes.ts` |
| `POST` | `/api/admin/spotify-jams/rooms/:jamId/notify` | `lib/routes/adminRoutes.ts` |
| `POST` | `/api/admin/spotify-jams/rooms/:jamId/set-closing` | `lib/routes/adminRoutes.ts` |
| `POST` | `/api/admin/spotify-jams/rooms/:jamId/transfer-host` | `lib/routes/registerTelpatRoutes.ts` |
| `POST` | `/api/admin/suggestions-config/playlist-cover/:id` | `server.ts` |
| `POST` | `/api/admin/suggestions-config/playlist-cover` | `server.ts` |
| `POST` | `/api/admin/suggestions-config/refresh` | `server.ts` |
| `POST` | `/api/admin/telegram-bot/backup-now` | `lib/routes/registerAdminTelegramBotRoutes.ts` |
| `POST` | `/api/admin/telegram-bot/restart` | `lib/routes/registerAdminTelegramBotRoutes.ts` |
| `POST` | `/api/admin/telegram-bot/test` | `lib/routes/registerAdminTelegramBotRoutes.ts` |
| `POST` | `/api/admin/telpat-capacity` | `lib/routes/adminRoutes.ts` |
| `POST` | `/api/admin/telpat-discovery` | `lib/routes/adminRoutes.ts` |
| `POST` | `/api/admin/telpat/access/user` | `lib/routes/registerTelpatRoutes.ts` |
| `POST` | `/api/admin/telpat/ceremonies/:id/launch` | `lib/routes/registerTelpatRoutes.ts` |
| `POST` | `/api/admin/telpat/ceremonies` | `lib/routes/registerTelpatRoutes.ts` |
| `POST` | `/api/admin/track-identity/confirm-health` | `server.ts` |
| `POST` | `/api/admin/track-identity/rollback` | `server.ts` |
| `POST` | `/api/admin/trust-page` | `server.ts` |
| `POST` | `/api/admin/update-fm-password` | `server.ts` |
| `POST` | `/api/admin/uploads/:fileName/cover` | `server.ts` |
| `POST` | `/api/admin/users/:username/password` | `server.ts` |
| `POST` | `/api/admin/users/:username/revoke-sessions` | `server.ts` |
| `POST` | `/api/admin/users/:username/update` | `server.ts` |
| `POST` | `/api/admin/users/pre-register` | `lib/routes/registerPreRegistrationRoutes.ts` |
| `POST` | `/api/manager/albums/:name/cover` | `lib/routes/registerManagerRoutes.ts` |
| `POST` | `/api/manager/albums` | `lib/routes/registerManagerRoutes.ts` |
| `POST` | `/api/manager/auth/login` | `lib/routes/registerManagerRoutes.ts` |
| `POST` | `/api/manager/auth/logout` | `lib/routes/registerManagerRoutes.ts` |
| `POST` | `/api/manager/banner` | `lib/routes/registerManagerRoutes.ts` |
| `POST` | `/api/manager/genres` | `lib/routes/registerManagerRoutes.ts` |
| `POST` | `/api/manager/music/:encodedPath/cover` | `lib/routes/registerManagerRoutes.ts` |
| `POST` | `/api/manager/music/:encodedPath/lyrics` | `lib/routes/registerManagerRoutes.ts` |
| `POST` | `/api/manager/music/upload` | `lib/routes/registerManagerRoutes.ts` |
| `POST` | `/api/manager/namayeh/upload` | `lib/routes/registerManagerRoutes.ts` |
| `POST` | `/api/manager/profile/photo` | `lib/routes/registerManagerRoutes.ts` |
| `POST` | `/api/manager/uploads/chunk/append` | `lib/routes/registerManagerRoutes.ts` |
| `POST` | `/api/manager/uploads/chunk/complete` | `lib/routes/registerManagerRoutes.ts` |
| `POST` | `/api/manager/uploads/chunk/init` | `lib/routes/registerManagerRoutes.ts` |
| `PUT` | `/api/admin/admins/:username/password` | `server.ts` |
| `PUT` | `/api/admin/ai/settings` | `lib/routes/registerAdminAiRoutes.ts` |
| `PUT` | `/api/admin/analytics/google/config` | `lib/routes/registerProductAnalyticsRoutes.ts` |
| `PUT` | `/api/admin/app-deep-links` | `lib/routes/registerAppDeepLinksRoutes.ts` |
| `PUT` | `/api/admin/app-version` | `lib/routes/registerAppVersionRoutes.ts` |
| `PUT` | `/api/admin/backup-platform/policy` | `lib/routes/registerBackupPlatformRoutes.ts` |
| `PUT` | `/api/admin/bilingual/config` | `lib/routes/registerAdminBilingualRoutes.ts` |
| `PUT` | `/api/admin/donate-link` | `lib/routes/registerDonateLinkRoutes.ts` |
| `PUT` | `/api/admin/home-explore/curation` | `lib/routes/registerHomeExploreAdminRoutes.ts` |
| `PUT` | `/api/admin/home-promo/config` | `lib/routes/registerHomePromoRoutes.ts` |
| `PUT` | `/api/admin/integrations` | `lib/routes/registerAdminIntegrationsRoutes.ts` |
| `PUT` | `/api/admin/khimeban/artist-support-staging` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `PUT` | `/api/admin/khimeban/cache-policy` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `PUT` | `/api/admin/khimeban/calendar/:id` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `PUT` | `/api/admin/khimeban/config` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `PUT` | `/api/admin/lyrics-settings` | `server.ts` |
| `PUT` | `/api/admin/managers/:username` | `lib/routes/registerAdminManagerRoutes.ts` |
| `PUT` | `/api/admin/notifications/:id` | `lib/routes/adminRoutes.ts` |
| `PUT` | `/api/admin/owner/credentials` | `server.ts` |
| `PUT` | `/api/admin/seo/settings` | `lib/routes/registerAdminSeoRoutes.ts` |
| `PUT` | `/api/admin/site-links` | `lib/routes/registerSiteLinksRoutes.ts` |
| `PUT` | `/api/admin/suggestions-config` | `server.ts` |
| `PUT` | `/api/admin/telegram-bot/config` | `lib/routes/registerAdminTelegramBotRoutes.ts` |
| `PUT` | `/api/admin/telpat/policy` | `lib/routes/registerTelpatRoutes.ts` |
| `PUT` | `/api/manager/albums/:name` | `lib/routes/registerManagerRoutes.ts` |
| `PUT` | `/api/manager/music/:encodedPath` | `lib/routes/registerManagerRoutes.ts` |
| `PUT` | `/api/manager/profile` | `lib/routes/registerManagerRoutes.ts` |

## Analytics

| Method | Path | Source |
|--------|------|--------|
| `POST` | `/api/analytics/event` | `lib/routes/registerProductAnalyticsRoutes.ts` |
| `POST` | `/api/analytics/heartbeat` | `lib/routes/registerAdminAnalyticsRoutes.ts` |

## Artists

| Method | Path | Source |
|--------|------|--------|
| `DELETE` | `/api/artists/:username/follow` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/artist/banner/:username` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/artists/:username/albums` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/artists/:username/analytics` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/artists/:username/follow` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/artists/:username/namayehs` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/artists/:username/top-tracks` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/artists/:username/tracks` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/artists/:username` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/artists/lookup` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/artists/resolve` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/artists/search` | `lib/routes/registerNamayehRoutes.ts` |
| `PATCH` | `/api/artist/profile` | `lib/routes/registerNamayehRoutes.ts` |
| `POST` | `/api/artist/profile/banner` | `lib/routes/registerNamayehRoutes.ts` |
| `POST` | `/api/artist/uploads/track` | `lib/routes/registerNamayehRoutes.ts` |
| `POST` | `/api/artists/:username/follow` | `lib/routes/registerNamayehRoutes.ts` |

## Auth

| Method | Path | Source |
|--------|------|--------|
| `GET` | `/api/auth/check-referral` | `server.ts` |
| `GET` | `/api/auth/me` | `server.ts` |
| `GET` | `/api/auth/session` | `server.ts` |
| `POST` | `/api/auth/login` | `server.ts` |
| `POST` | `/api/auth/logout` | `server.ts` |
| `POST` | `/api/auth/otp/send` | `lib/routes/authRoutes.ts` |
| `POST` | `/api/auth/otp/verify` | `lib/routes/authRoutes.ts` |
| `POST` | `/api/auth/pre-register-otp` | `lib/routes/registerPreRegistrationRoutes.ts` |
| `POST` | `/api/auth/refresh` | `server.ts` |
| `POST` | `/api/auth/register-otp` | `server.ts` |
| `POST` | `/api/auth/register` | `server.ts` |
| `POST` | `/api/auth/send-otp` | `server.ts` |
| `POST` | `/api/auth/token/issue` | `lib/routes/authRoutes.ts` |
| `POST` | `/api/auth/token/revoke` | `lib/routes/authRoutes.ts` |
| `POST` | `/api/auth/verify-otp` | `server.ts` |

## Catalog

| Method | Path | Source |
|--------|------|--------|
| `GET` | `/api/albums/:albumName/tracks` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/albums/albums` | `server.ts` |
| `GET` | `/api/albums/tracks` | `server.ts` |
| `GET` | `/api/browse/album/:album` | `server.ts` |
| `GET` | `/api/browse/artist/:artist` | `server.ts` |
| `GET` | `/api/browse/catalog-artists` | `server.ts` |
| `GET` | `/api/browse/category/:category` | `server.ts` |
| `GET` | `/api/browse/featured-artists` | `server.ts` |
| `GET` | `/api/browse/genre/:genre` | `server.ts` |
| `GET` | `/api/browse/init` | `server.ts` |
| `GET` | `/api/browse/latest-uploads` | `server.ts` |
| `GET` | `/api/catalog/version` | `server.ts` |
| `GET` | `/api/search/lyrics` | `lib/routes/registerUnifiedMeiliSearchRoutes.ts` |
| `GET` | `/api/search/meili` | `lib/routes/registerUnifiedMeiliSearchRoutes.ts` |
| `GET` | `/api/search` | `server.ts` |
| `GET` | `/api/suggestions/by-preferences` | `server.ts` |
| `GET` | `/api/suggestions/daily/tracks` | `server.ts` |
| `GET` | `/api/suggestions/daily` | `server.ts` |
| `GET` | `/api/suggestions/foryou` | `server.ts` |
| `GET` | `/api/suggestions/genres` | `server.ts` |
| `GET` | `/api/suggestions/my-taste` | `server.ts` |
| `GET` | `/api/suggestions/radio` | `server.ts` |
| `POST` | `/api/browse/artist/:artist/follow` | `server.ts` |
| `POST` | `/api/suggestions/engagement` | `lib/routes/registerListeningIntelligenceRoutes.ts` |

## Core

| Method | Path | Source |
|--------|------|--------|
| `GET` | `/api/app/donate-link` | `lib/routes/registerDonateLinkRoutes.ts` |
| `GET` | `/api/app/version` | `lib/routes/registerAppVersionRoutes.ts` |
| `GET` | `/api/artist-banner/:username` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/artist-photo/:slug/:file` | `lib/routes/registerManagerRoutes.ts` |
| `GET` | `/api/backup-platform/signed/:id` | `lib/routes/registerBackupPlatformRoutes.ts` |
| `GET` | `/api/download` | `lib/routes/registerFileManagerRoutes.ts` |
| `GET` | `/api/file-manager/status` | `lib/routes/registerFileManagerRoutes.ts` |
| `GET` | `/api/health` | `server.ts` |
| `GET` | `/api/home/active-calendar-playlist` | `lib/routes/registerAdminKhimebanRoutes.ts` |
| `GET` | `/api/list` | `lib/routes/registerFileManagerRoutes.ts` |
| `GET` | `/api/public/community-playlists` | `server.ts` |
| `GET` | `/api/public/config` | `server.ts` |
| `GET` | `/api/public/layout-config` | `lib/routes/registerHomeExploreAdminRoutes.ts` |
| `GET` | `/api/public/site-links` | `lib/routes/registerSiteLinksRoutes.ts` |
| `GET` | `/api/public/trust` | `server.ts` |
| `GET` | `/api/sidebar` | `lib/routes/registerFileManagerRoutes.ts` |
| `GET` | `/api/storage-info` | `server.ts` |
| `GET` | `/api/storage/info` | `server.ts` |
| `GET` | `/api/studio/track-options` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/system/loading` | `server.ts` |
| `GET` | `/api/thumbnail` | `lib/routes/registerFileManagerRoutes.ts` |
| `GET` | `/api/track/by-slug/:slug` | `server.ts` |
| `GET` | `/api/tracks/exists` | `server.ts` |
| `GET` | `/api/tracks/play-counts` | `lib/routes/registerPlaylistPlayRoutes.ts` |
| `GET` | `/api/uploads/quota` | `server.ts` |
| `POST` | `/api/copy` | `lib/routes/registerFileManagerRoutes.ts` |
| `POST` | `/api/create_folder` | `lib/routes/registerFileManagerRoutes.ts` |
| `POST` | `/api/delete` | `lib/routes/registerFileManagerRoutes.ts` |
| `POST` | `/api/file-manager/lock` | `lib/routes/registerFileManagerRoutes.ts` |
| `POST` | `/api/file-manager/unlock` | `lib/routes/registerFileManagerRoutes.ts` |
| `POST` | `/api/move` | `lib/routes/registerFileManagerRoutes.ts` |
| `POST` | `/api/rename` | `lib/routes/registerFileManagerRoutes.ts` |
| `POST` | `/api/tracks/purge-missing` | `server.ts` |
| `POST` | `/api/upload` | `lib/routes/registerFileManagerRoutes.ts` |
| `POST` | `/api/uploads/track` | `server.ts` |

## Namayeh

| Method | Path | Source |
|--------|------|--------|
| `GET` | `/api/namayeh/feed` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/namayeh/items/:id` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/namayeh/media/:id` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/namayeh/thumbnail/:id` | `lib/routes/registerNamayehRoutes.ts` |
| `POST` | `/api/namayeh/items/:id/like` | `lib/routes/registerNamayehRoutes.ts` |
| `POST` | `/api/namayeh/items/:id/report` | `lib/routes/registerNamayehRoutes.ts` |
| `POST` | `/api/namayeh/items/:id/save` | `lib/routes/registerNamayehRoutes.ts` |
| `POST` | `/api/namayeh/items/:id/view` | `lib/routes/registerNamayehRoutes.ts` |
| `POST` | `/api/namayeh/upload` | `lib/routes/registerNamayehRoutes.ts` |

## Notifications

| Method | Path | Source |
|--------|------|--------|
| `GET` | `/api/notifications/unread-count` | `lib/routes/registerNotificationRoutes.ts` |
| `GET` | `/api/notifications` | `lib/routes/adminRoutes.ts` |
| `POST` | `/api/notifications/:id/dismiss` | `lib/routes/registerNotificationRoutes.ts` |
| `POST` | `/api/notifications/:id/read` | `lib/routes/registerNotificationRoutes.ts` |
| `POST` | `/api/notifications/read-all` | `lib/routes/registerNotificationRoutes.ts` |

## Offline

| Method | Path | Source |
|--------|------|--------|
| `GET` | `/api/user/offline-library` | `lib/routes/offlineLibraryRoutes.ts` |
| `POST` | `/api/user/offline-library/sync` | `lib/routes/offlineLibraryRoutes.ts` |

## Playback

| Method | Path | Source |
|--------|------|--------|
| `GET` | `/api/cover` | `lib/routes/registerFileManagerRoutes.ts` |
| `GET` | `/api/lyrics/by-path` | `server.ts` |
| `GET` | `/api/lyrics/synced-tracks` | `server.ts` |
| `GET` | `/api/lyrics/track/:ref` | `server.ts` |
| `GET` | `/api/lyrics` | `server.ts` |
| `GET` | `/api/music/download` | `server.ts` |
| `GET` | `/api/stream` | `lib/routes/registerFileManagerRoutes.ts` |
| `POST` | `/api/lyrics/sync` | `server.ts` |
| `POST` | `/api/music/duration` | `server.ts` |
| `POST` | `/api/music/play/batch` | `server.ts` |
| `POST` | `/api/music/play` | `server.ts` |
| `PUT` | `/api/lyrics` | `server.ts` |

## Playlists

| Method | Path | Source |
|--------|------|--------|
| `GET` | `/api/playlist/cover/:username/:playlistId` | `lib/routes/registerFileManagerRoutes.ts` |
| `GET` | `/api/playlist/cover/curated/:curatorId` | `lib/routes/registerFileManagerRoutes.ts` |
| `GET` | `/api/playlist/resolve/:shortId` | `lib/routes/registerPlaylistShortLinkRoutes.ts` |
| `GET` | `/api/playlist/short-link` | `lib/routes/registerPlaylistShortLinkRoutes.ts` |
| `GET` | `/api/playlists/play-count` | `lib/routes/registerPlaylistPlayRoutes.ts` |
| `GET` | `/api/playlists/playlists` | `server.ts` |
| `GET` | `/api/playlists/tracks` | `server.ts` |
| `GET` | `/api/user/playlists` | `server.ts` |
| `GET` | `/api/users/:userId/playlists/:playlistId` | `server.ts` |
| `GET` | `/api/users/:userId/playlists` | `server.ts` |
| `POST` | `/api/playlist/short-link` | `lib/routes/registerPlaylistShortLinkRoutes.ts` |
| `POST` | `/api/playlists/play-count` | `lib/routes/registerPlaylistPlayRoutes.ts` |
| `POST` | `/api/playlists/playlists/cover` | `server.ts` |
| `POST` | `/api/user/favorites/playlists/toggle` | `server.ts` |
| `POST` | `/api/user/playlists/:id/add` | `server.ts` |
| `POST` | `/api/user/playlists/:id/remove` | `server.ts` |
| `POST` | `/api/user/playlists/:id/visibility` | `server.ts` |
| `POST` | `/api/user/playlists` | `server.ts` |

## Promo

| Method | Path | Source |
|--------|------|--------|
| `GET` | `/api/home/promo-slides` | `lib/routes/registerHomePromoRoutes.ts` |

## Realtime

| Method | Path | Source |
|--------|------|--------|
| `DELETE` | `/api/mahfel/rooms/:id/queue/:index` | `lib/routes/registerMahfelApiRoutes.ts` |
| `GET` | `/api/mahfel/access-status` | `lib/routes/registerMahfelApiRoutes.ts` |
| `GET` | `/api/mahfel/docs` | `lib/routes/registerMahfelApiRoutes.ts` |
| `GET` | `/api/mahfel/rooms/:id/chat` | `lib/routes/registerMahfelApiRoutes.ts` |
| `GET` | `/api/mahfel/rooms/:id/queue` | `lib/routes/registerMahfelApiRoutes.ts` |
| `GET` | `/api/mahfel/rooms/:id` | `lib/routes/registerMahfelApiRoutes.ts` |
| `GET` | `/api/mahfel/rooms/me` | `lib/routes/registerMahfelApiRoutes.ts` |
| `GET` | `/api/mahfel/rooms` | `lib/routes/registerMahfelApiRoutes.ts` |
| `GET` | `/api/telpat/access-status` | `lib/routes/registerTelpatRoutes.ts` |
| `GET` | `/api/telpat/public` | `lib/routes/registerTelpatRoutes.ts` |
| `GET` | `/api/telpat/rooms/:jamId` | `lib/routes/registerTelpatRoutes.ts` |
| `PATCH` | `/api/mahfel/rooms/:id/settings` | `lib/routes/registerMahfelApiRoutes.ts` |
| `POST` | `/api/mahfel/rooms/:id/chat` | `lib/routes/registerMahfelApiRoutes.ts` |
| `POST` | `/api/mahfel/rooms/:id/close` | `lib/routes/registerMahfelApiRoutes.ts` |
| `POST` | `/api/mahfel/rooms/:id/host/transfer` | `lib/routes/registerMahfelApiRoutes.ts` |
| `POST` | `/api/mahfel/rooms/:id/join` | `lib/routes/registerMahfelApiRoutes.ts` |
| `POST` | `/api/mahfel/rooms/:id/leave` | `lib/routes/registerMahfelApiRoutes.ts` |
| `POST` | `/api/mahfel/rooms/:id/members/:username/kick` | `lib/routes/registerMahfelApiRoutes.ts` |
| `POST` | `/api/mahfel/rooms/:id/playback` | `lib/routes/registerMahfelApiRoutes.ts` |
| `POST` | `/api/mahfel/rooms/:id/queue` | `lib/routes/registerMahfelApiRoutes.ts` |
| `POST` | `/api/mahfel/rooms` | `lib/routes/registerMahfelApiRoutes.ts` |

## Reports

| Method | Path | Source |
|--------|------|--------|
| `GET` | `/api/reports/reasons` | `lib/routes/registerUserReportRoutes.ts` |
| `POST` | `/api/feedback` | `server.ts` |
| `POST` | `/api/music/report` | `lib/routes/registerUserReportRoutes.ts` |
| `POST` | `/api/playlists/report` | `lib/routes/registerUserReportRoutes.ts` |
| `POST` | `/api/reports` | `lib/routes/registerUserReportRoutes.ts` |

## Share

| Method | Path | Source |
|--------|------|--------|
| `GET` | `/api/share/:ref` | `lib/routes/registerShareRoutes.ts` |
| `GET` | `/api/share/card/*` | `lib/routes/registerShareRoutes.ts` |
| `GET` | `/api/share/card/:ref` | `lib/routes/registerShareRoutes.ts` |
| `GET` | `/api/share/couplets/:ref` | `lib/routes/registerShareRoutes.ts` |
| `GET` | `/api/share/cover/:ref` | `lib/routes/registerShareRoutes.ts` |
| `GET` | `/api/share/og/:ref` | `lib/routes/registerShareRoutes.ts` |
| `GET` | `/api/share/playlist/:ref` | `lib/routes/registerShareRoutes.ts` |
| `GET` | `/api/share/playlist` | `lib/routes/registerShareRoutes.ts` |
| `GET` | `/api/share/qr/:ref` | `lib/routes/registerShareRoutes.ts` |
| `GET` | `/api/share/resolve` | `lib/routes/registerShareRoutes.ts` |
| `GET` | `/api/share/story/*` | `lib/routes/registerShareRoutes.ts` |
| `GET` | `/api/share/story/:ref` | `lib/routes/registerShareRoutes.ts` |
| `GET` | `/api/share/story/options` | `lib/routes/registerShareRoutes.ts` |
| `GET` | `/api/share/story` | `lib/routes/registerShareRoutes.ts` |
| `GET` | `/api/share/stream/:ref` | `lib/routes/registerShareRoutes.ts` |
| `GET` | `/api/share/track/:ref` | `lib/routes/registerShareRoutes.ts` |
| `GET` | `/api/share` | `lib/routes/registerShareRoutes.ts` |
| `POST` | `/api/share/playlist` | `lib/routes/registerShareRoutes.ts` |
| `POST` | `/api/share/story` | `lib/routes/registerShareRoutes.ts` |
| `POST` | `/api/share` | `lib/routes/registerShareRoutes.ts` |

## Users

| Method | Path | Source |
|--------|------|--------|
| `DELETE` | `/api/user/playback-progress/:key` | `server.ts` |
| `DELETE` | `/api/user/push/devices/:deviceId` | `lib/routes/registerPushRoutes.ts` |
| `DELETE` | `/api/user/push/subscribe` | `lib/routes/registerPushRoutes.ts` |
| `GET` | `/api/user/banner/:userId` | `server.ts` |
| `GET` | `/api/user/favorites/albums` | `server.ts` |
| `GET` | `/api/user/favorites` | `server.ts` |
| `GET` | `/api/user/following` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/user/library-playlist` | `server.ts` |
| `GET` | `/api/user/library/folders` | `lib/routes/registerUserLibraryRoutes.ts` |
| `GET` | `/api/user/library/following-artists` | `lib/routes/registerUserLibraryRoutes.ts` |
| `GET` | `/api/user/notification-preferences` | `lib/routes/registerPushRoutes.ts` |
| `GET` | `/api/user/photo/:userId/:file` | `server.ts` |
| `GET` | `/api/user/playback-progress` | `server.ts` |
| `GET` | `/api/user/preferences` | `server.ts` |
| `GET` | `/api/user/push/devices` | `lib/routes/registerPushRoutes.ts` |
| `GET` | `/api/user/push/public-key` | `lib/routes/registerPushRoutes.ts` |
| `GET` | `/api/user/recently-played` | `server.ts` |
| `GET` | `/api/user/stats` | `server.ts` |
| `GET` | `/api/user/username/check` | `server.ts` |
| `GET` | `/api/users/:userId` | `server.ts` |
| `GET` | `/api/users/:username/following` | `lib/routes/registerNamayehRoutes.ts` |
| `GET` | `/api/users/list` | `server.ts` |
| `PATCH` | `/api/user/username` | `server.ts` |
| `POST` | `/api/user/favorites/albums/toggle` | `server.ts` |
| `POST` | `/api/user/favorites/toggle` | `server.ts` |
| `POST` | `/api/user/listen-duration` | `server.ts` |
| `POST` | `/api/user/profile/banner` | `server.ts` |
| `POST` | `/api/user/profile` | `server.ts` |
| `POST` | `/api/user/push/devices/rotate` | `lib/routes/registerPushRoutes.ts` |
| `POST` | `/api/user/push/devices` | `lib/routes/registerPushRoutes.ts` |
| `POST` | `/api/user/push/subscribe` | `lib/routes/registerPushRoutes.ts` |
| `POST` | `/api/user/recently-played` | `server.ts` |
| `PUT` | `/api/user/library/folders` | `lib/routes/registerUserLibraryRoutes.ts` |
| `PUT` | `/api/user/notification-preferences` | `lib/routes/registerPushRoutes.ts` |
| `PUT` | `/api/user/playback-progress` | `server.ts` |
| `PUT` | `/api/user/preferences` | `server.ts` |

## Jam (Socket.IO)

Path: `/socket.io`. Prefer WebSocket transport. Supports session cookie or Bearer auth.
