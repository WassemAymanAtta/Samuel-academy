import { Router, type Request } from 'express';
import type { AccountStatus, AnswerOption, Question } from '@prisma/client';
import { z } from 'zod';
import { asyncHandler, badRequest, conflict, notFound } from '../lib/errors';
import { requireAdmin, requireAuth } from '../lib/auth';
import { prisma } from '../lib/prisma';
import { grantExpiry } from '../services/access';
import { slugify } from '../lib/util';
import { securityEvent } from '../lib/logging';
import {
  questionImportRowSchema,
  questionSchema,
  questionTypes,
  type QuestionImportRow,
} from '../lib/questionValidation';
import { buildImportTemplate, parseExamImportText, type ExamImportPreview } from '../services/examImport';
import { extractDocumentText } from '../services/documentText';
import { aiStatus, solveQuestions, type SolverSuggestion } from '../services/aiSolver';
import { notifyStudentsSafe } from '../services/notifications';
import { sendAccountApprovedEmail } from '../lib/mailer';

export const adminRouter = Router();
adminRouter.use(requireAuth);
adminRouter.use(requireAdmin);

const optionalText = z.string().trim().max(2000).optional().nullable();
const optionalUrl = z.string().trim().max(500).url('رابط غير صالح').optional().nullable();
const fileRef = z.string().min(1).optional().nullable();
const id = z.string().min(1);

function requestedImportType(req: Request): z.infer<typeof questionTypes> {
  const parsed = questionTypes.safeParse(req.query.type ?? 'MCQ');
  if (!parsed.success) throw badRequest('نوع السؤال غير صالح');
  return parsed.data;
}

function requestedFileName(req: Request): string {
  const raw = req.query.fileName ?? req.header('x-file-name') ?? 'document.pdf';
  const value = typeof raw === 'string' ? raw : String(Array.isArray(raw) ? raw[0] : raw);
  return value.slice(0, 200);
}

/** The route exam owns every created question; client-supplied examId/sortOrder are discarded. */
function importQuestionData(row: QuestionImportRow, examId: string, sortOrder: number) {
  return {
    examId,
    type: row.type,
    prompt: row.prompt,
    explanation: row.explanation,
    expectedAnswer: row.expectedAnswer,
    points: row.points,
    sortOrder,
    options: {
      create: row.options.map((option, index) => ({
        text: option.text,
        isCorrect: option.isCorrect,
        sortOrder: option.sortOrder ?? index,
      })),
    },
  };
}

const pdfFields = {
  pdfUrl: optionalUrl,
  pdfFileId: fileRef,
  pdfTitle: z.string().trim().max(150).optional().nullable(),
};

function rejectDualPdfSource(data: { pdfUrl?: string | null; pdfFileId?: string | null }, ctx: z.RefinementCtx) {
  if (data.pdfUrl && data.pdfFileId) {
    ctx.addIssue({ code: 'custom', path: ['pdfFileId'], message: 'اختر رابط PDF أو ملف مرفوع، وليس الاثنين معاً' });
  }
}

function rejectDualMediaSource(data: { videoUrl?: string | null; mediaFileId?: string | null }, ctx: z.RefinementCtx) {
  if (data.videoUrl && data.mediaFileId) {
    ctx.addIssue({ code: 'custom', path: ['mediaFileId'], message: 'اختر رابط فيديو أو ملف MP4/MP3 مرفوع، وليس الاثنين معاً' });
  }
}

const subjectSchema = z.object({
  name: z.string().trim().min(2).max(100),
  slug: z.string().trim().max(100).optional(),
  description: optionalText,
  icon: z.string().trim().max(20).optional().nullable(),
  sortOrder: z.number().int().default(0),
});

const courseSchema = z
  .object({
    subjectId: id,
    title: z.string().trim().min(2).max(150),
    slug: z.string().trim().max(120).optional(),
    description: optionalText,
    level: z.string().trim().max(60).optional().nullable(),
    ...pdfFields,
    sortOrder: z.number().int().default(0),
  })
  .superRefine(rejectDualPdfSource);

const unitSchema = z
  .object({
    courseId: id,
    title: z.string().trim().min(2).max(150),
    description: optionalText,
    ...pdfFields,
    sortOrder: z.number().int().default(0),
  })
  .superRefine(rejectDualPdfSource);

const lessonSchema = z
  .object({
    unitId: id,
    title: z.string().trim().min(2).max(150),
    description: optionalText,
    videoUrl: optionalUrl,
    mediaFileId: fileRef,
    mediaTitle: z.string().trim().max(150).optional().nullable(),
    ...pdfFields,
    durationMinutes: z.number().int().min(0).max(1000).optional().nullable(),
    sortOrder: z.number().int().default(0),
    isPublished: z.boolean().default(true),
  })
  .superRefine((data, ctx) => {
    rejectDualPdfSource(data, ctx);
    rejectDualMediaSource(data, ctx);
    if (!data.videoUrl && !data.mediaFileId && !data.pdfUrl && !data.pdfFileId) {
      ctx.addIssue({
        code: 'custom',
        path: ['videoUrl'],
        message: 'أضف رابط فيديو أو ارفع ملف MP4/MP3 أو أضف ملف PDF للدرس',
      });
    }
  });

