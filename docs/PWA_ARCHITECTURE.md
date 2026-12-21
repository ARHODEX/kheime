# معماری و سخت‌سازی PWA خیمه (Khime)

این سند معماری، سیاست‌های کش، چرخه حیات سرویس‌ورکر (Service Worker)، تجربه آفلاین، پوش نوتیفیکیشن، بهینه‌سازی کارایی و الزامات تست PWA خیمه را مستند می‌کند.

---

## ۱. نمای کلی معماری

خیمه از `vite-plugin-pwa` (Workbox `generateSW`) برای تولید سرویس‌ورکر یکپارچه در `dist/sw.js` به همراه اسکریپت پوش نوتیفیکیشن و کنترل آپدیت در `public/push-sw.js` استفاده می‌کند.

| مؤلفه | مسیر فایل | نقش |
|---|---|---|
| تنظیمات PWA و کش | `vite.config.ts` | مانیفست، Precache، سیاست‌های Runtime Cache و `navigateFallbackDenylist` |
| افزونه Push و SW | `public/push-sw.js` | هندلرهای `push`، `notificationclick`، `pushsubscriptionchange` و `SKIP_WAITING` |
| متاتگ‌های HTML | `index.html` | `viewport-fit=cover`، `theme-color`، `apple-touch-icon` و `preconnect` فونت |
| ریشه SPA و Lazy Routes | `src/App.tsx` | Lazy-load پنل‌های ثانویه، ErrorBoundary خطای چانک و بارگذاری سریع در حالت آفلاین |
| اعلان آفلاین | `src/components/ui/OfflineIndicator.tsx` | تشخیص حالت آفلاین، خطای سرور، دکمه تلاش مجدد و اعلان اتصال مجدد |
| اعلان به‌روزرسانی | `src/components/ui/PwaUpdatePrompt.tsx` | تشخیص نسخه جدید با `useRegisterSW`، محافظت از پخش صوت، جلوگیری از حلقه ریلود |
| شیت نصب PWA | `src/components/ui/PwaInstallSheet.tsx` | هندل کردن `beforeinstallprompt`، `appinstalled` و راهنمای iOS Add to Home Screen |
| اشتراک پوش و خروج | `src/lib/pushAlerts.ts`، `src/lib/cacheReset.ts` | ثبت/حذف امن اشتراک پوش و پاک‌سازی کش‌های Runtime هنگام خروج |
| هدرهای سرور | `server.ts` | هدرهای `no-cache` روی `sw.js`/`push-sw.js`/`index.html` و پشتیبانی Range `206` روی رسانه |

---

## ۲. مانیفست و آیکون‌ها

- **فایل خروجی:** `/manifest.webmanifest` با هدر `Content-Type: application/manifest+json; charset=utf-8`
- **تنظیمات کلیدی:**
  - `id: '/'`، `start_url: '/?source=pwa'`، `scope: '/'`
  - `display: 'standalone'` و `display_override: ['standalone', 'minimal-ui']`
  - `theme_color: '#0b0f0f'`، `background_color: '#0b0f0f'`
  - `dir: 'rtl'`، `lang: 'fa'`، `orientation: 'portrait'`
  - `prefer_related_applications: false`، `categories: ['music', 'entertainment']`
  - **Shortcuts:** `/explore` (کاوش)، `/search` (جستجو)، `/favorites` (علاقه‌مندی‌ها)
- **آیکون‌های واقعی PNG (ساخته‌شده از آیکون برند خیمه بدون تغییر هویت بصری):**
  - `public/pwa-192.png` — `192×192` (`purpose: "any"`)
  - `public/pwa-512.png` — `512×512` (`purpose: "any"`)
  - `public/pwa-maskable-192.png` — `192×192` (`purpose: "maskable"`، پس‌زمینه همرنگ یکدست و حاشیه امن)
  - `public/pwa-maskable-512.png` — `512×512` (`purpose: "maskable"`، پس‌زمینه همرنگ یکدست و حاشیه امن)
  - `public/apple-touch-icon.png` — `180×180` بدون شفافیت (`hasAlpha: false`) برای iOS Safari Add to Home Screen

---

## ۳. ماتریس کش و حفاظت از مسیرهای حساس

### قبل از سخت‌سازی در برابر وضعیت فعلی

