'use strict';

const express = require('express');
const path = require('node:path');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { Pool } = require('pg');
const { createAuthRouter } = require('./auth');
const { createMediaUploadRouter } = require('./media-router');
const { createMediaReadRouter } = require('./media-read-router');
const { createMediaAdminRouter } = require('./media-admin-router');
const { createAdminAuthRouter } = require('./admin-auth');
const { createAdminBusinessRouter } = require('./admin-business');
const { createCatalogRouter } = require('./catalog');
const { createCustomerBusinessRouter } = require('./customer-business');
const { createGuestScopeRouter } = require('./guest-scope');
const { createGuestBusinessRouter } = require('./guest-business');
const { encryptionKeyFromBase64 } = require('./mfa');
const { createResendMailer } = require('./resend-email');
const { createSmtpMailer } = require('./smtp-email');
const { createTalasanjClient } = require('./talasanj');
const { createTalasanjSyncRouter } = require('./talasanj-sync');
const { createCorsMiddleware } = require('./cors-policy');
const { getRateLimitKey } = require('./client-ip');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const NODE_ENV = process.env.NODE_ENV || 'development';
const DATABASE_URL = process.env.DATABASE_URL;
const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
);

if (!DATABASE_URL) {
  // Fail fast: do not start an API that silently has no database.
  throw new Error('DATABASE_URL is required');
}

const smtpConfigured = Boolean(
  process.env.SMTP_HOST && process.env.SMTP_USER &&
  process.env.SMTP_PASSWORD && process.env.MAHGOLD_EMAIL_FROM
);
const smtpMailer = smtpConfigured
  ? createSmtpMailer({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 465),
      secure: process.env.SMTP_SECURE === 'true',
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASSWORD,
      from: process.env.MAHGOLD_EMAIL_FROM
    })
  : null;
const resendMailer = !smtpMailer && process.env.RESEND_API_KEY && process.env.MAHGOLD_EMAIL_FROM
  ? createResendMailer({ apiKey: process.env.RESEND_API_KEY, from: process.env.MAHGOLD_EMAIL_FROM })
  : null;
const emailMailer = smtpMailer || resendMailer;

const pool = new Pool({
  connectionString: DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  // Host support confirmed PostgreSQL is local-only. Do not disable
  // certificate verification for a remote database. If the host later
  // requires TLS, configure its CA explicitly instead.
  ssl: false
});

pool.on('error', (error) => {
  // Do not log connection strings, credentials, or query parameters.
  console.error('Unexpected idle PostgreSQL client error:', error.message);
});

app.disable('x-powered-by');
app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false);
app.use(helmet());
app.use(express.json({ limit: '48kb', strict: true }));

// Exact-origin CORS only. Empty allow-list means same-origin/server use only.
app.use(createCorsMiddleware({ allowedOrigins: ALLOWED_ORIGINS }));

const generalLimiter = rateLimit({
  // Resolve only the socket peer or explicitly enabled Passenger header;
  // IPv6 addresses are grouped by /56 to prevent address-rotation bypass.
  validate: { xForwardedForHeader: false },
  keyGenerator: getRateLimitKey,
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { ok: false, error: 'rate_limit_exceeded' }
});
app.use('/api/', generalLimiter);

// Liveness only: confirms the Node process is running.
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'mahgold-api', environment: NODE_ENV });
});

// Readiness: safe DB connectivity probe. Never return DB host, username,
// schema names, SQL text, or driver error details to the client.
app.get('/api/ready', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.json({ ok: true, database: 'available' });
  } catch (error) {
    console.error('Database readiness check failed:', error.message);
    return res.status(503).json({ ok: false, database: 'unavailable' });
  }
});

// Independent customer auth routes. Secrets are mandatory; delivery stays
// disabled until an approved provider adapter is supplied.
app.use('/api/auth', createAuthRouter({
  pool,
  otpHmacSecret: process.env.OTP_HMAC_SECRET,
  rateHmacSecret: process.env.RATE_HMAC_SECRET
}));

