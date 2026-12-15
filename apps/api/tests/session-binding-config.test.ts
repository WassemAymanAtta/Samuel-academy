import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const script = `
  import('./src/lib/config.ts')
    .then((m) => console.log(JSON.stringify({
      demoMode: m.config.demoMode,
      sessionBindingEnabled: m.config.sessionBindingEnabled,
    })))
    .catch((e) => { console.error(e.message); process.exit(1); });
`;

const productionEnv = {
  NODE_ENV: 'production',
  DEMO_MODE: 'false',
  DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/samuel_prod?schema=public',
  JWT_SECRET: 'a-long-random-config-test-secret-not-a-placeholder',
  WEB_ORIGIN: 'http://localhost:5173',
  ADMIN_EMAIL: 'owner@example.com',
  ADMIN_PASSWORD: 'Str0ng-Test-Pass!',
  PAYMENT_INSTAPAY: 'REAL-INSTAPAY-1234567890',
  PAYMENT_EWALLET: 'REAL-EWALLET-1234567890',
};

const stagingDatabase = 'postgresql://u:p@127.0.0.1:5432/samuel_academy_staging?schema=public';

function loadConfig(overrides: Record<string, string>) {
  return spawnSync(process.execPath, ['--import', 'tsx', '-e', script], {
    cwd: process.cwd(),
    env: { ...process.env, ...productionEnv, ...overrides },
    encoding: 'utf8',
  });
}

test('Production keeps demo mode off and device binding on', () => {
  const result = loadConfig({});
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    demoMode: false,
    sessionBindingEnabled: true,
  });
});

test('device binding cannot be disabled in production', () => {
  // SEC10-02: production must never run with device binding switched off.
  const result = loadConfig({ SESSION_BINDING_ENABLED: 'false' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /SESSION_BINDING_ENABLED=false is not allowed in production/);
});

test('device binding is enabled by default on the staging database', () => {
  // The database name must not silently disable a security control.
  const result = loadConfig({ DATABASE_URL: stagingDatabase });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    demoMode: false,
    sessionBindingEnabled: true,
  });
});

test('the staging database name cannot enable demo mode', () => {
  const result = loadConfig({ DEMO_MODE: 'false', DATABASE_URL: stagingDatabase });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).demoMode, false);
});

test('production refuses demo mode even with the staging database', () => {
  // SEC10-02 / R2: a staging DATABASE_URL used to bypass the production guard.
  const result = loadConfig({ DEMO_MODE: 'true', DATABASE_URL: stagingDatabase });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DEMO_MODE="false" is required in production/);
});

test('missing DEMO_MODE fails closed in production', () => {
  const result = loadConfig({ DEMO_MODE: '' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DEMO_MODE="false" is required in production/);
});

test('invalid DEMO_MODE fails closed', () => {
  const result = loadConfig({ DEMO_MODE: 'yes' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DEMO_MODE must be "true" or "false"/);
});

test('invalid SESSION_BINDING_ENABLED fails closed', () => {
  const result = loadConfig({ SESSION_BINDING_ENABLED: 'maybe' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /SESSION_BINDING_ENABLED must be "true" or "false"/);
});
