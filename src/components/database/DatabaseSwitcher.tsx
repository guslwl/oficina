import {
  Check,
  ChevronsUpDown,
  Database,
  FolderOpen,
  FolderPlus,
  RotateCcw,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { DatabaseStatus } from "../../types/database";

export interface DatabaseSwitcherProps {
  status: DatabaseStatus;
  busy?: boolean;
  onOpenExisting: () => Promise<void> | void;
  onCreateNew: () => Promise<void> | void;
  onSwitchToPath: (path: string) => Promise<void> | void;
  onResetToDefault: () => Promise<void> | void;
  onRemoveRecent: (path: string) => Promise<void> | void;
  onOpenFolder: () => Promise<void> | void;
  onActionComplete?: () => void;
}

export function DatabaseSwitcher({
  status,
  busy = false,
  onOpenExisting,
  onCreateNew,
  onSwitchToPath,
  onResetToDefault,
  onRemoveRecent,
  onOpenFolder,
  onActionComplete,
}: DatabaseSwitcherProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }

    function handlePointerDown(event: MouseEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [menuOpen]);

  async function runAndClose(action: () => Promise<void> | void) {
    setMenuOpen(false);
    await action();
    onActionComplete?.();
  }

  return (
    <div ref={containerRef} className="relative">
      {menuOpen ? (
        <div
          role="menu"
          aria-label="Opções de banco de dados"
          className="absolute bottom-full left-0 right-0 z-50 mb-2 rounded-xl border border-slate-700 bg-slate-800 p-2 text-slate-100 shadow-xl"
        >
          <div className="rounded-lg bg-slate-900/70 px-2.5 py-2">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-semibold text-white" title={status.activePath}>
                {status.fileName}
              </span>
              <span
                className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                  status.isDefault ? "bg-slate-700 text-slate-200" : "bg-blue-500/20 text-blue-300"
                }`}
              >
                {status.isDefault ? "Padrão" : "Externo"}
              </span>
            </div>
            <p className="mt-1 truncate text-[11px] text-slate-400" title={status.activePath}>
              {status.directory || status.activePath}
            </p>
            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => void runAndClose(onOpenFolder)}
              className="mt-2 inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[11px] font-medium text-blue-300 transition-colors hover:bg-slate-800 hover:text-blue-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:opacity-50 cursor-pointer"
            >
              <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Abrir pasta
            </button>
          </div>

          <div className="my-1.5 border-t border-slate-700/80" />

          <div className="space-y-0.5">
            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => void runAndClose(onOpenExisting)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700/80 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:opacity-50 cursor-pointer"
            >
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              <span>Abrir outro banco…</span>
            </button>

            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => void runAndClose(onCreateNew)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700/80 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:opacity-50 cursor-pointer"
            >
              <FolderPlus className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              <span>Criar novo banco…</span>
            </button>

            {!status.isDefault ? (
              <button
                type="button"
                role="menuitem"
                disabled={busy}
                onClick={() => void runAndClose(onResetToDefault)}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-amber-300 transition-colors hover:bg-slate-700/80 hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:opacity-50 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Voltar para o banco padrão</span>
              </button>
            ) : null}
          </div>

          {status.recentDatabases.length > 0 ? (
            <>
              <div className="my-1.5 border-t border-slate-700/80" />
              <p className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Recentes
              </p>
              <div className="max-h-40 space-y-0.5 overflow-y-auto">
                {status.recentDatabases.map((entry) => {
                  const isActive = entry.path === status.activePath;
                  return (
                    <div key={entry.path} className="flex items-center gap-1">
                      <button
                        type="button"
                        role="menuitem"
                        disabled={busy || isActive}
                        title={entry.path}
                        onClick={() => void runAndClose(() => onSwitchToPath(entry.path))}
                        className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
                          isActive
                            ? "bg-slate-700/60 text-white cursor-default"
                            : "text-slate-200 hover:bg-slate-700/80 hover:text-white cursor-pointer"
                        } disabled:opacity-70`}
                      >
                        <Check
                          className={`h-3.5 w-3.5 shrink-0 text-blue-400 ${
                            isActive ? "opacity-100" : "opacity-0"
                          }`}
                          aria-hidden="true"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-medium">{entry.fileName}</p>
                          <p className="truncate text-[10px] text-slate-400">{entry.directory}</p>
                        </div>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Remover ${entry.fileName} dos recentes`}
                        title="Remover dos recentes"
                        onClick={() => void onRemoveRecent(entry.path)}
                        className="shrink-0 rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-700 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:opacity-50 cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>
      ) : null}

      <button
        ref={triggerRef}
        type="button"
        disabled={busy}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label={`Banco de dados ativo: ${status.fileName} (${
          status.isDefault ? "Padrão" : "Externo"
        })`}
        title={status.activePath}
        onClick={() => setMenuOpen((prev) => !prev)}
        className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:opacity-60 cursor-pointer"
      >
        <Database className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-slate-200">{status.fileName}</span>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
            status.isDefault ? "bg-slate-800 text-slate-300" : "bg-blue-500/20 text-blue-300"
          }`}
        >
          {status.isDefault ? "Padrão" : "Externo"}
        </span>
        <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
      </button>
    </div>
  );
}
