import { mockIPC } from "@tauri-apps/api/mocks";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "./App";
import type { Client } from "./types/client";
import type { DashboardSummary } from "./types/dashboard";
import type { ServiceOrderDetail, ServiceOrderListItem } from "./types/serviceOrder";
import type { WorkshopSettings } from "./types/settings";
import type { VehicleWithClient } from "./types/vehicle";

function setupFullMockIPC() {
  let settings: WorkshopSettings = {
    id: 1,
    legalName: "Oficina Inicial Ltda",
    tradeName: "Oficina Inicial",
    cnpj: "12.345.678/0001-95",
    address: "Rua Inicial, 10",
    phone: "(11) 1111-1111",
    email: "inicial@oficina.com",
    updatedAt: "2026-12-07T00:00:00Z",
  };

  const clients: Client[] = [
    {
      id: 1,
      name: "Maria Oliveira",
      phone: "(11) 99999-1111",
      document: "111.222.333-44",
      email: "maria@example.com",
      notes: null,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
      archivedAt: null,
    },
  ];

  const vehicles: VehicleWithClient[] = [
    {
      id: 1,
      clientId: 1,
      clientName: "Maria Oliveira",
      plate: "ABC1D23",
      brand: "Fiat",
      model: "Argo",
      year: 2022,
      color: "Branco",
      mileage: 21000,
      notes: null,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
      archivedAt: null,
    },
  ];

  const orders: ServiceOrderListItem[] = [
    {
      id: 101,
      vehicleId: 1,
      vehiclePlate: "ABC1D23",
      vehicleBrand: "Fiat",
      vehicleModel: "Argo",
      clientId: 1,
      clientName: "Maria Oliveira",
      status: "open",
      description: "Revisão de 20.000 km",
      discountCents: 500,
      totalCents: 19500,
      openedAt: "2026-12-07T09:00:00Z",
      dueAt: null,
      completedAt: null,
      updatedAt: "2026-12-07T10:00:00Z",
      archivedAt: null,
    },
  ];

  const orderDetail: ServiceOrderDetail = {
    order: {
      id: 101,
      vehicleId: 1,
      status: "open",
      description: "Revisão de 20.000 km",
      diagnosis: null,
      discountCents: 500,
      footerNotes: "Retirar até as 18h.",
      openedAt: "2026-12-07T09:00:00Z",
      dueAt: null,
      completedAt: null,
      updatedAt: "2026-12-07T10:00:00Z",
      archivedAt: null,
    },
    vehicle: vehicles[0],
    client: clients[0],
    items: [
      {
        id: 1,
        serviceOrderId: 101,
        kind: "service",
        description: "Revisão completa",
        quantity: 1,
        unitPriceCents: 20000,
        discountCents: 0,
      },
    ],
    totals: {
      grossItemsCents: 20000,
      itemsDiscountCents: 0,
      itemsSubtotalCents: 20000,
      orderDiscountCents: 500,
      totalCents: 19500,
      servicesTotalCents: 20000,
      partsTotalCents: 0,
    },
  };

  mockIPC((cmd, args) => {
    switch (cmd) {
      case "get_workshop_settings":
        return settings;
      case "update_workshop_settings": {
        const { input } = args as { input: Omit<WorkshopSettings, "id" | "updatedAt"> };
        settings = {
          ...settings,
          ...input,
          updatedAt: "2026-12-07T12:00:00Z",
        };
        return settings;
      }
      case "get_dashboard_summary": {
        const summary: DashboardSummary = {
          openCount: 1,
          inProgressCount: 0,
          waitingPartsCount: 0,
          completedCount: 0,
          activeClientsCount: clients.length,
          activeVehiclesCount: vehicles.length,
          recentOrders: orders,
        };
        return summary;
      }
      case "list_clients":
        return clients;
      case "create_client": {
        const { input } = args as { input: { name: string; phone?: string } };
        const created: Client = {
          id: clients.length + 1,
          name: input.name,
          phone: input.phone ?? "",
          document: null,
          email: null,
          notes: null,
          createdAt: "2026-12-07T12:00:00Z",
          updatedAt: "2026-12-07T12:00:00Z",
          archivedAt: null,
        };
        clients.push(created);
        return created;
      }
      case "list_vehicles":
        return vehicles;
      case "list_service_orders":
        return orders;
      case "get_service_order_detail":
        return orderDetail;
      case "search_service_history":
        return [];
      default:
        return null;
    }
  });
}

