import type { DatabaseStatus } from "../types/database";
import { invokeCommand } from "./client";

export function getDatabaseStatus(): Promise<DatabaseStatus | null> {
  return invokeCommand<DatabaseStatus | null>("get_database_status");
}

export function pickDatabaseFile(): Promise<string | null> {
  return invokeCommand<string | null>("pick_database_file");
}

export function pickNewDatabaseFile(): Promise<string | null> {
  return invokeCommand<string | null>("pick_new_database_file");
}

export function switchDatabase(path: string): Promise<DatabaseStatus> {
  return invokeCommand<DatabaseStatus>("switch_database", { path });
}

export function createDatabase(path: string): Promise<DatabaseStatus> {
  return invokeCommand<DatabaseStatus>("create_database", { path });
}

export function resetToDefaultDatabase(): Promise<DatabaseStatus> {
  return invokeCommand<DatabaseStatus>("reset_to_default_database");
}

export function removeRecentDatabase(path: string): Promise<DatabaseStatus> {
  return invokeCommand<DatabaseStatus>("remove_recent_database", { path });
}

export function openDatabaseFolder(): Promise<void> {
  return invokeCommand<void>("open_database_folder");
}
