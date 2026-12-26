# راهنمای اشتراک‌گذاری یکپارچه خیمه — ترک‌ها و پلی‌لیست‌ها (Web · Android)

این مستند راهنمای فنی تیم اندروید برای استفاده از سیستم **اشتراک‌گذاری ساده، سریع و بدون رمزنگاری/کلید** در سراسر خیمه است. همهٔ لینک‌ها به‌صورت لینک کوتاه عمومی (`/s/<code>`) یا شناسهٔ ترک (`/s/<trackId>`) تولید می‌شوند و هیچ مسیر فایل `.mp3` در لینک‌ها افشا نمی‌شود.

```text
Base URL (Production): https://web.khime.app
Recommended Client Header: X-Khime-Client: android
Auth Header (فقط برای پلی‌لیست شخصی کاربر): Authorization: Bearer khm_...
```

> هیچ کلید یا رمزنگاری خاصی برای کارکرد این اندپوینت‌ها لازم نیست؛ ساخت و باز کردن لینک‌ها مستقیم با فراخوانی REST API انجام می‌شود.

---

## ۱. جدول اندپوینت‌ها

| عملیات | متد و مسیر | توضیح |
|---|---|---|
| ساخت لینک اشتراک (ترک یا پلی‌لیست) | `POST /api/share` | پشتیبانی از `track`, `playlist`, `album`, `artist`, `namayeh` |
| باز کردن هر لینک اشتراک | `GET /api/share/:ref` | دریافت جزئیات ترک **یا** پلی‌لیست + لیست کامل ترک‌ها |
| دریافت مستقیم یک ترک | `GET /api/share/track/:ref` | جزئیات ترک، متن نوحه، `streamUrl` و `coverUrl` |
| دریافت مستقیم یک پلی‌لیست | `GET /api/share/playlist/:ref` | مشخصات پلی‌لیست + آرایهٔ کامل `tracks` |
| استریم صوت (بدون مسیر `.mp3`) | `GET /api/share/stream/:ref` | پشتیبانی از `Range` (HTTP 206) برای ExoPlayer / Media3 |
| دریافت کاور ترک | `GET /api/share/cover/:ref` | دریافت تصویر کاور بر اساس `trackId` یا `shareCode` |
| لینک مرورگر / JSON مستقیم | `GET /s/:ref` | در مرورگر صفحهٔ وب را باز می‌کند؛ با `?format=json` خروجی JSON می‌دهد |

---

## ۲. اشتراک‌گذاری و باز کردن یک **ترک (Track)**

### الف) ساخت لینک برای ترک (`POST /api/share`)

```http
POST https://web.khime.app/api/share
Content-Type: application/json
X-Khime-Client: android
```

```json
{
  "kind": "track",
  "trackId": "trk_9f4b2c1a-7e31-4d8a-92a1-5c8e0f123456",
  "platform": "android",
  "autoplay": true
}
```

> اگر به هر دلیل فقط `slug` در اختیار بود، به‌جای `trackId` می‌توانید `slug` یا `ref` را بفرستید.

#### پاسخ موفق (`200 OK`)

```json
{
  "success": true,
  "code": "K7M4P9X2",
  "shareCode": "K7M4P9X2",
  "kind": "track",
  "trackId": "trk_9f4b2c1a-7e31-4d8a-92a1-5c8e0f123456",
  "slug": "mahmud-karimi-salam-bar-hossein",
  "shareUrl": "https://web.khime.app/s/K7M4P9X2?autoplay=1",
  "trackIdUrl": "https://web.khime.app/s/trk_9f4b2c1a-7e31-4d8a-92a1-5c8e0f123456?autoplay=1",
  "canonicalUrl": "https://web.khime.app/track/mahmud-karimi-salam-bar-hossein?autoplay=1",
  "appDeepLink": "khime://share/K7M4P9X2?autoplay=1",
  "entityDeepLink": "khime://track/trk_9f4b2c1a-7e31-4d8a-92a1-5c8e0f123456?autoplay=1",
  "streamUrl": "https://web.khime.app/api/share/stream/trk_9f4b2c1a-7e31-4d8a-92a1-5c8e0f123456",
  "coverUrl": "https://web.khime.app/api/share/cover/trk_9f4b2c1a-7e31-4d8a-92a1-5c8e0f123456",
  "shareText": "سلام بر حسین · محمود کریمی\nشنیدن در خیمه:\nhttps://web.khime.app/s/K7M4P9X2?autoplay=1",
  "preview": {
    "title": "سلام بر حسین",
    "subtitle": "محمود کریمی",
    "duration": 312,
    "hasCover": true,
    "coverUrl": "https://web.khime.app/api/share/cover/trk_9f4b2c1a-7e31-4d8a-92a1-5c8e0f123456"
  }
}
```

