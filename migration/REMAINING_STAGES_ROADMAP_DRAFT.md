# Mahgold — نقشه‌راه یکپارچه مراحل باقی‌مانده مهاجرت بک‌اند

**وضعیت: برنامه اجرایی پیش‌نویس؛ هیچ مرحله‌ای با ثبت در این سند به‌معنای اجرا یا تأیید عملیاتی نیست.**

این نقشه‌راه به شاخه `mahgold-independent-backend-migration` تعلق دارد. دامنه کار، جایگزینی مستقل Supabase با PostgreSQL 13.x و Node.js API روی هاست اشتراکی فعلی است؛ بدون ارتقای پولی هاست و بدون تغییر ظاهر فروشگاه تأییدشده.

## قواعد غیرقابل‌مذاکره
- فقط شاخه توسعه و دیتابیس‌های دورریختنی CI/staging؛ هرگز `main`، Supabase یا Production را در مراحل توسعه تغییر نده.
- فروشگاه منتشرشده، دامنه و DNS تا تأیید صریح مالک بدون تغییر بمانند.
- سفارش‌های آزمایشی/واقعی، تاریخچه سفارش، رزروها و احراز هویت Supabase منتقل نشوند. جداول سفارش در مقصد خالی ساخته شوند.
- پرداخت تا انتخاب، اتصال و آزمون رسمی درگاه غیرفعال بماند؛ هیچ مسیر API یا نقش ادمین نتواند سفارش را به `paid` تبدیل کند.
- هر مرحله شامل migration سازگار با PostgreSQL 13، تست واحد/HTTP/DB و در صورت ارتباط تست هم‌زمانی باشد؛ پایان مرحله فقط با CI سبز و بازبینی مستند اعلام شود.
- اسرار فقط در محیط امن هاست نگهداری شوند؛ هرگز در Git، گزارش CI یا چت قرار نگیرند.
- اگر محدودیت فنی هاست با مدل امنیتی ناسازگار بود، توقف و بازطراحی؛ نه اعطای دسترسی superuser به برنامه.

## وضعیت مرجع
- مراحل 1 تا 39 طبق سابقه توسعه تکمیل شده‌اند.
- Stage 40: منطق گزارش تطبیق موجودی و تست PostgreSQL 13 در CI پیاده‌سازی شده است.
- Commit مرجع: `a1ac086e97d630095f56647fbd6c782682bbedb6`
- GitHub Actions run 227: **success**.
- Stage 40 هنوز تا اتصال امن endpoint ادمین، تست HTTP و بازبینی نهایی بسته نمی‌شود.
- این وضعیت صرفاً توسعه/CI است؛ هیچ چیزی روی هاست یا Production نصب نشده است.

## مراحل باقی‌مانده

### Stage 40 — تکمیل تطبیق موجودی (در حال انجام)
- [x] migration گزارش فقط‌خواندنی anomalyها و تابع اصلاح کنترل‌شده
- [x] تست یکپارچه PostgreSQL 13 و اضافه‌شدن آن به CI
- [x] CI run 227 موفق
- [x] اتصال endpoint ادمین به تابع reconciliation با احراز هویت ادمین، CSRF و step-up MFA یک‌بارمصرف با scope دقیق
- [x] اعتبارسنجی سخت‌گیرانه ورودی‌ها، محدودیت batch، عدم افشای جزئیات داخلی و پاسخ dry-run/apply
- [x] تست HTTP برای dry-run، CSRF/MFA gates، ورودی نامعتبر، apply مجاز و proof مصرف‌شده؛ تست DB Stage 40 برای rollback/audit/stock
- [x] قاعده محافظه‌کارانه ثبت شد: اختلاف تاریخی فاقد شواهد فقط manual review است و هیچ stock adjustment حدسی مجاز نیست

### Stage 41 — تکمیل API مدیریت کاتالوگ و موجودی (در حال انجام)
- [x] endpointهای ادمین برای ایجاد/ویرایش/فعال‌سازی/غیرفعال‌سازی محصول؛ دسته‌بندی CRUD هنوز باقی است
- [x] کنترل فیلدهای مجاز، UUID، اعداد امن، وزن، عیار، موجودی و ویژگی‌های اختصاصی محصول در DB function
- [x] کنترل دسترسی ادمین و CSRF؛ MFA step-up اختصاصی برای تغییر محصول، قیمت دستی و موجودی
- [x] ثبت audit قبل/بعد و جلوگیری از دسترسی مستقیم runtime به DML محصولات و جداول خصوصی
- [x] تست PostgreSQL 13.23 و HTTP برای create/update، رد فیلد غیرمجاز، MFA و منع DML مستقیم؛ تست دستکاری از مسیر مشتری پوشش داده شده در suite موجود

### Stage 42 — هم‌ارزی قیمت‌گذاری و تنظیمات مالی
- بازیابی و مستندسازی دقیق فرمول منبع و رفتار triggerهای قدیمی، شامل گردکردن، اجرت، سود، کمیسیون، مالیات و حالت دستی/خودکار
- مقایسه golden testهای فرمول با نمونه‌های معتبر منبع؛ اختلاف‌ها باید صفر یا صریحاً مصوب باشند
- اتصال محاسبه قیمت فقط در سرور و ذخیره snapshot قابل ممیزی در سفارش
- MFA step-up و audit برای تغییر تنظیمات مالی
- جلوگیری از checkout با نرخ نامعتبر/کهنه یا تنظیمات ناشناخته

