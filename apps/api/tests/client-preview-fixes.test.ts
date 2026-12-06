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

const PASSWORD = 'MyStr0ng!Pass#2026x';

async function makeUser(email: string, role: 'ADMIN' | 'STUDENT') {
  const hash = await bcrypt.hash(PASSWORD, 4);
  await prisma.user.create({ data: { name: role, email, passwordHash: hash, role, status: 'ACTIVE' } });
  const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
  assert.equal(res.status, 200, `login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.token as string;
}

async function makeExamWithQuestion() {
  const subject = await prisma.subject.create({ data: { name: 'CP Subject', slug: 'cp-subject' } });
  const course = await prisma.course.create({ data: { subjectId: subject.id, title: 'CP Course', slug: 'cp-course' } });
  const unit = await prisma.unit.create({ data: { courseId: course.id, title: 'CP Unit' } });
  const exam = await prisma.exam.create({ data: { unitId: unit.id, title: 'CP Exam', isPublished: true } });
  const question = await prisma.question.create({ data: { examId: exam.id, prompt: '2 + 2 ?', type: 'MCQ' } });
  return { subject, course, unit, exam, question };
}

describe('Client preview fixes — FIND-API-001 question delete', () => {
  beforeEach(async () => {
    await reset();
  });

  it('FIND-API-001a deleting an existing question succeeds', async () => {
    const admin = await makeUser('admin-delete@qa.local', 'ADMIN');
    const { question } = await makeExamWithQuestion();

    const res = await request(app).delete(`/api/admin/questions/${question.id}`).set(authHeaders(admin));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body?.ok, true);

    const gone = await prisma.question.findUnique({ where: { id: question.id } });
    assert.equal(gone, null, 'question must be removed from the database');
  });

  it('FIND-API-001b deleting a nonexistent question returns 404, not 500', async () => {
    const admin = await makeUser('admin-delete-missing@qa.local', 'ADMIN');

    const res = await request(app)
      .delete('/api/admin/questions/cm00000000000000000000000')
      .set(authHeaders(admin));

    assert.equal(res.status, 404, `expected 404, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body?.error?.code, 'NOT_FOUND');
    // The pre-fix behaviour was an unhandled Prisma P2025 surfaced as a 500.
    assert.notEqual(res.status, 500);
  });

  it('FIND-API-001c unauthenticated delete is refused with 401', async () => {
    const { question } = await makeExamWithQuestion();

    const res = await request(app).delete(`/api/admin/questions/${question.id}`);
    assert.equal(res.status, 401, JSON.stringify(res.body));

    const still = await prisma.question.findUnique({ where: { id: question.id } });
    assert.ok(still, 'the question must survive an unauthenticated delete attempt');
  });

  it('FIND-API-001d wrong-role (student) delete is refused with 403', async () => {
    const student = await makeUser('student-delete@qa.local', 'STUDENT');
    const { question } = await makeExamWithQuestion();

    const res = await request(app).delete(`/api/admin/questions/${question.id}`).set(authHeaders(student));
    assert.equal(res.status, 403, JSON.stringify(res.body));

    const still = await prisma.question.findUnique({ where: { id: question.id } });
    assert.ok(still, 'the question must survive a wrong-role delete attempt');
  });
});

