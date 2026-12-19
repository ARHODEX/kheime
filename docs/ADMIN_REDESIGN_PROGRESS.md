# Khime Admin Panel Redesign — Progress & Audit Log

**Design Direction:** "Khime Console" — Spotify × Linear × Anti-Slop (Dark-first, calm layered neutral surfaces, single primary accent `#14b8a6`, crisp 1px hairlines, tabular numerals, RTL Persian `Vazirmatn` typography).

**Scope:** Strictly the **existing Admin Panel ONLY** (`src/components/AdminPanel.tsx`, `src/components/Monitoring.tsx`, `src/components/admin/*.tsx`, scoped `.admin-shell` CSS tokens in `src/index.css`). Public listener interfaces are preserved intact.

**Toolkit Status (Honest Reporting):**
- Built-in `frontend-design` skill + `references/3_saas_dashboard.md`: **READ & APPLIED**.
- `https://github.com/uizze/uizze`: Reachable (`HTTP 200`), README inspected online; **NOT installed** as a local agent skill in this environment. Core principles (anti-ui-slop discipline, clear hierarchy, quiet surfaces) applied directly.
- `https://github.com/Wolf-Open/anti-slop-design-3` (redirects to `Ferousco-dev/anti-slop-design`): Reachable (`HTTP 200`), README inspected online; **NOT installed** as a local agent skill in this environment. Core principles (named visual direction, hard rejection of AI slop, single accent, accessibility/durability floors) applied directly.

---

## Complete Route & Tab Inventory (26 Tabs + Login Gate + 23 Modules)