const examSchema = z
  .object({
    unitId: id.optional().nullable(),
    lessonId: id.optional().nullable(),
    title: z.string().trim().min(2).max(150),
    description: optionalText,
    passingScore: z.number().int().min(0).max(100).default(60),
    timeLimitMinutes: z.number().int().min(1).max(300).optional().nullable(),
    maxAttempts: z.number().int().min(1).optional().nullable(),
    isPublished: z.boolean().default(true),
  })
  .refine((data) => !!data.unitId || !!data.lessonId, {
    message: 'الاختبار يجب أن يرتبط بوحدة أو درس',
    path: ['unitId'],
  });

const productSchema = z
  .object({
    name: z.string().trim().min(2).max(150),
    description: optionalText,
    type: z.enum(['MONTHLY', 'TERM', 'UNIT', 'LESSON', 'EXAM_PACKAGE']),
    priceCents: z.number().int().min(100, 'السعر يجب أن يكون 1 جنيه على الأقل'),
    currency: z.string().trim().length(3).default('EGP'),
    durationDays: z.number().int().min(1).max(3650).optional().nullable(),
    subjectId: id.optional().nullable(),
    courseId: id.optional().nullable(),
    unitId: id.optional().nullable(),
    lessonId: id.optional().nullable(),
    examId: id.optional().nullable(),
    isActive: z.boolean().default(true),
  })
  .superRefine((data, ctx) => {
    const needs: Record<string, keyof typeof data> = {
      UNIT: 'unitId',
      LESSON: 'lessonId',
      EXAM_PACKAGE: 'examId',
    };
    const field = needs[data.type];
    if (field && !data[field]) {
      ctx.addIssue({ code: 'custom', path: [field], message: 'هذا النوع يحتاج إلى محتوى مرتبط' });
    }
  });

