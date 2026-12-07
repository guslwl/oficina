import type { ServiceOrderListItem } from "./serviceOrder";

export interface DashboardSummary {
  openCount: number;
  inProgressCount: number;
  waitingPartsCount: number;
  completedCount: number;
  activeClientsCount: number;
  activeVehiclesCount: number;
  recentOrders: ServiceOrderListItem[];
}
