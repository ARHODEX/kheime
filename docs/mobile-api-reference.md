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

## اشتراک‌گذاری یکپارچه (Share & Deep Links)

اندپوینت یکپارچه برای وب، اندروید و iOS بدون افشای مسیر فایل `.mp3`:

- ساخت لینک اشتراک‌گذاری: `POST /api/share`
- بازیابی لینک یا `trackId`: `GET /api/share/:ref` و `GET /api/share/track/:ref`
- پخش و کاور امن بر اساس `trackId` / `shareCode`: `GET /api/share/stream/:ref` و `GET /api/share/cover/:ref`
- تایید Android App Links: `GET /.well-known/assetlinks.json` (`com.khime.app`)
- تایید iOS Universal Links: `GET /.well-known/apple-app-site-association` (`7YM2XL68J7.com.khime.app`)

مستندات کامل پیاده‌سازی اندروید (Kotlin / Retrofit / App Links / ExoPlayer): **[ANDROID_SHARE_INTEGRATION.md](ANDROID_SHARE_INTEGRATION.md)**

## متن نوحه و لیریکس همگام با زمان (Time-Synced Lyrics)

پشتیبانی کامل از متن ساده (`plain`) و لیریکس زمان‌بندی‌شده (`synced` / LRC) — بدون نیاز به مسیر `.mp3`:

- **فهرست نواهای دارای متن تایم‌دار (صفحه‌بندی‌شده برای تب و بخش تایم‌دار موبایل):**
  - `GET /api/lyrics/synced-tracks?limit=30&offset=0&q=&artist=&genre=&includePlain=0`
  - خروجی: `{ success, total, syncedCount, offset, limit, hasMore, tracks }` (بدون افشای مسیر `.mp3`؛ شامل `trackId`, `slug`, `coverUrl`, `streamUrl`, `lyricsKind`, `isSynced`, `lyricsUrl`, `coupletsUrl`, `quoteCardUrl`)
- **اندپوینت پیشنهادی موبایل (با `trackId`، `shareCode`، `slug` یا `mediaAssetId`):**
  - `GET /api/lyrics/track/:ref`
  - مثال: `GET https://web.khime.app/api/lyrics/track/trk_9f4b2c1a-7e31-4d8a-92a1-5c8e0f123456`
- **اندپوینت جایگزین با Query Parameter (سازگار با `trackId`، `ref`، `slug` یا `path`):**
  - `GET /api/lyrics?trackId=trk_...` (یا `?path=...`)
  - `GET /api/lyrics/by-path?trackId=trk_...&name=...` (اگر نباشد ۴۰۴ می‌دهد)
- همچنین `GET /api/share/track/:ref` و `GET /api/share/:ref` نیز فیلدهای `lyricsKind`, `isSyncedLyrics`, `syncedLines`, `lyricsLines`, `rawLrc`, `lyricsText` را همزمان برمی‌گردانند.

## کارت استوری شعر (Lyric Quote Story Card)

برای انتخاب بیت/مقطع شعر و رندر مستقیم کارت استوری تایپوگرافی شعر با فونت وزیرمتن:

- **دریافت ابیات قابل انتخاب + قالب لینک‌ها:** `GET /api/share/couplets/:ref`
  - شامل `hasLyrics`, `isSynced`, `coupletCount` و آرایه `couplets: [{ index, lines, text, time?, timeMs? }]`
- **رندر مستقیم کارت استوری شعر (PNG):**
  - `GET /api/share/story/:ref.png?style=quote&format=story&theme=emerald&lyric=1&couplet=0`
  - پارامترهای پشتیبانی‌شده:
    - `style`: `cover` (پیش‌فرض؛ کاورمحور) یا `quote` (کارت شعر تایپوگرافی با کاور کوچک بالای کارت)
    - `format`: `story` (9:16) | `square` (1:1) | `landscape` (16:9)
    - `theme`: `emerald` | `obsidian` | `gold` | `pearl`
    - `couplet`: شماره اندیس بیت از آرایه `couplets` (یا ارسال `lyricText` تا ۴ خط)
    - `qr`: `1` (پیش‌فرض) یا `0`

### ساختار پاسخ `GET /api/lyrics/track/:ref`

```json
{
  "success": true,
  "trackId": "trk_9f4b2c1a-7e31-4d8a-92a1-5c8e0f123456",
  "slug": "mahdi-rasouli-azaye-hazrate-zeinab-1a2b3c",
  "title": "عزای حضرت زینب",
  "artist": "مهدی رسولی",
  "hasLyrics": true,
  "kind": "synced",
  "isSynced": true,
  "synced": true,
  "source": "lrclib",
  "text": "خط اول شعر\nخط دوم شعر",
  "rawLrc": "[00:12.34] خط اول شعر\n[00:18.90] خط دوم شعر",
  "syncedLines": [
    { "time": 12.34, "timeMs": 12340, "text": "خط اول شعر" },
    { "time": 18.9, "timeMs": 18900, "text": "خط دوم شعر" }
  ],
  "lines": [
    { "time": 12.34, "timeMs": 12340, "text": "خط اول شعر" },
    { "time": 18.9, "timeMs": 18900, "text": "خط دوم شعر" }
  ],
  "lrclibId": 123456,
  "updatedAt": 1735488000000
}
```

- `time`: زمان شروع خط به **ثانیه** (`double`، مناسب Web/AVPlayer)
- `timeMs`: زمان شروع خط به **میلی‌ثانیه** (`int`، مناسب ExoPlayer / JustAudio)
- `rawLrc`: متن استاندارد فرمت LRC (`[mm:ss.xx] ...`)
- اگر فقط متن ساده موجود باشد: `kind: "plain"`, `isSynced: false`, `syncedLines: null`, `lines: []`, `rawLrc: null` و متن در `text`.
- اگر ترک هیچ متنی نداشته باشد: HTTP `200` با `hasLyrics: false`, `isSynced: false`, `text: ""`, `lines: []`.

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