| دسته درخواست | قبل از سخت‌سازی | وضعیت فعلی |
|---|---|---|
| مسیرهای عمومی API | regex ناقص فقط برای ۱۶ پیشوند (مسیرهای جدید مثل `/api/telpat`، `/api/jam`، `/api/namayeh`، `/api/suggestions` بدون قاعده بودند) | **Default-Deny (`NetworkOnly`) برای تمام `/api/*`** به جز فهرست سفید صریح زیر |
| `/api/browse/init` | `StaleWhileRevalidate` بدون فیلتر کد وضعیت یا `purgeOnQuotaError` | `StaleWhileRevalidate` (`statuses: [200]`، `maxEntries: 10`، `maxAgeSeconds: 180`، `purgeOnQuotaError: true`) |
| `/api/cover` | `StaleWhileRevalidate` (`maxEntries: 300`) بدون فیلتر `200` | `StaleWhileRevalidate` (`statuses: [200]`، `maxEntries: 250`، `maxAgeSeconds: 86400`، `purgeOnQuotaError: true`) |
| استریم صوت و فایل رسانه | فقط `/api/stream` `NetworkOnly` بود | `/api/stream`، `/socket.io/` و پسوندهای `.mp3/.m4a/.aac/.ogg/.wav/.flac/.mp4/.webm` همگی `NetworkOnly` برای حفظ `206 Partial Content` |
| `/lyrics/*` | `StaleWhileRevalidate` بدون `purgeOnQuotaError` | `StaleWhileRevalidate` (`statuses: [200]`، `maxEntries: 300`، `maxAgeSeconds: 3600`، `purgeOnQuotaError: true`) |
| فونت‌های گوگل | کش نمی‌شد | `khime-fonts-css` (`StaleWhileRevalidate`) و `khime-fonts-files` (`CacheFirst` ۳۰ روزه) |
| Precache اولیه SW | ۳.۶+ مگابایت شامل `AdminPanel`، `charts`، فایل‌های تکراری آیکون و `playlist-default.png` | **۱۶ فایل (~۲.۷۴ MB)**، بدون فایل تکراری و بدون چانک‌های `AdminPanel`/`ManagerPanel`/`FileManager`/`charts` |

### مسیرهای مستثنی از SPA Navigation Fallback (`navigateFallbackDenylist`)
`/api/*`، `/socket.io/*`، `/admin*`، `/manager*`، `/files*`، `/login*`، `/register*`، `/auth/*`، `/logout*`، `/lyrics/*`، `/sitemap*.xml`، `/robots.txt`، `/ads.txt`، `/google*.html`.

---

## ۴. چرخه حیات به‌روزرسانی و امنیت خروج

### به‌روزرسانی کنترل‌شده (Audio-Safe Update)
- حالت `autoUpdate` + `skipWaiting: true` + `clientsClaim: true` حذف شد تا پخش زنده صوت کاربر هنگام انتشار نسخه جدید ناگهان قطع نشود یا چانک‌ها ناسازگار نگردند.
- از `registerType: 'prompt'` به همراه `PwaUpdatePrompt` استفاده می‌شود:
  - بررسی آپدیت هنگام بازگشت تب به وضعیت `visible` با حداقل فاصله ۳۰ دقیقه.
  - تشخیص پخش فعال صوت/ویدئو و اطلاع‌رسانی به کاربر که پخش فعلی قطع نمی‌شود تا خود کاربر «به‌روزرسانی» را بزند.
  - محافظ `sessionStorage` برای جلوگیری از حلقه ریلود در صورت بروز خطای SW.
  - در صورت تغییر نسخه پیش از لود چانک، `RootErrorBoundary` پیام روشن و دکمه بارگذاری مجدد ارائه می‌دهد.

### خروج امن و انزوای کش بین کاربران
- هنگام خروج در `KhimeMain`، `AdminPanel` و `ManagerPanel`:
  - اشتراک Web Push سمت سرور (`DELETE /api/user/push/subscribe`) و مرورگر (`subscription.unsubscribe()`) لغو می‌شود.
  - تابع `clearKhimeCaches()` کش‌های Runtime اختصاصی خیمه (`khime-*` و `workbox-runtime*`) را پاک می‌کند اما پوسته عمومی آفلاین (`workbox-precache-v2-*`) را برای بارگذاری بعدی بدون اینترنت حفظ می‌کند.
  - حافظه `localStorage`، `sessionStorage` و `IndexedDB` (شامل قطعات ذخیره‌شده آفلاین کاربر) پاک می‌شوند.

---

## ۵. تجربه آفلاین و پوش نوتیفیکیشن

