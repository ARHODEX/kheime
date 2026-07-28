# Khime Mobile API

مرجع کلاینت موبایل برای REST و Socket.IO.

## Base

| | |
|---|---|
| Production | `https://web.khime.app` |
| Health | `GET /api/health` |
| Swagger | `/api/docs` |
| OpenAPI | `/api/docs/openapi.yaml` |
| API version header | `X-API-Version: 1` (server sends — do not require on requests) |

**307 روی API:** اگر `POST /api/...` با Status 307 برمی‌گردد، در پنل ArvanCloud برای مسیر `/api/*` چالش CDN را bypass کنید. جزئیات: `docs/CLOUD_CDN_API.md`

**URL:** همیشه **بدون اسلش آخر** — `/api/auth/send-otp` نه `/api/auth/send-otp/`

## Auth — Bearer token (OTP)

پس از OTP، سرور `accessToken` برمی‌گرداند (`khm_...`). روی همه درخواست‌های محافظت‌شده:

```http
Authorization: Bearer khm_...
```

```http
POST /api/auth/send-otp     { "mobile": "09xxxxxxxxx" }
POST /api/auth/verify-otp   { "mobile", "code" }        → accessToken (existing user)
POST /api/auth/register-otp { "mobile", "displayName" }  → accessToken (new user)
GET  /api/auth/session       → { authenticated, user?, accessToken? }
GET  /api/auth/me            → { user }   (Bearer required)
POST /api/auth/logout        (Bearer or cookie)
```

**هدرهای لازم:** فقط `Content-Type: application/json` برای POST با body.
**هدرهای اضافی لازم نیست** — `X-API-Version` یا هدر سفارشی دیگر نفرستید.

```js
fetch('/api/auth/me', {
  headers: { Authorization: `Bearer ${accessToken}` },
})
```

خطای استاندارد:

```json
{ "error": { "code": "unauthorized", "message": "..." } }
```

## Jam (هم‌پخش زنده)

Socket.IO روی `/socket.io` — handshake: `auth: { token: accessToken }` یا کوکی نشست.

رویدادها: `jam:create`, `jam:join`, `jam:session`, `jam:state_sync`, `playback:revoked`, …

## فهرست کامل endpointها

از `docs/API_REFERENCE.md` یا Swagger:

```bash
npm run openapi
```

## Namayeh · Artists · Catalog

همان مسیرهای `/api/namayeh/*`, `/api/artists/*`, `/api/browse/*`, `/api/suggestions/*` — جزئیات در OpenAPI.

## آمار کمپین (اجباری برای iOS/Android)

برای تفکیک دستگاه، لایو «در حال پخش»، و رتبه‌بندی زمان گوش دادن:

1. روی همهٔ درخواست‌ها: `X-Khime-Client: ios` یا `android`
2. `POST /api/music/play` هنگام شروع پخش
3. `POST /api/music/duration` برای ثانیه‌های شنیده‌شده
4. `POST /api/analytics/heartbeat` هر ~۲ دقیقه با `isPlaying`

جزئیات و نمونهٔ Dio: **[FLUTTER_ANALYTICS.md](FLUTTER_ANALYTICS.md)**

## Storage (مدیریت فایل)

مسیرهای `/api/list`, `/api/upload`, `/api/file-manager/*` — فقط در فرایند storage-enabled.

---

Legacy Montibox/Montify naming removed. See `lib/api/` for shared HTTP helpers.
