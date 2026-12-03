import type { NotificationType, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';

export interface StudentNotification {
  type: NotificationType;
  title: string;
  body?: string | null;
  link?: string | null;
}

/**
 * Fan a new exam/lesson/course announcement out to every active student.
 * Called from admin mutations, so it must never take the write down with it:
 * failures are logged and swallowed by the caller.
 */
export async function notifyStudents(
  notification: StudentNotification,
  client: Prisma.TransactionClient | typeof prisma = prisma,
) {
  const students = await client.user.findMany({
    where: { role: 'STUDENT', status: 'ACTIVE' },
    select: { id: true },
  });
  if (students.length === 0) return 0;

  const created = await client.notification.createMany({
    data: students.map((student) => ({
      userId: student.id,
      type: notification.type,
      title: notification.title,
      body: notification.body ?? null,
      link: notification.link ?? null,
    })),
  });
  return created.count;
}

/** Notifications are a side effect: a failure must not roll back the content. */
export async function notifyStudentsSafe(notification: StudentNotification) {
  try {
    return await notifyStudents(notification);
  } catch (error) {
    console.error('student_notification_failed', {
      type: notification.type,
      error: error instanceof Error ? error.message : String(error),
    });
    return 0;
  }
}