| # | Tab ID | URL Path | Workspace | Label (FA) | RBAC | Source Component / Section | Status |
|---|--------|----------|-----------|------------|------|--------------------------|--------|
| 0 | `login` | `/admin` (unauth) | Gate | ورود به پنل مدیریت | Public Gate | `AdminPanel.tsx` (login gate) | COMPLETED AND VERIFIED |
| 1 | `users` | `/admin/users` | `users-access` | کاربران | All | `AdminUsersPanel.tsx` + quick settings | COMPLETED AND VERIFIED |
| 2 | `admins` | `/admin/admins` | `users-access` | نقش‌های مدیر و امنیت | Owner only | `AdminPanel.tsx` (`AdminUsersTab`) | COMPLETED AND VERIFIED |
| 3 | `artists` | `/admin/artists` (+ `/admin/managers`) | `artists-media` | آرتیست‌ها و مدیران | All (owner actions gated) | `AdminArtistsPanel.tsx`, `AdminArtistDetailView.tsx`, `AdminManagersTab.tsx` | COMPLETED AND VERIFIED (read/render; live DB mutations untested) |
| 4 | `namayeh` | `/admin/namayeh` | `artists-media` | نمایه‌ها (ویدیو) | All | `AdminNamayehPanel.tsx` | COMPLETED AND VERIFIED (read/render; live DB mutations untested) |
| 5 | `music-catalog` | `/admin/music-catalog` | `catalog-hub` | کتابخانه نواها و سبک‌ها | All | `AdminMusicCatalog.tsx`, `AdminCatalogModals.tsx`, `AdminCatalogArtistAliases.tsx`, `AdminGenreSelect.tsx` | COMPLETED AND VERIFIED (null-guard fix applied) |
| 6 | `uploads` | `/admin/uploads` | `catalog-hub` | بارگذاری‌های کاربر | All (edit owner-only) | `AdminPanel.tsx` (inline) | COMPLETED AND VERIFIED |
| 7 | `lyrics` | `/admin/lyrics` | `catalog-hub` | مدیریت متون و شعر | All | `AdminLyricsPanel.tsx`, `AdminLyricsBulkPanel.tsx` | COMPLETED AND VERIFIED (read/render; live DB mutations untested) |
| 8 | `suggestions` | `/admin/suggestions` | `playlists` | پلی‌لیست‌ها | All | `AdminPlaylistsWorkspace.tsx`, `AdminTrackPicker.tsx` | COMPLETED AND VERIFIED |
| 9 | `home-explore` | `/admin/home-explore` | `storefront-seo` | کاوش و خانه | All | `AdminHomeExplorePanel.tsx` | COMPLETED AND VERIFIED (read/render; live DB mutations untested) |
| 10 | `home-promo` | `/admin/home-promo` | `storefront-seo` | اسلایدر ویژه | All | `AdminPromoSlidesPanel.tsx` | COMPLETED AND VERIFIED (read/render; live DB mutations untested) |
| 11 | `seo` | `/admin/seo` | `storefront-seo` | سئو و گوگل | All | `AdminSeoPanel.tsx` | COMPLETED AND VERIFIED |
| 12 | `donate` | `/admin/donate` | `storefront-seo` | حمایت مالی | All | `AdminDonateLinkPanel.tsx` | COMPLETED AND VERIFIED (read/render; live DB mutations untested) |
| 13 | `feedback` | `/admin/feedback` | `community-hub` | بازخوردها | All | `AdminPanel.tsx` (inline) | COMPLETED AND VERIFIED |
| 14 | `user-reports` | `/admin/user-reports` | `community-hub` | گزارش‌های کاربران | All | `AdminUserReportsPanel.tsx` | COMPLETED AND VERIFIED (read/render; live DB mutations untested) |
| 15 | `notifications` | `/admin/notifications` | `community-hub` | اعلان‌ها | All | `AdminPanel.tsx` (inline) | COMPLETED AND VERIFIED |
| 16 | `telpat` | `/admin/telpat` | `community-hub` | تِلپَت زنده | All | `AdminTelpatPanel.tsx` | COMPLETED AND VERIFIED (capacity + `formatIdleFa` NaN guard fixes applied) |
| 17 | `analytics` | `/admin/analytics` | `observability` | آنالیز و بازدید | All | `AdminAnalyticsPanel.tsx`, `AdminAnalyticsExpansionTabs.tsx` + IP visit log | COMPLETED AND VERIFIED (overview/signups/product null-guard fixes applied) |
| 18 | `capacity` | `/admin/capacity` | `observability` | ظرفیت زنده | All | `AdminPanel.tsx` (inline) | COMPLETED AND VERIFIED |
| 19 | `requests` | `/admin/requests` | `observability` | درخواست‌های API | All | `AdminPanel.tsx` (inline) | COMPLETED AND VERIFIED (`gap-px` stat grid polish) |
| 20 | `monitoring` | `/admin/monitoring` | `observability` | نظارت سرور | All | `src/components/Monitoring.tsx` | COMPLETED AND VERIFIED (`kh-ltr` unit ordering fixed) |
| 21 | `incidents` | `/admin/incidents` | `observability` | حوادث | All | `AdminPanel.tsx` (inline) | COMPLETED AND VERIFIED (read/render; live DB mutations untested) |
| 22 | `activity` | `/admin/activity` | `observability` | گزارش فعالیت‌ها | All | `AdminPanel.tsx` (inline) | COMPLETED AND VERIFIED (read/render; live DB mutations untested) |
| 23 | `readiness` | `/admin/readiness` | `observability` | آمادگی راه‌اندازی | All | `AdminPanel.tsx` (inline) | COMPLETED AND VERIFIED (read/render; live DB mutations untested) |
| 24 | `settings` | `/admin/settings` | `system-settings` | تنظیمات سیستم | All (FM pw owner-only) | `AdminPanel.tsx` (inline) | COMPLETED AND VERIFIED |
| 25 | `backup` | `/admin/backup` | `system-settings` | بکاپ دیتابیس | All (owner actions gated) | `AdminBackupPanel.tsx` | COMPLETED AND VERIFIED (read/render; live DB mutations untested) |
| 26 | `referrals` | `/admin/referrals` | `system-settings` | کد معرفی | All | `AdminPanel.tsx` (inline — previously orphaned from nav, now surfaced cleanly) | COMPLETED AND VERIFIED (read/render; live DB mutations untested) |

