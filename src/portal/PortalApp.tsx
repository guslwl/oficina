import { useCallback, useEffect, useState } from "react";
import { getSession, getWorkshop, logout, PortalApiError, setUnauthorizedHandler } from "./api";
import { LoginView } from "./components/LoginView";
import { OrderDetailView } from "./components/OrderDetailView";
import { OrderListView } from "./components/OrderListView";
import type { WorkshopSettings } from "./types";

type AuthState = "checking" | "unauthenticated" | "authenticated";

export function PortalApp() {
  const [authState, setAuthState] = useState<AuthState>("checking");
  const [sessionExpiredMessage, setSessionExpiredMessage] = useState<string | null>(null);
  const [workshop, setWorkshop] = useState<WorkshopSettings | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);

  const handleUnauthorized = useCallback(() => {
    setAuthState("unauthenticated");
    setSelectedOrderId(null);
    setWorkshop(null);
    setSessionExpiredMessage("Sessão expirada. Faça login novamente.");
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(handleUnauthorized);
    return () => {
      setUnauthorizedHandler(null);
    };
  }, [handleUnauthorized]);

  const loadWorkshop = useCallback(async () => {
    try {
      const settings = await getWorkshop();
      setWorkshop(settings);
    } catch (err) {
      if (err instanceof PortalApiError && err.status === 401) {
        return;
      }
      // Keep default fallback title if workshop settings fail transiently
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const session = await getSession();
        if (!active) {
          return;
        }
        if (session.authenticated) {
          setAuthState("authenticated");
          setSessionExpiredMessage(null);
          void loadWorkshop();
        } else {
          setAuthState("unauthenticated");
        }
      } catch {
        if (active) {
          setAuthState("unauthenticated");
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [loadWorkshop]);

  const handleLoginSuccess = useCallback(() => {
    setSessionExpiredMessage(null);
    setSelectedOrderId(null);
    setAuthState("authenticated");
    void loadWorkshop();
  }, [loadWorkshop]);

  const handleLogout = useCallback(async () => {
    try {
      await logout();
    } catch {
      // Clear local session state regardless of transient network error
    }
    setAuthState("unauthenticated");
    setSelectedOrderId(null);
    setWorkshop(null);
    setSessionExpiredMessage(null);
  }, []);

  if (authState === "checking") {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50 px-4 text-sm text-slate-600">
        Verificando sessão...
      </div>
    );
  }

  if (authState === "unauthenticated") {
    return (
      <LoginView
        sessionExpiredMessage={sessionExpiredMessage}
        onLoginSuccess={handleLoginSuccess}
      />
    );
  }

  if (selectedOrderId !== null) {
    return (
      <OrderDetailView
        orderId={selectedOrderId}
        workshop={workshop}
        onBack={() => setSelectedOrderId(null)}
      />
    );
  }

  return (
    <OrderListView
      workshop={workshop}
      onSelectOrder={(orderId) => setSelectedOrderId(orderId)}
      onLogout={() => void handleLogout()}
    />
  );
}

export default PortalApp;
