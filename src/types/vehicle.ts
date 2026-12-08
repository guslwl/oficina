export interface Vehicle {
  id: number;
  clientId: number;
  plate: string;
  brand: string;
  model: string;
  year: number | null;
  color: string | null;
  mileage: number | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
}

export interface VehicleWithClient extends Vehicle {
  clientName: string;
}

export interface VehicleInput {
  clientId: number;
  plate: string;
  brand: string;
  model: string;
  year?: number | null;
  color?: string | null;
  mileage?: number | null;
  notes?: string | null;
}

export interface IntegrationBalance {
  balanceCents: number;
  balanceFormatted: string;
  lowBalanceThresholdCents: number | null;
  lowBalanceAlertEnabled: boolean;
  isLowBalance: boolean;
}

export type IntegrationBalanceResult =
  | ({ status: "ok" } & IntegrationBalance)
  | { status: "not_configured" };

export interface PlateLookupFoundResult {
  status: "found";
  plate: string;
  brand: string | null;
  model: string | null;
  year: number | null;
  color: string | null;
  cached: boolean;
  balance?: IntegrationBalance | null;
}

export type PlateLookupResult =
  | PlateLookupFoundResult
  | {
      status: "not_found";
      plate: string;
      cached: boolean;
      balance?: IntegrationBalance | null;
    }
  | {
      status: "not_configured";
    };
