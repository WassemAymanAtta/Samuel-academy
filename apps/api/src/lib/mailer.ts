import nodemailer from 'nodemailer';
import { config } from './config';

function isConfigured(): boolean {
  return Boolean(config.mail.host && config.mail.user && config.mail.pass && config.mail.from);
}

let transporter: ReturnType<typeof nodemailer.createTransport> | null = null;

function getTransporter(): ReturnType<typeof nodemailer.createTransport> | null {
  if (!isConfigured()) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.mail.host,
      port: config.mail.port,
      secure: config.mail.secure,
      auth: { user: config.mail.user, pass: config.mail.pass },
    });
  }
  return transporter;
}

export async function sendAccountApprovedEmail(to: string, name: string): Promise<boolean> {
  const tx = getTransporter();
  if (!tx) {
    console.info('mail_skip account_approved (SMTP not configured)', { to: maskEmail(to) });
    return false;
  }

  const loginUrl = `${config.appUrl}/login`;
  const safeName = escapeHtml(name || 'طالب');
  const subject = 'تم تفعيل حسابك في Samuel Academy';
  const text = `مرحباً ${name || ''}\n\nتمت الموافقة على حسابك في Samuel Academy وأصبح بإمكانك تسجيل الدخول الآن.\n\nسجّل الدخول من هنا: ${loginUrl}\n\nإذا لم تكن قد طلبت إنشاء هذا الحساب، يمكنك تجاهل هذه الرسالة.`;
  const html = `<!doctype html>
<html lang="ar" dir="rtl">
  <body style="margin:0;background:#f6f7fb;font-family:Tahoma,Arial,sans-serif;color:#1f2937;">
    <div style="max-width:560px;margin:24px auto;background:#ffffff;border-radius:16px;padding:28px;border:1px solid #e5e7eb;">
      <h2 style="margin:0 0 12px;color:#0f766e;">تم تفعيل حسابك ✅</h2>
      <p style="margin:0 0 12px;line-height:1.9;">مرحباً <strong>${safeName}</strong>،</p>
      <p style="margin:0 0 20px;line-height:1.9;">تمت الموافقة على حسابك في <strong>Samuel Academy</strong> وأصبح بإمكانك تسجيل الدخول الآن.</p>
      <p style="margin:0 0 24px;">
        <a href="${loginUrl}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:bold;">تسجيل الدخول</a>
      </p>
      <p style="margin:0;color:#6b7280;font-size:13px;line-height:1.8;">إذا لم تكن قد طلبت إنشاء هذا الحساب، يمكنك تجاهل هذه الرسالة.</p>
    </div>
  </body>
</html>`;

  try {
    await tx.sendMail({ from: config.mail.from, to, subject, text, html });
    console.info('mail_sent account_approved', { to: maskEmail(to) });
    return true;
  } catch (error) {
    console.error('mail_failed account_approved', {
      to: maskEmail(to),
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  const head = (local || '').slice(0, 2);
  return `${head}***@${domain}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
