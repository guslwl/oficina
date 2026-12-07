import { Menu, Wrench } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type AppScreen, Sidebar } from "./Sidebar";

export interface AppLayoutProps {
  activeScreen: AppScreen;
  onNavigate: (screen: AppScreen) => void;
  onOpenSettings: () => void;
  workshopName?: string;
  children: ReactNode;
}

export function AppLayout({
  activeScreen,
  onNavigate,
  onOpenSettings,
  workshopName,
  children,
}: AppLayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <Sidebar
        activeScreen={activeScreen}
        onNavigate={onNavigate}
        onOpenSettings={onOpenSettings}
        workshopName={workshopName}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div className="flex min-h-screen flex-col md:pl-64">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 md:hidden">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
              <Wrench className="h-4 w-4" aria-hidden="true" />
            </div>
            <span className="truncate text-sm font-semibold text-slate-900">
              {workshopName?.trim() || "Oficina"}
            </span>
          </div>
          <button
            type="button"
            aria-label="Abrir menu"
            onClick={() => setMobileOpen(true)}
            className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <main className="flex-1 min-w-0 p-4 sm:p-6">
          <div className="mx-auto max-w-6xl min-w-0">{children}</div>
        </main>
      </div>
    </div>
  );
}
