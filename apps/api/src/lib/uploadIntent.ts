import { randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from './config';

export type UploadIntentPayload = {
  purpose: 'blob-upload';
  /** Admin user id that requested the intent. */
  sub: string;
  pathname: string;
  mimeType: string;
  maxBytes: number;
};

const UPLOAD_INTENT_TTL_SECONDS = 10 * 60;

/**
 * Short-lived capability for one direct-to-Blob upload. It is signed with the
 * API secret and bound to the admin who requested it, the exact object key,
 * the expected MIME type and a size ceiling. Nothing is stored in the database
 * until the upload is finalized and verified.
 */
export function signUploadIntent(
  payload: Omit<UploadIntentPayload, 'purpose'>,
): { intent: string; expiresInSeconds: number } {
  const intent = jwt.sign({ ...payload, purpose: 'blob-upload' }, config.jwtSecret, {
    expiresIn: UPLOAD_INTENT_TTL_SECONDS,
    jwtid: randomUUID(),
  });
  return { intent, expiresInSeconds: UPLOAD_INTENT_TTL_SECONDS };
}

export function verifyUploadIntent(token: string): UploadIntentPayload | null {
  try {
    const payload = jwt.verify(token, config.jwtSecret) as Partial<UploadIntentPayload>;
    if (
      payload.purpose !== 'blob-upload' ||
      typeof payload.sub !== 'string' ||
      typeof payload.pathname !== 'string' ||
      typeof payload.mimeType !== 'string' ||
      typeof payload.maxBytes !== 'number'
    ) {
      return null;
    }
    return payload as UploadIntentPayload;
  } catch {
    return null;
  }
}
