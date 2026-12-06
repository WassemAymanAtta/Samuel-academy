import './setup';
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { authHeaders } from './helpers';
import { resetRateLimits } from '../src/lib/rateLimit';

const app = createApp();

async function reset() {
  resetRateLimits();
  await prisma.notification.deleteMany();
  await prisma.examAttemptSession.deleteMany();
  await prisma.examAttempt.deleteMany();
  await prisma.lessonProgress.deleteMany();
  await prisma.accessGrant.deleteMany();
  await prisma.paymentRequest.deleteMany();
  await prisma.answerOption.deleteMany();
  await prisma.question.deleteMany();
  await prisma.exam.deleteMany();
  await prisma.product.deleteMany();
  await prisma.discount.deleteMany();
  await prisma.lesson.deleteMany();
  await prisma.unit.deleteMany();
  await prisma.course.deleteMany();
  await prisma.subject.deleteMany();
  await prisma.fileAsset.deleteMany();
  await prisma.user.deleteMany();
}

async function login(email: string, password: string) {
  const res = await request(app).post('/api/auth/login').send({ email, password });
  assert.equal(res.status, 200, `login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.token as string;
}

describe('QA extra security/negative coverage', () => {
  beforeEach(async () => { await reset(); });

  it('QA-API-001 rejects unauthenticated admin/student protected endpoints', async () => {
    const endpoints: Array<[string, string]> = [
      ['GET', '/api/admin/overview'],
      ['GET', '/api/admin/students'],
      ['GET', '/api/admin/payments'],
      ['GET', '/api/admin/exams'],
      ['GET', '/api/admin/products'],
      ['GET', '/api/admin/discounts'],
      ['GET', '/api/student/dashboard'],
      ['GET', '/api/student/me/access'],
      ['GET', '/api/notifications'],
      ['GET', '/api/me/payments'],
    ];
    for (const [m, url] of endpoints) {
      const res = await (request(app) as any)[m.toLowerCase()](url);
      assert.equal(res.status, 401, `${m} ${url} expected 401 got ${res.status}`);
    }
  });

  it('QA-API-002 forbids student from admin endpoints (role boundary)', async () => {
    const hash = await bcrypt.hash('MyStr0ng!Pass#2026x', 4);
    await prisma.user.create({ data: { name: 'S', email: 's@qa.local', passwordHash: hash, role: 'STUDENT', status: 'ACTIVE' } });
    const token = await login('s@qa.local', 'MyStr0ng!Pass#2026x');
    const endpoints: Array<[string, string]> = [
      ['GET', '/api/admin/overview'],
      ['GET', '/api/admin/students'],
      ['GET', '/api/admin/payments'],
      ['GET', '/api/admin/products'],
      ['GET', '/api/admin/discounts'],
    ];
    for (const [m, url] of endpoints) {
      const res = await (request(app) as any)[m.toLowerCase()](url).set(authHeaders(token));
      assert.equal(res.status, 403, `${m} ${url} expected 403 got ${res.status}`);
    }
  });

  it('QA-API-003 login rejects invalid password and unknown user with same shape', async () => {
    const hash = await bcrypt.hash('MyStr0ng!Pass#2026x', 4);
    await prisma.user.create({ data: { name: 'S', email: 's@qa.local', passwordHash: hash, role: 'STUDENT', status: 'ACTIVE' } });
    const badPass = await request(app).post('/api/auth/login').send({ email: 's@qa.local', password: 'Wrong@12345' });
    const badUser = await request(app).post('/api/auth/login').send({ email: 'nouser@qa.local', password: 'Wrong@12345' });
    assert.equal(badPass.status, 401);
    assert.equal(badUser.status, 401);
    assert.equal(typeof badPass.body?.error?.message, 'string');
    assert.equal(typeof badUser.body?.error?.message, 'string');
    assert.equal(Object.keys(badPass.body.error).sort().join(','), Object.keys(badUser.body.error).sort().join(','));
  });

  it('QA-API-004 register validates payload and does not leak duplicate emails', async () => {
    const bad = await request(app).post('/api/auth/register').send({ name: '', email: 'not-an-email', password: '123' });
    assert.equal(bad.status, 400);
    const ok = await request(app).post('/api/auth/register').send({ name: 'Student One', email: 'dup@qa.local', password: 'MyStr0ng!Pass#2026x' });
    assert.equal(ok.status, 201, `register status ${ok.status} body=${JSON.stringify(ok.body)}`);
    const before = await prisma.user.count({ where: { email: 'dup@qa.local' } });
    assert.equal(before, 1);

    // Anti-enumeration contract (auth.ts register): an email that already has an
    // account must be indistinguishable from a fresh signup — 201, same message,
    // a random UUID instead of the real id, and no row written. The previous
    // expectation (400/409 "duplicate rejected") was wrong: rejecting duplicates
    // would itself be the oracle that lets an attacker probe which addresses are
    // registered.
    const dup = await request(app).post('/api/auth/register').send({ name: 'Student Two', email: 'dup@qa.local', password: 'MyStr0ng!Pass#2026x' });
    assert.equal(dup.status, 201, `dup status ${dup.status} body=${JSON.stringify(dup.body)}`);
    assert.notEqual(dup.body?.user?.id, ok.body?.user?.id);
    assert.match(
      String(dup.body?.user?.id),
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      'duplicate response must carry a synthetic UUID, never the stored account id',
    );
    assert.equal(dup.body?.user?.email, 'dup@qa.local');
    assert.equal(dup.body?.message, ok.body?.message);

    const after = await prisma.user.count({ where: { email: 'dup@qa.local' } });
    assert.equal(after, before, 'duplicate registration must not create a second account');
  });

  it('QA-API-005 payment create validates required fields and enum', async () => {
    const hash = await bcrypt.hash('MyStr0ng!Pass#2026x', 4);
    const student = await prisma.user.create({ data: { name: 'S', email: 'pay@qa.local', passwordHash: hash, role: 'STUDENT', status: 'ACTIVE' } });
    const token = await login('pay@qa.local', 'MyStr0ng!Pass#2026x');
    const noBody = await request(app).post('/api/payments').set(authHeaders(token)).send({});
    assert.equal(noBody.status, 400);
    const badMethod = await request(app).post('/api/payments').set(authHeaders(token)).send({ productId: 'x', method: 'CASH', reference: 'ref' });
    assert.equal(badMethod.status, 400);
    assert.ok(student.id);
  });

  it('QA-API-006 discount validate requires auth and valid code format', async () => {
    const noAuth = await request(app).post('/api/discounts/validate').send({ code: 'ABC', productId: 'x' });
    assert.equal(noAuth.status, 401);
    const hash = await bcrypt.hash('MyStr0ng!Pass#2026x', 4);
    await prisma.user.create({ data: { name: 'S', email: 'disc@qa.local', passwordHash: hash, role: 'STUDENT', status: 'ACTIVE' } });
    const token = await login('disc@qa.local', 'MyStr0ng!Pass#2026x');
    const bad = await request(app).post('/api/discounts/validate').set(authHeaders(token)).send({});
    assert.equal(bad.status, 400);
  });

  it('QA-API-007 student cannot start exam without access and cannot read other attempt (IDOR)', async () => {
    const studentHash = await bcrypt.hash('MyStr0ng!Pass#2026x', 4);
    await prisma.user.create({ data: { name: 'S1', email: 's1@qa.local', passwordHash: studentHash, role: 'STUDENT', status: 'ACTIVE' } });
    const s2 = await prisma.user.create({ data: { name: 'S2', email: 's2@qa.local', passwordHash: studentHash, role: 'STUDENT', status: 'ACTIVE' } });
    const subject = await prisma.subject.create({ data: { name: 'Sub', slug: 'sub-qa' } });
    const course = await prisma.course.create({ data: { subjectId: subject.id, title: 'C', slug: 'c-qa' } });
    const unit = await prisma.unit.create({ data: { courseId: course.id, title: 'U1' } });
    const exam = await prisma.exam.create({ data: { unitId: unit.id, title: 'Exam', isPublished: true } });
    const q = await prisma.question.create({ data: { examId: exam.id, prompt: '2+2', type: 'MCQ' } });
    await prisma.answerOption.create({ data: { questionId: q.id, text: '4', isCorrect: true, sortOrder: 0 } });
    await prisma.answerOption.create({ data: { questionId: q.id, text: '5', isCorrect: false, sortOrder: 1 } });
    const t1 = await login('s1@qa.local', 'MyStr0ng!Pass#2026x');
    // missing sessionId => validation error (400) - blocked before access
    const badBody = await request(app).post(`/api/exams/${exam.id}/attempts/start`).set(authHeaders(t1)).send({});
    assert.equal(badBody.status, 400);
    // proper request but no access => must be blocked (401/403/404)
    const start = await request(app)
      .post(`/api/exams/${exam.id}/attempts/start`)
      .set({ ...authHeaders(t1), 'Idempotency-Key': '11111111-1111-4111-8111-111111111111' })
      .send({});
    assert.equal([401, 403, 404].includes(start.status), true, `start without access got ${start.status} body=${JSON.stringify(start.body)}`);
    // IDOR: cannot read another student's attempt
    const attempt = await prisma.examAttempt.create({ data: { exam: { connect: { id: exam.id } }, user: { connect: { id: s2.id } }, score: 1, maxScore: 1, passed: true, feedback: {}, answers: {} } });
    const read = await request(app).get(`/api/attempts/${attempt.id}`).set(authHeaders(t1));
    assert.equal([403, 404].includes(read.status), true, `IDOR attempt read got ${read.status}`);
  });

  it('QA-API-008 notifications mark-read accepts unknown field (marks all) - observed behavior', async () => {
    const hash = await bcrypt.hash('MyStr0ng!Pass#2026x', 4);
    const u = await prisma.user.create({ data: { name: 'S', email: 'n@qa.local', passwordHash: hash, role: 'STUDENT', status: 'ACTIVE' } });
    await prisma.notification.create({ data: { userId: u.id, type: 'SYSTEM', title: 't', body: 'b' } });
    const token = await login('n@qa.local', 'MyStr0ng!Pass#2026x');
    // API schema ignores unknown fields (zod strips) and treats missing id as "mark all read"
    const res = await request(app).post('/api/notifications/read').set(authHeaders(token)).send({ ids: 'not-array' });
    assert.equal(res.status, 200, `got ${res.status}`);
    assert.equal(res.body.ok, true);
    const unread = await prisma.notification.count({ where: { userId: u.id, readAt: null } });
    assert.equal(unread, 0, 'all notifications were marked read (broad side effect)');
  });

  it('QA-API-009 SQLi-like login payload does not crash server', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: "' OR 1=1 --", password: "' OR '1'='1" });
    assert.equal([400, 401].includes(res.status), true, `status ${res.status}`);
    assert.notEqual(res.status, 500);
  });

  it('QA-API-010 XSS-like name is stored as data and endpoint does not 500', async () => {
    const payload = { name: '<script>alert(1)</script>', email: 'xss@qa.local', password: 'MyStr0ng!Pass#2026x', phone: '0100' };
    const res = await request(app).post('/api/auth/register').send(payload);
    assert.notEqual(res.status, 500);
    if (res.status === 201) {
      const user = await prisma.user.findUnique({ where: { email: 'xss@qa.local' } });
      assert.equal(user?.name, '<script>alert(1)</script>');
    }
  });

  it('QA-API-011 file token endpoint rejects invalid id', async () => {
    const res = await request(app).get('/api/files/not-a-real-id/token');
    assert.equal([400, 401, 404].includes(res.status), true, `got ${res.status}`);
  });

  it('QA-API-012 public register cannot escalate role to ADMIN', async () => {
    const res = await request(app).post('/api/auth/register').send({ name: 'Hacker', email: 'hack@qa.local', password: 'MyStr0ng!Pass#2026x', role: 'ADMIN' });
    if (res.status === 201) {
      const user = await prisma.user.findUnique({ where: { email: 'hack@qa.local' } });
      assert.equal(user?.role, 'STUDENT');
    } else {
      assert.equal([400, 401, 403, 422].includes(res.status), true, `status ${res.status}`);
    }
  });
});
