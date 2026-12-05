'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');

const store = require('./store');
const auth = require('./auth');
const { t } = require('./i18n');

const ROOT = path.join(__dirname, '..');
const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(ROOT, 'views'));
app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(express.json({ limit: '1mb' }));

/* ------------------------------------------------------------------ cookies */
function parseCookies(header) {
  const out = {};
  (header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i < 0) return;
    const k = part.slice(0, i).trim();
    if (!k) return;
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      out[k] = part.slice(i + 1).trim();
    }
  });
  return out;
}
app.use((req, res, next) => {
  req.cookies = parseCookies(req.headers.cookie);
  next();
});

/* ------------------------------------------------------------- security head */
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "img-src 'self' data: blob: https://*.tile.openstreetmap.org https://*.basemaps.cartocdn.com https://server.arcgisonline.com https://unpkg.com",
      "style-src 'self' 'unsafe-inline' https://unpkg.com",
      "script-src 'self' 'unsafe-inline' https://unpkg.com",
      "font-src 'self' data:",
      "connect-src 'self'",
      "frame-src 'self'",
      "object-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ')
  );
  next();
});

/* --------------------------------------------------------------- static data */
app.use(
  '/',
  express.static(path.join(ROOT, 'public'), {
    maxAge: process.env.NODE_ENV === 'production' ? '7d' : 0,
    setHeaders(res, file) {
      if (file.endsWith('.geojson')) res.setHeader('Cache-Control', 'public, max-age=86400');
    },
  })
);
app.use('/uploads', express.static(store.UPLOAD_DIR, { maxAge: '7d' }));
app.use('/docs', express.static(path.join(ROOT, 'public/docs'), { maxAge: '1h' }));
app.use('/media', express.static(path.join(ROOT, 'public/media'), { maxAge: '7d' }));
// Map libraries are served from the installed packages so the GIS pages do not
// depend on a third-party CDN being reachable or fast at first paint.
app.use('/vendor/leaflet', express.static(path.join(ROOT, 'node_modules/leaflet/dist'), { maxAge: '30d', immutable: true }));
app.use('/vendor/leaflet-markercluster', express.static(path.join(ROOT, 'node_modules/leaflet.markercluster/dist'), { maxAge: '30d', immutable: true }));

/* ------------------------------------------------------------------ language */
const LANGS = ['en', 'ar'];
function pickLang(req) {
  const q = String(req.query.lang || '').toLowerCase();
  if (LANGS.includes(q)) return q;
  const c = String(req.cookies.pc_lang || '').toLowerCase();
  if (LANGS.includes(c)) return c;
  return 'en';
}
app.use((req, res, next) => {
  const lang = pickLang(req);
  if (LANGS.includes(String(req.query.lang || '').toLowerCase())) {
    res.cookie('pc_lang', lang, { maxAge: 31536000000, sameSite: 'lax', httpOnly: false });
  }
  req.lang = lang;
  res.locals.lang = lang;
  res.locals.dir = lang === 'ar' ? 'rtl' : 'ltr';
  res.locals.otherLang = lang === 'ar' ? 'en' : 'ar';
  res.locals.t = t(lang);
  res.locals.L = (row, field) => {
    if (!row) return '';
    const v = row[field + '_' + lang];
    if (v !== undefined && v !== null && v !== '') return v;
    const fb = row[field + '_en'];
    return fb === undefined || fb === null ? row[field] || '' : fb;
  };
  res.locals.path = req.path;
  res.locals.year = new Date().getFullYear();
  res.locals.query = req.query;
  res.locals.settings = store.load().settings || {};
  res.locals.org = (store.load().settings || {}).org || {};
  res.locals.asset = (p) => p || '/img/placeholder.svg';
  next();
});

app.use(auth.attachUser);

/* ---------------------------------------------------------------- utilities */
const esc = (s) =>
  String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const asArray = (v) => (Array.isArray(v) ? v : v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : []);
const num = (v) => Number(String(v).replace(/[^0-9.-]/g, '')) || 0;
/**
 * Public visibility of a content row. The editorial workflow stores an explicit
 * review status; legacy rows only carry the boolean `published` flag. Drafts and
 * items awaiting review must never reach the public site.
 */
const isPublic = (row) => {
  if (!row) return false;
  if (row.status) return row.status === 'published';
  return row.published !== false;
};
const published = (rows) => rows.filter(isPublic);
const money = (n) =>
  n ? '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 }) : '—';
const compact = (n) => {
  const v = Number(n) || 0;
  if (v >= 1e6) return (v / 1e6).toFixed(v % 1e6 === 0 ? 0 : 1) + 'M';
  if (v >= 1e3) return (v / 1e3).toFixed(v % 1e3 === 0 ? 0 : 1) + 'K';
  return String(v);
};
app.locals.esc = esc;
app.locals.asArray = asArray;
app.locals.money = money;
app.locals.compact = compact;

function projectBySlug(slug) {
  return store.all('projects').find((p) => p.slug === slug && isPublic(p)) || null;
}
function stateList() {
  const set = new Set();
  store.all('projects').forEach((p) => asArray(p.states).forEach((s) => set.add(s)));
  store.all('locations').forEach((l) => l.state && set.add(l.state));
  return [...set].sort();
}
app.locals.stateList = stateList;

