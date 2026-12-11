import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ServiceOrderDetail } from "../../types/serviceOrder";
import type { WorkshopSettings } from "../../types/settings";
import { PRINT_LAYOUT_OPTIONS, type ServiceOrderPrintLayout } from "./printLayout";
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

const FIXED_PRINTED_AT = new Date(2026, 11, 8, 8, 6);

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
  it.each(PRINT_LAYOUT_OPTIONS)("prints item details in $label", ({ id: layout }) => {
    const [service, part] = SAMPLE_DETAIL.items;
    const detail: ServiceOrderDetail = {
      ...SAMPLE_DETAIL,
      items: [
        { ...service, side: "both" },
        { ...part, parentItemId: service.id, customerSupplied: true, isUsed: true },
        { ...part, id: 3, description: "Peça avulsa usada", isUsed: true },
        { ...part, id: 4, description: "Peça avulsa sem marcação" },
      ],
    };

    render(<ServiceOrderPrintView detail={detail} workshop={SAMPLE_WORKSHOP} layout={layout} />);

    expect(screen.getByText("Ambos os lados")).toBeInTheDocument();
    expect(screen.getByText("Peça fornecida pelo cliente · Peça usada")).toBeInTheDocument();
    expect(screen.getByText("Peça usada")).toBeInTheDocument();
    expect(
      screen.getAllByText("Esta peça não será coberta pela garantia da oficina."),
    ).toHaveLength(2);
  });

  it("renders workshop header, OS data, client/vehicle, items, discounts, totals, footerNotes, and print timestamp without Tipo or signatures", () => {
    render(
      <ServiceOrderPrintView
        detail={SAMPLE_DETAIL}
        workshop={SAMPLE_WORKSHOP}
        printedAt={FIXED_PRINTED_AT}
      />,
    );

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

    // Items without Tipo column
    expect(screen.queryByRole("columnheader", { name: "Tipo" })).not.toBeInTheDocument();
    expect(screen.getByText("Mão de obra troca de freios")).toBeInTheDocument();
    expect(screen.getByText("Jogo de pastilhas dianteiras")).toBeInTheDocument();

    // Formatted totals (370,00 gross, -25,00 item discounts, 345,00 subtotal, -15,00 OS discount, 330,00 total)
    expect(screen.getByText(/370,00/)).toBeInTheDocument();
    expect(screen.getByText(/-\s*R\$\s*25,00/)).toBeInTheDocument();
    expect(screen.getByText(/345,00/)).toBeInTheDocument();
    expect(screen.getByText(/-\s*R\$\s*15,00/)).toBeInTheDocument();
    expect(screen.getByText(/330,00/)).toBeInTheDocument();

    // Footer notes, timestamp, and removed signature block
    expect(screen.getByText("Garantia de 90 dias para mão de obra.")).toBeInTheDocument();
    expect(screen.getByText("Impresso em 08/12/2026 às 08:06")).toBeInTheDocument();
    expect(screen.queryByText("Assinatura do Responsável")).not.toBeInTheDocument();
    expect(screen.queryByText("Assinatura do Cliente")).not.toBeInTheDocument();
    expect(screen.queryByText("Data: ____/____/______")).not.toBeInTheDocument();
  });

  it("displays clean fallback workshop name when workshop legalName and tradeName are blank", () => {
    render(
      <ServiceOrderPrintView
        detail={SAMPLE_DETAIL}
        workshop={{ ...SAMPLE_WORKSHOP, legalName: "   ", tradeName: null }}
      />,
    );

    expect(screen.getByRole("heading", { level: 1, name: "Oficina Mecânica" })).toBeInTheDocument();
    expect(screen.queryByText(/Razão Social não configurada/i)).not.toBeInTheDocument();
  });

  it("prioritizes tradeName as main heading and avoids duplicating identical legalName", () => {
    const { rerender } = render(
      <ServiceOrderPrintView detail={SAMPLE_DETAIL} workshop={SAMPLE_WORKSHOP} />,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Oficina Horizonte" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Auto Mecânica Horizonte Ltda")).toBeInTheDocument();

    rerender(
      <ServiceOrderPrintView
        detail={SAMPLE_DETAIL}
        workshop={{
          ...SAMPLE_WORKSHOP,
          legalName: "Oficina Horizonte",
          tradeName: "Oficina Horizonte",
        }}
      />,
    );

    expect(screen.getAllByText("Oficina Horizonte")).toHaveLength(1);
  });

  it("formats raw CPF/CNPJ and phone numbers for workshop and client", () => {
    render(
      <ServiceOrderPrintView
        detail={{
          ...SAMPLE_DETAIL,
          client: {
            ...SAMPLE_DETAIL.client,
            document: "12345678900",
            phone: "11988887777",
          },
        }}
        workshop={{
          ...SAMPLE_WORKSHOP,
          cnpj: "12345678000190",
          phone: "1133334444",
        }}
      />,
    );

    expect(screen.getByText("CNPJ: 12.345.678/0001-90")).toBeInTheDocument();
    expect(screen.getByText("Tel: (11) 3333-4444")).toBeInTheDocument();
    expect(screen.getByText("CPF/CNPJ: 123.456.789-00")).toBeInTheDocument();
    expect(screen.getByText("Telefone: (11) 98888-7777")).toBeInTheDocument();
  });

  it("renders high-contrast canceled document banner when order status is canceled", () => {
    const { rerender } = render(
      <ServiceOrderPrintView detail={SAMPLE_DETAIL} workshop={SAMPLE_WORKSHOP} />,
    );
    expect(
      screen.queryByText("DOCUMENTO CANCELADO — SEM VALOR OPERACIONAL"),
    ).not.toBeInTheDocument();

    rerender(
      <ServiceOrderPrintView
        detail={{
          ...SAMPLE_DETAIL,
          order: { ...SAMPLE_DETAIL.order, status: "canceled" },
        }}
        workshop={SAMPLE_WORKSHOP}
      />,
    );
    expect(screen.getByText("DOCUMENTO CANCELADO — SEM VALOR OPERACIONAL")).toBeInTheDocument();
  });

  it("displays labor and parts totals explicitly, uses totals.orderDiscountCents, and hides zero discounts", () => {
    const { rerender } = render(
      <ServiceOrderPrintView
        detail={{
          ...SAMPLE_DETAIL,
          order: { ...SAMPLE_DETAIL.order, discountCents: 0 },
          totals: {
            grossItemsCents: 37000,
            itemsDiscountCents: 2500,
            itemsSubtotalCents: 34500,
            orderDiscountCents: 1500,
            totalCents: 33000,
            servicesTotalCents: 16000,
            partsTotalCents: 18500,
          },
        }}
        workshop={SAMPLE_WORKSHOP}
      />,
    );

    const summary = screen.getByText("Total Geral").closest("dl");
    expect(summary).not.toBeNull();
    if (summary) {
      const scoped = within(summary);
      expect(scoped.getByText("Serviços (Mão de obra)")).toBeInTheDocument();
      expect(scoped.getByText(/160,00/)).toBeInTheDocument();
      expect(scoped.getByText("Peças")).toBeInTheDocument();
      expect(scoped.getByText(/185,00/)).toBeInTheDocument();
      expect(scoped.getByText("Desconto da OS")).toBeInTheDocument();
      expect(scoped.getByText(/-\s*R\$\s*15,00/)).toBeInTheDocument();
    }

    rerender(
      <ServiceOrderPrintView
        detail={{
          ...SAMPLE_DETAIL,
          order: { ...SAMPLE_DETAIL.order, discountCents: 9999 },
          items: SAMPLE_DETAIL.items.map((item) => ({ ...item, discountCents: 0 })),
          totals: {
            grossItemsCents: 37000,
            itemsDiscountCents: 0,
            itemsSubtotalCents: 37000,
            orderDiscountCents: 0,
            totalCents: 37000,
            servicesTotalCents: 18000,
            partsTotalCents: 19000,
          },
        }}
        workshop={SAMPLE_WORKSHOP}
      />,
    );

    expect(screen.queryByRole("columnheader", { name: "Desconto" })).not.toBeInTheDocument();
    expect(screen.queryByText("Descontos nos itens")).not.toBeInTheDocument();
    expect(screen.queryByText("Desconto da OS")).not.toBeInTheDocument();
  });

  it("groups linked parts under their parent service with accessible table structure and standalone parts separately", () => {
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

    const table = screen.getByRole("table", {
      name: "Serviços e peças da Ordem de Serviço #42",
    });
    expect(table).toBeInTheDocument();
    for (const th of within(table).getAllByRole("columnheader")) {
      expect(th).toHaveAttribute("scope", "col");
    }

    expect(screen.getByText("1.")).toBeInTheDocument();
    expect(screen.getByText("Troca de óleo")).toBeInTheDocument();
    expect(screen.getByText("Filtro de óleo")).toBeInTheDocument();
    expect(screen.getByText(/Peça vinculada ao serviço Troca de óleo:/)).toBeInTheDocument();
    expect(screen.getByText("Peças avulsas")).toBeInTheDocument();
    expect(screen.getByText("Palheta avulsa")).toBeInTheDocument();
  });

  it.each<ServiceOrderPrintLayout>(["classic", "cards", "minimal"])(
    "layout '%s' omits service qty when 1, shows service qty when > 1, omits zero discounts, hides signatures, and renders print timestamp",
    (layout) => {
      const noDiscountDetail: ServiceOrderDetail = {
        ...SAMPLE_DETAIL,
        order: { ...SAMPLE_DETAIL.order, discountCents: 0 },
        items: [
          {
            id: 1,
            serviceOrderId: 42,
            parentItemId: null,
            kind: "service",
            description: "Alinhamento Simples",
            quantity: 1,
            unitPriceCents: 12000,
            discountCents: 0,
          },
          {
            id: 2,
            serviceOrderId: 42,
            parentItemId: null,
            kind: "service",
            description: "Balanceamento por Roda",
            quantity: 4,
            unitPriceCents: 3500,
            discountCents: 0,
          },
          {
            id: 3,
            serviceOrderId: 42,
            parentItemId: 2,
            kind: "part",
            description: "Chumbo de balanceamento",
            quantity: 4,
            unitPriceCents: 500,
            discountCents: 0,
          },
          {
            id: 4,
            serviceOrderId: 42,
            parentItemId: null,
            kind: "part",
            description: "Bico de pneu",
            quantity: 2,
            unitPriceCents: 1500,
            discountCents: 0,
          },
        ],
        totals: {
          grossItemsCents: 31000,
          itemsDiscountCents: 0,
          itemsSubtotalCents: 31000,
          orderDiscountCents: 0,
          totalCents: 31000,
          servicesTotalCents: 26000,
          partsTotalCents: 5000,
        },
      };

      const { container } = render(
        <ServiceOrderPrintView
          detail={noDiscountDetail}
          workshop={SAMPLE_WORKSHOP}
          layout={layout}
          printedAt={FIXED_PRINTED_AT}
        />,
      );

      const sheet = container.querySelector(`[data-print-layout="${layout}"]`);
      expect(sheet).toBeInTheDocument();

      // Footer timestamp & no signatures
      expect(screen.getByText("Impresso em 08/12/2026 às 08:06")).toBeInTheDocument();
      expect(screen.queryByText("Assinatura do Responsável")).not.toBeInTheDocument();
      expect(screen.queryByText("Assinatura do Cliente")).not.toBeInTheDocument();
      expect(screen.queryByText("Data: ____/____/______")).not.toBeInTheDocument();

      // Zero discounts completely omitted
      expect(screen.queryByRole("columnheader", { name: "Desconto" })).not.toBeInTheDocument();
      expect(screen.queryByText("Descontos nos itens")).not.toBeInTheDocument();
      expect(screen.queryByText("Desconto da OS")).not.toBeInTheDocument();
      expect(screen.queryByText(/desc\./i)).not.toBeInTheDocument();

      // Standalone part section visible
      expect(screen.getByText(/Peças avulsas/i)).toBeInTheDocument();
      expect(screen.getByText("Bico de pneu")).toBeInTheDocument();

      // Service with quantity === 1 has no qty/multiplier displayed, whereas quantity === 4 shows 4
      if (layout === "classic") {
        const simpleRow = screen.getByText("Alinhamento Simples").closest("tr");
        const multiRow = screen.getByText("Balanceamento por Roda").closest("tr");
        expect(simpleRow).not.toBeNull();
        expect(multiRow).not.toBeNull();
        if (simpleRow && multiRow) {
          const simpleCells = within(simpleRow).getAllByRole("cell");
          expect(simpleCells[1]).toHaveTextContent("");
          expect(simpleCells[2]).toHaveTextContent("");

          const multiCells = within(multiRow).getAllByRole("cell");
          expect(multiCells[1]).toHaveTextContent("4");
          expect(multiCells[2]).toHaveTextContent(/35,00/);
        }
      } else {
        expect(screen.queryByText(/1 × R\$ 120,00/)).not.toBeInTheDocument();
        expect(screen.getByText(/4 × R\$\s*35,00/)).toBeInTheDocument();
      }
    },
  );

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

  it("allows toggling between the 3 print layout options inside ServiceOrderPrintModal", async () => {
    const user = userEvent.setup();

    render(
      <ServiceOrderPrintModal
        detail={SAMPLE_DETAIL}
        workshop={SAMPLE_WORKSHOP}
        onClose={vi.fn()}
      />,
    );

    const radioGroup = screen.getByRole("radiogroup", { name: "Modelo de layout de impressão" });
    for (const option of PRINT_LAYOUT_OPTIONS) {
      expect(within(radioGroup).getByRole("radio", { name: option.label })).toBeInTheDocument();
    }

    const classicRadio = within(radioGroup).getByRole("radio", { name: "Clássico Limpo" });
    const cardsRadio = within(radioGroup).getByRole("radio", { name: "Cartões (WhatsApp)" });
    const minimalRadio = within(radioGroup).getByRole("radio", { name: "Executivo Minimalista" });

    expect(classicRadio).toBeChecked();
    expect(document.querySelector('[data-print-layout="classic"]')).toBeInTheDocument();

    await user.click(cardsRadio);
    expect(cardsRadio).toBeChecked();
    expect(classicRadio).not.toBeChecked();
    expect(document.querySelector('[data-print-layout="cards"]')).toBeInTheDocument();

    await user.click(minimalRadio);
    expect(minimalRadio).toBeChecked();
    expect(document.querySelector('[data-print-layout="minimal"]')).toBeInTheDocument();
  });

  it("shows unconfigured workshop banner in ServiceOrderPrintModal and invokes onOpenSettings", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();

    render(
      <ServiceOrderPrintModal
        detail={SAMPLE_DETAIL}
        workshop={{
          ...SAMPLE_WORKSHOP,
          legalName: "  ",
          tradeName: null,
          cnpj: "",
          phone: "",
          address: "",
        }}
        onClose={vi.fn()}
        onOpenSettings={onOpenSettings}
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveClass("no-print");
    expect(alert).toHaveTextContent(/Razão Social, CNPJ, Telefone, Endereço/);
    expect(screen.getByRole("heading", { level: 2, name: "Oficina Mecânica" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Configurar dados da oficina" }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("updates document.title while modal is open and restores it on afterprint and close", async () => {
    const user = userEvent.setup();
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});
    const originalTitle = document.title;
    document.title = "Oficina — Sistema";

    const { rerender } = render(
      <ServiceOrderPrintModal
        detail={SAMPLE_DETAIL}
        workshop={SAMPLE_WORKSHOP}
        onClose={vi.fn()}
      />,
    );

    expect(document.title).toBe("OS-42-ABC1D23");

    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    expect(screen.getByRole("status")).toHaveTextContent("Preparando diálogo de impressão...");
    expect(document.title).toBe("OS-42-ABC1D23");

    act(() => {
      window.dispatchEvent(new Event("afterprint"));
    });
    expect(screen.getByRole("status")).toHaveTextContent("Diálogo de impressão concluído.");
    expect(document.title).toBe("Oficina — Sistema");

    // Clicking print again sets the OS title for the print job
    await user.click(screen.getByRole("button", { name: /Imprimir \/ Salvar PDF/i }));
    expect(document.title).toBe("OS-42-ABC1D23");

    // Closing modal restores previous title
    rerender(<ServiceOrderPrintModal detail={null} workshop={SAMPLE_WORKSHOP} onClose={vi.fn()} />);
    expect(document.title).toBe("Oficina — Sistema");

    document.title = originalTitle;
    printSpy.mockRestore();
  });

  it("displays a friendly alert when window.print throws inside ServiceOrderPrintModal", async () => {
    const user = userEvent.setup();
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {
      throw new Error("Print blocked");
    });

    render(
      <ServiceOrderPrintModal
        detail={SAMPLE_DETAIL}
        workshop={SAMPLE_WORKSHOP}
        onClose={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: /Imprimir \/ Salvar PDF/i }));
    const alert = screen.getByRole("alert");
    expect(alert).toHaveClass("no-print");
    expect(alert).toHaveTextContent(/Não foi possível abrir o diálogo de impressão/);

    printSpy.mockRestore();
  });
});
