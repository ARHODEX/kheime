# Khime / Montibox — Architecture Map

این سند نقشهٔ پروژه است تا انسان و Agent سریع بدانند **کجا** را ویرایش کنند. الگو شبیه Clean Architecture / feature-first در Flutter است: هر **feature** پوشهٔ خودش را دارد؛ **shared** مشترک است؛ **server** جدا از UI.

## لایه‌ها (خلاصه)

```
┌─────────────────────────────────────────────────────────┐
│  app/          App.tsx, routing, splash                 │
├─────────────────────────────────────────────────────────┤
│  features/     khime | admin | auth | files             │
│    ├─ components/  UI قطعات همان feature               │
│    ├─ hooks/       state + side effects                 │
│    ├─ types/       TypeScript types                     │
│    └─ api/         فراخوانی API همان feature (اختیاری)  │
├─────────────────────────────────────────────────────────┤
│  shared/       api clients, ui primitives, utils       │
├─────────────────────────────────────────────────────────┤
│  server/       Express (server.ts + lib/register*)       │
└─────────────────────────────────────────────────────────┘
```

## کجا چه چیزی را عوض کنم؟

| می‌خواهم… | مسیر |
|-----------|------|
| فید نمایه‌ها / ریلز | `src/features/khime/components/namayeh/` |
| آپلود نمایه | `NamayehUploadModal.tsx` |
| پروفایل / استودیو آرتیست | `components/artist/` |
| پخش‌کننده / صف | `components/player/` + `KhimeMain` (موقت) |
| جدول نوحه / لیست ترک | `features/khime/components/tracks/` |
| آمار کاربر | `features/khime/components/views/StatsView.tsx` |
| تلپَت / Jam | `features/khime/components/jam/` |
| آمار محصول / آنالیز کمپین | `src/components/admin/AdminAnalyticsPanel.tsx` + `lib/services/campaignAnalytics.ts` + `lib/routes/registerAdminAnalyticsRoutes.ts` + `lib/services/userListeningLeaderboard.ts` |
| پنل ادمین — آرتیست‌ها | `src/components/admin/AdminArtistsPanel.tsx` |
| پنل ادمین — کاتالوگ | `AdminMusicCatalog.tsx` |
| API نمایه / آرتیست | `lib/registerNamayehRoutes.ts` + `src/lib/namayehApi.ts` |
| API ادمین آرتیست | `lib/registerAdminArtistRoutes.ts` |
| احراز هویت | `src/components/AuthScreen.tsx` + `server.ts` `/api/auth/*` |
| صفحه‌بندی لیست‌ها | `lib/apiPagination.ts` |
| ایندکس آرتیست | `lib/artistIndex.ts` |

## Feature: Khime (`src/features/khime/`)

| پوشه | محتوا |
|------|--------|
| `types/` | `Track`, `Playlist`, `User`, `JamSession`, … |
| `constants.ts` | `AUTH_FETCH_INIT`, کلید session |
| `lib/socket.ts` | Socket.IO singleton |
| `utils/` | `format`, `telpat` helpers |
| `components/tracks/` | `TrackTable`, `QueueList`, `CoverMosaic`, … |
| `components/views/` | `StatsView`, `TrustPageBody`, `UserPlaylistsView` |
| `components/jam/` | Telpat UI helpers |
| `components/namayeh/` | فید + آپلود (هنوز زیر `components/khime/components/namayeh`) |
| `KhimeApp.tsx` | orchestrator اصلی (در حال کوچک‌سازی تدریجی) |

**ورودی فعلی:** `src/components/khime/KhimeMain.tsx` (~۷٬۹۰۰ خط) — orchestrator؛ به‌تدریج به `KhimeApp.tsx` منتقل می‌شود. کامپوننت‌های استخراج‌شده از `features/khime/components/` import می‌شوند.

## Feature: Admin (`src/components/admin/` + `src/features/admin/`)

تب‌های پنل در `AdminPanel.tsx`؛ هر تب جدید را در `components/admin/Admin*.tsx` بگذار و در `AdminPanel` import کن.

| تب | فایل |
|----|------|
| آرتیست‌ها | `AdminArtistsPanel.tsx` |
| کاتالوگ | `AdminMusicCatalog.tsx` |
| شعر | `AdminLyricsPanel.tsx` |

## Shared API (`src/lib/`)

| فایل | نقش |
|------|-----|
| `namayehApi.ts` | نمایه، پروفایل آرتیست، استودیو |
| `adminCatalogApi.ts` | کاتالوگ ادمین |
| `authApi.ts` | لاگین/ثبت‌نام |
| `lyricsApi.ts` | شعر |
| `playlistLibraryRefs.ts` | ref لیست‌پخش |

## Server (`server.ts` + `lib/`)

| ماژول | نقش |
|--------|-----|
| `registerNamayehRoutes.ts` | `/api/namayeh/*`, `/api/artists/*`, `/api/studio/*` |
| `registerAdminArtistRoutes.ts` | `/api/admin/artists/*` |
| `registerCatalogAdminRoutes.ts` | کاتالوگ ادمین |
| `namayehStore.ts` | مدل داده نمایه |
| `artistIndex.ts` | نگاشت نام → username |
| `apiPagination.ts` | `page` / `offset` / `limit` |

`server.ts` هنوز monolith است؛ routeهای جدید را در `lib/register*.ts` اضافه کن، نه inline در `server.ts`.

## قوانین refactor

1. **فایل جدید &lt; 400 خط** در صورت امکان؛ بیش از 500 خط → بشکن.
2. **یک component = یک فایل**؛ props صریح با type.
3. **بدون business logic در JSX**؛ logic در hook یا `utils/`.
4. **Import از `@/`** برای `src/lib`؛ از `features/khime/types` برای types khime.
5. route/API جدید → `lib/register*.ts` + `src/lib/*Api.ts` + این سند را یک خط به‌روز کن.

## فاز بعدی (پیشنهاد)

- [ ] `useKhimePlayback` — audio, queue, playTrack
- [ ] `useKhimeAuth` — session user
- [ ] `useKhimeRouting` — view + URL sync
- [ ] views جدا: `HomeView`, `SearchView`, `ExploreView`, `JamView`
- [ ] `KhimeApp.tsx` &lt; 500 خط
- [ ] `AdminPanel` → تب‌ها در `features/admin/tabs/`
- [ ] `server.ts` → فقط bootstrap + `registerAllRoutes(app)`