function sectorMeta() {
  const doc = store.load();
  const map = new Map();
  asArray(doc.settings.sector_list).forEach((s) => map.set(s.slug, s));
  return map;
}
function findSector(slug) {
  return asArray(store.load().settings.sector_list).find((s) => s.slug === slug) || null;
}
app.locals.findSector = findSector;

/** Aggregate site-wide numbers straight from the data, never hardcoded. */
function portfolio() {
  const projects = published(store.all('projects'));
  const locations = published(store.all('locations'));
  const states = new Set();
  projects.forEach((p) => asArray(p.states).forEach((s) => states.add(s)));
  locations.forEach((l) => l.state && states.add(l.state));
  return {
    projects: projects.length,
    ongoing: projects.filter((p) => p.status === 'ongoing').length,
    completed: projects.filter((p) => p.status === 'completed').length,
    planned: projects.filter((p) => p.status === 'planned').length,
    beneficiaries: projects.reduce((a, p) => a + num(p.beneficiaries), 0),
    budget: projects.reduce((a, p) => a + num(p.budget), 0),
    states: states.size,
    sites: locations.filter((l) => l.type === 'project_site').length,
    offices: locations.filter((l) => l.type === 'state_office').length,
    photos: published(store.all('images')).length,
    partners: published(store.all('partners')).length,
  };
}
app.locals.portfolio = portfolio;

/* ================================================================== PUBLIC */
require('./public-routes')(app, { store, published, num, asArray, portfolio, stateList, findSector, sectorMeta, projectBySlug });

