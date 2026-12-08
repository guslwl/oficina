import type {
  McpServerStatus,
  PortalServerStatus,
  UpdateMcpSettingsInput,
  UpdatePortalSettingsInput,
  UpdateWorkshopSettingsInput,
  WorkshopSettings,
} from "../types/settings";
import type { IntegrationBalanceResult } from "../types/vehicle";
import { invokeCommand } from "./client";

export function getWorkshopSettings(): Promise<WorkshopSettings> {
  return invokeCommand<WorkshopSettings>("get_workshop_settings");
}

export function updateWorkshopSettings(
  input: UpdateWorkshopSettingsInput,
): Promise<WorkshopSettings> {
  return invokeCommand<WorkshopSettings>("update_workshop_settings", { input });
}

export function getSimplesApiKey(): Promise<string | null> {
  return invokeCommand<string | null>("get_simples_api_key");
}

export function setSimplesApiKey(apiKey: string | null): Promise<string | null> {
  return invokeCommand<string | null>("set_simples_api_key", { apiKey });
}

export function getIntegrationBalance(
  apiKey?: string | null,
): Promise<IntegrationBalanceResult | null> {
  return invokeCommand<IntegrationBalanceResult | null>("get_integration_balance", {
    apiKey: apiKey ?? null,
  });
}

export function getMcpServerStatus(): Promise<McpServerStatus | null> {
  return invokeCommand<McpServerStatus | null>("get_mcp_server_status");
}

export function updateMcpSettings(input: UpdateMcpSettingsInput): Promise<McpServerStatus> {
  return invokeCommand<McpServerStatus>("update_mcp_settings", { input });
}

export function getPortalServerStatus(): Promise<PortalServerStatus | null> {
  return invokeCommand<PortalServerStatus | null>("get_portal_server_status");
}

export function updatePortalSettings(
  input: UpdatePortalSettingsInput,
): Promise<PortalServerStatus> {
  return invokeCommand<PortalServerStatus>("update_portal_settings", { input });
}