// ---------- Overview ----------
adminRouter.get(
  '/overview',
  asyncHandler(async (_req, res) => {
    const [students, pendingStudents, pendingPayments, subjects, courses, lessons, exams, approved, recentPayments] = await Promise.all([
      prisma.user.count({ where: { role: 'STUDENT' } }),
      prisma.user.count({ where: { role: 'STUDENT', status: 'PENDING' } }),
      prisma.paymentRequest.count({ where: { status: 'PENDING' } }),
      prisma.subject.count(),
      prisma.course.count(),
      prisma.lesson.count(),
      prisma.exam.count(),
      prisma.paymentRequest.aggregate({ where: { status: 'APPROVED' }, _sum: { amountCents: true } }),
      prisma.paymentRequest.findMany({
        where: { status: 'PENDING' },
        include: { user: { select: { name: true, email: true } }, product: { select: { name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
    ]);
    res.json({
      stats: {
        students,
        pendingStudents,
        pendingPayments,
        subjects,
        courses,
        lessons,
        exams,
        approvedRevenueCents: approved._sum.amountCents ?? 0,
      },
      recentPayments,
    });
  }),
);

// ---------- Students ----------
adminRouter.delete(
  '/students/:id',
  asyncHandler(async (req, res) => {
    const student = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!student || student.role !== 'STUDENT') throw notFound('الطالب غير موجود');

    // Everything the student owns (grants, payments, attempts, progress,
    // notifications) is removed by the cascade rules on the User relations.
    await prisma.user.delete({ where: { id: student.id } });
    securityEvent('student_deleted', req, {
      adminId: req.user!.id,
      studentId: student.id,
      email: student.email,
    });
    res.json({ ok: true });
  }),
);

adminRouter.get(
  '/students',
  asyncHandler(async (req, res) => {
    const status = z.enum(['PENDING', 'ACTIVE', 'REJECTED']).optional().parse(req.query.status);
    const students = await prisma.user.findMany({
      where: {
        role: 'STUDENT',
        ...(status ? { status: status as AccountStatus } : {}),
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        status: true,
        createdAt: true,
        _count: { select: { accessGrants: true, paymentRequests: true, examAttempts: true, lessonProgress: true } },
      },
    });
    res.json({ students });
  }),
);

adminRouter.get(
  '/students/:id',
  asyncHandler(async (req, res) => {
    const student = await prisma.user.findUnique({
      where: { id: req.params.id },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        status: true,
        createdAt: true,
        sessionDeviceId: true,
        accessGrants: { include: { product: true }, orderBy: { grantedAt: 'desc' } },
        paymentRequests: { include: { product: true }, orderBy: { createdAt: 'desc' } },
        examAttempts: { include: { exam: true }, orderBy: { submittedAt: 'desc' }, take: 10 },
        lessonProgress: { include: { lesson: { include: { unit: { include: { course: true } } } } } },
      },
    });
    if (!student || student.role !== 'STUDENT') throw notFound('الطالب غير موجود');
    const { sessionDeviceId, ...safeStudent } = student;
    res.json({ student: { ...safeStudent, deviceBound: Boolean(sessionDeviceId) } });
  }),
);

// Recovery path when a student loses their browser (new device, cleared
// cookies, expired device cookie): an admin can release the binding without
// changing the account status.
adminRouter.post(
  '/students/:id/unbind-device',
  asyncHandler(async (req, res) => {
    const student = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!student || student.role !== 'STUDENT') throw notFound('الطالب غير موجود');

    const updated = await prisma.user.update({
      where: { id: student.id },
      data: { sessionVersion: { increment: 1 }, sessionDeviceId: null },
      select: { id: true, name: true, email: true, status: true },
    });
    securityEvent('student_device_unbound', req, {
      adminId: req.user!.id,
      studentId: updated.id,
    });
    res.json({ student: updated, deviceBound: false });
  }),
);

adminRouter.patch(
  '/students/:id/status',
  asyncHandler(async (req, res) => {
    const { status } = z
      .object({ status: z.enum(['PENDING', 'ACTIVE', 'REJECTED']) })
      .parse(req.body);

    const student = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!student || student.role !== 'STUDENT') throw notFound('الطالب غير موجود');

    // Any status transition invalidates existing sessions. Without this, a
    // suspended student's old JWT becomes valid again after reactivation.
    const updated = await prisma.user.update({
      where: { id: student.id },
      data: {
        status,
        sessionVersion: { increment: 1 },
        sessionDeviceId: null,
      },
      select: { id: true, name: true, email: true, status: true },
    });
    securityEvent('student_status_changed', req, {
      adminId: req.user!.id,
      studentId: updated.id,
      fromStatus: student.status,
      toStatus: updated.status,
    });

    if (updated.status === 'ACTIVE' && student.status !== 'ACTIVE') {
      try {
        await prisma.notification.create({
          data: {
            userId: updated.id,
            type: 'SYSTEM',
            title: 'تم تفعيل حسابك',
            body: 'وافق الأدمن على حسابك. يمكنك تسجيل الدخول الآن والبدء في استخدام المنصة.',
            link: '/login',
          },
        });
      } catch (error) {
        console.error('account_approved_notification_failed', {
          userId: updated.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }

      // Best-effort: email failure must not fail the approval.
      void sendAccountApprovedEmail(updated.email, updated.name);
    }

    res.json({ student: updated });
  }),
);

// ---------- Content tree ----------
adminRouter.get(
  '/content',
  asyncHandler(async (_req, res) => {
    const subjects = await prisma.subject.findMany({
      orderBy: { sortOrder: 'asc' },
      include: {
        courses: {
          orderBy: { sortOrder: 'asc' },
          include: {
            units: {
              orderBy: { sortOrder: 'asc' },
              include: {
                lessons: { orderBy: { sortOrder: 'asc' }, include: { pdfFile: true, mediaFile: true } },
                pdfFile: true,
              },
            },
            pdfFile: true,
          },
        },
      },
    });
    res.json({ subjects });
  }),
);

async function assertFileExists(fileId: unknown) {
  if (!fileId) return;
  const file = await prisma.fileAsset.findUnique({ where: { id: String(fileId) } });
  if (!file) throw badRequest('الملف المرفوع غير موجود، أعد رفعه');
}

function normalizePdfSource(data: Record<string, unknown>) {
  if (data.pdfUrl && data.pdfFileId) throw badRequest('اختر رابط PDF أو ملف مرفوع، وليس الاثنين معاً');
  if (data.pdfUrl) data.pdfFileId = null;
  if (data.pdfFileId) data.pdfUrl = null;
}

function normalizeMediaSource(data: Record<string, unknown>) {
  if (data.videoUrl && data.mediaFileId) throw badRequest('اختر رابط فيديو أو ملف MP4/MP3 مرفوع، وليس الاثنين معاً');
  if (data.videoUrl) data.mediaFileId = null;
  if (data.mediaFileId) data.videoUrl = null;
}

function crud(path: string, model: 'subject' | 'course' | 'unit' | 'lesson', schema: z.ZodTypeAny, slug = false) {
  const delegate = prisma[model] as unknown as {
    findMany: (args?: unknown) => Promise<unknown[]>;
    findUnique: (args: unknown) => Promise<unknown | null>;
    create: (args: unknown) => Promise<unknown>;
    update: (args: unknown) => Promise<unknown>;
    delete: (args: unknown) => Promise<unknown>;
  };

  adminRouter.get(
    `/${path}`,
    asyncHandler(async (_req, res) => {
      res.json({ items: await delegate.findMany({ orderBy: { sortOrder: 'asc' } }) });
    }),
  );

  adminRouter.post(
    `/${path}`,
    asyncHandler(async (req, res) => {
      const data = schema.parse(req.body) as Record<string, unknown>;
      await assertFileExists(data.pdfFileId);
      await assertFileExists(data.mediaFileId);
      normalizePdfSource(data);
      normalizeMediaSource(data);
      if (slug && !data.slug) data.slug = slugify(String(data.name ?? data.title ?? 'item'));
      const item = (await delegate.create({ data })) as { id: string; title?: string };
      const title = String(item.title ?? '');
      const body = typeof data.description === 'string' ? data.description.slice(0, 300) : undefined;
      if (model === 'course') {
        await notifyStudentsSafe({ type: 'COURSE', title: `كورس جديد: ${title}`, body, link: '/app/catalog' });
      }
      if (model === 'lesson' && data.isPublished !== false) {
        await notifyStudentsSafe({ type: 'LESSON', title: `درس جديد: ${title}`, body, link: `/app/lesson/${item.id}` });
      }
      res.status(201).json({ item });
    }),
  );

  adminRouter.put(
    `/${path}/:id`,
    asyncHandler(async (req, res) => {
      const existing = await delegate.findUnique({ where: { id: req.params.id } });
      if (!existing) throw notFound('العنصر غير موجود');
      const data = schema.parse(req.body) as Record<string, unknown>;
      await assertFileExists(data.pdfFileId);
      await assertFileExists(data.mediaFileId);
      normalizePdfSource(data);
      normalizeMediaSource(data);
      if (slug && !data.slug) data.slug = (existing as { slug: string }).slug;
      res.json({ item: await delegate.update({ where: { id: req.params.id }, data }) });
    }),
  );

  adminRouter.delete(
    `/${path}/:id`,
    asyncHandler(async (req, res) => {
      const existing = await delegate.findUnique({ where: { id: req.params.id } });
      if (!existing) throw notFound('العنصر غير موجود');
      await delegate.delete({ where: { id: req.params.id } });
      res.json({ ok: true });
    }),
  );
}

crud('subjects', 'subject', subjectSchema, true);
crud('courses', 'course', courseSchema, true);
crud('units', 'unit', unitSchema);
crud('lessons', 'lesson', lessonSchema);

// ---------- Exams & questions ----------
adminRouter.get(
  '/exams',
  asyncHandler(async (_req, res) => {
    const exams = await prisma.exam.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        unit: { include: { course: true } },
        lesson: true,
        _count: { select: { questions: true, attempts: true } },
      },
    });
    res.json({ exams });
  }),
);