### Stage 43 — منبع قیمت و همگام‌سازی Talasanj
- [x] adapter سمت سرور و تست‌شده برای GET `/api/v1/prices`، Bearer key، استخراج gram18، واحد تومان، اعتبارسنجی timestamp/freshness و خطاهای 401/timeout/network
- [x] ثبت الزام attribution «قیمت‌ها از طلاسنج» و لینک همان‌صفحه در مستندات API
- [x] اتصال persistence و تاریخچه quote با upsert اتمیک، اعتبارسنجی freshness/precision و منع overwrite خارج از ترتیب؛ repricing و cron همچنان تا تأیید کامل Stage 42 ممنوع/غیرفعال است
- پیاده‌سازی adapter سمت سرور برای Talasanj با secret محیطی و timeout/retry محدود
- اعتبارسنجی پاسخ، واحد پول، زمان دریافت، منبع و وضعیت خطا؛ عدم جایگزینی نرخ stale با مقدار ساختگی
- upsert اتمیک quote و ثبت تاریخچه/وضعیت سلامت منبع
- زمان‌بندی cron و هشدار برای شکست یا کهنگی نرخ
- آزمون امضای پاسخ/خطا، 401، timeout، پاسخ ناقص، نرخ آینده و نرخ stale
- رعایت الزام نمایش لینک/اعتبار منبع Talasanj در رابط عمومی، مطابق شرایط پلن فعال

### Stage 44 — اتصال OTP و کانال‌های پیام‌رسانی
- [x] adapter ایمیل Resend با ارسال server-side، timeout، خطای امن و تست واحد؛ در app.js فقط با `RESEND_API_KEY` و `MAHGOLD_EMAIL_FROM` فعال می‌شود
- [ ] تأیید واقعی دامنه فرستنده و تنظیم کلید در محیط staging/هاست؛ هیچ ایمیل واقعی در CI ارسال نشده است
- [ ] انتخاب و اتصال SMS provider؛ مسیر SMS فعلاً fail-closed است
- انتخاب و تأیید ارائه‌دهنده ایمیل/SMS و بررسی هزینه/دسترسی از هاست
- پیاده‌سازی adapterهای مستقل و قابل‌تعویض؛ ارسال فقط پس از commit و با الگوی outbox یا صف امن
- محدودیت نرخ، جلوگیری از enumeration، انقضا، مصرف یک‌باره، ضد replay و ثبت وضعیت تحویل بدون ذخیره OTP خام
- تست خطای ارائه‌دهنده، retry کنترل‌شده، کد منقضی/تکراری و throttle
- تا زمان تنظیم اسرار و تأیید ارسال واقعی، endpointها fail-closed باقی بمانند

### Stage 45A — هسته اعتبارسنجی امن رسانه (پیاده‌سازی اولیه در CI)
- [x] تشخیص MIME از امضای باینری واقعی؛ پذیرش محدود JPEG/PNG/WebP و رد SVG/GIF/فایل ناشناخته
- [x] محدودیت حجم، ابعاد و تعداد پیکسل؛ رد header خراب و ابعاد نامعتبر
- [x] تولید object key تصادفی سمت سرور و عدم استفاده از نام فایل کاربر
- [x] تست‌های واحد برای مسیرهای مجاز/غیرمجاز و محدودیت‌ها
- [ ] اتصال multipart با stream و سقف حافظه، ذخیره خارج از webroot و اطمینان از عدم اجرای فایل
- [ ] decode/re-encode و فشرده‌سازی واقعی با ابزار سازگار با نسخه Node/منابع هاست
- [ ] تست cache/MIME، حذف امن، retry و انتقال/manifest تصاویر؛ نیازمند دسترسی واقعی به storage و snapshot مجاز

### Stage 45 — رسانه و فایل‌های محصول
- انتقال فایل‌های واقعی تصاویر محصول از Supabase Storage به فضای محلی/موردتأیید هاست
- اعتبارسنجی نوع واقعی فایل، حجم، نام‌گذاری تصادفی، محدودیت ابعاد و جلوگیری از فایل اجرایی
- فشرده‌سازی/تولید اندازه‌های مناسب و ذخیره‌سازی خارج از مسیر اجرای کد
- بازنویسی URLها فقط در دیتابیس staging و تهیه manifest تطبیق فایل/محصول
- تست دسترسی، MIME، cache، حذف امن و شکست/تکرار آپلود
- هیچ URL نهایی نباید به Supabase Storage وابسته بماند

### Stage 46A — API پایه محتوای سایت (در CI)
- [x] خواندن عمومی singleton محتوای سایت بدون افشای فیلدهای مدیریتی
- [x] نوشتن ادمین با session + CSRF + MFA یک‌بارمصرف و scope مستقل
- [x] محدودیت JSON، رد HTML/script vectorهای متداول، audit قبل/بعد و منع DML مستقیم runtime
- [ ] تطبیق schema دقیق اسلایدها/گالری/ویژگی‌ها با داده منبع و آزمون XSS/URL در قرارداد فرانت‌اند

### Stage 46B — خواندن امن تنظیمات عمومی فروشگاه
- [x] endpoint عمومی فقط‌خواندنی برای نام فروشگاه، واحد پول و وضعیت عمومی منبع قیمت
- [x] حذف markup مالی و اسرار/جزئیات داخلی از projection عمومی
- [x] تست HTTP برای ردیف موجود و singleton خالی
- [ ] mutation تنظیمات مالی فقط پس از رفع blocker هم‌ارزی Stage 42

