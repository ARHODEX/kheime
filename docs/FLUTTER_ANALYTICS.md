# Flutter — Campaign Analytics Integration

راهنمای اتصال اپ Flutter (iOS / Android) به آمار کمپین خیمه تا پخش، دستگاه، حضور زنده و رتبه‌بندی شنوندگان در پنل ادمین درست پر شود.

## چرا مهم است؟

بدون این موارد، آمار موبایل یا در ستون **نامشخص** می‌افتد یا لایو «در حال پخش» خالی می‌ماند:

| قابلیت | بدون پیاده‌سازی | با پیاده‌سازی |
|--------|------------------|---------------|
| تفکیک وب / iOS / اندروید | `unknown` | `ios` / `android` |
| آنلاین / در حال پخش | تقریبی یا صفر | heartbeat هر ~۲ دقیقه |
| ساعت شنیدن کاربر | ناقص | `/api/music/duration` |
| پخش‌های کاتالوگ + DAU | ناقص | `/api/music/play` (+ اختیاری batch) |

## ۱) هدر اجباری روی همهٔ درخواست‌ها

روی **تمام** `http`/`dio` callها (به‌خصوص play / duration / heartbeat / likes / namayeh):

```http
Authorization: Bearer <accessToken>
Content-Type: application/json
X-Khime-Client: ios
```

یا:

```http
X-Khime-Client: android
```

مقادیر مجاز: `ios` | `android` | `web`

بدون این هدر، سرور از User-Agent حدس می‌زند؛ روی Flutter اغلب به `unknown` یا اشتباه می‌رسد.

### Dio interceptor (نمونه)

```dart
class KhimeClientInterceptor extends Interceptor {
  KhimeClientInterceptor(this.accessToken, {required this.platform}); // 'ios' | 'android'

  final String? accessToken;
  final String platform;

  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    options.headers['X-Khime-Client'] = platform;
    options.headers['X-API-Version'] ??= '1';
    if (accessToken != null && accessToken!.isNotEmpty) {
      options.headers['Authorization'] = 'Bearer $accessToken';
    }
    handler.next(options);
  }
}
```

`platform`: از `Platform.isIOS ? 'ios' : 'android'`.

## ۲) ثبت پخش — `POST /api/music/play`

وقتی ترک واقعاً شروع به پخش شد (نه فقط UI tap):

```http
POST /api/music/play
Authorization: Bearer …
X-Khime-Client: ios
Content-Type: application/json

{
  "songId": "Sample/ya-hossein.mp3",
  "songName": "یا حسین",
  "artist": "مداح نمونه",
  "coverUrl": null,
  "device": "ios"
}
```

- `songId` **باید** همان `path` ترک در کاتالوگ باشد (نه id داخلی اپ).
- `device` اختیاری است اگر هدر `X-Khime-Client` ست باشد؛ برای اطمینان بفرستید.
- پاسخ: `{ "success": true, "device": "ios" }`
- ضدتقلب کاتالوگ: برای هر کاربر+ترک حدود هر ۴ ساعت یک بار playCount کاتالوگ زیاد می‌شود؛ تاریخچهٔ شخصی کاربر همیشه آپدیت می‌شود.

### آفلاین / batch

```http
POST /api/music/play/batch
```

```json
{
  "plays": [
    {
      "songId": "path/to/track.mp3",
      "songName": "عنوان",
      "artist": "آرتیست",
      "playCount": 3,
      "durationSec": 420
    }
  ],
  "device": "android"
}
```

حداکثر حدود ۱۰۰۰ آیتم؛ سرور بر اساس `songId` aggregate می‌کند.

## ۳) مدت گوش دادن — `POST /api/music/duration`

هر ۱۵–۳۰ ثانیه حین پخش، و حتماً هنگام pause / seek / dispose / app background:

```http
POST /api/music/duration
Authorization: Bearer …
X-Khime-Client: android

{
  "songId": "Sample/ya-hossein.mp3",
  "duration": 18
}
```

