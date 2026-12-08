import { mockIPC } from "@tauri-apps/api/mocks";
import { describe, expect, it } from "vitest";
import { AppError } from "../types/error";
import { parseAppError } from "./client";
import { archiveClient, listClients, unarchiveClient } from "./clients";
import { getDashboardSummary } from "./dashboard";
import {
  addServiceOrderItem,
  listServiceOrders,
  searchServiceHistory,
  unarchiveServiceOrder,
  updateServiceOrderStatus,
} from "./serviceOrders";
import { getWorkshopSettings, updateWorkshopSettings } from "./settings";
import { createVehicle, listVehicles, unarchiveVehicle } from "./vehicles";

describe("API client and Tauri IPC wrappers", () => {
  it("parses structured ErrorPayload objects and JSON strings into AppError", () => {
    const fromObj = parseAppError({
      code: "VALIDATION_ERROR",
      message: "Placa inválida",
      field: "plate",
    });
    expect(fromObj).toBeInstanceOf(AppError);
    expect(fromObj.code).toBe("VALIDATION_ERROR");
    expect(fromObj.field).toBe("plate");
    expect(fromObj.message).toBe("Placa inválida");

    const fromJson = parseAppError(
      JSON.stringify({ code: "CONFLICT", message: "Placa duplicada", field: "plate" }),
    );
    expect(fromJson).toBeInstanceOf(AppError);
    expect(fromJson.code).toBe("CONFLICT");
    expect(fromJson.field).toBe("plate");

    const fromPlain = parseAppError("Falha de comunicação");
    expect(fromPlain.code).toBe("INTERNAL_ERROR");
    expect(fromPlain.message).toBe("Falha de comunicação");
  });

  it("throws AppError when Tauri IPC command rejects with ErrorPayload", async () => {
    mockIPC((cmd) => {
      if (cmd === "archive_client") {
        throw {
          code: "CONFLICT",
          message: "Não é possível arquivar o cliente enquanto houver veículos ativos vinculados.",
        };
      }
      return null;
    });

    await expect(archiveClient(1)).rejects.toMatchObject({
      name: "AppError",
      code: "CONFLICT",
      message: "Não é possível arquivar o cliente enquanto houver veículos ativos vinculados.",
    });
  });

  it("passes camelCase IPC parameters matching Rust Tauri commands", async () => {
    const captured: Array<{ cmd: string; args: unknown }> = [];

    mockIPC((cmd, args) => {
      captured.push({ cmd, args });
      if (cmd === "list_clients") return [];
      if (cmd === "list_vehicles") return [];
      if (cmd === "get_workshop_settings") {
        return {
          id: 1,
          legalName: "Oficina Teste Ltda",
          tradeName: null,
          cnpj: "00.000.000/0001-00",
          address: "Rua A, 100",
          phone: "11999999999",
          email: null,
          updatedAt: "2026-12-07T00:00:00Z",
        };
      }
      if (cmd === "update_workshop_settings") {
        return {
          id: 1,
          legalName: "Oficina Atualizada Ltda",
          tradeName: null,
          cnpj: "11.111.111/0001-11",
          address: "Av B, 200",
          phone: "11988888888",
          email: null,
          updatedAt: "2026-12-07T01:00:00Z",
        };
      }
      if (cmd === "create_vehicle") {
        return {
          id: 10,
          clientId: 2,
          plate: "ABC1D23",
          brand: "Fiat",
          model: "Uno",
          year: 2020,
          color: null,
          mileage: null,
          notes: null,
          createdAt: "2026-12-07T00:00:00Z",
          updatedAt: "2026-12-07T00:00:00Z",
          archivedAt: null,
        };
      }
      if (cmd === "add_service_order_item" || cmd === "update_service_order_status") {
        return {};
      }
      if (cmd === "get_dashboard_summary") {
        return {
          openCount: 1,
          inProgressCount: 0,
          waitingPartsCount: 0,
          completedCount: 0,
          activeClientsCount: 1,
          activeVehiclesCount: 1,
          recentOrders: [],
        };
      }
      return null;
    });

    await listClients("João");
    await listVehicles({ clientId: 2, search: "ABC" });
    await getWorkshopSettings();
    await updateWorkshopSettings({
      legalName: "Oficina Atualizada Ltda",
      tradeName: null,
      cnpj: "11.111.111/0001-11",
      address: "Av B, 200",
      phone: "11988888888",
      email: null,
    });
    await createVehicle({
      clientId: 2,
      plate: "ABC1D23",
      brand: "Fiat",
      model: "Uno",
    });
    await addServiceOrderItem(5, {
      kind: "service",
      description: "Alinhamento",
      quantity: 1,
      unitPriceCents: 12000,
      discountCents: 0,
    });
    await updateServiceOrderStatus(5, "completed");
    await getDashboardSummary();

    expect(captured).toContainEqual({ cmd: "list_clients", args: { search: "João" } });
    expect(captured).toContainEqual({
      cmd: "list_vehicles",
      args: { clientId: 2, search: "ABC" },
    });
    expect(captured).toContainEqual({
      cmd: "add_service_order_item",
      args: {
        serviceOrderId: 5,
        input: {
          kind: "service",
          description: "Alinhamento",
          quantity: 1,
          unitPriceCents: 12000,
          discountCents: 0,
        },
      },
    });
    expect(captured).toContainEqual({
      cmd: "update_service_order_status",
      args: { id: 5, status: "completed" },
    });
  });

  it("supports includeArchived and unarchive commands across clients, vehicles, and service orders", async () => {
    const captured: Array<{ cmd: string; args: unknown }> = [];

    mockIPC((cmd, args) => {
      captured.push({ cmd, args });
      if (cmd === "list_clients" || cmd === "list_vehicles" || cmd === "list_service_orders") {
        return [];
      }
      if (cmd === "unarchive_client") {
        return {
          id: 1,
          name: "Restaurado",
          phone: "",
          document: null,
          email: null,
          notes: null,
          createdAt: "2026-12-07T00:00:00Z",
          updatedAt: "2026-12-07T01:00:00Z",
          archivedAt: null,
        };
      }
      if (cmd === "unarchive_vehicle") {
        throw {
          code: "CONFLICT",
          message:
            "Não é possível desarquivar o veículo enquanto o cliente vinculado estiver arquivado. Desarquive o cliente primeiro.",
        };
      }
      if (cmd === "unarchive_service_order") {
        return {
          id: 9,
          vehicleId: 2,
          status: "open",
          description: "OS restaurada",
          diagnosis: null,
          discountCents: 0,
          footerNotes: null,
          openedAt: "2026-12-07T00:00:00Z",
          dueAt: null,
          completedAt: null,
          updatedAt: "2026-12-07T01:00:00Z",
          archivedAt: null,
        };
      }
      return null;
    });

    await listClients("João", true);
    await listVehicles({ clientId: 2, search: "ABC", includeArchived: true });
    await listServiceOrders({ status: "open", includeArchived: true });
    const restoredClient = await unarchiveClient(1);
    expect(restoredClient.archivedAt).toBeNull();

    await expect(unarchiveVehicle(2)).rejects.toMatchObject({
      name: "AppError",
      code: "CONFLICT",
    });

    const restoredOrder = await unarchiveServiceOrder(9);
    expect(restoredOrder.id).toBe(9);

    expect(captured).toContainEqual({
      cmd: "list_clients",
      args: { search: "João", includeArchived: true },
    });
    expect(captured).toContainEqual({
      cmd: "list_vehicles",
      args: { clientId: 2, search: "ABC", includeArchived: true },
    });
    expect(captured).toContainEqual({
      cmd: "list_service_orders",
      args: { status: "open", search: null, includeArchived: true },
    });
    expect(captured).toContainEqual({ cmd: "unarchive_client", args: { id: 1 } });
    expect(captured).toContainEqual({ cmd: "unarchive_vehicle", args: { id: 2 } });
    expect(captured).toContainEqual({ cmd: "unarchive_service_order", args: { id: 9 } });
  });

  it("serializes searchServiceHistory parameters", async () => {
    const captured: Array<{ cmd: string; args: unknown }> = [];
    mockIPC((cmd, args) => {
      captured.push({ cmd, args });
      if (cmd === "search_service_history") {
        return [];
      }
      return null;
    });

    await searchServiceHistory({
      query: "  troca de óleo  ",
      vehicleId: 12,
      excludeOrderId: 99,
      limit: 5,
    });
    await searchServiceHistory({ query: "freio" });

    expect(captured).toEqual([
      {
        cmd: "search_service_history",
        args: {
          query: "troca de óleo",
          vehicleId: 12,
          excludeOrderId: 99,
          limit: 5,
        },
      },
      {
        cmd: "search_service_history",
        args: {
          query: "freio",
          vehicleId: null,
          excludeOrderId: null,
          limit: null,
        },
      },
    ]);
  });
});
