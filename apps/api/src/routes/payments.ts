import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, badRequest, notFound } from '../lib/errors';
import { requireAuth, requireStudent } from '../lib/auth';
import { prisma } from '../lib/prisma';
import { config } from '../lib/config';

export const paymentRouter = Router();

const productInclude = {
  subject: { select: { id: true, name: true } },
  course: { select: { id: true, title: true } },
  unit: { select: { id: true, title: true } },
  lesson: { select: { id: true, title: true } },
  exam: { select: { id: true, title: true } },
} as const;

paymentRouter.get(
  '/products',
  requireAuth,
  asyncHandler(async (req, res) => {
    const type = z.enum(['MONTHLY', 'TERM', 'UNIT', 'LESSON', 'EXAM_PACKAGE']).optional().parse(req.query.type);
    const products = await prisma.product.findMany({
      where: {
        isActive: true,
        ...(type ? { type } : {}),
      },
      include: productInclude,
      orderBy: [{ type: 'asc' }, { priceCents: 'asc' }],
    });
    res.json({ products });
  }),
);

/** A promo code is usable when it is active, inside its window and under its cap. */
async function findUsableDiscount(rawCode: string) {
  const code = rawCode.trim().toUpperCase();
  const discount = await prisma.discount.findUnique({ where: { code } });
  if (!discount || !discount.isActive) throw badRequest('كود الخصم غير صحيح أو غير مفعّل');
  const now = new Date();
  if (discount.startsAt && discount.startsAt > now) throw badRequest('كود الخصم لم يبدأ بعد');
  if (discount.expiresAt && discount.expiresAt <= now) throw badRequest('انتهت صلاحية كود الخصم');
  if (discount.maxUses !== null && discount.usedCount >= discount.maxUses) {
    throw badRequest('تم استهلاك كل مرات استخدام هذا الكود');
  }
  return discount;
}

function discountedTotal(priceCents: number, percent: number) {
  const discountCents = Math.round((priceCents * percent) / 100);
  return { discountCents, totalCents: Math.max(0, priceCents - discountCents) };
}

paymentRouter.post(
  '/discounts/validate',
  requireAuth,
  requireStudent,
  asyncHandler(async (req, res) => {
    const { code, productId } = z
      .object({ code: z.string().trim().min(2).max(30), productId: z.string().min(1) })
      .parse(req.body);
    const product = await prisma.product.findUnique({ where: { id: productId } });
    if (!product || !product.isActive) throw notFound('هذه الباقة غير متاحة حالياً');
    const discount = await findUsableDiscount(code);
    const { discountCents, totalCents } = discountedTotal(product.priceCents, discount.percent);
    res.json({
      discount: {
        code: discount.code,
        percent: discount.percent,
        discountCents,
        totalCents,
        originalCents: product.priceCents,
      },
    });
  }),
);

paymentRouter.post(
  '/payments',
  requireAuth,
  requireStudent,
  asyncHandler(async (req, res) => {
    const data = z
      .object({
        productId: z.string().min(1),
        method: z.enum(['INSTAPAY', 'EWALLET']),
        reference: z.string().trim().min(3, 'رقم العملية قصير جداً').max(100),
        note: z.string().trim().max(500).optional().nullable(),
        discountCode: z.string().trim().max(30).optional().nullable(),
      })
      .parse(req.body);

    const product = await prisma.product.findUnique({ where: { id: data.productId } });
    if (!product || !product.isActive) throw notFound('هذه الباقة غير متاحة حالياً');

    // Check across all users, not only the current one. A global unique index
    // is proposed separately to close the race window without an unsafe migration.
    const duplicate = await prisma.paymentRequest.findFirst({
      where: {
        reference: data.reference,
        OR: [{ userId: req.user!.id, status: 'PENDING' }, { userId: { not: req.user!.id } }],
      },
    });
    if (duplicate) throw badRequest('رقم العملية مستخدم بالفعل في طلب آخر');

    const discount = data.discountCode ? await findUsableDiscount(data.discountCode) : null;
    const { discountCents, totalCents } = discount
      ? discountedTotal(product.priceCents, discount.percent)
      : { discountCents: 0, totalCents: product.priceCents };

    let payment;
    try {
      payment = await prisma.$transaction(async (tx) => {
        if (discount) {
          // Count the use only if a slot is still free; maxUses is optional.
          const claimed = await tx.discount.updateMany({
            where: {
              id: discount.id,
              ...(discount.maxUses === null ? {} : { usedCount: { lt: discount.maxUses } }),
            },
            data: { usedCount: { increment: 1 } },
          });
          if (claimed.count === 0) throw badRequest('تم استهلاك كل مرات استخدام هذا الكود');
        }
        return tx.paymentRequest.create({
          data: {
            userId: req.user!.id,
            productId: product.id,
            amountCents: totalCents,
            method: data.method,
            reference: data.reference,
            note: data.note,
            discountId: discount?.id,
            discountCode: discount?.code,
            discountCents,
          },
          include: { product: true },
        });
      });
    } catch (error) {
      // The DB unique index closes the race between two simultaneous submissions.
      if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
        throw badRequest('رقم العملية مستخدم بالفعل في طلب آخر');
      }
      throw error;
    }

    res.status(201).json({
      payment,
      instructions: {
        demoMode: config.demoMode,
        instapay: config.paymentDetails.instapay,
        ewallet: config.paymentDetails.ewallet,
        message: 'يتم مراجعة الطلب يدوياً من الإدارة. لا يتم التحقق من تحويلات InstaPay تلقائياً.',
      },
    });
  }),
);

paymentRouter.get(
  '/me/payments',
  requireAuth,
  asyncHandler(async (req, res) => {
    const payments = await prisma.paymentRequest.findMany({
      where: { userId: req.user!.id },
      include: { product: { include: productInclude }, accessGrant: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ payments });
  }),
);