### Stage 46 — تنظیمات فروشگاه و محتوای سایت
- endpointهای کنترل‌شده برای تنظیمات، محتوا، اسلایدها و تصاویر ویژه
- schema validation، محدودیت HTML/URL و جلوگیری از XSS و open redirect
- audit و MFA برای تغییرات حساس
- حفظ دقیق UI/لوگو/رنگ/چیدمان نسخه منتشرشده؛ تغییر ظاهری خارج از دامنه مهاجرت است
- تست مجوزها و رگرسیون ساختاری/محتوایی

#### تکمیل رابط پنل ادمین (توسعه در شاخه، نصب Stage انجام نشده)
- [x] صفحه تنظیم نام عمومی فروشگاه با نشست مدیر و CSRF؛ فقط نام عمومی، بدون تغییر تنظیمات مالی یا نرخ طلا.
- [x] فهرست فقط‌خواندنی مشتریان با جست‌وجوی نام/تلفن/ایمیل و صفحه‌بندی؛ بدون ویرایش حساب، تغییر وضعیت یا دسترسی به تاریخچه سفارش.
- [x] نمایش لینک مشتریان در داشبورد و ثبت مسیرها در OpenAPI.
- [x] آزمون‌های HTTP/قرارداد و Chromium در CI سبز؛ PostgreSQL 13 non-superuser migration نیز موفق.
- [ ] نصب کنترل‌شده روی Stage و بررسی ورود مدیر/نمایش فهرست؛ هنوز انجام نشده است.
- قیمت‌گذاری خودکار و تغییر نرخ همچنان fail-closed باقی می‌ماند تا Stage 42 کامل و تأیید شود.

### Stage 47 — تکمیل سفارش و چرخه حیات کسب‌وکار
- مرور سرتاسری cart، customer checkout، guest checkout، order history، idempotency و snapshot قیمت
- تثبیت سیاست ارسال/هزینه ارسال و قواعد مرجوعی/لغو فقط بر اساس تصمیم مالک
- تضمین رزرو، مصرف، آزادسازی و انقضا دقیقاً یک‌بار در تمام مسیرها
- جلوگیری از تغییر مالک سفارش، quantity، قیمت یا status از کلاینت
- payment-disabled invariant در API، DB trigger و تست‌های CI حفظ شود
- تست‌های هم‌زمانی، replay، rollback و جداسازی مشتری/مهمان

### Stage 48 — API نهایی، قرارداد فرانت‌اند و رگرسیون
- تکمیل OpenAPI/قرارداد endpointها، کدهای خطا و نسخه‌بندی
- تطبیق درخواست/پاسخ API با فرانت‌اند فروشگاه و پنل ادمین بدون اتصال به Production
- تست موبایل/دسکتاپ، مسیرهای RTL، نشست، سبد، جزئیات محصول، خطاهای شبکه و بازگشت مرورگر
- بررسی امنیتی XSS/CSRF/CORS/IDOR/rate limit/request size/cookie flags
- تست عدم افشای اطلاعات مالی داخلی، secret، audit و داده سایر مشتریان

### Stage 49 — سخت‌سازی PostgreSQL و نقش‌های هاست
- تأیید عملی نسخه PostgreSQL مقصد و قابلیت‌های لازم روی هاست اشتراکی
- ایجاد دیتابیس staging مستقل و نقش‌های owner/runtime با حداقل دسترسی
- اجرای تمام migrationها از ابتدا با ترتیب قطعی و بررسی مالکیت اشیا، SECURITY DEFINER و search_path امن
- اثبات منع DDL، TRUNCATE، DELETE مستقیم و دسترسی غیرمجاز runtime
- تست connection limit، timeout، pool، reconnect و رفتار در قطع DB
- اگر هاست امکان ownership transfer یا pgcrypto را ندهد، توقف و بازطراحی مستند

### Stage 50 — استقرار آزمایشی جدا از فروشگاه
- ایجاد Node.js app و دیتابیس staging مجزا در cPanel؛ مسیر/دامنه staging مستقل
- تنظیم secrets از طریق پنل امن، نصب وابستگی‌ها و اجرای migrationها
- health/readiness، log redaction، خطایابی و graceful shutdown
- اجرای worker رزرو با cron آزمایشی و بررسی lock/retry/overlap
- عدم استفاده از دامنه اصلی و عدم جایگزینی فایل‌های فروشگاه فعلی

### Stage 51 — انتقال داده المان‌های مجاز
- تهیه snapshot read-only از فهرست مجاز: محصولات، دسته‌بندی‌ها، market quotes، تنظیمات، محتوای سایت
- تطبیق تعداد ردیف، شناسه‌ها، وضعیت فعال، موجودی، قیمت، ویژگی‌ها و timestampها
- انتقال فایل‌های رسانه و بررسی checksum/تعداد/پیوندها
- حذف کامل وابستگی به Supabase Storage در داده مقصد
- عدم انتقال orders، order_items، order events، reservations، auth.users، session، MFA و رکوردهای آزمایشی
- گزارش اختلاف و توقف در صورت عدم تطبیق؛ بدون حذف/اصلاح داده منبع

### Stage 52 — پشتیبان‌گیری و بازیابی بحران
- پشتیبان‌گیری رمزگذاری‌شده خارج از هاست با کلید مستقل
- سیاست retention و کنترل دسترسی/چرخش کلید
- آزمون restore کامل روی دیتابیس جدا و اندازه‌گیری زمان بازیابی
- تست خرابی فایل رسانه، خرابی دیتابیس و بازیابی تنظیمات
- ثبت runbook و معیارهای RPO/RTO واقع‌بینانه
- عدم اعلام آمادگی Production تا restore واقعی با موفقیت انجام شود