describe("App navigation, screens, settings sharing, and print root", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it("renders sidebar navigation for all 4 screens and navigates cleanly", async () => {
    const user = userEvent.setup();
    setupFullMockIPC();

    render(<App />);

    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    expect(within(nav).getByRole("button", { name: "Painel" })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "Ordens de Serviço" })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "Clientes" })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "Veículos" })).toBeInTheDocument();

    // Dashboard loaded
    expect(await screen.findByText("OS Abertas")).toBeInTheDocument();
    expect(screen.getByText("#101")).toBeInTheDocument();

    // Navigate to Clientes and create a client
    await user.click(within(nav).getByRole("button", { name: "Clientes" }));
    expect(await screen.findByRole("heading", { name: "Clientes" })).toBeInTheDocument();
    expect(screen.getByText("Maria Oliveira")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Novo Cliente" }));
    await user.type(screen.getByLabelText("Nome *"), "João Mecânico");
    await user.click(screen.getByRole("button", { name: "Cadastrar Cliente" }));
    expect(await screen.findByText("João Mecânico")).toBeInTheDocument();

    // Navigate to Veículos
    await user.click(within(nav).getByRole("button", { name: "Veículos" }));
    expect(await screen.findByRole("heading", { name: "Veículos" })).toBeInTheDocument();
    expect(screen.getByText("ABC1D23")).toBeInTheDocument();
    expect(screen.getByText("Fiat Argo")).toBeInTheDocument();

    // Navigate to Ordens de Serviço
    await user.click(within(nav).getByRole("button", { name: "Ordens de Serviço" }));
    expect(await screen.findByRole("heading", { name: "Ordens de Serviço" })).toBeInTheDocument();
    expect(screen.getByText("#101")).toBeInTheDocument();
  });

  it("shares updated WorkshopSettings immediately with ServiceOrderPrintView and renders print-only-root outside no-print", async () => {
    const user = userEvent.setup();
    setupFullMockIPC();

    const { container } = render(<App />);

    // Open WorkshopSettingsModal from sidebar
    await user.click(screen.getByRole("button", { name: /Configurações da Mecânica/i }));
    const legalInput = screen.getByLabelText("Razão Social *");
    await user.clear(legalInput);
    await user.type(legalInput, "Mecânica Nova Era Ltda");
    await user.click(screen.getByRole("button", { name: "Salvar Configurações" }));

    // Navigate to Ordens de Serviço and open Print preview
    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    await user.click(within(nav).getByRole("button", { name: "Ordens de Serviço" }));
    const printButton = await screen.findByRole("button", { name: /Imprimir \/ PDF/i });
    await user.click(printButton);

    // Updated Razão Social appears in both preview modal and sibling .print-only-root
    const updatedHeadings = await screen.findAllByText("Mecânica Nova Era Ltda");
    expect(updatedHeadings.length).toBeGreaterThanOrEqual(2);

    const printRoot = container.querySelector(".print-only-root");
    expect(printRoot).toBeInTheDocument();
    expect(printRoot?.closest(".no-print")).toBeNull();
  });

  it("synchronizes selected print layout between modal toggle and print-only-root and persists preference", async () => {
    const user = userEvent.setup();
    setupFullMockIPC();

    const { container } = render(<App />);

    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    await user.click(within(nav).getByRole("button", { name: "Ordens de Serviço" }));
    const printButton = await screen.findByRole("button", { name: /Imprimir \/ PDF/i });
    await user.click(printButton);

    const printRoot = container.querySelector(".print-only-root");
    expect(printRoot?.querySelector('[data-print-layout="classic"]')).toBeInTheDocument();

    const radioGroup = screen.getByRole("radiogroup", { name: "Modelo de layout de impressão" });
    await user.click(within(radioGroup).getByRole("radio", { name: "Cartões (WhatsApp)" }));

    expect(printRoot?.querySelector('[data-print-layout="cards"]')).toBeInTheDocument();
    expect(window.localStorage.getItem("oficina:print-layout")).toBe("cards");
  });

  it("refreshes active page data when refreshVersion increments", async () => {
    let summaryCalls = 0;

    mockIPC((cmd) => {
      if (cmd === "get_dashboard_summary") {
        summaryCalls += 1;
        return {
          openCount: summaryCalls === 1 ? 3 : 4,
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

    const { DashboardPage } = await import("./pages/DashboardPage");
    const { rerender } = render(<DashboardPage onNavigate={() => {}} refreshVersion={0} />);
    expect(await screen.findByText("3")).toBeInTheDocument();

    rerender(<DashboardPage onNavigate={() => {}} refreshVersion={1} />);
    expect(await screen.findByText("4")).toBeInTheDocument();
    expect(summaryCalls).toBe(2);
  });
});
