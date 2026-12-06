import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

// SEC10-01: the rate limiter keys on req.ip, which Express derives from the
// socket address unless `trust proxy` is set. Behind a reverse proxy every
// request would otherwise share the proxy's address and therefore one bucket.
// config.trustProxy is what createApp() passes to app.set('trust proxy', ...).

const script = `
  import('./src/lib/config.ts')
    .then((m) => console.log(JSON.stringify({ trustProxy: m.config.trustProxy })))
    .catch((e) => { console.error(e.message); process.exit(1); });
`;

const baseEnv = {
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/samuel_cp_test?schema=public',
  JWT_SECRET: 'a-long-random-config-test-secret-not-a-placeholder',
  WEB_ORIGIN: 'http://localhost:5173',
};

function load(overrides: Record<string, string>) {
  return spawnSync(process.execPath, ['--import', 'tsx', '-e', script], {
    cwd: process.cwd(),
    env: { ...process.env, ...baseEnv, ...overrides },
    encoding: 'utf8',
  });
}

test('SEC10-01 trust proxy defaults to false for direct exposure', () => {
  const result = load({ TRUST_PROXY: '' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).trustProxy, false);
});

test('SEC10-01 TRUST_PROXY=true opts in behind a trusted proxy', () => {
  const result = load({ TRUST_PROXY: 'true' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).trustProxy, true);
});

test('SEC10-01 TRUST_PROXY accepts a hop count', () => {
  const result = load({ TRUST_PROXY: '1' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).trustProxy, 1);
});

test('SEC10-01 invalid TRUST_PROXY values fail closed', () => {
  for (const bad of ['yes', '-1', '1.5']) {
    const result = load({ TRUST_PROXY: bad });
    assert.equal(result.status, 1, `TRUST_PROXY=${bad} should be rejected`);
    assert.match(result.stderr, /TRUST_PROXY must be/);
  }
});
