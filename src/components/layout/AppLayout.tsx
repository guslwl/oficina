import { Menu, Wrench } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { DatabaseStatus } from "../../types/database";
import type { CloudSyncStatus } from "../../types/settings";
import { type AppScreen, SCREEN_TITLES, Sidebar } from "./Sidebar";

export interface AppLayoutProps {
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
  children: ReactNode;
}

export function AppLayout({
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
  children,
}: AppLayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!mobileOpen) {
      return;
    }

    const mediaQuery =
      typeof window.matchMedia === "function" ? window.matchMedia("(min-width: 768px)") : null;

    function handleMediaChange(event: MediaQueryListEvent) {
      if (event.matches) {
        setMobileOpen(false);
      }
    }

    function handleResize() {
      const isDesktop =
        typeof window.matchMedia === "function"
          ? window.matchMedia("(min-width: 768px)").matches
          : window.innerWidth >= 768;
      if (isDesktop) {
        setMobileOpen(false);
      }
    }

    mediaQuery?.addEventListener?.("change", handleMediaChange);
    window.addEventListener("resize", handleResize);

    return () => {
      mediaQuery?.removeEventListener?.("change", handleMediaChange);
      window.removeEventListener("resize", handleResize);
    };
  }, [mobileOpen]);

  const displayWorkshopName = workshopName?.trim() || "Oficina";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-blue-600 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-[#fff] focus:shadow-lg"
      >
        Pular para o conteúdo principal
      </a>

      <Sidebar
        activeScreen={activeScreen}
        onNavigate={onNavigate}
        onOpenSettings={onOpenSettings}
        workshopName={workshopName}
        settingsIncomplete={settingsIncomplete}
        databaseStatus={databaseStatus}
        databaseBusy={databaseBusy}
        onOpenExistingDatabase={onOpenExistingDatabase}
        onCreateNewDatabase={onCreateNewDatabase}
        onSwitchDatabasePath={onSwitchDatabasePath}
        onResetToDefaultDatabase={onResetToDefaultDatabase}
        onRemoveRecentDatabase={onRemoveRecentDatabase}
        onOpenDatabaseFolder={onOpenDatabaseFolder}
        cloudSyncStatus={cloudSyncStatus}
        cloudSyncBusy={cloudSyncBusy}
        onSyncCloud={onSyncCloud}
        onOpenCloudSettings={onOpenCloudSettings}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
        mobileMenuButtonRef={mobileMenuButtonRef}
      />

      <div className="app-surface flex min-h-screen flex-col bg-slate-50 text-slate-900 md:pl-64">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 md:hidden">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-[#fff]">
              <Wrench className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p
                className="truncate text-sm font-semibold leading-tight text-slate-900"
                title={displayWorkshopName}
              >
                {displayWorkshopName}
              </p>
              <p className="truncate text-xs text-slate-500">{SCREEN_TITLES[activeScreen]}</p>
            </div>
          </div>
          <button
            ref={mobileMenuButtonRef}
            type="button"
            aria-label="Abrir menu"
            data-cuelume-open=""
            aria-expanded={mobileOpen}
            aria-controls="mobile-nav-drawer"
            onClick={() => setMobileOpen(true)}
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 min-w-0 p-4 sm:p-6 focus:outline-none"
        >
          <div className="mx-auto max-w-6xl min-w-0">{children}</div>
        </main>
      </div>
    </div>
  );
}
