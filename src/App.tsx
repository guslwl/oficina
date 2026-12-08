import { AlertCircle, Wrench } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import "./App.css";
import { getWorkshopSettings } from "./api/settings";
import { AppLayout } from "./components/layout/AppLayout";
import { type AppScreen, SCREEN_TITLES } from "./components/layout/Sidebar";
import {
  loadSavedPrintLayout,
  type ServiceOrderPrintLayout,
  savePrintLayout,
} from "./components/print/printLayout";
import { ServiceOrderPrintModal } from "./components/print/ServiceOrderPrintModal";
import { ServiceOrderPrintView } from "./components/print/ServiceOrderPrintView";
import { WorkshopSettingsModal } from "./components/settings/WorkshopSettingsModal";
import { Button } from "./components/ui/Button";
import { ToastProvider, useToast } from "./components/ui/Toast";
import { ClientsPage } from "./pages/ClientsPage";
import { DashboardPage } from "./pages/DashboardPage";
import { ServiceOrdersPage } from "./pages/ServiceOrdersPage";
import { VehiclesPage } from "./pages/VehiclesPage";
import { AppError } from "./types/error";
import type { NavigateHandler, ScreenNavigationContext } from "./types/navigation";
import type { ServiceOrderDetail } from "./types/serviceOrder";
import type { WorkshopSettings } from "./types/settings";

type SettingsStatus = "loading" | "loaded" | "error";

const DEFAULT_WORKSHOP_SETTINGS: WorkshopSettings = {
  id: 1,
  legalName: "",
  tradeName: null,
  cnpj: "",
  address: "",
  phone: "",
  email: null,
  updatedAt: "",
};

