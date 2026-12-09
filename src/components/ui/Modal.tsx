import { X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";

export type ModalSize = "md" | "lg" | "xl";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  size?: ModalSize;
  dismissible?: boolean;
  className?: string;
  panelClassName?: string;
  footer?: ReactNode;
  children: ReactNode;
}

const SIZE_CLASSES: Record<ModalSize, string> = {
  md: "max-w-lg",
  lg: "max-w-2xl",
  xl: "max-w-4xl",
};

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable='true']",
].join(", ");

const openModalStack: string[] = [];
const modalStackListeners = new Set<() => void>();
let bodyLockCount = 0;
let previousBodyOverflow = "";

function notifyModalStackListeners() {
  for (const listener of modalStackListeners) {
    listener();
  }
}

function pushModalToStack(id: string) {
  if (!openModalStack.includes(id)) {
    openModalStack.push(id);
    notifyModalStackListeners();
  }
}

function removeModalFromStack(id: string) {
  const index = openModalStack.lastIndexOf(id);
  if (index !== -1) {
    openModalStack.splice(index, 1);
    notifyModalStackListeners();
  }
}

function getModalStackIndex(id: string): number {
  const index = openModalStack.indexOf(id);
  return index >= 0 ? index : openModalStack.length;
}

function isTopModal(id: string): boolean {
  return openModalStack.length > 0 && openModalStack[openModalStack.length - 1] === id;
}

function lockBodyScroll() {
  if (bodyLockCount === 0 && typeof document !== "undefined") {
    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  bodyLockCount += 1;
}

function unlockBodyScroll() {
  if (bodyLockCount <= 0) {
    return;
  }
  bodyLockCount -= 1;
  if (bodyLockCount === 0 && typeof document !== "undefined") {
    document.body.style.overflow = previousBodyOverflow;
  }
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => {
    if (el.hasAttribute("disabled") || el.closest("[hidden]")) {
      return false;
    }
    if (el.getAttribute("aria-hidden") === "true" || el.closest("[aria-hidden='true']")) {
      return false;
    }
    if (el.tabIndex < 0) {
      return false;
    }
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }
    return true;
  });
}

export function Modal({
  open,
  onClose,
  title,
  description,
  size = "md",
  dismissible = true,
  className = "",
  panelClassName = "",
  footer,
  children,
}: ModalProps) {
  const modalId = useId();
  const titleId = useId();
  const descriptionId = useId();

  const panelRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const [stackIndex, setStackIndex] = useState(0);
  const latestRef = useRef({ onClose, dismissible });
  latestRef.current = { onClose, dismissible };

  const restorePreviousFocus = useCallback(() => {
    if (!wasOpenRef.current) {
      return;
    }
    wasOpenRef.current = false;
    const toRestore = previousFocusRef.current;
    previousFocusRef.current = null;
    if (toRestore?.isConnected) {
      toRestore.focus();
    }
  }, []);

  if (open && !wasOpenRef.current && typeof document !== "undefined") {
    const active = document.activeElement;
    if (active instanceof HTMLElement && !panelRef.current?.contains(active)) {
      previousFocusRef.current = active;
    }
  }

  useEffect(() => {
    if (!open) {
      setStackIndex(0);
      return;
    }

    const syncStackIndex = () => {
      setStackIndex(getModalStackIndex(modalId));
    };
    modalStackListeners.add(syncStackIndex);
    pushModalToStack(modalId);
    syncStackIndex();
    lockBodyScroll();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) {
        if (!isTopModal(modalId)) {
          return;
        }
        event.preventDefault();
        if (latestRef.current.dismissible) {
          latestRef.current.onClose();
        }
        return;
      }

      if (event.key === "Tab" && isTopModal(modalId)) {
        const panel = panelRef.current;
        if (!panel) {
          return;
        }
        const focusables = getFocusableElements(panel);
        if (focusables.length === 0) {
          event.preventDefault();
          panel.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (event.shiftKey) {
          if (active === first || active === panel || !panel.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || active === panel || !panel.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      modalStackListeners.delete(syncStackIndex);
      removeModalFromStack(modalId);
      unlockBodyScroll();
    };
  }, [open, modalId]);

  useEffect(() => {
    if (!open) {
      restorePreviousFocus();
      return;
    }

    wasOpenRef.current = true;
    const panel = panelRef.current;
    if (panel) {
      const active = document.activeElement;
      if (!previousFocusRef.current && active instanceof HTMLElement && !panel.contains(active)) {
        previousFocusRef.current = active;
      }
      if (!active || !panel.contains(active)) {
        panel.focus();
      }
    }
  }, [open, restorePreviousFocus]);

  useEffect(() => {
    return () => {
      restorePreviousFocus();
    };
  }, [restorePreviousFocus]);

  if (!open) {
    return null;
  }

  return (
    <div
      style={{ zIndex: 50 + stackIndex * 10 }}
      className={`fixed inset-0 flex items-center justify-center p-4 ${className}`.trim()}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
    >
      <div
        aria-hidden="true"
        data-testid="modal-backdrop"
        onClick={dismissible ? onClose : undefined}
        className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`app-surface relative z-10 flex max-h-[90vh] w-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl focus:outline-none ${SIZE_CLASSES[size]} ${panelClassName}`}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold text-slate-900">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-0.5 text-sm text-slate-500">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            aria-label="Fechar"
            data-cuelume-close=""
            disabled={!dismissible}
            onClick={dismissible ? onClose : undefined}
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-slate-500 cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
