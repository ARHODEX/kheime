# Redis & BullMQ — Setup & Architecture

پردازشِ کارهای سنگین (ffmpeg/sharp/ری‌ایندکس) را از مسیرِ درخواست برمی‌داریم و به یک صفِ پس‌زمینه (BullMQ روی Redis) می‌سپاریم. کل سیستم **افزایشی و فلگ‌دار** است: اگر خاموش/قطع باشد، همه‌چیز دقیقاً مثل قبل (inline) کار می‌کند.

---

## ۱) پیش‌نیازهای سرور

### Redis (کانتینر اختصاصی روی localhost)
```bash
docker run -d --name kheyme-redis --restart unless-stopped \
  -p 127.0.0.1:6380:6379 -v kheyme_redis_data:/data \
  redis:7 redis-server --appendonly yes --requirepass 'PASS'

docker exec kheyme-redis redis-cli -a 'PASS' ping     # → PONG
```
> پورت **6380** انتخاب شد چون روی هاست از قبل یک Redis دیگر روی 6379 بالاست (مالِ این پروژه نیست — دست نزنید). فقط به `127.0.0.1` بایند شده، پس از بیرون در دسترس نیست.

### پکیج‌ها
```bash
npm i bullmq        # ioredis از قبل نصب است
```

### `.env`
```bash
REDIS_URL=redis://:PASS@127.0.0.1:6380
QUEUE_ENABLED=1     # 0 = خاموش (همه‌چیز inline، رفتارِ قدیمی)
```

---

## ۲) اصولِ ایمنی (مهم)
- **فلگ:** کل صف فقط وقتی فعال است که `QUEUE_ENABLED=1` **و** `REDIS_URL` ست شده باشد.
- **ایمپورتِ lazy:** `bullmq`/`ioredis` فقط داخلِ `initQueueInfra()` و زیرِ فلگ لود می‌شوند — یعنی کد حتی **قبل از `npm i bullmq` و قبل از وجود Redis** هم بی‌خطر دیپلوی می‌شود.
- **fallbackِ inline:** `enqueue()` اگر صف در دسترس نباشد `false` برمی‌گرداند و فراخواننده کار را inline انجام می‌دهد. پس خاموشی/قطعیِ Redis هیچ‌چیز را نمی‌شکند.
- **اتصالِ مستقل:** صف، Redisِ خودش را می‌گیرد و به `lib/persistence/redisClient.ts` (مخصوص OTP/Jam) دست نمی‌زند.

**خاموش‌کردنِ فوری در مواقع اضطراری:** `QUEUE_ENABLED=0` در `.env` سپس `pm2 restart khime-web --update-env`. بدون نیاز به rollbackِ کد.

---

## ۳) فایل‌ها و نقششان

| فایل | نقش |
|------|-----|
| [`lib/queue/queue.ts`](../lib/queue/queue.ts) | هستهٔ صف. توابع: `initQueueInfra()` (اتصال + لود bullmq، هرگز throw نمی‌کند)، `enqueue(queue, job, data)` (→ `false` اگر صف نباشد)، `registerWorker(queue, processor)` (اگر خاموش، no-op)، `queueReady()`، `closeQueueInfra()`. |
| [`server.ts`](../server.ts) | `await initQueueInfra()` بلافاصله بعد از `store.init()` (تا workerها هنگام ثبت، اتصالِ آماده ببینند). |
| [`lib/routes/registerNamayehRoutes.ts`](../lib/routes/registerNamayehRoutes.ts) | **فاز ۱:** بعد از آپلودِ نمایه `enqueue('namayeh-thumb', …)` و یک workerِ استخراجِ تامبنیل (ffmpeg). اندپوینتِ `GET /api/namayeh/thumbnail/:id` دست‌نخورده — روی cache-miss همچنان inline می‌سازد (fallback). |

### الگوی استفاده (برای فازهای بعدی هم همین)
```ts
const queued = await enqueue('queue-name', 'job-name', { ... });
if (!queued) {
  await doWorkInline();   // ← دقیقاً مثل رفتارِ قبلی
}
```

---

## ۴) فعال‌سازی و تست

```bash
cd /root/kheime && git pull && pm2 restart khime-web --update-env
pm2 logs khime-web --lines 20      # باید: [Queue] connected — background processing enabled
```
آپلودِ یک نمایه → در لاگ: `[namayeh-thumb] generated thumbnail for <id>`.
تأیید در Redis:
```bash
docker exec kheyme-redis redis-cli -a 'PASS' keys 'bull:namayeh-thumb:*'
```

---

## ۵) نقشهٔ راه (فازها)
- **فاز ۰** ✅ زیرساختِ صف (`lib/queue/queue.ts`) — بی‌خطر/اینرت.
- **فاز ۱** ✅ تامبنیلِ نمایه (ffmpeg) — پیش‌تولید در آپلود + fallbackِ inline.
- **فاز ۲** پردازشِ عکس پروفایل/کاور (sharp) — URLِ قطعی برمی‌گردد، پردازشِ پس‌زمینه.
- **فاز ۳** ری‌ایندکس موزیک + سینک Meili + ساختِ صفحاتِ متن.
- **فاز ۴ (اختیاری)** ریت‌لیمیترِ مشترک روی Redis؛ سپس (با احتیاطِ بالا) Socket.IO adapter.

---

## ۶) عیب‌یابی
- **`[Queue] disabled …`** در لاگ: `QUEUE_ENABLED` یک نیست یا `REDIS_URL` خالی است → کارها inline اجرا می‌شوند (سالم، فقط بدون پس‌زمینه).
- **`[Queue] init failed …`**: Redis در دسترس نیست → خودکار به inline برمی‌گردد. `docker ps`/`redis-cli ping` را چک کنید.
- **jobها در صف می‌مانند و اجرا نمی‌شوند:** worker ثبت نشده (مثلاً فلگ هنگام بوت خاموش بوده) → بعد از `QUEUE_ENABLED=1` حتماً `pm2 restart`.
- **پاک‌کردن صف:** `docker exec kheyme-redis redis-cli -a 'PASS' --scan --pattern 'bull:*' | xargs -r docker exec kheyme-redis redis-cli -a 'PASS' del`.
