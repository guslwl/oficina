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

export interface DataChangedEvent {
  entity: string;
  action: string;
  entityId: number | null;
  source: string;
}
