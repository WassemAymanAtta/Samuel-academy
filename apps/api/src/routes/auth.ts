import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { asyncHandler, badRequest, forbidden, unauthorized } from '../lib/errors';
import { accountStatusError, deviceIdFrom, setAuthCookie, signToken, requireAuth } from '../lib/auth';
import { prisma } from '../lib/prisma';
import { config } from '../lib/config';
import { isPublishedDemoCredential } from '../lib/demoCredentials';
import { ipHash, securityEvent } from '../lib/logging';
import { recordFailedLogin } from '../lib/rateLimit';
import { verifyGoogleCredential } from '../lib/googleAuth';
import type { User } from '@prisma/client';

export const authRouter = Router();

const registerSchema = z
  .object({
    name: z.string().trim().min(2, 'الاسم قصير جداً').max(80),
    email: z.string().trim().toLowerCase().email('بريد إلكتروني غير صالح'),
    password: z.string().min(12, 'كلمة المرور يجب أن تكون 12 حرفاً على الأقل').max(100),
    phone: z.string().trim().max(30).optional().nullable(),
  })
  .superRefine((data, ctx) => {
    const local = data.email.split('@')[0] ?? '';
    if (local.length > 2 && data.password.toLowerCase().includes(local.toLowerCase())) {
      ctx.addIssue({ code: 'custom', path: ['password'], message: 'كلمة المرور يجب ألا تحتوي على بريدك الإلكتروني' });
    }
    if (/(.)\1{3,}/.test(data.password)) {
      ctx.addIssue({ code: 'custom', path: ['password'], message: 'كلمة المرور تحتوي على تكرار غير آمن' });
    }
    if (/^(password|admin|1234|abcd|qwerty|student)/i.test(data.password)) {
      ctx.addIssue({ code: 'custom', path: ['password'], message: 'كلمة المرور متوقعة وضعيفة' });
    }
  });

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
});

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'كلمة المرور الحالية مطلوبة').max(100),
    newPassword: z.string().min(12, 'كلمة المرور يجب أن تكون 12 حرفاً على الأقل').max(100),
    confirmPassword: z.string().min(1, 'تأكيد كلمة المرور مطلوب').max(100),
  })
  .superRefine((data, ctx) => {
    if (data.newPassword !== data.confirmPassword) {
      ctx.addIssue({ code: 'custom', path: ['confirmPassword'], message: 'كلمة المرور وتؤكدها غير متطابقتين' });
    }
    if (/(.)\1{3,}/.test(data.newPassword)) {
      ctx.addIssue({ code: 'custom', path: ['newPassword'], message: 'كلمة المرور تحتوي على تكرار غير آمن' });
    }
    if (/^(password|admin|1234|abcd|qwerty|student)/i.test(data.newPassword)) {
      ctx.addIssue({ code: 'custom', path: ['newPassword'], message: 'كلمة المرور متوقعة وضعيفة' });
    }
  });

const updateProfileSchema = z
  .object({
    name: z.string().trim().min(2, 'الاسم قصير جداً').max(80).optional(),
    phone: z.string().trim().max(30).optional().nullable(),
  })
  .superRefine((data, ctx) => {
    if (data.name === undefined && data.phone === undefined) {
      ctx.addIssue({ code: 'custom', path: ['name'], message: 'لا يمكن تحديث الحقول بدون تغيير' });
    }
  });

function hashEmail(email: string) {
  return createHash('sha256').update(email.toLowerCase()).digest('hex').slice(0, 16);
}

function publicUser(user: { id: string; name: string; email: string; role: string; phone: string | null; status: string }) {
  return { id: user.id, name: user.name, email: user.email, role: user.role, phone: user.phone, status: user.status };
}


/**
 * Issue a fresh session for an authenticated account. Every sign-in path
 * (password or Google) must bump the version so an older token stops working.
 */