adminRouter.get(
  '/exams/:id',
  asyncHandler(async (req, res) => {
    const exam = await prisma.exam.findUnique({
      where: { id: req.params.id },
      include: {
        unit: { include: { course: true } },
        lesson: true,
        questions: {
          orderBy: { sortOrder: 'asc' },
          include: { options: { orderBy: { sortOrder: 'asc' } } },
        },
      },
    });
    if (!exam) throw notFound('الاختبار غير موجود');
    res.json({ exam });
  }),
);

adminRouter.post(
  '/exams',
  asyncHandler(async (req, res) => {
    const exam = await prisma.exam.create({ data: examSchema.parse(req.body) });
    if (exam.isPublished) {
      await notifyStudentsSafe({
        type: 'EXAM',
        title: `اختبار جديد: ${exam.title}`,
        body: exam.description ?? undefined,
        link: `/app/exam/${exam.id}`,
      });
    }
    res.status(201).json({ exam });
  }),
);

adminRouter.put(
  '/exams/:id',
  asyncHandler(async (req, res) => {
    const existing = await prisma.exam.findUnique({ where: { id: req.params.id } });
    if (!existing) throw notFound('الاختبار غير موجود');
    const exam = await prisma.exam.update({ where: { id: req.params.id }, data: examSchema.parse(req.body) });
    if (!existing.isPublished && exam.isPublished) {
      await notifyStudentsSafe({
        type: 'EXAM',
        title: `اختبار جديد: ${exam.title}`,
        body: exam.description ?? undefined,
        link: `/app/exam/${exam.id}`,
      });
    }
    res.json({ exam });
  }),
);

adminRouter.delete(
  '/exams/:id',
  asyncHandler(async (req, res) => {
    await prisma.exam.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  }),
);

// ---------- Exam question import ----------
adminRouter.get(
  '/exams/:id/questions/import/template',
  asyncHandler(async (req, res) => {
    const type = requestedImportType(req);
    res.set('Content-Type', 'text/plain; charset=utf-8').send(buildImportTemplate(type));
  }),
);

adminRouter.post(
  '/exams/:id/questions/import/preview',
  asyncHandler(async (req, res) => {
    const type = requestedImportType(req);
    const exam = await prisma.exam.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!exam) throw notFound('الاختبار غير موجود');

    const text = await extractDocumentText(requestedFileName(req), req.body as Buffer);
    const preview: ExamImportPreview = parseExamImportText(text, type);
    res.json(preview);
  }),
);

