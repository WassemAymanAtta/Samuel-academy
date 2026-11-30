import './setup';
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';
import { authHeaders } from './helpers';

const app = createApp();
const commitPath = (examId: string) => `/api/admin/exams/${examId}/questions/import/commit`;

async function reset() {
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

async function fixtures() {
  const admin = await prisma.user.create({
    data: {
      name: 'Admin',
      email: 'admin@commit.local',
      passwordHash: await bcrypt.hash('Admin@12345', 4),
      role: 'ADMIN',
    },
  });
  const student = await prisma.user.create({
    data: {
      name: 'Student',
      email: 'student@commit.local',
      passwordHash: await bcrypt.hash('Student@12345', 4),
      role: 'STUDENT',
    },
  });
  const subject = await prisma.subject.create({ data: { name: 'Geography', slug: 'geography' } });
  const course = await prisma.course.create({ data: { subjectId: subject.id, title: 'World', slug: 'world' } });
  const unit = await prisma.unit.create({ data: { courseId: course.id, title: 'Unit 1' } });
  const exam = await prisma.exam.create({ data: { unitId: unit.id, title: 'Import target' } });
  const otherExam = await prisma.exam.create({ data: { unitId: unit.id, title: 'Other exam' } });
  return { admin, student, exam, otherExam };
}

async function login(email: string, password: string): Promise<string> {
  const response = await request(app).post('/api/auth/login').send({ email, password });
  assert.equal(response.status, 200);
  return response.body.token as string;
}

const mcqRow = {
  type: 'MCQ',
  prompt: 'ما عاصمة مصر؟',
  points: 2,
  options: [
    { text: 'القاهرة', isCorrect: true, sortOrder: 0 },
    { text: 'الإسكندرية', isCorrect: false, sortOrder: 1 },
  ],
};
const trueFalseRow = {
  type: 'TRUE_FALSE',
  prompt: 'هل القاهرة عاصمة مصر؟',
  options: [
    { text: 'صح', isCorrect: true, sortOrder: 0 },
    { text: 'خطأ', isCorrect: false, sortOrder: 1 },
  ],
};
const multipleSelectRow = {
  type: 'MULTIPLE_SELECT',
  prompt: 'اختر الأعداد الأولية',
  options: [
    { text: '2', isCorrect: true, sortOrder: 0 },
    { text: '4', isCorrect: false, sortOrder: 1 },
    { text: '5', isCorrect: true, sortOrder: 2 },
  ],
};
const shortAnswerRow = {
  type: 'SHORT_ANSWER',
  prompt: 'ما عاصمة مصر؟',
  expectedAnswer: 'القاهرة | Cairo',
};
const validBatch = [mcqRow, trueFalseRow, multipleSelectRow, shortAnswerRow];

describe('Exam import commit endpoint', { concurrency: false }, () => {
  beforeEach(reset);

  it('blocks student tokens and creates no questions', async () => {
    const f = await fixtures();
    const studentToken = await login(f.student.email, 'Student@12345');

    const response = await request(app).post(commitPath(f.exam.id)).set(authHeaders(studentToken)).send({ questions: validBatch });

    assert.equal(response.status, 403);
    assert.equal(await prisma.question.count(), 0);
  });

  it('rejects an empty questions array', async () => {
    const f = await fixtures();
    const adminToken = await login(f.admin.email, 'Admin@12345');

    const response = await request(app).post(commitPath(f.exam.id)).set(authHeaders(adminToken)).send({ questions: [] });

    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    assert.equal(await prisma.question.count(), 0);
  });

  it('rejects a batch with an invalid TRUE_FALSE row after a valid row without creating anything', async () => {
    const f = await fixtures();
    const adminToken = await login(f.admin.email, 'Admin@12345');
    const invalidTrueFalse = {
      type: 'TRUE_FALSE',
      prompt: 'هل القاهرة عاصمة مصر؟',
      options: [{ text: 'صح', isCorrect: true, sortOrder: 0 }],
    };

    const response = await request(app)
      .post(commitPath(f.exam.id))
      .set(authHeaders(adminToken))
      .send({ questions: [mcqRow, invalidTrueFalse] });

    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    assert.ok(
      response.body.error.details.some(
        (detail: { field: string; message: string }) =>
          detail.field.startsWith('questions.1') && detail.message.includes('خيارين'),
      ),
    );
    assert.equal(await prisma.question.count(), 0);
    assert.equal(await prisma.answerOption.count(), 0);
  });

  it('creates a valid mixed batch with all four question types and their options', async () => {
    const f = await fixtures();
    const adminToken = await login(f.admin.email, 'Admin@12345');

    const response = await request(app).post(commitPath(f.exam.id)).set(authHeaders(adminToken)).send({ questions: validBatch });

    assert.equal(response.status, 201);
    assert.equal(response.body.questions.length, 4);
    assert.deepEqual(
      response.body.questions.map((q: { type: string }) => q.type),
      ['MCQ', 'TRUE_FALSE', 'MULTIPLE_SELECT', 'SHORT_ANSWER'],
    );
    assert.ok(response.body.questions.every((q: { examId: string }) => q.examId === f.exam.id));
    assert.deepEqual(response.body.questions[0].options.map((o: { sortOrder: number }) => o.sortOrder), [0, 1]);
    assert.deepEqual(response.body.questions[1].options.map((o: { text: string }) => o.text), ['صح', 'خطأ']);
    assert.equal(response.body.questions[2].options.filter((o: { isCorrect: boolean }) => o.isCorrect).length, 2);
    assert.equal(response.body.questions[3].expectedAnswer, 'القاهرة | Cairo');
    assert.deepEqual(response.body.questions[3].options, []);

    const stored = await prisma.question.findMany({
      where: { examId: f.exam.id },
      include: { options: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { sortOrder: 'asc' },
    });
    assert.equal(stored.length, 4);
    assert.equal(stored.reduce((sum, q) => sum + q.options.length, 0), 7);
    assert.equal(await prisma.question.count({ where: { examId: f.otherExam.id } }), 0);
  });

  it('ignores a client-supplied examId and always writes under the route exam', async () => {
    const f = await fixtures();
    const adminToken = await login(f.admin.email, 'Admin@12345');

    const response = await request(app)
      .post(commitPath(f.exam.id))
      .set(authHeaders(adminToken))
      .send({ questions: [{ ...mcqRow, examId: 'other-exam' }] });

    assert.equal(response.status, 201);
    assert.equal(response.body.questions.length, 1);
    assert.equal(response.body.questions[0].examId, f.exam.id);
    assert.equal(await prisma.question.count({ where: { examId: f.exam.id } }), 1);
    assert.equal(await prisma.question.count({ where: { examId: f.otherExam.id } }), 0);
  });

  it('continues sortOrder after the exam maximum in submitted order and ignores submitted sortOrder', async () => {
    const f = await fixtures();
    const adminToken = await login(f.admin.email, 'Admin@12345');
    await prisma.question.create({ data: { examId: f.exam.id, type: 'MCQ', prompt: 'Existing low', sortOrder: 3 } });
    await prisma.question.create({ data: { examId: f.exam.id, type: 'MCQ', prompt: 'Existing high', sortOrder: 7 } });

    const submitted = [mcqRow, trueFalseRow, shortAnswerRow].map((row, index) => ({
      ...row,
      sortOrder: 99 - index * 10,
    }));
    const response = await request(app).post(commitPath(f.exam.id)).set(authHeaders(adminToken)).send({ questions: submitted });

    assert.equal(response.status, 201);
    assert.deepEqual(
      response.body.questions.map((q: { sortOrder: number }) => q.sortOrder),
      [8, 9, 10],
    );

    const stored = await prisma.question.findMany({ where: { examId: f.exam.id }, orderBy: { sortOrder: 'asc' } });
    assert.deepEqual(
      stored.map((q) => q.sortOrder),
      [3, 7, 8, 9, 10],
    );
    assert.deepEqual(
      stored.slice(2).map((q) => q.prompt),
      [mcqRow.prompt, trueFalseRow.prompt, shortAnswerRow.prompt],
    );
    assert.equal(response.body.questions[0].options[0].sortOrder, 0);
    assert.equal(response.body.questions[0].options[1].sortOrder, 1);
  });
});