### ب) باز کردن ترک در اپلیکیشن (`GET /api/share/:ref`)

با استخراج `K7M4P9X2` یا `trk_...` از لینک ورودی:

```http
GET https://web.khime.app/api/share/K7M4P9X2
X-Khime-Client: android
```

```json
{
  "success": true,
  "kind": "track",
  "code": "K7M4P9X2",
  "shareCode": "K7M4P9X2",
  "trackId": "trk_9f4b2c1a-7e31-4d8a-92a1-5c8e0f123456",
  "track": {
    "trackId": "trk_9f4b2c1a-7e31-4d8a-92a1-5c8e0f123456",
    "name": "سلام بر حسین",
    "title": "سلام بر حسین",
    "artist": "محمود کریمی",
    "album": "محرم ۱۴۰۳",
    "duration": 312,
    "hasCover": true,
    "slug": "mahmud-karimi-salam-bar-hossein",
    "streamUrl": "https://web.khime.app/api/share/stream/trk_9f4b2c1a-7e31-4d8a-92a1-5c8e0f123456",
    "coverUrl": "https://web.khime.app/api/share/cover/trk_9f4b2c1a-7e31-4d8a-92a1-5c8e0f123456"
  },
  "relatedTracks": [],
  "lyricsText": "..."
}
```

---

## ۳. اشتراک‌گذاری و باز کردن یک **پلی‌لیست (Playlist / Album)**

این اندپوینت از **همهٔ انواع پلی‌لیست‌های خیمه** پشتیبانی می‌کند:
1. **پلی‌لیست‌های عمومی (پوشه‌های سایت):** `owner: "public"` و `id: "Moharam"` (یا `"Playlists/Moharam"`)
2. **پلی‌لیست‌های پیشنهادی/روزانه پنل ادمین:** `owner: "khime-daily"` و `id: "<curatorId یا daily:...>"`
3. **پلی‌لیست آخرین منتشرشده‌ها:** `owner: "khime-system"` و `id: "latest-new-uploads"`
4. **آلبوم‌های عمومی:** `owner: "public-album"`, `scope: "album"`, `id: "<نام آلبوم>"`
5. **پلی‌لیست‌های شخصی کاربر:** `owner: "<username>"`, `scope: "user"`, `id: "<playlistId>"` (اگر پلی‌لیست خصوصی کاربر باشد، با فرستادن `Authorization: Bearer khm_...` مالک، لینک اشتراک ساخته می‌شود و دوستِ دریافت‌کننده هم بدون مشکل می‌تواند لینک `/s/<code>` را باز کند).

### الف) ساخت لینک اشتراک برای پلی‌لیست (`POST /api/share`)

```http
POST https://web.khime.app/api/share
Content-Type: application/json
X-Khime-Client: android
```

```json
{
  "kind": "playlist",
  "owner": "public",
  "id": "Moharam",
  "name": "محرم",
  "scope": "public",
  "platform": "android"
}
```

#### پاسخ موفق (`200 OK`)

```json
{
  "success": true,
  "code": "P8W3N6R4",
  "shareCode": "P8W3N6R4",
  "kind": "playlist",
  "shareUrl": "https://web.khime.app/s/P8W3N6R4",
  "canonicalUrl": "https://web.khime.app/playlist/public/Moharam",
  "appDeepLink": "khime://share/P8W3N6R4",
  "entityDeepLink": "khime://playlist/public/Moharam",
  "coverUrl": "https://web.khime.app/api/playlist/cover/public/Moharam",
  "shareText": "پلی‌لیست «محرم» در خیمه:\nhttps://web.khime.app/s/P8W3N6R4",
  "preview": {
    "title": "محرم",
    "subtitle": "پلی‌لیست",
    "coverUrl": "https://web.khime.app/api/playlist/cover/public/Moharam"
  }
}
```

### ب) باز کردن پلی‌لیست و دریافت لیست ترک‌ها (`GET /api/share/:ref` یا `GET /api/share/playlist/:ref`)

```http
GET https://web.khime.app/api/share/P8W3N6R4
X-Khime-Client: android
```