- `duration` = ثانیه‌های **جدید** از آخرین flush (نه cumulative کل ترک).
- این مقدار به `listeningHistory.totalDuration`، `listeningStats.daily`، و سری `listenSeconds` کمپین می‌رود.
- بدون این endpoint، کارت‌های «بیشترین زمان گوش دادن» و ساعت شنیدن کمپین ضعیف می‌مانند.

### الگوی پیشنهادی Flutter

```dart
int _lastEmittedSec = 0;

Future<void> flushListenDuration(String songPath, Duration position) async {
  final current = position.inSeconds;
  final delta = current - _lastEmittedSec;
  if (delta <= 0 || delta > 3600) return;
  _lastEmittedSec = current;
  await dio.post('/api/music/duration', data: {
    'songId': songPath,
    'duration': delta,
  });
}

void onTrackChanged() => _lastEmittedSec = 0;
```

## ۴) حضور زنده — `POST /api/analytics/heartbeat`

هر **۲ دقیقه** وقتی کاربر لاگین است؛ و بلافاصله وقتی play/pause عوض شد:

```http
POST /api/analytics/heartbeat
Authorization: Bearer …
X-Khime-Client: ios

{
  "device": "ios",
  "isPlaying": true,
  "trackPath": "Sample/ya-hossein.mp3",
  "trackTitle": "یا حسین",
  "trackArtist": "مداح نمونه",
  "progress": 42.5
}
```

| فیلد | معنی |
|------|------|
| `isPlaying` | `true` → در لیست «در حال پخش» ادمین |
| `trackPath` / `trackTitle` / `trackArtist` | نمایش ترک فعلی |
| `progress` | ثانیهٔ فعلی (اختیاری) |

پنجرهٔ آنلاین ادمین پیش‌فرض **۵ دقیقه** است — اگر heartbeat نیاید، کاربر از لایو حذف می‌شود.

پاسخ: `{ "ok": true, "device": "ios" }`

### Timer نمونه

```dart
Timer.periodic(const Duration(minutes: 2), (_) => sendHeartbeat());

Future<void> sendHeartbeat() async {
  await dio.post('/api/analytics/heartbeat', data: {
    'device': platform, // ios | android
    'isPlaying': audioHandler.playing,
    'trackPath': current?.path,
    'trackTitle': current?.title,
    'trackArtist': current?.artist,
    'progress': audioHandler.position.inSeconds.toDouble(),
  });
}
```

## ۵) چک‌لیست QA قبل از ریلیز موبایل

1. هدر `X-Khime-Client` روی play / duration / heartbeat ست است.
2. یک پخش واقعی → در ادمین **آنالیز**، پخش همان دستگاه زیاد می‌شود.
3. چند ده ثانیه گوش دادن → «ساعت شنیدن» / رتبه‌بندی زمان حرکت می‌کند.
4. با `isPlaying: true` heartbeat → کارت «حضور زنده → در حال پخش» نام کاربر را نشان می‌دهد.
5. بستن اپ / قطع اینترنت → بعد از ۵ دقیقه از لایو حذف می‌شود.
6. بدون توکن → `401`؛ توکن را از OTP (`accessToken`) بگیرید — جزئیات: `docs/mobile-api-reference.md` و `docs/auth-otp-database-flow.md`.

## ۶) APIهای فقط ادمین (برای اپ کاربر لازم نیست)

این‌ها برای پنل وب ادمین‌اند؛ اپ کاربر صدا نزند:

- `GET /api/admin/analytics/overview`
- `GET /api/admin/analytics/series`
- `GET /api/admin/analytics/leaderboard`
- `GET /api/admin/analytics/active-now`
- `GET /api/admin/users/leaderboard`

## ۷) ارتباط با Manager

آمار آرتیست در `/api/manager/analytics` از همان `playsByDevice` کاتالوگ می‌خواند. اگر اپ هدر دستگاه نفرستد، سهم موبایل آرتیست هم `unknown` می‌شود.

---

**Base URL پرود:** طبق `docs/mobile-api-reference.md`  
**بدون اسلش آخر** روی pathها.
