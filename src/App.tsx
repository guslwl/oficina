import { listen } from "@tauri-apps/api/event";
import { AlertCircle, AlertTriangle, Wrench } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { initializePreferences } from "./components/settings/AppearanceSettings";
import "./App.css";
import {
  createDatabase,
  getDatabaseStatus,
  openDatabaseFolder,
  pickDatabaseFile,
  pickNewDatabaseFile,
  removeRecentDatabase,
  resetToDefaultDatabase,
  switchDatabase,
} from "./api/database";
import { getCloudSyncStatus, getWorkshopSettings, syncCloudDatabase } from "./api/settings";
import { AppLayout } from "./components/layout/AppLayout";
import { type AppScreen, SCREEN_TITLES } from "./components/layout/Sidebar";
import {
  loadSavedPrintLayout,
  type ServiceOrderPrintLayout,
  savePrintLayout,
} from "./components/print/printLayout";
import { ServiceOrderPrintModal } from "./components/print/ServiceOrderPrintModal";
import { ServiceOrderPrintView } from "./components/print/ServiceOrderPrintView";
import {
  type SettingsTab,
  WorkshopSettingsModal,
} from "./components/settings/WorkshopSettingsModal";
import { Button } from "./components/ui/Button";
import { ToastProvider, useToast } from "./components/ui/Toast";
import { ClientsPage } from "./pages/ClientsPage";
import { DashboardPage } from "./pages/DashboardPage";
import { ServiceOrdersPage } from "./pages/ServiceOrdersPage";
import { VehiclesPage } from "./pages/VehiclesPage";
import type { DatabaseStatus } from "./types/database";
import { AppError } from "./types/error";
import type { NavigateHandler, ScreenNavigationContext } from "./types/navigation";
import type { ServiceOrderDetail } from "./types/serviceOrder";
import type { CloudSyncStatus, DataChangedEvent, WorkshopSettings } from "./types/settings";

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
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>("workshop");
  const [databaseStatus, setDatabaseStatus] = useState<DatabaseStatus | null>(null);
  const [databaseBusy, setDatabaseBusy] = useState(false);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus | null>(null);
  const [cloudSyncBusy, setCloudSyncBusy] = useState(false);
  const [dbSessionKey, setDbSessionKey] = useState(0);
  const [externalRefreshVersion, setExternalRefreshVersion] = useState(0);
  const [startupWarningDismissed, setStartupWarningDismissed] = useState(false);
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

  useEffect(() => {
    let cancelled = false;
    let refreshTimer: number | null = null;
    let unlisten: (() => void) | null = null;

    const scheduleRefresh = () => {
      if (refreshTimer !== null) {
        window.clearTimeout(refreshTimer);
      }
      refreshTimer = window.setTimeout(() => {
        refreshTimer = null;
        if (!cancelled && isMountedRef.current) {
          setExternalRefreshVersion((prev) => prev + 1);
        }
      }, 150);
    };

    try {
      void listen<DataChangedEvent>("oficina:data-changed", () => {
        if (!cancelled) {
          scheduleRefresh();
        }
      })
        .then((dispose) => {
          if (cancelled) {
            dispose();
          } else {
            unlisten = dispose;
          }
        })
        .catch(() => {
          // Ignore when Tauri event runtime is unavailable (e.g., jsdom tests)
        });
    } catch {
      // Ignore when Tauri event runtime is unavailable
    }

    return () => {
      cancelled = true;
      if (refreshTimer !== null) {
        window.clearTimeout(refreshTimer);
      }
      if (unlisten) {
        unlisten();
      }
    };
  }, []);

  const applyDatabaseChange = useCallback(
    (nextStatus: DatabaseStatus, successMessage: string) => {
      setDatabaseStatus(nextStatus);
      setStartupWarningDismissed(false);
      setDbSessionKey((prev) => prev + 1);
      setNavContext(null);
      setPrintDetail(null);
      setSettingsModalOpen(false);
      setOnboardingDismissed(false);
      void loadSettings();
      showToast({
        message: successMessage,
        variant: "success",
      });
    },
    [loadSettings, showToast],
  );

  useEffect(() => {
    let cancelled = false;
    let receivedStatus = false;
    let unlisten: (() => void) | undefined;

    const subscribe = async () => {
      try {
        const dispose = await listen<DatabaseStatus>("oficina:database-opened", ({ payload }) => {
          if (cancelled) return;
          receivedStatus = true;
          if (payload.startupWarning) {
            setDatabaseStatus(payload);
            setStartupWarningDismissed(false);
          } else {
            applyDatabaseChange(
              payload,
              `Banco de dados "${payload.fileName}" aberto com sucesso.`,
            );
          }
        });
        if (cancelled) {
          dispose();
          return;
        }
        unlisten = dispose;
      } catch {
        // Tauri events are unavailable in the browser preview.
      }
      if (cancelled || receivedStatus) return;
      try {
        const status = await getDatabaseStatus();
        if (!cancelled && !receivedStatus && status) setDatabaseStatus(status);
      } catch {
        // Keep the database switcher hidden when startup status is unavailable.
      }
    };

    void subscribe();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [applyDatabaseChange]);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    const subscribeCloud = async () => {
      try {
        const dispose = await listen<CloudSyncStatus>(
          "oficina:cloud-sync-status",
          ({ payload }) => {
            if (!cancelled && isMountedRef.current) {
              setCloudSyncStatus(payload);
            }
          },
        );
        if (cancelled) {
          dispose();
          return;
        }
        unlisten = dispose;
      } catch {
        // Ignore when Tauri events are unavailable (e.g., jsdom tests)
      }

      try {
        const status = await getCloudSyncStatus();
        if (!cancelled && isMountedRef.current && status) {
          setCloudSyncStatus(status);
        }
      } catch {
        // Ignore when cloud sync status is unavailable
      }
    };

    void subscribeCloud();
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const handleOpenExistingDatabase = useCallback(async () => {
    if (databaseBusy) {
      return;
    }
    setDatabaseBusy(true);
    try {
      const picked = await pickDatabaseFile();
      if (!picked || !isMountedRef.current) {
        return;
      }
      const nextStatus = await switchDatabase(picked);
      if (!isMountedRef.current) {
        return;
      }
      applyDatabaseChange(
        nextStatus,
        `Banco de dados "${nextStatus.fileName}" aberto com sucesso.`,
      );
    } catch (error) {
      if (!isMountedRef.current) {
        return;
      }
      showToast({
        message:
          error instanceof AppError
            ? error.message
            : "Não foi possível abrir o banco de dados selecionado.",
        variant: "error",
      });
    } finally {
      if (isMountedRef.current) {
        setDatabaseBusy(false);
      }
    }
  }, [databaseBusy, applyDatabaseChange, showToast]);

  const handleCreateNewDatabase = useCallback(async () => {
    if (databaseBusy) {
      return;
    }
    setDatabaseBusy(true);
    try {
      const picked = await pickNewDatabaseFile();
      if (!picked || !isMountedRef.current) {
        return;
      }
      const nextStatus = await createDatabase(picked);
      if (!isMountedRef.current) {
        return;
      }
      applyDatabaseChange(
        nextStatus,
        `Novo banco de dados "${nextStatus.fileName}" criado e aberto.`,
      );
    } catch (error) {
      if (!isMountedRef.current) {
        return;
      }
      showToast({
        message:
          error instanceof AppError
            ? error.message
            : "Não foi possível criar o novo banco de dados.",
        variant: "error",
      });
    } finally {
      if (isMountedRef.current) {
        setDatabaseBusy(false);
      }
    }
  }, [databaseBusy, applyDatabaseChange, showToast]);

  const handleSwitchDatabasePath = useCallback(
    async (path: string) => {
      if (databaseBusy) {
        return;
      }
      setDatabaseBusy(true);
      try {
        const nextStatus = await switchDatabase(path);
        if (!isMountedRef.current) {
          return;
        }
        applyDatabaseChange(
          nextStatus,
          `Banco de dados "${nextStatus.fileName}" aberto com sucesso.`,
        );
      } catch (error) {
        if (!isMountedRef.current) {
          return;
        }
        showToast({
          message:
            error instanceof AppError
              ? error.message
              : "Não foi possível abrir o banco de dados selecionado.",
          variant: "error",
        });
      } finally {
        if (isMountedRef.current) {
          setDatabaseBusy(false);
        }
      }
    },
    [databaseBusy, applyDatabaseChange, showToast],
  );

  const handleResetToDefaultDatabase = useCallback(async () => {
    if (databaseBusy) {
      return;
    }
    setDatabaseBusy(true);
    try {
      const nextStatus = await resetToDefaultDatabase();
      if (!isMountedRef.current) {
        return;
      }
      applyDatabaseChange(nextStatus, "Banco de dados padrão restaurado.");
    } catch (error) {
      if (!isMountedRef.current) {
        return;
      }
      showToast({
        message:
          error instanceof AppError
            ? error.message
            : "Não foi possível retornar para o banco de dados padrão.",
        variant: "error",
      });
    } finally {
      if (isMountedRef.current) {
        setDatabaseBusy(false);
      }
    }
  }, [databaseBusy, applyDatabaseChange, showToast]);

  const handleRemoveRecentDatabase = useCallback(
    async (path: string) => {
      if (databaseBusy) {
        return;
      }
      setDatabaseBusy(true);
      try {
        const nextStatus = await removeRecentDatabase(path);
        if (!isMountedRef.current) {
          return;
        }
        setDatabaseStatus(nextStatus);
      } catch (error) {
        if (!isMountedRef.current) {
          return;
        }
        showToast({
          message:
            error instanceof AppError
              ? error.message
              : "Não foi possível remover o item dos recentes.",
          variant: "error",
        });
      } finally {
        if (isMountedRef.current) {
          setDatabaseBusy(false);
        }
      }
    },
    [databaseBusy, showToast],
  );

  const handleOpenDatabaseFolder = useCallback(async () => {
    try {
      await openDatabaseFolder();
    } catch (error) {
      if (!isMountedRef.current) {
        return;
      }
      showToast({
        message:
          error instanceof AppError
            ? error.message
            : "Não foi possível abrir a pasta do banco de dados.",
        variant: "error",
      });
    }
  }, [showToast]);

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
    setSettingsInitialTab("workshop");
    setSettingsModalOpen(true);
  }, []);

  const handleOpenCloudSettings = useCallback(() => {
    setSettingsInitialTab("cloud");
    setSettingsModalOpen(true);
  }, []);

  const handleSyncCloud = useCallback(async () => {
    if (cloudSyncBusy) {
      return;
    }
    setCloudSyncBusy(true);
    try {
      const result = await syncCloudDatabase();
      if (!isMountedRef.current) {
        return;
      }
      setCloudSyncStatus(result.status);
      showToast({
        message: result.message,
        variant: result.action === "conflict" ? "info" : "success",
      });
      if (result.action === "conflict") {
        setSettingsInitialTab("cloud");
        setSettingsModalOpen(true);
      }
    } catch (error) {
      if (!isMountedRef.current) {
        return;
      }
      showToast({
        message:
          error instanceof AppError
            ? error.message
            : "Não foi possível sincronizar o banco com a nuvem.",
        variant: "error",
      });
    } finally {
      if (isMountedRef.current) {
        setCloudSyncBusy(false);
      }
    }
  }, [cloudSyncBusy, showToast]);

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
          databaseStatus={databaseStatus}
          databaseBusy={databaseBusy}
          onOpenExistingDatabase={handleOpenExistingDatabase}
          onCreateNewDatabase={handleCreateNewDatabase}
          onSwitchDatabasePath={handleSwitchDatabasePath}
          onResetToDefaultDatabase={handleResetToDefaultDatabase}
          onRemoveRecentDatabase={handleRemoveRecentDatabase}
          onOpenDatabaseFolder={handleOpenDatabaseFolder}
          cloudSyncStatus={cloudSyncStatus}
          cloudSyncBusy={cloudSyncBusy}
          onSyncCloud={handleSyncCloud}
          onOpenCloudSettings={handleOpenCloudSettings}
        >
          {databaseStatus?.startupWarning && !startupWarningDismissed ? (
            <div
              role="alert"
              className="no-print mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="font-medium">Aviso sobre o banco de dados</p>
                  <p className="text-xs text-amber-800">{databaseStatus.startupWarning}</p>
                </div>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setStartupWarningDismissed(true)}
                className="text-amber-900 hover:bg-amber-100"
              >
                Dispensar
              </Button>
            </div>
          ) : null}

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

          <div key={dbSessionKey}>
            {activeScreen === "dashboard" ? (
              <DashboardPage onNavigate={handleNavigate} refreshVersion={externalRefreshVersion} />
            ) : null}
            {activeScreen === "service_orders" ? (
              <ServiceOrdersPage
                onPrintOrder={handleOpenPrintOrder}
                initialContext={navContext}
                onConsumeContext={handleConsumeContext}
                refreshVersion={externalRefreshVersion}
              />
            ) : null}
            {activeScreen === "clients" ? (
              <ClientsPage
                onNavigate={handleNavigate}
                initialContext={navContext}
                onConsumeContext={handleConsumeContext}
                refreshVersion={externalRefreshVersion}
              />
            ) : null}
            {activeScreen === "vehicles" ? (
              <VehiclesPage
                onNavigate={handleNavigate}
                initialContext={navContext}
                onConsumeContext={handleConsumeContext}
                refreshVersion={externalRefreshVersion}
              />
            ) : null}
          </div>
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
          workshopAvailable={settingsStatus === "loaded"}
          settings={workshopSettings}
          initialTab={settingsInitialTab}
          onCloudSyncStatusChange={setCloudSyncStatus}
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
  useEffect(initializePreferences, []);
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}

export default App;
