# API و CDN (ArvanCloud) — خطای 307

## علت

روی `https://web.khime.app` درخواست‌های `/api/*` گاهی **قبل از رسیدن به Node** با **HTTP 307** از **ArvanCloud** برمی‌گردند (کوکی‌های `__arcsco` / `__arcscoc`). این ریدایرکت مربوط به چالش/فایروال CDN است، نه باگ Express.

- `POST /api/auth/send-otp/` (با اسلش آخر) یا بدون اسلش — هر دو ممکن است 307 بگیرند اگر CDN چالش بزند.
- کلاینت‌هایی که 307 را دنبال نمی‌کنند (برخی SDK موبایل، curl خام) خطا می‌بینند.
- Swagger Try it out باید از **همان دامنه** و با **بدون اسلش آخر** مسیر را بزند.

## کار لازم در پنل ArvanCloud

1. ورود به پنل → دامنه `web.khime.app` (یا `khime.app`)
2. **فایروال / WAF / DDoS** → برای مسیرهای API چالش (Challenge / Under Attack) را **خاموش** کنید
3. یک **قانون** اضافه کنید:
   - **URI** شروع شود با: `/api/`
   - **عمل:** Bypass challenge / Allow API / بدون ریدایرکت
4. (پیشنهاد) زیردامنه مستقیم برای API بدون چالش:
   - `api.khime.app` → همان origin سرور
   - در اپ موبایل `BASE_URL=https://api.khime.app`

## قرارداد URL (همه کلاینت‌ها)

| درست | غلط |
|------|-----|
| `https://web.khime.app/api/auth/send-otp` | `.../send-otp/` |
| فقط `Content-Type: application/json` روی POST | هدرهای سفارشی اضافی |
| `Authorization: Bearer khm_...` برای مسیرهای login‌شده | — |

## تست سریع

```bash
# بدون اسلش آخر — بعد از تنظیم CDN باید 200 یا 400 باشد، نه 307
curl -s -X POST "https://web.khime.app/api/auth/send-otp" \
  -H "Content-Type: application/json" \
  -d '{"mobile":"09123456789"}'
```

```bash
curl -s "https://web.khime.app/api/health"
# {"ok":true,"api":"khime","version":"1"}
```

## Swagger

- باز کردن: `https://web.khime.app/api/docs` (همان تب مرورگر)
- مسیرها در spec **بدون** اسلش آخر هستند
- سرور Express مسیرهای با اسلش آخر را داخلی normalize می‌کند (بدون 307) **اگر** درخواست به Node برسد