### Stage 53 — مراقبت عملیاتی و پایش
- cronهای quote sync و reservation worker با قفل/عدم هم‌پوشانی کنترل‌شده
- پایش سلامت API/DB، نرخ خطا، تأخیر، مصرف اتصال، stale quote و شکست ارسال OTP
- هشدار برای شکست cron، رشد غیرعادی خطا، رزروهای معوق و anomalyهای reconciliation
- چرخش secrets و برنامه پاسخ به رخداد
- logها بدون OTP، cookie، token، رمز، کلید یا داده پرداخت باشند

### Stage 54 — آزمون پذیرش نهایی و دروازه انتشار
- اجرای کل suite روی PostgreSQL 13.23 و Node runtime واقعی هاست
- آزمون end-to-end در staging با حساب‌های آزمایشی جدید و بدون پرداخت واقعی
- تست امنیت مستقل برای auth، MFA، IDOR، CSRF، injection، privilege escalation و replay
- تست عملکرد متناسب با محدودیت هاست اشتراکی
- تطبیق داده/رسانه و restore backup
- تأیید کتبی مالک برای هر تغییر Production؛ در غیر این صورت توقف در staging

### Stage 55 — برنامه cutover کنترل‌شده (فقط پس از مجوز صریح)
- تهیه نسخه پشتیبان نهایی و برنامه rollback قابل اجرا
- freeze کوتاه تغییرات کاتالوگ در پنجره انتقال، در صورت نیاز و با تأیید مالک
- انتقال آخرین snapshot مجاز و اعتبارسنجی checksum/row counts
- تغییر اتصال API/فرانت‌اند در پنجره مصوب، نه تغییر طراحی فروشگاه
- smoke test فوری و معیار rollback روشن
- Supabase تا پایان دوره پذیرش دست‌نخورده و به‌عنوان منبع بازگشت حفظ شود؛ حذف/خاموشی فقط با مجوز جداگانه

### Stage 56 — دوره پایش پس از cutover و بستن مهاجرت
- پایش خطاها، قیمت‌ها، موجودی، سفارش‌ها، OTP، cron و backup در دوره توافق‌شده
- تطبیق روزانه quote و reconciliation موجودی و بررسی audit
- رفع اشکالات بدون تغییر دامنه ظاهری فروشگاه
- تحویل runbook، معماری، متغیرهای محیطی (بدون مقدار secret)، بازیابی و راهنمای ادمین
- بستن پروژه فقط پس از پذیرش مالک و اثبات استقلال عملیاتی از Supabase

## وضعیت اجرایی به‌روزشده — ۳ دسامبر ۲۰۲۶

- Stage 43A (ذخیره‌سازی quote): migration 014، تابع upsert اتمیک، history خصوصی، endpoint داخلی با Bearer secret مستقل و تست‌های HTTP/PostgreSQL اضافه شده‌اند؛ هیچ repricing یا cron فعال نشده و تأیید نهایی منوط به CI سبز است.


- Stage 42A (زیرمرحله مدیریت دسته‌بندی): migration 013، endpointهای POST/PATCH، MFA scope `category.catalog`، audit و تست‌های PostgreSQL/HTTP اضافه شده‌اند؛ تا سبز شدن CI هنوز تأیید نهایی نشده است.

- Stage 40: پیاده‌سازی DB، endpoint ادمین، dry-run/apply، MFA scope، تست HTTP و PostgreSQL 13.23 موفق.
- Stage 41: endpointهای create/update زیورآلات دستی، soft deactivate از طریق `is_active=false`، MFA scope و audit خصوصی پیاده‌سازی و تست PostgreSQL/HTTP موفق؛ مدیریت CRUD دسته‌بندی هنوز باقی است.
- Stage 42: فرمول در سطح ترتیب/پایه درصد با inventory و golden cross-engine vectors تطبیق دارد؛ اما منبع exact trigger و rounding/NUMERIC casts بازیابی نشده است. Auto pricing و repricing عمداً بسته می‌مانند.
- Stage 43: adapter دریافت/اعتبارسنجی quote و تست‌ها پیاده‌سازی شده؛ persistence و repricing به Stage 42 وابسته‌اند.
- Stage 44: Resend email adapter و اتصال اختیاری به app پیاده‌سازی شده؛ فعال‌سازی واقعی منوط به verified sender و secretهای محیطی است؛ SMS هنوز provider ندارد.
- مراحل 45، 49 تا 56 به دسترسی/اطلاعات واقعی storage، هاست، DNS، snapshot داده، backup و مجوز cutover نیاز دارند؛ صرفاً با تغییر کد در GitHub قابل تکمیل نیستند.

## دروازه‌های توقف اجباری
1. ناسازگاری نسخه/قابلیت PostgreSQL هاست با migrationها.
2. نیاز برنامه runtime به superuser یا مجوزهای گسترده.
3. عدم امکان backup رمزگذاری‌شده و restore آزمایش‌شده.
4. اختلاف در داده‌های مجاز یا رسانه‌های گم‌شده.
5. هر مسیر ممکن برای پرداخت جعلی یا تغییر غیرمجاز قیمت/موجودی/سفارش.
6. نبود OTP provider معتبر یا secretهای امن.
7. شکست تست‌های CI یا staging.
8. نبود تأیید صریح مالک برای cutover.

