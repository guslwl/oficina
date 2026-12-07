import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ServiceOrderDetail } from "../../types/serviceOrder";
import type { WorkshopSettings } from "../../types/settings";
import { ServiceOrderPrintModal } from "./ServiceOrderPrintModal";
import { ServiceOrderPrintView } from "./ServiceOrderPrintView";

const SAMPLE_WORKSHOP: WorkshopSettings = {
  id: 1,
  legalName: "Auto Mecânica Horizonte Ltda",
  tradeName: "Oficina Horizonte",
  cnpj: "12.345.678/0001-90",
  address: "Av. das Oficinas, 450 - São Paulo/SP",
  phone: "(11) 3333-4444",
  email: "contato@oficinahorizonte.com.br",
  updatedAt: "2026-12-07T10:00:00Z",
};

const SAMPLE_DETAIL: ServiceOrderDetail = {
  order: {
    id: 42,
    vehicleId: 7,
    status: "in_progress",
    description: "Troca de pastilhas de freio e revisão de suspensão",
    diagnosis: "Pastilhas dianteiras desgastadas e bucha da bandeja ressecada.",
    discountCents: 1500,
    footerNotes: "Garantia de 90 dias para mão de obra.",
    openedAt: "2026-12-07T09:00:00Z",
    dueAt: "2026-12-08",
    completedAt: null,
    updatedAt: "2026-12-07T11:00:00Z",
    archivedAt: null,
  },
  vehicle: {
    id: 7,
    clientId: 3,
    plate: "ABC1D23",
    brand: "Volkswagen",
    model: "Polo 1.0 TSI",
    year: 2023,
    color: "Prata",
    mileage: 32500,
    notes: null,
    createdAt: "2026-12-01T09:00:00Z",
    updatedAt: "2026-12-01T09:00:00Z",
    archivedAt: null,
  },
  client: {
    id: 3,
    name: "Carlos Eduardo Souza",
    phone: "(11) 98888-7777",
    document: "123.456.789-00",
    email: "carlos@example.com",
    notes: null,
    createdAt: "2026-12-01T09:00:00Z",
    updatedAt: "2026-12-01T09:00:00Z",
    archivedAt: null,
  },
  items: [
    {
      id: 1,
      serviceOrderId: 42,
      kind: "service",
      description: "Mão de obra troca de freios",
      quantity: 1,
      unitPriceCents: 18000,
      discountCents: 2000,
    },
    {
      id: 2,
      serviceOrderId: 42,
      kind: "part",
      description: "Jogo de pastilhas dianteiras",
      quantity: 2,
      unitPriceCents: 9500,
      discountCents: 500,
    },
  ],
  totals: {
    grossItemsCents: 37000,
    itemsDiscountCents: 2500,
    itemsSubtotalCents: 34500,
    orderDiscountCents: 1500,
    totalCents: 33000,
    servicesTotalCents: 16000,
    partsTotalCents: 18500,
  },
};

