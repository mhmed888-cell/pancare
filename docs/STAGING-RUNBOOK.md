# PANCARE — مراجعة ما قبل اختبار Supabase Staging

**التاريخ:** مراجعة قراءة-فقط، بلا أي اتصال بقاعدة بيانات حقيقية، وبلا تنفيذ migrations أو إنشاء حسابات أو حذف أو ترحيل.
**النطاق المنفَّذ:** تدقيق الكود + إضافة قواعد ملكية + اختبارات صلاحيات + فحص أسرار. لم يُلمس أي مشروع Supabase أو بيئة إنتاج.

---

## 0. ملاحظة على نطاق الطلب

الطلب يشير إلى `pancare-data.js` وملفات `migrations`. في هذا المستودع:

- **`pancare-data.js` غير موجود.** طبقة البيانات الفعلية هي:
  - `server/db.js` — محوّل PostgreSQL (يُفعَّل عند وجود `DATABASE_URL`).
  - `server/store.js` — واجهة التخزين الموحّدة (JSON على القرص أو PostgreSQL).
  - `db/schema.sql` — المخطط الوحيد.
- **لا يوجد مجلد `db/migrations/`.** المخطط يُطبَّق عبر `npm run db:migrate` من `db/schema.sql`، وكل عبارة فيه idempotent (يمكن إعادة تشغيله بأمان).

لذلك دُقّقت الدوال الفعلية في `server/db.js` مقابل `db/schema.sql`.

---

## 1. مطابقة الجداول والحقول (نتيجة التدقيق)

| جدول في `db/schema.sql` | الحقول | استخدامه في `server/db.js` | النتيجة |
|---|---|---|---|
| `content` | `id, collection, data, status, published, created_by*, created_at, updated_at` | `loadDocument`, `saveContent`, `replaceDocument`, `deleteContent` | ✅ مطابق (بعد إضافة `created_by`) |
| `app_users` | `id, email, name, role, password_hash, active, created_at, updated_at` | `saveUser`, `deleteUser`, `loadDocument` | ✅ مطابق |
| `audit_log` | `id, actor, action, collection, item, at` | `saveAudit`, `loadDocument` | ✅ مطابق |
| `media` | `id, filename, mime, size_bytes, body, uploaded_by, created_at` | `saveMedia` | ✅ مطابق |
| `messages` | `id, data, read, created_at` | `saveMessage`, `loadDocument` | ✅ مطابق |
| `app_settings` | `key, value` | `saveSetting`, `loadDocument` | ✅ مطابق |
| `app_sessions` | `token, user_id, role, csrf, expires_at` | `saveSession`, `loadSession`, `deleteSession` | ✅ مطابق |

`*` عمود `created_by` أُضيف في هذه المراجعة (انظر §4). أسماء الحقول داخل `data` (jsonb) تتبع تعريفات `RESOURCES` في `server/app.js`، وهي لا تحتاج مطابقة SQL لأنها محتوى حر.

**تحقق آلي:** `node scripts/db-verify.mjs` يفحص الآن أن أعمدة `content` تطابق ما يستخدمه المحوّل فعليًا.

---

## 2. سياسات RLS والحذف

السياسات في `db/schema.sql` (16 سياسة، RLS مفعّل على كل الجداول):

| الدور (`pancare.role`) | قراءة المحتوى | إدراج | تعديل | حذف |
|---|---|---|---|---|
| `anon` (عام) | المنشور فقط | ✗ | ✗ | ✗ |
| `editor` | كل المحتوى | ✗ عبر RLS | ✗ | ✗ |
| `content_manager` | الكل | ✓ | ✓ | ✓ |
| `admin` / `super_admin` | الكل | ✓ | ✓ | ✓ |

**نتيجة مهمة يجب معرفتها قبل Staging:** خادم التطبيق يتصل بـ `DATABASE_URL` بدور متميز **يتجاوز RLS بالكامل** (تعليق صريح في `server/db.js`). أي أن:

- RLS يحمي الوصول المباشر عبر مفتاح `anon`/`authenticated` أو `psql` — وهذا ما يثبته `db-verify`.
- صلاحيات لوحة التحكم تُفرض في **كود التطبيق** (`auth.hasRole`, `canEdit`, `deleteMin`, `requireRole('content_manager')`) وليس في RLS.

الخلاصة: لا يوجد تجاوز لسياسات RLS من جهة المفتاح العام، لكن RLS **ليس** خط الدفاع الوحيد ولا يكفي وحده؛ الاختبارات في §3 تغطي الطبقة التطبيقية، و`db-verify` يغطي طبقة القاعدة.

**الأرشفة والاسترجاع:** لا توجد أرشفة (soft delete) في التطبيق — الحذف نهائي. الاسترجاع الوحيد هو `db:restore` / `/admin/import` عبر `replaceDocument` (حذف كل المحتوى ثم إعادة إدراجه داخل معاملة واحدة). العلاقات بين المشاريع والصور والمواقع مخزّنة **داخل الصف نفسه** (`project`, `album`)، لذلك تبقى سليمة بعد الاسترجاع.

**ثغرة أُغلقت في هذه المراجعة:** الحذف النهائي لمشروع كان يترك صفوفًا تشير إلى `slug`/`id` غير موجود (روابط يتيمة). أُضيف `detachReferences()` في `server/app.js` لتصفير المرجع في `images/locations/news/reports` عند حذف المشروع أو الألبوم، مع إبقاء الصفوف التابعة نفسها.

---

## 3. اختبارات الصلاحيات المضافة

`tests/permissions.test.js` — 4 اختبارات عبر HTTP حقيقي على `DATA_DIR` مؤقت (لا قاعدة بيانات، لا شبكة):

1. **viewer** لا يستطيع الإنشاء (403) ولا التعديل (403) ولا الحذف (403)، والسجل يبقى كما هو.
2. **editor** لا يستطيع الحذف (403)، ولا الموافقة على النشر (403)، وحتى إرسال `status=published` يدويًا في النموذج لا ينشر (يبقى `draft`).
3. **editor** لا يستطيع تقديم **مسودة أنشأها مستخدم آخر** للمراجعة (403)، بينما المالك يستطيع، ثم مدير المحتوى ينشرها فتصبح عامة (200).
4. حذف مشروع **يفصل** مراجع الصور التابعة له بدل تركها معلّقة.

**النتيجة:** `npm test` → **8/8 ناجح**.
**RLS:** `node scripts/db-verify.mjs` → **16/16 ناجح**، ومنها: `editor` لا يعدّل (0 تغيير على صفوف منشورة)، `editor` لا يحذف (2 صفوف تبقى)، `content_manager` يحذف بنجاح.

---

## 4. تغييرات هذه المراجعة (كلها داخل المستودع، بلا قاعدة بيانات)

| الملف | التغيير |
|---|---|
| `db/schema.sql` | عمود `created_by` + فهرس + `alter ... if not exists` للتركيبات القائمة |
| `server/db.js` | قراءة/كتابة `created_by` في `loadDocument` و`saveContent` و`replaceDocument` |
| `server/app.js` | تسجيل مالك السجل عند الإنشاء؛ منع غير المدير من تقديم مسودة غيره للمراجعة (403)؛ `detachReferences()` عند الحذف |
| `tests/permissions.test.js` | مصفوفة الأدوار + الملكية + فصل العلاقات (جديد) |
| `scripts/db-verify.mjs` | فحص أعمدة `content`، ومنع المحرر من التعديل/الحذف، وسماح مدير المحتوى بالحذف |

---

## 5. فحص المفاتيح السرية