## تعریف پایان پروژه
پروژه فقط وقتی «مهاجرت کامل» محسوب می‌شود که Stage 40 تا 56 با شواهد قابل بازبینی بسته شده باشند، سرویس مستقل در هاست واقعی staging و سپس Production تأیید شده باشد، فروشگاه و پنل رگرسیون را گذرانده باشند، backup/restore عملیاتی باشد و مالک cutover و پذیرش نهایی را صریحاً تأیید کرده باشد.


## وضعیت اجرایی Stage 45A — ۳ دسامبر ۲۰۲۶
هسته اعتبارسنجی رسانه در شاخه توسعه اضافه شده است؛ این فقط زیرمرحله کدنویسی/CI است و به‌معنای تکمیل Stage 45 نیست. آپلود واقعی، ذخیره روی هاست، فشرده‌سازی، انتقال Supabase Storage و بازنویسی URLها هنوز اجرا نشده‌اند. برای ادامه باید مسیر ذخیره‌سازی قابل‌نوشتن و خارج از مسیر اجرای کد و گزینه پردازش تصویر سازگار با هاست تأیید شود.


## وضعیت Stage 46A — ۳ دسامبر ۲۰۲۶
API پایه محتوای عمومی و mutation ادمین در شاخه توسعه اضافه شده است. این مرحله schema نهایی اسلاید/گالری و اتصال فرانت‌اند نیست؛ هیچ داده واقعی یا محتوای Production منتقل یا بازنویسی نشده است.


## وضعیت Stage 46B — API تنظیمات عمومی
endpoint فقط‌خواندنی در شاخه توسعه اضافه شد؛ هیچ تغییر تنظیمات مالی یا محتوای Production انجام نشده است.


## وضعیت بسته کاری بعدی — ۳ دسامبر ۲۰۲۶

### Stage 45B — هسته ذخیره‌سازی جریانی خصوصی (CI موفق)
- [x] دریافت stream با سقف بایت و backpressure؛ جلوگیری از buffer نامحدود
- [x] نوشتن موقت با مجوز فایل خصوصی 0600 در دایرکتوری خارج از webroot
- [x] اعتبارسنجی امضای باینری و ابعاد پس از دریافت کامل؛ انتشار اتمیک با نام تصادفی و بدون overwrite
- [x] پاک‌سازی فایل موقت در شکست/ورودی بیش‌ازحد و تست مسیر storage داخل webroot
- [x] تست‌های Node.js در GitHub Actions run 299 موفق و کل suite PostgreSQL 13.23 موفق
- [ ] اتصال این هسته به route ادمین و multipart parser جریانی با احراز هویت/CSRF/MFA
- [ ] decode/re-encode و فشرده‌سازی واقعی؛ هنوز هیچ کتابخانه پردازش تصویر به وابستگی‌ها اضافه نشده
- [ ] آزمون cache/MIME، حذف امن، retry و بازیابی فایل

شواهد: Commit e9c42bbb5cde693a8cfe6b0ec60f73adbafd8db9 و Commit تست c7f0e5ae51f2b4df723eff9925484eed4fa30f28؛ CI run 299: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47048578745

Stage 45B فقط هسته ذخیره‌سازی جریانی را پوشش می‌دهد و به‌معنای تکمیل آپلود فرانت‌اند، multipart یا فشرده‌سازی نیست. Stage 44 همچنان بدون ارسال واقعی و Stage 46B فقط در سطح projection عمومی تنظیمات باقی می‌ماند.


## وضعیت بسته کاری — Stage 45C و Stage 46C (۳ دسامبر ۲۰۲۶)

### Stage 45C — آپلود امن Multipart (تست کامل در CI)
- [x] route POST /api/admin/media با یک فیلد فایل مجاز به نام file
- [x] نشست مدیر، CSRF و MFA یک‌بارمصرف با scope مستقل media.upload
- [x] دریافت جریانی با backpressure و سقف ۸ MiB؛ عدم تجمیع کل فایل در حافظه
- [x] اعتبارسنجی امضای باینری و ابعاد از فایل موقت؛ MIME و نام فایل ارسالی غیرقابل اعتمادند
- [x] فقط JPEG، PNG و WebP؛ رد SVG، HTML، GIF و ورودی خراب
- [x] دایرکتوری خارج از webroot با مجوز 0700 و فایل نهایی با 0600؛ کلید تصادفی UUID و انتشار اتمیک بدون overwrite
- [x] audit خصوصی PostgreSQL با revalidation نشست مدیر و محدودیت metadata؛ حذف فایل در صورت شکست ثبت audit
- [x] تست‌های HTTP/API و PostgreSQL 13.23 موفق در CI شماره 317، 326 و 327
- [ ] تنظیم مسیر ذخیره‌سازی در هاست staging؛ نیازمند مسیر مطلق قابل‌نوشتن خارج از webroot
- [ ] decode/re-encode و فشرده‌سازی واقعی، سرویس‌دهی امن فایل، cache/MIME، حذف و retry
- [ ] انتقال رسانه‌های مجاز از Supabase Storage و تطبیق manifest/checksum

شواهد CI:
- https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47050079021
- https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47050679295
- https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47050703721

