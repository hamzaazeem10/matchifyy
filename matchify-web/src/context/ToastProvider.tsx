import { useCallback, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { ToastContext } from '@/context/toastContext';
import type { ToastContextValue, ToastInput, ToastTone } from '@/context/toastContext';

interface ToastItem extends ToastInput {
  id: number;
  tone: ToastTone;
}

const toneStyles: Record<ToastTone, { icon: typeof Info; iconClass: string; border: string }> = {
  success: { icon: CheckCircle2, iconClass: 'text-brand', border: 'border-brand/30' },
  error: { icon: XCircle, iconClass: 'text-danger', border: 'border-danger/30' },
  warning: { icon: AlertTriangle, iconClass: 'text-warning', border: 'border-warning/30' },
  info: { icon: Info, iconClass: 'text-info', border: 'border-info/30' },
};

const DISMISS_AFTER_MS = 4500;
let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback<ToastContextValue['toast']>(
    (input) => {
      const id = nextId++;
      setToasts((prev) => [...prev.slice(-3), { ...input, id, tone: input.tone ?? 'info' }]);
      window.setTimeout(() => dismiss(id), DISMISS_AFTER_MS);
    },
    [dismiss]
  );

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed bottom-4 right-4 z-[200] flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2"
        role="region"
        aria-label="Notifications"
        aria-live="polite"
      >
        {toasts.map((t) => {
          const { icon: Icon, iconClass, border } = toneStyles[t.tone];
          return (
            <div
              key={t.id}
              role="status"
              className={[
                'pointer-events-auto animate-toast-in flex items-start gap-3 rounded-xl border bg-surface-raised p-3.5 shadow-2xl',
                border,
              ].join(' ')}
            >
              <Icon size={18} className={['mt-0.5 shrink-0', iconClass].join(' ')} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-text">{t.title}</p>
                {t.description && <p className="mt-0.5 text-xs text-text-muted">{t.description}</p>}
              </div>
              <button
                onClick={() => dismiss(t.id)}
                className="shrink-0 rounded-md p-0.5 text-text-faint hover:text-text"
                aria-label="Dismiss notification"
              >
                <X size={15} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