describe('Client preview fixes — SEC10-03 discount capacity lifecycle', () => {
  beforeEach(async () => {
    await reset();
  });

  async function makeProduct() {
    return prisma.product.create({
      data: { name: 'CP Plan', type: 'MONTHLY', priceCents: 10000, currency: 'EGP', durationDays: 30, isActive: true },
    });
  }

  async function createPayment(studentToken: string, productId: string, discountCode: string, reference: string) {
    return request(app)
      .post('/api/payments')
      .set(authHeaders(studentToken))
      .send({ productId, method: 'INSTAPAY', reference, discountCode });
  }

  it('SEC10-03a a rejected payment releases the promo slot it claimed', async () => {
    const admin = await makeUser('admin-discount@qa.local', 'ADMIN');
    const studentA = await makeUser('student-a@qa.local', 'STUDENT');
    const studentB = await makeUser('student-b@qa.local', 'STUDENT');
    const product = await makeProduct();

    const discount = await prisma.discount.create({
      data: { code: 'CPREJECT', percent: 10, maxUses: 1, isActive: true },
    });

    // Request creation claims the only slot (existing atomic claim).
    const first = await createPayment(studentA, product.id, discount.code, 'CP-REF-1');
    assert.equal(first.status, 201, JSON.stringify(first.body));
    let row = await prisma.discount.findUnique({ where: { id: discount.id } });
    assert.equal(row?.usedCount, 1, 'the slot is claimed while the request is pending');

    // Second use is blocked while the first request still holds the slot.
    const blocked = await createPayment(studentB, product.id, discount.code, 'CP-REF-2');
    assert.equal(blocked.status, 400, JSON.stringify(blocked.body));

    // Rejecting the request must give the slot back (SEC10-03).
    const rejected = await request(app)
      .patch(`/api/admin/payments/${first.body?.payment?.id}`)
      .set(authHeaders(admin))
      .send({ status: 'REJECTED', adminNote: 'CP test rejection' });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.body));

    row = await prisma.discount.findUnique({ where: { id: discount.id } });
    assert.equal(row?.usedCount, 0, 'a rejected request must not consume limited promo capacity');

    // The freed slot is genuinely reusable.
    const third = await createPayment(studentB, product.id, discount.code, 'CP-REF-3');
    assert.equal(third.status, 201, JSON.stringify(third.body));
    row = await prisma.discount.findUnique({ where: { id: discount.id } });
    assert.equal(row?.usedCount, 1);
  });

  it('SEC10-03b an approved payment keeps consuming the promo slot', async () => {
    const admin = await makeUser('admin-approve@qa.local', 'ADMIN');
    const student = await makeUser('student-approve@qa.local', 'STUDENT');
    const product = await makeProduct();

    const discount = await prisma.discount.create({
      data: { code: 'CPAPPROVE', percent: 15, maxUses: 1, isActive: true },
    });

    const created = await createPayment(student, product.id, discount.code, 'CP-REF-A');
    assert.equal(created.status, 201, JSON.stringify(created.body));

    const approved = await request(app)
      .patch(`/api/admin/payments/${created.body?.payment?.id}`)
      .set(authHeaders(admin))
      .send({ status: 'APPROVED' });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.equal(approved.body?.granted, true);

    const row = await prisma.discount.findUnique({ where: { id: discount.id } });
    assert.equal(row?.usedCount, 1, 'an approved payment must keep the slot consumed');

    const grant = await prisma.accessGrant.findFirst({
      where: { userId: created.body?.payment?.userId, productId: product.id },
    });
    assert.ok(grant, 'approval must still create the access grant');
  });

  it('SEC10-03c discount capacity never goes negative on repeated rejection', async () => {
    const admin = await makeUser('admin-negative@qa.local', 'ADMIN');
    const student = await makeUser('student-negative@qa.local', 'STUDENT');
    const product = await makeProduct();
    const discount = await prisma.discount.create({
      data: { code: 'CPNEG', percent: 5, maxUses: 5, isActive: true, usedCount: 0 },
    });

    const created = await createPayment(student, product.id, discount.code, 'CP-REF-N');
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const rejected = await request(app)
      .patch(`/api/admin/payments/${created.body?.payment?.id}`)
      .set(authHeaders(admin))
      .send({ status: 'REJECTED' });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.body));

    // Re-reviewing is blocked by the atomic PENDING claim, so the counter cannot
    // be decremented twice; the SQL guard (usedCount > 0) is the second layer.
    const again = await request(app)
      .patch(`/api/admin/payments/${created.body?.payment?.id}`)
      .set(authHeaders(admin))
      .send({ status: 'REJECTED' });
    assert.equal(again.status, 409, JSON.stringify(again.body));

    const row = await prisma.discount.findUnique({ where: { id: discount.id } });
    assert.ok(row);
    assert.ok((row?.usedCount ?? -1) >= 0, 'usedCount must never go negative');
    assert.equal(row?.usedCount, 0);
  });
});
