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
