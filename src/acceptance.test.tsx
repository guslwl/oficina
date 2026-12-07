import { mockIPC } from "@tauri-apps/api/mocks";
import { render, screen, within } from "@testing-library/react";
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

function buildOrderListItem(state: MockBackendState, order: ServiceOrder): ServiceOrderListItem {
  const detail = buildOrderDetail(state, order.id);
  return {
    id: order.id,
    vehicleId: detail.vehicle.id,
    vehiclePlate: detail.vehicle.plate,
    vehicleBrand: detail.vehicle.brand,
    vehicleModel: detail.vehicle.model,
    clientId: detail.client.id,
    clientName: detail.client.name,
    status: order.status,
    description: order.description,
    discountCents: order.discountCents,
    totalCents: detail.totals.totalCents,
    openedAt: order.openedAt,
    dueAt: order.dueAt,
    completedAt: order.completedAt,
    updatedAt: order.updatedAt,
  };
}

function createStatefulMockIPC() {
  const state: MockBackendState = {
    settings: {
      id: 1,
      legalName: "Oficina Base Ltda",
      tradeName: "Oficina Base",
      cnpj: "11.111.111/0001-11",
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
        document: "111.222.333-44",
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
        return state.clients.filter(
          (c) =>
            c.archivedAt === null &&
            (!term ||
              c.name.toLowerCase().includes(term) ||
              c.phone.toLowerCase().includes(term) ||
              (c.document ?? "").toLowerCase().includes(term)),
        );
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
      case "list_vehicles": {
        const term = typeof args.search === "string" ? args.search.trim().toLowerCase() : "";
        const clientId = typeof args.clientId === "number" ? args.clientId : null;
        const results: VehicleWithClient[] = [];
        for (const v of state.vehicles) {
          if (v.archivedAt !== null) continue;
          const client = state.clients.find((c) => c.id === v.clientId && c.archivedAt === null);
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
        return results;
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
      case "list_service_orders": {
        const status = args.status as ServiceOrderStatus | null;
        const term = typeof args.search === "string" ? args.search.trim().toLowerCase() : "";
        return state.orders
          .filter((o) => o.archivedAt === null)
          .filter((o) => !status || o.status === status)
          .map((o) => buildOrderListItem(state, o))
          .filter(
            (item) =>
              !term ||
              item.vehiclePlate.toLowerCase().includes(term) ||
              item.clientName.toLowerCase().includes(term) ||
              item.description.toLowerCase().includes(term),
          );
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
      default:
        return null;
    }
  });

  return state;
}

describe("Etapa 1 Black-Box UI Acceptance Tests", () => {
  it("loads Painel KPIs and updates Configurações da Mecânica", async () => {
    const user = userEvent.setup();
    createStatefulMockIPC();

    render(<App />);

    // 1. Painel loads KPIs and recent order
    expect(await screen.findByText("OS Abertas")).toBeInTheDocument();
    expect(screen.getByText("#10")).toBeInTheDocument();
    expect(screen.getByText("Mariana Costa")).toBeInTheDocument();

    // 2. Update Configurações da Mecânica and verify sidebar updates
    await user.click(screen.getByRole("button", { name: /Configurações da Mecânica/i }));
    const settingsDialog = screen.getByRole("dialog", { name: /Configurações da Mecânica/i });
    const legalInput = within(settingsDialog).getByLabelText("Razão Social *");
    const tradeInput = within(settingsDialog).getByLabelText("Nome Fantasia");
    const cnpjInput = within(settingsDialog).getByLabelText("CNPJ");
    const addressInput = within(settingsDialog).getByLabelText("Endereço");
    const phoneInput = within(settingsDialog).getByLabelText("Telefone");
    const emailInput = within(settingsDialog).getByLabelText("E-mail");

    await user.clear(legalInput);
    await user.type(legalInput, "Auto Mecânica Horizonte Ltda");
    await user.clear(tradeInput);
    await user.type(tradeInput, "Horizonte Motors");
    await user.clear(cnpjInput);
    await user.type(cnpjInput, "98.765.432/0001-10");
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
    await user.type(within(clientDialog).getByLabelText("Nome *"), "Roberto Almeida");
    await user.type(within(clientDialog).getByLabelText("Telefone"), "(11) 96666-5555");
    await user.type(within(clientDialog).getByLabelText("CPF/CNPJ"), "222.333.444-55");
    await user.click(within(clientDialog).getByRole("button", { name: "Cadastrar Cliente" }));

    expect(await screen.findByText("Roberto Almeida")).toBeInTheDocument();

    // Try archiving Mariana (who owns active vehicle ABC1D23) -> backend returns CONFLICT
    const marianaRow = screen.getByText("Mariana Costa").closest("tr");
    expect(marianaRow).not.toBeNull();
    if (marianaRow) {
      await user.click(within(marianaRow).getByRole("button", { name: "Arquivar" }));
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
      await user.click(within(robertoRow).getByRole("button", { name: "Arquivar" }));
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
      cnpj: "98.765.432/0001-10",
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
    await user.type(
      within(createOsDialog).getByLabelText("Descrição / Solicitação *"),
      "Troca de freios e alinhamento",
    );
    await user.type(
      within(createOsDialog).getByLabelText("Diagnóstico inicial"),
      "Pastilhas no limite mínimo",
    );

    // First service
    await user.type(within(createOsDialog).getByLabelText("Serviço"), "Mão de obra freios");
    const laborInput = within(createOsDialog).getByLabelText("Mão de obra (R$)");
    await user.clear(laborInput);
    await user.type(laborInput, "200,00");
    const serviceDiscInput = within(createOsDialog).getByLabelText("Desc. (R$)");
    await user.clear(serviceDiscInput);
    await user.type(serviceDiscInput, "20,00");

    // Add linked part to service 1
    await user.click(
      within(createOsDialog).getByRole("button", { name: /Adicionar peça ao serviço 1/i }),
    );
    await user.type(within(createOsDialog).getByLabelText("Peça"), "Jogo de pastilhas");
    const partQtyInput = within(createOsDialog).getByLabelText("Qtd");
    await user.clear(partQtyInput);
    await user.type(partQtyInput, "2");
    const partUnitInput = within(createOsDialog).getByLabelText("Unit. (R$)");
    await user.clear(partUnitInput);
    await user.type(partUnitInput, "75,00");

    // OS-level discount & footerNotes
    const osDiscountInput = within(createOsDialog).getByLabelText("Desconto geral da OS (R$)");
    await user.clear(osDiscountInput);
    await user.type(osDiscountInput, "10,00");
    await user.type(
      within(createOsDialog).getByLabelText(/Observações de rodapé/i),
      "Garantia de 90 dias para serviços.",
    );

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
      await user.click(within(os11Row).getByRole("button", { name: "Editar" }));
    }

    const editOsDialog = await screen.findByRole("dialog", { name: /Ordem de Serviço #11/i });
    await user.selectOptions(within(editOsDialog).getByLabelText("Status *"), "completed");
    await user.click(within(editOsDialog).getByRole("button", { name: "Salvar Dados da OS" }));

    // Open Print / PDF directly from edit modal
    await user.click(within(editOsDialog).getByRole("button", { name: /Imprimir \/ PDF/i }));

    const printDialog = await screen.findByRole("dialog", {
      name: /Visualização de Impressão — OS #11/i,
    });
    expect(within(printDialog).getByText("Auto Mecânica Horizonte Ltda")).toBeInTheDocument();
    expect(within(printDialog).getByText(/98\.765\.432\/0001-10/)).toBeInTheDocument();
    expect(within(printDialog).getByText("Concluída")).toBeInTheDocument();
    expect(within(printDialog).getByText("Mariana Costa")).toBeInTheDocument();
    expect(within(printDialog).getByText("ABC1D23")).toBeInTheDocument();
    expect(within(printDialog).getByText("Mão de obra freios")).toBeInTheDocument();
    expect(within(printDialog).getByText("Jogo de pastilhas")).toBeInTheDocument();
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
  }, 15000);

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
    expect(screen.getByText("Carlos Eduardo")).toBeInTheDocument();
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
    await user.type(nestedClientInput, "Fernanda Lima");
    await user.click(
      within(createOsDialog).getByRole("option", { name: /Cadastrar cliente "Fernanda Lima"/i }),
    );
    await user.click(within(createOsDialog).getByRole("button", { name: "Salvar Cliente" }));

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
    await user.type(
      within(createOsDialog).getByLabelText("Descrição / Solicitação *"),
      "Manutenção preventiva agrupada",
    );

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
    await user.type(services[1], "Alinhamento");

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

    // Reopen OS #11 in Edit modal and confirm grouping & edit persistence
    const os11Row = screen.getByText("#11").closest("tr");
    expect(os11Row).not.toBeNull();
    if (os11Row) {
      await user.click(within(os11Row).getByRole("button", { name: "Editar" }));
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
    expect(within(printDialog).getByText("Troca de óleo")).toBeInTheDocument();
    expect(within(printDialog).getByText("Óleo 5W30")).toBeInTheDocument();
    expect(within(printDialog).getByText("Alinhamento")).toBeInTheDocument();
    expect(within(printDialog).getByText("Peças avulsas")).toBeInTheDocument();
    expect(within(printDialog).getByText("Palheta avulsa")).toBeInTheDocument();
  }, 15000);
});