### Stage 46C — امنیت URL محتوای سایت و تنظیمات عمومی (تست کامل در CI)
- [x] اعتبارسنجی URLهای href, url, src, image, image_url و link
- [x] رد schemeهای خطرناک، HTTP ناامن، URLهای protocol-relative، credentials در URL و traversal مسیر
- [x] اجازه مسیرهای داخلی امن و لینک خارجی HTTPS معتبر
- [x] افزودن PATCH /api/admin/store-settings فقط برای نام عمومی فروشگاه؛ بدون اجازه تغییر markup، currency یا وضعیت provider
- [x] MFA scope مستقل store_settings.public، CSRF، allow-list دقیق فیلدها و محدودیت طول/کاراکتر
- [x] تابع PostgreSQL اتمیک با اعتبارسنجی نشست و MFA یک‌بارمصرف و audit خصوصی before/after
- [x] تست HTTP و PostgreSQL 13.23 برای scope اشتباه، replay، ورودی نامعتبر و منع DML مستقیم موفق

محدودیت‌های باقی‌مانده Stage 46:
- schema دقیق فیلدهای اسلاید، گالری، پیشنهادهای ویژه و ویژگی‌ها هنوز به قرارداد واقعی فرانت‌اند نیاز دارد؛ تا آن زمان ساختار آزاد JSON فقط با محدودیت‌های امنیتی نگهداری می‌شود.
- اتصال پنل ادمین و فروشگاه به endpointها و آزمون رگرسیون UI هنوز انجام نشده است.
- تنظیمات مالی و فرمول قیمت‌گذاری عمداً خارج از این مرحله باقی مانده‌اند.

هیچ Production، main، Supabase، دامنه، فروشگاه منتشرشده یا داده واقعی تغییر نکرده است. مسیر ذخیره‌سازی رسانه هنوز روی هاست واقعی تنظیم نشده و هیچ فشرده‌سازی یا انتقال واقعی فایل اجرا نشده است.


## وضعیت بسته کاری Stage 45D — ۳ دسامبر ۲۰۲۶

### Stage 45D — سرویس‌دهی عمومی رسانه با metadata ممیزی‌شده (CI موفق)
- [x] migration شماره 018: تابع محدود SECURITY DEFINER برای خواندن metadata فقط از رکوردهای ثبت‌شده در `media_upload_audit`
- [x] نقش runtime فقط EXECUTE تابع را دارد و SELECT مستقیم جدول خصوصی ممنوع است
- [x] مسیر `GET /media/:key` فقط UUID با پسوند jpg/png/webp را می‌پذیرد؛ مسیرهای نامعتبر و رسانه ثبت‌نشده پاسخ یکسان 404 می‌گیرند
- [x] بازکردن فایل بدون دنبال‌کردن symlink، کنترل regular-file و تطبیق byte length با audit
- [x] MIME ثابت از metadata دیتابیس، `nosniff`، CSP محدود، ETag، cache immutable و غیرفعال‌بودن Range
- [x] محدودیت نرخ برای خواندن رسانه و عدم افشای مسیر فایل یا جزئیات DB
- [x] public read به‌صورت پیش‌فرض خاموش است و فقط با `MAHGOLD_MEDIA_PUBLIC_READ_ENABLED=1` mount می‌شود
- [x] تست HTTP/Node و PostgreSQL 13 برای کلید نامعتبر، traversal، فایل symlink، فایل بدون audit و مرز دسترسی runtime
- [x] CI شماره 344 موفق: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47052645704
- [ ] فعال‌سازی روی هاست ممنوع تا تکمیل decode/re-encode و آزمون فایل‌های واقعی در staging
- [ ] اتصال UI گالری/اسلایدر و انتقال رسانه‌های موجود همچنان باز است

Commit تست‌شده: `6e9b00ca4a1b3a64e9707cf2d2820efea3fade60`.
این بسته فقط در شاخه توسعه و PostgreSQL دورریختنی CI اجرا شده است؛ هیچ storage واقعی، دامنه، فروشگاه منتشرشده یا Supabase تغییر نکرده است.


## Stage 45E — رمزگشایی، پاک‌سازی و بازتولید تصویر (CI موفق)

- [x] افزودن Sharp/libvips به وابستگی‌های API مستقل (Node.js >=18)
- [x] رمزگشایی واقعی ورودی JPEG/PNG/WebP بعد از بررسی signature و ابعاد
- [x] رد ورودی غیرقابل رمزگشایی، تصویر چندفریمی و تصویر خارج از سقف پیکسل
- [x] اعمال EXIF orientation و resize متناسب تا 2400×2400
- [x] تبدیل همه ورودی‌های مجاز به WebP با quality 82 و بدون انتقال metadata منبع
- [x] بازخوانی و تأیید خروجی WebP، تک‌فریمی بودن، ابعاد و اندازه قبل از انتشار اتمیک
- [x] حذف فایل موقت منبع و خروجی در مسیر موفق/شکست؛ audit فقط مشخصات derivative را ثبت می‌کند
- [x] تست‌های Node/API با تصاویر decodeشدنی واقعی، خروجی WebP و payload الحاقی؛ CI کامل سبز
- [ ] آزمون سازگاری Sharp روی Node runtime و سیستم‌عامل واقعی هاست staging؛ هنوز مسیر storage واقعی تنظیم نشده
- [ ] اتصال پنل ادمین به API مستقل؛ فایل `index.html` فعلی یک bundle بزرگ تک‌فایلی و هنوز قرارداد فرانت‌اند جداگانه‌ای برای این مهاجرت تعریف نشده است
- [ ] انتقال رسانه‌های موجود فقط پس از تهیه manifest read-only و دسترسی کنترل‌شده به Storage منبع

Commit تست‌شده: `c0706a4667cb31021748eb095018253a32c2099f`.
CI شماره 353: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47053472280

