import {
  Car,
  ClipboardList,
  Cloud,
  LayoutDashboard,
  RefreshCw,
  Settings,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { type RefObject, useEffect, useRef } from "react";
import type { DatabaseStatus } from "../../types/database";
import type { CloudSyncStatus } from "../../types/settings";
import { DatabaseSwitcher } from "../database/DatabaseSwitcher";

export type AppScreen = "dashboard" | "service_orders" | "clients" | "vehicles";

export interface NavItem {
  id: AppScreen;
  label: string;
  icon: typeof LayoutDashboard;
}

export const NAV_ITEMS: NavItem[] = [
  { id: "dashboard", label: "Painel", icon: LayoutDashboard },
  { id: "service_orders", label: "Ordens de Serviço", icon: ClipboardList },
  { id: "clients", label: "Clientes", icon: Users },
  { id: "vehicles", label: "Veículos", icon: Car },
];

export const SCREEN_TITLES: Record<AppScreen, string> = {
  dashboard: "Painel",
  service_orders: "Ordens de Serviço",
  clients: "Clientes",
  vehicles: "Veículos",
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

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
  return candidates.filter((el) => {
    if (el.hasAttribute("disabled") || el.hasAttribute("hidden")) {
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

export interface SidebarProps {
  activeScreen: AppScreen;
  onNavigate: (screen: AppScreen) => void;
  onOpenSettings: () => void;
  workshopName?: string;
  settingsIncomplete?: boolean;
  databaseStatus?: DatabaseStatus | null;
  databaseBusy?: boolean;
  onOpenExistingDatabase?: () => Promise<void> | void;
  onCreateNewDatabase?: () => Promise<void> | void;
  onSwitchDatabasePath?: (path: string) => Promise<void> | void;
  onResetToDefaultDatabase?: () => Promise<void> | void;
  onRemoveRecentDatabase?: (path: string) => Promise<void> | void;
  onOpenDatabaseFolder?: () => Promise<void> | void;
  cloudSyncStatus?: CloudSyncStatus | null;
  cloudSyncBusy?: boolean;
  onSyncCloud?: () => Promise<void> | void;
  onOpenCloudSettings?: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  mobileMenuButtonRef?: RefObject<HTMLButtonElement | null>;
}

export function Sidebar({
  activeScreen,
  onNavigate,
  onOpenSettings,
  workshopName,
  settingsIncomplete = false,
  databaseStatus = null,
  databaseBusy = false,
  onOpenExistingDatabase,
  onCreateNewDatabase,
  onSwitchDatabasePath,
  onResetToDefaultDatabase,
  onRemoveRecentDatabase,
  onOpenDatabaseFolder,
  cloudSyncStatus = null,
  cloudSyncBusy = false,
  onSyncCloud,
  onOpenCloudSettings,
  mobileOpen,
  onCloseMobile,
  mobileMenuButtonRef,
}: SidebarProps) {
  const drawerPanelRef = useRef<HTMLElement>(null);
  const mobileCloseButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasMobileOpenRef = useRef(false);
  const latestOnCloseRef = useRef(onCloseMobile);
  latestOnCloseRef.current = onCloseMobile;

  useEffect(() => {
    if (!mobileOpen) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        latestOnCloseRef.current();
        return;
      }

      if (event.key === "Tab") {
        const panel = drawerPanelRef.current;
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
      document.body.style.overflow = previousOverflow;
    };
  }, [mobileOpen]);

  useEffect(() => {
    if (mobileOpen) {
      if (!wasMobileOpenRef.current && typeof document !== "undefined") {
        const active = document.activeElement;
        if (active instanceof HTMLElement && !drawerPanelRef.current?.contains(active)) {
          previousFocusRef.current = active;
        }
      }
      wasMobileOpenRef.current = true;
      if (mobileCloseButtonRef.current) {
        mobileCloseButtonRef.current.focus();
      } else {
        drawerPanelRef.current?.focus();
      }
      return;
    }

    if (wasMobileOpenRef.current) {
      wasMobileOpenRef.current = false;
      const target = mobileMenuButtonRef?.current ?? previousFocusRef.current;
      previousFocusRef.current = null;
      if (target?.isConnected) {
        target.focus();
      }
    }
  }, [mobileOpen, mobileMenuButtonRef]);

  function handleNavClick(screen: AppScreen) {
    onNavigate(screen);
    onCloseMobile();
  }

  function handleSettingsClick() {
    onOpenSettings();
    onCloseMobile();
  }

  const displayWorkshopName = workshopName?.trim() || "Oficina";

  function renderNavContent(isMobile: boolean) {
    return (
      <div className="flex h-full flex-col bg-slate-900 text-slate-100">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
              <Wrench className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-white" title={displayWorkshopName}>
                {displayWorkshopName}
              </p>
              <p className="text-xs text-slate-400">Gestão Mecânica</p>
            </div>
          </div>
          {isMobile ? (
            <button
              ref={mobileCloseButtonRef}
              type="button"
              onClick={onCloseMobile}
              aria-label="Fechar menu"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 md:hidden cursor-pointer"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <nav
          aria-label="Navegação principal"
          className="flex-1 space-y-1 px-3 py-4 overflow-y-auto"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeScreen === item.id;
            return (
              <button
                data-cuelume-navigate=""
                key={item.id}
                type="button"
                aria-current={isActive ? "page" : undefined}
                onClick={() => handleNavClick(item.id)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 cursor-pointer ${
                  isActive
                    ? "bg-blue-600 text-white shadow-xs"
                    : "text-slate-300 hover:bg-slate-800 hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="space-y-1.5 border-t border-slate-800 p-3">
          {cloudSyncStatus?.enabled && onSyncCloud ? (
            <button
              type="button"
              disabled={cloudSyncBusy || cloudSyncStatus.syncing}
              onClick={() => {
                if (cloudSyncStatus.state === "conflict" && onOpenCloudSettings) {
                  onOpenCloudSettings();
                } else {
                  void onSyncCloud();
                }
                if (isMobile) {
                  onCloseMobile();
                }
              }}
              title={
                cloudSyncStatus.lastError ??
                (cloudSyncStatus.lastSyncedAt
                  ? `Última sincronização: ${new Date(cloudSyncStatus.lastSyncedAt).toLocaleString("pt-BR")}`
                  : "Sincronizar banco de dados com a nuvem")
              }
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 disabled:opacity-60 cursor-pointer"
            >
              {cloudSyncBusy || cloudSyncStatus.syncing ? (
                <RefreshCw
                  className="h-4 w-4 shrink-0 animate-spin text-blue-400"
                  aria-hidden="true"
                />
              ) : (
                <Cloud
                  className={`h-4 w-4 shrink-0 ${
                    cloudSyncStatus.state === "conflict" || cloudSyncStatus.state === "error"
                      ? "text-red-400"
                      : cloudSyncStatus.state === "up_to_date"
                        ? "text-emerald-400"
                        : "text-amber-400"
                  }`}
                  aria-hidden="true"
                />
              )}
              <span className="min-w-0 flex-1 truncate text-slate-200">
                {cloudSyncBusy || cloudSyncStatus.syncing
                  ? "Sincronizando…"
                  : cloudSyncStatus.state === "conflict"
                    ? "Conflito na nuvem"
                    : cloudSyncStatus.state === "error"
                      ? "Erro na nuvem"
                      : "Nuvem"}
              </span>
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  cloudSyncStatus.state === "conflict" || cloudSyncStatus.state === "error"
                    ? "bg-red-500/20 text-red-300"
                    : cloudSyncStatus.state === "up_to_date"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-amber-500/20 text-amber-300"
                }`}
              >
                {cloudSyncStatus.state === "conflict"
                  ? "Resolver"
                  : cloudSyncStatus.state === "up_to_date"
                    ? "Em dia"
                    : "Sincronizar"}
              </span>
            </button>
          ) : null}
          {databaseStatus &&
          onOpenExistingDatabase &&
          onCreateNewDatabase &&
          onSwitchDatabasePath &&
          onResetToDefaultDatabase &&
          onRemoveRecentDatabase &&
          onOpenDatabaseFolder ? (
            <DatabaseSwitcher
              status={databaseStatus}
              busy={databaseBusy}
              onOpenExisting={onOpenExistingDatabase}
              onCreateNew={onCreateNewDatabase}
              onSwitchToPath={onSwitchDatabasePath}
              onResetToDefault={onResetToDefaultDatabase}
              onRemoveRecent={onRemoveRecentDatabase}
              onOpenFolder={onOpenDatabaseFolder}
              onActionComplete={isMobile ? onCloseMobile : undefined}
            />
          ) : null}
          <button
            type="button"
            onClick={handleSettingsClick}
            data-cuelume-open=""
            aria-label={settingsIncomplete ? "Configurações (configuração pendente)" : undefined}
            className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 cursor-pointer"
          >
            <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">Configurações</span>
            {settingsIncomplete ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
                Pendente
              </span>
            ) : null}
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      {/* Fixed desktop sidebar */}
      <aside className="hidden md:fixed md:inset-y-0 md:left-0 md:z-30 md:flex md:w-64 md:flex-col">
        {renderNavContent(false)}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen ? (
        <div
          id="mobile-nav-drawer"
          className="fixed inset-0 z-40 flex md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menu de navegação"
        >
          <div
            aria-hidden="true"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-slate-900/50"
          />
          <aside
            ref={drawerPanelRef}
            tabIndex={-1}
            className="relative z-10 flex w-64 max-w-[80vw] flex-col shadow-xl focus:outline-none"
          >
            {renderNavContent(true)}
          </aside>
        </div>
      ) : null}
    </>
  );
}
