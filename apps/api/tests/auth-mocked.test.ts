import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import test, { after, before, afterEach } from 'node:test';
import jwt from 'jsonwebtoken';

// Isolated tests for requireAuth and issueSession. No database connection is
// opened: the Prisma client is created (lazy, no query) and its methods are
// replaced with in-memory fakes for the duration of each test.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://u:p@127.0.0.1:5432/samuel_mock_test?schema=public';
process.env.JWT_SECRET = 'mock-test-secret-that-is-long-enough-123456';
process.env.WEB_ORIGIN = 'http://localhost:5173';
process.env.SESSION_BINDING_ENABLED = 'true';
process.env.DEMO_MODE = 'false';
process.env.ADMIN_EMAIL = 'owner@example.com';
process.env.ADMIN_PASSWORD = 'Str0ng-Test-Pass!';
process.env.PAYMENT_INSTAPAY = 'REAL-INSTAPAY-1234567890';
process.env.PAYMENT_EWALLET = 'REAL-EWALLET-1234567890';
process.env.UPLOAD_DIR = path.join(os.tmpdir(), 'samuel-auth-mock-uploads');

type AuthModule = typeof import('../src/lib/auth');
type Prisma = typeof import('../src/lib/prisma')['prisma'];
type IssueSession = (req: any, res: any, user: any) => Promise<{ fresh: any; token: string }>;

let auth: AuthModule;
let prisma: Prisma;
let issueSession: IssueSession;

let originalFindUnique: any;
let originalTransaction: any;

before(async () => {
  auth = await import('../src/lib/auth');
  ({ prisma } = await import('../src/lib/prisma'));
  ({ issueSession } = await import('../src/routes/auth'));
  originalFindUnique = (prisma.user as any).findUnique;
  originalTransaction = (prisma as any).$transaction;
});

after(() => {
  (prisma.user as any).findUnique = originalFindUnique;
  (prisma as any).$transaction = originalTransaction;
});

afterEach(() => {
  (prisma.user as any).findUnique = originalFindUnique;
  (prisma as any).$transaction = originalTransaction;
});

function fakeUser(overrides: Record<string, unknown> = {}) {
  return {
    id: 'user-1',
    name: 'Mock User',
    email: 'mock@example.com',
    role: 'STUDENT',
    status: 'ACTIVE',
    passwordHash: 'not-a-real-hash',
    phone: null,
    sessionVersion: 1,
    sessionDeviceId: 'device-1',
    ...overrides,
  } as any;
}

function stubFindUnique(user: any) {
  (prisma.user as any).findUnique = async () => user;
}

function reqWith({ headers = {}, cookies = {} }: { headers?: Record<string, string>; cookies?: Record<string, string> } = {}) {
  return {
    cookies,
    id: 'req-mock',
    originalUrl: '/api/test',
    ip: '127.0.0.1',
    socket: { remoteAddress: '127.0.0.1' },
    header(name: string) {
      return headers[name.toLowerCase()];
    },
  } as any;
}

function runMiddleware(middleware: any, req: any) {
  return new Promise<{ error: any; req: any }>((resolve) => {
    middleware(req, {} as any, (error?: any) => resolve({ error, req }));
  });
}

function resMock() {
  const cookies: Array<{ name: string; value: string; options: any }> = [];
  return {
    cookies,
    cookie(name: string, value: string, options: any) {
      cookies.push({ name, value, options });
    },
  } as any;
}

// ---------------------------------------------------------------------------
// requireAuth
// ---------------------------------------------------------------------------

test('requireAuth accepts a valid bound session', async () => {
  stubFindUnique(fakeUser());
  const token = auth.signToken({ id: 'user-1', role: 'STUDENT' } as any, 1, 'device-1');
  const req = reqWith({
    headers: { authorization: `Bearer ${token}` },
    cookies: { sa_device: auth.deviceCookieValue('device-1') },
  });

  const { error, req: out } = await runMiddleware(auth.requireAuth, req);

  assert.equal(error, undefined);
  assert.equal(out.user?.id, 'user-1');
  assert.deepEqual(out.session, { version: 1, deviceId: 'device-1' });
});

