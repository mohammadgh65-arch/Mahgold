# پیش‌نیازهای هاست برای مهاجرت مستقل مه‌گلد

**وضعیت: نقش‌ها و ACLهای Stage با Preflight تأیید شده‌اند؛ وابستگی غیرضروری pgcrypto از Migrationها حذف شده است؛ نصب واقعی هنوز انجام نشده است.**

هدف، اجرای نسخه مستقل روی دیتابیس خالی و جداگانه PostgreSQL 13 است. دیتابیس فعلی فروشگاه، Supabase و داده‌های مشتریان/سفارش‌ها در این مرحله نباید تغییر کنند.

## ۱. مشخصات مشاهده‌شده

- PostgreSQL: نسخه 13.23
- میزبان دیتابیس: `127.0.0.200:5432`
- دیتابیس Stage: `mahgoldi_mahgold_stage`
- کاربر اتصال phpPgAdmin: `mahgoldi`

## ۲. نقش‌های واقعی و تأییدشده

| نقش | ویژگی مشاهده‌شده | کاربرد |
|---|---|---|
| `mahgoldi_mahgold_stage` | NOLOGIN، بدون SUPERUSER/CREATEDB/CREATEROLE/REPLICATION | مالک schema، جدول‌ها و توابع |
| `mahgoldi_mahgold_api` | LOGIN، بدون امتیاز مدیریتی و بدون عضویت role | اتصال Runtime برنامه Node |
| `mahgoldi` | عضو مستقیم نقش مالک، بدون ADMIN OPTION | اجرای Migrationهای تأییدشده |

نقش‌های قدیمی `mahgold_owner` و `mahgold_api` دیگر قرارداد اجرایی این شاخه نیستند و نباید ایجاد شوند.

## ۳. مجوزهای لازم

Preflight قبلی تأیید کرده است:
- نقش مالک روی دیتابیس Stage مجوز CREATE دارد.
- نقش مالک روی schema عمومی مجوز CREATE دارد.
- کاربر `mahgoldi` عضو نقش مالک است.
- نقش API از نقش مالک ارث نمی‌برد و عضویت دیگری ندارد.
- API روی schema عمومی فقط USAGE دارد و CREATE ندارد.
- PUBLIC روی schema عمومی فقط USAGE دارد و CREATE ندارد.

Migration `003` این مرزها را بررسی می‌کند و در صورت مشاهده CREATE ناخواسته برای PUBLIC یا API متوقف می‌شود.

## ۴. توابع رمزنگاری و UUID در PostgreSQL 13

بررسی کد Migrationها نشان داد:
- `gen_random_uuid()` در PostgreSQL 13 تابع داخلی است و به نصب Extension نیاز ندارد.
- `sha256(bytea)` نیز تابع داخلی PostgreSQL 13 است.
- دو تابع checkout قبلاً از `digest(..., 'sha256')` متعلق به pgcrypto استفاده می‌کردند؛ به تابع داخلی `sha256()` منتقل شده‌اند.
- دستور `CREATE EXTENSION pgcrypto` از Migration 001 حذف شده است.

بنابراین **pgcrypto دیگر پیش‌نیاز مهاجرت نیست** و هیچ نصب Extension یا درخواست از پشتیبانی هاست لازم نیست.

Preflight فقط‌خواندنی جدید:
`migration/000_stage_core_crypto_preflight_read_only.sql`

این Query بدون تغییر دیتابیس، وجود و اجرای توابع داخلی SHA-256 و UUID را روی همان Stage بررسی می‌کند. همین Query در CI نیز روی PostgreSQL 13.23 پاک و بدون نصب pgcrypto اجرا می‌شود.

## ۵. مواردی که درخواست نمی‌شود

- اتصال یا اجرای SQL روی Production
- تغییر دیتابیس فعلی فروشگاه یا Supabase
- انتقال سفارش‌ها، کاربران، نشست‌ها، MFA یا داده پرداخت
- فعال‌سازی درگاه پرداخت
- اعطای SUPERUSER یا CREATEROLE به برنامه Node
- قراردادن رمزها یا کلیدها در Git، SQL یا تیکت پشتیبانی

## ۶. معیار ادامه

- **قابل آماده‌سازی برای نصب Stage:** نقش‌ها و ACLها مطابق Preflight باشند، توابع داخلی SHA-256 و UUID تأیید شوند، CI سبز باشد و بسته نصب دارای guard صریح نام دیتابیس و نقش‌ها باشد.
- **توقف و بررسی:** مالکیت اشیا، role membership، schema CREATE یا توابع داخلی موردنیاز با این قرارداد سازگار نباشد.
- **اجرای واقعی:** فقط پس از بازبینی بسته، بکاپ/restore و تأیید صریح مالک مجاز است.

هیچ Migration روی دیتابیس واقعی Stage یا Production صرفاً به‌دلیل موفقیت CI اجرا نمی‌شود.
