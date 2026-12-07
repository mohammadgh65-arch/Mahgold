# Mahgold — New Chat Handoff

## For the user
If this chat reaches its limit, open a new chat **inside the same Mahgold project** and paste this exact message:

> ادامه پروژه مه‌گلد را از روی فایل‌های مرجع GitHub ادامه بده. ابتدا شاخه `mahgold-independent-backend-migration` را بررسی کن و به‌ترتیب `PROJECT_STATE.md`، `WORK_LOG.md`، `TEST_REGISTRY.md` و `migration/api-v2/README.md` را بخوان. آخرین Commit و CI را تازه بررسی کن. کارهای ثبت‌شده و تست‌های موفق را بی‌دلیل تکرار نکن. مستقیم از اولین کار باز و قابل‌اجرا ادامه بده. فقط روی شاخه توسعه کار کن؛ به `main`، نسخه منتشرشده فروشگاه، Supabase و داده‌های مشتریان دست نزن. مقصد استقرار Bia2Host است و درگاه پرداخت باید غیرفعال بماند.

No need to re-explain the hosting, database, project history or constraints.

## For the assistant
1. Read `PROJECT_STATE.md` first, then `WORK_LOG.md`, `TEST_REGISTRY.md`, and the detailed `migration/api-v2/README.md`.
2. Fetch the current branch HEAD and latest relevant CI. Do not rely on the SHA recorded in an older chat.
3. Read `docs/PROJECT_AUDIT_2026-12-08.md` for the latest storefront/API gap audit and prioritized remediation plan.
4. Check recent commits and the actual tree before modifying anything.
5. Choose the first genuinely open item in `PROJECT_STATE.md`; do not rerun completed tests unless their recorded retest trigger applies.
6. Keep all work on `mahgold-independent-backend-migration`.
7. Append a truthful entry to `WORK_LOG.md`, update `TEST_REGISTRY.md` only with evidence, and update `PROJECT_STATE.md` after each meaningful checkpoint.
8. Do not claim Bia2Host deployment, live DB changes, or production readiness without direct evidence. Current connected tools do not provide cPanel/File Manager access.