/* ==================================================================== ADMIN */
const RESOURCES = {
  projects: {
    label: { en: 'Projects', ar: 'المشاريع' },
    min: 'editor',
    deleteMin: 'content_manager',
    fields: [
      { name: 'title_en', type: 'text', required: true, label: { en: 'Title (EN)', ar: 'العنوان (إنجليزي)' } },
      { name: 'title_ar', type: 'text', required: true, label: { en: 'Title (AR)', ar: 'العنوان (عربي)' } },
      { name: 'slug', type: 'text', label: { en: 'URL slug', ar: 'المعرف في الرابط' } },
      { name: 'donor', type: 'text', label: { en: 'Donor', ar: 'المانح' } },
      { name: 'donor_ar', type: 'text', label: { en: 'Donor (AR)', ar: 'المانح (عربي)' } },
      { name: 'status', type: 'select', options: ['ongoing', 'completed', 'planned'], label: { en: 'Status', ar: 'الحالة' } },
      { name: 'sectors', type: 'tags', label: { en: 'Sectors (comma separated)', ar: 'القطاعات (مفصولة بفواصل)' } },
      { name: 'states', type: 'tags', label: { en: 'States', ar: 'الولايات' } },
      { name: 'localities', type: 'tags', label: { en: 'Localities', ar: 'المحليات' } },
      { name: 'beneficiaries', type: 'number', label: { en: 'Beneficiaries', ar: 'المستفيدون' } },
      { name: 'budget', type: 'number', label: { en: 'Budget (USD)', ar: 'الميزانية (دولار)' } },
      { name: 'start', type: 'date', label: { en: 'Start', ar: 'البداية' } },
      { name: 'end', type: 'date', label: { en: 'End', ar: 'النهاية' } },
      { name: 'summary_en', type: 'textarea', label: { en: 'Summary (EN)', ar: 'نبذة (إنجليزي)' } },
      { name: 'summary_ar', type: 'textarea', label: { en: 'Summary (AR)', ar: 'نبذة (عربي)' } },
      { name: 'objectives_en', type: 'lines', label: { en: 'Objectives (EN, one per line)', ar: 'الأهداف (إنجليزي، سطر لكل هدف)' } },
      { name: 'objectives_ar', type: 'lines', label: { en: 'Objectives (AR)', ar: 'الأهداف (عربي)' } },
      { name: 'results_en', type: 'lines', label: { en: 'Results (EN)', ar: 'النتائج (إنجليزي)' } },
      { name: 'results_ar', type: 'lines', label: { en: 'Results (AR)', ar: 'النتائج (عربي)' } },
      { name: 'indicators_en', type: 'lines', label: { en: 'Indicators (EN)', ar: 'المؤشرات (إنجليزي)' } },
      { name: 'indicators_ar', type: 'lines', label: { en: 'Indicators (AR)', ar: 'المؤشرات (عربي)' } },
      { name: 'image', type: 'image', label: { en: 'Cover image', ar: 'صورة الغلاف' } },
      { name: 'featured', type: 'checkbox', label: { en: 'Featured', ar: 'مميز' } },
      { name: 'published', type: 'checkbox', label: { en: 'Published', ar: 'منشور' } },
    ],
    list: ['title_en', 'donor', 'status', 'budget'],
  },
  albums: {
    label: { en: 'Albums', ar: 'الألبومات' },
    min: 'editor',
    deleteMin: 'content_manager',
    fields: [
      { name: 'title_en', type: 'text', required: true, label: { en: 'Title (EN)', ar: 'العنوان (إنجليزي)' } },
      { name: 'title_ar', type: 'text', required: true, label: { en: 'Title (AR)', ar: 'العنوان (عربي)' } },
      { name: 'slug', type: 'text', label: { en: 'URL slug', ar: 'المعرف في الرابط' } },
      { name: 'desc_en', type: 'textarea', label: { en: 'Description (EN)', ar: 'الوصف (إنجليزي)' } },
      { name: 'desc_ar', type: 'textarea', label: { en: 'Description (AR)', ar: 'الوصف (عربي)' } },
      { name: 'cover', type: 'image', label: { en: 'Cover image', ar: 'صورة الغلاف' } },
      { name: 'category', type: 'text', label: { en: 'Category', ar: 'التصنيف' } },
      { name: 'state', type: 'text', label: { en: 'State', ar: 'الولاية' } },
      { name: 'date', type: 'date', label: { en: 'Date', ar: 'التاريخ' } },
      { name: 'order', type: 'number', label: { en: 'Order', ar: 'الترتيب' } },
      { name: 'published', type: 'checkbox', label: { en: 'Published', ar: 'منشور' } },
    ],
    list: ['title_en', 'category', 'order', 'published'],
  },
  images: {
    label: { en: 'Images', ar: 'الصور' },
    min: 'editor',
    deleteMin: 'content_manager',
    fields: [
      { name: 'src', type: 'image', required: true, label: { en: 'Image file or URL', ar: 'ملف الصورة أو رابطها' } },
      { name: 'title_en', type: 'text', required: true, label: { en: 'Title (EN)', ar: 'العنوان (إنجليزي)' } },
      { name: 'title_ar', type: 'text', required: true, label: { en: 'Title (AR)', ar: 'العنوان (عربي)' } },
      { name: 'caption_en', type: 'textarea', label: { en: 'Caption (EN)', ar: 'الوصف (إنجليزي)' } },
      { name: 'caption_ar', type: 'textarea', label: { en: 'Caption (AR)', ar: 'الوصف (عربي)' } },
      { name: 'album', type: 'ref', ref: 'albums', label: { en: 'Album', ar: 'الألبوم' } },
      { name: 'project', type: 'ref', ref: 'projects', label: { en: 'Project', ar: 'المشروع' } },
      { name: 'sector', type: 'text', label: { en: 'Sector', ar: 'القطاع' } },
      { name: 'state', type: 'text', label: { en: 'State', ar: 'الولاية' } },
      { name: 'date', type: 'date', label: { en: 'Date', ar: 'التاريخ' } },
      { name: 'credit', type: 'text', label: { en: 'Rights / credit', ar: 'الحقوق / المصدر' } },
      { name: 'order', type: 'number', label: { en: 'Order', ar: 'الترتيب' } },
      { name: 'published', type: 'checkbox', label: { en: 'Published', ar: 'منشور' } },
    ],
    list: ['title_en', 'album', 'state', 'published'],
  },
  news: {
    label: { en: 'News & stories', ar: 'الأخبار وقصص النجاح' },
    min: 'editor',
    deleteMin: 'content_manager',
    fields: [
      { name: 'title_en', type: 'text', required: true, label: { en: 'Title (EN)', ar: 'العنوان (إنجليزي)' } },
      { name: 'title_ar', type: 'text', required: true, label: { en: 'Title (AR)', ar: 'العنوان (عربي)' } },
      { name: 'slug', type: 'text', label: { en: 'URL slug', ar: 'المعرف في الرابط' } },
      { name: 'type', type: 'select', options: ['news', 'story', 'update', 'event'], label: { en: 'Type', ar: 'النوع' } },
      { name: 'date', type: 'date', label: { en: 'Date', ar: 'التاريخ' } },
      { name: 'cover', type: 'image', label: { en: 'Cover image', ar: 'صورة الغلاف' } },
      { name: 'excerpt_en', type: 'textarea', label: { en: 'Excerpt (EN)', ar: 'مقتطف (إنجليزي)' } },
      { name: 'excerpt_ar', type: 'textarea', label: { en: 'Excerpt (AR)', ar: 'مقتطف (عربي)' } },
      { name: 'body_en', type: 'textarea', rows: 12, label: { en: 'Body (EN)', ar: 'النص (إنجليزي)' } },
      { name: 'body_ar', type: 'textarea', rows: 12, label: { en: 'Body (AR)', ar: 'النص (عربي)' } },
      { name: 'project', type: 'ref', ref: 'projects', label: { en: 'Project', ar: 'المشروع' } },
      { name: 'state', type: 'text', label: { en: 'State', ar: 'الولاية' } },
      { name: 'published', type: 'checkbox', label: { en: 'Published', ar: 'منشور' } },
    ],
    list: ['title_en', 'type', 'date', 'published'],
  },
  locations: {
    label: { en: 'GIS locations', ar: 'المواقع الجغرافية' },
    min: 'editor',
    deleteMin: 'content_manager',
    fields: [
      { name: 'name_en', type: 'text', required: true, label: { en: 'Name (EN)', ar: 'الاسم (إنجليزي)' } },
      { name: 'name_ar', type: 'text', required: true, label: { en: 'Name (AR)', ar: 'الاسم (عربي)' } },
      {
        name: 'type', type: 'select',
        options: ['project_site', 'state_office', 'health_facility', 'hospital', 'phc', 'school', 'water_point', 'training_center', 'mobile_clinic'],
        label: { en: 'Site type', ar: 'نوع الموقع' },
      },
      { name: 'state', type: 'text', label: { en: 'State', ar: 'الولاية' } },
      { name: 'state_ar', type: 'text', label: { en: 'State (AR)', ar: 'الولاية (عربي)' } },
      { name: 'locality', type: 'text', label: { en: 'Locality', ar: 'المحلية' } },
      { name: 'lat', type: 'number', step: 'any', required: true, label: { en: 'Latitude', ar: 'خط العرض' } },
      { name: 'lng', type: 'number', step: 'any', required: true, label: { en: 'Longitude', ar: 'خط الطول' } },
      { name: 'project', type: 'ref', ref: 'projects', label: { en: 'Project', ar: 'المشروع' } },
      { name: 'sectors', type: 'tags', label: { en: 'Sectors', ar: 'القطاعات' } },
      {
        name: 'precision', type: 'select', options: ['admin_centroid', 'gps'],
        label: { en: 'Coordinate precision', ar: 'دقة الإحداثيات' },
      },
      { name: 'activities_en', type: 'textarea', label: { en: 'Activities (EN)', ar: 'الأنشطة (إنجليزي)' } },
      { name: 'activities_ar', type: 'textarea', label: { en: 'Activities (AR)', ar: 'الأنشطة (عربي)' } },
      { name: 'updated', type: 'date', label: { en: 'Last updated', ar: 'آخر تحديث' } },
      { name: 'published', type: 'checkbox', label: { en: 'Published', ar: 'منشور' } },
    ],
    list: ['name_en', 'type', 'state', 'published'],
  },
  partners: {
    label: { en: 'Partners', ar: 'الشركاء' },
    min: 'editor',
    deleteMin: 'content_manager',
    fields: [
      { name: 'name_en', type: 'text', required: true, label: { en: 'Name (EN)', ar: 'الاسم (إنجليزي)' } },
      { name: 'name_ar', type: 'text', required: true, label: { en: 'Name (AR)', ar: 'الاسم (عربي)' } },
      { name: 'logo', type: 'image', label: { en: 'Logo', ar: 'الشعار' } },
      { name: 'type', type: 'select', options: ['government', 'humanitarian', 'un', 'private'], label: { en: 'Type', ar: 'النوع' } },
      { name: 'url', type: 'text', label: { en: 'Website', ar: 'الموقع' } },
      { name: 'order', type: 'number', label: { en: 'Order', ar: 'الترتيب' } },
      { name: 'published', type: 'checkbox', label: { en: 'Published', ar: 'منشور' } },
    ],
    list: ['name_en', 'type', 'order', 'published'],
  },
  reports: {
    label: { en: 'Publications', ar: 'المنشورات' },
    min: 'editor',
    deleteMin: 'content_manager',
    fields: [
      { name: 'title_en', type: 'text', required: true, label: { en: 'Title (EN)', ar: 'العنوان (إنجليزي)' } },
      { name: 'title_ar', type: 'text', required: true, label: { en: 'Title (AR)', ar: 'العنوان (عربي)' } },
      { name: 'year', type: 'text', label: { en: 'Year', ar: 'السنة' } },
      { name: 'type', type: 'select', options: ['document', 'report', 'publication', 'policy'], label: { en: 'Type', ar: 'النوع' } },
      { name: 'file', type: 'image', label: { en: 'File (PDF upload or URL)', ar: 'الملف (رفع PDF أو رابط)' } },
      { name: 'project', type: 'ref', ref: 'projects', label: { en: 'Project', ar: 'المشروع' } },
      { name: 'donor', type: 'text', label: { en: 'Donor', ar: 'المانح' } },
      { name: 'published', type: 'checkbox', label: { en: 'Published', ar: 'منشور' } },
    ],
    list: ['title_en', 'type', 'year', 'published'],
  },
  users: {
    label: { en: 'Users', ar: 'المستخدمون' },
    min: 'admin',
    deleteMin: 'admin',
    fields: [
      { name: 'name', type: 'text', required: true, label: { en: 'Full name', ar: 'الاسم الكامل' } },
      { name: 'email', type: 'text', required: true, label: { en: 'Email', ar: 'البريد الإلكتروني' } },
      { name: 'role', type: 'select', options: ['super_admin', 'admin', 'content_manager', 'editor', 'viewer'], label: { en: 'Role', ar: 'الدور' } },
      { name: 'password', type: 'password', label: { en: 'Password (leave blank to keep)', ar: 'كلمة المرور (اتركها فارغة للإبقاء)' } },
      { name: 'active', type: 'checkbox', label: { en: 'Active', ar: 'نشط' } },
    ],
    list: ['name', 'email', 'role', 'active'],
  },
  messages: {
    label: { en: 'Messages', ar: 'الرسائل' },
    min: 'content_manager',
    readOnly: true,
    fields: [
      { name: 'name', type: 'text', label: { en: 'Name', ar: 'الاسم' } },
      { name: 'email', type: 'text', label: { en: 'Email', ar: 'البريد' } },
      { name: 'subject', type: 'text', label: { en: 'Subject', ar: 'الموضوع' } },
      { name: 'message', type: 'textarea', label: { en: 'Message', ar: 'الرسالة' } },
    ],
    list: ['name', 'email', 'subject', 'created_at'],
  },
};