#### پاسخ موفق (`200 OK`) — شامل کل اطلاعات پلی‌لیست و همهٔ ترک‌ها

```json
{
  "success": true,
  "kind": "playlist",
  "code": "P8W3N6R4",
  "shareCode": "P8W3N6R4",
  "scope": "public",
  "owner": "public",
  "playlistId": "Moharam",
  "name": "محرم",
  "coverUrl": "https://web.khime.app/api/playlist/cover/public/Moharam",
  "trackCount": 18,
  "playlist": {
    "id": "Moharam",
    "name": "محرم",
    "owner": "public",
    "scope": "public",
    "cover": "https://web.khime.app/api/playlist/cover/public/Moharam",
    "isPublic": true,
    "trackCount": 18,
    "tracks": [
      {
        "trackId": "trk_9f4b2c1a-7e31-4d8a-92a1-5c8e0f123456",
        "name": "سلام بر حسین",
        "title": "سلام بر حسین",
        "artist": "محمود کریمی",
        "duration": 312,
        "hasCover": true,
        "slug": "mahmud-karimi-salam-bar-hossein",
        "streamUrl": "https://web.khime.app/api/share/stream/trk_9f4b2c1a-7e31-4d8a-92a1-5c8e0f123456",
        "coverUrl": "https://web.khime.app/api/share/cover/trk_9f4b2c1a-7e31-4d8a-92a1-5c8e0f123456"
      }
    ]
  },
  "tracks": [ ... ],
  "links": { ... },
  "shareText": "..."
}
```

> همچنین مسیرهای `/api/playlists/tracks`، `/api/albums/tracks` و `/api/users/:userId/playlists/:playlistId` نیز به‌طور خودکار `trackId` و `slug` را روی هر ترک برمی‌گردانند تا هنگام زدن دکمهٔ اشتراک روی هر ترک داخل پلی‌لیست، `trackId` از قبل موجود باشد.

---

## ۴. کد آمادهٔ Kotlin (Retrofit + Share + باز کردن ترک و پلی‌لیست)

```kotlin
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path

data class CreateShareRequest(
    val kind: String, // "track" | "playlist" | "album" | "artist" | "namayeh"
    val trackId: String? = null,
    val id: String? = null,       // playlist id / curatorId / folder name
    val name: String? = null,     // playlist or album name
    val owner: String? = null,    // "public" | "public-album" | "khime-daily" | "khime-system" | username
    val scope: String? = null,    // "public" | "album" | "user"
    val album: String? = null,
    val username: String? = null,
    val namayehId: String? = null,
    val platform: String = "android",
    val autoplay: Boolean = true
)

data class CreateShareResponse(
    val success: Boolean,
    val code: String,
    val shareCode: String,
    val kind: String,
    val trackId: String? = null,
    val shareUrl: String,
    val canonicalUrl: String,
    val appDeepLink: String,
    val streamUrl: String? = null,
    val coverUrl: String? = null,
    val shareText: String
)

data class SharedTrackDto(
    val trackId: String? = null,
    val name: String,
    val title: String? = null,
    val artist: String? = null,
    val album: String? = null,
    val duration: Double? = null,
    val hasCover: Boolean? = null,
    val slug: String? = null,
    val streamUrl: String? = null,
    val coverUrl: String? = null
)

data class SharedPlaylistDto(
    val id: String,
    val name: String,
    val owner: String,
    val scope: String,
    val cover: String? = null,
    val trackCount: Int = 0,
    val tracks: List<SharedTrackDto> = emptyList()
)

data class ResolveShareResponse(
    val success: Boolean,
    val kind: String, // "track" | "playlist" | "album" | "artist" | "namayeh"
    val code: String,
    val shareCode: String,
    val trackId: String? = null,
    val track: SharedTrackDto? = null,
    val playlist: SharedPlaylistDto? = null,
    val tracks: List<SharedTrackDto>? = null,
    val lyricsText: String? = null,
    val relatedTracks: List<SharedTrackDto>? = null,
    val shareText: String
)

interface KhimeShareApi {
    @POST("api/share")
    suspend fun createShare(@Body body: CreateShareRequest): CreateShareResponse

    @GET("api/share/{ref}")
    suspend fun resolveShare(@Path("ref") ref: String): ResolveShareResponse
}
```

### نمونه فراخوانی در اندروید (اشتراک ترک و پلی‌لیست)

