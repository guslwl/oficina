import type { Client } from "./client";
import type { Vehicle } from "./vehicle";

export type ServiceOrderStatus =
  | "open"
  | "in_progress"
  | "waiting_parts"
  | "completed"
  | "canceled";

export type ServiceOrderItemKind = "service" | "part";
export type ServiceSide = "right" | "left" | "both";
export type ServicePosition = "front" | "rear";

export interface ServiceOrderItemDetails {
  side?: ServiceSide | null;
  position?: ServicePosition | null;
  customerSupplied?: boolean;
  isUsed?: boolean;
}

export interface ServiceOrder {
  id: number;
  vehicleId: number;
  status: ServiceOrderStatus;
  description: string;
  diagnosis: string | null;
  discountCents: number;
  footerNotes: string | null;
  openedAt: string;
  dueAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  archivedAt: string | null;
}

export interface ServiceOrderItem extends ServiceOrderItemDetails {
  id: number;
  serviceOrderId: number;
  parentItemId?: number | null;
  kind: ServiceOrderItemKind;
  description: string;
  quantity: number;
  unitPriceCents: number;
  discountCents: number;
}

export interface ServiceOrderItemInput extends ServiceOrderItemDetails {
  kind: ServiceOrderItemKind;
  description: string;
  quantity: number;
  unitPriceCents: number;
  discountCents?: number | null;
  parentItemId?: number | null;
  parentItemIndex?: number | null;
}

export interface ServiceOrderTotals {
  grossItemsCents: number;
  itemsDiscountCents: number;
  itemsSubtotalCents: number;
  orderDiscountCents: number;
  totalCents: number;
  servicesTotalCents: number;
  partsTotalCents: number;
}

export interface ServiceOrderListItem {
  id: number;
  vehicleId: number;
  vehiclePlate: string;
  vehicleBrand: string;
  vehicleModel: string;
  clientId: number;
  clientName: string;
  status: ServiceOrderStatus;
  description: string;
  discountCents: number;
  totalCents: number;
  openedAt: string;
  dueAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  archivedAt: string | null;
}

export interface ServiceOrderDetail {
  order: ServiceOrder;
  vehicle: Vehicle;
  client: Client;
  items: ServiceOrderItem[];
  totals: ServiceOrderTotals;
}

export interface CreateServiceOrderInput {
  vehicleId: number;
  description: string;
  diagnosis?: string | null;
  discountCents?: number | null;
  footerNotes?: string | null;
  dueAt?: string | null;
  items: ServiceOrderItemInput[];
}

export interface UpdateServiceOrderInput {
  vehicleId?: number | null;
  status: ServiceOrderStatus;
  description: string;
  diagnosis?: string | null;
  discountCents: number;
  footerNotes?: string | null;
  dueAt?: string | null;
  items?: ServiceOrderItemInput[];
}

export type ServiceHistoryVehicleMatch = "same_vehicle" | "same_model" | "same_brand" | "none";

export interface ServiceHistoryPartSuggestion {
  description: string;
  quantity: number;
  unitPriceCents: number;
}

export interface ServiceHistorySuggestion {
  serviceItemId: number;
  serviceOrderId: number;
  openedAt: string;
  vehicleId: number;
  vehiclePlate: string;
  vehicleBrand: string;
  vehicleModel: string;
  vehicleYear: number | null;
  description: string;
  laborPriceCents: number;
  parts: ServiceHistoryPartSuggestion[];
  vehicleMatch: ServiceHistoryVehicleMatch;
  usageCount: number;
}
