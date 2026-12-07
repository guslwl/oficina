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
