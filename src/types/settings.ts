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
