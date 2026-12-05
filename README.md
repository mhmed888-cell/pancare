# PANCARE — المنصة الرقمية المؤسسية

منصة مؤسسية متكاملة لمنظمة PANCARE: الموقع العام (عربي/إنجليزي، RTL/LTR)، معرض صور
بألبومات وLightbox، صفحات مشاريع، خريطة GIS تفاعلية، أخبار وقصص نجاح وتقارير وشركاء،
ولوحة إدارة (CMS) بصلاحيات ومراجعة نشر قبل النشر.

- Node.js 20+ / Express + EJS
- تخزين المحتوى: **PostgreSQL** عند تعيين `DATABASE_URL`، وإلا مخزن JSON محلي كاحتياطي
- خريطة: Leaflet + OpenStreetMap، مع طبقة PostGIS اختيارية للتحليل الجغرافي

---

## 1. التشغيل

```bash
npm ci
npm start            # http://localhost:3000
```

`PORT` يحدد المنفذ، والخادم يستمع دائمًا على `0.0.0.0` ليعمل داخل الحاويات.

أول تشغيل: افتح `/admin/setup` لإنشاء حساب Super Admin الأول، ثم `/admin/login`.

---

## 2. متغيرات البيئة

| المتغير | مطلوب | الوصف |
| --- | --- | --- |
| `PORT` | لا (3000) | منفذ HTTP. |
| `DATABASE_URL` | للقاعدة | سلسلة اتصال PostgreSQL/Supabase (استخدم IPv4 session pooler على 5432). بدونه يعمل التطبيق على مخزن JSON. |
| `SUPABASE_DB_CA_CERT` | لا | شهادة PEM للتحقق الصارم من TLS عند الاتصال بـ Supabase. |
| `DATA_DIR` | لا | مجلد ملفات المحتوى والوسائط في وضع JSON (افتراضيًا `data/`). |

المفتاح `SUPABASE_ANON_KEY`/`SUPABASE_URL` غير مستخدم في الواجهة الأمامية: الواجهة لا
تتصل بقاعدة البيانات مباشرة، ولا تُضمَّن أي مفاتيح سرية في المتصفح.

---

## 3. قاعدة البيانات (PostgreSQL / Supabase)

```bash
DATABASE_URL=postgres://user:pass@host:5432/db npm run db:migrate            # المخطط
DATABASE_URL=... npm run db:migrate -- --postgis                            # + طبقة PostGIS
DATABASE_URL=... npm run db:verify                                          # تحقق فعلي من المخطط وRLS
```

- `db/schema.sql`: الجداول `content` (كل عناصر CMS مع `status`/`published` كأعمدة حقيقية)،
  `app_users`، `app_sessions`، `audit_log`، `media` (الصور كـ `bytea`)، `messages`، `app_settings`.
  كل البيانات مكتوبة بـ `if not exists`، فإعادة التنفيذ آمنة.
- **RLS مفعّل على كل الجداول**: الزائر (`anon`) يرى المحتوى المنشور فقط، لا يقرأ الحسابات
  أو رموز الجلسات، ولا يستطيع الإدراج. `content_manager` وما فوق يرى المسودات ويوافق على النشر.
  الدور الفعلي يُقرأ من `pancare.role` أو من JWT في Supabase.
- الجلسات محفوظة في `app_sessions`، لذلك يبقى تسجيل الدخول بعد إعادة التشغيل أو مع أكثر من نسخة.
- الوسائط المرفوعة تُكتب على القرص **وفي** جدول `media`، فلا تُفقد عند إعادة إنشاء الحاوية.

### النسخ الاحتياطي والاستعادة

```bash
npm run db:backup                 # تصدير JSON لكل المجموعات إلى backups/
npm run db:backup -- --sql        # مع pg_dump إن توفر
npm run db:restore -- backups/pancare-content-<stamp>.json
npm run db:restore -- backups/pancare-<stamp>.sql
```

ملف JSON يعمل مع المخزنين، لذا يمكن استعادته في مشروع Supabase جديد أو في المخزن المحلي.

---

## 4. ما هو مُثبت وما يحتاج إعدادًا خارجيًا

**مُثبت في بيئة التطوير:**

- `npm test`: حفظ المحتوى والموافقة على النشر والحذف والرسائل والحسابات، ثم **إعادة تحميل في
  عملية Node جديدة** للتأكد من عدم فقد أي شيء بعد إعادة التشغيل.
- `npm run db:verify`: يُنفّذ `db/schema.sql` مرتين على محرك PostgreSQL حقيقي ويتحقق من
  الجداول، تفعيل RLS على الجميع، 16 سياسة، أن `anon` يرى المنشور فقط ولا يقرأ الحسابات/الجلسات
  ولا يُدرج، وأن `content_manager` يرى المسودات، مع bytea للوسائط وحفظ التدقيق/الرسائل/الجلسات.
- `node scripts/smoke.mjs`: كل المسارات العامة ومدخلات الإدارة والوسائط المشار إليها.

**يحتاج إعدادًا خارجيًا (لا يمكن محاكاته):**

1. ربط مشروع Supabase: Settings → Supabase → Verify database connection، ثم `npm run db:migrate`.
   بدون ذلك يعمل الموقع على مخزن JSON (يبقى داخل الحاوية، ويُفقد عند إعادة النشر بدون قرص).
2. تثبيت إضافة PostGIS على الخادم لتفعيل `db/postgis.sql` (Supabase يدعمها). الخريطة نفسها
   تعمل بدونها لأن الإحداثيات تأتي من صفوف المحتوى.
3. النسخ الاحتياطي المجدول: `npm run db:backup` من cron أو Supabase PITR.
