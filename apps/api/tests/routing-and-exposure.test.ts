import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// R1 + R2 static regression checks. They read source/config files only: no
// database connection, no migrations, no network.

const repoRoot = path.resolve(process.cwd(), '../..');
const webRoot = path.join(repoRoot, 'apps', 'web');

function read(relative: string): string {
  return fs.readFileSync(path.join(repoRoot, relative), 'utf8');
}

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

test('R1 frontend rewrites /api to the existing API project, not Railway', () => {
  const config = JSON.parse(read('apps/web/vercel.json'));
  const first = config.rewrites?.[0];
  assert.equal(first?.source, '/api/:path*');
  assert.equal(first?.destination, 'https://samuel-academy-staging-api.vercel.app/api/:path*');
  assert.equal(first?.destination.endsWith('/api/:path*'), true);
  assert.equal(first?.destination.includes('/api/api'), false);

  const raw = read('apps/web/vercel.json');
  assert.equal(/RAILWAY/i.test(raw), false, 'the Railway placeholder must not remain');
});

test('R1 SPA fallback comes after the API rewrite and never claims /api', () => {
  const config = JSON.parse(read('apps/web/vercel.json'));
  const rewrites = config.rewrites ?? [];
  const apiIndex = rewrites.findIndex((r: { source?: string }) => r.source === '/api/:path*');
  const spaIndex = rewrites.findIndex(
    (r: { source?: string; destination?: string }) => r.source === '/(.*)' && r.destination === '/index.html',
  );
  assert.equal(apiIndex, 0);
  assert.equal(spaIndex, 1);
});

test('R1 the browser client uses relative /api and never a separate API origin', () => {
  const api = read('apps/web/src/lib/api.ts');
  assert.match(api, /const BASE = '';/);
  assert.equal(api.includes('VITE_API_URL'), false);
  assert.match(api, /credentials: 'include'/);
  assert.match(api, /cache: 'no-store'/);
});

test('R1 no web source file embeds the separate API origin or Railway', () => {
  for (const file of walk(path.join(webRoot, 'src'))) {
    const text = fs.readFileSync(file, 'utf8');
    assert.equal(text.includes('samuel-academy-staging-api.vercel.app'), false, `${file} embeds the API origin`);
    assert.equal(/RAILWAY/i.test(text), false, `${file} references Railway`);
    assert.equal(text.includes('VITE_API_URL'), false, `${file} reads VITE_API_URL`);
  }
});

test('R2 no web source file contains the published demo credentials', () => {
  const forbidden = ['Student@12345', 'Admin@12345', 'Demo@12345', 'student@samuelacademy.com', 'demo@samuelacademy.com'];
  for (const file of walk(path.join(webRoot, 'src'))) {
    const text = fs.readFileSync(file, 'utf8');
    for (const secret of forbidden) {
      assert.equal(text.includes(secret), false, `${file} contains ${secret}`);
    }
  }
});

test('R2 the public config route never returns admin credentials', () => {
  const auth = read('apps/api/src/routes/auth.ts');
  assert.equal(auth.includes('config.admin.password'), false);
  assert.equal(auth.includes('config.admin.email'), false);
  // The /config handler only exposes these public fields.
  assert.match(auth, /demoMode: config\.demoMode/);
  assert.match(auth, /paymentDetails: config\.paymentDetails/);
});

test('R2 the login route refuses published demo credentials when demo mode is off', () => {
  const auth = read('apps/api/src/routes/auth.ts');
  assert.match(auth, /!config\.demoMode && isPublishedDemoCredential\(data\.email, data\.password\)/);
});

test('R5 the app applies the configured trust proxy value', () => {
  const app = read('apps/api/src/app.ts');
  assert.match(app, /app\.set\('trust proxy', config\.trustProxy\)/);
});