/* ------------------------------------------------ editorial review workflow */
// Every content resource carries a review status. Editors work in draft and can
// submit for review; only content managers and above can publish.
const CONTENT_RESOURCES = ['projects', 'albums', 'images', 'news', 'reports', 'partners', 'locations'];
const REVIEW_STATUSES = ['draft', 'pending', 'published'];

CONTENT_RESOURCES.forEach((key) => {
  const cfg = RESOURCES[key];
  if (!cfg) return;
  cfg.fields = cfg.fields.filter((f) => f.name !== 'published');
  cfg.fields.push({
    name: 'status',
    type: 'select',
    options: REVIEW_STATUSES,
    label: { en: 'Status (publishing needs a content manager)', ar: 'الحالة (النشر يتطلب مدير محتوى)' },
  });
  cfg.list = cfg.list.filter((f) => f !== 'published').concat('status');
  cfg.workflow = true;
});

/**
 * Resolve the stored review status for a save. Editors may not publish: their
 * publish attempt becomes a pending submission for review, and their edits to
 * already-published content leave it published.
 */
function applyReviewStatus(req, row, existing) {
  const isManager = auth.hasRole(req.user, 'content_manager');
  let status = REVIEW_STATUSES.includes(row.status) ? row.status : (existing && existing.status) || 'draft';
  if (!isManager) {
    if (existing && existing.status === 'published') status = 'published';
    else if (status === 'published') status = 'pending';
  }
  row.status = status;
  row.published = status === 'published';
  if (status === 'pending') {
    row.submitted_by = req.user.email;
    row.submitted_at = new Date().toISOString();
  }
  return row;
}

