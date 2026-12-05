'use strict';
/**
 * Builds data/seed.json from the audited PANCARE source material:
 *  - 14 projects extracted from the original organizational profile
 *  - real administrative centroids derived from OCHA/IMWG boundaries
 *  - supplied brand/document assets
 * Run: node scripts/build-seed.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const projects = JSON.parse(fs.readFileSync(path.join(ROOT, 'tmp/projects.json'), 'utf8'));
const centroids = JSON.parse(fs.readFileSync(path.join(ROOT, 'tmp/centroids.json'), 'utf8'));

const DONOR_AR = {
  UNICEF: 'اليونيسف',
  WHO: 'منظمة الصحة العالمية',
  FAO: 'الفاو',
  IOM: 'المنظمة الدولية للهجرة',
  'World Bank': 'البنك الدولي',
  'German Relief Organization (ASB)': 'منظمة الإغاثة الألمانية (ASB)',
  'Sudan Humanitarian Fund': 'صندوق السودان الإنساني',
  'Plan Sudan': 'بلان السودان',
  SCI: 'منظمة إنقاذ الطفولة الدولية (SCI)',
};

const STATE_NAMES = [
  'Blue Nile', 'Sennar', 'Gedaref', 'Khartoum', 'Red Sea', 'Gezira', 'Kassala',
  'South Kordofan', 'North Kordofan', 'White Nile', 'River Nile', 'Northern',
  'West Darfur', 'South Darfur', 'North Darfur', 'Central Darfur', 'East Darfur',
];

const SECTOR_RULES = [
  ['nutrition', /nutrition|famine|malnutrition/i],
  ['wash', /wash|cholera|water|sanitation|hygiene/i],
  ['fsl', /agricultur|livelihood|food security|farming|pastoral|cash assistance/i],
  ['protection', /protection|gbv|child protection/i],
  ['education', /education|school/i],
  ['health', /health|hospital|clinic|medical/i],
];

const AR_STATE = {
  'Blue Nile': 'النيل الأزرق', Sennar: 'سنار', Gedaref: 'القضارف', Khartoum: 'الخرطوم',
  'Red Sea': 'البحر الأحمر', Gezira: 'الجزيرة', Kassala: 'كسلا',
  'South Kordofan': 'جنوب كردفان', 'North Kordofan': 'شمال كردفان',
  'White Nile': 'النيل الأبيض', 'River Nile': 'نهر النيل', Northern: 'الشمالية',
};

const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 70);

const sectors = [
  {
    id: 's-health', slug: 'health', icon: 'health', order: 1,
    title_en: 'Health', title_ar: 'الصحة',
    summary_en: 'Curative, preventive, protective and promotive health services for underserved communities.',
    summary_ar: 'خدمات صحية علاجية ووقائية وحمائية وتعزيزية للمجتمعات الأقل حظًا.',
    body_en: 'PANCARE delivers the basic package of health services through supported facilities, mobile clinics and community health structures, with referral support and emergency preparedness in areas affected by conflict and displacement.',
    body_ar: 'تقدم بانكير حزمة الخدمات الصحية الأساسية عبر المرافق المدعومة والعيادات الجوالة والهياكل الصحية المجتمعية، مع دعم الإحالة والتأهب للطوارئ في المناطق المتأثرة بالنزاع والنزوح.',
    activities_en: ['Support to primary health care facilities', 'Mobile clinics and outreach services', 'Reproductive, maternal, newborn and child health', 'Referral and emergency response support'],
    activities_ar: ['دعم مرافق الرعاية الصحية الأولية', 'العيادات الجوالة وخدمات التوعية الميدانية', 'الصحة الإنجابية وصحة الأم والوليد والطفل', 'دعم الإحالة والاستجابة للطوارئ'],
  },
  {
    id: 's-nutrition', slug: 'nutrition', icon: 'nutrition', order: 2,
    title_en: 'Nutrition', title_ar: 'التغذية',
    summary_en: 'Prevention and treatment of malnutrition for children, pregnant and lactating women.',
    summary_ar: 'الوقاية من سوء التغذية وعلاجه للأطفال والنساء الحوامل والمرضعات.',
    body_en: 'PANCARE implements community-based management of acute malnutrition, growth monitoring, counselling on infant and young child feeding, and micronutrient support in famine-risk and conflict-affected areas.',
    body_ar: 'تنفذ بانكير الإدارة المجتمعية لسوء التغذية الحاد، ومتابعة النمو، والإرشاد في تغذية الرضع وصغار الأطفال، ودعم المغذيات الدقيقة في المناطق المعرضة لخطر المجاعة والمتأثرة بالنزاع.',
    activities_en: ['Community-based management of acute malnutrition (CMAM)', 'Infant and young child feeding counselling', 'Growth monitoring and screening', 'Micronutrient supplementation'],
    activities_ar: ['الإدارة المجتمعية لسوء التغذية الحاد (CMAM)', 'الإرشاد في تغذية الرضع وصغار الأطفال', 'متابعة النمو والتحري', 'دعم المغذيات الدقيقة'],
  },
  {
    id: 's-wash', slug: 'wash', icon: 'water', order: 3,
    title_en: 'Water, Sanitation and Hygiene (WASH)', title_ar: 'المياه والإصحاح البيئي والنظافة',
    summary_en: 'Safe water, sanitation and hygiene promotion, including outbreak response.',
    summary_ar: 'مياه آمنة وإصحاح بيئي وتعزيز النظافة، بما يشمل الاستجابة لتفشي الأمراض.',
    body_en: 'PANCARE provides water supply and rehabilitation, sanitation facilities, hygiene promotion and emergency WASH response to cholera and other outbreaks in schools, health facilities and communities.',
    body_ar: 'توفر بانكير إمدادات المياه وإعادة تأهيلها، ومرافق الإصحاح، وتعزيز النظافة، والاستجابة الطارئة لتفشي الكوليرا والأمراض الأخرى في المدارس والمرافق الصحية والمجتمعات.',
    activities_en: ['Water supply and rehabilitation', 'Sanitation and hygiene promotion', 'Cholera and outbreak response', 'WASH in health facilities and schools'],
    activities_ar: ['إمدادات المياه وإعادة التأهيل', 'الإصحاح وتعزيز النظافة', 'الاستجابة للكوليرا وتفشي الأمراض', 'المياه والإصحاح في المرافق الصحية والمدارس'],
  },
  {
    id: 's-protection', slug: 'protection', icon: 'protection', order: 4,
    title_en: 'Protection', title_ar: 'الحماية',
    summary_en: 'Protection of affected populations, anchored in the Do No Harm principle.',
    summary_ar: 'حماية السكان المتأثرين، وفق مبدأ عدم الإضرار.',
    body_en: 'PANCARE strengthens community-based protection structures, supports survivors of gender-based violence, and mainstreams protection and accountability to affected populations across its programmes.',
    body_ar: 'تعزز بانكير هياكل الحماية المجتمعية، وتدعم الناجين من العنف القائم على النوع الاجتماعي، وتدمج الحماية والمساءلة تجاه السكان المتأثرين في برامجها.',
    activities_en: ['Community-based protection', 'Gender-based violence response and referral', 'Psychosocial support', 'Protection mainstreaming and Do No Harm'],
    activities_ar: ['الحماية المجتمعية', 'الاستجابة للعنف القائم على النوع الاجتماعي والإحالة', 'الدعم النفسي والاجتماعي', 'دمج الحماية ومبدأ عدم الإضرار'],
  },
  {
    id: 's-fsl', slug: 'food-security-livelihoods', icon: 'livelihoods', order: 5,
    title_en: 'Food Security and Livelihoods', title_ar: 'الأمن الغذائي وسبل العيش',
    summary_en: 'Agricultural inputs, cash assistance and livelihood recovery for vulnerable households.',
    summary_ar: 'مدخلات زراعية ومساعدات نقدية وتعافٍ لسبل العيش للأسر الأشد ضعفًا.',
    body_en: 'PANCARE supports smallholder farming and pastoral households with emergency agricultural inputs, cash assistance and capacity building to mitigate famine risk and rebuild livelihoods.',
    body_ar: 'تدعم بانكير الأسر المزارعة والرعوية صغيرة الحيازة بالمدخلات الزراعية الطارئة والمساعدات النقدية وبناء القدرات للتخفيف من خطر المجاعة وإعادة بناء سبل العيش.',
    activities_en: ['Emergency agricultural inputs', 'Cash and voucher assistance', 'Livelihood capacity building', 'Pastoral household support'],
    activities_ar: ['المدخلات الزراعية الطارئة', 'المساعدات النقدية والقسائم', 'بناء قدرات سبل العيش', 'دعم الأسر الرعوية'],
  },
  {
    id: 's-social-cohesion', slug: 'social-cohesion', icon: 'cohesion', order: 6,
    title_en: 'Social Cohesion', title_ar: 'التماسك الاجتماعي',
    summary_en: 'Community dialogue, peacebuilding and social reconciliation.',
    summary_ar: 'حوار مجتمعي وبناء السلام ومصالحة اجتماعية.',
    body_en: 'PANCARE facilitates community dialogue and joint initiatives that reduce tension between host and displaced communities and strengthen shared local structures.',
    body_ar: 'تيسّر بانكير الحوار المجتمعي والمبادرات المشتركة التي تقلل التوتر بين المجتمعات المضيفة والنازحة وتعزز الهياكل المحلية المشتركة.',
    activities_en: ['Community dialogue platforms', 'Peacebuilding initiatives', 'Youth and women engagement'],
    activities_ar: ['منصات الحوار المجتمعي', 'مبادرات بناء السلام', 'مشاركة الشباب والنساء'],
  },
  {
    id: 's-education', slug: 'education', icon: 'education', order: 7,
    title_en: 'Education', title_ar: 'التعليم',
    summary_en: 'Access to quality education for children in crisis-affected areas.',
    summary_ar: 'إتاحة التعليم الجيد للأطفال في المناطق المتأثرة بالأزمات.',
    body_en: 'PANCARE supports school access, learning materials and education in emergencies, working with education authorities and communities.',
    body_ar: 'تدعم بانكير الوصول إلى المدارس والمواد التعليمية والتعليم في حالات الطوارئ، بالعمل مع سلطات التعليم والمجتمعات.',
    activities_en: ['Education in emergencies', 'Learning materials and school support', 'Teacher and community capacity building'],
    activities_ar: ['التعليم في حالات الطوارئ', 'المواد التعليمية ودعم المدارس', 'بناء قدرات المعلمين والمجتمعات'],
  },
  {
    id: 's-emergencies', slug: 'emergencies-relief', icon: 'emergency', order: 8,
    title_en: 'Emergencies and Relief', title_ar: 'الطوارئ والإغاثة',
    summary_en: 'Rapid multi-sector response to conflict and natural disaster displacement.',
    summary_ar: 'استجابة متعددة القطاعات السريعة للنزوح بسبب النزاع والكوارث الطبيعية.',
    body_en: 'PANCARE responds to emergencies and forgotten crises with integrated life-saving assistance, working through humanitarian coordination structures and local partners.',
    body_ar: 'تستجيب بانكير للطوارئ والأزمات المنسية بمساعدة متكاملة منقذة للحياة، من خلال هياكل التنسيق الإنساني والشركاء المحليين.',
    activities_en: ['Integrated emergency response', 'Health and nutrition surge support', 'Emergency WASH', 'Relief distribution'],
    activities_ar: ['الاستجابة الطارئة المتكاملة', 'دعم طارئ للصحة والتغذية', 'المياه والإصحاح الطارئ', 'توزيع الإغاثة'],
  },
  {
    id: 's-capacity', slug: 'capacity-building', icon: 'capacity', order: 9,
    title_en: 'Capacity Building', title_ar: 'بناء القدرات',
    summary_en: 'Strengthening community-based organizations and local institutions.',
    summary_ar: 'تعزيز منظمات المجتمع المحلي والمؤسسات المحلية.',
    body_en: 'PANCARE builds the capacity of community-based organizations and local structures so that services continue through structured exit and transition strategies.',
    body_ar: 'تبني بانكير قدرات منظمات المجتمع المحلي والهياكل المحلية لاستمرار الخدمات عبر استراتيجيات خروج وانتقال منظمة.',
    activities_en: ['CBO institutional capacity building', 'Training and mentoring', 'Exit and transition planning'],
    activities_ar: ['بناء القدرات المؤسسية لمنظمات المجتمع', 'التدريب والإرشاد', 'تخطيط الخروج والانتقال'],
  },
];

const projectsOut = projects.map((p, i) => {
  const title = p.title_en;
  const sectorsFound = SECTOR_RULES.filter(([, re]) => re.test(title)).map(([s]) => s);
  const states = STATE_NAMES.filter((s) => new RegExp(s, 'i').test(title));
  const localities = ['Abu Hujar', 'Ad Dali'].filter((l) => new RegExp(l.replace('Ad ', 'Al-?'), 'i').test(title));
  const status = p.status === 'completed' ? 'completed' : p.status === 'ongoing' ? 'ongoing' : 'planned';
  const statusEn = { completed: 'Completed', ongoing: 'Ongoing', planned: 'Planned' }[status];
  const statusAr = { completed: 'مكتمل', ongoing: 'جاري', planned: 'مخطط' }[status];
  const period = p.start && p.end ? `${p.start} – ${p.end}` : p.end || p.start || '';
  return {
    id: 'proj-' + (i + 1),
    slug: slugify(title) + '-' + (i + 1),
    title_en: title,
    title_ar: p.title_ar,
    donor: p.donor,
    donor_ar: p.donor.split(' & ').map((d) => DONOR_AR[d] || d).join(' و '),
    status,
    sectors: sectorsFound.length ? sectorsFound : ['emergencies'],
    states,
    localities,
    beneficiaries: Number(p.beneficiaries) || 0,
    budget: Number(p.budget) || 0,
    currency: 'USD',
    start: p.start || '',
    end: p.end || '',
    summary_en: `${title}. Funded by ${p.donor}. Implementation period ${period}. Status: ${statusEn}.`,
    summary_ar: `${p.title_ar}. بتمويل من ${p.donor.split(' & ').map((d) => DONOR_AR[d] || d).join(' و ')}. فترة التنفيذ ${period}. الحالة: ${statusAr}.`,
    objectives_en: [],
    objectives_ar: [],
    results_en: [],
    results_ar: [],
    indicators_en: [],
    indicators_ar: [],
    image: '',
    published: true,
    featured: i < 3,
    source: 'PANCARE organizational profile (approved budgets, dates and statuses)',
  };
});

const offices = ['Khartoum', 'Red Sea', 'Blue Nile', 'South Kordofan', 'Gedaref', 'Sennar', 'Gezira'];

const locations = [];
projectsOut.forEach((p) => {
  p.states.forEach((state) => {
    const c = centroids.ADM1[state];
    if (!c) return;
    locations.push({
      id: 'loc-' + p.id + '-' + slugify(state),
      name_en: `${state} — ${p.title_en.slice(0, 60)}`,
      name_ar: `${AR_STATE[state] || state} — ${p.title_ar.slice(0, 60)}`,
      type: 'project_site',
      state,
      state_ar: AR_STATE[state] || state,
      locality: '',
      lat: c[0], lng: c[1],
      project: p.id,
      sectors: p.sectors,
      precision: 'admin_centroid',
      activities_en: '', activities_ar: '',
      updated: new Date().toISOString().slice(0, 10),
      published: true,
    });
  });
});

offices.forEach((state) => {
  const c = centroids.ADM1[state];
  if (!c) return;
  locations.push({
    id: 'office-' + slugify(state),
    name_en: `PANCARE office — ${state}`,
    name_ar: `مكتب بانكير — ${AR_STATE[state] || state}`,
    type: 'state_office',
    state, state_ar: AR_STATE[state] || state, locality: '',
    lat: c[0], lng: c[1],
    project: '', sectors: [],
    precision: 'admin_centroid',
    activities_en: 'Fully furnished office with Starlink connectivity and solar-powered IT.',
    activities_ar: 'مكتب مجهز بالكامل مع اتصال ستارلينك وتقنية تعمل بالطاقة الشمسية.',
    updated: '2026-01-01', published: true,
  });
});

[['Abu Hujar', 'Sennar'], ['Ad Dali', 'Sennar']].forEach(([loc, state]) => {
  const c = centroids.ADM2[loc];
  if (!c) return;
  locations.push({
    id: 'site-' + slugify(loc),
    name_en: `${loc} — emergency WASH response`,
    name_ar: `${loc === 'Abu Hujar' ? 'أبو حجار' : 'الدالي'} — استجابة المياه والإصحاح الطارئة`,
    type: 'project_site',
    state, state_ar: AR_STATE[state], locality: loc, locality_ar: loc === 'Abu Hujar' ? 'أبو حجار' : 'الدالي',
    lat: c[0], lng: c[1],
    project: projectsOut.find((p) => /Abu Hujar/i.test(p.title_en))?.id || '',
    sectors: ['wash'],
    precision: 'admin_centroid',
    activities_en: 'Cholera outbreak response: emergency water supply, hygiene promotion and sanitation.',
    activities_ar: 'الاستجابة لتفشي الكوليرا: إمدادات مياه طارئة وتعزيز النظافة والإصحاح.',
    updated: '2025-11-30', published: true,
  });
});

const albums = [
  {
    id: 'alb-identity', slug: 'institutional-identity',
    title_en: 'Institutional identity', title_ar: 'الهوية المؤسسية',
    desc_en: 'The PANCARE logo and institutional board supplied by the organization.',
    desc_ar: 'شعار بانكير واللوحة المؤسسية المقدمة من المنظمة.',
    cover: '/media/logo-mark.png', category: 'identity', state: '', date: '2026-01-01',
    published: true, order: 1,
  },
  {
    id: 'alb-partners', slug: 'partners-and-recognition',
    title_en: 'Partners and recognition', title_ar: 'الشركاء والتقدير',
    desc_en: 'Partnership and recognition materials supplied by the organization.',
    desc_ar: 'مواد الشراكة والتقدير المقدمة من المنظمة.',
    cover: '/media/partners-poster.jpg', category: 'partners', state: '', date: '2026-01-01',
    published: true, order: 2,
  },
];

const images = [
  {
    id: 'img-1', album: 'alb-identity', src: '/media/logo-mark.png',
    title_en: 'PANCARE logo', title_ar: 'شعار بانكير',
    caption_en: 'Official PANCARE logo mark.', caption_ar: 'العلامة الرسمية لشعار بانكير.',
    date: '2026-01-01', state: '', sector: 'identity', project: '', credit: 'PANCARE supplied asset', order: 1, published: true,
  },
  {
    id: 'img-2', album: 'alb-identity', src: '/img/logo-round.jpg',
    title_en: 'PANCARE roundel', title_ar: 'الشعار الدائري',
    caption_en: 'Roundel version of the PANCARE logo.', caption_ar: 'النسخة الدائرية من شعار بانكير.',
    date: '2026-01-01', state: '', sector: 'identity', project: '', credit: 'PANCARE supplied asset', order: 2, published: true,
  },
  {
    id: 'img-3', album: 'alb-identity', src: '/media/infographic-board.jpg',
    title_en: 'Institutional board', title_ar: 'اللوحة المؤسسية',
    caption_en: 'Institutional infographic supplied by PANCARE.', caption_ar: 'لوحة معلومات مؤسسية مقدمة من بانكير.',
    date: '2026-01-01', state: '', sector: 'identity', project: '', credit: 'PANCARE supplied asset', order: 3, published: true,
  },
  {
    id: 'img-4', album: 'alb-partners', src: '/media/partners-poster.jpg',
    title_en: 'Partners and success', title_ar: 'الشركاء والنجاح',
    caption_en: 'Partnership poster supplied by PANCARE.', caption_ar: 'ملصق الشراكة المقدم من بانكير.',
    date: '2026-01-01', state: '', sector: 'partners', project: '', credit: 'PANCARE supplied asset', order: 1, published: true,
  },
  {
    id: 'img-5', album: 'alb-partners', src: '/media/partner-logo.jpg',
    title_en: 'Partner logo', title_ar: 'شعار شريك',
    caption_en: 'Partner logo supplied with the organizational material.', caption_ar: 'شعار شريك مقدم مع المواد المؤسسية.',
    date: '2026-01-01', state: '', sector: 'partners', project: '', credit: 'PANCARE supplied asset', order: 2, published: true,
  },
];

const reports = [
  { id: 'doc-1', title_en: 'PANCARE institutional document 1', title_ar: 'وثيقة مؤسسية 1', year: '2026', type: 'document', file: '/docs/pancare-document-1.pdf', project: '', donor: '', published: true },
  { id: 'doc-2', title_en: 'PANCARE institutional document 2', title_ar: 'وثيقة مؤسسية 2', year: '2026', type: 'document', file: '/docs/pancare-document-2.pdf', project: '', donor: '', published: true },
  { id: 'doc-3', title_en: 'PANCARE institutional document 3', title_ar: 'وثيقة مؤسسية 3', year: '2026', type: 'document', file: '/docs/pancare-document-3.pdf', project: '', donor: '', published: true },
];

const partnerNames = [
  ['Humanitarian Aid Commission (HAC)', 'مفوضية العون الإنساني'],
  ['Commissioner of Refugees (COR)', 'المفوضية القومية للاجئين'],
  ['Federal Ministry of Health', 'وزارة الصحة الاتحادية'],
  ['Ministry of Education', 'وزارة التربية والتعليم'],
  ['Ministry of Labour and Social Development', 'وزارة العمل والتنمية الاجتماعية'],
  ['Ministry of Agriculture and Forests', 'وزارة الزراعة والغابات'],
  ['National Council for Child Welfare', 'المجلس القومي لرعاية الطفولة'],
  ['OCHA', 'مكتب تنسيق الشؤون الإنسانية'],
  ['World Health Organization (WHO)', 'منظمة الصحة العالمية'],
  ['UNFPA', 'صندوق الأمم المتحدة للسكان'],
  ['UNICEF', 'اليونيسف'],
  ['The World Bank', 'البنك الدولي'],
  ['WFP', 'برنامج الأغذية العالمي'],
  ['UNHCR', 'المفوضية السامية لشؤون اللاجئين'],
  ['Sudan Humanitarian Fund (SHF)', 'صندوق السودان الإنساني'],
  ['UNDP', 'برنامج الأمم المتحدة الإنمائي'],
  ['FAO', 'منظمة الأغذية والزراعة'],
  ['UN CERF', 'الصندوق المركزي للاستجابة للطوارئ'],
  ['IOM', 'المنظمة الدولية للهجرة'],
  ['Plan International', 'بلان الدولية'],
  ['World Vision', 'وورلد فيجن'],
  ['Save the Children', 'منظمة إنقاذ الطفولة'],
  ['Médecins Sans Frontières', 'أطباء بلا حدود'],
  ['Muslim Aid', 'المسلم إيد'],
  ['GOAL', 'منظمة جول'],
  ['Vétérinaires Sans Frontières Germany', 'أطباء بيطريون بلا حدود – ألمانيا'],
  ['ASB – Arbeiter-Samariter-Bund', 'منظمة الإغاثة الألمانية (ASB)'],
  ['S.T.A.C.O', 'منظمة ستاكو'],
];

const partners = partnerNames.map(([en, ar], i) => ({
  id: 'partner-' + (i + 1),
  name_en: en, name_ar: ar,
  logo: '', type: i < 7 ? 'government' : 'humanitarian',
  url: '', projects: [], published: true, order: i + 1,
}));

const org = {
  name_en: 'Pan Health Care Organization',
  name_ar: 'منظمة الرعاية الصحية الشاملة – بانكير',
  short_en: 'PANCARE', short_ar: 'بانكير',
  tagline_en: 'Working with communities across Sudan since 2003',
  tagline_ar: 'تعمل مع المجتمعات في السودان منذ 2003',
  hero_en: 'A child fed today, a future saved tomorrow',
  hero_ar: 'طفل يُغذّى اليوم، ومستقبل يُنقذ غدًا',
  established: '2003-01-10',
  legal_en: 'Registered with the Humanitarian Aid Commission (HAC), No. 1349, under the Sudan Voluntary Work Act. National, non-governmental, non-political and non-religious humanitarian organization.',
  legal_ar: 'مسجلة لدى مفوضية العون الإنساني برقم 1349 بموجب قانون العمل الطوعي السوداني. منظمة إنسانية وطنية غير حكومية وغير سياسية وغير دينية.',
  vision_en: 'A leading community-enabling organization delivering sustainable and diverse health and development services that promote equity, resilience and lasting impact.',
  vision_ar: 'منظمة رائدة تُمكّن المجتمعات وتقدم خدمات صحية وإنمائية مستدامة ومتنوعة تعزز الإنصاف والصمود والأثر المستدام.',
  mission_en: 'PANCARE is committed to delivering a comprehensive range of effective health interventions in humanitarian settings through curative, preventive, protective and promotive services, nutrition support, WASH interventions and protection initiatives, guided by integrated and sustainable development efforts.',
  mission_ar: 'تلتزم بانكير بتقديم مجموعة شاملة من التدخلات الصحية الفعالة في السياقات الإنسانية عبر الخدمات العلاجية والوقائية والحماية والتعزيز، ودعم التغذية، وتدخلات المياه والإصحاح، ومبادرات الحماية، في إطار جهود تنموية متكاملة ومستدامة.',
  values: [
    { en: 'Excellence', ar: 'التميز' },
    { en: 'Accountability and transparency', ar: 'المساءلة والشفافية' },
    { en: 'Equality', ar: 'المساواة' },
    { en: 'Respect for human dignity and rights', ar: 'احترام الكرامة والحقوق الإنسانية' },
    { en: 'Effectiveness and efficiency', ar: 'الفاعلية والكفاءة' },
    { en: 'Participatory engagement', ar: 'المشاركة المجتمعية' },
    { en: 'Sustainability', ar: 'الاستدامة' },
  ],
  principles: [
    { en: 'Humanity: alleviating suffering and protecting life, health and dignity wherever needs arise.', ar: 'الإنسانية: تخفيف المعاناة وحماية الحياة والصحة والكرامة حيثما وجدت الحاجة.' },
    { en: 'Neutrality: independent of political, racial, religious or ideological positions.', ar: 'الحياد: الاستقلال عن المواقف السياسية أو العرقية أو الدينية أو الأيديولوجية.' },
    { en: 'Impartiality: responding solely based on need.', ar: 'عدم التحيز: الاستجابة على أساس الحاجة فقط.' },
    { en: 'Operational independence: deciding freely from political, economic or military influence.', ar: 'الاستقلال التشغيلي: القرار الحر بعيدًا عن التأثير السياسي أو الاقتصادي أو العسكري.' },
    { en: 'Solidarity: standing with affected communities in mutual support and shared responsibility.', ar: 'التضامن: الوقوف مع المجتمعات المتأثرة في الدعم المتبادل والمسؤولية المشتركة.' },
  ],
  approach: [
    { title_en: 'Evidence-based planning', title_ar: 'التخطيط القائم على الأدلة', body_en: 'Baseline surveys, needs assessments and pre-implementation studies inform strategic planning and adaptive program management.', body_ar: 'تُستخدم المسوحات الأساسية وتقييمات الاحتياج والدراسات القبلية في التخطيط الاستراتيجي والإدارة التكيفية للبرامج.' },
    { title_en: 'Institutional collaboration', title_ar: 'التعاون المؤسسي', body_en: 'Close coordination with line ministries ensures technical integrity, national compliance and government ownership.', body_ar: 'التنسيق الوثيق مع الوزارات المختصة يضمن السلامة الفنية والالتزام الوطني والملكية الحكومية.' },
    { title_en: 'Partnership and coordination', title_ar: 'الشراكة والتنسيق', body_en: 'Active collaboration with humanitarian and development actors, local authorities and coordination platforms prevents duplication of effort.', body_ar: 'التعاون النشط مع الجهات الإنسانية والتنموية والسلطات المحلية ومنصات التنسيق يمنع تكرار الجهود.' },
    { title_en: 'Community-based implementation', title_ar: 'التنفيذ المجتمعي', body_en: 'PANCARE co-implements with CBOs, building their capacity to assume full ownership through structured exit and transition strategies.', body_ar: 'تنفذ بانكير بالشراكة مع منظمات المجتمع المحلي وتبني قدراتها لتولي الملكية الكاملة عبر استراتيجيات خروج وانتقال منظمة.' },
    { title_en: 'Sustainability planning', title_ar: 'تخطيط الاستدامة', body_en: 'Public-private partnerships, community contributions and government co-financing reduce dependency on international relief funding.', body_ar: 'الشراكات بين القطاعين العام والخاص ومساهمات المجتمع والتمويل الحكومي المشترك تقلل الاعتماد على التمويل الإغاثي الدولي.' },
    { title_en: 'Do No Harm', title_ar: 'عدم الإضرار', body_en: 'Protection work strengthens community-based structures and ensures external resources do not deepen existing tensions.', body_ar: 'يعزز عمل الحماية الهياكل المجتمعية ويضمن ألا تؤدي الموارد الخارجية إلى تعميق التوترات القائمة.' },
  ],
  governance_en: 'A Board of Directors appoints an Internal Auditor, donor compliance personnel and sectoral advisors for oversight and technical guidance. The Country Director leads the management team, which includes Program, Resources Mobilization and Quality Assurance, Operations, Finance, MEAL, HR and sector heads.',
  governance_ar: 'يعين مجلس الإدارة مدققًا داخليًا ومسؤولي الامتثال للمانحين ومستشارين قطاعيين للإشراف والتوجيه الفني. يقود المدير القطري فريق الإدارة الذي يضم البرامج وتعبئة الموارد وضمان الجودة والعمليات والمالية والرصد والتقييم والموارد البشرية ورؤساء القطاعات.',
  capacity_en: 'Technical experts across health, nutrition, WASH, protection and early recovery; long-standing operational presence in Sudan; and strong financial, administrative, logistical and supply chain systems, with internal reviews, compliance assessments and annual independent audits.',
  capacity_ar: 'خبراء فنيون في الصحة والتغذية والمياه والإصحاح والحماية والتعافي المبكر؛ وحضور تشغيلي راسخ في السودان؛ وأنظمة مالية وإدارية ولوجستية وسلاسل إمداد قوية، مع مراجعات داخلية وتقييمات امتثال وتدقيق خارجي سنوي.',
  networks_en: 'Active member of the World Association of Non-Governmental Organizations (WANGO) and the Advisory Group of the International Cities of Peace Alliance, with sustained engagement with UN bodies, international institutions, INGOs and civil society.',
  networks_ar: 'عضو نشط في الرابطة العالمية للمنظمات غير الحكومية (WANGO) وفي المجموعة الاستشارية لتحالف المدن الدولية للسلام، مع تفاعل مستمر مع هيئات الأمم المتحدة والمؤسسات الدولية والمنظمات غير الحكومية والمجتمع المدني.',
  stats: [
    { value: '23', label_en: 'Years of operation', label_ar: 'سنوات العمل' },
    { value: '150+', label_en: 'Staff', label_ar: 'الموظفون' },
    { value: '1,200+', label_en: 'Volunteers', label_ar: 'المتطوعون' },
    { value: '8', label_en: 'States covered', label_ar: 'الولايات المغطاة' },
    { value: '$9.5M+', label_en: 'Managed 2022–24', label_ar: 'المُدار 2022–24' },
  ],
  offices,
  contact: {
    email: 'info@panhealthcare.org',
    phones: ['+249 912356724', '+249 123270038'],
    website: 'www.panhealthcare.org',
    social: '@panhealthcare',
    address_en: 'HQ Office — Khartoum, Sudan',
    address_ar: 'المكتب الرئيسي — الخرطوم، السودان',
  },
};

const doc = {
  version: 1,
  settings: {
    org,
    sector_list: sectors,
    generated_at: new Date().toISOString(),
    source: 'PANCARE organizational profile',
  },
  projects: projectsOut,
  albums,
  images,
  news: [],
  reports,
  partners,
  locations,
  users: [],
  messages: [],
  audit: [],
};

fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'data/seed.json'), JSON.stringify(doc, null, 1), 'utf8');
console.log('seed written:', {
  projects: projectsOut.length,
  locations: locations.length,
  albums: albums.length,
  images: images.length,
  partners: partners.length,
  reports: reports.length,
});
