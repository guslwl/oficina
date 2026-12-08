import type {
  CreateServiceOrderInput,
  ServiceHistorySuggestion,
  ServiceOrder,
  ServiceOrderDetail,
  ServiceOrderItemInput,
  ServiceOrderListItem,
  ServiceOrderStatus,
  UpdateServiceOrderInput,
} from "../types/serviceOrder";
import { invokeCommand } from "./client";

export interface ListServiceOrdersParams {
  status?: ServiceOrderStatus | null;
  search?: string;
  includeArchived?: boolean;
}

export function listServiceOrders(
  params?: ListServiceOrdersParams,
): Promise<ServiceOrderListItem[]> {
  return invokeCommand<ServiceOrderListItem[]>("list_service_orders", {
    status: params?.status ?? null,
    search: params?.search?.trim() ? params.search.trim() : null,
    ...(params?.includeArchived ? { includeArchived: true } : {}),
  });
}

export function getServiceOrderDetail(id: number): Promise<ServiceOrderDetail> {
  return invokeCommand<ServiceOrderDetail>("get_service_order_detail", { id });
}

export function createServiceOrder(input: CreateServiceOrderInput): Promise<ServiceOrderDetail> {
  return invokeCommand<ServiceOrderDetail>("create_service_order", { input });
}

export function updateServiceOrder(
  id: number,
  input: UpdateServiceOrderInput,
): Promise<ServiceOrderDetail> {
  return invokeCommand<ServiceOrderDetail>("update_service_order", { id, input });
}

export function updateServiceOrderStatus(
  id: number,
  status: ServiceOrderStatus,
): Promise<ServiceOrder> {
  return invokeCommand<ServiceOrder>("update_service_order_status", { id, status });
}

export function archiveServiceOrder(id: number): Promise<void> {
  return invokeCommand<void>("archive_service_order", { id });
}

export function unarchiveServiceOrder(id: number): Promise<ServiceOrder> {
  return invokeCommand<ServiceOrder>("unarchive_service_order", { id });
}

export function addServiceOrderItem(
  serviceOrderId: number,
  input: ServiceOrderItemInput,
): Promise<ServiceOrderDetail> {
  return invokeCommand<ServiceOrderDetail>("add_service_order_item", { serviceOrderId, input });
}

export function updateServiceOrderItem(
  itemId: number,
  input: ServiceOrderItemInput,
): Promise<ServiceOrderDetail> {
  return invokeCommand<ServiceOrderDetail>("update_service_order_item", { itemId, input });
}

export function removeServiceOrderItem(itemId: number): Promise<ServiceOrderDetail> {
  return invokeCommand<ServiceOrderDetail>("remove_service_order_item", { itemId });
}

export interface SearchServiceHistoryParams {
  query: string;
  vehicleId?: number | null;
  excludeOrderId?: number | null;
  limit?: number;
}

export function searchServiceHistory(
  params: SearchServiceHistoryParams,
): Promise<ServiceHistorySuggestion[]> {
  return invokeCommand<ServiceHistorySuggestion[]>("search_service_history", {
    query: params.query.trim(),
    vehicleId: params.vehicleId ?? null,
    excludeOrderId: params.excludeOrderId ?? null,
    limit: params.limit ?? null,
  });
}