app.locals.RESOURCES = RESOURCES;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter(req, file, cb) {
    const ok = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml', 'application/pdf'];
    if (!ok.includes(file.mimetype)) return cb(new Error('Unsupported file type'));
    cb(null, true);
  },
});

const EXT = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp',
  'image/gif': '.gif', 'image/svg+xml': '.svg', 'application/pdf': '.pdf',
};

function uploadDir() {
  fs.mkdirSync(store.UPLOAD_DIR, { recursive: true });
  return store.UPLOAD_DIR;
}

async function saveUpload(file) {
  if (!file || !file.size) return null;
  const name = Date.now().toString(36) + '-' + crypto.randomBytes(6).toString('hex') + (EXT[file.mimetype] || '.bin');
  // Disk keeps serving fast; the media table makes the file survive a
  // redeploy, when the container filesystem is recreated.
  fs.writeFileSync(path.join(uploadDir(), name), file.buffer);
  if (store.db.enabled) {
    await store.db.saveMedia({ filename: name, mime: file.mimetype, size: file.size, body: file.buffer });
  }
  return '/uploads/' + name;
}

function adminLocals(req, res, next) {
  res.locals.nav = [
    { key: 'projects', href: '/admin/projects' },
    { key: 'albums', href: '/admin/albums' },
    { key: 'images', href: '/admin/images' },
    { key: 'news', href: '/admin/news' },
    { key: 'locations', href: '/admin/locations' },
    { key: 'partners', href: '/admin/partners' },
    { key: 'reports', href: '/admin/reports' },
    { key: 'review', href: '/admin/review', min: 'content_manager' },
    { key: 'messages', href: '/admin/messages', min: 'content_manager' },
    { key: 'users', href: '/admin/users', min: 'admin' },
  ];
  res.locals.resourceLabels = Object.fromEntries(
    Object.entries(RESOURCES).map(([k, v]) => [k, v.label[res.locals.lang] || v.label.en])
  );
  res.locals.resourceLabels.review = res.locals.lang === 'ar' ? 'قائمة المراجعة' : 'Review queue';
  res.locals.pendingCount = CONTENT_RESOURCES.reduce(
    (n, key) => n + store.all(key).filter((r) => r.status === 'pending').length,
    0
  );
  next();
}

app.get('/admin/login', (req, res) => {
  if (req.user) return res.redirect('/admin');
  if (store.all('users').length === 0) return res.redirect('/admin/setup');
  res.render('admin/login', { title: res.locals.t('admin_login'), error: null, next: req.query.next || '/admin' });
});

app.post('/admin/login', async (req, res) => {
  const { email, password, next } = req.body || {};
  const user = auth.authenticate(email, password);
  if (!user) {
    return res.status(401).render('admin/login', {
      title: res.locals.t('admin_login'),
      error: res.locals.t('contact_err'),
      next: next || '/admin',
    });
  }
  const token = await auth.createSession(user);
  await store.audit(user.email, 'login', 'session', user.id);
  res.cookie('pc_sid', token, { httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 12, secure: req.secure });
  const target = typeof next === 'string' && next.startsWith('/admin') ? next : '/admin';
  res.redirect(target);
});

app.post('/admin/logout', auth.checkCsrf, async (req, res) => {
  await auth.destroySession(req.sessionToken);
  res.clearCookie('pc_sid');
  res.redirect('/');
});

