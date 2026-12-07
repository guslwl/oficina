import type { Vehicle, VehicleInput, VehicleWithClient } from "../types/vehicle";
import { invokeCommand } from "./client";

export interface ListVehiclesParams {
  clientId?: number | null;
  search?: string;
}

export function listVehicles(params?: ListVehiclesParams): Promise<VehicleWithClient[]> {
  return invokeCommand<VehicleWithClient[]>("list_vehicles", {
    clientId: params?.clientId ?? null,
    search: params?.search?.trim() ? params.search.trim() : null,
  });
}

export function getVehicle(id: number): Promise<Vehicle> {
  return invokeCommand<Vehicle>("get_vehicle", { id });
}

export function createVehicle(input: VehicleInput): Promise<Vehicle> {
  return invokeCommand<Vehicle>("create_vehicle", { input });
}

export function updateVehicle(id: number, input: VehicleInput): Promise<Vehicle> {
  return invokeCommand<Vehicle>("update_vehicle", { id, input });
}

export function archiveVehicle(id: number): Promise<void> {
  return invokeCommand<void>("archive_vehicle", { id });
}
