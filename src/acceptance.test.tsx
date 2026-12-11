import { mockIPC } from "@tauri-apps/api/mocks";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import App from "./App";
import type { Client, ClientInput } from "./types/client";
import type { DashboardSummary } from "./types/dashboard";
import type {
  CreateServiceOrderInput,
  ServiceOrder,
  ServiceOrderDetail,
  ServiceOrderItem,
  ServiceOrderItemInput,
  ServiceOrderListItem,
  ServiceOrderStatus,
  UpdateServiceOrderInput,
} from "./types/serviceOrder";
import type { UpdateWorkshopSettingsInput, WorkshopSettings } from "./types/settings";
import type { Vehicle, VehicleInput, VehicleWithClient } from "./types/vehicle";
import { computeServiceOrderTotals } from "./utils/money";

interface MockBackendState {
  settings: WorkshopSettings;
  clients: Client[];
  vehicles: Vehicle[];
  orders: ServiceOrder[];
  items: ServiceOrderItem[];
  nextClientId: number;
  nextVehicleId: number;
  nextOrderId: number;
  nextItemId: number;
}

function normalizePlateForMock(raw: string): string | null {
  const trimmed = raw.trim().toUpperCase();
  const compact = trimmed.length === 8 && trimmed[3] === "-" ? trimmed.replace("-", "") : trimmed;
  if (/^[A-Z]{3}[0-9]{4}$/.test(compact) || /^[A-Z]{3}[0-9][A-Z][0-9]{2}$/.test(compact)) {
    return compact;
  }
  return null;
}

function buildOrderDetail(state: MockBackendState, orderId: number): ServiceOrderDetail {
  const order = state.orders.find((o) => o.id === orderId && o.archivedAt === null);
  if (!order) {
    throw { code: "NOT_FOUND", message: "Ordem de serviço não encontrada." };
  }
  const vehicle = state.vehicles.find((v) => v.id === order.vehicleId && v.archivedAt === null);
  if (!vehicle) {
    throw { code: "NOT_FOUND", message: "Veículo não encontrado." };
  }
  const client = state.clients.find((c) => c.id === vehicle.clientId && c.archivedAt === null);
  if (!client) {
    throw { code: "NOT_FOUND", message: "Cliente não encontrado." };
  }
  const items = state.items.filter((i) => i.serviceOrderId === order.id);
  const totals = computeServiceOrderTotals(items, order.discountCents);
  return { order, vehicle, client, items, totals };
}

function buildOrderListItem(
  state: MockBackendState,
  order: ServiceOrder,
  includeArchived = false,
): ServiceOrderListItem {
  const vehicle = state.vehicles.find(
    (v) => v.id === order.vehicleId && (includeArchived || v.archivedAt === null),
  );
  if (!vehicle) {
    throw { code: "NOT_FOUND", message: "Veículo não encontrado." };
  }
  const client = state.clients.find(
    (c) => c.id === vehicle.clientId && (includeArchived || c.archivedAt === null),
  );
  if (!client) {
    throw { code: "NOT_FOUND", message: "Cliente não encontrado." };
  }
  const items = state.items.filter((i) => i.serviceOrderId === order.id);
  const totals = computeServiceOrderTotals(items, order.discountCents);
  return {
    id: order.id,
    vehicleId: vehicle.id,
    vehiclePlate: vehicle.plate,
    vehicleBrand: vehicle.brand,
    vehicleModel: vehicle.model,
    clientId: client.id,
    clientName: client.name,
    status: order.status,
    description: order.description,
    discountCents: order.discountCents,
    totalCents: totals.totalCents,
    openedAt: order.openedAt,
    dueAt: order.dueAt,
    completedAt: order.completedAt,
    updatedAt: order.updatedAt,
    archivedAt: order.archivedAt,
  };
}

