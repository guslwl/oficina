export interface WorkshopSettings {
  id: number;
  legalName: string;
  tradeName: string | null;
  cnpj: string;
  address: string;
  phone: string;
  email: string | null;
  updatedAt: string;
}

export interface UpdateWorkshopSettingsInput {
  legalName: string;
  tradeName: string | null;
  cnpj: string;
  address: string;
  phone: string;
  email: string | null;
}

export interface McpServerStatus {
  enabled: boolean;
  port: number;
  readOnly: boolean;
  running: boolean;
  url: string;
  lastError: string | null;
}

export interface UpdateMcpSettingsInput {
  enabled: boolean;
  port: number;
  readOnly: boolean;
}

export interface PortalServerStatus {
  enabled: boolean;
  port: number;
  running: boolean;
  url: string;
  hasPassword: boolean;
  lastError: string | null;
}

export interface UpdatePortalSettingsInput {
  enabled: boolean;
  port: number;
  password?: string | null;
}

export interface DataChangedEvent {
  entity: string;
  action: string;
  entityId: number | null;
  source: string;
}

export type CloudSyncStateKind =
  | "disabled"
  | "unconfigured"
  | "up_to_date"
  | "local_ahead"
  | "remote_ahead"
  | "remote_missing"
  | "conflict"
  | "error";

export interface CloudSyncStatus {
  enabled: boolean;
  configured: boolean;
  endpointUrl: string;
  region: string;
  bucket: string;
  objectKey: string;
  accessKeyId: string;
  hasSecretAccessKey: boolean;
  autoPullOnStartup: boolean;
  autoPushEnabled: boolean;
  syncing: boolean;
  state: CloudSyncStateKind;
  lastSyncedAt: string | null;
  lastSyncedEtag: string | null;
  remoteEtag: string | null;
  lastError: string | null;
}

export interface UpdateCloudSyncSettingsInput {
  enabled: boolean;
  endpointUrl: string;
  region: string;
  bucket: string;
  objectKey: string;
  accessKeyId: string;
  secretAccessKey?: string | null;
  autoPullOnStartup: boolean;
  autoPushEnabled: boolean;
}

export interface CloudSyncTestResult {
  ok: boolean;
  objectExists: boolean;
  remoteEtag: string | null;
  message: string;
}

export type CloudSyncActionKind = "pushed" | "pulled" | "noop" | "conflict";

export interface CloudSyncActionResult {
  action: CloudSyncActionKind;
  message: string;
  databaseReloaded: boolean;
  backupPath: string | null;
  status: CloudSyncStatus;
}