app.get('/admin/setup', (req, res) => {
  if (store.all('users').length > 0) return res.redirect('/admin/login');
  res.render('admin/setup', { title: res.locals.t('admin_setup_title'), error: null });
});

app.post('/admin/setup', async (req, res) => {
  if (store.all('users').length > 0) return res.redirect('/admin/login');
  const { name, email, password, confirm } = req.body || {};
  const fail = (msg) =>
    res.status(400).render('admin/setup', { title: res.locals.t('admin_setup_title'), error: msg });
  if (!name || !email || !password) return fail(res.locals.t('required'));
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(res.locals.t('contact_err'));
  if (String(password).length < 8) return fail('Password must be at least 8 characters.');
  if (password !== confirm) return fail('Passwords do not match.');
  const user = await auth.createUser({ name, email, password, role: 'super_admin' });
  await store.audit(user.email, 'create', 'users', user.id);
  const token = await auth.createSession(user);
  res.cookie('pc_sid', token, { httpOnly: true, sameSite: 'lax', maxAge: 1000 * 60 * 60 * 12, secure: req.secure });
  res.redirect('/admin');
});

app.use('/admin', auth.requireAuth, adminLocals);

app.get('/admin', (req, res) => {
  const projects = store.all('projects');
  const messages = store.all('messages');
  res.render('admin/dashboard', {
    title: res.locals.t('admin_dashboard'),
    counts: {
      projects: projects.length,
      albums: store.all('albums').length,
      images: store.all('images').length,
      news: store.all('news').length,
      locations: store.all('locations').length,
      partners: store.all('partners').length,
      reports: store.all('reports').length,
      users: store.all('users').length,
      messages: messages.length,
      unread: messages.filter((m) => !m.read).length,
      drafts: projects.filter((p) => p.published === false).length,
      pending: CONTENT_RESOURCES.reduce(
        (n, key) => n + store.all(key).filter((r) => r.status === 'pending').length,
        0
      ),
    },
    stats: portfolio(),
    recent: store.all('audit').slice(-8).reverse(),
    latestMessages: messages.slice(-3).reverse(),
  });
});

app.get('/admin/review', auth.requireRole('content_manager'), (req, res) => {
  const groups = CONTENT_RESOURCES.map((key) => ({
    key,
    label: res.locals.resourceLabels[key] || key,
    rows: store.all(key).filter((r) => r.status === 'pending'),
  })).filter((g) => g.rows.length);
  res.render('admin/review', {
    title: 'Review queue',
    groups,
    total: groups.reduce((n, g) => n + g.rows.length, 0),
  });
});

app.post('/admin/review/:resource/:id/:decision', auth.checkCsrf, auth.requireRole('content_manager'), async (req, res) => {
  const { resource, id, decision } = req.params;
  const cfg = RESOURCES[resource];
  if (!cfg || !cfg.workflow) return res.status(404).send('Unknown resource');
  const row = store.get(resource, id);
  if (!row) return res.status(404).send('Record not found');
  const reviewed = { reviewed_by: req.user.email, reviewed_at: new Date().toISOString() };
  if (decision === 'approve') {
    await store.update(resource, id, { ...reviewed, status: 'published', published: true, review_note: '' });
    await store.audit(req.user.email, 'approve', resource, id);
  } else if (decision === 'reject') {
    await store.update(resource, id, {
      ...reviewed,
      status: 'draft',
      published: false,
      review_note: String((req.body && req.body.note) || '').slice(0, 500),
    });
    await store.audit(req.user.email, 'reject', resource, id);
  } else {
    return res.status(400).send('Unknown decision');
  }
  res.redirect('/admin/review');
});