این موفقیت فقط پردازش تصویر را در محیط CI ثابت می‌کند؛ سازگاری binaryهای Sharp، دسترسی filesystem و فعال‌سازی روی هاست واقعی هنوز اثبات نشده‌اند.


## Stage 45F/45G — backend media gallery lifecycle (implemented on development branch)

- [x] Add an administrator-only, cursor-paginated media inventory API and individual metadata endpoint.
- [x] Add a dedicated `media.delete` MFA scope; deletion also requires CSRF and the authenticated administrator session.
- [x] Refuse deletion when an object key is referenced by product data or site-content JSON.
- [x] Tombstone deleted audit entries so public media lookup stops immediately; preserve audit history and append a separate deletion-actor audit record.
- [x] Unlink only the server-generated WebP object key inside the configured private media directory; report cleanup-pending state if unlink fails.
- [x] Add PostgreSQL 13 migration 019, API router tests, app mounting and CI application/re-run steps.
- [x] Add a standalone Persian RTL admin gallery page at `/admin/media-gallery` with OTP/TOTP login, secure upload, list, copy URL and MFA-gated delete.
- [ ] Add a navigation entry inside the existing monolithic admin panel and wire slider/category/special-offer content fields. The published storefront bundle remains intentionally untouched pending a focused source review.
- [ ] Verify Sharp/libvips and private filesystem permissions on the actual staging host; no production path is configured.
- [ ] Perform a read-only media manifest and migration rehearsal before any legacy media transfer.


## وضعیت بسته کاری Stage 46D — ویرایشگر محتوای مستقل (۳ دسامبر ۲۰۲۶)

- [x] صفحه مستقل فارسی `/admin/site-content-editor` با ورود ایمیل OTP و TOTP بک‌اند مستقل
- [x] خواندن محتوای عمومی از `GET /api/site-content`
- [x] ذخیره محتوای JSON از طریق `PATCH /api/admin/site-content` با CSRF و MFA یک‌بارمصرف `store_content.write`
- [x] بارگذاری تصویر در همان صفحه از مسیر امن رسانه و ساخت URL مطلق API
- [x] لینک متقابل بین ویرایشگر محتوا و گالری مستقل
- [ ] اتصال renderer فروشگاه به API مستقل؛ فایل فعلی `index.html` هنوز یک bundle قدیمی متصل به Supabase است و عمداً دست‌نخورده باقی مانده
- [ ] پیاده‌سازی نمایش واقعی پیشنهادهای ویژه در storefront و آزمون رگرسیون دسکتاپ/موبایل


### شواهد Stage 46D
- CI شماره 404 موفق: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47061313886
- تست syntax و قرارداد UI و مجموعه رگرسیون PostgreSQL 13 موفق.


## وضعیت اجرایی به‌روزشده — ۴ دسامبر ۲۰۲۶

### Stage 43F تا 43J
- [x] Stage 43F–43J پیاده‌سازی و شواهد آزمون ثبت شد؛ Stage 43J با CI شماره 688 سبز شد.
- [x] اجرای کامل workflow پس از ثبت گزارش نیز در CI شماره 689 سبز شد.
- [x] Stage 43J شامل handoff یک‌بارمصرف با MFA از نرخ دستی به مشاهده بعدی Talasanj، audit، repricing اتمیک و rollback است.
- [ ] هیچ migration از 022 تا 025 روی دیتابیس واقعی اجرا نشده است؛ همه همچنان Draft هستند.

### Stage 42 — بازیابی فرمول قیمت‌گذاری
- [x] یک snapshot تاریخی storefront در Library بررسی شد و ترتیب فرمول پیش‌نمایش مرورگر ثبت شد: پایه طلا، اجرت، سود فروشنده، حق‌العمل، مالیات و گردکردن نهایی با `Math.round`.
- [ ] این کد فقط پیش‌نمایش سمت مرورگر است و منبع قطعی trigger/function دیتابیس نیست.
- [ ] بدنه تابع/trigger واقعی PostgreSQL، typmod و castهای میانی و golden vectorهای خروجی DB هنوز در دسترس نیستند.
- [ ] تا بازیابی مدرک authoritative، automatic pricing و repricing عمومی fail-closed باقی می‌مانند.

### مرزهای بعدی قابل اجرا و موانع خارجی
- Stage 44: adapter ایمیل آماده است؛ تأیید دامنه فرستنده و secret محیط staging و انتخاب SMS provider نیازمند دسترسی/تصمیم بیرونی است.
- Stage 45: هسته upload، Sharp و gallery backend در CI وجود دارد؛ تست runtime واقعی، مسیر filesystem هاست و انتقال فایل‌های Supabase نیازمند دسترسی هاست/storage است.
- Stage 46: editor و gallery مستقل وجود دارند؛ schema نهایی باید با محتوای واقعی منبع تطبیق داده شود و renderer فروشگاه فقط در محیط preview مستقل آزمایش شود؛ storefront منتشرشده دست‌نخورده می‌ماند.
- Stage 47–48: نیازمند ممیزی قرارداد سرتاسری سفارش و اتصال فرانت‌اند مستقل در محیط جدا هستند؛ پرداخت همچنان غیرفعال است.
- Stage 49–56: به تأیید نقش‌ها/نسخه واقعی PostgreSQL هاست، storage، secrets، backup/restore، snapshot داده و مجوز صریح cutover نیاز دارند؛ از طریق CI به‌تنهایی قابل تکمیل نیستند.