const talasanjClient = process.env.TALASANJ_KEY
  ? createTalasanjClient({ apiKey: process.env.TALASANJ_KEY })
  : null;
app.use('/', createTalasanjSyncRouter({
  pool,
  client: talasanjClient,
  syncSecret: process.env.TALASANJ_SYNC_SECRET,
  pricingCertificationCheck: async () => {
    const result = await pool.query(
      'SELECT mahgold_private.talasanj_pricing_reconciliation_is_certified() AS certified'
    );
    return result.rows[0]?.certified === true;
  }
}));

app.use('/api', createCatalogRouter({ pool }));
app.use('/api', createCustomerBusinessRouter({ pool, rateHmacSecret: process.env.RATE_HMAC_SECRET }));
if (process.env.GUEST_SCOPE_HMAC_SECRET) {
  app.use('/api', createGuestScopeRouter({ pool, hmacSecret: process.env.GUEST_SCOPE_HMAC_SECRET }));
  app.use('/api', createGuestBusinessRouter({ pool, hmacSecret: process.env.GUEST_SCOPE_HMAC_SECRET }));
}

app.use('/api', createAdminBusinessRouter({ pool, rateHmacSecret: process.env.RATE_HMAC_SECRET }));
app.use('/api', createMediaUploadRouter({
  pool,
  rateHmacSecret: process.env.RATE_HMAC_SECRET,
  storageDir: process.env.MAHGOLD_MEDIA_STORAGE_DIR,
  webRoot: process.env.MAHGOLD_WEB_ROOT
}));

// Route the legacy admin entry to the independent admin session; never mount the Supabase admin UI.
app.get(['/admin', '/admin/'], (_req, res) => res.sendFile(path.join(__dirname, 'admin-dashboard.html')));
app.get('/admin/dashboard.css', (_req, res) => res.sendFile(path.join(__dirname, 'admin-dashboard.css')));
app.get('/admin/store-theme.css', (_req, res) => res.sendFile(path.join(__dirname, 'admin-store-theme.css')));
app.get('/admin/dashboard.js', (_req, res) => res.sendFile(path.join(__dirname, 'admin-dashboard.js')));
app.get('/admin/admin-session.js', (_req, res) => res.sendFile(path.join(__dirname, 'admin-session.js')));
app.get('/admin/catalog', (_req, res) => res.sendFile(path.join(__dirname, 'admin-catalog.html')));
app.get('/admin/catalog.css', (_req, res) => res.sendFile(path.join(__dirname, 'admin-catalog.css')));
app.get('/admin/catalog.js', (_req, res) => res.sendFile(path.join(__dirname, 'admin-catalog.js')));
app.get('/site-content-bridge.js', (_req, res) => res.sendFile(path.join(__dirname, 'site-content-bridge.js')));

// Independent content editor is available even when media storage is not configured.
// Keep the former URL as an alias so old bookmarks do not resolve as filesystem paths.
app.get(['/admin-site-content', '/admin-site-content/'], (_req, res) => res.redirect(302, '/admin/site-content-editor'));
app.get('/admin/site-content-editor', (_req, res) => res.sendFile(path.join(__dirname, 'admin-site-content.html')));
app.get('/admin/site-content-editor.css', (_req, res) => res.sendFile(path.join(__dirname, 'admin-site-content.css')));
app.get('/admin/site-content-editor.js', (_req, res) => res.sendFile(path.join(__dirname, 'admin-site-content.js')));

