import { mockIPC } from "@tauri-apps/api/mocks";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import App from "./App";
import { ServiceOrderPrintView } from "./components/print/ServiceOrderPrintView";
import { WorkshopSettingsModal } from "./components/settings/WorkshopSettingsModal";
import { Modal } from "./components/ui/Modal";
import type { ServiceOrderDetail, ServiceOrderItem } from "./types/serviceOrder";
import type { WorkshopSettings } from "./types/settings";
import { normalizePlate } from "./utils/format";
import { computeServiceOrderTotals, parseCurrencyToCents } from "./utils/money";

const UNCONFIGURED_WORKSHOP: WorkshopSettings = {
  id: 1,
  legalName: "",
  tradeName: null,
  cnpj: "",
  address: "",
  phone: "",
  email: null,
  updatedAt: "2026-12-07T00:00:00Z",
};

function makeDetail(overrides?: Partial<ServiceOrderDetail>): ServiceOrderDetail {
  const items: ServiceOrderItem[] = overrides?.items ?? [
    {
      id: 1,
      serviceOrderId: 77,
      kind: "service",
      description: "Alinhamento",
      quantity: 1,
      unitPriceCents: 10000,
      discountCents: 0,
    },
  ];
  const orderDiscount = overrides?.order?.discountCents ?? 0;
  return {
    order: {
      id: 77,
      vehicleId: 1,
      status: "open",
      description: "Revisão completa",
      diagnosis: null,
      discountCents: orderDiscount,
      footerNotes: null,
      openedAt: "2026-12-07T09:00:00Z",
      dueAt: null,
      completedAt: null,
      updatedAt: "2026-12-07T09:00:00Z",
      archivedAt: null,
      ...overrides?.order,
    },
    vehicle: {
      id: 1,
      clientId: 1,
      plate: "ABC1D23",
      brand: "Toyota",
      model: "Corolla",
      year: 2022,
      color: "Prata",
      mileage: 30000,
      notes: null,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
      archivedAt: null,
      ...overrides?.vehicle,
    },
    client: {
      id: 1,
      name: "Cliente Teste",
      phone: "(11) 99999-0000",
      document: null,
      email: null,
      notes: null,
      createdAt: "2026-12-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
      archivedAt: null,
      ...overrides?.client,
    },
    items,
    totals: overrides?.totals ?? computeServiceOrderTotals(items, orderDiscount),
  };
}

