import { play } from "cuelume";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export type ToastVariant = "success" | "info" | "warning" | "error";

export interface ToastMessage {
  message: string;
  variant?: ToastVariant;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

interface InternalToast {
  id: string;
  message: string;
  variant: ToastVariant;
  actionLabel?: string;
  onAction?: () => void;
}

export interface ToastContextValue {
  showToast: (toast: ToastMessage) => void;
}

const DEFAULT_DURATION_MS = 4500;
const MAX_VISIBLE_TOASTS = 5;

const NOOP_TOAST_CONTEXT: ToastContextValue = {
  showToast: () => {},
};

const ToastContext = createContext<ToastContextValue>(NOOP_TOAST_CONTEXT);

let nextToastSequence = 0;

const VARIANT_CONFIG: Record<
  ToastVariant,
  {
    containerClass: string;
    iconClass: string;
    Icon: typeof CheckCircle2;
  }
> = {
  success: {
    containerClass: "border-emerald-200 bg-white text-slate-900",
    iconClass: "text-emerald-600",
    Icon: CheckCircle2,
  },
  info: {
    containerClass: "border-blue-200 bg-white text-slate-900",
    iconClass: "text-blue-600",
    Icon: Info,
  },
  warning: {
    containerClass: "border-amber-200 bg-white text-slate-900",
    iconClass: "text-amber-600",
    Icon: AlertTriangle,
  },
  error: {
    containerClass: "border-red-200 bg-white text-slate-900",
    iconClass: "text-red-600",
    Icon: AlertCircle,
  },
};

/**
 * Provides application-wide toast notifications rendered in a discrete bottom-right stack.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<InternalToast[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const clearToastTimer = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const dismissToast = useCallback(
    (id: string) => {
      clearToastTimer(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    },
    [clearToastTimer],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const showToast = useCallback(
    ({
      message,
      variant = "success",
      actionLabel,
      onAction,
      durationMs = DEFAULT_DURATION_MS,
    }: ToastMessage) => {
      if (variant !== "info") play(variant, { emphasis: "subtle" });
      nextToastSequence += 1;
      const id = `toast-${nextToastSequence}`;

      setToasts((prev) => {
        const nextItem: InternalToast = {
          id,
          message,
          variant,
          actionLabel,
          onAction,
        };
        const combined = [...prev, nextItem];
        if (combined.length > MAX_VISIBLE_TOASTS) {
          const evicted = combined.slice(0, combined.length - MAX_VISIBLE_TOASTS);
          for (const item of evicted) {
            clearToastTimer(item.id);
          }
          return combined.slice(combined.length - MAX_VISIBLE_TOASTS);
        }
        return combined;
      });

      if (durationMs > 0 && Number.isFinite(durationMs)) {
        const timer = setTimeout(() => {
          dismissToast(id);
        }, durationMs);
        timersRef.current.set(id, timer);
      }
    },
    [clearToastTimer, dismissToast],
  );

  const contextValue = useMemo<ToastContextValue>(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="app-surface pointer-events-none fixed bottom-4 right-4 z-[120] flex max-w-sm flex-col gap-2 no-print print:hidden"
      >
        {toasts.map((toast) => {
          const { containerClass, iconClass, Icon } = VARIANT_CONFIG[toast.variant];
          return (
            <div
              key={toast.id}
              role="status"
              className={`pointer-events-auto flex items-start gap-3 rounded-xl border px-4 py-3 shadow-lg ${containerClass}`}
            >
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconClass}`} aria-hidden="true" />
              <div className="min-w-0 flex-1 text-sm leading-snug">
                <p className="font-medium text-slate-800">{toast.message}</p>
                {toast.actionLabel ? (
                  <button
                    type="button"
                    onClick={() => {
                      toast.onAction?.();
                      dismissToast(toast.id);
                    }}
                    className="mt-1 inline-flex items-center rounded px-1 py-0.5 text-xs font-semibold text-blue-700 hover:bg-blue-50 hover:text-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
                  >
                    {toast.actionLabel}
                  </button>
                ) : null}
              </div>
              <button
                type="button"
                aria-label="Fechar notificação"
                onClick={() => dismissToast(toast.id)}
                className="rounded-md p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

/**
 * Returns the toast dispatcher. Safe to call outside ToastProvider (returns a no-op fallback).
 */
export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}
