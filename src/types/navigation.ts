import type { AppScreen } from "../components/layout/Sidebar";
import type { ServiceOrderStatus } from "./serviceOrder";

export interface ScreenNavigationContext {
  statusFilter?: ServiceOrderStatus | "";
  openOrderId?: number;
  openNewOrder?: boolean;
  search?: string;
  clientId?: number;
  vehicleId?: number;
}

export type NavigateHandler = (screen: AppScreen, context?: ScreenNavigationContext) => void;
