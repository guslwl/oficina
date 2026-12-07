import { useEffect, useState } from "react";
import "./App.css";
import { getWorkshopSettings } from "./api/settings";
import { AppLayout } from "./components/layout/AppLayout";
import type { AppScreen } from "./components/layout/Sidebar";
import { ServiceOrderPrintModal } from "./components/print/ServiceOrderPrintModal";
import { ServiceOrderPrintView } from "./components/print/ServiceOrderPrintView";
import { WorkshopSettingsModal } from "./components/settings/WorkshopSettingsModal";
import { ClientsPage } from "./pages/ClientsPage";
import { DashboardPage } from "./pages/DashboardPage";
import { ServiceOrdersPage } from "./pages/ServiceOrdersPage";
import { VehiclesPage } from "./pages/VehiclesPage";
import type { ServiceOrderDetail } from "./types/serviceOrder";
import type { WorkshopSettings } from "./types/settings";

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

function App() {
  const [activeScreen, setActiveScreen] = useState<AppScreen>("dashboard");
  const [workshopSettings, setWorkshopSettings] =
    useState<WorkshopSettings>(DEFAULT_WORKSHOP_SETTINGS);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [printDetail, setPrintDetail] = useState<ServiceOrderDetail | null>(null);

  useEffect(() => {
    let mounted = true;
    getWorkshopSettings()
      .then((settings) => {
        if (mounted) {
          setWorkshopSettings(settings);
        }
      })
      .catch(() => {
        // Keep default empty workshop settings when backend is unavailable (e.g. partial mocks)
      });
    return () => {
      mounted = false;
    };
  }, []);

  const workshopDisplayName =
    workshopSettings.tradeName?.trim() || workshopSettings.legalName.trim() || "Oficina";

  return (
    <>
      <div className="no-print print:hidden">
        <AppLayout
          activeScreen={activeScreen}
          onNavigate={setActiveScreen}
          onOpenSettings={() => setSettingsModalOpen(true)}
          workshopName={workshopDisplayName}
        >
          {activeScreen === "dashboard" ? <DashboardPage onNavigate={setActiveScreen} /> : null}
          {activeScreen === "service_orders" ? (
            <ServiceOrdersPage onPrintOrder={setPrintDetail} />
          ) : null}
          {activeScreen === "clients" ? <ClientsPage /> : null}
          {activeScreen === "vehicles" ? <VehiclesPage /> : null}
        </AppLayout>

        <WorkshopSettingsModal
          open={settingsModalOpen}
          settings={workshopSettings}
          onClose={() => setSettingsModalOpen(false)}
          onSaved={(updated) => setWorkshopSettings(updated)}
        />

        <ServiceOrderPrintModal
          detail={printDetail}
          workshop={workshopSettings}
          onClose={() => setPrintDetail(null)}
        />
      </div>

      {printDetail ? (
        <div className="hidden print:block print-only-root">
          <ServiceOrderPrintView detail={printDetail} workshop={workshopSettings} />
        </div>
      ) : null}
    </>
  );
}

export default App;