test('requireAuth keeps a legacy unbound session working (bounded by JWT expiry)', async () => {
  stubFindUnique(fakeUser({ sessionVersion: 0, sessionDeviceId: null }));
  const token = auth.signToken({ id: 'user-1', role: 'STUDENT' } as any, 0, null);
  // Even when the browser already carries a device cookie, an unbound
  // session has no device to compare against and is not blocked.
  const req = reqWith({
    headers: { authorization: `Bearer ${token}` },
    cookies: { sa_device: auth.deviceCookieValue('some-other-device') },
  });

  const { error, req: out } = await runMiddleware(auth.requireAuth, req);

  assert.equal(error, undefined);
  assert.equal(out.user?.id, 'user-1');
});

test('requireAuth rejects an expired token with 401', async () => {
  stubFindUnique(fakeUser());
  const expired = jwt.sign(
    { sub: 'user-1', role: 'STUDENT', sv: 1, did: 'device-1' },
    process.env.JWT_SECRET!,
    { expiresIn: -10 },
  );
  const req = reqWith({ headers: { authorization: `Bearer ${expired}` } });

  const { error } = await runMiddleware(auth.requireAuth, req);

  assert.equal(error?.status, 401);
});

test('requireAuth rejects a token signed with another secret', async () => {
  stubFindUnique(fakeUser());
  const forged = jwt.sign({ sub: 'user-1', role: 'STUDENT', sv: 1, did: 'device-1' }, 'another-secret-value-1234567890');
  const req = reqWith({ headers: { authorization: `Bearer ${forged}` } });

  const { error } = await runMiddleware(auth.requireAuth, req);

  assert.equal(error?.status, 401);
});

test('requireAuth rejects an inactive user with 403', async () => {
  stubFindUnique(fakeUser({ status: 'PENDING' }));
  const token = auth.signToken({ id: 'user-1', role: 'STUDENT' } as any, 1, 'device-1');
  const req = reqWith({
    headers: { authorization: `Bearer ${token}` },
    cookies: { sa_device: auth.deviceCookieValue('device-1') },
  });

  const { error } = await runMiddleware(auth.requireAuth, req);

  assert.equal(error?.status, 403);
  assert.equal(error?.code, 'FORBIDDEN');
});

test('requireAuth rejects a session-version mismatch with 401', async () => {
  stubFindUnique(fakeUser({ sessionVersion: 2 }));
  const token = auth.signToken({ id: 'user-1', role: 'STUDENT' } as any, 1, 'device-1');
  const req = reqWith({
    headers: { authorization: `Bearer ${token}` },
    cookies: { sa_device: auth.deviceCookieValue('device-1') },
  });

  const { error } = await runMiddleware(auth.requireAuth, req);

  assert.equal(error?.status, 401);
});

test('requireAuth rejects a bound session with a missing device cookie', async () => {
  stubFindUnique(fakeUser());
  const token = auth.signToken({ id: 'user-1', role: 'STUDENT' } as any, 1, 'device-1');
  const req = reqWith({ headers: { authorization: `Bearer ${token}` } });

  const { error } = await runMiddleware(auth.requireAuth, req);

  assert.equal(error?.status, 401);
});

test('requireAuth rejects a device cookie with an invalid signature', async () => {
  stubFindUnique(fakeUser());
  const token = auth.signToken({ id: 'user-1', role: 'STUDENT' } as any, 1, 'device-1');
  const req = reqWith({
    headers: { authorization: `Bearer ${token}` },
    cookies: { sa_device: 'device-1.not-a-valid-signature' },
  });

  const { error } = await runMiddleware(auth.requireAuth, req);

  assert.equal(error?.status, 401);
});

