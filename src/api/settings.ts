import type { UpdateWorkshopSettingsInput, WorkshopSettings } from "../types/settings";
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