function createStatefulMockIPC() {
  const state: MockBackendState = {
    settings: {
      id: 1,
      legalName: "Oficina Base Ltda",
      tradeName: "Oficina Base",
      cnpj: "12.345.678/0001-95",
      address: "Rua Base, 50",
      phone: "(11) 2222-3333",
      email: "contato@base.com.br",
      updatedAt: "2026-12-07T08:00:00Z",
    },
    clients: [
      {
        id: 1,
        name: "Mariana Costa",
        phone: "(11) 97777-1111",
        document: "529.982.247-25",
        email: "mariana@exemplo.com",
        notes: null,
        createdAt: "2026-12-01T10:00:00Z",
        updatedAt: "2026-12-01T10:00:00Z",
        archivedAt: null,
      },
    ],
    vehicles: [
      {
        id: 1,
        clientId: 1,
        plate: "ABC1D23",
        brand: "Fiat",
        model: "Pulse",
        year: 2023,
        color: "Cinza",
        mileage: 15000,
        notes: null,
        createdAt: "2026-12-01T10:00:00Z",
        updatedAt: "2026-12-01T10:00:00Z",
        archivedAt: null,
      },
    ],
    orders: [
      {
        id: 10,
        vehicleId: 1,
        status: "open",
        description: "Inspeção inicial",
        diagnosis: null,
        discountCents: 0,
        footerNotes: "Sem observações",
        openedAt: "2026-12-07T09:00:00Z",
        dueAt: null,
        completedAt: null,
        updatedAt: "2026-12-07T09:00:00Z",
        archivedAt: null,
      },
    ],
    items: [
      {
        id: 1,
        serviceOrderId: 10,
        kind: "service",
        description: "Check-up eletrônico",
        quantity: 1,
        unitPriceCents: 12000,
        discountCents: 0,
      },
    ],
    nextClientId: 2,
    nextVehicleId: 2,
    nextOrderId: 11,
    nextItemId: 2,
  };

  mockIPC((cmd, rawArgs) => {
    const args = (rawArgs ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "get_workshop_settings":
        return state.settings;
      case "update_workshop_settings": {
        const input = args.input as UpdateWorkshopSettingsInput;
        state.settings = {
          ...state.settings,
          legalName: input.legalName.trim(),
          tradeName: input.tradeName?.trim() || null,
          cnpj: input.cnpj.trim(),
          address: input.address.trim(),
          phone: input.phone.trim(),
          email: input.email?.trim() || null,
          updatedAt: "2026-12-07T12:00:00Z",
        };
        return state.settings;
      }
      case "get_dashboard_summary": {
        const activeOrders = state.orders.filter((o) => o.archivedAt === null);
        const summary: DashboardSummary = {
          openCount: activeOrders.filter((o) => o.status === "open").length,
          inProgressCount: activeOrders.filter((o) => o.status === "in_progress").length,
          waitingPartsCount: activeOrders.filter((o) => o.status === "waiting_parts").length,
          completedCount: activeOrders.filter((o) => o.status === "completed").length,
          activeClientsCount: state.clients.filter((c) => c.archivedAt === null).length,
          activeVehiclesCount: state.vehicles.filter((v) => v.archivedAt === null).length,
          recentOrders: activeOrders.slice(0, 5).map((o) => buildOrderListItem(state, o)),
        };
        return summary;
      }
      case "list_clients": {
        const term = typeof args.search === "string" ? args.search.trim().toLowerCase() : "";
        const includeArchived = args.includeArchived === true;
        return state.clients
          .filter(
            (c) =>
              (includeArchived || c.archivedAt === null) &&
              (!term ||
                c.name.toLowerCase().includes(term) ||
                c.phone.toLowerCase().includes(term) ||
                (c.document ?? "").toLowerCase().includes(term)),
          )
          .sort((a, b) => Number(a.archivedAt !== null) - Number(b.archivedAt !== null));
      }
      case "create_client": {
        const input = args.input as ClientInput;
        const created: Client = {
          id: state.nextClientId++,
          name: input.name.trim(),
          phone: (input.phone ?? "").trim(),
          document: input.document ?? null,
          email: input.email ?? null,
          notes: input.notes ?? null,
          createdAt: "2026-12-07T12:00:00Z",
          updatedAt: "2026-12-07T12:00:00Z",
          archivedAt: null,
        };
        state.clients.push(created);
        return created;
      }
      case "update_client": {
        const id = args.id as number;
        const input = args.input as ClientInput;
        const idx = state.clients.findIndex((c) => c.id === id && c.archivedAt === null);
        if (idx === -1) {
          throw { code: "NOT_FOUND", message: "Cliente não encontrado." };
        }
        state.clients[idx] = {
          ...state.clients[idx],
          name: input.name.trim(),
          phone: (input.phone ?? "").trim(),
          document: input.document ?? null,
          email: input.email ?? null,
          notes: input.notes ?? null,
          updatedAt: "2026-12-07T12:30:00Z",
        };
        return state.clients[idx];
      }
      case "archive_client": {
        const id = args.id as number;
        const hasActiveVehicle = state.vehicles.some(
          (v) => v.clientId === id && v.archivedAt === null,
        );
        if (hasActiveVehicle) {
          throw {
            code: "CONFLICT",
            message:
              "Não é possível arquivar o cliente enquanto houver veículos ativos vinculados.",
          };
        }
        const client = state.clients.find((c) => c.id === id && c.archivedAt === null);
        if (!client) {
          throw { code: "NOT_FOUND", message: "Cliente não encontrado." };
        }
        client.archivedAt = "2026-12-07T13:00:00Z";
        return null;
      }
      case "unarchive_client": {
        const id = args.id as number;
        const client = state.clients.find((c) => c.id === id && c.archivedAt !== null);
        if (!client) {
          throw { code: "NOT_FOUND", message: "Cliente arquivado não encontrado." };
        }
        client.archivedAt = null;
        return client;
      }
      case "list_vehicles": {
        const term = typeof args.search === "string" ? args.search.trim().toLowerCase() : "";
        const clientId = typeof args.clientId === "number" ? args.clientId : null;
        const includeArchived = args.includeArchived === true;
        const results: VehicleWithClient[] = [];
        for (const v of state.vehicles) {
          if (!includeArchived && v.archivedAt !== null) continue;
          const client = state.clients.find(
            (c) => c.id === v.clientId && (includeArchived || c.archivedAt === null),
          );
          if (!client) continue;
          if (clientId !== null && v.clientId !== clientId) continue;
          if (
            term &&
            !v.plate.toLowerCase().includes(term) &&
            !v.brand.toLowerCase().includes(term) &&
            !v.model.toLowerCase().includes(term) &&
            !client.name.toLowerCase().includes(term)
          ) {
            continue;
          }
          results.push({ ...v, clientName: client.name });
        }
        return results.sort(
          (a, b) => Number(a.archivedAt !== null) - Number(b.archivedAt !== null),
        );
      }
      case "create_vehicle": {
        const input = args.input as VehicleInput;
        const normalized = normalizePlateForMock(input.plate);
        if (!normalized) {
          throw { code: "VALIDATION_ERROR", field: "plate", message: "Placa inválida." };
        }
        if (state.vehicles.some((v) => v.plate === normalized)) {
          throw {
            code: "CONFLICT",
            field: "plate",
            message:
              "Já existe um veículo cadastrado com esta placa (inclusive em registros arquivados).",
          };
        }
        const created: Vehicle = {
          id: state.nextVehicleId++,
          clientId: input.clientId,
          plate: normalized,
          brand: input.brand.trim(),
          model: input.model.trim(),
          year: input.year ?? null,
          color: input.color ?? null,
          mileage: input.mileage ?? null,
          notes: input.notes ?? null,
          createdAt: "2026-12-07T12:00:00Z",
          updatedAt: "2026-12-07T12:00:00Z",
          archivedAt: null,
        };
        state.vehicles.push(created);
        return created;
      }
      case "update_vehicle": {
        const id = args.id as number;
        const input = args.input as VehicleInput;
        const idx = state.vehicles.findIndex((v) => v.id === id && v.archivedAt === null);
        if (idx === -1) {
          throw { code: "NOT_FOUND", message: "Veículo não encontrado." };
        }
        const normalized = normalizePlateForMock(input.plate);
        if (!normalized) {
          throw { code: "VALIDATION_ERROR", field: "plate", message: "Placa inválida." };
        }
        state.vehicles[idx] = {
          ...state.vehicles[idx],
          clientId: input.clientId,
          plate: normalized,
          brand: input.brand.trim(),
          model: input.model.trim(),
          year: input.year ?? null,
          color: input.color ?? null,
          mileage: input.mileage ?? null,
          notes: input.notes ?? null,
          updatedAt: "2026-12-07T12:30:00Z",
        };
        return state.vehicles[idx];
      }
      case "archive_vehicle": {
        const id = args.id as number;
        const hasActiveOrders = state.orders.some(
          (o) => o.vehicleId === id && o.archivedAt === null,
        );
        if (hasActiveOrders) {
          throw {
            code: "CONFLICT",
            message:
              "Não é possível arquivar o veículo enquanto houver ordens de serviço ativas vinculadas.",
          };
        }
        const vehicle = state.vehicles.find((v) => v.id === id && v.archivedAt === null);
        if (!vehicle) {
          throw { code: "NOT_FOUND", message: "Veículo não encontrado." };
        }
        vehicle.archivedAt = "2026-12-07T13:00:00Z";
        return null;
      }
      case "unarchive_vehicle": {
        const id = args.id as number;
        const vehicle = state.vehicles.find((v) => v.id === id && v.archivedAt !== null);
        if (!vehicle) {
          throw { code: "NOT_FOUND", message: "Veículo arquivado não encontrado." };
        }
        const parentClient = state.clients.find(
          (c) => c.id === vehicle.clientId && c.archivedAt === null,
        );
        if (!parentClient) {
          throw {
            code: "CONFLICT",
            message:
              "Não é possível desarquivar o veículo enquanto o cliente vinculado estiver arquivado. Desarquive o cliente primeiro.",
          };
        }
        vehicle.archivedAt = null;
        return vehicle;
      }
      case "list_service_orders": {
        const status = args.status as ServiceOrderStatus | null;
        const term = typeof args.search === "string" ? args.search.trim().toLowerCase() : "";
        const includeArchived = args.includeArchived === true;
        return state.orders
          .filter((o) => includeArchived || o.archivedAt === null)
          .filter((o) => !status || o.status === status)
          .map((o) => buildOrderListItem(state, o, includeArchived))
          .filter(
            (item) =>
              !term ||
              item.vehiclePlate.toLowerCase().includes(term) ||
              item.clientName.toLowerCase().includes(term) ||
              item.description.toLowerCase().includes(term),
          )
          .sort((a, b) => Number(a.archivedAt !== null) - Number(b.archivedAt !== null));
      }
      case "get_service_order_detail": {
        const id = args.id as number;
        return buildOrderDetail(state, id);
      }
      case "create_service_order": {
        const input = args.input as CreateServiceOrderInput;
        const orderId = state.nextOrderId++;
        const order: ServiceOrder = {
          id: orderId,
          vehicleId: input.vehicleId,
          status: "open",
          description: input.description.trim(),
          diagnosis: input.diagnosis ?? null,
          discountCents: input.discountCents ?? 0,
          footerNotes: input.footerNotes ?? null,
          openedAt: "2026-12-07T13:00:00Z",
          dueAt: input.dueAt ?? null,
          completedAt: null,
          updatedAt: "2026-12-07T13:00:00Z",
          archivedAt: null,
        };
        state.orders.push(order);
        const insertedIds: number[] = [];
        for (const itemInput of input.items) {
          const resolvedParentId =
            itemInput.parentItemIndex !== undefined && itemInput.parentItemIndex !== null
              ? (insertedIds[itemInput.parentItemIndex] ?? null)
              : (itemInput.parentItemId ?? null);
          const id = state.nextItemId++;
          state.items.push({
            id,
            serviceOrderId: orderId,
            parentItemId: resolvedParentId,
            kind: itemInput.kind,
            side: itemInput.side ?? null,
            position: itemInput.position ?? null,
            customerSupplied: itemInput.customerSupplied ?? false,
            isUsed: itemInput.isUsed ?? false,
            description: itemInput.description.trim(),
            quantity: itemInput.quantity,
            unitPriceCents: itemInput.unitPriceCents,
            discountCents: itemInput.discountCents ?? 0,
          });
          insertedIds.push(id);
        }
        return buildOrderDetail(state, orderId);
      }
      case "update_service_order": {
        const id = args.id as number;
        const input = args.input as UpdateServiceOrderInput;
        const order = state.orders.find((o) => o.id === id && o.archivedAt === null);
        if (!order) {
          throw { code: "NOT_FOUND", message: "Ordem de serviço não encontrada." };
        }
        order.vehicleId = input.vehicleId ?? order.vehicleId;
        order.status = input.status;
        order.description = input.description.trim();
        order.diagnosis = input.diagnosis ?? null;
        order.discountCents = input.discountCents;
        order.footerNotes = input.footerNotes ?? null;
        order.dueAt = input.dueAt ?? null;
        order.completedAt =
          input.status === "completed" ? (order.completedAt ?? "2026-12-07T14:00:00Z") : null;
        order.updatedAt = "2026-12-07T14:00:00Z";
        if (input.items) {
          state.items = state.items.filter((i) => i.serviceOrderId !== id);
          const insertedIds: number[] = [];
          for (const itemInput of input.items) {
            const resolvedParentId =
              itemInput.parentItemIndex !== undefined && itemInput.parentItemIndex !== null
                ? (insertedIds[itemInput.parentItemIndex] ?? null)
                : (itemInput.parentItemId ?? null);
            const itemId = state.nextItemId++;
            state.items.push({
              id: itemId,
              serviceOrderId: id,
              parentItemId: resolvedParentId,
              kind: itemInput.kind,
              side: itemInput.side ?? null,
              position: itemInput.position ?? null,
              customerSupplied: itemInput.customerSupplied ?? false,
              isUsed: itemInput.isUsed ?? false,
              description: itemInput.description.trim(),
              quantity: itemInput.quantity,
              unitPriceCents: itemInput.unitPriceCents,
              discountCents: itemInput.discountCents ?? 0,
            });
            insertedIds.push(itemId);
          }
        }
        return buildOrderDetail(state, id);
      }
      case "add_service_order_item": {
        const serviceOrderId = args.serviceOrderId as number;
        const input = args.input as ServiceOrderItemInput;
        state.items.push({
          id: state.nextItemId++,
          serviceOrderId,
          kind: input.kind,
          description: input.description.trim(),
          quantity: input.quantity,
          unitPriceCents: input.unitPriceCents,
          discountCents: input.discountCents ?? 0,
        });
        return buildOrderDetail(state, serviceOrderId);
      }
      case "archive_service_order": {
        const id = args.id as number;
        const order = state.orders.find((o) => o.id === id && o.archivedAt === null);
        if (!order) {
          throw { code: "NOT_FOUND", message: "Ordem de serviço não encontrada." };
        }
        order.archivedAt = "2026-12-07T15:00:00Z";
        return null;
      }
      case "unarchive_service_order": {
        const id = args.id as number;
        const order = state.orders.find((o) => o.id === id && o.archivedAt !== null);
        if (!order) {
          throw { code: "NOT_FOUND", message: "Ordem de serviço arquivada não encontrada." };
        }
        const parentVehicle = state.vehicles.find(
          (v) => v.id === order.vehicleId && v.archivedAt === null,
        );
        const parentClient = parentVehicle
          ? state.clients.find((c) => c.id === parentVehicle.clientId && c.archivedAt === null)
          : undefined;
        if (!parentVehicle || !parentClient) {
          throw {
            code: "CONFLICT",
            message:
              "Não é possível desarquivar a ordem de serviço enquanto o veículo ou cliente vinculado estiver arquivado.",
          };
        }
        order.archivedAt = null;
        return order;
      }
      case "search_service_history": {
        const query = ((args.query as string | undefined) ?? "").trim().toLowerCase();
        const vehicleId = (args.vehicleId as number | null | undefined) ?? null;
        const excludeOrderId = (args.excludeOrderId as number | null | undefined) ?? null;
        if (query.length < 2) {
          return [];
        }
        return state.items
          .filter((item) => {
            if (item.kind !== "service") return false;
            const order = state.orders.find(
              (o) =>
                o.id === item.serviceOrderId &&
                o.archivedAt === null &&
                o.status !== "canceled" &&
                (excludeOrderId === null || o.id !== excludeOrderId),
            );
            if (!order) return false;
            return item.description.toLowerCase().includes(query);
          })
          .flatMap((item) => {
            const order = state.orders.find((o) => o.id === item.serviceOrderId);
            const vehicle = order
              ? state.vehicles.find((v) => v.id === order.vehicleId)
              : undefined;
            if (!order || !vehicle) {
              return [];
            }
            const linkedParts = state.items
              .filter((p) => p.kind === "part" && p.parentItemId === item.id)
              .map((p) => ({
                description: p.description,
                quantity: p.quantity,
                unitPriceCents: p.unitPriceCents,
              }));
            return [
              {
                serviceItemId: item.id,
                serviceOrderId: order.id,
                openedAt: order.openedAt,
                vehicleId: vehicle.id,
                vehiclePlate: vehicle.plate,
                vehicleBrand: vehicle.brand,
                vehicleModel: vehicle.model,
                vehicleYear: vehicle.year,
                description: item.description,
                laborPriceCents: item.quantity * item.unitPriceCents,
                parts: linkedParts,
                vehicleMatch:
                  vehicleId !== null && vehicle.id === vehicleId ? "same_vehicle" : "none",
                usageCount: 1,
              },
            ];
          });
      }
      default:
        return null;
    }
  });

  return state;
}