```kotlin
// ۱. اشتراک‌گذاری یک ترک
suspend fun shareTrack(context: Context, api: KhimeShareApi, trackId: String, title: String) {
    val res = api.createShare(CreateShareRequest(kind = "track", trackId = trackId, autoplay = true))
    val intent = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, title)
        putExtra(Intent.EXTRA_TEXT, res.shareText)
    }
    context.startActivity(Intent.createChooser(intent, "اشتراک‌گذاری نوا"))
}

// ۲. اشتراک‌گذاری یک پلی‌لیست
suspend fun sharePlaylist(
    context: Context,
    api: KhimeShareApi,
    owner: String,
    playlistId: String,
    playlistName: String,
    scope: String = "public"
) {
    val res = api.createShare(
        CreateShareRequest(
            kind = "playlist",
            owner = owner,
            id = playlistId,
            name = playlistName,
            scope = scope,
            autoplay = false
        )
    )
    val intent = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, playlistName)
        putExtra(Intent.EXTRA_TEXT, res.shareText)
    }
    context.startActivity(Intent.createChooser(intent, "اشتراک‌گذاری پلی‌لیست"))
}

// ۳. باز کردن لینک دریافت‌شده در اپلیکیشن
suspend fun handleIncomingShareRef(api: KhimeShareApi, ref: String, autoplay: Boolean) {
    val data = api.resolveShare(ref)
    when (data.kind) {
        "track" -> {
            val track = data.track ?: return
            // پخش مستقیم از track.streamUrl در ExoPlayer/Media3 و نمایش کاور track.coverUrl
        }
        "playlist", "album" -> {
            val playlist = data.playlist ?: return
            val items = data.tracks ?: playlist.tracks
            // باز کردن صفحه پلی‌لیست با playlist.name، playlist.cover و لیست items
            // اگر autoplay == true بود، items.firstOrNull()?.streamUrl را پخش کنید
        }
    }
}
```

---

## ۵. تنظیم لینک در اپلیکیشن و فایل‌های `.well-known` (Android & iOS)

برای اینکه با کلیک روی لینک `https://web.khime.app/s/...` سیستم‌عامل لینک را مستقیم داخل اپ خیمه باز کند:

1. **اندروید (`GET /.well-known/assetlinks.json`)** — کد `200 OK`، بدون ریدایرکت، `Content-Type: application/json`:
   - `package_name`: `com.khime.app`
   - `sha256_cert_fingerprints`: از **پنل ادمین ← تنظیمات سیستم ← لینک‌های مستقیم اپلیکیشن** قابل تنظیم و به‌روزرسانی لحظه‌ای است.
2. **iOS (`GET /.well-known/apple-app-site-association`)** — بدون پسوند `.json`، کد `200 OK`:
   - `appIDs`: `["7YM2XL68J7.com.khime.app"]`
   - `components`: `/s/*`, `/track/*`, `/playlist/*`, `/album/*`, `/artist/*`

```xml
<intent-filter android:autoVerify="true">
    <action android:name="android.intent.action.VIEW" />
    <category android:name="android.intent.category.DEFAULT" />
    <category android:name="android.intent.category.BROWSABLE" />
    <data android:scheme="https" android:host="web.khime.app" android:pathPrefix="/s/" />
    <data android:scheme="https" android:host="web.khime.app" android:pathPrefix="/track/" />
    <data android:scheme="https" android:host="web.khime.app" android:pathPrefix="/playlist/" />
    <data android:scheme="https" android:host="web.khime.app" android:pathPrefix="/album/" />
    <data android:scheme="https" android:host="web.khime.app" android:pathPrefix="/artist/" />
</intent-filter>

<intent-filter>
    <action android:name="android.intent.action.VIEW" />
    <category android:name="android.intent.category.DEFAULT" />
    <category android:name="android.intent.category.BROWSABLE" />
    <data android:scheme="khime" android:host="share" />
    <data android:scheme="khime" android:host="track" />
    <data android:scheme="khime" android:host="playlist" />
    <data android:scheme="khime" android:host="album" />
</intent-filter>
```

---

## ۶. کدهای پاسخ خطا

| کد HTTP | `error.code` | توضیح |
|---|---|---|
| `400` | `bad_request` | ورودی ناقص یا نامعتبر |
| `403` | `forbidden` | تلاش برای ساخت لینک روی پلی‌لیست خصوصی کاربر دیگر |
| `404` | `not_found` | ترک، پلی‌لیست یا کد اشتراک یافت نشد |
| `429` | `rate_limited` | بیش از ۶۰ درخواست ساخت لینک در دقیقه از یک IP |
