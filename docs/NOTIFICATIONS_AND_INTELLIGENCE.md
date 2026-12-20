# Khime Notifications & Listening Intelligence (Backend-Only Extension)

This document describes the completed, backward-compatible backend APIs, data shapes, provider requirements, and external Flutter client integration requirements for Khime's:

1. **Cross-Platform Notification Platform** (In-App + Web/PWA Push + Android FCM HTTP v1 + iOS APNs-via-FCM)
2. **Listening Intelligence, User Interest Profiles, Recommendations & Segmentation**

> **Scope note:** This repository contains the Khime Node.js/Express backend and React Admin Panel only. The separate Flutter client repository is outside this scope and has NOT been modified or tested.

---

## 1. Environment Variables & External Provider Configuration

Add these optional variables in deployment environment (never commit secrets):

- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` — Web Push / PWA VAPID keys. If unset, the backend auto-generates and persists a pair in `app_documents` (`web_push_vapid`).
- `FCM_PROJECT_ID` — Firebase project ID used by FCM HTTP v1.
- `FCM_SERVICE_ACCOUNT_JSON` — Raw JSON string of the Firebase service account with `firebase.messaging` permission.
- **iOS (APNs)**: Sent via APNs-over-FCM using the `apns` block in FCM HTTP v1. Requires uploading an APNs Auth Key (`.p8`) in the Firebase Console for the iOS app.

### Delivery State Semantics (Important)
The backend explicitly distinguishes:
- `queued`
- `submitted`
- `accepted` (**provider HTTP 2xx only — NOT guaranteed device display**)
- `failed`
- `expired`
- `invalid_registration` (automatically deactivates the device token/subscription)
- `skipped_unconfigured` (e.g., when `FCM_SERVICE_ACCOUNT_JSON` is not configured)
- `skipped_opt_out` (user opted out of that category)
- `skipped_frequency_cap` (user daily push limit or quiet hours)

---

## 2. Notification APIs

### User Endpoints (authenticated)
| Method | Path | Notes |
| --- | --- | --- |
| `GET` | `/api/notifications` | Backward-compatible list; adds `body`, `createdAt`, `read`, `unreadCount`, filters by visibility/expiry/target. |
| `GET` | `/api/notifications/unread-count` | `{ unreadCount }` |
| `POST` | `/api/notifications/:id/read` | Marks notification read for authenticated user |
| `POST` | `/api/notifications/read-all` | Marks all notifications created so far as read |
| `POST` | `/api/notifications/:id/dismiss` | Hides notification for authenticated user |
| `GET` | `/api/user/push/public-key` | Existing VAPID public key endpoint (preserved) |
| `POST` | `/api/user/push/subscribe` | Existing Web Push subscribe (preserved + synced into `push_devices`) |
| `DELETE` | `/api/user/push/subscribe` | Existing Web Push unsubscribe (preserved + deactivates device) |
| `POST` | `/api/user/push/devices` | Register Android (`fcm`), iOS (`fcm`/`apns`), or Web/PWA (`webpush`) device tied to authenticated username |
| `GET` | `/api/user/push/devices` | Lists sanitized device metadata (never returns tokens/keys) |
| `POST` | `/api/user/push/devices/rotate` | Rotates push token or Web Push subscription |
| `DELETE` | `/api/user/push/devices/:deviceId` | Deactivates device on logout |
| `GET/PUT` | `/api/user/notification-preferences` | Marketing opt-out, category toggles, `maxPushesPerDay`, `quietHours` |

### Admin Endpoints (`adminAuthenticate`)
- `GET /api/admin/notifications` (preserved)
- `POST /api/admin/notifications` & `POST /api/admin/notifications/send` (unified orchestrator; supports `channels`, `target`, `segment`, `imageUrl`, `actionUrl`, `deepLink`, `scheduledAt`, `expiresAt`, `idempotencyKey`, `dryRun`)
- `PUT /api/admin/notifications/:id` / `DELETE /api/admin/notifications/:id`
- `POST /api/admin/notifications/:id/cancel` (cancels scheduled notifications)
- `POST /api/admin/notifications/:id/retry` (retries failed push deliveries)
- `POST /api/admin/notifications/:id/resend`
- `GET /api/admin/notifications/deliveries` (filterable by `notificationId`, `status`)
- `GET /api/admin/notifications/providers/status` (provider config + active devices per platform)
- `POST /api/admin/notifications/segments/estimate` (audience preview & exclusion breakdown)

---

## 3. Listening Intelligence & Recommendation APIs

- `POST /api/user/listen-duration` (preserved; accepts optional `eventId`, `eventType: 'heartbeat'|'play'|'complete'|'skip'`, `trackDurationSec`, `artist`; bounded clamp `<= 600s` per call + deduplication)
- `GET /api/suggestions/foryou` (preserved `{ date, type, playlist }` contract; adds `diversityApplied`, `explanations`, `confidence`, `sections` containing `dailyNawa`, `preferredArtists`, `recommendedCollections`, `similarContent`, `newRelevantContent`)
- `POST /api/suggestions/engagement` (`action: 'impression'|'play'|'complete'|'skip'|'dismiss'`)
- `GET /api/admin/analytics/intelligence/overview`
- `GET /api/admin/analytics/intelligence/users/:username` (explainable profile — WHY interested in each style/artist; no sensitive traits inferred)
- `POST /api/admin/analytics/intelligence/segments/preview`
- `POST /api/admin/analytics/intelligence/recalculate` (background recalculation, optional single `username`)

---

## 4. Database / App Document Additions (Additive Only)

- `UserRow` optional fields: `tasteProfile` (v2 fields added preserving `{ updatedAt, historyCount, genres, artists }`), `notificationPreferences`, `notificationState`, `recentListeningEventIds`, `lastListeningEventAt`.
- `app_documents` IDs: `push_devices`, `notification_deliveries`, `recommendation_metrics` (existing `push_subscriptions`, `web_push_vapid`, and `notifications` preserved).

---

## 5. Flutter Client Integration Requirements (Outside Repository Scope)

The separate Flutter client must implement:
1. Call `POST /api/user/push/devices` after login with `{ platform: 'android'|'ios', provider: 'fcm', token, deviceId, appVersion, osVersion }`.
2. Call `POST /api/user/push/devices/rotate` on FCM `onTokenRefresh`.
3. Call `DELETE /api/user/push/devices/:deviceId` on logout.
4. Handle `deepLink` / `actionUrl` / `relatedNawaId` / `relatedCollectionId` from notification `data` payloads.
5. On iOS, enable a Notification Service Extension for `mutable-content: 1` rich image rendering.
6. Optionally send `eventId`, `eventType` (`play`/`complete`/`skip`/`heartbeat`), and `trackDurationSec` to `POST /api/user/listen-duration`, and call `POST /api/suggestions/engagement` on recommendation impressions/interactions.
7. Optionally integrate `/api/notifications/unread-count`, `/:id/read`, `/read-all`, and `/api/user/notification-preferences`.

---

## 6. Operational Security, Privacy & Reliability Guarantees

- **Strict User & Session Isolation**:
  - Device registration/rotation/deactivation always binds strictly to the authenticated session username (ignoring any client-supplied `username`/`userId`).
  - Cross-user token reassignment never copies prior user device metadata (`deviceName`, `appVersion`, `osVersion`, `createdAt`).
  - `GET /api/notifications` and Socket.IO `notification:new` emit sanitized payloads (`sanitizeNotificationForUser`) stripping `target`, `createdBy`, `idempotencyKey`, `pushSummary`, and `metadata`.
  - Targeted Socket.IO notifications emit only to `user-playback:<username>` rooms; global announcements emit only a content-free `notifications:sync` ping so unauthenticated guests never receive notification content.
- **Provider Hardening**:
  - FCM config validates PEM private key headers (`-----BEGIN (RSA )?PRIVATE KEY-----`) before reporting `configured: true`.
  - Both FCM OAuth/HTTP v1 and Web Push apply `10s` timeouts, redact sensitive bearer tokens/keys from error logs, and classify `413` / `SENDER_ID_MISMATCH` / `THIRD_PARTY_AUTH_ERROR` as non-retryable.
  - `PUT /api/admin/notifications/:id` re-sanitizes `imageUrl`, `actionUrl`, and `deepLink` against `javascript:` / unsafe protocols.
- **Reliability & Recovery**:
  - `processDueScheduledNotifications` runs under a single-flight lock with per-notification in-flight tracking, and recovers orphaned `queued`/`sending` jobs older than 2 minutes across restarts.
  - `retryFailedNotificationDeliveries` skips expired/cancelled notifications and promotes `failed`/`partially_failed` back to `sent` when all failed deliveries succeed.
- **Listening Intelligence Integrity**:
  - Event timestamps are clamped to `[now - 30d, now + 5m]` to prevent forged future timestamps from distorting recency decay or `activeWithinDays`.
  - `getOrComputeProfile` automatically recomputes when `listeningHistory` length diverges from cached `historyCount`.
  - `POST /api/suggestions/engagement` enforces bounded string lengths and a `30 events/min` per-user rate limit.

