# Khime — Documentation Index

مستندات پروژهٔ Khime. قبل از ویرایش کد، اول **ARCHITECTURE.md** را بخوانید.

> منبع رسمی و ماشین‌خوانِ API، فایل [`openapi/khime.public.yaml`](../openapi/khime.public.yaml) است (از روی `API_REFERENCE.md` ساخته می‌شود). در صورت تعارض، OpenAPI ملاک است.

## ساختار و معماری
| فایل | موضوع |
|------|-------|
| [ARCHITECTURE.md](ARCHITECTURE.md) | نقشهٔ پروژه — کجای کد را ویرایش کنیم (feature-first، `lib/` سرور، `src/` کلاینت). **اول این را بخوان.** |
| [SCALING.md](SCALING.md) | تنظیمات مقیاس‌پذیری تک‌نود (Socket.IO، حافظه، استریم). |

## API
| فایل | موضوع |
|------|-------|
| [API_REFERENCE.md](API_REFERENCE.md) | مرجع API عمومی. منبعِ تولید OpenAPI (`scripts/generate-openapi.mjs`). |
| [BACKEND_API_INTEGRATION.md](BACKEND_API_INTEGRATION.md) | راهنمای کامل یکپارچه‌سازیِ بک‌اند برای کلاینت‌ها. |
| [mobile-api-reference.md](mobile-api-reference.md) | فهرستِ اندپوینت‌های موبایل (Auth / Music / Files / Admin). |
| [FLUTTER_ANALYTICS.md](FLUTTER_ANALYTICS.md) | اتصال Flutter به آمار کمپین: `X-Khime-Client`، play، duration، heartbeat. |
| [suggestions-and-downloads-api.md](suggestions-and-downloads-api.md) | API پیشنهادها (For You / روزانه) و دانلود. |
| [spotify-telpat-mobile-api.md](spotify-telpat-mobile-api.md) | قراردادِ موبایلِ قابلیت Jam (هم‌نوازیِ بلادرنگ، Socket.IO). |

## زیرساخت و عملیات
| فایل | موضوع |
|------|-------|
| [auth-otp-database-flow.md](auth-otp-database-flow.md) | جریان احراز هویت/OTP و توکن‌های قابل‌ابطال (`khm_`/`khr_`) و سشن. |
| [mongodb-production.md](mongodb-production.md) | راه‌اندازی MongoDB در پروداکشن (`MONGO_URI`، Docker، بکاپ). |
| [CLOUD_CDN_API.md](CLOUD_CDN_API.md) | نکاتِ ArvanCloud — ریدایرکت ۳۰۷ روی `/api/*` و کش‌نشدنِ query string. |
| [redis-bullmq.md](redis-bullmq.md) | راه‌اندازی Redis + صفِ BullMQ، اصولِ ایمنی (فلگ/fallback)، فایل‌ها و نقشهٔ راه. |

## یادداشت‌ها
- اجرا: `tsx server.ts` (بدون typecheck؛ `tsc --noEmit` خطاهای از-پیش‌موجودِ بی‌ربط دارد).
- روت‌های فعالِ سرور **inline در `server.ts`** هستند؛ برخی ماژول‌های `lib/routes/*` رجیستر نمی‌شوند — هنگام افزودن روت، آن را در `server.ts` اضافه کنید.
- اعمال تغییرات روی `web.khime.app` نیازمند دیپلوی است (بک‌اند: `pm2 restart`؛ فرانت: `npm run build` سپس restart).