**محدودیت ثابت:** هیچ تغییری در `main`، فروشگاه منتشرشده، Supabase واقعی، Production، هاست، Cloudflare، DNS یا Secrets انجام نشده است. پرداخت غیرفعال و TinyFish استفاده‌نشده باقی می‌ماند.


## پیشرفت تکمیلی — Stage 47A تا 48C — ۴ دسامبر ۲۰۲۶

### Stage 47A — قرارداد خطاهای Checkout
- [x] آزمون HTTP برای نگاشت خطاهای موجودی ناکافی، محصول ناموجود، overflow مبلغ، تعارض idempotency و بسته‌بودن parity قیمت‌گذاری به پاسخ‌های پایدار و غیرحساس اضافه شد.
- [x] پاسخ‌های داخلی PostgreSQL به مشتری نشت نمی‌کنند.
- [x] CI شماره 695 موفق: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47366055798

### Stage 48A/48B — ممیزی و کنترل drift قرارداد API
- [x] موجودی مسیرهای واقعی API مستقل از روی routerها و mountهای Express تهیه شد: مشتری، مهمان، مدیر، سفارش، رسانه، محتوا و عملیات داخلی.
- [x] شرایط mount وابسته به secret و storage در سند مشخص شد؛ مسیر sync طلاسنج به‌درستی خارج از /api ثبت شد.
- [x] تست‌های static قرارداد اضافه شد تا مسیرهای سند با routerها و mountهای واقعی تطبیق داشته باشند.
- [x] اجرای صریح تست قرارداد در CI اضافه شد؛ CI شماره 700 موفق: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47367630129
- [x] CI شماره 696 و 697 نیز برای inventory و اصلاح مستندات موفق بودند.
- [ ] تولید OpenAPI 3.1 machine-readable و آزمون schema درخواست/پاسخ هنوز باقی است.

### Stage 48C — تطبیق صف سفارش مدیر با state machine دیتابیس
- [x] آزمون UI اضافه شد که transitionهای قابل انتخاب را با state machine PostgreSQL و allow-list API تطبیق می‌دهد.
- [x] فیلتر paid فقط برای مشاهده سفارش‌های موجود است؛ UI هیچ transition جدیدی به وضعیت paid ارائه نمی‌کند و پرداخت همچنان غیرفعال است.
- [x] خطای ناپایدار تست رقابت هم‌زمان manual/provider اصلاح شد: اگر نرخ دستی ابتدا commit شود، observation قدیمی طلاسنج با out_of_order یک نتیجه مورد انتظار است و آزمون آن را به‌عنوان race نامعتبر نمی‌شمارد.
- [x] CI شماره 699 موفق پس از اصلاح race: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47367597640
- [x] CI شماره 702 موفق با تست state machine و تمام jobها: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47368001826

### باقی‌مانده Stage 47–48
- [ ] اتصال و آزمون browser end-to-end در محیط preview ایزوله، بدون تغییر storefront منتشرشده.
- [ ] OpenAPI 3.1 کامل با schema دقیق body/response و تولید/اعتبارسنجی قرارداد.
- [ ] آزمون واقعی email/SMS و جریان ورود فقط پس از فراهم‌شدن secrets و تأیید provider.
- [ ] هیچ کدام از این تست‌های CI به‌معنای فعال‌شدن پرداخت یا انتشار production نیستند.

**مرز ایمنی:** تمام commitها در mahgold-independent-backend-migration بوده‌اند. هیچ تغییر در main، storefront منتشرشده، Supabase واقعی، Production، هاست، Cloudflare، DNS یا Secrets انجام نشده است.


### Stage 47B — قرارداد خطاهای Guest Checkout
- [x] آزمون HTTP برای نگاشت خطاهای کمبود موجودی، محصول ناموجود، overflow، تعارض idempotency و بسته‌بودن parity قیمت‌گذاری در guest checkout اضافه شد.
- [x] پاسخ‌های خطا فقط کدهای عمومی و غیرحساس را برمی‌گردانند؛ جزئیات داخلی DB افشا نمی‌شود.
- [x] CI شماره 704 موفق: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47368516205

### Stage 48D — OpenAPI 3.1 (در حال تکمیل، ۴ دسامبر ۲۰۲۶)
- [x] پیش‌نویس machine-readable در `migration/api-v2/openapi.yaml` ایجاد شد.
- [x] مسیرها و متدها با Routerهای نصب‌شده تطبیق داده می‌شوند؛ CI شماره 709 موفق: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47369969018
- [x] Schemaهای منبع‌محور OTP مشتری، وضعیت سفارش مدیر، نرخ دستی، handoff طلاسنج و تغییر نام فروشگاه اضافه شدند.
- [x] Header مربوط به MFA step-up در قرارداد برای عملیات حساس ثبت شد.
- [x] آزمون‌های قرارداد برای وجود Schemaها و Headerهای امنیتی اضافه شدند.
- [ ] CI شماره 710 و 711 پس از آخرین تغییرات Schema/تست باید سبز شوند.
- [ ] Schema دقیق سایر بدنه‌های مدیریتی، خروجی‌های داده‌محور و اعتبارسنجی parser استاندارد OpenAPI هنوز باقی است.
- [ ] Stage 48E: Browser E2E در Preview مستقل پس از تکمیل قرارداد.

**مرز اجرا:** فقط شاخه توسعه؛ بدون تغییر main، storefront منتشرشده، دیتابیس واقعی، هاست، Cloudflare یا Secrets. پرداخت غیرفعال است.
