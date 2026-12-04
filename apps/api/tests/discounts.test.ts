import './setup';
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { resetRateLimits } from '../src/lib/rateLimit';

const app = createApp();

async function reset() {
  resetRateLimits();
  await prisma.examAttempt.deleteMany();
  await prisma.lessonProgress.deleteMany();
  await prisma.accessGrant.deleteMany();
  await prisma.paymentRequest.deleteMany();
  await prisma.discount.deleteMany();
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

async function fixtures() {
  const admin = await prisma.user.create({
    data: {
      name: 'Admin',
      email: 'admin@discount.local',
      passwordHash: await bcrypt.hash('Admin@12345', 4),
      role: 'ADMIN',
    },
  });
  const student = await prisma.user.create({
    data: {
      name: 'Student',
      email: 'student@discount.local',
      passwordHash: await bcrypt.hash('Student@12345', 4),
      role: 'STUDENT',
      status: 'ACTIVE',
    },
  });
  const subject = await prisma.subject.create({ data: { name: 'Math', slug: 'math' } });
  const course = await prisma.course.create({ data: { subjectId: subject.id, title: 'Algebra', slug: 'algebra' } });
  const unit = await prisma.unit.create({ data: { courseId: course.id, title: 'Unit 1' } });
  const product = await prisma.product.create({
    data: { name: 'Unit 1 pass', type: 'UNIT', priceCents: 10000, unitId: unit.id },
  });
  return { admin, student, subject, course, unit, product };
}

async function login(email: string, password: string) {
  const agent = request.agent(app);
  const response = await agent.post('/api/auth/login').send({ email, password });
  assert.equal(response.status, 200, `login failed for ${email}: ${response.text}`);
  return agent;
}

beforeEach(reset);

describe('Discount codes', { concurrency: false }, () => {
  it('creates a code, validates it, and charges the discounted amount', async () => {
    const f = await fixtures();
    const admin = await login(f.admin.email, 'Admin@12345');
    const student = await login(f.student.email, 'Student@12345');

    const created = await admin.post('/api/admin/discounts').send({
      code: 'save25',
      percent: 25,
      description: 'عرض الافتتاح',
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.discount.code, 'SAVE25');
    assert.equal(created.body.discount.usedCount, 0);

    const invalid = await student.post('/api/discounts/validate').send({
      code: 'NOPE',
      productId: f.product.id,
    });
    assert.equal(invalid.status, 400);

    const valid = await student.post('/api/discounts/validate').send({
      code: 'save25',
      productId: f.product.id,
    });
    assert.equal(valid.status, 200);
    assert.equal(valid.body.discount.discountCents, 2500);
    assert.equal(valid.body.discount.totalCents, 7500);

    const payment = await student.post('/api/payments').send({
      productId: f.product.id,
      method: 'INSTAPAY',
      reference: 'DISCOUNT-REF-1',
      discountCode: 'save25',
    });
    assert.equal(payment.status, 201);
    assert.equal(payment.body.payment.amountCents, 7500);
    assert.equal(payment.body.payment.discountCents, 2500);
    assert.equal(payment.body.payment.discountCode, 'SAVE25');

    const list = await admin.get('/api/admin/discounts');
    assert.equal(list.status, 200);
    const code = list.body.discounts.find((item: { code: string }) => item.code === 'SAVE25');
    assert.equal(code.usedCount, 1);
    assert.equal(code._count.payments, 1);
  });

  it('rejects expired, inactive, exhausted and unknown codes', async () => {
    const f = await fixtures();
    const admin = await login(f.admin.email, 'Admin@12345');
    const student = await login(f.student.email, 'Student@12345');

    const make = (body: Record<string, unknown>) => admin.post('/api/admin/discounts').send(body);

    const expired = await make({
      code: 'OLD10',
      percent: 10,
      startsAt: '2026-01-01',
      expiresAt: '2026-01-31',
    });
    assert.equal(expired.status, 201);

    const inactive = await make({ code: 'OFF10', percent: 10, isActive: false });
    assert.equal(inactive.status, 201);

    const limited = await make({ code: 'ONE50', percent: 50, maxUses: 1 });
    assert.equal(limited.status, 201);

    const tryCode = (code: string) =>
      student.post('/api/discounts/validate').send({ code, productId: f.product.id });

    assert.equal((await tryCode('OLD10')).status, 400);
    assert.equal((await tryCode('OFF10')).status, 400);
    assert.equal((await tryCode('MISSING')).status, 400);

    const first = await student.post('/api/payments').send({
      productId: f.product.id,
      method: 'EWALLET',
      reference: 'DISCOUNT-REF-2',
      discountCode: 'ONE50',
    });
    assert.equal(first.status, 201);

    const second = await student.post('/api/payments').send({
      productId: f.product.id,
      method: 'EWALLET',
      reference: 'DISCOUNT-REF-3',
      discountCode: 'ONE50',
    });
    assert.equal(second.status, 400);
    assert.equal(await prisma.paymentRequest.count({ where: { discountCode: 'ONE50' } }), 1);
  });

  it('updates and deletes a code, and keeps it away from students', async () => {
    const f = await fixtures();
    const admin = await login(f.admin.email, 'Admin@12345');
    const student = await login(f.student.email, 'Student@12345');

    await admin.post('/api/admin/discounts').send({ code: 'FLEX', percent: 15 });
    const list = await admin.get('/api/admin/discounts');
    const id = list.body.discounts[0].id;

    const updated = await admin.put(`/api/admin/discounts/${id}`).send({
      code: 'FLEX',
      percent: 40,
      isActive: true,
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.discount.percent, 40);

    assert.equal((await student.get('/api/admin/discounts')).status, 403);

    const removed = await admin.delete(`/api/admin/discounts/${id}`);
    assert.equal(removed.status, 200);
    assert.equal(await prisma.discount.count(), 0);
  });
});

describe('Student deletion', { concurrency: false }, () => {
  it('deletes the student with payments and grants, and refuses admin accounts', async () => {
    const f = await fixtures();
    const admin = await login(f.admin.email, 'Admin@12345');
    const student = await login(f.student.email, 'Student@12345');

    const payment = await student.post('/api/payments').send({
      productId: f.product.id,
      method: 'INSTAPAY',
      reference: 'DELETE-REF-1',
    });
    assert.equal(payment.status, 201);
    const approved = await admin.patch(`/api/admin/payments/${payment.body.payment.id}`).send({ status: 'APPROVED' });
    assert.equal(approved.status, 200);
    assert.equal(await prisma.accessGrant.count({ where: { userId: f.student.id } }), 1);

    const removed = await admin.delete(`/api/admin/students/${f.student.id}`);
    assert.equal(removed.status, 200);
    assert.equal(removed.body.ok, true);

    assert.equal(await prisma.user.count({ where: { id: f.student.id } }), 0);
    assert.equal(await prisma.paymentRequest.count(), 0);
    assert.equal(await prisma.accessGrant.count(), 0);

    const adminDelete = await admin.delete(`/api/admin/students/${f.admin.id}`);
    assert.equal(adminDelete.status, 404);
  });
});