External link preserved in sidebar: `/files` (`باز کردن فایلیفای`).

---

## Audit Findings & Additional Bugs Fixed During Playwright QA

1. **Rainbow sidebar active states**: 8 workspace buttons used 6 different saturated colors (`bg-blue-600`, `bg-violet-600`, `bg-teal-600`, `bg-emerald-600`, `bg-rose-600`, `bg-indigo-600`) with colored glow shadows.
2. **Duplicated workspace definitions**: `workspaces` and `groups` arrays in `AdminPanel.tsx` duplicated the same 7 tab groups with mismatched labels (`فعالیت فایل‌منیجر` vs `گزارش فعالیت‌ها`). Consolidated into `src/components/admin/ui/adminNavConfig.ts`.
3. **Orphaned route**: `referrals` existed in `VALID_ADMIN_TABS` and renderer but had no nav entry — surfaced under `system-settings`.
4. **Missing CSS token**: `--kh-border-accent` was referenced across `AdminPanel.tsx` and `AdminTelpatPanel.tsx` without being defined in `src/index.css`.
5. **Legacy hardcoded colors & cards**: 465 replacements unified across all 22 `src/components/admin/*.tsx` modules + `Monitoring.tsx` + `AdminPanel.tsx`.
6. **Table alignment & RTL bugs**: `capacity` health samples table had 6 `<th>` columns and only 5 `<td>` cells (added missing `activeRooms` cell); wrapped Latin byte/rate units (`MB`, `GB`, `KB/s`) in `kh-ltr` spans; swapped login submit `ArrowRight` for `ChevronLeft` in RTL; upgraded `AdminStatStrip` to `gap-px` hairline grid.
7. **Header & navigation ergonomics**: Added breadcrumb (`workspace / active tab`) and `Ctrl+K` / `⌘K` command palette (`AdminCommandPalette`).
8. **Settings tab FM password UX**: Added visible password input bound to `fmPassword` with owner-only guard.
9. **Infinite polling loop (`AdminUsersPanel.tsx`)**: `onStatsUpdate` inline arrow prop was in `loadData`'s `useCallback` dependencies, causing repeated 220ms fetches to `/api/admin/users`, `/users/stats`, and `/users/leaderboard`. Fixed with `useRef` (`onStatsUpdateRef`).
10. **Null-guard crashes uncovered by Playwright QA**:
    - `AdminMusicCatalog.tsx`: guarded `summary.trackCount ?? 0` before `.toLocaleString('fa-IR')`.
    - `AdminTelpatPanel.tsx`: guarded missing `roomsRes.capacity` and non-finite `idleTimeMs` in `formatIdleFa` (preventing `ناعدد ساعت` / `NaN`).
    - `AdminAnalyticsPanel.tsx`: validated `overview` (`range`/`period`/`live`/`users`), `signups.range`, `signups.byDay`, and `productReport.overview.uniqueVisitors`.

---

## Execution Phases

- [x] Phase 1: Complete route & module audit
- [x] Phase 2: Define `--kh-border-accent` & `.admin-shell` tokens + `adminNavConfig.ts` + `AdminPrimitives.tsx`
- [x] Phase 3: Redesign `AdminPanel.tsx` shell, login gate, sidebar, header, command palette & inline tabs
- [x] Phase 4: Unify `Monitoring.tsx` + all 22 `src/components/admin/*.tsx` modules
- [x] Phase 5: Mobile responsiveness (`320px–1920px`) & WCAG 2.2 AA accessibility polish
- [x] Phase 6: Playwright visual QA across all 26 tabs & 10 viewports + screenshot inspection + bug fixes (`0` console/page errors, `0` horizontal overflows)
- [x] Phase 7: Regression tests (`scripts/test-telpat.ts` 18/18 PASS), `compile_applet` + `lint_applet`, Final Acceptance Report
