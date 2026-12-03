import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/errors';
import { requireAuth } from '../lib/auth';
import { prisma } from '../lib/prisma';

export const notificationRouter = Router();
notificationRouter.use(requireAuth);

notificationRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const [items, unread] = await Promise.all([
      prisma.notification.findMany({
        where: { userId: user.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 30,
        select: { id: true, type: true, title: true, body: true, link: true, readAt: true, createdAt: true },
      }),
      prisma.notification.count({ where: { userId: user.id, readAt: null } }),
    ]);

    res.json({ items, unread });
  }),
);

notificationRouter.post(
  '/read',
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const { id } = z.object({ id: z.string().max(100).optional() }).parse(req.body ?? {});

    await prisma.notification.updateMany({
      where: { userId: user.id, readAt: null, ...(id ? { id } : {}) },
      data: { readAt: new Date() },
    });
    const unread = await prisma.notification.count({ where: { userId: user.id, readAt: null } });
    res.json({ ok: true, unread });
  }),
);
