import { randomUUID } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { config } from './lib/config';
import { errorHandler, notFound } from './lib/errors';
import { deviceCookieValue, deviceIdFrom, requireAdmin, requireAuth } from './lib/auth';
import {
  loginEmailLimit,
  loginIpLimit,
  paymentIpLimit,
  registerIpLimit,
} from './lib/rateLimit';
import { authRouter } from './routes/auth';
import { catalogRouter } from './routes/catalog';
import { studentRouter } from './routes/student';
import { paymentRouter } from './routes/payments';
import { examRouter } from './routes/exams';
import { adminRouter } from './routes/admin';
import { uploadRouter } from './routes/uploads';
import { fileRouter } from './routes/files';
import { notificationRouter } from './routes/notifications';

export function createApp() {
  const app = express();
  // Don't advertise the framework: X-Powered-By is an unnecessary fingerprint.
  app.disable('x-powered-by');

  // SEC10-01: honour TRUST_PROXY so that, when deployed behind a trusted reverse
  // proxy, req.ip (and therefore the rate-limit keys) is the real client address
  // rather than the proxy's. Default stays false for direct exposure.
  app.set('trust proxy', config.trustProxy);

  const allowedOrigins = config.webOrigin.split(',').map((origin) => origin.trim()).filter(Boolean);
  if (allowedOrigins.includes('*')) {
    throw new Error('WEB_ORIGIN must list explicit origins when credentials are enabled');
  }
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
    }),
  );
  // JSON API responses must never be served from a browser cache: a 304 with
  // an empty body would otherwise be parsed as an empty payload by the client.
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (config.isProduction) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });
  app.use((req, res, next) => {
    req.id = randomUUID();
    res.set('X-Request-ID', req.id);
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  // Server-issued signed device proof. The raw header is no longer accepted as
  // proof: only this httpOnly cookie can bind a browser to a session.
  const deviceCookieOptions = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: config.isProduction,
    maxAge: config.deviceCookieMaxAge,
    path: '/',
  };
  app.use((req, res, next) => {
    if (!deviceIdFrom(req)) {
      const value = deviceCookieValue(randomUUID());
      req.cookies[config.deviceCookieName] = value;
      res.cookie(config.deviceCookieName, value, deviceCookieOptions);
    } else {
      // Sliding expiry: an active browser keeps its device identity instead of
      // losing it (and locking the account) after the fixed cookie lifetime.
      const signed = req.cookies[config.deviceCookieName];
      if (typeof signed === 'string') {
        res.cookie(config.deviceCookieName, signed, deviceCookieOptions);
      }
    }
    next();
  });

  app.get('/api/health', (_req, res) => res.json({ ok: true, service: 'samuel-academy-api' }));

  app.use('/api/auth/login', loginIpLimit, loginEmailLimit);
  app.use('/api/auth/register', registerIpLimit);
  app.use('/api/payments', paymentIpLimit);

  app.use('/api/auth', authRouter);
  app.use('/api/catalog', catalogRouter);
  app.use('/api/student', studentRouter);
  app.use('/api', paymentRouter);
  app.use('/api', examRouter);
  app.use('/api/notifications', notificationRouter);
  app.use('/api/files', fileRouter);

  // Auth before raw parsers: anonymous clients can no longer make the API
  // buffer up to 200 MB before being rejected.
  app.use('/api/admin/uploads', requireAuth, requireAdmin);
  app.use(
    '/api/admin/uploads/pdf',
    express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: config.maxUploadBytes }),
  );
  app.use(
    '/api/admin/uploads/media',
    express.raw({
      type: ['video/mp4', 'audio/mpeg', 'audio/mp3', 'application/octet-stream'],
      limit: config.maxMediaBytes,
    }),
  );
  app.use('/api/admin/uploads', uploadRouter);

  // The import preview also accepts raw bytes; authenticate before buffering.
  app.use('/api/admin/exams/:id/questions/import/preview', requireAuth, requireAdmin);
  app.use(
    '/api/admin/exams/:id/questions/import/preview',
    express.raw({
      type: [
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'text/plain',
        'application/octet-stream',
      ],
      limit: config.maxUploadBytes,
    }),
  );
  app.use('/api/admin', adminRouter);

  app.use((_req, _res, next) => next(notFound('الصفحة المطلوبة غير موجودة')));
  app.use(errorHandler);

  return app;
}
