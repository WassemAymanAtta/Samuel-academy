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

beforeEach(reset);

describe('Admin progress report', { concurrency: false }, () => {
  it('averages exam scores per course, including unit and lesson exams', async () => {
    const admin = await prisma.user.create({
      data: {
        name: 'Progress Admin',
        email: 'progress-admin@test.local',
        passwordHash: await bcrypt.hash('Admin@12345', 4),
        role: 'ADMIN',
      },
    });
    const student = await prisma.user.create({
      data: {
        name: 'Progress Student',
        email: 'progress-student@test.local',
        passwordHash: await bcrypt.hash('Student@12345', 4),
        role: 'STUDENT',
      },
    });
    const subject = await prisma.subject.create({
      data: { name: 'Programming', slug: 'programming' },
    });

    const courseA = await prisma.course.create({
      data: { subjectId: subject.id, title: 'JavaScript', slug: 'js' },
    });
    const unitA = await prisma.unit.create({
      data: { courseId: courseA.id, title: 'Unit 1' },
    });
    const lessonA = await prisma.lesson.create({
      data: { unitId: unitA.id, title: 'Lesson 1', videoUrl: 'https://example.com/a' },
    });
    const unitExam = await prisma.exam.create({
      data: { unitId: unitA.id, title: 'Unit exam' },
    });

    const courseB = await prisma.course.create({
      data: { subjectId: subject.id, title: 'Python', slug: 'python' },
    });
    const unitB = await prisma.unit.create({
      data: { courseId: courseB.id, title: 'Unit 1' },
    });
    const lessonB = await prisma.lesson.create({
      data: { unitId: unitB.id, title: 'Lesson 1', videoUrl: 'https://example.com/b' },
    });
    const lessonExam = await prisma.exam.create({
      data: { lessonId: lessonB.id, title: 'Lesson exam' },
    });

    const courseC = await prisma.course.create({
      data: { subjectId: subject.id, title: 'Databases', slug: 'databases' },
    });

    await prisma.lessonProgress.create({
      data: { userId: student.id, lessonId: lessonA.id },
    });
    await prisma.examAttempt.create({
      data: {
        userId: student.id,
        examId: unitExam.id,
        answers: {},
        feedback: {},
        score: 8,
        maxScore: 10,
        passed: true,
      },
    });
    await prisma.examAttempt.create({
      data: {
        userId: student.id,
        examId: lessonExam.id,
        answers: {},
        feedback: {},
        score: 3,
        maxScore: 10,
        passed: false,
      },
    });

    const agent = request.agent(app);
    const login = await agent
      .post('/api/auth/login')
      .send({ email: admin.email, password: 'Admin@12345' });
    assert.equal(login.status, 200);

    const response = await agent.get('/api/admin/progress');
    assert.equal(response.status, 200);

    const rowFor = (courseId: string) =>
      response.body.rows.find(
        (row: { studentId: string; courseId: string }) =>
          row.studentId === student.id && row.courseId === courseId,
      );

    assert.equal(rowFor(courseA.id).averageExamPercent, 80);
    assert.equal(rowFor(courseB.id).averageExamPercent, 30);
    assert.equal(rowFor(courseC.id).averageExamPercent, null);

    assert.equal(rowFor(courseA.id).completed, 1);
    assert.equal(rowFor(courseA.id).total, 1);
    assert.equal(rowFor(courseB.id).completed, 0);
  });
});
