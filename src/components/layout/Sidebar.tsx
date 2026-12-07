import { Car, ClipboardList, LayoutDashboard, Settings, Users, Wrench, X } from "lucide-react";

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

export interface SidebarProps {
  activeScreen: AppScreen;
  onNavigate: (screen: AppScreen) => void;
  onOpenSettings: () => void;
  workshopName?: string;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeScreen,
  onNavigate,
  onOpenSettings,
  workshopName,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  function handleNavClick(screen: AppScreen) {
    onNavigate(screen);
    onCloseMobile();
  }

  function handleSettingsClick() {
    onOpenSettings();
    onCloseMobile();
  }

  const navContent = (
    <div className="flex h-full flex-col bg-slate-900 text-slate-100">
      <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
            <Wrench className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white">
              {workshopName?.trim() || "Oficina"}
            </p>
            <p className="text-xs text-slate-400">Gestão Mecânica</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Fechar menu"
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white md:hidden cursor-pointer"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <nav aria-label="Navegação principal" className="flex-1 space-y-1 px-3 py-4 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeScreen === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={isActive ? "page" : undefined}
              onClick={() => handleNavClick(item.id)}
              className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors cursor-pointer ${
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

      <div className="border-t border-slate-800 p-3">
        <button
          type="button"
          onClick={handleSettingsClick}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-white cursor-pointer"
        >
          <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="truncate">Configurações da Mecânica</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Fixed desktop sidebar */}
      <aside className="hidden md:fixed md:inset-y-0 md:left-0 md:z-30 md:flex md:w-64 md:flex-col">
        {navContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen ? (
        <div
          className="fixed inset-0 z-40 flex md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menu de navegação"
        >
          <button
            type="button"
            aria-label="Fechar menu"
            tabIndex={-1}
            onClick={onCloseMobile}
            className="fixed inset-0 bg-slate-900/50"
          />
          <aside className="relative z-10 flex w-64 max-w-[80vw] flex-col shadow-xl">
            {navContent}
          </aside>
        </div>
      ) : null}
    </>
  );
}
