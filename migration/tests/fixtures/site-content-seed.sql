-- Recovered Mahgold site-content seed.
-- CI regression fixture only; never run against Stage or production.
-- Inserts only when public.site_content id=1 is absent and refuses overwrites.

BEGIN;

DO $mahgold_site_content_seed$
DECLARE
  v_seed jsonb := $mahgold_seed_json${ 
  "top1": "ارسال امن و بسته‌بندی ویژه ✦",
  "top2": "پشتیبانی مه‌گلد ✦ همراه انتخاب شما",
  "phone": "شماره تماس: به‌زودی",
  "footer": "زیورآلات طلا",
  "slogan": "طلایی به زیباییِ لحظه‌های تو",
  "address": "نشانی: به‌زودی اعلام می‌شود",
  "specials": [
    {"sub":"نگاهی به سرویس‌های طلا","image":"https://images.unsplash.com/photo-1599459183200-59c7687a0277?auto=format&fit=crop&w=900&q=88","title":"هدیه‌ای برای همیشه","kicker":"انتخابی ماندگار","category":"سرویس طلا"},
    {"sub":"دستبندهایی برای استایل روزانه","image":"https://images.unsplash.com/photo-1611652022419-a9419f74343d?auto=format&fit=crop&w=900&q=88","title":"زیبایی در سادگی","kicker":"ظرافت هر روز","category":"دستبند"},
    {"sub":"انتخابی خاص از مجموعه انگشترها","image":"https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=900&q=88","title":"جزئیاتی که می‌درخشند","kicker":"درخشش متفاوت","category":"انگشتر"}
  ],
  "storeName": "مه گلد",
  "categories": ["همه زیورآلات","انگشتر","گردنبند","دستبند","النگو","گوشواره","آویز و پلاک","زنجیر","پابند","سرویس طلا","سایر زیورآلات"],
  "heroImages": [],
  "categoryImages": {}
}$mahgold_seed_json$::jsonb;
  v_existing jsonb;
BEGIN
  SELECT content INTO v_existing FROM public.site_content WHERE id=1 FOR UPDATE;
  IF FOUND THEN
    IF v_existing IS DISTINCT FROM v_seed THEN
      RAISE EXCEPTION 'site_content id=1 exists with different content; refusing overwrite';
    END IF;
    RAISE NOTICE 'site_content id=1 already matches seed; no change made';
  ELSE
    INSERT INTO public.site_content(id,content) VALUES(1,v_seed);
    RAISE NOTICE 'site_content seed inserted';
  END IF;
END;
$mahgold_site_content_seed$;

COMMIT;

-- Regression workflow consumes this fixture only in a disposable PostgreSQL service.