export async function issueSession(req: Request, res: Response, user: User) {
  // Device binding is preserved for Production and can be disabled explicitly
  // on Staging while demo accounts are being tested.
  const deviceId = deviceIdFrom(req);
  // Admin accounts are exempt from single-device binding: there is no in-app
  // way for an admin to unbind their own device, so binding would lock the
  // administrator out for good after signing in from another browser.
  const bindingApplies = config.sessionBindingEnabled && user.role !== 'ADMIN';
  if (bindingApplies) {
    if (!deviceId) throw unauthorized('تعذّر تحديد الجهاز، حاول مرة أخرى');
    if (user.sessionDeviceId && user.sessionDeviceId !== deviceId) {
      throw forbidden('هذا الحساب مسجل الدخول من جهاز آخر. سجّل الخروج من الجهاز الأول أو تواصل مع الإدارة');
    }
  }
  const boundDeviceId = bindingApplies ? deviceId! : null;

  // Bump the server-side counter first, then mint a token for that version/device.
  // A fresh login still invalidates the previous token, even when binding is off.
  const fresh = await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { sessionVersion: { increment: 1 }, sessionDeviceId: boundDeviceId },
    });
    return tx.user.findUniqueOrThrow({ where: { id: user.id } });
  });
  const token = signToken(fresh, fresh.sessionVersion, boundDeviceId);
  securityEvent('login_success', req, { userId: fresh.id, role: fresh.role, ipHash: ipHash(req) });
  setAuthCookie(res, token);
  return { fresh, token };
}

authRouter.post(
  '/register',
  asyncHandler(async (req, res) => {
    const data = registerSchema.parse(req.body);
    const existing = await prisma.user.findUnique({ where: { email: data.email } });
    if (existing) {
      securityEvent('register_duplicate', req, { emailHash: hashEmail(data.email), ipHash: ipHash(req) });
      // Same response as a new registration: do not let anonymous callers
      // enumerate which email addresses already have accounts.
      return res.status(201).json({
        user: { id: randomUUID(), name: data.name, email: data.email, role: 'STUDENT', phone: data.phone ?? null, status: 'PENDING' },
        message: 'تم إنشاء حسابك. سيتم تفعيله بعد موافقة الإدارة.',
      });
    }

    const { password, ...profile } = data;
    const user = await prisma.user.create({
      data: { ...profile, status: 'PENDING', passwordHash: await bcrypt.hash(password, 12) },
    });
    securityEvent('register', req, { userId: user.id, emailHash: hashEmail(user.email), ipHash: ipHash(req) });
    res.status(201).json({
      user: publicUser(user),
      message: 'تم إنشاء حسابك. سيتم تفعيله بعد موافقة الإدارة.',
    });
  }),
);

authRouter.post(
  '/login',
  asyncHandler(async (req, res) => {
    let data: { email: string; password: string };
    try {
      data = loginSchema.parse(req.body);
    } catch (error) {
      // Malformed attempts are still failed attempts for the IP/deferred limiter.
      recordFailedLogin(req);
      throw error;
    }
    const user = await prisma.user.findUnique({ where: { email: data.email } });
    if (!config.demoMode && isPublishedDemoCredential(data.email, data.password)) {
      recordFailedLogin(req);
      securityEvent('login_failed', req, { reason: 'demo_credentials_disabled', emailHash: hashEmail(data.email), ipHash: ipHash(req) });
      throw unauthorized('البريد أو كلمة المرور غير صحيحة');
    }
    if (!user || !(await bcrypt.compare(data.password, user.passwordHash))) {
      recordFailedLogin(req);
      securityEvent('login_failed', req, { reason: 'invalid_credentials', emailHash: hashEmail(data.email), ipHash: ipHash(req) });
      throw unauthorized('البريد أو كلمة المرور غير صحيحة');
    }
    if (user.status !== 'ACTIVE') {
      securityEvent('login_failed', req, { reason: `status_${user.status}`, userId: user.id, ipHash: ipHash(req) });
      throw accountStatusError(user.status);
    }

    const { fresh, token } = await issueSession(req, res, user);
    res.json({ user: publicUser(fresh), token });
  }),
);


const googleSchema = z.object({ credential: z.string().trim().min(20).max(8000) });