describe("Challenger Probes: Plate, Money & Differential", () => {
  it("matches Rust normalize_plate across whitespace, hyphen, and Unicode edge cases", () => {
    const valid: Array<[string, string]> = [
      ["abc1234", "ABC1234"],
      ["ABC1234", "ABC1234"],
      ["abc-1234", "ABC1234"],
      ["  abc-1234  ", "ABC1234"],
      ["abc1d23", "ABC1D23"],
      ["  abc-1d23 ", "ABC1D23"],
      ["\tabc-1d23\n", "ABC1D23"],
    ];
    for (const [raw, expected] of valid) {
      expect(normalizePlate(raw)).toBe(expected);
    }

    const invalid = [
      "",
      "   ",
      " abc - 1d23 ",
      "ABC--1234",
      "A-BC1234",
      "AB-C1234",
      "ABC1-234",
      "1234ABC",
      "123-4ABC",
      "ABC1D2E",
      "AB1C234",
      "ABC\t1234",
      "ABC 1234",
      "ABC12345",
      "AB1234",
      "ÁBC1234",
      "\u0410BC1234",
      "ABC\u22121234",
      "ABC\u20131234",
      "ABC1D23🚗",
    ];
    for (const raw of invalid) {
      expect(normalizePlate(raw)).toBeNull();
    }
  });

  it("handles parseCurrencyToCents boundary cases (negatives, commas/dots, R$, 1-digit decimals, overflow)", () => {
    // Valid cases
    expect(parseCurrencyToCents("")).toBe(0);
    expect(parseCurrencyToCents("   ")).toBe(0);
    expect(parseCurrencyToCents("R$ 150,00")).toBe(15000);
    expect(parseCurrencyToCents("r$150,00")).toBe(15000);
    expect(parseCurrencyToCents("10,5")).toBe(1050);
    expect(parseCurrencyToCents("10.5")).toBe(1050);
    expect(parseCurrencyToCents("0,1")).toBe(10);
    expect(parseCurrencyToCents("1.234.567,89")).toBe(123456789);
    expect(parseCurrencyToCents("1,234,567.89")).toBe(123456789);
    expect(parseCurrencyToCents("10,120")).toBe(1012);

    // Rejected cases
    expect(parseCurrencyToCents("-10,00")).toBeNull();
    expect(parseCurrencyToCents("-0,01")).toBeNull();
    expect(parseCurrencyToCents("R$ -10,00")).toBeNull();
    expect(parseCurrencyToCents("- R$ 10,00")).toBeNull();
    expect(parseCurrencyToCents("+10,00")).toBeNull();
    expect(parseCurrencyToCents("10,50,00")).toBeNull();
    expect(parseCurrencyToCents("10.50.00")).toBeNull();
    expect(parseCurrencyToCents("1.250,50,00")).toBeNull();
    expect(parseCurrencyToCents("10,123")).toBeNull();
    expect(parseCurrencyToCents("abc")).toBeNull();
    expect(parseCurrencyToCents("R$ abc")).toBeNull();
    expect(parseCurrencyToCents("Infinity")).toBeNull();
    expect(parseCurrencyToCents("NaN")).toBeNull();
    // Large strings exceeding Number.MAX_SAFE_INTEGER
    expect(parseCurrencyToCents("99999999999999999")).toBeNull();
    expect(parseCurrencyToCents("90071992547409,92")).toBeNull();
  });

  it("matches Rust compute_service_order_totals across differential vectors and clamps excess OS discount to zero", () => {
    // Differential vector shared with src-tauri/tests/challenger_probes.rs
    const totals = computeServiceOrderTotals(
      [
        { kind: "service", quantity: 3, unitPriceCents: 12505, discountCents: 515 },
        { kind: "part", quantity: 2, unitPriceCents: 4999, discountCents: 998 },
        { kind: "part", quantity: 1, unitPriceCents: 1000, discountCents: 1000 },
      ],
      2500,
    );
    expect(totals).toEqual({
      grossItemsCents: 48513,
      itemsDiscountCents: 2513,
      itemsSubtotalCents: 46000,
      orderDiscountCents: 2500,
      totalCents: 43500,
      servicesTotalCents: 37000,
      partsTotalCents: 9000,
    });

    // OS discount > items subtotal clamps totalCents to 0 (not negative)
    const clamped = computeServiceOrderTotals(
      [{ kind: "service", quantity: 1, unitPriceCents: 4200, discountCents: 200 }],
      9999,
    );
    expect(clamped.itemsSubtotalCents).toBe(4000);
    expect(clamped.orderDiscountCents).toBe(9999);
    expect(clamped.totalCents).toBe(0);
  });
});

