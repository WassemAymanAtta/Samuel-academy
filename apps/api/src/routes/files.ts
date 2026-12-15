import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  AppError,
  asyncHandler,
  badRequest,
  forbidden,
  notFound,
  unauthorized,
} from '../lib/errors';
import { deviceIdFrom, requireAuth } from '../lib/auth';
import { FILE_TOKEN_QUERY, signFileToken, verifyFileToken } from '../lib/fileToken';
import { prisma } from '../lib/prisma';
import { config } from '../lib/config';
import { activeGrants, subscriptionAllows } from '../services/access';
import { getStorage, sliceReadable } from '../lib/storage';
import { parseRange } from '../lib/httpRange';

export const fileRouter = Router();

/** Media tags cannot send headers; a short-lived file-scoped token is accepted here only. */
async function fileAuth(req: Request, res: Response, next: NextFunction) {
  const raw = req.query[FILE_TOKEN_QUERY];
  if (typeof raw !== 'string') return requireAuth(req, res, next);

  try {
    const payload = verifyFileToken(raw);
    if (!payload || payload.fid !== req.params.id) throw unauthorized('رابط الملف غير صالح أو منتهي');
    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || user.status !== 'ACTIVE') throw unauthorized('رابط الملف غير صالح أو منتهي');
    if (user.sessionVersion !== payload.sv || user.sessionDeviceId !== payload.did) {
      throw unauthorized('رابط الملف غير صالح أو منتهي');
    }
    if (
      config.sessionBindingEnabled &&
      deviceIdFrom(req) !== (user.sessionDeviceId ?? undefined)
    ) {
      throw unauthorized('رابط الملف غير صالح أو منتهي');
    }
    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
}

fileRouter.get(
  '/:id/token',
  requireAuth,
  asyncHandler(async (req, res) => {
    const file = await prisma.fileAsset.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!file) throw notFound('الملف غير موجود');
    // Defense in depth: do not sign a token for a file the caller cannot read.
    await authorizeFile(req, file.id);
    const token = signFileToken(file.id, req.user!);
    res.json({
      token,
      url: `${BASE_FILE_PATH}${encodeURIComponent(file.id)}?${FILE_TOKEN_QUERY}=${encodeURIComponent(token)}`,
      expiresInSeconds: 600,
    });
  }),
);

const BASE_FILE_PATH = '/api/files/';

async function authorizeFile(req: Request, fileId: string) {
  const user = req.user!;
  if (user.role === 'ADMIN') return;

  const file = await prisma.fileAsset.findUnique({
    where: { id: fileId },
    include: {
      pdfLessons: { select: { id: true, isPublished: true } },
      mediaLessons: { select: { id: true, isPublished: true } },
      units: { include: { course: { select: { id: true, subjectId: true } } } },
      courses: { select: { id: true, subjectId: true } },
    },
  });
  if (!file) throw notFound('الملف غير موجود');

  const grants = await activeGrants(user.id);
  const subscribed = (courseId: string, subjectId: string) =>
    subscriptionAllows(grants, { courseId, subjectId });

  // Course-level files require a real subscription, not a lesson/unit purchase
  // that merely belongs to that course.
  const courseAllowed = file.courses.some((course) => subscribed(course.id, course.subjectId));
  const unitAllowed = file.units.some(
    (unit) =>
      subscribed(unit.course.id, unit.course.subjectId) ||
      grants.some((grant) => grant.product.type === 'UNIT' && grant.product.unitId === unit.id),
  );
  // Unpublished lessons never release their files to students, even with a grant.
  const publishedLessonIds = [...file.pdfLessons, ...file.mediaLessons]
    .filter((lesson) => lesson.isPublished)
    .map((lesson) => lesson.id);

  // Use the same rule as lesson pages for subscription, unit and lesson grants.
  const mapLessons = new Set<string>();
  for (const lessonId of publishedLessonIds) {
    const lesson = await prisma.lesson.findUnique({
      where: { id: lessonId },
      include: { unit: { include: { course: true } } },
    });
    if (!lesson) continue;
    if (
      subscribed(lesson.unit.courseId, lesson.unit.course.subjectId) ||
      grants.some((grant) => grant.product.type === 'UNIT' && grant.product.unitId === lesson.unitId) ||
      grants.some((grant) => grant.product.type === 'LESSON' && grant.product.lessonId === lesson.id)
    ) {
      mapLessons.add(lesson.id);
    }
  }

  if (!courseAllowed && !unitAllowed && mapLessons.size === 0) {
    throw forbidden('لا تملك صلاحية الوصول إلى هذا الملف');
  }
}

fileRouter.get(
  '/:id',
  fileAuth,
  asyncHandler(async (req, res) => {
    const file = await prisma.fileAsset.findUnique({
      where: { id: req.params.id },
      include: {
        pdfLessons: { select: { id: true, isPublished: true } },
        mediaLessons: { select: { id: true, isPublished: true } },
      },
    });
    if (!file) throw notFound('الملف غير موجود');

    await authorizeFile(req, file.id);

    const storage = getStorage();
    const info = await storage.head(file.storedName);
    if (!info) throw notFound('File not found on storage.');

    const mimeType = file.mimeType === 'audio/mpeg' || file.mimeType === 'video/mp4' ? file.mimeType : 'application/pdf';
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.originalName)}`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Referrer-Policy', 'no-referrer');

    // Browsers request byte ranges when seeking inside an MP4/MP3.
    const parsedRange = parseRange(req.header('range'), info.size);
    if (parsedRange.kind === 'invalid') throw badRequest('Invalid range header');
    if (parsedRange.kind === 'unsatisfiable') {
      res.setHeader('Content-Range', `bytes */${info.size}`);
      throw new AppError(416, 'Range not satisfiable', 'RANGE_NOT_SATISFIABLE');
    }
    if (parsedRange.kind === 'range') {
      const { start, end } = parsedRange;
      const read = await storage.get(file.storedName);
      if (!read) throw notFound('File not found on storage.');
      res.setHeader('Content-Range', `bytes ${start}-${end}/${info.size}`);
      res.setHeader('Content-Length', String(end - start + 1));
      res.status(206);
      sliceReadable(read.stream, start, end).pipe(res);
      return;
    }

    const read = await storage.get(file.storedName);
    if (!read) throw notFound('File not found on storage.');
    res.setHeader('Content-Length', String(info.size));
    read.stream.pipe(res);
  }),
);