app.post('/admin/upload', upload.single('file'), async (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'auth' });
  if (!auth.hasRole(req.user, 'editor')) return res.status(403).json({ error: 'role' });
  try {
    const url = await saveUpload(req.file);
    if (!url) return res.status(400).json({ error: 'no file' });
    res.json({ url });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

function canEdit(req, resource) {
  return auth.hasRole(req.user, RESOURCES[resource].min);
}

/**
 * Keep relations intact when a parent record is deleted: child rows stop
 * pointing at an id or slug that no longer exists (images/locations/news/
 * reports reference a project or album by id or slug).
 */
const REF_FIELD = { projects: 'project', albums: 'album' };
async function detachReferences(resource, row) {
  const field = REF_FIELD[resource];
  if (!field || !row) return;
  const keys = [row.id, row.slug].filter(Boolean);
  for (const collection of ['images', 'locations', 'news', 'reports']) {
    for (const child of store.all(collection)) {
      if (keys.includes(child[field])) await store.update(collection, child.id, { [field]: '' });
    }
  }
}

app.get('/admin/:resource', (req, res, next) => {
  const resource = req.params.resource;
  const cfg = RESOURCES[resource];
  if (!cfg) return next();
  if (!canEdit(req, resource)) return res.status(403).render('admin/denied', { title: 'Access denied', needed: cfg.min });
  const rows = store.all(resource).slice().reverse();
  res.render('admin/list', { title: res.locals.resourceLabels[resource], resource, cfg, rows });
});

app.get('/admin/:resource/new', (req, res, next) => {
  const resource = req.params.resource;
  const cfg = RESOURCES[resource];
  if (!cfg) return next();
  if (!canEdit(req, resource) || cfg.readOnly) return res.status(403).render('admin/denied', { title: 'Access denied', needed: cfg.min });
  res.render('admin/edit', { title: res.locals.resourceLabels[resource], resource, cfg, row: {}, isNew: true, error: null });
});

app.get('/admin/:resource/:id/edit', (req, res, next) => {
  const { resource, id } = req.params;
  const cfg = RESOURCES[resource];
  if (!cfg) return next();
  if (!canEdit(req, resource)) return res.status(403).render('admin/denied', { title: 'Access denied', needed: cfg.min });
  const row = store.get(resource, id);
  if (!row) return next();
  res.render('admin/edit', { title: res.locals.resourceLabels[resource], resource, cfg, row, isNew: false, error: null });
});

function coerce(cfg, body, existing) {
  const out = {};
  cfg.fields.forEach((f) => {
    const raw = body[f.name];
    if (f.type === 'checkbox') out[f.name] = raw === 'on' || raw === 'true' || raw === '1';
    else if (f.type === 'tags') out[f.name] = asArray(raw);
    else if (f.type === 'lines') out[f.name] = String(raw || '').split('\n').map((s) => s.trim()).filter(Boolean);
    else if (f.type === 'number') out[f.name] = raw === '' || raw === undefined ? (f.name === 'lat' || f.name === 'lng' ? '' : 0) : Number(raw);
    else if (f.type === 'password') {
      if (raw) out.password = String(raw);
    } else out[f.name] = String(raw === undefined ? '' : raw).trim();
  });
  return out;
}

app.post('/admin/:resource', auth.checkCsrf, async (req, res, next) => {
  const resource = req.params.resource;
  const cfg = RESOURCES[resource];
  if (!cfg) return next();
  if (!canEdit(req, resource) || cfg.readOnly) return res.status(403).render('admin/denied', { title: 'Access denied', needed: cfg.min });
  const data = coerce(cfg, req.body, null);
  const errors = cfg.fields.filter((f) => f.required && !data[f.name]);
  if (errors.length) {
    return res.status(400).render('admin/edit', {
      title: res.locals.resourceLabels[resource], resource, cfg, row: { ...req.body }, isNew: true,
      error: res.locals.t('required'),
    });
  }
  if (resource === 'users') {
    if (store.findBy('users', 'email', String(data.email).toLowerCase())) {
      return res.status(400).render('admin/edit', {
        title: res.locals.resourceLabels[resource], resource, cfg, row: { ...req.body }, isNew: true,
        error: 'Email already exists.',
      });
    }
    if (data.role === 'super_admin' && !auth.hasRole(req.user, 'super_admin')) {
      return res.status(403).render('admin/denied', { title: 'Access denied', needed: 'super_admin' });
    }
    const { password, ...rest } = data;
    const user = await auth.createUser({ ...rest, password: password || crypto.randomUUID() });
    await store.audit(req.user.email, 'create', resource, user.id);
    return res.redirect('/admin/' + resource);
  }
  const row = { ...data };
  if (resource === 'projects' || resource === 'albums' || resource === 'news') {
    row.slug = row.slug || String(row.title_en || '').toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 70) || crypto.randomBytes(4).toString('hex');
  }
  if (resource === 'locations') {
    if (!row.updated) row.updated = new Date().toISOString().slice(0, 10);
    if (!row.state_ar) row.state_ar = row.state;
  }
  if (resource === 'messages') row.read = false;
  if (RESOURCES[resource].workflow) {
    // Ownership: the record remembers its author so only the owner may submit a
    // draft for review; managers can review anyone's work.
    row.created_by = req.user.email;
    applyReviewStatus(req, row, null);
  }
  const saved = await store.insert(resource, row);
  await store.audit(req.user.email, 'create', resource, saved.id);
  res.redirect('/admin/' + resource);
});

app.post('/admin/:resource/:id', auth.checkCsrf, async (req, res, next) => {
  const { resource, id } = req.params;
  const cfg = RESOURCES[resource];
  if (!cfg) return next();
  if (!canEdit(req, resource) || cfg.readOnly) return res.status(403).render('admin/denied', { title: 'Access denied', needed: cfg.min });
  const existing = store.get(resource, id);
  if (!existing) return next();
  const data = coerce(cfg, req.body, existing);
  if (resource === 'users') {
    const patch = { name: data.name, email: String(data.email).toLowerCase(), role: data.role, active: data.active };
    if (data.role === 'super_admin' && !auth.hasRole(req.user, 'super_admin')) {
      return res.status(403).render('admin/denied', { title: 'Access denied', needed: 'super_admin' });
    }
    if (data.password) Object.assign(patch, auth.hashPassword(data.password));
    await store.update('users', id, patch);
    await store.audit(req.user.email, 'update', resource, id);
    return res.redirect('/admin/' + resource);
  }
  if (RESOURCES[resource].workflow) {
    const isManager = auth.hasRole(req.user, 'content_manager');
    const wantsReview = data.status === 'pending' && existing.status !== 'pending';
    if (!isManager && existing.created_by && existing.created_by !== req.user.email && wantsReview) {
      return res.status(403).render('admin/denied', { title: 'Access denied', needed: 'content_manager' });
    }
    applyReviewStatus(req, data, existing);
  }
  if ((resource === 'projects' || resource === 'albums' || resource === 'news') && !data.slug) data.slug = existing.slug;
  await store.update(resource, id, data);
  await store.audit(req.user.email, 'update', resource, id);
  res.redirect('/admin/' + resource);
});

