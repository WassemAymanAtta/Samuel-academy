import './setup';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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
  await prisma.examAttempt.deleteMany();
  await prisma.examAttemptSession.deleteMany();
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

async function setup() {
  const admin = await prisma.user.create({
    data: {
      name: 'Exam Admin',
      email: `admin-${randomUUID()}@flow.local`,
      passwordHash: await bcrypt.hash('Admin@12345', 4),
      role: 'ADMIN',
    },
  });
  const student = await prisma.user.create({
    data: {
      name: 'Exam Student',
      email: `student-${randomUUID()}@flow.local`,
      passwordHash: await bcrypt.hash('Student@12345', 4),
      role: 'STUDENT',
    },
  });
  const subject = await prisma.subject.create({ data: { name: 'Flow', slug: `flow-${randomUUID()}` } });
  const course = await prisma.course.create({ data: { subjectId: subject.id, title: 'Flow course', slug: `flow-c-${randomUUID()}` } });
  const unit = await prisma.unit.create({ data: { courseId: course.id, title: 'Flow unit' } });
  const exam = await prisma.exam.create({
    data: { unitId: unit.id, title: 'Step by step exam', passingScore: 50, isPublished: true },
  });
  const question = await prisma.question.create({
    data: { examId: exam.id, type: 'MCQ', prompt: 'Pick the right one', points: 2 },
  });
  const rightOption = await prisma.answerOption.create({
    data: { questionId: question.id, text: 'RIGHT', isCorrect: true, sortOrder: 0 },
  });
  const wrongOption = await prisma.answerOption.create({
    data: { questionId: question.id, text: 'WRONG', isCorrect: false, sortOrder: 1 },
  });
  const product = await prisma.product.create({
    data: { name: 'Flow exam pass', type: 'EXAM_PACKAGE', priceCents: 100, examId: exam.id },
  });
  await prisma.accessGrant.create({ data: { userId: student.id, productId: product.id } });

  const adminLogin = await request(app).post('/api/auth/login').send({ email: admin.email, password: 'Admin@12345' });
  const studentLogin = await request(app).post('/api/auth/login').send({ email: student.email, password: 'Student@12345' });
  assert.equal(adminLogin.status, 200);
  assert.equal(studentLogin.status, 200);

  return {
    admin,
    student,
    subject,
    course,
    unit,
    exam,
    question,
    right: rightOption.id,
    wrong: wrongOption.id,
    adminToken: adminLogin.body.token as string,
    studentToken: studentLogin.body.token as string,
  };
}

/** The submit call must reuse the key the session was started with. */
async function start(token: string, examId: string) {
  const key = randomUUID();
  const response = await request(app)
    .post(`/api/exams/${examId}/attempts/start`)
    .set({ ...authHeaders(token), 'Idempotency-Key': key });
  return { response, key };
}

beforeEach(reset);

describe('Per-question answer checking', { concurrency: false }, () => {
  it('locks a correct answer and grades it even when the client submits nothing', async () => {
    const f = await setup();
    const { response: started, key } = await start(f.studentToken, f.exam.id);
    assert.equal(started.status, 201);
    const sessionId = started.body.session.id as string;

    const checked = await request(app)
      .post(`/api/exams/${f.exam.id}/attempts/check`)
      .set(authHeaders(f.studentToken))
      .send({ sessionId, questionId: f.question.id, answer: f.right });

    assert.equal(checked.status, 200);
    assert.equal(checked.body.correct, true);
    assert.equal(checked.body.locked, true);
    assert.equal(checked.body.strikes, 0);

    const submitted = await request(app)
      .post(`/api/exams/${f.exam.id}/attempts`)
      .set({ ...authHeaders(f.studentToken), 'Idempotency-Key': key })
      .send({ sessionId, answers: {} });

    assert.equal(submitted.status, 201);
    assert.equal(submitted.body.attempt.score, 2);
    assert.equal(submitted.body.attempt.maxScore, 2);
  });

  it('counts strikes for wrong answers and keeps the locked answer on replay', async () => {
    const f = await setup();
    const { response: started, key } = await start(f.studentToken, f.exam.id);
    const sessionId = started.body.session.id as string;

    const first = await request(app)
      .post(`/api/exams/${f.exam.id}/attempts/check`)
      .set(authHeaders(f.studentToken))
      .send({ sessionId, questionId: f.question.id, answer: f.wrong });
    assert.equal(first.status, 200);
    assert.equal(first.body.correct, false);
    assert.equal(first.body.strikes, 1);

    const replay = await request(app)
      .post(`/api/exams/${f.exam.id}/attempts/check`)
      .set(authHeaders(f.studentToken))
      .send({ sessionId, questionId: f.question.id, answer: f.right });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.correct, false, 'a checked answer must stay locked');
    assert.equal(replay.body.strikes, 1);

    const submitted = await request(app)
      .post(`/api/exams/${f.exam.id}/attempts`)
      .set({ ...authHeaders(f.studentToken), 'Idempotency-Key': key })
      .send({ sessionId, answers: { [f.question.id]: f.right } });

    assert.equal(submitted.status, 201);
    assert.equal(submitted.body.attempt.score, 0, 'the locked wrong answer must win over the client payload');
  });

  it('does not disclose the result on a repeated attempt but still locks the answer', async () => {
    const f = await setup();
    const { response: first, key } = await start(f.studentToken, f.exam.id);
    await request(app)
      .post(`/api/exams/${f.exam.id}/attempts/check`)
      .set(authHeaders(f.studentToken))
      .send({ sessionId: first.body.session.id, questionId: f.question.id, answer: f.right });
    await request(app)
      .post(`/api/exams/${f.exam.id}/attempts`)
      .set({ ...authHeaders(f.studentToken), 'Idempotency-Key': key })
      .send({ sessionId: first.body.session.id, answers: {} });

    const { response: second } = await start(f.studentToken, f.exam.id);
    assert.equal(second.status, 201);
    const checked = await request(app)
      .post(`/api/exams/${f.exam.id}/attempts/check`)
      .set(authHeaders(f.studentToken))
      .send({ sessionId: second.body.session.id, questionId: f.question.id, answer: f.right });

    assert.equal(checked.status, 200);
    assert.equal(checked.body.correct, null);
    assert.equal(checked.body.locked, true);
  });

  it('rejects a question that does not belong to the exam', async () => {
    const f = await setup();
    const { response: started } = await start(f.studentToken, f.exam.id);
    const checked = await request(app)
      .post(`/api/exams/${f.exam.id}/attempts/check`)
      .set(authHeaders(f.studentToken))
      .send({ sessionId: started.body.session.id, questionId: 'missing-question', answer: f.right });
    assert.equal(checked.status, 400);
  });
});

