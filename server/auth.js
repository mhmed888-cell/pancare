'use strict';
/**
 * Session authentication with scrypt password hashing and role based access.
 * Sessions live in server memory; cookies are HttpOnly, SameSite=Lax and signed
 * by an opaque random token (no user data in the cookie).
 */
const crypto = require('crypto');
const store = require('./store');

const ROLES = { super_admin: 5, admin: 4, content_manager: 3, editor: 2, viewer: 1 };
const ROLE_LABELS = {
  super_admin: { en: 'Super Admin', ar: 'مدير عام أعلى' },
  admin: { en: 'Administrator', ar: 'مدير النظام' },
  content_manager: { en: 'Content Manager', ar: 'مدير المحتوى' },
  editor: { en: 'Editor', ar: 'محرر' },
  viewer: { en: 'Viewer', ar: 'مشاهد' },
};

const sessions = new Map();
const SESSION_TTL = 1000 * 60 * 60 * 12;

function hashPassword(password, salt) {
  const useSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), useSalt, 64).toString('hex');
  return { salt: useSalt, hash };
}

function verifyPassword(password, user) {
  if (!user || !user.password_hash || !user.salt) return false;
  const candidate = crypto.scryptSync(String(password), user.salt, 64);
  const expected = Buffer.from(user.password_hash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

function publicUser(user) {
  if (!user) return null;
  const { password_hash, salt, ...rest } = user;
  return rest;
}

async function createUser({ name, email, password, role }) {
  const { salt, hash } = hashPassword(password);
  return store.insert('users', {
    name,
    email: String(email).toLowerCase().trim(),
    role: ROLES[role] ? role : 'editor',
    salt,
    password_hash: hash,
    active: true,
  });
}

function authenticate(email, password) {
  const user = store.findBy('users', 'email', String(email || '').toLowerCase().trim());
  if (!user || user.active === false) return null;
  if (!verifyPassword(password, user)) return null;
  return user;
}

async function createSession(user) {
  const token = crypto.randomBytes(32).toString('hex');
  const session = {
    userId: user.id,
    role: user.role,
    csrf: crypto.randomBytes(24).toString('hex'),
    expires: Date.now() + SESSION_TTL,
  };
  sessions.set(token, session);
  // Persist the session so sign-in survives a restart or a second instance.
  if (store.db.enabled) await store.db.saveSession(token, session);
  return token;
}

async function getSession(token) {
  if (!token) return null;
  let session = sessions.get(token);
  if (!session && store.db.enabled) {
    session = await store.db.loadSession(token);
    if (session) sessions.set(token, session);
  }
  if (!session) return null;
  if (session.expires < Date.now()) {
    sessions.delete(token);
    if (store.db.enabled) await store.db.deleteSession(token);
    return null;
  }
  const user = store.get('users', session.userId);
  if (!user || user.active === false) {
    sessions.delete(token);
    return null;
  }
  return { ...session, user };
}

async function destroySession(token) {
  if (!token) return;
  sessions.delete(token);
  if (store.db.enabled) await store.db.deleteSession(token);
}

function hasRole(user, minimum) {
  if (!user) return false;
  return (ROLES[user.role] || 0) >= (ROLES[minimum] || 99);
}

/** Attach req.user / res.locals.user and the CSRF token for every request. */
async function attachUser(req, res, next) {
  const token = req.cookies ? req.cookies.pc_sid : null;
  const session = await getSession(token);
  req.sessionToken = token;
  req.user = session ? session.user : null;
  req.csrfToken = session ? session.csrf : null;
  res.locals.user = req.user;
  res.locals.csrfToken = req.csrfToken;
  res.locals.roleLabels = ROLE_LABELS;
  res.locals.hasRole = (minimum) => hasRole(req.user, minimum);
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) return res.redirect('/admin/login?next=' + encodeURIComponent(req.originalUrl));
  next();
}

function requireRole(minimum) {
  return (req, res, next) => {
    if (!req.user) return res.redirect('/admin/login');
    if (!hasRole(req.user, minimum)) {
      return res.status(403).render('admin/denied', {
        title: 'Access denied',
        needed: minimum,
      });
    }
    next();
  };
}

function checkCsrf(req, res, next) {
  if (req.method !== 'POST') return next();
  // Admin forms post the token as `csrf` (see views/admin/*.ejs); API clients may
  // send `_csrf` or the x-csrf-token header. Accept all three.
  const body = req.body || {};
  const sent = body.csrf || body._csrf || req.get('x-csrf-token');
  if (!req.user || !req.csrfToken || sent !== req.csrfToken) {
    return res.status(403).send('Invalid or expired form token. Reload the page and try again.');
  }
  next();
}

module.exports = {
  ROLES,
  ROLE_LABELS,
  hashPassword,
  verifyPassword,
  createUser,
  authenticate,
  createSession,
  destroySession,
  getSession,
  attachUser,
  requireAuth,
  requireRole,
  hasRole,
  checkCsrf,
  publicUser,
};