app.post('/admin/:resource/:id/delete', auth.checkCsrf, async (req, res, next) => {
  const { resource, id } = req.params;
  const cfg = RESOURCES[resource];
  if (!cfg) return next();
  if (!auth.hasRole(req.user, cfg.deleteMin)) {
    return res.status(403).render('admin/denied', { title: 'Access denied', needed: cfg.deleteMin });
  }
  if (resource === 'users') {
    const target = store.get('users', id);
    if (target && target.role === 'super_admin' && !auth.hasRole(req.user, 'super_admin')) {
      return res.status(403).render('admin/denied', { title: 'Access denied', needed: 'super_admin' });
    }
    if (store.all('users').filter((u) => u.role === 'super_admin').length <= 1 && target && target.role === 'super_admin') {
      return res.status(400).send('Cannot delete the last super admin.');
    }
  }
  const doomed = store.get(resource, id);
  await store.remove(resource, id);
  await detachReferences(resource, doomed);
  await store.audit(req.user.email, 'delete', resource, id);
  res.redirect('/admin/' + resource);
});

app.get('/admin/export.json', auth.requireRole('admin'), (req, res) => {
  res.setHeader('Content-Disposition', 'attachment; filename="pancare-content.json"');
  res.json(store.snapshot());
});

app.post('/admin/import', auth.requireRole('admin'), auth.checkCsrf, upload.single('file'), async (req, res) => {
  try {
    const raw = req.file ? req.file.buffer.toString('utf8') : (req.body && req.body.json) || '';
    const doc = JSON.parse(raw);
    if (!doc || typeof doc !== 'object') throw new Error('Invalid document');
    await store.replaceDocument(doc);
    await store.audit(req.user.email, 'import', 'document', '');
    res.redirect('/admin');
  } catch (err) {
    res.status(400).send('Import failed: ' + esc(err.message));
  }
});

app.get('/admin/settings', auth.requireRole('admin'), (req, res) => {
  res.render('admin/settings', { title: 'Settings', doc: store.load() });
});

app.post('/admin/settings', auth.requireRole('admin'), auth.checkCsrf, async (req, res) => {
  const doc = store.load();
  const org = doc.settings.org || {};
  ['name_en', 'name_ar', 'tagline_en', 'tagline_ar', 'hero_en', 'hero_ar', 'vision_en', 'vision_ar', 'mission_en', 'mission_ar'].forEach((k) => {
    if (req.body[k] !== undefined) org[k] = String(req.body[k]).slice(0, 4000);
  });
  if (req.body.email || req.body.phone) {
    org.contact = org.contact || {};
    if (req.body.email) org.contact.email = String(req.body.email).slice(0, 160);
    if (req.body.phone) org.contact.phones = String(req.body.phone).split(',').map((s) => s.trim()).filter(Boolean);
  }
  doc.settings.org = org;
  await store.persist();
  await store.audit(req.user.email, 'update', 'settings', 'org');
  res.redirect('/admin/settings?saved=1');
});

app.get('/admin/audit', auth.requireRole('admin'), (req, res) => {
  res.render('admin/audit', { title: 'Activity log', rows: store.all('audit').slice().reverse().slice(0, 200) });
});

/* ------------------------------------------------------------- legacy + 404 */
app.get('/legacy-profile.html', (req, res) => {
  res.sendFile(path.join(ROOT, 'index.html'));
});

app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'not found' });
  const ar = res.locals.lang === 'ar';
  res.status(404).render('error', {
    title: ar ? 'الصفحة غير موجودة' : 'Page not found',
    status: 404,
    code: 404,
    heading: ar ? 'الصفحة غير موجودة' : 'Page not found',
    message: ar
      ? 'الرابط الذي طلبته غير متاح. يمكنك العودة إلى الصفحة الرئيسية أو استعراض المشاريع.'
      : 'The page you requested is not available. Return to the homepage or browse our projects.',
  });
});

app.use((err, req, res, next) => {
  console.error('[error]', err.message);
  if (res.headersSent) return next(err);
  const status = err.status || 500;
  if (req.path.startsWith('/api/')) return res.status(status).json({ error: err.message });
  const ar = res.locals.lang === 'ar';
  res.status(status).render('error', {
    title: String(status),
    status,
    code: status,
    detail: status === 500 ? null : err.message,
    heading: status === 500 ? (ar ? 'خطأ في الخادم' : 'Server error') : ar ? 'تعذر تنفيذ الطلب' : 'Request could not be completed',
    message:
      status === 500
        ? ar
          ? 'حدث خطأ غير متوقع. تم تسجيل المشكلة وسيتم مراجعتها.'
          : 'An unexpected error occurred. The issue has been logged for review.'
        : err.message,
  });
});

module.exports = { app, RESOURCES, portfolio };