function AppShell() {
  const { showToast } = useToast();
  const [activeScreen, setActiveScreen] = useState<AppScreen>("dashboard");
  const [navContext, setNavContext] = useState<ScreenNavigationContext | null>(null);
  const [workshopSettings, setWorkshopSettings] =
    useState<WorkshopSettings>(DEFAULT_WORKSHOP_SETTINGS);
  const [settingsStatus, setSettingsStatus] = useState<SettingsStatus>("loading");
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [printDetail, setPrintDetail] = useState<ServiceOrderDetail | null>(null);
  const [printLayout, setPrintLayout] = useState<ServiceOrderPrintLayout>(() =>
    loadSavedPrintLayout(),
  );
  const [printedAt, setPrintedAt] = useState<Date>(() => new Date());

  const isMountedRef = useRef(true);
  const settingsRequestIdRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadSettings = useCallback(async () => {
    const requestId = settingsRequestIdRef.current + 1;
    settingsRequestIdRef.current = requestId;
    setSettingsStatus("loading");
    setSettingsError(null);

    try {
      const settings = await getWorkshopSettings();
      if (!isMountedRef.current || settingsRequestIdRef.current !== requestId) {
        return;
      }
      if (!settings) {
        setWorkshopSettings(DEFAULT_WORKSHOP_SETTINGS);
      } else {
        setWorkshopSettings(settings);
      }
      setSettingsStatus("loaded");
    } catch (error) {
      if (!isMountedRef.current || settingsRequestIdRef.current !== requestId) {
        return;
      }
      setSettingsStatus("error");
      setSettingsError(
        error instanceof AppError
          ? error.message
          : "Não foi possível carregar as configurações da mecânica.",
      );
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleNavigate: NavigateHandler = useCallback((screen, context) => {
    setActiveScreen(screen);
    setNavContext(context ?? null);
  }, []);

  const handleConsumeContext = useCallback(() => {
    setNavContext(null);
  }, []);

  const handlePrintLayoutChange = useCallback((nextLayout: ServiceOrderPrintLayout) => {
    setPrintLayout(nextLayout);
    savePrintLayout(nextLayout);
  }, []);

  const handleRefreshPrintedAt = useCallback(() => {
    setPrintedAt(new Date());
  }, []);

  const handleOpenPrintOrder = useCallback((detail: ServiceOrderDetail) => {
    setPrintedAt(new Date());
    setPrintDetail(detail);
  }, []);

  const handleOpenSettings = useCallback(() => {
    if (settingsStatus === "error") {
      showToast({
        message: "Recarregue as configurações da oficina antes de editar.",
        variant: "error",
        actionLabel: "Tentar novamente",
        onAction: () => {
          void loadSettings();
        },
      });
      return;
    }
    setSettingsModalOpen(true);
  }, [settingsStatus, showToast, loadSettings]);

  const workshopDisplayName =
    workshopSettings.tradeName?.trim() || workshopSettings.legalName.trim() || "Oficina";
  const settingsIncomplete = settingsStatus === "loaded" && !workshopSettings.legalName.trim();

  useEffect(() => {
    if (!printDetail) {
      document.title = `${SCREEN_TITLES[activeScreen]} — ${workshopDisplayName}`;
    }
  }, [activeScreen, workshopDisplayName, printDetail]);

  useEffect(() => {
    return () => {
      document.title = "Oficina";
    };
  }, []);

  return (
    <>
      <div className="no-print print:hidden">
        <AppLayout
          activeScreen={activeScreen}
          onNavigate={handleNavigate}
          onOpenSettings={handleOpenSettings}
          workshopName={workshopDisplayName}
          settingsIncomplete={settingsIncomplete}
        >
          {settingsStatus === "error" ? (
            <div
              role="alert"
              className="no-print mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-medium">Não foi possível carregar os dados da oficina.</p>
                  <p className="text-xs text-red-700">
                    {settingsError ??
                      "Tente novamente antes de alterar as configurações para evitar perda de dados."}
                  </p>
                </div>
              </div>
              <Button variant="secondary" size="sm" onClick={() => void loadSettings()}>
                Tentar novamente
              </Button>
            </div>
          ) : null}

          {settingsIncomplete && !onboardingDismissed ? (
            <section
              aria-label="Configuração inicial da oficina"
              className="no-print mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <Wrench className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-medium">Configure os dados da oficina</p>
                  <p className="text-xs text-amber-800">
                    Cadastre a Razão Social, CNPJ, endereço e telefone para preencher corretamente o
                    cabeçalho de impressão e PDF das Ordens de Serviço.
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Button variant="primary" size="sm" onClick={handleOpenSettings}>
                  Configurar dados da oficina
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setOnboardingDismissed(true)}
                  className="text-amber-900 hover:bg-amber-100"
                >
                  Dispensar
                </Button>
              </div>
            </section>
          ) : null}

          {activeScreen === "dashboard" ? <DashboardPage onNavigate={handleNavigate} /> : null}
          {activeScreen === "service_orders" ? (
            <ServiceOrdersPage
              onPrintOrder={handleOpenPrintOrder}
              initialContext={navContext}
              onConsumeContext={handleConsumeContext}
            />
          ) : null}
          {activeScreen === "clients" ? (
            <ClientsPage
              onNavigate={handleNavigate}
              initialContext={navContext}
              onConsumeContext={handleConsumeContext}
            />
          ) : null}
          {activeScreen === "vehicles" ? (
            <VehiclesPage
              onNavigate={handleNavigate}
              initialContext={navContext}
              onConsumeContext={handleConsumeContext}
            />
          ) : null}
        </AppLayout>

        <ServiceOrderPrintModal
          detail={printDetail}
          workshop={workshopSettings}
          onClose={() => setPrintDetail(null)}
          onOpenSettings={handleOpenSettings}
          layout={printLayout}
          onLayoutChange={handlePrintLayoutChange}
          printedAt={printedAt}
          onRefreshPrintedAt={handleRefreshPrintedAt}
        />

        <WorkshopSettingsModal
          open={settingsModalOpen}
          settings={workshopSettings}
          onClose={() => setSettingsModalOpen(false)}
          onSaved={(updated) => {
            setWorkshopSettings(updated);
            setSettingsStatus("loaded");
            setSettingsError(null);
          }}
        />
      </div>

      {printDetail ? (
        <div className="hidden print:block print-only-root">
          <ServiceOrderPrintView
            detail={printDetail}
            workshop={workshopSettings}
            layout={printLayout}
            printedAt={printedAt}
          />
        </div>
      ) : null}
    </>
  );
}

function App() {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}

export default App;