test('requireAuth rejects a device mismatch with 401', async () => {
  stubFindUnique(fakeUser());
  const token = auth.signToken({ id: 'user-1', role: 'STUDENT' } as any, 1, 'device-1');
  const req = reqWith({
    headers: { authorization: `Bearer ${token}` },
    cookies: { sa_device: auth.deviceCookieValue('device-2') },
  });

  const { error } = await runMiddleware(auth.requireAuth, req);

  assert.equal(error?.status, 401);
});

test('requireAuth ignores a spoofed X-Device-Id header', async () => {
  stubFindUnique(fakeUser());
  const token = auth.signToken({ id: 'user-1', role: 'STUDENT' } as any, 1, 'device-1');
  const req = reqWith({
    headers: { authorization: `Bearer ${token}`, 'x-device-id': 'device-1' },
  });

  const { error } = await runMiddleware(auth.requireAuth, req);

  assert.equal(error?.status, 401);
});

test('requireAuth rejects a request without any token', async () => {
  stubFindUnique(fakeUser());
  const { error } = await runMiddleware(auth.requireAuth, reqWith());

  assert.equal(error?.status, 401);
});

// ---------------------------------------------------------------------------
// issueSession
// ---------------------------------------------------------------------------

function stubTransaction(freshUser: any) {
  const updates: any[] = [];
  (prisma as any).$transaction = async (fn: any) =>
    fn({
      user: {
        update: async (args: any) => {
          updates.push(args);
          return freshUser;
        },
        findUniqueOrThrow: async () => freshUser,
      },
    });
  return updates;
}

test('issueSession binds a free account to the signed device cookie', async () => {
  const user = fakeUser({ sessionVersion: 3, sessionDeviceId: null });
  const fresh = fakeUser({ sessionVersion: 4, sessionDeviceId: 'device-9' });
  const updates = stubTransaction(fresh);
  const res = resMock();
  const req = reqWith({ cookies: { sa_device: auth.deviceCookieValue('device-9') } });

  const result = await issueSession(req, res, user);

  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0].data, { sessionVersion: { increment: 1 }, sessionDeviceId: 'device-9' });
  const payload = jwt.verify(result.token, process.env.JWT_SECRET!) as any;
  assert.equal(payload.sub, user.id);
  assert.equal(payload.sv, 4);
  assert.equal(payload.did, 'device-9');
  assert.equal(res.cookies.length, 1);
  assert.equal(res.cookies[0].name, 'sa_token');
  assert.equal(res.cookies[0].options.httpOnly, true);
  assert.equal(res.cookies[0].options.sameSite, 'lax');
  assert.equal(res.cookies[0].options.path, '/');
});

test('issueSession refreshes a session already bound to the same device', async () => {
  const user = fakeUser({ sessionVersion: 1, sessionDeviceId: 'device-1' });
  const fresh = fakeUser({ sessionVersion: 2, sessionDeviceId: 'device-1' });
  stubTransaction(fresh);
  const req = reqWith({ cookies: { sa_device: auth.deviceCookieValue('device-1') } });

  const result = await issueSession(req, resMock(), user);

  const payload = jwt.verify(result.token, process.env.JWT_SECRET!) as any;
  assert.equal(payload.did, 'device-1');
  assert.equal(payload.sv, 2);
});

test('issueSession refuses to log in without a device cookie', async () => {
  const user = fakeUser({ sessionDeviceId: null });
  stubTransaction(fakeUser());

  await assert.rejects(issueSession(reqWith(), resMock(), user), (error: any) => error.status === 401);
});

test('issueSession refuses an invalid device signature like a missing cookie', async () => {
  const user = fakeUser({ sessionDeviceId: null });
  stubTransaction(fakeUser());
  const req = reqWith({ cookies: { sa_device: 'device-1.forged' } });

  await assert.rejects(issueSession(req, resMock(), user), (error: any) => error.status === 401);
});

test('issueSession refuses an account bound to another device with 403', async () => {
  const user = fakeUser({ sessionDeviceId: 'device-old' });
  stubTransaction(fakeUser());
  const req = reqWith({ cookies: { sa_device: auth.deviceCookieValue('device-new') } });

  await assert.rejects(issueSession(req, resMock(), user), (error: any) => error.status === 403);
});
