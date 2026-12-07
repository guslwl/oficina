import type { UpdateWorkshopSettingsInput, WorkshopSettings } from "../types/settings";
import { invokeCommand } from "./client";

export function getWorkshopSettings(): Promise<WorkshopSettings> {
  return invokeCommand<WorkshopSettings>("get_workshop_settings");
}

export function updateWorkshopSettings(
  input: UpdateWorkshopSettingsInput,
): Promise<WorkshopSettings> {
  return invokeCommand<WorkshopSettings>("update_workshop_settings", { input });
}