adminRouter.post(
  '/exams/:id/questions/import/commit',
  asyncHandler(async (req, res) => {
    const { questions } = z
      .object({ questions: z.array(questionImportRowSchema).min(1).max(200) })
      .parse(req.body);

    const exam = await prisma.exam.findUnique({
      where: { id: req.params.id },
      select: { id: true, questions: { select: { sortOrder: true } } },
    });
    if (!exam) throw notFound('الاختبار غير موجود');

    const maxSortOrder = exam.questions.reduce((max, question) => Math.max(max, question.sortOrder), -1);
    const base = maxSortOrder + 1;

    const created = await prisma.$transaction(async (tx) => {
      const rows: Array<Question & { options: AnswerOption[] }> = [];
      for (const [index, row] of questions.entries()) {
        rows.push(
          await tx.question.create({
            data: importQuestionData(row, exam.id, base + index),
            include: { options: { orderBy: { sortOrder: 'asc' } } },
          }),
        );
      }
      return rows;
    });

    res.status(201).json({ questions: created });
  }),
);

// ---------- Exam question import: AI answer key ----------
const OPTION_LABELS = ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح', 'ط', 'ي'];

function labelsFor(count: number) {
  return Array.from({ length: count }, (_, index) => OPTION_LABELS[index] ?? String.fromCharCode(65 + index));
}

function normalizeTrueFalseOption(value: string) {
  const text = value.trim();
  if (/^(صح|صحيح|true)$/i.test(text)) return 'صح';
  if (/^(خطأ|خطا|false)$/i.test(text)) return 'خطأ';
  return null;
}

const solveRowSchema = z.object({
  row: z.number().int().min(0).max(10000).optional(),
  type: questionTypes,
  prompt: z.string().trim().min(3).max(1000),
  explanation: z.string().trim().max(2000).optional().nullable(),
  expectedAnswer: z.string().trim().max(300).optional().nullable(),
  points: z.number().int().min(1).max(20).default(1),
  sortOrder: z.number().int().default(0),
  options: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(300),
        isCorrect: z.boolean().default(false),
        sortOrder: z.number().int().default(0),
      }),
    )
    .max(50)
    .default([]),
});

type SolveRow = z.infer<typeof solveRowSchema>;

function needsAnswer(row: SolveRow) {
  if (row.type === 'SHORT_ANSWER') return !row.expectedAnswer;
  return !row.options.some((option) => option.isCorrect);
}

function applySuggestion(row: SolveRow, suggestion: SolverSuggestion) {
  if (row.type === 'SHORT_ANSWER') {
    row.expectedAnswer = suggestion.answer.slice(0, 300);
    return true;
  }
  if (row.type === 'TRUE_FALSE') {
    const target = normalizeTrueFalseOption(suggestion.answer);
    if (!target) return false;
    row.options = row.options.map((option) => ({
      ...option,
      isCorrect: normalizeTrueFalseOption(option.text) === target,
    }));
    return row.options.some((option) => option.isCorrect);
  }
  const labels = labelsFor(row.options.length);
  const wanted = new Set(
    suggestion.answer
      .split(/[,،]/)
      .map((part) => part.trim())
      .filter(Boolean),
  );
  row.options = row.options.map((option, index) => ({
    ...option,
    isCorrect: wanted.has(labels[index]),
  }));
  return row.options.some((option) => option.isCorrect);
}

adminRouter.get(
  '/ai/status',
  asyncHandler(async (_req, res) => {
    res.json(aiStatus());
  }),
);

adminRouter.post(
  '/exams/:id/questions/import/solve',
  asyncHandler(async (req, res) => {
    const { questions, mode } = z
      .object({
        questions: z.array(solveRowSchema).min(1).max(200),
        mode: z.enum(['missing', 'all']).default('missing'),
      })
      .parse(req.body);

    const exam = await prisma.exam.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!exam) throw notFound('الاختبار غير موجود');

    const rows: SolveRow[] = questions.map((question) => ({
      ...question,
      options: question.options.map((option) => ({ ...option })),
    }));

    const targets = rows
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => (mode === 'all' ? true : needsAnswer(row)));

    if (targets.length === 0) {
      res.json({ questions: rows, solved: 0, unresolved: [], ai: aiStatus() });
      return;
    }

    const payload = targets.map(({ row }) => ({
      type: row.type,
      prompt: row.prompt,
      points: row.points,
      options:
        row.type === 'TRUE_FALSE'
          ? [
              { label: 'صح', text: 'صح' },
              { label: 'خطأ', text: 'خطأ' },
            ]
          : row.options.map((option, index) => ({
              label: labelsFor(row.options.length)[index],
              text: option.text,
            })),
    }));

    const suggestions = await solveQuestions(payload);
    const solvedIndexes = new Set<number>();

    for (const suggestion of suggestions) {
      const target = targets[suggestion.index - 1];
      if (!target) continue;
      if (!applySuggestion(target.row, suggestion)) continue;
      solvedIndexes.add(target.index);
      if (!target.row.explanation && suggestion.explanation) {
        target.row.explanation = suggestion.explanation.slice(0, 2000);
      }
    }

    const unresolved = targets
      .filter(({ index }) => !solvedIndexes.has(index))
      .map(({ row }) => row.row ?? 0);

    res.json({ questions: rows, solved: solvedIndexes.size, unresolved, ai: aiStatus() });
  }),
);

