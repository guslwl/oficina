import type { Client } from "../types/client";
import type {
  ServiceOrder,
  ServiceOrderDetail,
  ServiceOrderItem,
  ServiceOrderListItem,
  ServiceOrderStatus,
  ServiceOrderTotals,
} from "../types/serviceOrder";
import type { WorkshopSettings } from "../types/settings";
import type { Vehicle } from "../types/vehicle";

export type {
  Client,
  ServiceOrder,
  ServiceOrderDetail,
  ServiceOrderItem,
  ServiceOrderListItem,
  ServiceOrderStatus,
  ServiceOrderTotals,
  Vehicle,
  WorkshopSettings,
};

export interface PortalHealthResponse {
  status: string;
  service: string;
  readOnly: boolean;
}

export interface PortalSessionResponse {
  authenticated: boolean;
}

export interface PortalLoginInput {
  password: string;
  rememberMe: boolean;
}

export interface PortalErrorPayload {
  code?: string;
  message?: string;
  retryAfterSeconds?: number;
}

export interface PortalServiceOrderListResponse {
  items: ServiceOrderListItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export interface PortalServiceOrderQuery {
  search?: string;
  status?: ServiceOrderStatus | "";
  page?: number;
  limit?: number;
}