describe("Challenger Probes: Print/PDF, Modal, and Form Error Contracts", () => {
  it("renders unconfigured workshop fallback and hides blank contact fields", () => {
    render(<ServiceOrderPrintView detail={makeDetail()} workshop={UNCONFIGURED_WORKSHOP} />);

    expect(screen.getByText("Oficina Mecânica (Razão Social não configurada)")).toBeInTheDocument();
    expect(screen.queryByText(/CNPJ:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Tel:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/E-mail:/)).not.toBeInTheDocument();
  });

  it("renders long footerNotes and many items outside .no-print inside .print-only-root", async () => {
    const user = userEvent.setup();
    const manyItems: ServiceOrderItem[] = Array.from({ length: 16 }, (_, idx) => ({
      id: idx + 1,
      serviceOrderId: 99,
      kind: idx % 2 === 0 ? "service" : "part",
      description: `Item de manutenção #${idx + 1} — verificação detalhada`,
      quantity: idx + 1,
      unitPriceCents: 2500,
      discountCents: 500,
    }));
    const longFooterNotes = [
      "Garantia legal de 90 dias para mão de obra executada.",
      "Peças sujeitas à garantia do fabricante mediante apresentação desta OS.",
      "Veículo deve retornar após 1.000 km para reaperto e conferência de níveis.",
    ].join("\n");

    const detail = makeDetail({
      order: {
        id: 99,
        vehicleId: 1,
        status: "completed",
        description: "Revisão completa multi-itens",
        diagnosis: "Desgaste generalizado de freios e filtros.",
        discountCents: 1000,
        footerNotes: longFooterNotes,
        openedAt: "2026-12-07T09:00:00Z",
        dueAt: "2026-12-10",
        completedAt: "2026-12-07T16:00:00Z",
        updatedAt: "2026-12-07T16:00:00Z",
        archivedAt: null,
      },
      items: manyItems,
      totals: computeServiceOrderTotals(manyItems, 1000),
    });

    mockIPC((cmd) => {
      switch (cmd) {
        case "get_workshop_settings":
          return UNCONFIGURED_WORKSHOP;
        case "get_dashboard_summary":
          return {
            openCount: 0,
            inProgressCount: 0,
            waitingPartsCount: 0,
            completedCount: 1,
            activeClientsCount: 1,
            activeVehiclesCount: 1,
            recentOrders: [],
          };
        case "list_service_orders":
          return [
            {
              id: 99,
              vehicleId: 1,
              vehiclePlate: "ABC1D23",
              vehicleBrand: "Toyota",
              vehicleModel: "Corolla",
              clientId: 1,
              clientName: "Cliente Teste",
              status: "completed",
              description: "Revisão completa multi-itens",
              discountCents: 1000,
              totalCents: detail.totals.totalCents,
              openedAt: detail.order.openedAt,
              dueAt: detail.order.dueAt,
              completedAt: detail.order.completedAt,
              updatedAt: detail.order.updatedAt,
              archivedAt: detail.order.archivedAt,
            },
          ];
        case "list_vehicles":
          return [{ ...detail.vehicle, clientName: detail.client.name }];
        case "get_service_order_detail":
          return detail;
        default:
          return null;
      }
    });

    const { container } = render(<App />);

    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    await user.click(within(nav).getByRole("button", { name: "Ordens de Serviço" }));
    const printBtn = await screen.findByRole("button", { name: /Imprimir \/ PDF/i });
    await user.click(printBtn);

    const printRoot = container.querySelector(".print-only-root");
    expect(printRoot).toBeInTheDocument();
    expect(printRoot?.closest(".no-print")).toBeNull();
    expect(container.querySelector(".no-print")).toHaveClass("print:hidden");

    if (printRoot) {
      const scoped = within(printRoot as HTMLElement);
      expect(
        scoped.getByText("Oficina Mecânica (Razão Social não configurada)"),
      ).toBeInTheDocument();
      expect(scoped.getByText("Item de manutenção #1 — verificação detalhada")).toBeInTheDocument();
      expect(
        scoped.getByText("Item de manutenção #16 — verificação detalhada"),
      ).toBeInTheDocument();
      expect(scoped.getByText(/Veículo deve retornar após 1\.000 km/i)).toBeInTheDocument();
    }
  });

  it("handles Modal Escape, non-Escape keys, backdrop click, and closed keydown isolation", async () => {
    const user = userEvent.setup();
    const onCloseClosed = vi.fn();

    const { rerender } = render(
      <Modal open={false} onClose={onCloseClosed} title="Modal Fechado">
        <p>Oculto</p>
      </Modal>,
    );

    await user.keyboard("{Escape}");
    expect(onCloseClosed).not.toHaveBeenCalled();

    const onCloseOpen = vi.fn();
    render(
      <Modal open onClose={onCloseOpen} title="Modal Aberto">
        <p>Visível</p>
      </Modal>,
    );

    await user.keyboard("a");
    expect(onCloseOpen).not.toHaveBeenCalled();

    // Backdrop click (first button with aria-label="Fechar")
    const closeButtons = screen.getAllByRole("button", { name: "Fechar" });
    await user.click(closeButtons[0]);
    expect(onCloseOpen).toHaveBeenCalledTimes(1);

    await user.keyboard("{Escape}");
    expect(onCloseOpen).toHaveBeenCalledTimes(2);

    rerender(
      <Modal open={false} onClose={onCloseClosed} title="Modal Fechado">
        <p>Oculto</p>
      </Modal>,
    );
  });

  it("displays field-level backend AppErrorPayload errors in WorkshopSettingsModal and VehiclesPage", async () => {
    const user = userEvent.setup();

    // 1. WorkshopSettingsModal field error on cnpj
    mockIPC((cmd) => {
      if (cmd === "update_workshop_settings") {
        throw {
          code: "VALIDATION_ERROR",
          field: "cnpj",
          message: "CNPJ inválido retornado pelo servidor.",
        };
      }
      return null;
    });

    render(
      <WorkshopSettingsModal
        open
        settings={{ ...UNCONFIGURED_WORKSHOP, legalName: "Oficina Teste Ltda" }}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Salvar Configurações" }));
    const cnpjInput = screen.getByLabelText("CNPJ");
    expect(cnpjInput).toHaveAttribute("aria-invalid", "true");
    expect(await screen.findByText("CNPJ inválido retornado pelo servidor.")).toBeInTheDocument();

    // 2. VehiclesPage field error on plate (CONFLICT) and clientId (VALIDATION_ERROR)
    mockIPC((cmd) => {
      switch (cmd) {
        case "get_workshop_settings":
          return UNCONFIGURED_WORKSHOP;
        case "get_dashboard_summary":
          return {
            openCount: 0,
            inProgressCount: 0,
            waitingPartsCount: 0,
            completedCount: 0,
            activeClientsCount: 1,
            activeVehiclesCount: 0,
            recentOrders: [],
          };
        case "list_vehicles":
          return [];
        case "list_clients":
          return [
            {
              id: 1,
              name: "Cliente Arquivado Recente",
              phone: "",
              document: null,
              email: null,
              notes: null,
              createdAt: "2026-12-01T00:00:00Z",
              updatedAt: "2026-12-01T00:00:00Z",
              archivedAt: null,
            },
          ];
        case "create_vehicle":
          throw {
            code: "VALIDATION_ERROR",
            field: "clientId",
            message: "Cliente ativo não encontrado para vincular ao veículo.",
          };
        default:
          return null;
      }
    });

    render(<App />);
    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    await user.click(within(nav).getByRole("button", { name: "Veículos" }));
    await user.click(await screen.findByRole("button", { name: "Novo Veículo" }));

    const vehicleDialog = screen.getByRole("dialog", { name: "Novo Veículo" });
    await user.click(within(vehicleDialog).getByLabelText("Cliente *"));
    await user.click(
      within(vehicleDialog).getByRole("option", { name: /Cliente Arquivado Recente/i }),
    );
    await user.type(within(vehicleDialog).getByLabelText("Placa *"), "DEF1G23");
    await user.type(within(vehicleDialog).getByLabelText("Marca *"), "Honda");
    await user.type(within(vehicleDialog).getByLabelText("Modelo *"), "Fit");
    await user.click(within(vehicleDialog).getByRole("button", { name: "Cadastrar Veículo" }));

    expect(
      await within(vehicleDialog).findByText(
        "Cliente ativo não encontrado para vincular ao veículo.",
      ),
    ).toBeInTheDocument();
  });
});