adminRouter.post(
  '/questions',
  asyncHandler(async (req, res) => {
    // SHORT_ANSWER has no options: drop any stale blank options the client may
    // still send instead of failing validation on them.
    const body = (req.body ?? {}) as Record<string, unknown>;
    const data = questionSchema.parse({ ...body, options: body.type === 'SHORT_ANSWER' ? [] : body.options });
    const question = await prisma.question.create({
      data: {
        examId: data.examId,
        type: data.type,
        prompt: data.prompt,
        explanation: data.explanation,
        expectedAnswer: data.expectedAnswer,
        points: data.points,
        sortOrder: data.sortOrder,
        options: { create: data.options.map((o, index) => ({ ...o, sortOrder: o.sortOrder || index })) },
      },
      include: { options: true },
    });
    res.status(201).json({ question });
  }),
);

adminRouter.put(
  '/questions/:id',
  asyncHandler(async (req, res) => {
    const existing = await prisma.question.findUnique({
      where: { id: req.params.id },
      include: { options: { orderBy: { sortOrder: 'asc' } } },
    });
    if (!existing) throw notFound('السؤال غير موجود');
    const merged = {
      examId: existing.examId,
      type: existing.type,
      prompt: existing.prompt,
      explanation: existing.explanation,
      expectedAnswer: existing.expectedAnswer,
      points: existing.points,
      sortOrder: existing.sortOrder,
      options: existing.options.map((o) => ({ text: o.text, isCorrect: o.isCorrect, sortOrder: o.sortOrder })),
      ...(req.body as Record<string, unknown>),
    };
    const data = questionSchema.parse({ ...merged, options: merged.type === 'SHORT_ANSWER' ? [] : merged.options });
    const question = await prisma.$transaction(async (tx) => {
      await tx.answerOption.deleteMany({ where: { questionId: existing.id } });
      return tx.question.update({
        where: { id: existing.id },
        data: {
          examId: data.examId,
          type: data.type,
          prompt: data.prompt,
          explanation: data.explanation,
          expectedAnswer: data.expectedAnswer,
          points: data.points,
          sortOrder: data.sortOrder,
          options: { create: data.options.map((o, index) => ({ ...o, sortOrder: o.sortOrder || index })) },
        },
        include: { options: true },
      });
    });
    res.json({ question });
  }),
);

adminRouter.delete(
  '/questions/:id',
  asyncHandler(async (req, res) => {
    // Existence check first: deleting a missing id must be a clean 404, not an
    // unhandled Prisma P2025 that surfaces as a 500 (FIND-API-001).
    const existing = await prisma.question.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!existing) throw notFound('السؤال غير موجود');
    try {
      await prisma.question.delete({ where: { id: req.params.id } });
    } catch (error) {
      // Lost a race with a concurrent delete between the check and the delete.
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2025') {
        throw notFound('السؤال غير موجود');
      }
      throw error;
    }
    res.json({ ok: true });
  }),
);

adminRouter.get(
  '/attempts',
  asyncHandler(async (_req, res) => {
    const attempts = await prisma.examAttempt.findMany({
      orderBy: { submittedAt: 'desc' },
      include: {
        user: { select: { id: true, name: true, email: true } },
        exam: { select: { id: true, title: true } },
      },
      take: 200,
    });
    res.json({ attempts });
  }),
);

// ---------- Products ----------
adminRouter.get(
  '/products',
  asyncHandler(async (_req, res) => {
    const products = await prisma.product.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        subject: { select: { name: true } },
        course: { select: { title: true } },
        unit: { select: { title: true } },
        lesson: { select: { title: true } },
        exam: { select: { title: true } },
      },
    });
    res.json({ products });
  }),
);

adminRouter.post(
  '/products',
  asyncHandler(async (req, res) => {
    const product = await prisma.product.create({ data: productSchema.parse(req.body) });
    res.status(201).json({ product });
  }),
);

adminRouter.put(
  '/products/:id',
  asyncHandler(async (req, res) => {
    const existing = await prisma.product.findUnique({ where: { id: req.params.id } });
    if (!existing) throw notFound('الباقة غير موجودة');
    const product = await prisma.product.update({ where: { id: req.params.id }, data: productSchema.parse(req.body) });
    res.json({ product });
  }),
);

