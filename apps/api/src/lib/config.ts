import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';

// Load environment-specific overrides first: dotenv never overwrites an
// existing value, so .env.production wins over the local demo .env.
const envFiles = [
  ...(process.env.NODE_ENV ? [`.env.${process.env.NODE_ENV}`, `../../.env.${process.env.NODE_ENV}`] : []),
  '.env',
  '../../.env',
];
for (const file of envFiles) {
  dotenv.config({ path: path.resolve(process.cwd(), file) });
}

// In tests we point Prisma at the separate test database before the client is created.
if (process.env.NODE_ENV === 'test' && process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

// Private uploads live outside apps/web/public so paid material is never served by Vite.
const defaultUploadDir = path.resolve(__dirname, '../../storage/uploads');
const uploadDir = path.resolve(process.env.UPLOAD_DIR ?? defaultUploadDir);
fs.mkdirSync(uploadDir, { recursive: true });

const maxUploadBytes = Number(process.env.MAX_UPLOAD_BYTES ?? 20 * 1024 * 1024);
if (!Number.isInteger(maxUploadBytes) || maxUploadBytes < 1024) {
  throw new Error('MAX_UPLOAD_BYTES must be an integer of at least 1024 bytes');
}

// Videos/audio are usually much larger than PDFs, so they get their own limit.
const maxMediaBytes = Number(process.env.MAX_MEDIA_BYTES ?? 200 * 1024 * 1024);
if (!Number.isInteger(maxMediaBytes) || maxMediaBytes < 1024) {
  throw new Error('MAX_MEDIA_BYTES must be an integer of at least 1024 bytes');
}

// Private file storage for NEW uploads (see docs/VERCEL_BLOB_STORAGE.md).
// "local" keeps the existing disk behaviour; "vercel_blob" stores new files in
// the private Vercel Blob store. Existing local files stay readable either way.
const rawStorageProvider = (process.env.STORAGE_PROVIDER ?? 'local').trim().toLowerCase();
if (rawStorageProvider !== 'local' && rawStorageProvider !== 'vercel_blob') {
  throw new Error('STORAGE_PROVIDER must be "local" or "vercel_blob"');
}
const storageProvider = rawStorageProvider as 'local' | 'vercel_blob';
if (
  storageProvider === 'vercel_blob' &&
  !(process.env.BLOB_READ_WRITE_TOKEN ?? '').trim() &&
  !(process.env.VERCEL_OIDC_TOKEN ?? '').trim()
) {
  throw new Error(
    'BLOB_READ_WRITE_TOKEN (or VERCEL_OIDC_TOKEN with BLOB_STORE_ID) is required when STORAGE_PROVIDER=vercel_blob',
  );
}

const jwtSecret = required('JWT_SECRET');
const isProduction = process.env.NODE_ENV === 'production';
const jwtMinimum = isProduction ? 32 : 16;
if (jwtSecret.length < jwtMinimum || /change-this/i.test(jwtSecret)) {
  throw new Error(`JWT_SECRET must be a long random value (at least ${jwtMinimum} chars, not a placeholder)`);
}

// Express `trust proxy` (SEC10-01). With the default of false, a request that
// arrives through a reverse proxy looks like it came from the proxy address, so
// every client would share one rate-limit bucket (mass 429s, or a single
// attacker evading per-client limits). Set TRUST_PROXY=true (or a hop count)
// ONLY when the API really sits behind a trusted proxy; leaving it unset keeps
// the safe direct-exposure default.
const rawTrustProxy = (process.env.TRUST_PROXY ?? '').trim().toLowerCase();
let trustProxy: boolean | number = false;
if (rawTrustProxy === 'true') {
  trustProxy = true;
} else if (rawTrustProxy !== '' && rawTrustProxy !== 'false') {
  const hops = Number(rawTrustProxy);
  if (!Number.isInteger(hops) || hops < 0) {
    throw new Error('TRUST_PROXY must be "true", "false", or a non-negative integer hop count');
  }
  trustProxy = hops;
}

function databaseName(url: string): string {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  } catch {
    return '';
  }
}
const currentDatabase = databaseName(process.env.DATABASE_URL ?? '');

// Device-bound sessions stay ON by default and can only be switched off by
// explicit configuration. Production always enforces them: a database name is
// never an authorization signal, so no database can silently disable binding.
const rawSessionBinding = (process.env.SESSION_BINDING_ENABLED ?? '').trim().toLowerCase();
let sessionBindingEnabled: boolean;
if (rawSessionBinding === '' || rawSessionBinding === 'true') {
  sessionBindingEnabled = true;
} else if (rawSessionBinding === 'false') {
  sessionBindingEnabled = false;
} else {
  throw new Error('SESSION_BINDING_ENABLED must be "true" or "false"');
}
if (isProduction && !sessionBindingEnabled) {
  throw new Error('SESSION_BINDING_ENABLED=false is not allowed in production; device binding must stay enabled');
}

// DEMO_MODE is explicit configuration only. The database name must never turn
// demo logins on (or off): previous code forced demo mode whenever DATABASE_URL
// pointed at the staging database, which silently overrode DEMO_MODE=false.
const rawDemoMode = (process.env.DEMO_MODE ?? '').trim().toLowerCase();
let demoMode: boolean;
if (rawDemoMode === '') {
  // Missing configuration fails safely: production requires an explicit
  // DEMO_MODE=false, while local development keeps the demo workflow.
  if (isProduction) {
    throw new Error('DEMO_MODE="false" is required in production so demo logins are never exposed');
  }
  demoMode = true;
} else if (rawDemoMode === 'true') {
  demoMode = true;
} else if (rawDemoMode === 'false') {
  demoMode = false;
} else {
  throw new Error('DEMO_MODE must be "true" or "false"');
}
if (isProduction && demoMode) {
  throw new Error('DEMO_MODE="false" is required in production so demo logins are never exposed');
}