describe("Etapa 1 Black-Box UI Acceptance Tests", () => {
  it("loads Painel KPIs and updates Configurações", async () => {
    const user = userEvent.setup();
    createStatefulMockIPC();

    render(<App />);

    // 1. Painel loads KPIs and recent order
    expect(await screen.findByText("OS Abertas")).toBeInTheDocument();
    expect(screen.getByText("#10")).toBeInTheDocument();
    expect(screen.getByText("Mariana Costa")).toBeInTheDocument();

    // 2. Update Configurações and verify sidebar updates
    await user.click(screen.getByRole("button", { name: /Configurações/i }));
    const settingsDialog = screen.getByRole("dialog", { name: /Configurações/i });
    const legalInput = within(settingsDialog).getByLabelText("Razão Social *");
    const tradeInput = within(settingsDialog).getByLabelText("Nome Fantasia");
    const cnpjInput = within(settingsDialog).getByLabelText("CNPJ");
    const addressInput = within(settingsDialog).getByLabelText("Endereço");
    const phoneInput = within(settingsDialog).getByLabelText("Telefone");
    const emailInput = within(settingsDialog).getByLabelText("E-mail");
    for (const field of [legalInput, tradeInput, cnpjInput, addressInput, phoneInput, emailInput]) {
      expect(field).toHaveAttribute("autocomplete", "off");
    }

    await user.clear(legalInput);
    await user.type(legalInput, "Auto Mecânica Horizonte Ltda");
    await user.clear(tradeInput);
    await user.type(tradeInput, "Horizonte Motors");
    await user.clear(cnpjInput);
    await user.type(cnpjInput, "11.222.333/0001-81");
    await user.clear(addressInput);
    await user.type(addressInput, "Av. Paulista, 1000 - SP");
    await user.clear(phoneInput);
    await user.type(phoneInput, "(11) 4004-5005");
    await user.clear(emailInput);
    await user.type(emailInput, "atendimento@horizonte.com.br");
    await user.click(within(settingsDialog).getByRole("button", { name: "Salvar Configurações" }));

    expect(await screen.findAllByText("Horizonte Motors")).not.toHaveLength(0);
  }, 15000);

  it("manages Clientes including search, creation, edit, archival conflict, and soft delete", async () => {
    const user = userEvent.setup();
    createStatefulMockIPC();

    render(<App />);

    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    await user.click(within(nav).getByRole("button", { name: "Clientes" }));
    expect(await screen.findByRole("heading", { name: "Clientes" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Novo Cliente" }));
    const clientDialog = screen.getByRole("dialog", { name: "Novo Cliente" });
    const nameInput = within(clientDialog).getByLabelText("Nome *");
    await user.type(nameInput, "roberto almeida");
    expect(nameInput).toHaveValue("roberto almeida");
    await user.type(within(clientDialog).getByLabelText("Telefone"), "(11) 96666-5555");
    expect(nameInput).toHaveValue("Roberto Almeida");
    await user.type(within(clientDialog).getByLabelText("CPF/CNPJ"), "111.444.777-35");
    await user.click(within(clientDialog).getByRole("button", { name: "Cadastrar Cliente" }));

    expect(await screen.findByText("Roberto Almeida")).toBeInTheDocument();

    // Try archiving Mariana (who owns active vehicle ABC1D23) -> backend returns CONFLICT
    const marianaRow = screen.getByText("Mariana Costa").closest("tr");
    expect(marianaRow).not.toBeNull();
    if (marianaRow) {
      await user.click(within(marianaRow).getByRole("button", { name: /Arquivar/i }));
    }
    const archiveClientDialog = screen.getByRole("dialog", { name: "Arquivar Cliente" });
    await user.click(within(archiveClientDialog).getByRole("button", { name: "Arquivar Cliente" }));
    expect(
      await within(archiveClientDialog).findByText(
        /Não é possível arquivar o cliente enquanto houver veículos ativos vinculados/i,
      ),
    ).toBeInTheDocument();
    await user.click(within(archiveClientDialog).getByRole("button", { name: "Cancelar" }));

    // Archive Roberto (no vehicles) -> succeeds and removes from list
    const robertoRow = screen.getByText("Roberto Almeida").closest("tr");
    expect(robertoRow).not.toBeNull();
    if (robertoRow) {
      await user.click(within(robertoRow).getByRole("button", { name: /Arquivar/i }));
    }
    const archiveRobertoDialog = screen.getByRole("dialog", { name: "Arquivar Cliente" });
    await user.click(
      within(archiveRobertoDialog).getByRole("button", { name: "Arquivar Cliente" }),
    );
    expect(screen.queryByText("Roberto Almeida")).not.toBeInTheDocument();
  }, 15000);

  it("manages Veículos with Mercosul/legacy plate validation and duplicate conflict feedback", async () => {
    const user = userEvent.setup();
    const state = createStatefulMockIPC();

    render(<App />);

    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    await user.click(within(nav).getByRole("button", { name: "Veículos" }));
    expect(await screen.findByRole("heading", { name: "Veículos" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Novo Veículo" }));
    const vehicleDialog = screen.getByRole("dialog", { name: "Novo Veículo" });
    await user.click(within(vehicleDialog).getByLabelText("Cliente *"));
    await user.click(within(vehicleDialog).getByRole("option", { name: /Mariana Costa/i }));
    await user.type(within(vehicleDialog).getByLabelText("Placa *"), "INVALID");
    await user.type(within(vehicleDialog).getByLabelText("Marca *"), "Honda");
    await user.type(within(vehicleDialog).getByLabelText("Modelo *"), "Civic");
    await user.click(within(vehicleDialog).getByRole("button", { name: "Cadastrar Veículo" }));
    expect(await within(vehicleDialog).findByText(/Placa inválida/i)).toBeInTheDocument();

    // Fix plate to existing ABC1D23 to verify backend CONFLICT displays on plate field
    const plateInput = within(vehicleDialog).getByLabelText("Placa *");
    await user.clear(plateInput);
    await user.type(plateInput, "ABC-1D23");
    await user.click(within(vehicleDialog).getByRole("button", { name: "Cadastrar Veículo" }));
    expect(
      await within(vehicleDialog).findByText(/Já existe um veículo cadastrado com esta placa/i),
    ).toBeInTheDocument();

    // Enter valid unique legacy plate normalized to LLLNNNN and displayed as XYZ-9876
    await user.clear(plateInput);
    await user.type(plateInput, "XYZ-9876");
    await user.type(within(vehicleDialog).getByLabelText("Ano"), "2024");
    await user.click(within(vehicleDialog).getByRole("button", { name: "Cadastrar Veículo" }));

    expect(await screen.findByText("XYZ-9876")).toBeInTheDocument();
    expect(screen.getByText("Honda Civic")).toBeInTheDocument();
    expect(state.vehicles.some((v) => v.plate === "XYZ9876")).toBe(true);
  }, 15000);

  it("creates and updates Ordens de Serviço with discounts/items and renders Print/PDF preview outside no-print", async () => {
    const user = userEvent.setup();
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});
    const state = createStatefulMockIPC();
    state.settings = {
      ...state.settings,
      legalName: "Auto Mecânica Horizonte Ltda",
      tradeName: "Horizonte Motors",
      cnpj: "11.222.333/0001-81",
      address: "Av. Paulista, 1000 - SP",
      phone: "(11) 4004-5005",
      email: "atendimento@horizonte.com.br",
    };

    const { container } = render(<App />);

    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    await user.click(within(nav).getByRole("button", { name: "Ordens de Serviço" }));
    expect(await screen.findByRole("heading", { name: "Ordens de Serviço" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Nova Ordem de Serviço" }));
    const createOsDialog = screen.getByRole("dialog", { name: "Nova Ordem de Serviço" });
    await user.click(within(createOsDialog).getByLabelText("Veículo *"));
    await user.click(within(createOsDialog).getByRole("option", { name: /ABC1D23/i }));
    const descriptionInput = within(createOsDialog).getByLabelText("Descrição / Solicitação *");
    expect(descriptionInput).toHaveAttribute("autocomplete", "off");
    expect(descriptionInput).toHaveAttribute("spellcheck", "true");
    await user.type(descriptionInput, "troca de freios: lado esquerdo");
    const diagnosisInput = within(createOsDialog).getByLabelText("Diagnóstico inicial");
    expect(diagnosisInput).toHaveAttribute("spellcheck", "true");
    await user.type(diagnosisInput, "Pastilhas no limite mínimo");
    expect(descriptionInput).toHaveValue("Troca de Freios: lado Esquerdo");
    expect(diagnosisInput).toHaveValue("Pastilhas no limite mínimo");

    // First service
    const serviceInput = within(createOsDialog).getByLabelText("Serviço");
    expect(serviceInput).toHaveAttribute("spellcheck", "true");
    await user.type(serviceInput, "mão de obra (freios dianteiros)");
    expect(serviceInput).toHaveValue("mão de obra (freios dianteiros)");
    await user.tab();
    expect(serviceInput).toHaveValue("Mão de Obra (freios dianteiros)");
    const laborInput = within(createOsDialog).getByLabelText("Mão de obra (R$)");
    await user.clear(laborInput);
    await user.type(laborInput, "200,00");
    const serviceDiscInput = within(createOsDialog).getByLabelText("Desc. (R$)");
    await user.clear(serviceDiscInput);
    await user.type(serviceDiscInput, "20,00");
    const locationSummary = within(createOsDialog).getByText("Localização");
    expect(locationSummary.closest("details")).not.toHaveAttribute("open");
    await user.click(locationSummary);
    await user.selectOptions(within(createOsDialog).getByLabelText("Lado (opcional)"), "both");
    await user.selectOptions(within(createOsDialog).getByLabelText("Posição (opcional)"), "front");
    await user.click(locationSummary);
    expect(locationSummary.closest("details")).not.toHaveAttribute("open");

    // Add linked part to service 1
    await user.click(
      within(createOsDialog).getByRole("button", { name: /Adicionar peça ao serviço 1/i }),
    );
    const partDescriptionInput = within(createOsDialog).getByLabelText("Peça");
    expect(partDescriptionInput).toHaveAttribute("autocomplete", "off");
    expect(partDescriptionInput).toHaveAttribute("spellcheck", "true");
    await user.type(partDescriptionInput, "jogo de pastilhas com sensor");
    const partQtyInput = within(createOsDialog).getByLabelText("Qtd");
    await user.clear(partQtyInput);
    await user.type(partQtyInput, "2");
    expect(partDescriptionInput).toHaveValue("Jogo de Pastilhas com Sensor");
    const partUnitInput = within(createOsDialog).getByLabelText("Unit. (R$)");
    expect(partUnitInput).toHaveAttribute("autocomplete", "off");
    await user.clear(partUnitInput);
    await user.type(partUnitInput, "75,00");
    const partSummary = within(createOsDialog).getByText("Origem e condição");
    expect(partSummary.closest("details")).not.toHaveAttribute("open");
    await user.click(partSummary);
    await user.click(
      within(createOsDialog).getByRole("checkbox", { name: "Peça fornecida pelo cliente" }),
    );
    await user.click(within(createOsDialog).getByRole("checkbox", { name: "Peça usada" }));
    await user.click(partSummary);

    // OS-level discount & footerNotes
    const osDiscountInput = within(createOsDialog).getByLabelText("Desconto geral da OS (R$)");
    await user.clear(osDiscountInput);
    await user.type(osDiscountInput, "10,00");
    const footerInput = within(createOsDialog).getByLabelText(/Observações de rodapé/i);
    expect(footerInput).toHaveAttribute("autocomplete", "off");
    expect(footerInput).toHaveAttribute("spellcheck", "true");
    await user.type(footerInput, "Garantia de 90 dias para serviços.");

    // Live total preview: (200 - 20) + (2 * 75) - 10 = 180 + 150 - 10 = 320,00
    expect(within(createOsDialog).getByText(/320,00/)).toBeInTheDocument();

    await user.click(
      within(createOsDialog).getByRole("button", { name: "Criar Ordem de Serviço" }),
    );

    expect(await screen.findByText("#11")).toBeInTheDocument();
    expect(screen.getByText(/320,00/)).toBeInTheDocument();

    // Edit OS #11: transition status to completed
    const os11Row = screen.getByText("#11").closest("tr");
    expect(os11Row).not.toBeNull();
    if (os11Row) {
      await user.click(within(os11Row).getByRole("button", { name: /Editar/i }));
    }

    const editOsDialog = await screen.findByRole("dialog", { name: /Ordem de Serviço #11/i });
    const editDescriptionInput = within(editOsDialog).getByLabelText<HTMLInputElement>(
      "Descrição / Solicitação *",
    );
    expect(editDescriptionInput).toHaveValue("Troca de Freios: lado Esquerdo");
    expect(within(editOsDialog).getByText("Ambos os lados · Dianteiro")).toBeInTheDocument();
    expect(within(editOsDialog).getByText("Fornecida pelo cliente · Usada")).toBeInTheDocument();
    await user.selectOptions(within(editOsDialog).getByLabelText("Status *"), "completed");
    await user.clear(editDescriptionInput);
    await user.type(editDescriptionInput, "troca de freios com alinhamento");
    expect(editDescriptionInput).toHaveFocus();
    const editForm = editDescriptionInput.form;
    if (!editForm) throw new Error("Formulário de edição da OS não encontrado.");
    fireEvent.submit(editForm);
    await waitFor(() => {
      expect(editDescriptionInput).toHaveValue("Troca de Freios com Alinhamento");
    });

    // Open Print / PDF directly from edit modal
    await user.click(within(editOsDialog).getByRole("button", { name: /Imprimir \/ PDF/i }));

    const printDialog = await screen.findByRole("dialog", {
      name: /Visualização de Impressão — OS #11/i,
    });
    expect(within(printDialog).getByText("Auto Mecânica Horizonte Ltda")).toBeInTheDocument();
    expect(within(printDialog).getByText(/11\.222\.333\/0001-81/)).toBeInTheDocument();
    expect(within(printDialog).getByText("Concluída")).toBeInTheDocument();
    expect(within(printDialog).getByText("Mariana Costa")).toBeInTheDocument();
    expect(within(printDialog).getByText("ABC1D23")).toBeInTheDocument();
    expect(within(printDialog).getByText("Mão de Obra (freios dianteiros)")).toBeInTheDocument();
    expect(within(printDialog).getByText("Jogo de Pastilhas com Sensor")).toBeInTheDocument();
    expect(within(printDialog).getByText("Ambos os lados · Dianteiro")).toBeInTheDocument();
    expect(
      within(printDialog).getByText("Peça fornecida pelo cliente · Peça usada"),
    ).toBeInTheDocument();
    expect(
      within(printDialog).getByText("Esta peça não será coberta pela garantia da oficina."),
    ).toBeInTheDocument();
    expect(
      within(printDialog).getByText(/Garantia de 90 dias para serviços\./),
    ).toBeInTheDocument();
    expect(within(printDialog).getByText(/320,00/)).toBeInTheDocument();

    // Verify .print-only-root sibling outside .no-print also renders the updated OS print sheet
    const printRoot = container.querySelector(".print-only-root");
    expect(printRoot).toBeInTheDocument();
    expect(printRoot?.closest(".no-print")).toBeNull();
    if (printRoot) {
      expect(within(printRoot as HTMLElement).getByText("OS #11")).toBeInTheDocument();
      expect(
        within(printRoot as HTMLElement).getByText("Auto Mecânica Horizonte Ltda"),
      ).toBeInTheDocument();
    }

    await user.click(within(printDialog).getByRole("button", { name: /Imprimir \/ Salvar PDF/i }));
    expect(printSpy).toHaveBeenCalledTimes(1);

    printSpy.mockRestore();
  }, 25000);

  it("creates an unregistered Cliente inline from Novo Veículo modal", async () => {
    const user = userEvent.setup();
    const state = createStatefulMockIPC();

    render(<App />);

    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    await user.click(within(nav).getByRole("button", { name: "Veículos" }));
    expect(await screen.findByRole("heading", { name: "Veículos" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Novo Veículo" }));
    const vehicleDialog = screen.getByRole("dialog", { name: "Novo Veículo" });

    const clientInput = within(vehicleDialog).getByLabelText("Cliente *");
    await user.type(clientInput, "Carlos Eduardo");
    await user.click(
      within(vehicleDialog).getByRole("option", { name: /Cadastrar cliente "Carlos Eduardo"/i }),
    );

    const inlineNameInput = within(vehicleDialog).getByLabelText("Nome *");
    expect(inlineNameInput).toHaveValue("Carlos Eduardo");
    await user.type(within(vehicleDialog).getByLabelText("Telefone"), "(11) 95555-4444");
    await user.click(within(vehicleDialog).getByRole("button", { name: "Salvar Cliente" }));

    expect(await within(vehicleDialog).findByDisplayValue("Carlos Eduardo")).toBeInTheDocument();

    await user.type(within(vehicleDialog).getByLabelText("Placa *"), "KLM-4567");
    await user.type(within(vehicleDialog).getByLabelText("Marca *"), "Chevrolet");
    await user.type(within(vehicleDialog).getByLabelText("Modelo *"), "Onix");
    await user.click(within(vehicleDialog).getByRole("button", { name: "Cadastrar Veículo" }));

    expect(await screen.findByText("KLM-4567")).toBeInTheDocument();
    expect(within(screen.getByRole("table")).getByText("Carlos Eduardo")).toBeInTheDocument();
    expect(state.clients.some((c) => c.name === "Carlos Eduardo")).toBe(true);
    expect(state.vehicles.some((v) => v.plate === "KLM4567")).toBe(true);
  }, 15000);

  it("creates an unregistered Veículo and nested Cliente inline from Nova Ordem de Serviço modal", async () => {
    const user = userEvent.setup();
    const state = createStatefulMockIPC();

    render(<App />);

    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    await user.click(within(nav).getByRole("button", { name: "Ordens de Serviço" }));
    expect(await screen.findByRole("heading", { name: "Ordens de Serviço" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Nova Ordem de Serviço" }));
    const createOsDialog = screen.getByRole("dialog", { name: "Nova Ordem de Serviço" });

    const vehicleInput = within(createOsDialog).getByLabelText("Veículo *");
    await user.type(vehicleInput, "BRA2E19");
    await user.click(
      within(createOsDialog).getByRole("option", { name: /Cadastrar veículo "BRA2E19"/i }),
    );

    expect(within(createOsDialog).getByLabelText("Placa *")).toHaveValue("BRA2E19");

    const nestedClientInput = within(createOsDialog).getByLabelText("Cliente *");
    await user.type(nestedClientInput, "fernanda lima");
    await user.click(
      within(createOsDialog).getByRole("option", { name: /Cadastrar cliente "Fernanda Lima"/i }),
    );
    await user.click(within(createOsDialog).getByLabelText("Nome *"));
    await user.keyboard("{Enter}");

    expect(await within(createOsDialog).findByDisplayValue("Fernanda Lima")).toBeInTheDocument();

    await user.type(within(createOsDialog).getByLabelText("Marca *"), "Toyota");
    await user.type(within(createOsDialog).getByLabelText("Modelo *"), "Corolla");
    await user.click(within(createOsDialog).getByRole("button", { name: "Salvar Veículo" }));

    expect(
      await within(createOsDialog).findByDisplayValue("BRA2E19 — Toyota Corolla"),
    ).toBeInTheDocument();

    await user.type(
      within(createOsDialog).getByLabelText("Descrição / Solicitação *"),
      "Troca de óleo e filtros",
    );
    await user.click(
      within(createOsDialog).getByRole("button", { name: "Criar Ordem de Serviço" }),
    );

    expect(await screen.findByText("#11")).toBeInTheDocument();
    expect(screen.getByText("Fernanda Lima")).toBeInTheDocument();
    expect(screen.getByText(/BRA2E19/)).toBeInTheDocument();
    expect(state.clients.some((c) => c.name === "Fernanda Lima")).toBe(true);
    expect(state.vehicles.some((v) => v.plate === "BRA2E19")).toBe(true);
  }, 15000);

  it("supports keyboard shortcuts (Alt+S, Alt+P, Alt+A), grouped editing, and grouped Print/PDF output", async () => {
    const user = userEvent.setup();
    const state = createStatefulMockIPC();

    render(<App />);

    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    await user.click(within(nav).getByRole("button", { name: "Ordens de Serviço" }));
    expect(await screen.findByRole("heading", { name: "Ordens de Serviço" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Nova Ordem de Serviço" }));
    const createOsDialog = screen.getByRole("dialog", { name: "Nova Ordem de Serviço" });
    await user.click(within(createOsDialog).getByLabelText("Veículo *"));
    await user.click(within(createOsDialog).getByRole("option", { name: /ABC1D23/i }));
    const description = within(createOsDialog).getByLabelText("Descrição / Solicitação *");

    // Fill initial service 1
    await user.type(within(createOsDialog).getByLabelText("Serviço"), "Troca de óleo");
    const svc1Labor = within(createOsDialog).getByLabelText("Mão de obra (R$)");
    await user.clear(svc1Labor);
    await user.type(svc1Labor, "100,00");

    // Alt+P adds a part to service 1 and auto-focuses it
    await user.keyboard("{Alt>}p{/Alt}");
    const part1 = within(createOsDialog).getByLabelText("Peça");
    expect(part1).toHaveFocus();
    await user.type(part1, "Óleo 5W30");
    const part1Unit = within(createOsDialog).getByLabelText("Unit. (R$)");
    await user.clear(part1Unit);
    await user.type(part1Unit, "80,00");

    // Alt+S adds service 2 and auto-focuses it
    await user.keyboard("{Alt>}s{/Alt}");
    const services = within(createOsDialog).getAllByLabelText("Serviço");
    expect(services).toHaveLength(2);
    expect(services[1]).toHaveFocus();
    expect(description).toHaveValue("Troca de Óleo");
    await user.type(services[1], "Alinhamento");
    expect(description).toHaveValue("Troca de Óleo; Alinhamento");

    await user.keyboard("{Alt>}s{/Alt}");
    const thirdService = within(createOsDialog).getAllByLabelText("Serviço")[2];
    await user.type(thirdService, "Balanceamento");
    expect(description).toHaveValue("Troca de Óleo; Alinhamento; Balanceamento");
    await user.click(within(createOsDialog).getByRole("button", { name: "Remover serviço 3" }));
    expect(description).toHaveValue("Troca de Óleo; Alinhamento");

    // Alt+A adds a standalone part and auto-focuses it
    await user.keyboard("{Alt>}a{/Alt}");
    const allParts = within(createOsDialog).getAllByLabelText("Peça");
    expect(allParts).toHaveLength(2);
    expect(allParts[1]).toHaveFocus();
    await user.type(allParts[1], "Palheta avulsa");
    const allUnits = within(createOsDialog).getAllByLabelText("Unit. (R$)");
    await user.clear(allUnits[1]);
    await user.type(allUnits[1], "40,00");

    await user.click(
      within(createOsDialog).getByRole("button", { name: "Criar Ordem de Serviço" }),
    );

    expect(await screen.findByText("#11")).toBeInTheDocument();
    expect(state.items.filter((i) => i.serviceOrderId === 11)).toHaveLength(4);
    expect(state.orders.find((order) => order.id === 11)?.description).toBe(
      "Troca de Óleo; Alinhamento",
    );

    // Reopen OS #11 in Edit modal and confirm grouping & edit persistence
    const os11Row = screen.getByText("#11").closest("tr");
    expect(os11Row).not.toBeNull();
    if (os11Row) {
      await user.click(within(os11Row).getByRole("button", { name: /Editar/i }));
    }

    const editOsDialog = await screen.findByRole("dialog", { name: /Ordem de Serviço #11/i });
    expect(within(editOsDialog).getAllByLabelText("Serviço")).toHaveLength(2);
    expect(within(editOsDialog).getAllByLabelText("Peça")).toHaveLength(2);
    expect(
      within(editOsDialog).getByText("Peças Avulsas (sem serviço vinculado)"),
    ).toBeInTheDocument();

    await user.click(within(editOsDialog).getByRole("button", { name: /Imprimir \/ PDF/i }));
    const printDialog = await screen.findByRole("dialog", {
      name: /Visualização de Impressão — OS #11/i,
    });
    expect(within(printDialog).getByText("Troca de Óleo")).toBeInTheDocument();
    expect(within(printDialog).getByText("Óleo 5W30")).toBeInTheDocument();
    expect(within(printDialog).getByText("Alinhamento")).toBeInTheDocument();
    expect(within(printDialog).getByText("Peças avulsas")).toBeInTheDocument();
    expect(within(printDialog).getByText("Palheta Avulsa")).toBeInTheDocument();
  }, 15000);

  it("allows viewing and unarchiving archived records across Clientes, Veículos, and Ordens de Serviço with conflict feedback", async () => {
    const user = userEvent.setup();
    const state = createStatefulMockIPC();

    // Add an archived client with an archived vehicle and archived OS, plus a standalone archived client
    state.clients.push({
      id: 2,
      name: "Pedro Arquivado",
      phone: "(11) 91111-2222",
      document: null,
      email: null,
      notes: null,
      createdAt: "2026-12-01T10:00:00Z",
      updatedAt: "2026-12-02T10:00:00Z",
      archivedAt: "2026-12-05T10:00:00Z",
    });
    state.vehicles.push({
      id: 2,
      clientId: 2,
      plate: "OLD1234",
      brand: "Ford",
      model: "Fiesta",
      year: 2016,
      color: "Preto",
      mileage: 90000,
      notes: null,
      createdAt: "2026-12-01T10:00:00Z",
      updatedAt: "2026-12-02T10:00:00Z",
      archivedAt: "2026-12-04T10:00:00Z",
    });
    state.orders.push({
      id: 20,
      vehicleId: 2,
      status: "completed",
      description: "Revisão arquivada",
      diagnosis: null,
      discountCents: 0,
      footerNotes: null,
      openedAt: "2026-12-01T10:00:00Z",
      dueAt: null,
      completedAt: "2026-12-02T10:00:00Z",
      updatedAt: "2026-12-03T10:00:00Z",
      archivedAt: "2026-12-03T15:00:00Z",
    });

    render(<App />);
    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });

    // 1. Check Ordens de Serviço: hidden by default, shown when toggled, CONFLICT while vehicle is archived
    await user.click(within(nav).getByRole("button", { name: "Ordens de Serviço" }));
    expect(await screen.findByText("#10")).toBeInTheDocument();
    expect(screen.queryByText("#20")).not.toBeInTheDocument();

    await user.click(screen.getByLabelText("Mostrar arquivados"));
    expect(await screen.findByText("#20")).toBeInTheDocument();
    const os20Row = screen.getByText("#20").closest("tr");
    expect(os20Row).not.toBeNull();
    if (os20Row) {
      expect(within(os20Row).getByText("Arquivado")).toBeInTheDocument();
      expect(within(os20Row).queryByRole("button", { name: /Editar/i })).not.toBeInTheDocument();
      await user.click(within(os20Row).getByRole("button", { name: /Desarquivar/i }));
    }
    const unarchiveOsDialog = screen.getByRole("dialog", { name: "Desarquivar Ordem de Serviço" });
    await user.click(within(unarchiveOsDialog).getByRole("button", { name: "Desarquivar OS" }));
    expect(
      await within(unarchiveOsDialog).findByText(
        /Não é possível desarquivar a ordem de serviço enquanto o veículo ou cliente vinculado estiver arquivado/i,
      ),
    ).toBeInTheDocument();
    await user.click(within(unarchiveOsDialog).getByRole("button", { name: "Cancelar" }));

    // 2. Check Veículos: hidden by default, shown when toggled, CONFLICT while client is archived
    await user.click(within(nav).getByRole("button", { name: "Veículos" }));
    expect(await screen.findByText("ABC1D23")).toBeInTheDocument();
    expect(screen.queryByText("OLD-1234")).not.toBeInTheDocument();

    await user.click(screen.getByLabelText("Mostrar arquivados"));
    expect(await screen.findByText("OLD-1234")).toBeInTheDocument();
    const oldVehicleRow = screen.getByText("OLD-1234").closest("tr");
    expect(oldVehicleRow).not.toBeNull();
    if (oldVehicleRow) {
      expect(within(oldVehicleRow).getByText("Arquivado")).toBeInTheDocument();
      await user.click(within(oldVehicleRow).getByRole("button", { name: /Desarquivar/i }));
    }
    const unarchiveVehicleDialog = screen.getByRole("dialog", { name: "Desarquivar Veículo" });
    await user.click(
      within(unarchiveVehicleDialog).getByRole("button", { name: "Desarquivar Veículo" }),
    );
    expect(
      await within(unarchiveVehicleDialog).findByText(
        /Não é possível desarquivar o veículo enquanto o cliente vinculado estiver arquivado/i,
      ),
    ).toBeInTheDocument();
    await user.click(within(unarchiveVehicleDialog).getByRole("button", { name: "Cancelar" }));

    // 3. Unarchive client Pedro Arquivado in Clientes
    await user.click(within(nav).getByRole("button", { name: "Clientes" }));
    expect(await screen.findByText("Mariana Costa")).toBeInTheDocument();
    expect(screen.queryByText("Pedro Arquivado")).not.toBeInTheDocument();

    await user.click(screen.getByLabelText("Mostrar arquivados"));
    expect(await screen.findByText("Pedro Arquivado")).toBeInTheDocument();
    const pedroRow = screen.getByText("Pedro Arquivado").closest("tr");
    expect(pedroRow).not.toBeNull();
    if (pedroRow) {
      expect(within(pedroRow).getByText("Arquivado")).toBeInTheDocument();
      await user.click(within(pedroRow).getByRole("button", { name: /Desarquivar/i }));
    }
    const unarchiveClientDialog = screen.getByRole("dialog", { name: "Desarquivar Cliente" });
    await user.click(
      within(unarchiveClientDialog).getByRole("button", { name: "Desarquivar Cliente" }),
    );
    expect(await screen.findByText("Pedro Arquivado")).toBeInTheDocument();
    await user.click(screen.getByLabelText("Mostrar arquivados"));
    expect(await screen.findByText("Pedro Arquivado")).toBeInTheDocument();

    // 4. Now unarchive vehicle OLD-1234 succeeds
    await user.click(within(nav).getByRole("button", { name: "Veículos" }));
    await user.click(await screen.findByLabelText("Mostrar arquivados"));
    const oldVehicleRow2 = (await screen.findByText("OLD-1234")).closest("tr");
    if (oldVehicleRow2) {
      await user.click(within(oldVehicleRow2).getByRole("button", { name: /Desarquivar/i }));
    }
    await user.click(
      within(screen.getByRole("dialog", { name: "Desarquivar Veículo" })).getByRole("button", {
        name: "Desarquivar Veículo",
      }),
    );
    await user.click(screen.getByLabelText("Mostrar arquivados"));
    expect(await screen.findByText("OLD-1234")).toBeInTheDocument();

    // 5. Now unarchive OS #20 succeeds
    await user.click(within(nav).getByRole("button", { name: "Ordens de Serviço" }));
    await user.click(await screen.findByLabelText("Mostrar arquivados"));
    const os20Row2 = (await screen.findByText("#20")).closest("tr");
    if (os20Row2) {
      await user.click(within(os20Row2).getByRole("button", { name: /Desarquivar/i }));
    }
    await user.click(
      within(screen.getByRole("dialog", { name: "Desarquivar Ordem de Serviço" })).getByRole(
        "button",
        { name: "Desarquivar OS" },
      ),
    );
    await user.click(screen.getByLabelText("Mostrar arquivados"));
    expect(await screen.findByText("#20")).toBeInTheDocument();
  }, 15000);

  it("supports Dashboard KPI drill-down and opening a recent order directly", async () => {
    const user = userEvent.setup();
    createStatefulMockIPC();

    render(<App />);

    // Wait for Dashboard KPIs and recent orders
    const openKpiButton = await screen.findByRole("button", { name: /OS Abertas/i });
    await user.click(openKpiButton);

    // Navigates to Ordens de Serviço already filtered by status="open"
    expect(await screen.findByRole("heading", { name: "Ordens de Serviço" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Abertas", pressed: true })).toBeVisible();

    // Go back to Painel and open OS #10 directly from recent orders
    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    await user.click(within(nav).getByRole("button", { name: "Painel" }));
    const openOrderBtn = await screen.findByRole("button", { name: "#10" });
    await user.click(openOrderBtn);

    expect(
      await screen.findByRole("dialog", { name: /Ordem de Serviço #10/i }),
    ).toBeInTheDocument();
  }, 15000);

  it("parses Brazilian thousands currency ('1.200') and creates standalone-parts-only OS", async () => {
    const user = userEvent.setup();
    const state = createStatefulMockIPC();

    render(<App />);

    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    await user.click(within(nav).getByRole("button", { name: "Ordens de Serviço" }));
    await user.click(await screen.findByRole("button", { name: "Nova Ordem de Serviço" }));

    const createOsDialog = screen.getByRole("dialog", { name: "Nova Ordem de Serviço" });
    await user.click(within(createOsDialog).getByLabelText("Veículo *"));
    await user.click(within(createOsDialog).getByRole("option", { name: /ABC1D23/i }));
    await user.type(
      within(createOsDialog).getByLabelText("Descrição / Solicitação *"),
      "Venda de bateria no balcão",
    );

    // Leave default Service 1 untouched and add only a standalone part with "1.200"
    await user.click(within(createOsDialog).getByRole("button", { name: "Peça Avulsa" }));
    await user.type(within(createOsDialog).getByLabelText("Peça"), "Bateria 60Ah");
    const unitInput = within(createOsDialog).getByLabelText("Unit. (R$)");
    await user.clear(unitInput);
    await user.type(unitInput, "1.200");

    expect(within(createOsDialog).getAllByText(/1\.200,00/).length).toBeGreaterThanOrEqual(1);

    await user.click(
      within(createOsDialog).getByRole("button", { name: "Criar Ordem de Serviço" }),
    );

    expect(await screen.findByText("#11")).toBeInTheDocument();
    const createdItems = state.items.filter((i) => i.serviceOrderId === 11);
    expect(createdItems).toHaveLength(1);
    expect(createdItems[0].kind).toBe("part");
    expect(createdItems[0].unitPriceCents).toBe(120000);
  }, 15000);

  it("parses pt-BR mileage ('45.000') and requires confirmation when changing vehicle owner", async () => {
    const user = userEvent.setup();
    const state = createStatefulMockIPC();
    state.clients.push({
      id: 2,
      name: "Lucas Pereira",
      phone: "(11) 98888-2222",
      document: null,
      email: null,
      notes: null,
      createdAt: "2026-12-01T10:00:00Z",
      updatedAt: "2026-12-01T10:00:00Z",
      archivedAt: null,
    });

    render(<App />);

    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    await user.click(within(nav).getByRole("button", { name: "Veículos" }));

    // 1. Create vehicle with "45.000" mileage -> saved as 45000
    await user.click(await screen.findByRole("button", { name: "Novo Veículo" }));
    const createDialog = screen.getByRole("dialog", { name: "Novo Veículo" });
    await user.click(within(createDialog).getByLabelText("Cliente *"));
    await user.click(within(createDialog).getByRole("option", { name: /Mariana Costa/i }));
    await user.type(within(createDialog).getByLabelText("Placa *"), "QWE1R23");
    await user.type(within(createDialog).getByLabelText("Marca *"), "Hyundai");
    await user.type(within(createDialog).getByLabelText("Modelo *"), "HB20");
    await user.type(within(createDialog).getByLabelText("Quilometragem"), "45.000");
    await user.click(within(createDialog).getByRole("button", { name: "Cadastrar Veículo" }));

    expect(await screen.findByText("QWE1R23")).toBeInTheDocument();
    expect(screen.getByText("45.000 km")).toBeInTheDocument();
    expect(state.vehicles.find((v) => v.plate === "QWE1R23")?.mileage).toBe(45000);

    // 2. Edit vehicle and change owner -> requires explicit ownership-transfer checkbox
    const row = screen.getByText("QWE1R23").closest("tr");
    expect(row).not.toBeNull();
    if (row) {
      await user.click(within(row).getByRole("button", { name: /Editar/i }));
    }
    const editDialog = await screen.findByRole("dialog", { name: "Editar Veículo" });
    const ownerInput = within(editDialog).getByLabelText("Cliente *");
    await user.click(ownerInput);
    await user.type(ownerInput, "Lucas");
    await user.click(within(editDialog).getByRole("option", { name: /Lucas Pereira/i }));

    const saveBtn = within(editDialog).getByRole("button", { name: "Salvar Alterações" });
    expect(saveBtn).toBeDisabled();
    const confirmCheckbox = within(editDialog).getByLabelText(
      /Confirmo a transferência de proprietário/i,
    );
    await user.click(confirmCheckbox);
    expect(saveBtn).toBeEnabled();
    await user.click(saveBtn);

    expect(state.vehicles.find((v) => v.plate === "QWE1R23")?.clientId).toBe(2);
  }, 15000);

  it("guards printing dirty OS edits and isolates Escape on stacked Print modal", async () => {
    const user = userEvent.setup();
    const state = createStatefulMockIPC();

    render(<App />);

    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    await user.click(within(nav).getByRole("button", { name: "Ordens de Serviço" }));

    const row = (await screen.findByText("#10")).closest("tr");
    expect(row).not.toBeNull();
    if (row) {
      await user.click(within(row).getByRole("button", { name: /Editar/i }));
    }

    const editDialog = await screen.findByRole("dialog", { name: /Ordem de Serviço #10/i });
    const descInput = within(editDialog).getByLabelText("Descrição / Solicitação *");
    await user.clear(descInput);
    await user.type(descInput, "Inspeção atualizada para impressão");

    // Clicking Print while dirty shows Save & Print guard instead of printing stale snapshot
    await user.click(within(editDialog).getByRole("button", { name: /Imprimir \/ PDF/i }));
    const saveAndPrintBtn = await within(editDialog).findByRole("button", {
      name: "Salvar e Imprimir",
    });
    await user.click(saveAndPrintBtn);

    const printDialog = await screen.findByRole("dialog", {
      name: /Visualização de Impressão — OS #10/i,
    });
    expect(within(printDialog).getByText("Inspeção Atualizada para Impressão")).toBeInTheDocument();
    expect(state.orders.find((o) => o.id === 10)?.description).toBe(
      "Inspeção Atualizada para Impressão",
    );

    // Escape closes ONLY the topmost Print modal, keeping Edit modal open
    await user.keyboard("{Escape}");
    expect(
      screen.queryByRole("dialog", { name: /Visualização de Impressão — OS #10/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: /Ordem de Serviço #10/i })).toBeInTheDocument();
  }, 15000);

  it("imports service labor and linked parts from a previous OS when typing a service name", async () => {
    const user = userEvent.setup();
    const state = createStatefulMockIPC();
    const historySvcId = state.nextItemId++;
    const historyPartId = state.nextItemId++;
    state.items.push(
      {
        id: historySvcId,
        serviceOrderId: 10,
        parentItemId: null,
        kind: "service",
        description: "Troca de óleo do motor",
        quantity: 1,
        unitPriceCents: 11000,
        discountCents: 1000,
      },
      {
        id: historyPartId,
        serviceOrderId: 10,
        parentItemId: historySvcId,
        kind: "part",
        description: "Óleo 5W30",
        quantity: 4,
        unitPriceCents: 5000,
        discountCents: 500,
      },
    );

    render(<App />);

    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    await user.click(within(nav).getByRole("button", { name: "Ordens de Serviço" }));
    await user.click(await screen.findByRole("button", { name: "Nova Ordem de Serviço" }));

    const dialog = await screen.findByRole("dialog", { name: "Nova Ordem de Serviço" });
    const vehicleInput = within(dialog).getByLabelText("Veículo *");
    await user.click(vehicleInput);
    await user.click(within(dialog).getByRole("option", { name: /ABC1D23/i }));

    await user.type(
      within(dialog).getByLabelText("Descrição / Solicitação *"),
      "Manutenção rápida",
    );

    const serviceInput = within(dialog).getByLabelText("Serviço");
    expect(serviceInput).toHaveAttribute("autocomplete", "off");
    await user.type(serviceInput, "Troca de óleo");

    const suggestion = await within(dialog).findByRole("option", {
      name: /Troca de óleo do motor/i,
    });
    expect(suggestion).toHaveTextContent("Mesmo veículo");
    expect(suggestion).toHaveTextContent("OS #10");
    await user.click(suggestion);

    expect(serviceInput).toHaveValue("Troca de óleo do motor");
    expect(within(dialog).getByLabelText("Descrição / Solicitação *")).toHaveValue(
      "Manutenção Rápida",
    );
    expect(within(dialog).getByLabelText("Mão de obra (R$)")).toHaveValue("110,00");
    expect(within(dialog).getByLabelText("Peça")).toHaveValue("Óleo 5W30");
    expect(within(dialog).getByLabelText("Qtd")).toHaveValue(4);
    expect(within(dialog).getByLabelText("Unit. (R$)")).toHaveValue("50,00");
    // Discounts reset to 0,00 on import
    for (const disc of within(dialog).getAllByLabelText("Desc. (R$)")) {
      expect(disc).toHaveValue("0,00");
    }

    await user.click(within(dialog).getByRole("button", { name: "Criar Ordem de Serviço" }));
    expect(await screen.findByText(/OS #11 criada com sucesso/i)).toBeInTheDocument();
  }, 15000);
});