adminRouter.delete(
  '/products/:id',
  asyncHandler(async (req, res) => {
    const count = await prisma.paymentRequest.count({ where: { productId: req.params.id } });
    if (count > 0) {
      const product = await prisma.product.update({
        where: { id: req.params.id },
        data: { isActive: false },
      });
      return res.json({ product, archived: true });
    }
    await prisma.product.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  }),
);

// ---------- Discounts (promo codes) ----------
const discountSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2, 'كود الخصم قصير جدًا')
      .max(30)
      .regex(/^[A-Za-z0-9_-]+$/, 'الكود بالحروف الإنجليزية والأرقام فقط')
      .transform((value) => value.toUpperCase()),
    percent: z.number().int().min(1).max(90),
    description: optionalText,
    isActive: z.boolean().default(true),
    startsAt: z.coerce.date().optional().nullable(),
    expiresAt: z.coerce.date().optional().nullable(),
    maxUses: z.number().int().min(1).max(100000).optional().nullable(),
  })
  .refine((data) => !data.startsAt || !data.expiresAt || data.expiresAt > data.startsAt, {
    message: 'تاريخ الانتهاء يجب أن يكون بعد تاريخ البداية',
    path: ['expiresAt'],
  });

adminRouter.get(
  '/discounts',
  asyncHandler(async (_req, res) => {
    const discounts = await prisma.discount.findMany({
      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
      include: { _count: { select: { payments: true } } },
    });
    res.json({ discounts });
  }),
);

adminRouter.post(
  '/discounts',
  asyncHandler(async (req, res) => {
    const data = discountSchema.parse(req.body);
    const existing = await prisma.discount.findUnique({ where: { code: data.code } });
    if (existing) throw badRequest('هذا الكود مستخدم بالفعل؛ اختر كودًا آخر');
    const discount = await prisma.discount.create({ data });
    res.status(201).json({ discount });
  }),
);

adminRouter.put(
  '/discounts/:id',
  asyncHandler(async (req, res) => {
    const existing = await prisma.discount.findUnique({ where: { id: req.params.id } });
    if (!existing) throw notFound('الخصم غير موجود');
    const data = discountSchema.parse(req.body);
    const clash = await prisma.discount.findUnique({ where: { code: data.code } });
    if (clash && clash.id !== existing.id) throw badRequest('هذا الكود مستخدم بالفعل؛ اختر كودًا آخر');
    const discount = await prisma.discount.update({ where: { id: existing.id }, data });
    res.json({ discount });
  }),
);

adminRouter.delete(
  '/discounts/:id',
  asyncHandler(async (req, res) => {
    const existing = await prisma.discount.findUnique({ where: { id: req.params.id } });
    if (!existing) throw notFound('الخصم غير موجود');
    await prisma.discount.delete({ where: { id: existing.id } });
    res.json({ ok: true });
  }),
);

// ---------- Payment review ----------
adminRouter.get(
  '/payments',
  asyncHandler(async (req, res) => {
    const status = z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional().parse(req.query.status);
    const payments = await prisma.paymentRequest.findMany({
      where: status ? { status } : undefined,
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
        product: true,
        reviewedBy: { select: { name: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ payments });
  }),
);

adminRouter.get(
  '/payments/:id',
  asyncHandler(async (req, res) => {
    const payment = await prisma.paymentRequest.findUnique({
      where: { id: req.params.id },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true, role: true, status: true, createdAt: true } },
        product: true,
        reviewedBy: { select: { name: true } },
      },
    });
    if (!payment) throw notFound('الطلب غير موجود');
    res.json({ payment });
  }),
);