// Production may only ever boot against a real production database. The demo
// databases are refused outright: the database identity is a safety check here,
// never a way to relax demo-mode or device-binding requirements.
const demoDatabases = new Set(['samuel_academy', 'samuel_academy_test']);
if (isProduction && demoDatabases.has(currentDatabase)) {
  throw new Error('Refusing to start in production against a demo database; set DATABASE_URL to the production database');
}

// Demo data keeps the well-known credentials for the trial. Production must
// name the one admin account that the bootstrap script creates, and supply a
// strong password. These values are never exposed by the public config route.
function bootstrapAdmin(name: string, demoValue: string): string {
  if (demoMode) return demoValue;
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set when DEMO_MODE=false`);
  return value;
}

const adminEmail = bootstrapAdmin('ADMIN_EMAIL', 'admin@samuelacademy.com').trim().toLowerCase();
const adminPassword = bootstrapAdmin('ADMIN_PASSWORD', 'Admin@12345');

if (!demoMode) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) throw new Error('ADMIN_EMAIL must be a valid email address');
  if (['student@samuelacademy.com', 'demo@samuelacademy.com'].includes(adminEmail)) {
    throw new Error('ADMIN_EMAIL must not be a demo student account');
  }
  if (adminPassword.length < 12 || /change-this|Admin@12345/i.test(adminPassword)) {
    throw new Error('ADMIN_PASSWORD must be at least 12 chars and must not be a demo/placeholder password');
  }
}

function paymentDetail(realName: string, demoName: string, demoValue: string): string {
  if (demoMode) return required(demoName, demoValue);
  const value = required(realName);
  if (/^DEMO\b|change-this|01000000000/i.test(value)) {
    throw new Error(`${realName} must contain real production payment details`);
  }
  return value;
}

const paymentDetails = {
  instapay: paymentDetail('PAYMENT_INSTAPAY', 'DEMO_PAYMENT_INSTAPAY', 'DEMO - InstaPay alias: 01000000000'),
  ewallet: paymentDetail('PAYMENT_EWALLET', 'DEMO_PAYMENT_EWALLET', 'DEMO - Vodafone Cash: 01000000000'),
};

// Optional AI provider used to fill answer keys for imported papers that have
// no answers. Any OpenAI-compatible endpoint works; a Gemini key (AIzaâ€¦ or the
// newer AQ.â€¦ format) is routed to Google's OpenAI-compatible URL automatically.
// AI_PROVIDER=openai|gemini forces a provider when both keys exist.
const aiApiKey = (process.env.AI_API_KEY ?? process.env.OPENAI_API_KEY ?? '').trim();
const aiProvider = (process.env.AI_PROVIDER ?? '').trim().toLowerCase();
const aiIsGeminiKey =
  aiProvider === 'gemini' || (aiProvider !== 'openai' && /^(?:AIza|AQ\.)/.test(aiApiKey));
const aiBaseUrl = (
  process.env.AI_BASE_URL ??
  (aiIsGeminiKey ? 'https://generativelanguage.googleapis.com/v1beta/openai' : 'https://api.openai.com/v1')
).replace(/\/+$/, '');
const aiModel = process.env.AI_MODEL ?? (aiIsGeminiKey ? 'gemini-3.5-flash-lite' : 'gpt-5.4-nano');

export const config = {
  port: Number(process.env.PORT ?? 4000),
  webOrigin: required('WEB_ORIGIN', 'http://localhost:5173'),
  jwtSecret,
  isProduction,
  demoMode,
  sessionBindingEnabled,
  trustProxy,
  admin: { email: adminEmail, password: adminPassword },
  paymentDetails,
  cookieName: 'sa_token',
  deviceCookieName: 'sa_device',
  cookieMaxAge: 7 * 24 * 60 * 60 * 1000,
  // The device proof is not a session credential: it only identifies the
  // browser so an account can stay bound to it. Keep it much longer than the
  // auth cookie and renew it on every request, otherwise a user is locked out
  // of their own account after a week of inactivity.
  deviceCookieMaxAge: 365 * 24 * 60 * 60 * 1000,
  uploadDir,
  storageProvider,
  maxUploadBytes,
  maxMediaBytes,
  ai: { apiKey: aiApiKey, baseUrl: aiBaseUrl, model: aiModel },
  // Google Identity Services client id (no secret is needed for the ID-token flow).
  // When empty, the Google button is hidden and /auth/google refuses requests.
  google: { clientId: (process.env.GOOGLE_CLIENT_ID ?? '').trim() },
  // Optional SMTP mailer. When host/user/pass are missing, mail is skipped (logged) so
  // approvals still succeed. Use an app password for Gmail SMTP.
  mail: {
    host: (process.env.SMTP_HOST ?? '').trim(),
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: (process.env.SMTP_SECURE ?? 'false').toLowerCase() === 'true',
    user: (process.env.SMTP_USER ?? '').trim(),
    pass: (process.env.SMTP_PASS ?? ''),
    from: (process.env.MAIL_FROM ?? process.env.SMTP_USER ?? '').trim(),
  },
  // Public web URL used inside emails (login link). Falls back to WEB_ORIGIN.
  appUrl: (process.env.APP_URL ?? process.env.WEB_ORIGIN ?? 'http://localhost:5173').trim().replace(/\/$/, ''),
};