- **آفلاین بودن در برابر خطای سرور:** `OfflineIndicator` نبود شبکه (`navigator.onLine === false`) را از در دسترس نبودن موقت سرور تفکیک می‌کند، دکمه «تلاش مجدد» دارد و پس از برقراری اتصال پیام تایید نمایش می‌دهد. در `App.tsx` اگر مرورگر آفلاین باشد انتظار ۶ ثانیه‌ای `/api/system/loading` دور زده شده و پوسته کش‌شده فوری نمایش داده می‌شود.
- **امنیت `public/push-sw.js`:**
  - تمامی لینک‌های `url`/`deepLink`/`actions[].url` از فیلتر `khimeSanitizeUrl` عبور می‌کنند و فقط مسیرهای هم‌دامنه (`/` یا `origin === self.location.origin`) مجازند (مسدودسازی `javascript:`، `data:`، `//evil` و دامنه‌های خارجی).
  - پشتیبانی از رویداد `pushsubscriptionchange` برای تازه‌سازی خودکار اشتراک در کلاینت فعال.
  - مرورگر هرگز هنگام لود اولیه صفحه بدون کلیک کاربر `Notification.requestPermission()` را صدا نمی‌زند.

---

## ۶. بهینه‌سازی عملکرد (اندازه‌گیری‌شده روی بیلد تولید)

| شاخص | قبل از بهینه‌سازی | بعد از بهینه‌سازی | تغییر |
|---|---|---|---|
| چانک اصلی ورود (`index-*.js`) | `3059.3 KB` | `1688.8 KB` | **‎-44.8% (کاهش ۱۳۷۰.۵ KB)** |
| بارگذاری نمودارهای Admin/Stats (`charts`) | در باندل اولیه | Lazy-load فقط در Admin و StatsView | حذف از صفحه اول شنونده |
| بارگذاری پنل‌های Admin/Manager/FileManager | در باندل اولیه | `React.lazy` در روت‌های مجزا | حذف کامل از مسیر `/` |
| انتقال کل در Cold Load (Playwright) | بارگذاری همه پنل‌ها در ورودی | `18 درخواست / 2658.1 KB کل (2289.2 KB JS)` | بهبود TTI و Parse Time |

---

## ۷. ماتریس سازگاری مرورگرها و محدودیت‌ها

| مرورگر / پلتفرم | نصب PWA | Service Worker و آفلاین | Push Notifications | محدودیت‌ها / نکات |
|---|---|---|---|---|
| Android Chrome / Edge | کامل (`beforeinstallprompt` + Shortcuts + Maskable) | کامل + Range `206` | کامل | برای نصب روی HTTPS یا `localhost` الزامی است |
| Desktop Chrome / Edge | کامل (`beforeinstallprompt` + `display_override`) | کامل | کامل | - |
| iOS Safari (`16.4+`) | دستی (Add to Home Screen با `PwaInstallSheet` و آیکون `180×180` غیرشفاف) | کامل | فقط در حالت نصب‌شده به Home Screen | رویداد `beforeinstallprompt` در Safari وجود ندارد |
| Firefox Desktop / Mobile | بدون `beforeinstallprompt` خودکار روی Desktop | کامل | Web Push فعال | برخی ویژگی‌های `shortcuts` پشتیبانی نمی‌شوند |

---

## ۸. راهنمای تست، دیپلوی و عیب‌یابی

### اجرای تست‌های خودکار
```bash
npm run build
npx tsx scripts/test-pwa-hardening.ts
npx tsx scripts/qa-pwa.ts
```

### الزامات دیپلوی / Reverse Proxy (Nginx / ArvanCloud)
- فایل‌های `/sw.js`، `/push-sw.js` و `/index.html` هرگز نباید در CDN یا مرورگر کش طولانی شوند (`Cache-Control: no-cache, no-store, must-revalidate` برای SW و `no-cache, must-revalidate` برای `index.html`). این هدرها اکنون در `server.ts` ست شده‌اند.
- برای استریم صوت (`/api/stream`)، پروکسی باید هدرهای `Range` و پاسخ `206 Partial Content` را بدون تغییر عبور دهد.

### عیب‌یابی سریع
1. **کاربر نسخه قدیمی می‌بیند:** بررسی کنید CDN هدر `Cache-Control` مربوط به `/sw.js` یا `/index.html` را بازنویسی نکرده باشد.
2. **جلو زدن/عقب بردن صوت در مرورگر کار نمی‌کند:** مطمئن شوید درخواست `/api/stream` در DevTools > Network به سرویس‌ورکر وارد کش نشده و وضعیت `206 Partial Content` برمی‌گرداند.
3. **خطای نصب در iOS:** از در دسترس بودن `/apple-touch-icon.png` (`180×180` بدون کانال آلفا) و HTTPS معتبر اطمینان حاصل کنید.
