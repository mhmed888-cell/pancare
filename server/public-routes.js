'use strict';

/**
 * PANCARE — public routes.
 * Every render call supplies exactly the locals its EJS view consumes.
 */

const crypto = require('crypto');

const CSRF_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

function signCsrf(ts) {
  return crypto.createHmac('sha256', CSRF_SECRET).update(String(ts)).digest('hex').slice(0, 32);
}
function issueCsrf() {
  const ts = Date.now();
  return `${ts}.${signCsrf(ts)}`;
}
function validCsrf(token) {
  const raw = String(token || '');
  const [ts, sig] = raw.split('.');
  if (!ts || !sig) return false;
  if (Date.now() - Number(ts) > 1000 * 60 * 60 * 6) return false;
  const expected = signCsrf(ts);
  return expected.length === sig.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
}

module.exports = function registerPublicRoutes(app, ctx) {
  const { store, published, num, asArray, portfolio, stateList, findSector, projectBySlug } = ctx;

  /* ------------------------------------------------------------- selectors */
  const settings = () => store.load().settings || {};
  const orgOf = () => settings().org || {};
  const sectorList = () => asArray(settings().sector_list);
  const allProjects = () => published(store.all('projects'));
  const allImages = () => published(store.all('images'));
  const allAlbums = () => published(store.all('albums'));
  const allPartners = () => published(store.all('partners'));
  const allReports = () => published(store.all('reports'));
  const allLocations = () => published(store.all('locations'));
  const allNews = () => published(store.all('news') || []);

  const slugify = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

  function sectorTitle(slug, L) {
    const s = findSector(slug);
    return s ? L(s, 'title') || s.slug : slug || '';
  }
  function projectTitle(slugOrId, L) {
    const p = allProjects().find((x) => x.slug === slugOrId || x.id === slugOrId);
    return p ? L(p, 'title') : '';
  }

  /* -------------------------------------------------------------- decorators */
  function decoProject(p, L) {
    const sectors = asArray(p.sectors);
    return Object.assign({}, p, {
      sectors,
      sector_slugs: sectors,
      sector_label: sectors.map((s) => sectorTitle(s, L)).filter(Boolean).join(' · '),
      location_names: asArray(p.states),
      location_text: asArray(p.states).join(' · '),
      states: asArray(p.states),
      localities: asArray(p.localities),
      period: [p.start, p.end].filter(Boolean).join(' — '),
      donor_label: L(p, 'donor') || p.donor || '',
      cover: p.image || '',
      badge: p.status || '',
    });
  }

  function decoImage(img, L) {
    const caption = L(img, 'caption');
    return Object.assign({}, img, {
      full: img.full || img.src,
      caption,
      description: caption,
      activity: L(img, 'title'),
      title: L(img, 'title'),
      location: img.state || '',
      sector_label: img.sector ? sectorTitle(img.sector, L) : '',
      project_title: img.project ? projectTitle(img.project, L) : '',
      album_slug: img.album || '',
    });
  }

  function albumPhotos(a, imgs) {
    return imgs.filter((i) => i.album === a.slug || i.album === a.id);
  }

  function decoAlbum(a, L, imgs) {
    const photos = albumPhotos(a, imgs);
    return Object.assign({}, a, {
      title: L(a, 'title'),
      description: L(a, 'desc'),
      cover: a.cover || (photos[0] && photos[0].src) || '',
      count: photos.length,
      photos: photos.length,
      sector_label: a.category || '',
    });
  }

  function decoPartner(p, L) {
    const name = L(p, 'name');
    const abbr = (p.abbr || name.split(/\s+/).filter((w) => /^[A-Z]/.test(w)).map((w) => w[0]).join('')).slice(0, 6);
    return Object.assign({}, p, {
      name,
      abbr: abbr || name.slice(0, 3).toUpperCase(),
      kind_label: p.type || '',
      project_count: asArray(p.projects).length,
      projects: asArray(p.projects),
    });
  }

  function decoReport(r, L) {
    const title = L(r, 'title');
    return Object.assign({}, r, {
      title,
      description: L(r, 'description') || '',
      type_label: r.type || '',
      language: r.language || 'EN',
      size_label: r.size || '',
      date: r.year || '',
      project_title: r.project ? projectTitle(r.project, L) : '',
    });
  }

  function decoLocation(l, L) {
    const sectors = asArray(l.sectors);
    return Object.assign({}, l, {
      name: L(l, 'name'),
      sectors,
      sector_label: sectors.map((s) => sectorTitle(s, L)).filter(Boolean).join(' · '),
      project_title: l.project ? projectTitle(l.project, L) : '',
      project_slug: (allProjects().find((p) => p.slug === l.project || p.id === l.project) || {}).slug || '',
      state_label: l.state || '',
      locality_label: l.locality || '',
      type_label: l.type || '',
    });
  }

  /** Programme updates and success stories derived from the project register. */
  function decoNewsRow(n, L) {
    return Object.assign({}, n, {
      title: L(n, 'title'),
      excerpt: L(n, 'excerpt') || L(n, 'summary') || '',
      body: L(n, 'body') || L(n, 'summary') || '',
      type_label: n.type === 'story' ? 'Success story' : 'Programme update',
    });
  }

  function newsFeed(L) {
    const stored = allNews();
    if (stored.length) return stored.map((n) => decoNewsRow(n, L));
    const out = [];
    allProjects().forEach((p) => {
      const title = L(p, 'title');
      const summary = L(p, 'summary');
      const results = L(p, 'results');
      const objectives = L(p, 'objectives');
      const states = asArray(p.states).join(' · ');
      out.push({
        slug: `${p.slug}-update`,
        title,
        excerpt: (results || summary || '').slice(0, 220),
        body: [summary, objectives, results].filter(Boolean).join('\n\n'),
        date: p.end || p.start || '',
        author: 'PANCARE',
        cover: p.image || '',
        project_slug: p.slug,
        project_title: title,
        states,
        sectors: asArray(p.sectors),
        type: 'update',
        type_label: 'Programme update',
        published: true,
      });
      if (results) {
        out.push({
          slug: `${p.slug}-story`,
          title,
          excerpt: results.slice(0, 220),
          body: [results, objectives, summary].filter(Boolean).join('\n\n'),
          date: p.end || p.start || '',
          author: 'PANCARE',
          cover: p.image || '',
          project_slug: p.slug,
          project_title: title,
          states,
          sectors: asArray(p.sectors),
          type: 'story',
          type_label: 'Success story',
          published: true,
        });
      }
    });
    return out.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }

  /* ==================================================================== HOME */
  app.get('/', (req, res) => {
    const L = res.locals.L;
    const t = res.locals.t;
    const projs = allProjects().map((p) => decoProject(p, L));
    const imgs = allImages().map((i) => decoImage(i, L));
    const secs = sectorList();
    const pf = portfolio();
    const sites = allLocations();

    const projectsBySector = {};
    secs.forEach((s) => {
      projectsBySector[s.slug] = projs.filter((p) => p.sectors.includes(s.slug)).length;
    });

    const stats = [
      { value: String(pf.projects), label_en: 'Projects delivered', label_ar: 'مشروعاً منفذاً' },
      { value: String(pf.states), label_en: 'States covered', label_ar: 'ولاية مغطاة' },
      { value: pf.beneficiaries ? pf.beneficiaries.toLocaleString('en-US') : '—', label_en: 'People reached', label_ar: 'مستفيد' },
      { value: String(sites.length), label_en: 'Programme sites mapped', label_ar: 'موقعاً على الخريطة' },
    ];

    res.render('home', {
      title: null,
      org: orgOf(),
      portfolio: pf,
      counts: { projectsBySector, projects: pf.projects, sectors: secs.length, sites: sites.length },
      stats,
      sectors: secs,
      projects: projs,
      featured: (projs.filter((p) => p.featured).length ? projs.filter((p) => p.featured) : projs).slice(0, 3),
      galleryPreview: imgs.slice(0, 6),
      news: newsFeed(L).slice(0, 3),
      partners: allPartners().map((p) => decoPartner(p, L)).slice(0, 12),
      canonical: '/',
    });
  });

  /* =================================================================== ABOUT */
  app.get('/about', (req, res) => {
    const L = res.locals.L;
    const org = orgOf();
    const pf = portfolio();
    const networks = asArray(org.networks).length
      ? asArray(org.networks)
      : String(L(org, 'networks') || '')
          .split(/[;•\n]/)
          .map((s) => s.trim())
          .filter(Boolean);

    res.render('about', {
      title: res.locals.t('about_pancare'),
      org,
      portfolio: pf,
      values: org.values || [],
      principles: org.principles || [],
      objectives: org.objectives || [],
      networks,
      sectors: sectorList(),
      partners: allPartners().map((p) => decoPartner(p, L)),
      canonical: '/about',
    });
  });

  /* ================================================================= SECTORS */
  app.get('/sectors', (req, res) => {
    const L = res.locals.L;
    const projs = allProjects().map((p) => decoProject(p, L));
    const secs = sectorList();
    const projectsBySector = {};
    secs.forEach((s) => {
      projectsBySector[s.slug] = projs.filter((p) => p.sectors.includes(s.slug)).length;
    });
    res.render('sectors', {
      title: res.locals.t('areas_of_intervention'),
      sectors: secs,
      counts: { projectsBySector },
      projects: projs,
      canonical: '/sectors',
    });
  });

  app.get('/sectors/:slug', (req, res, next) => {
    const sector = findSector(req.params.slug);
    if (!sector) return next();
    const L = res.locals.L;
    const projs = allProjects()
      .filter((p) => asArray(p.sectors).includes(sector.slug))
      .map((p) => decoProject(p, L));
    const imgs = allImages()
      .filter((i) => i.sector === sector.slug)
      .map((i) => decoImage(i, L));

    res.render('sector', {
      title: L(sector, 'title'),
      sector: Object.assign({}, sector, { title: L(sector, 'title'), summary: L(sector, 'summary') }),
      projects: projs,
      related_projects: allProjects()
        .filter((p) => !asArray(p.sectors).includes(sector.slug))
        .slice(0, 3)
        .map((p) => decoProject(p, L)),
      images: imgs,
      canonical: `/sectors/${sector.slug}`,
    });
  });

  /* ================================================================ PROJECTS */
  app.get('/projects', (req, res) => {
    const L = res.locals.L;
    const projs = allProjects().map((p) => decoProject(p, L));
    const q = String(req.query.q || '').trim().toLowerCase();
    const sector = String(req.query.sector || '').trim();
    const status = String(req.query.status || '').trim();

    let rows = projs;
    if (q) {
      rows = rows.filter((p) =>
        [p.title_en, p.title_ar, p.summary_en, p.summary_ar, p.slug].join(' ').toLowerCase().includes(q),
      );
    }
    if (sector) rows = rows.filter((p) => p.sectors.includes(sector));
    if (status) rows = rows.filter((p) => p.status === status);

    const donors = {};
    projs.forEach((p) => {
      const d = p.donor_label;
      if (d) donors[d] = (donors[d] || 0) + 1;
    });

    res.render('projects', {
      title: res.locals.t('nav_projects'),
      projects: rows,
      all: projs,
      total: projs.length,
      donors: Object.keys(donors).map((name) => ({ name, count: donors[name] })),
      sectors: sectorList(),
      query: req.query,
      q,
      selected: { sector, status },
      canonical: '/projects',
    });
  });

  app.get('/projects/:slug', (req, res, next) => {
    const project = projectBySlug(req.params.slug);
    if (!project) return next();
    const L = res.locals.L;
    const deco = decoProject(project, L);
    const sites = allLocations()
      .filter((l) => l.project === project.slug || l.project === project.id)
      .map((l) => decoLocation(l, L));
    const imgs = allImages()
      .filter((i) => i.project === project.slug || i.project === project.id)
      .map((i) => decoImage(i, L));
    const stories = newsFeed(L).filter((n) => n.project_slug === project.slug);
    const docs = allReports()
      .filter((r) => r.project === project.slug)
      .map((r) => decoReport(r, L));
    const sector = asArray(project.sectors).length ? findSector(asArray(project.sectors)[0]) : null;

    res.render('project', {
      title: L(project, 'title'),
      project: deco,
      sector: sector ? Object.assign({}, sector, { title: L(sector, 'title') }) : null,
      locations: sites,
      images: imgs,
      stories,
      documents: docs,
      docs,
      canonical: `/projects/${project.slug}`,
    });
  });

  /* ==================================================================== NEWS */
  function renderFeed(req, res, type, basePath, headingKey) {
    const L = res.locals.L;
    const t = res.locals.t;
    const rows = newsFeed(L).filter((n) => (type === 'all' ? true : n.type === type));
    const q = String(req.query.q || '').trim().toLowerCase();
    const filtered = q
      ? rows.filter((n) => [n.title, n.excerpt, n.states].join(' ').toLowerCase().includes(q))
      : rows;

    res.render('posts', {
      title: t(headingKey),
      heading: t(headingKey),
      lead: t('latest_updates_lead'),
      basePath,
      types: [
        { value: 'all', label: t('all'), href: basePath, active: !req.query.type },
        { value: 'update', label: 'Programme updates', href: `${basePath}?type=update`, active: req.query.type === 'update' },
        { value: 'story', label: t('success_stories'), href: `${basePath}?type=story`, active: req.query.type === 'story' },
      ],
      query: req.query,
      q,
      posts: filtered,
      canonical: basePath,
    });
  }

  app.get('/news', (req, res) => renderFeed(req, res, req.query.type === 'story' ? 'story' : 'all', '/news', 'nav_news'));
  app.get('/stories', (req, res) => renderFeed(req, res, 'story', '/stories', 'success_stories'));

  app.get(['/news/:slug', '/stories/:slug'], (req, res, next) => {
    const L = res.locals.L;
    const feed = newsFeed(L);
    const post = feed.find((n) => n.slug === req.params.slug);
    if (!post) return next();
    const basePath = req.path.startsWith('/stories') ? '/stories' : '/news';
    const project = allProjects().find((p) => p.slug === post.project_slug);
    res.render('post', {
      title: post.title,
      post,
      basePath,
      stories: feed.filter((n) => n.type === 'story' && n.slug !== post.slug).slice(0, 3),
      related: feed.filter((n) => n.slug !== post.slug).slice(0, 3),
      related_project: project ? decoProject(project, L) : null,
      related_updates: feed.filter((n) => n.project_slug === post.project_slug && n.slug !== post.slug),
      canonical: `${basePath}/${post.slug}`,
    });
  });

  /* ================================================================= GALLERY */
  app.get('/gallery', (req, res) => {
    const L = res.locals.L;
    const imgs = allImages().map((i) => decoImage(i, L));
    res.render('gallery', {
      title: res.locals.t('media_gallery'),
      albums: allAlbums().map((a) => decoAlbum(a, L, imgs)),
      images: imgs,
      total: imgs.length,
      canonical: '/gallery',
    });
  });

  app.get('/gallery/:slug', (req, res, next) => {
    const album = allAlbums().find((a) => a.slug === req.params.slug);
    if (!album) return next();
    const L = res.locals.L;
    const imgs = allImages().map((i) => decoImage(i, L));
    const inAlbum = albumPhotos(album, imgs);
    const states = [...new Set(inAlbum.map((i) => i.state).filter(Boolean))];
    const sectorSlugs = [...new Set(inAlbum.map((i) => i.sector).filter(Boolean))];

    const filters = [{ label: res.locals.t('all'), href: `/gallery/${album.slug}`, active: true }].concat(
      states.map((s) => ({ label: s, href: `/gallery/${album.slug}?state=${encodeURIComponent(s)}`, active: false })),
      sectorSlugs.map((s) => ({
        label: sectorTitle(s, L),
        href: `/gallery/${album.slug}?sector=${encodeURIComponent(s)}`,
        active: false,
      })),
    );

    const state = String(req.query.state || '');
    const sector = String(req.query.sector || '');
    const rows = inAlbum.filter((i) => (!state || i.state === state) && (!sector || i.sector === sector));

    res.render('album', {
      title: L(album, 'title'),
      album: decoAlbum(album, L, imgs),
      images: rows,
      filters,
      selected: { state, sector },
      canonical: `/gallery/${album.slug}`,
    });
  });

  /* ===================================================================== GIS */
  function geoSummary() {
    const sites = allLocations();
    const states = {};
    const localities = {};
    sites.forEach((l) => {
      if (!l.state) return;
      const s = states[l.state] || (states[l.state] = { name: l.state, name_ar: l.state_ar || l.state, count: 0, lat: 0, lng: 0, n: 0 });
      s.count += 1;
      s.lat += num(l.lat);
      s.lng += num(l.lng);
      s.n += 1;
      if (l.locality) {
        const key = `${l.state}|${l.locality}`;
        const c = localities[key] || (localities[key] = { name: l.locality, state: l.state, count: 0, lat: 0, lng: 0, n: 0 });
        c.count += 1;
        c.lat += num(l.lat);
        c.lng += num(l.lng);
        c.n += 1;
      }
    });
    return {
      states: Object.values(states).map((s) => ({ ...s, lat: s.n ? s.lat / s.n : 0, lng: s.n ? s.lng / s.n : 0 })),
      localities: Object.values(localities).map((c) => ({ ...c, lat: c.n ? c.lat / c.n : 0, lng: c.n ? c.lng / c.n : 0 })),
    };
  }

  app.get('/gis', (req, res) => {
    const L = res.locals.L;
    const t = res.locals.t;
    const sites = allLocations().map((l) => decoLocation(l, L));
    const summary = geoSummary();
    const siteTypes = [...new Set(sites.map((s) => s.type).filter(Boolean))].map((type) => ({
      value: type,
      label: type === 'state_office' ? t('state_offices') || type : t('project_sites') || type,
    }));
    const sectors = sectorList();
    const projectFilter = allProjects().map((p) => ({ slug: p.slug, title: L(p, 'title') }));

    res.render('gis', {
      title: t('gis_title'),
      sites,
      states: summary.states,
      localities: summary.localities,
      siteTypes,
      sectors,
      projectFilter,
      focus: String(req.query.focus || ''),
      query: req.query,
      filters: {
        sector: String(req.query.sector || ''),
        state: String(req.query.state || ''),
        type: String(req.query.type || ''),
      },
      boundaries: { adm1: '/geo/sudan-adm1.geojson', adm2: '/geo/sudan-adm2.geojson' },
      adm1: '/geo/sudan-adm1.geojson',
      adm2: '/geo/sudan-adm2.geojson',
      attribution: 'Boundaries: OCHA/IMWG (CC BY 3.0 IGO) · Tiles: OpenStreetMap contributors',
      canonical: '/gis',
    });
  });

  app.get('/api/sites', (req, res) => {
    const L = res.locals.L;
    const sites = allLocations().map((l) => {
      const d = decoLocation(l, L);
      return {
        id: d.id,
        name: d.name,
        lat: num(d.lat),
        lng: num(d.lng),
        type: d.type,
        state: d.state,
        locality: d.locality,
        sectors: d.sectors,
        sector_label: d.sector_label,
        project: d.project_slug,
        project_title: d.project_title,
        activities: L(l, 'activities'),
        updated: d.updated || '',
      };
    });
    res.json({ count: sites.length, sites, source: 'PANCARE programme data' });
  });

  app.get('/api/stats', (req, res) => {
    const pf = portfolio();
    const summary = geoSummary();
    res.json({
      ...pf,
      sites: allLocations().length,
      statesMapped: summary.states.length,
      localitiesMapped: summary.localities.length,
      photos: allImages().length,
      partners: allPartners().length,
    });
  });

  /* ================================================================ PARTNERS */
  app.get('/partners', (req, res) => {
    const L = res.locals.L;
    res.render('partners', {
      title: res.locals.t('partners_donors'),
      partners: allPartners().map((p) => decoPartner(p, L)),
      canonical: '/partners',
    });
  });

  /* ============================================================ PUBLICATIONS */
  app.get('/publications', (req, res) => {
    const L = res.locals.L;
    res.render('publications', {
      title: res.locals.t('nav_publications'),
      reports: allReports().map((r) => decoReport(r, L)),
      sourceDocs: [],
      canonical: '/publications',
    });
  });

  /* ================================================================= CONTACT */
  const SUBJECTS = [
    { value: 'general', en: 'General enquiry', ar: 'استفسار عام' },
    { value: 'partnership', en: 'Partnership & funding', ar: 'الشراكات والتمويل' },
    { value: 'programme', en: 'Programme information', ar: 'معلومات البرامج' },
    { value: 'media', en: 'Media & communications', ar: 'الإعلام والاتصال' },
    { value: 'careers', en: 'Careers & procurement', ar: 'الوظائف والمشتريات' },
  ];

  app.get('/contact', (req, res) => {
    const org = orgOf();
    const lang = res.locals.lang;
    res.render('contact', {
      title: res.locals.t('nav_contact'),
      org,
      csrf: issueCsrf(),
      sent: req.query.sent === '1',
      error: req.query.error || '',
      form: {},
      subjects: SUBJECTS.map((s) => ({ value: s.value, label: s[lang] || s.en })),
      canonical: '/contact',
    });
  });

  app.post('/contact', async (req, res) => {
    const body = req.body || {};
    const token = body._csrf || body.csrf || req.get('x-csrf-token');
    const honeypot = String(body.website || '').trim();
    const name = String(body.name || '').trim().slice(0, 120);
    const email = String(body.email || '').trim().slice(0, 160);
    const message = String(body.message || '').trim().slice(0, 4000);
    const subject = String(body.subject || 'general').trim().slice(0, 60);

    if (!validCsrf(token) || honeypot || !name || !message || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      return res.redirect('/contact?error=1');
    }
    await store.insert('messages', {
      name,
      email,
      subject,
      message,
      phone: String(body.phone || '').trim().slice(0, 40),
      organisation: String(body.organisation || '').trim().slice(0, 160),
      received: new Date().toISOString(),
      read: false,
    });
    await store.persist();
    await store.audit(email, 'create', 'messages', 'contact-form');
    res.redirect('/contact?sent=1');
  });

  /* ================================================================== SEARCH */
  app.get('/search', (req, res) => {
    const L = res.locals.L;
    const t = res.locals.t;
    const q = String(req.query.q || '').trim();
    const needle = q.toLowerCase();
    const groups = [];
    let total = 0;

    const hit = (...vals) => vals.filter(Boolean).join(' ').toLowerCase().includes(needle);

    if (needle) {
      const projects = allProjects().filter((p) => hit(p.title_en, p.title_ar, p.summary_en, p.summary_ar, p.donor));
      const news = newsFeed(L).filter((n) => hit(n.title, n.excerpt));
      const albums = allAlbums().filter((a) => hit(a.title_en, a.title_ar, a.desc_en, a.desc_ar));
      const reports = allReports().filter((r) => hit(r.title_en, r.title_ar));
      const partners = allPartners().filter((p) => hit(p.name_en, p.name_ar));
      const sectors = sectorList().filter((s) => hit(s.title_en, s.title_ar, s.summary_en, s.summary_ar));
      const sites = allLocations().filter((l) => hit(l.name_en, l.name_ar, l.state, l.locality));

      const push = (label, items) => {
        if (!items.length) return;
        total += items.length;
        groups.push({ label, items });
      };

      push(t('nav_projects'), projects.map((p) => ({
        title: L(p, 'title'),
        sub: [L(p, 'donor'), asArray(p.states).join(' · ')].filter(Boolean).join(' · '),
        href: `/projects/${p.slug}`,
      })));
      push(t('latest_updates'), news.slice(0, 8).map((n) => ({
        title: n.title,
        sub: n.date,
        href: `/news/${n.slug}`,
      })));
      push(t('areas_of_intervention'), sectors.map((s) => ({
        title: L(s, 'title'),
        sub: L(s, 'summary').slice(0, 120),
        href: `/sectors/${s.slug}`,
      })));
      push(t('media_gallery'), albums.map((a) => ({
        title: L(a, 'title'),
        sub: L(a, 'desc').slice(0, 120),
        href: `/gallery/${a.slug}`,
      })));
      push(t('nav_publications'), reports.map((r) => ({
        title: L(r, 'title'),
        sub: r.year,
        href: `/publications#${r.id}`,
      })));
      push(t('partners_donors'), partners.map((p) => ({
        title: L(p, 'name'),
        sub: p.type,
        href: `/partners#${p.id}`,
      })));
      push(t('geographic_coverage'), sites.slice(0, 12).map((l) => ({
        title: L(l, 'name'),
        sub: [l.locality, l.state].filter(Boolean).join(' · '),
        href: `/gis?focus=${encodeURIComponent(l.id)}`,
      })));
    }

    res.render('search', {
      title: t('search'),
      q,
      total,
      groups,
      canonical: '/search',
    });
  });

  app.get('/healthz', async (req, res) => {
    const database = await store.health();
    res.json({
      status: 'ok',
      store: store.backend,
      database,
      projects: allProjects().length,
      sites: allLocations().length,
    });
  });
};