// Independent administrator order queue; shares the isolated admin session and MFA flow.
app.get('/admin/customers', (_req, res) => res.sendFile(path.join(__dirname, 'admin-customers.html')));
app.get('/admin/customers.css', (_req, res) => res.sendFile(path.join(__dirname, 'admin-customers.css')));
app.get('/admin/customers.js', (_req, res) => res.sendFile(path.join(__dirname, 'admin-customers.js')));
app.get('/admin/orders', (_req, res) => res.sendFile(path.join(__dirname, 'admin-orders.html')));
app.get('/admin/orders.css', (_req, res) => res.sendFile(path.join(__dirname, 'admin-orders.css')));
app.get('/admin/orders.js', (_req, res) => res.sendFile(path.join(__dirname, 'admin-orders.js')));

// Admin gallery inventory and deletion are enabled only with a configured private media directory.
if (process.env.MAHGOLD_MEDIA_STORAGE_DIR) {
  app.use('/api', createMediaAdminRouter({
    pool,
    rateHmacSecret: process.env.RATE_HMAC_SECRET,
    storageDir: process.env.MAHGOLD_MEDIA_STORAGE_DIR,
    webRoot: process.env.MAHGOLD_WEB_ROOT,
    publicReadEnabled: process.env.MAHGOLD_MEDIA_PUBLIC_READ_ENABLED === '1'
  }));
  app.get('/admin/media-gallery', (_req, res) => res.sendFile(path.join(__dirname, 'media-admin-gallery.html')));
  app.get('/admin/media-gallery.css', (_req, res) => res.sendFile(path.join(__dirname, 'media-admin-gallery.css')));
  app.get('/admin/media-gallery.js', (_req, res) => res.sendFile(path.join(__dirname, 'media-admin-gallery.js')));
}

// Public media reads remain unavailable until the private storage path is configured.
if (process.env.MAHGOLD_MEDIA_STORAGE_DIR && process.env.MAHGOLD_MEDIA_PUBLIC_READ_ENABLED === '1') {
  app.use('/media', rateLimit({
    validate: { xForwardedForHeader: false },
    keyGenerator: getRateLimitKey,
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { ok: false, error: 'rate_limit_exceeded' }
  }));
  app.use(createMediaReadRouter({ pool, storageDir: process.env.MAHGOLD_MEDIA_STORAGE_DIR }));
}

app.use('/api/admin-auth', createAdminAuthRouter({
  pool,
  rateHmacSecret: process.env.RATE_HMAC_SECRET,
  recoveryHmacSecret: process.env.RECOVERY_HMAC_SECRET,
  mfaEncryptionKey: encryptionKeyFromBase64(process.env.MFA_ENCRYPTION_KEY)
}));

// Business routes intentionally remain unavailable until schema review,
// authentication, authorization and transaction invariants are implemented.
app.use('/api', (_req, res) => {
  res.status(501).json({ ok: false, error: 'route_not_implemented' });
});

app.use((error, _req, res, _next) => {
  // Log diagnostic metadata only; never log SQL text, bound values, or secrets.
  const diagnostic = {
    code: typeof error.code === 'string' ? error.code : undefined,
    name: typeof error.name === 'string' ? error.name : undefined,
    severity: typeof error.severity === 'string' ? error.severity : undefined,
    position: typeof error.position === 'string' ? error.position : undefined,
    schema: typeof error.schema === 'string' ? error.schema : undefined,
    table: typeof error.table === 'string' ? error.table : undefined,
    column: typeof error.column === 'string' ? error.column : undefined,
    constraint: typeof error.constraint === 'string' ? error.constraint : undefined,
    routine: typeof error.routine === 'string' ? error.routine : undefined,
    file: typeof error.file === 'string' ? error.file : undefined,
    line: typeof error.line === 'string' ? error.line : undefined
  };
  console.error('Unhandled request error diagnostics:', diagnostic);
  res.status(500).json({ ok: false, error: 'internal_server_error' });
});

const server = app.listen(PORT, () => {
  console.log(`Mahgold API listening on port ${PORT}`);
});

async function shutdown(signal) {
  console.log(`Received ${signal}; shutting down gracefully`);
  server.close(async () => {
    try {
      await pool.end();
    } finally {
      process.exit(0);
    }
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