describe('In-app student notifications', { concurrency: false }, () => {
  it('notifies students about a published exam and lets them read it', async () => {
    const f = await setup();
    const created = await request(app)
      .post('/api/admin/exams')
      .set(authHeaders(f.adminToken))
      .send({ unitId: f.unit.id, title: 'New exam alert', isPublished: true });
    assert.equal(created.status, 201);

    const list = await request(app).get('/api/notifications').set(authHeaders(f.studentToken));
    assert.equal(list.status, 200);
    assert.equal(list.body.unread, 1);
    assert.equal(list.body.items.length, 1);
    assert.equal(list.body.items[0].type, 'EXAM');
    assert.equal(list.body.items[0].link, `/app/exam/${created.body.exam.id}`);

    const read = await request(app)
      .post('/api/notifications/read')
      .set(authHeaders(f.studentToken))
      .send({ id: list.body.items[0].id });
    assert.equal(read.status, 200);
    assert.equal(read.body.unread, 0);

    const again = await request(app).get('/api/notifications').set(authHeaders(f.studentToken));
    assert.equal(again.body.unread, 0);
    assert.ok(again.body.items[0].readAt);
  });

  it('does not notify for an unpublished exam, but does on publish', async () => {
    const f = await setup();
    const draft = await request(app)
      .post('/api/admin/exams')
      .set(authHeaders(f.adminToken))
      .send({ unitId: f.unit.id, title: 'Draft exam', isPublished: false });
    assert.equal(draft.status, 201);

    const before = await request(app).get('/api/notifications').set(authHeaders(f.studentToken));
    assert.equal(before.body.items.length, 0);

    const published = await request(app)
      .put(`/api/admin/exams/${draft.body.exam.id}`)
      .set(authHeaders(f.adminToken))
      .send({ unitId: f.unit.id, title: 'Draft exam', isPublished: true });
    assert.equal(published.status, 200);

    const after = await request(app).get('/api/notifications').set(authHeaders(f.studentToken));
    assert.equal(after.body.items.length, 1);
    assert.equal(after.body.items[0].type, 'EXAM');
  });

  it('notifies students about new lessons and courses', async () => {
    const f = await setup();
    const lesson = await request(app)
      .post('/api/admin/lessons')
      .set(authHeaders(f.adminToken))
      .send({ unitId: f.unit.id, title: 'Notification lesson', videoUrl: 'https://example.com/lesson.mp4' });
    assert.equal(lesson.status, 201);

    const course = await request(app)
      .post('/api/admin/courses')
      .set(authHeaders(f.adminToken))
      .send({ subjectId: f.subject.id, title: 'Notification course' });
    assert.equal(course.status, 201);

    const list = await request(app).get('/api/notifications').set(authHeaders(f.studentToken));
    assert.equal(list.body.items.length, 2);
    const types = list.body.items.map((item: { type: string }) => item.type).sort();
    assert.deepEqual(types, ['COURSE', 'LESSON']);
  });

  it('requires a signed-in user for notifications', async () => {
    const response = await request(app).get('/api/notifications');
    assert.equal(response.status, 401);
  });
});
