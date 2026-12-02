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
  await prisma.examAttempt.deleteMany();
  await prisma.lessonProgress.deleteMany();
  await prisma.accessGrant.deleteMany();
  await prisma.paymentRequest.deleteMany();
  await prisma.answerOption.deleteMany();
  await prisma.question.deleteMany();
  await prisma.exam.deleteMany();
  await prisma.product.deleteMany();
  await prisma.lesson.deleteMany();
  await prisma.unit.deleteMany();
  await prisma.course.deleteMany();
  await prisma.subject.deleteMany();
  await prisma.fileAsset.deleteMany();
  await prisma.user.deleteMany();
}

async function createUser(email: string, role: 'STUDENT' | 'ADMIN' = 'STUDENT') {
  return prisma.user.create({
    data: {
      name: email.split('@')[0]!,
      email,
      passwordHash: await bcrypt.hash('Student@12345', 4),
      role,
    },
  });
}

function setCookies(response: request.Response): string[] {
  const header = response.headers['set-cookie'];
  if (!header) return [];
  return Array.isArray(header) ? header : [header];
}

describe('device binding recovery', () => {
  beforeEach(reset);

  it('keeps the browser device when a different account logs out', async () => {
    const studentA = await createUser('device-a@test.local');
    const studentB = await createUser('device-b@test.local');
    const browser = request.agent(app);

    const firstLogin = await browser
      .post('/api/auth/login')
      .send({ email: studentA.email, password: 'Student@12345' });
    assert.equal(firstLogin.status, 200);

    // A second account uses the same browser, then logs out. Logging out must
    // not destroy the device identity that the first account is bound to.
    const secondLogin = await browser
      .post('/api/auth/login')
      .send({ email: studentB.email, password: 'Student@12345' });
    assert.equal(secondLogin.status, 200);

    const logout = await browser
      .post('/api/auth/logout')
      .set(authHeaders(secondLogin.body.token));
    assert.equal(logout.status, 200);

    const firstLoginAgain = await browser
      .post('/api/auth/login')
      .send({ email: studentA.email, password: 'Student@12345' });
    assert.equal(firstLoginAgain.status, 200);
    assert.ok(firstLoginAgain.body.token);
  });

  it('issues a long-lived device cookie and renews it on every request', async () => {
    const student = await createUser('device-cookie@test.local');
    const browser = request.agent(app);
    const login = await browser
      .post('/api/auth/login')
      .send({ email: student.email, password: 'Student@12345' });
    assert.equal(login.status, 200);

    const loginCookies = setCookies(login);
    const device = loginCookies.find((cookie) => cookie.startsWith('sa_device='));
    assert.ok(device, 'login must set the device cookie');
    assert.match(device!, /Max-Age=31536000/);

    const me = await browser.get('/api/auth/me');
    assert.equal(me.status, 200);
    const renewed = setCookies(me).find((cookie) => cookie.startsWith('sa_device='));
    assert.ok(renewed, 'each request must renew the device cookie');
    assert.match(renewed!, /Max-Age=31536000/);
  });

  it('lets an admin unbind a student and refuses the action to students', async () => {
    const admin = await createUser('admin-unbind@test.local', 'ADMIN');
    const student = await createUser('student-unbind@test.local');

    const studentBrowser = request.agent(app);
    const studentLogin = await studentBrowser
      .post('/api/auth/login')
      .send({ email: student.email, password: 'Student@12345' });
    assert.equal(studentLogin.status, 200);

    const forbidden = await request(app)
      .post(`/api/admin/students/${student.id}/unbind-device`)
      .set(authHeaders(studentLogin.body.token));
    assert.equal(forbidden.status, 403);

    const adminBrowser = request.agent(app);
    const adminLogin = await adminBrowser
      .post('/api/auth/login')
      .send({ email: admin.email, password: 'Student@12345' });
    assert.equal(adminLogin.status, 200);

    const before = await prisma.user.findUniqueOrThrow({ where: { id: student.id } });
    assert.ok(before.sessionDeviceId);

    const unbind = await request(app)
      .post(`/api/admin/students/${student.id}/unbind-device`)
      .set(authHeaders(adminLogin.body.token));
    assert.equal(unbind.status, 200);
    assert.equal(unbind.body.deviceBound, false);

    const after = await prisma.user.findUniqueOrThrow({ where: { id: student.id } });
    assert.equal(after.sessionDeviceId, null);
    assert.equal(after.sessionVersion, before.sessionVersion + 1);

    // A brand-new browser can now claim the account.
    const freshBrowser = request.agent(app);
    const freshLogin = await freshBrowser
      .post('/api/auth/login')
      .send({ email: student.email, password: 'Student@12345' });
    assert.equal(freshLogin.status, 200);
  });

  it('reports whether a student is currently bound to a device', async () => {
    const admin = await createUser('admin-detail@test.local', 'ADMIN');
    const student = await createUser('student-detail@test.local');

    const studentBrowser = request.agent(app);
    const studentLogin = await studentBrowser
      .post('/api/auth/login')
      .send({ email: student.email, password: 'Student@12345' });
    assert.equal(studentLogin.status, 200);

    const adminBrowser = request.agent(app);
    const adminLogin = await adminBrowser
      .post('/api/auth/login')
      .send({ email: admin.email, password: 'Student@12345' });
    assert.equal(adminLogin.status, 200);

    const detail = await request(app)
      .get(`/api/admin/students/${student.id}`)
      .set(authHeaders(adminLogin.body.token));
    assert.equal(detail.status, 200);
    assert.equal(detail.body.student.deviceBound, true);
    assert.equal(detail.body.student.sessionDeviceId, undefined);
  });
});