authRouter.post(
  '/google',
  asyncHandler(async (req, res) => {
    if (!config.google.clientId) throw badRequest('تسجيل الدخول بجوجل غير مُفعّل حاليًا');

    const { credential } = googleSchema.parse(req.body);
    const claims = await verifyGoogleCredential(credential, config.google.clientId);

    let user =
      (await prisma.user.findUnique({ where: { googleSub: claims.sub } })) ??
      (await prisma.user.findUnique({ where: { email: claims.email } }));

    if (user) {
      if (user.googleSub && user.googleSub !== claims.sub) {
        throw badRequest('هذا البريد مرتبط بحساب جوجل آخر');
      }
      if (user.email !== claims.email) {
        // The Google account changed its email; keep the linked account intact.
        throw badRequest('بريد حساب جوجل لا يطابق البريد المسجل');
      }
      if (!user.googleSub) {
        user = await prisma.user.update({ where: { id: user.id }, data: { googleSub: claims.sub } });
      }
      if (user.status === 'PENDING') {
        // Owner-approved policy: a verified Google sign-in activates the account
        // immediately instead of waiting for manual admin approval.
        user = await prisma.user.update({ where: { id: user.id }, data: { status: 'ACTIVE' } });
        securityEvent('google_auto_activate', req, { userId: user.id, ipHash: ipHash(req) });
      }
      if (user.status !== 'ACTIVE') {
        securityEvent('login_failed', req, { reason: `status_${user.status}`, userId: user.id, ipHash: ipHash(req) });
        throw accountStatusError(user.status);
      }
    } else {
      // Owner-approved policy: Google accounts are active immediately (no admin
      // approval step) because Google has already verified the email address.
      user = await prisma.user.create({
        data: {
          name: claims.name?.trim() || claims.email.split('@')[0],
          email: claims.email,
          // Random unusable password: the account can only sign in with Google.
          passwordHash: await bcrypt.hash(randomBytes(32).toString('hex'), 12),
          status: 'ACTIVE',
          googleSub: claims.sub,
        },
      });
      securityEvent('register', req, { userId: user.id, provider: 'google', ipHash: ipHash(req) });
    }

    const { fresh, token } = await issueSession(req, res, user);
    res.json({ user: publicUser(fresh), token });
  }),
);

authRouter.post(
  '/logout',
  requireAuth,
  asyncHandler(async (req, res) => {
    const session = req.session!;
    // Only revoke the session represented by this token. A stale token must not
    // be able to log out a newer session created by a re-login on the same device.
    const updated = await prisma.user.updateMany({
      where: {
        id: req.user!.id,
        sessionVersion: session.version,
        sessionDeviceId: session.deviceId,
      },
      data: { sessionVersion: { increment: 1 }, sessionDeviceId: null },
    });
    if (updated.count !== 1) throw unauthorized('الجلسة انتهت بالفعل، يرجى تسجيل الدخول مرة أخرى');
    securityEvent('logout', req, { userId: req.user!.id });
    res.clearCookie(config.cookieName, { path: '/' });
    // Keep the signed device cookie: it is not an auth credential, and clearing
    // it here locks a different account that was bound to this same browser.
    res.json({ ok: true });
  }),
);

authRouter.post(
  '/change-password',
  requireAuth,
  asyncHandler(async (req, res) => {
    const data = changePasswordSchema.parse(req.body);
    const user = req.user!;

    if (!(await bcrypt.compare(data.currentPassword, user.passwordHash))) {
      securityEvent('password_change_failed', req, { userId: user.id, reason: 'invalid_current_password', ipHash: ipHash(req) });
      throw badRequest('كلمة المرور الحالية غير صحيحة');
    }

    const updated = await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await bcrypt.hash(data.newPassword, 12),
        sessionVersion: { increment: 1 },
      },
    });
    const token = signToken(updated, updated.sessionVersion, updated.sessionDeviceId);
    securityEvent('password_changed', req, { userId: updated.id, ipHash: ipHash(req) });
    setAuthCookie(res, token);
    res.json({ ok: true, user: publicUser(updated), token });
  }),
);

authRouter.patch(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const data = updateProfileSchema.parse(req.body);
    const user = req.user!;
    const updated = await prisma.user.update({
      where: { id: user.id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.phone !== undefined ? { phone: data.phone } : {}),
      },
    });
    securityEvent('profile_updated', req, { userId: updated.id, ipHash: ipHash(req) });
    res.json({ user: publicUser(updated) });
  }),
);

authRouter.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json({ user: publicUser(req.user!) });
  }),
);

authRouter.get(
  '/config',
  asyncHandler(async (_req, res) => {
    res.json({
      demoMode: config.demoMode,
      paymentDetails: config.paymentDetails,
      maxUploadBytes: config.maxUploadBytes,
      maxMediaBytes: config.maxMediaBytes,
      googleClientId: config.google.clientId,
    });
  }),
);
