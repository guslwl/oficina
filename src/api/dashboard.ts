import type { DashboardSummary } from "../types/dashboard";
import { invokeCommand } from "./client";

export function getDashboardSummary(): Promise<DashboardSummary> {
  return invokeCommand<DashboardSummary>("get_dashboard_summary");
}