| الفحص | النتيجة |
|---|---|
| ملفات `.env` في المستودع أو على القرص | **لا شيء** |
| ملفات `secret`/`credential`/`.pem`/`.key`/`service-account` | **لا شيء** |
| أنماط مفاتيح (`eyJhbGciOi`, `sk-…`, `sb_secret`, `service_role`, `AIza…`, مفاتيح خاصة) | **لا تطابق** |
| سجلات `.log` محفوظة | **لا شيء** |
| `DATABASE_URL` بصيغة تحتوي كلمة مرور | مطابقة واحدة في `README.md` وهي **مثال توثيقي** `postgres://user:pass@host:5432/db` وليست سرًا |

السكربتات (`db-migrate`, `db-verify`, `db-backup`) تقرأ الأسرار من متغيرات البيئة فقط ولا تطبع قيمة `DATABASE_URL`.

---

## 6. عمليات Staging المطلوبة ومتطلبات الصلاحية

| # | العملية | الأمر / المكان | تحتاج صلاحية مالك المشروع؟ |
|---|---|---|---|
| 1 | إنشاء مشروع Supabase **منفصل** للـ Staging (لا تُستخدم قاعدة الإنتاج) | لوحة Supabase | **نعم** (Owner) |
| 2 | الحصول على `DATABASE_URL` (Session pooler, port 5432) و`SUPABASE_DB_CA_CERT` | Supabase → Database settings | **نعم** |
| 3 | تخزين الأسرار في Settings → Environment variables (وليس في المستودع) | AppJet Settings | **نعم** |
| 4 | التحقق من الاتصال دون طباعة السر | `node scripts/db-verify.mjs` (يستخدم schema مؤقتًا ويحذفه) | لا (بعد توفير #2) |
| 5 | تطبيق المخطط | `npm run db:migrate` | لا (بعد #2) |
| 6 | (اختياري) PostGIS | `npm run db:migrate -- --postgis` | **نعم** — يتطلب إضافة PostGIS على المشروع |
| 7 | إنشاء مستخدمي الاختبار (manager/editor/viewer) | `/admin/setup` ثم `/admin/users` | لا (حساب داخل التطبيق) |
| 8 | اختبار الأدوار والملكية | `npm test` | لا |
| 9 | اختبار الاسترجاع | `npm run db:backup` ثم `npm run db:restore -- <file>` | **نعم** — يكتب على قاعدة Staging |
| 10 | تدوير المفاتيح بعد الاختبار / إيقاف مشروع Staging | لوحة Supabase | **نعم** |

**غير منفَّذ في هذه الجولة (بقرار الطلب):** كل ما يبدأ من #2 وما بعده.

---

## 7. قائمة تحقق قبل الاختبار الحي

- [ ] تأكيد أن `DATABASE_URL` يشير إلى مشروع **Staging** لا الإنتاج (تحقق من اسم المشروع في المضيف).
- [ ] نسخة احتياطية من Staging قبل أي اختبار: `npm run db:backup`.
- [ ] تشغيل `node scripts/db-verify.mjs` أولًا (لا يمس البيانات، يعمل في schema مؤقت).
- [ ] تشغيل `npm test` محليًا (8/8) قبل الاختبار الحي.
- [ ] عدم استخدام مفاتيح `service_role` في أي كود واجهة أمامية.
- [ ] بعد الانتهاء: `npm run db:restore` أو إسقاط مشروع Staging، وتدوير كلمة مرور القاعدة.

## 8. فجوات معروفة (لم تُعالج في هذه المراجعة)

1. **لا أرشفة/سلة محذوفات** — الحذف نهائي. المطلوب قرار من المالك إن أراد soft delete.
2. **RLS لا يفرض الملكية** (من يملك أي صف) — الملكية مفروضة في كود التطبيق فقط؛ إضافتها في RLS تحتاج تمرير هوية المستخدم إلى اتصال القاعدة.
3. **الخادم يتصل بدور متميز** يتجاوز RLS؛ إن أردنا RLS كخط دفاع كامل، يلزم اتصال بدور محدود + `set_config('pancare.role', …)` لكل طلب.
4. **`db/migrations/` غير موجود** — تغييرات المخطط مستقبلية تحتاج ملفات ترحيل مرتبة أو الاعتماد على idempotency.
