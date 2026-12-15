import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { isPublishedDemoCredential } from '../src/lib/demoCredentials';

// R2: production must refuse demo mode and fail closed when the required
// production settings are missing. These tests only load the config module in a
// child process (no database connection, no migrations).

const script = `
  import('./src/lib/config.ts')
    .then((m) => console.log(JSON.stringify({ demoMode: m.config.demoMode })))
    .catch((e) => { console.error(e.message); process.exit(1); });
`;

const productionEnv = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/samuel_prod?schema=public',
  JWT_SECRET: 'a-long-random-config-test-secret-not-a-placeholder',
  WEB_ORIGIN: 'https://samuel-academy-staging.vercel.app',
  ADMIN_EMAIL: 'owner@example.com',
  ADMIN_PASSWORD: 'Str0ng-Test-Pass!',
  PAYMENT_INSTAPAY: 'REAL-INSTAPAY-1234567890',
  PAYMENT_EWALLET: 'REAL-EWALLET-1234567890',
};

function loadConfig(overrides: Record<string, string>) {
  return spawnSync(process.execPath, ['--import', 'tsx', '-e', script], {
    cwd: process.cwd(),
    env: { ...process.env, ...productionEnv, ...overrides },
    encoding: 'utf8',
  });
}

test('R2 production with DEMO_MODE=false runs with demo mode off', () => {
  const result = loadConfig({ DEMO_MODE: 'false' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).demoMode, false);
});

test('R2 production refuses DEMO_MODE=true', () => {
  const result = loadConfig({ DEMO_MODE: 'true' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DEMO_MODE="false" is required in production/);
});

test('R2 production fails closed when DEMO_MODE is not explicitly false', () => {
  const result = loadConfig({ DEMO_MODE: '' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DEMO_MODE="false" is required in production/);
});

test('R2 the staging database name cannot override DEMO_MODE=false', () => {
  // Regression: the code used to force demoMode=true whenever DATABASE_URL
  // pointed at samuel_academy_staging, silently ignoring the explicit setting.
  const result = loadConfig({
    DEMO_MODE: 'false',
    DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/samuel_academy_staging?schema=public',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).demoMode, false);
});

test('R2 the staging database name cannot bypass the production demo guard', () => {
  const result = loadConfig({
    DEMO_MODE: 'true',
    DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/samuel_academy_staging?schema=public',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DEMO_MODE="false" is required in production/);
});

test('R2 production fails closed when admin credentials are missing', () => {
  const result = loadConfig({ DEMO_MODE: 'false', ADMIN_EMAIL: '', ADMIN_PASSWORD: '' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ADMIN_EMAIL must be set when DEMO_MODE=false/);
});

test('R2 production rejects the demo admin password', () => {
  const result = loadConfig({ DEMO_MODE: 'false', ADMIN_PASSWORD: 'Admin@12345' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ADMIN_PASSWORD must be at least 12 chars and must not be a demo\/placeholder password/);
});

test('R2 published demo credential pairs are recognised', () => {
  assert.equal(isPublishedDemoCredential('admin@samuelacademy.com', 'Admin@12345'), true);
  assert.equal(isPublishedDemoCredential('STUDENT@samuelacademy.com', 'Student@12345'), true);
  assert.equal(isPublishedDemoCredential('demo@samuelacademy.com', 'Demo@12345'), true);
});

test('R2 a real password is not treated as a demo credential', () => {
  assert.equal(isPublishedDemoCredential('admin@samuelacademy.com', 'Str0ng-Rotated-Pass!'), false);
  assert.equal(isPublishedDemoCredential('owner@example.com', 'Admin@12345'), false);
  assert.equal(isPublishedDemoCredential('student@samuelacademy.com', 'Student@12346'), false);
});
