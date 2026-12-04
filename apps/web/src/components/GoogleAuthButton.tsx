import { useEffect, useRef, useState } from 'react';
import { usePublicConfig } from '../hooks/usePublicConfig';

interface GoogleAccounts {
  accounts: {
    id: {
      initialize: (options: Record<string, unknown>) => void;
      renderButton: (element: HTMLElement, options: Record<string, unknown>) => void;
    };
  };
}

declare global {
  interface Window {
    google?: GoogleAccounts;
  }
}

const SCRIPT_ID = 'google-gsi-client';
const SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

function loadGoogleScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) {
      resolve();
      return;
    }
    const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('تعذّر تحميل خدمة جوجل')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.id = SCRIPT_ID;
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('تعذّر تحميل خدمة جوجل'));
    document.head.appendChild(script);
  });
}

interface Props {
  onCredential: (credential: string) => void;
  disabled?: boolean;
}

/**
 * Google Identity Services button. Renders nothing until the API exposes a
 * client id, so the demo keeps working before OAuth is configured.
 */
export function GoogleAuthButton({ onCredential, disabled }: Props) {
  const { data } = usePublicConfig();
  const clientId = data?.googleClientId?.trim() ?? '';
  const holder = useRef<HTMLDivElement>(null);
  const callback = useRef(onCredential);
  const [failed, setFailed] = useState(false);

  callback.current = onCredential;

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;

    loadGoogleScript()
      .then(() => {
        if (cancelled || !holder.current || !window.google?.accounts?.id) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          auto_select: false,
          cancel_on_tap_outside: true,
          ux_mode: 'popup',
          callback: (response: { credential?: string }) => {
            if (response.credential) callback.current(response.credential);
          },
        });
        holder.current.replaceChildren();
        window.google.accounts.id.renderButton(holder.current, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          shape: 'pill',
          text: 'continue_with',
          logo_alignment: 'right',
          locale: 'ar',
          width: 320,
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [clientId]);

  if (!clientId) return null;

  return (
    <div className="mt-6">
      <div className="mb-4 flex items-center gap-3 text-xs font-bold text-muted">
        <span className="h-px flex-1 bg-line" />
        أو
        <span className="h-px flex-1 bg-line" />
      </div>
      <div className="flex min-h-[44px] justify-center" ref={holder} aria-busy={!failed} />
      {failed && (
        <p className="mt-2 text-center text-xs font-bold text-rose-600">
          تعذّر تحميل زر جوجل. حدّث الصفحة أو استخدم البريد وكلمة المرور.
        </p>
      )}
      {disabled && <p className="mt-2 text-center text-xs text-muted">انتظر انتهاء العملية الحالية…</p>}
      <p className="mt-3 text-center text-[11px] leading-relaxed text-muted">
        التسجيل بجوجل ينشئ حساب طالب بحالة Pending، ويُفعّل بعد موافقة الإدارة.
      </p>
    </div>
  );
}
