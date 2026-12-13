# راهنمای امن به‌روزرسانی کد روی سرور (بدون پاک شدن فایل‌های `storage/` و دیتای کاربران)

پوشه‌های زیر حاوی داده‌های زمان اجرا (آرشیو نواها، کاورها، بنرها، اطلاعات کاربران، آپلودها و صفحات لیریکس تولیدشده) هستند و در `.gitignore` ثبت شده‌اند:

- `storage/`
- `users/`
- `uploads/`
- `backups/`
- `public/lyrics/`

## اگر روی سرور از قبل این پوشه‌ها در Git Track شده بودند

اگر هنگام `git pull` می‌بینید Git فایل‌های داخل `storage/` یا `users/` را حذف یا بازنویسی می‌کند، یک‌بار در سرور دستور زیر را اجرا کنید تا از کنترل نسخه خارج شوند **بدون اینکه از دیسک پاک شوند**:

```bash
git rm -r --cached --ignore-unmatch storage users uploads backups public/lyrics
git commit -m "chore: untrack runtime storage and user data directories"
```

## دستور امن دریافت آپدیت روی سرور

همیشه برای دریافت تغییرات از گیت به‌جای `git reset --hard` از روش زیر استفاده کنید:

```bash
git fetch origin
git pull --ff-only origin main
npm install --no-audit --no-fund
npm run build
pm2 restart all
```

اگر تغییری محلی روی فایل‌های کد دارید:

```bash
git stash push -m "local-wip" -- . ':(exclude)storage' ':(exclude)users' ':(exclude)uploads' ':(exclude)backups' ':(exclude)public/lyrics'
git pull --rebase origin main
```