adminRouter.patch(
  '/payments/:id',
  asyncHandler(async (req, res) => {
    const { status, adminNote } = z
      .object({
        status: z.enum(['APPROVED', 'REJECTED']),
        adminNote: z.string().trim().max(500).optional().nullable(),
      })
      .parse(req.body);

    const payment = await prisma.paymentRequest.findUnique({
      where: { id: req.params.id },
      include: { product: true },
    });
    if (!payment) throw notFound('الطلب غير موجود');
    if (payment.status !== 'PENDING') throw conflict('تمت مراجعة هذا الطلب بالفعل');

    const updated = await prisma.$transaction(async (tx) => {
      // Claim the request atomically: two concurrent reviews cannot both grant access.
      const claim = await tx.paymentRequest.updateMany({
        where: { id: payment.id, status: 'PENDING' },
        data: {
          status,
          adminNote,
          reviewedAt: new Date(),
          reviewedById: req.user!.id,
        },
      });
      if (claim.count !== 1) throw conflict('تمت مراجعة هذا الطلب بالفعل');
      const reviewed = await tx.paymentRequest.findUniqueOrThrow({ where: { id: payment.id } });

      if (status === 'APPROVED') {
        const existing = await tx.accessGrant.findUnique({
          where: { userId_productId: { userId: payment.userId, productId: payment.productId } },
        });
        await tx.accessGrant.upsert({
          where: { userId_productId: { userId: payment.userId, productId: payment.productId } },
          create: {
            userId: payment.userId,
            productId: payment.productId,
            paymentRequestId: payment.id,
            expiresAt: grantExpiry(payment.product),
          },
          update: {
            paymentRequestId: payment.id,
            expiresAt: existing?.expiresAt === null ? null : grantExpiry(payment.product),
          },
        });
      } else if (payment.discountId) {
        // The promo slot was claimed when the request was created; give it back
        // on rejection so a rejected request does not burn limited capacity
        // (SEC10-03). The claim above guarantees this runs at most once per
        // payment, and the guard stops the counter going negative.
        await tx.discount.updateMany({
          where: { id: payment.discountId, usedCount: { gt: 0 } },
          data: { usedCount: { decrement: 1 } },
        });
      }

      return reviewed;
    });
    securityEvent('payment_reviewed', req, {
      adminId: req.user!.id,
      paymentId: payment.id,
      productId: payment.productId,
      decision: status,
      amountCents: payment.amountCents,
    });

    // Notify the student about the purchase decision.
    try {
      const approved = status === 'APPROVED';
      const title = approved ? 'تم اعتماد عملية الشراء ✅' : 'تم رفض عملية الشراء';
      const productName = payment.product?.name ?? 'المنتج';
      const body = approved
        ? `تم اعتماد شراء "${productName}" وأصبح الوصول مفعّلًا.`
        : `تم رفض طلب شراء "${productName}".${adminNote ? ` السبب: ${adminNote}` : ''}`;
      await prisma.notification.create({
        data: {
          userId: payment.userId,
          type: 'SYSTEM',
          title,
          body,
          link: '/app/purchases',
        },
      });
    } catch (notifyErr) {
      console.error('payment_review_notification_failed', { paymentId: payment.id, error: notifyErr });
    }

    res.json({ payment: updated, granted: status === 'APPROVED' });
  }),
);

// ---------- Progress report ----------
adminRouter.get(
  '/progress',
  asyncHandler(async (_req, res) => {
    const students = await prisma.user.findMany({
      where: { role: 'STUDENT' },
      orderBy: { createdAt: 'desc' },
      select: { id: true, name: true, email: true },
    });
    const courses = await prisma.course.findMany({
      include: {
        subject: true,
        units: {
          include: {
            exams: { select: { id: true } },
            lessons: {
              where: { isPublished: true },
              select: { id: true, exams: { select: { id: true } } },
            },
          },
        },
      },
      orderBy: { sortOrder: 'asc' },
    });
    const progress = await prisma.lessonProgress.findMany({
      select: { userId: true, lessonId: true, completedAt: true },
    });
    const attempts = await prisma.examAttempt.findMany({
      select: { userId: true, score: true, maxScore: true, examId: true },
    });

    // An exam belongs to a course through its unit or through a lesson in that
    // unit. Precompute the mapping once so each row only averages its own exams.
    const examIdsByCourse = new Map(
      courses.map((course) => {
        const examIds = new Set<string>();
        for (const unit of course.units) {
          for (const exam of unit.exams) examIds.add(exam.id);
          for (const lesson of unit.lessons) {
            for (const exam of lesson.exams) examIds.add(exam.id);
          }
        }
        return [course.id, examIds] as const;
      }),
    );
    const progressByUser = new Map<string, typeof progress>();
    for (const entry of progress) {
      const list = progressByUser.get(entry.userId);
      if (list) list.push(entry);
      else progressByUser.set(entry.userId, [entry]);
    }
    const attemptsByUser = new Map<string, typeof attempts>();
    for (const entry of attempts) {
      const list = attemptsByUser.get(entry.userId);
      if (list) list.push(entry);
      else attemptsByUser.set(entry.userId, [entry]);
    }

    const rows = students.flatMap((student) =>
      courses.map((course) => {
        const ids = course.units.flatMap((u) => u.lessons.map((l) => l.id));
        const done = (progressByUser.get(student.id) ?? []).filter(
          (p) => ids.includes(p.lessonId),
        );
        const courseExamIds = examIdsByCourse.get(course.id)!;
        const courseAttempts = (attemptsByUser.get(student.id) ?? []).filter((a) =>
          courseExamIds.has(a.examId),
        );
        const totalScore = courseAttempts.reduce((sum, a) => sum + (a.maxScore ? (a.score / a.maxScore) * 100 : 0), 0);
        return {
          studentId: student.id,
          studentName: student.name,
          studentEmail: student.email,
          courseId: course.id,
          courseTitle: course.title,
          subject: course.subject.name,
          completed: done.length,
          total: ids.length,
          percent: ids.length ? Math.round((done.length / ids.length) * 100) : 0,
          lastActivity: done.length ? done.map((d) => d.completedAt).sort().at(-1) : null,
          averageExamPercent: courseAttempts.length ? Math.round(totalScore / courseAttempts.length) : null,
        };
      }),
    );

    res.json({ rows, courses: courses.map((c) => ({ id: c.id, title: c.title })) });
  }),
);
