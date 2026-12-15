export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = 'UNKNOWN',
    public body: unknown = null,
  ) {
    super(message);
  }
}

// The browser always calls the same origin (/api). The frontend Vercel project
// rewrites /api/* to the existing API project, so session and device cookies
// stay first-party. A separate API origin is intentionally not used.
const BASE = '';

/**
 * Serverless platforms reject request bodies above ~4.5 MB before the app runs.
 * Production builds keep uploads at 4 MB and explain the limit instead of
 * showing a raw platform 413. Local development has no such platform cap.
 */
export const MAX_UPLOAD_BYTES = import.meta.env.PROD ? 4 * 1024 * 1024 : 20 * 1024 * 1024;
export const MAX_UPLOAD_LABEL = import.meta.env.PROD ? '4 ميجابايت' : '20 ميجابايت';

export function assertUploadSize(file: File) {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new ApiError(
      413,
      `حجم الملف أكبر من الحد المسموح (${MAX_UPLOAD_LABEL}). اضغط الملف أو قسّمه ثم أعد المحاولة.`,
      'FILE_TOO_LARGE',
    );
  }
}

// Per-tab token: logging in on another tab must not sign this one into a different account.
let authToken: string | null = null;
let unauthorizedHandler: ((message?: string) => void) | null = null;

export function setUnauthorizedHandler(handler: ((message?: string) => void) | null) {
  unauthorizedHandler = handler;
}

export function setAuthToken(token: string | null) {
  authToken = token;
  if (token) sessionStorage.setItem('sa_token', token);
  else sessionStorage.removeItem('sa_token');
}

export function storedAuthToken() {
  const token = sessionStorage.getItem('sa_token');
  authToken = token;
  return token;
}

/**
 * Private file URLs never contain a login token. The API's httpOnly session
 * cookie is sent by media tags; API clients that cannot use cookies can request
 * a short-lived, file-scoped token from /api/files/:id/token.
 */
export function privateFileUrl(fileId: string) {
  return `${BASE}/api/files/${encodeURIComponent(fileId)}`;
}

export function privateDownloadUrl(fileId: string) {
  return `${BASE}/api/files/${encodeURIComponent(fileId)}/download`;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    ...options,
    credentials: 'include',
    cache: 'no-store',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      ...options.headers,
    },
  });

  const text = await response.text();
  let payload: unknown = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text;
  }

  if (!response.ok) {
    const error = (payload as { error?: { message?: string; code?: string; details?: Array<{ field?: string; message?: string }> } })?.error;
    let message = error?.message;
    if (!message) {
      if (response.status === 413) {
        message = 'حجم الملف أكبر من الحد المسموح على النسخة السحابية (4 ميجابايت). اضغط الملف أو قسّمه ثم أعد المحاولة.';
      } else if (response.status === 401) {
        message = 'انتهت الجلسة، سجّل الدخول مرة أخرى.';
      } else if (response.status >= 500) {
        message = 'تعذّر إكمال الطلب بسبب خطأ في الخادم، حاول مرة أخرى.';
      } else {
        message = 'حدث خطأ، حاول مرة أخرى.';
      }
    }
    // Surface the API's per-field validation issues instead of a bare
    // "invalid data" so the user knows what to fix.
    const details = error?.details;
    if (details?.length) {
      const extra = details.map((detail) => detail.message).filter(Boolean).slice(0, 3).join('، ');
      if (extra) message = `${message}: ${extra}`;
    }
    if (response.status === 401) unauthorizedHandler?.(message);
    throw new ApiError(response.status, message, error?.code ?? 'UNKNOWN', payload);
  }

  return payload as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown, headers?: HeadersInit) =>
    request<T>(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined, headers }),

  put: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body: body ? JSON.stringify(body) : undefined }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body: body ? JSON.stringify(body) : undefined }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
  uploadFile: <T>(path: string, file: File, fallbackType = 'application/octet-stream') =>
    request<T>(path, {
      method: 'POST',
      body: file,
      headers: {
        'Content-Type': file.type || fallbackType,
        'X-File-Name': encodeURIComponent(file.name),
      },
    }),
  uploadPdf: <T>(path: string, file: File) => api.uploadFile<T>(path, file, 'application/pdf'),
};

export const queryKeys = {
  subjects: ['subjects'] as const,
  course: (id: string) => ['course', id] as const,
  lesson: (id: string) => ['lesson', id] as const,
  exam: (id: string) => ['exam', id] as const,
  dashboard: ['student-dashboard'] as const,
  payments: ['my-payments'] as const,
  products: ['products'] as const,
  adminOverview: ['admin-overview'] as const,
  adminPayments: ['admin-payments'] as const,
  adminContent: ['admin-content'] as const,
  adminStudents: ['admin-students'] as const,
  adminExams: ['admin-exams'] as const,
  adminProducts: ['admin-products'] as const,
  adminDiscounts: ['admin-discounts'] as const,
  adminProgress: ['admin-progress'] as const,
};