describe("ServiceOrderPrintView", () => {
  it("renders workshop header, OS data, client/vehicle, items, discounts, totals, and footerNotes", () => {
    render(<ServiceOrderPrintView detail={SAMPLE_DETAIL} workshop={SAMPLE_WORKSHOP} />);

    // Workshop header
    expect(screen.getByText("Auto Mecânica Horizonte Ltda")).toBeInTheDocument();
    expect(screen.getByText("Oficina Horizonte")).toBeInTheDocument();
    expect(screen.getByText(/12\.345\.678\/0001-90/)).toBeInTheDocument();
    expect(screen.getByText(/Av\. das Oficinas, 450/)).toBeInTheDocument();
    expect(screen.getByText(/\(11\) 3333-4444/)).toBeInTheDocument();
    expect(screen.getByText(/contato@oficinahorizonte\.com\.br/)).toBeInTheDocument();

    // OS metadata
    expect(screen.getByText("OS #42")).toBeInTheDocument();
    expect(screen.getByText("Em andamento")).toBeInTheDocument();

    // Client & Vehicle
    expect(screen.getByText("Carlos Eduardo Souza")).toBeInTheDocument();
    expect(screen.getByText(/Volkswagen Polo 1\.0 TSI/)).toBeInTheDocument();
    expect(screen.getByText("ABC1D23")).toBeInTheDocument();
    expect(screen.getByText(/Ano: 2023/)).toBeInTheDocument();

    // Description & diagnosis
    expect(
      screen.getByText("Troca de pastilhas de freio e revisão de suspensão"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Pastilhas dianteiras desgastadas e bucha da bandeja ressecada."),
    ).toBeInTheDocument();

    // Items & item discounts
    expect(screen.getByText("Serviço")).toBeInTheDocument();
    expect(screen.getByText("Mão de obra troca de freios")).toBeInTheDocument();
    expect(screen.getByText("Peça")).toBeInTheDocument();
    expect(screen.getByText("Jogo de pastilhas dianteiras")).toBeInTheDocument();

    // Formatted totals (370,00 gross, -25,00 item discounts, 345,00 subtotal, -15,00 OS discount, 330,00 total)
    expect(screen.getByText(/370,00/)).toBeInTheDocument();
    expect(screen.getByText(/-\s*R\$\s*25,00/)).toBeInTheDocument();
    expect(screen.getByText(/345,00/)).toBeInTheDocument();
    expect(screen.getByText(/-\s*R\$\s*15,00/)).toBeInTheDocument();
    expect(screen.getByText(/330,00/)).toBeInTheDocument();

    // Footer notes
    expect(screen.getByText("Garantia de 90 dias para mão de obra.")).toBeInTheDocument();
  });

  it("displays fallback legalName when workshop legalName is blank", () => {
    render(
      <ServiceOrderPrintView
        detail={SAMPLE_DETAIL}
        workshop={{ ...SAMPLE_WORKSHOP, legalName: "   ", tradeName: null }}
      />,
    );

    expect(screen.getByText("Oficina Mecânica (Razão Social não configurada)")).toBeInTheDocument();
  });

  it("triggers window.print from ServiceOrderPrintModal", async () => {
    const user = userEvent.setup();
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});

    render(
      <ServiceOrderPrintModal
        detail={SAMPLE_DETAIL}
        workshop={SAMPLE_WORKSHOP}
        onClose={vi.fn()}
      />,
    );

    const printBtn = screen.getByRole("button", { name: /Imprimir \/ Salvar PDF/i });
    await user.click(printBtn);
    expect(printSpy).toHaveBeenCalledTimes(1);

    printSpy.mockRestore();
  });

  it("groups linked parts under their parent service and renders standalone parts separately", () => {
    const groupedDetail: ServiceOrderDetail = {
      ...SAMPLE_DETAIL,
      items: [
        {
          id: 10,
          serviceOrderId: 42,
          parentItemId: null,
          kind: "service",
          description: "Troca de óleo",
          quantity: 1,
          unitPriceCents: 12000,
          discountCents: 0,
        },
        {
          id: 11,
          serviceOrderId: 42,
          parentItemId: 10,
          kind: "part",
          description: "Filtro de óleo",
          quantity: 1,
          unitPriceCents: 4000,
          discountCents: 0,
        },
        {
          id: 12,
          serviceOrderId: 42,
          parentItemId: null,
          kind: "part",
          description: "Palheta avulsa",
          quantity: 2,
          unitPriceCents: 3000,
          discountCents: 0,
        },
      ],
    };

    render(<ServiceOrderPrintView detail={groupedDetail} workshop={SAMPLE_WORKSHOP} />);

    expect(screen.getByText("1.")).toBeInTheDocument();
    expect(screen.getByText("Troca de óleo")).toBeInTheDocument();
    expect(screen.getByText("Filtro de óleo")).toBeInTheDocument();
    expect(screen.getByText("Peças avulsas")).toBeInTheDocument();
    expect(screen.getByText("Palheta avulsa")).toBeInTheDocument();
  });
});
