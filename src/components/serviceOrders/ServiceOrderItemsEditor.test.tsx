import { mockIPC } from "@tauri-apps/api/mocks";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ServiceHistorySuggestion } from "../../types/serviceOrder";
import { ServiceOrderItemsEditor } from "./ServiceOrderItemsEditor";
import {
  applyServiceHistorySuggestion,
  createEmptyServiceGroup,
  createInitialDraftItemsState,
  type DraftItemsState,
  draftStateToItemInputs,
  itemsToDraftState,
  serviceGroupHasExistingData,
} from "./serviceOrderDraft";

function ControlledItemsEditor({
  initialState = createInitialDraftItemsState(),
  active = true,
  shortcutsEnabled = true,
  vehicleId = null,
  excludeOrderId = null,
  error,
}: {
  initialState?: DraftItemsState;
  active?: boolean;
  shortcutsEnabled?: boolean;
  vehicleId?: number | null;
  excludeOrderId?: number | null;
  error?: string;
}) {
  const [draft, setDraft] = useState<DraftItemsState>(initialState);
  return (
    <ServiceOrderItemsEditor
      value={draft}
      onChange={setDraft}
      active={active}
      shortcutsEnabled={shortcutsEnabled}
      vehicleId={vehicleId}
      excludeOrderId={excludeOrderId}
      error={error}
    />
  );
}

describe("ServiceOrderItemsEditor & draft helpers", () => {
  it("adds services via button and Alt+S, focusing the new service input and showing active badge", async () => {
    const user = userEvent.setup();
    render(<ControlledItemsEditor />);

    expect(screen.getAllByLabelText("Serviço")).toHaveLength(1);
    expect(screen.queryByText("Ativo (Alt+P)")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Adicionar Serviço" }));
    const servicesAfterBtn = screen.getAllByLabelText("Serviço");
    expect(servicesAfterBtn).toHaveLength(2);
    expect(servicesAfterBtn[1]).toHaveFocus();
    expect(screen.getByText("Ativo (Alt+P)")).toBeInTheDocument();

    await user.keyboard("{Alt>}s{/Alt}");
    const servicesAfterShortcut = screen.getAllByLabelText("Serviço");
    expect(servicesAfterShortcut).toHaveLength(3);
    expect(servicesAfterShortcut[2]).toHaveFocus();
  });

  it("adds linked parts to a service via button and Alt+P with auto-focus", async () => {
    const user = userEvent.setup();
    render(<ControlledItemsEditor />);

    const svcInputs = screen.getAllByLabelText("Serviço");
    await user.type(svcInputs[0], "Troca de óleo");

    await user.click(screen.getByRole("button", { name: /Adicionar peça ao serviço 1/i }));
    const partsAfterBtn = screen.getAllByLabelText("Peça");
    expect(partsAfterBtn).toHaveLength(1);
    expect(partsAfterBtn[0]).toHaveFocus();

    await user.type(partsAfterBtn[0], "Óleo 5W30");
    await user.keyboard("{Alt>}p{/Alt}");
    const partsAfterShortcut = screen.getAllByLabelText("Peça");
    expect(partsAfterShortcut).toHaveLength(2);
    expect(partsAfterShortcut[1]).toHaveFocus();
  });

  it("adds standalone parts via button, Alt+A, and Alt+P when no services exist", async () => {
    const user = userEvent.setup();
    render(<ControlledItemsEditor initialState={{ services: [], standaloneParts: [] }} />);

    await user.click(screen.getByRole("button", { name: "Peça Avulsa" }));
    let standaloneInputs = screen.getAllByLabelText("Peça");
    expect(standaloneInputs).toHaveLength(1);
    expect(standaloneInputs[0]).toHaveFocus();
    expect(screen.getByText("Peças Avulsas (sem serviço vinculado)")).toBeInTheDocument();

    await user.keyboard("{Alt>}a{/Alt}");
    standaloneInputs = screen.getAllByLabelText("Peça");
    expect(standaloneInputs).toHaveLength(2);
    expect(standaloneInputs[1]).toHaveFocus();

    // When 0 services exist, Alt+P falls back to adding a standalone part
    await user.keyboard("{Alt>}p{/Alt}");
    standaloneInputs = screen.getAllByLabelText("Peça");
    expect(standaloneInputs).toHaveLength(3);
    expect(standaloneInputs[2]).toHaveFocus();
  });

  it("removes parts and empty services directly and updates live subtotals", async () => {
    const user = userEvent.setup();
    render(<ControlledItemsEditor />);

    await user.type(screen.getByLabelText("Serviço"), "Alinhamento");
    const laborInput = screen.getByLabelText("Mão de obra (R$)");
    await user.clear(laborInput);
    await user.type(laborInput, "150");
    fireEvent.blur(laborInput);
    expect(laborInput).toHaveValue("150,00");

    await user.click(screen.getByRole("button", { name: /Adicionar peça ao serviço 1/i }));
    await user.type(screen.getByLabelText("Peça"), "Parafuso cambagem");
    const unitInput = screen.getByLabelText("Unit. (R$)");
    await user.clear(unitInput);
    await user.type(unitInput, "50,00");

    expect(screen.getByText(/Subtotal do serviço \(1 peça\):/i)).toBeInTheDocument();
    expect(screen.getByText(/200,00/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Remover peça Parafuso cambagem/i }));
    expect(screen.queryByLabelText("Peça")).not.toBeInTheDocument();
    expect(screen.getByText(/Subtotal do serviço \(0 peças\):/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Remover serviço 1/i }));
    expect(screen.getByText(/Nenhum serviço ou peça adicionado/i)).toBeInTheDocument();
  });

  it("requires confirmation before removing a service that has linked parts", async () => {
    const user = userEvent.setup();
    render(<ControlledItemsEditor />);

    await user.type(screen.getByLabelText("Serviço"), "Revisão de freios");
    await user.click(screen.getByRole("button", { name: /Adicionar peça ao serviço 1/i }));
    await user.type(screen.getByLabelText("Peça"), "Pastilha dianteira");

    await user.click(screen.getByRole("button", { name: /Remover serviço 1/i }));

    const confirmAlert = screen.getByRole("alert");
    expect(confirmAlert).toHaveTextContent("Remover serviço e 1 peça?");
    expect(screen.getByLabelText("Serviço")).toHaveValue("Revisão de Freios");

    await user.click(within(confirmAlert).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Serviço")).toHaveValue("Revisão de Freios");

    await user.click(screen.getByRole("button", { name: /Remover serviço 1/i }));
    await user.click(within(screen.getByRole("alert")).getByRole("button", { name: "Confirmar" }));
    expect(screen.getByText(/Nenhum serviço ou peça adicionado/i)).toBeInTheDocument();
  });

  it("prevents Enter key inside editor inputs from submitting the parent OS form", async () => {
    const user = userEvent.setup();
    const handleSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());

    render(
      <form onSubmit={handleSubmit}>
        <ControlledItemsEditor />
        <button type="submit">Salvar</button>
      </form>,
    );

    const svcInput = screen.getByLabelText("Serviço");
    await user.click(svcInput);
    await user.keyboard("{Enter}");

    const laborInput = screen.getByLabelText("Mão de obra (R$)");
    await user.click(laborInput);
    await user.keyboard("{Enter}");

    await user.click(screen.getByRole("button", { name: /Adicionar peça ao serviço 1/i }));
    await user.keyboard("{Enter}");

    await user.click(screen.getByLabelText("Qtd"));
    await user.keyboard("{Enter}");

    await user.click(screen.getByLabelText("Unit. (R$)"));
    await user.keyboard("{Enter}");

    for (const discInput of screen.getAllByLabelText("Desc. (R$)")) {
      await user.click(discInput);
      await user.keyboard("{Enter}");
    }

    expect(handleSubmit).not.toHaveBeenCalled();
  });

  it("pauses Alt+S/P/A shortcuts when shortcutsEnabled is false", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ControlledItemsEditor shortcutsEnabled={false} />);

    await user.keyboard("{Alt>}s{/Alt}");
    await user.keyboard("{Alt>}p{/Alt}");
    await user.keyboard("{Alt>}a{/Alt}");

    expect(screen.getAllByLabelText("Serviço")).toHaveLength(1);
    expect(screen.queryByLabelText("Peça")).not.toBeInTheDocument();

    rerender(<ControlledItemsEditor shortcutsEnabled />);
    await user.keyboard("{Alt>}s{/Alt}");
    expect(screen.getAllByLabelText("Serviço")).toHaveLength(2);
  });

  it("round-trips items between persisted ServiceOrderItem[] and DraftItemsState", () => {
    const persisted = [
      {
        id: 10,
        serviceOrderId: 1,
        parentItemId: null,
        kind: "service" as const,
        description: "Troca de freios",
        quantity: 1,
        unitPriceCents: 18000,
        discountCents: 2000,
      },
      {
        id: 11,
        serviceOrderId: 1,
        parentItemId: 10,
        kind: "part" as const,
        description: "Pastilha dianteira",
        quantity: 2,
        unitPriceCents: 7500,
        discountCents: 500,
      },
      {
        id: 12,
        serviceOrderId: 1,
        parentItemId: null,
        kind: "part" as const,
        description: "Palheta limpador",
        quantity: 1,
        unitPriceCents: 4500,
        discountCents: 0,
      },
    ];

    const draft = itemsToDraftState(persisted);
    expect(draft.services).toHaveLength(1);
    expect(draft.services[0].parts).toHaveLength(1);
    expect(draft.standaloneParts).toHaveLength(1);

    const serialized = draftStateToItemInputs(draft);
    expect(Array.isArray(serialized)).toBe(true);
    expect(serialized).toEqual([
      {
        kind: "service",
        description: "Troca de freios",
        quantity: 1,
        unitPriceCents: 18000,
        discountCents: 2000,
        parentItemId: null,
        parentItemIndex: null,
      },
      {
        kind: "part",
        description: "Pastilha dianteira",
        quantity: 2,
        unitPriceCents: 7500,
        discountCents: 500,
        parentItemId: null,
        parentItemIndex: 0,
      },
      {
        kind: "part",
        description: "Palheta limpador",
        quantity: 1,
        unitPriceCents: 4500,
        discountCents: 0,
        parentItemId: null,
        parentItemIndex: null,
      },
    ]);
  });

  it("detects existing data and applies service history suggestions in replace and append_parts modes", () => {
    const empty = createEmptyServiceGroup();
    expect(serviceGroupHasExistingData(empty)).toBe(false);
    expect(serviceGroupHasExistingData({ ...empty, description: "Troca" })).toBe(false);
    expect(serviceGroupHasExistingData({ ...empty, laborPrice: "100,00" })).toBe(true);
    expect(serviceGroupHasExistingData({ ...empty, discount: "5,00" })).toBe(true);

    const suggestion: ServiceHistorySuggestion = {
      serviceItemId: 50,
      serviceOrderId: 42,
      openedAt: "2026-11-12T10:00:00Z",
      vehicleId: 7,
      vehiclePlate: "ABC1D23",
      vehicleBrand: "Honda",
      vehicleModel: "Civic",
      vehicleYear: 2020,
      description: "Troca de óleo e filtros",
      laborPriceCents: 12000,
      parts: [
        { description: "Óleo 5W30", quantity: 4, unitPriceCents: 5500 },
        { description: "Filtro de óleo", quantity: 1, unitPriceCents: 4500 },
      ],
      vehicleMatch: "same_model",
      usageCount: 3,
    };

    const existingGroup = {
      ...empty,
      description: "Troca",
      laborPrice: "80,00",
      discount: "10,00",
      parts: [
        {
          localKey: "existing-part-1",
          description: "Anel bujão",
          quantity: "1",
          unitPrice: "5,00",
          discount: "1,00",
        },
      ],
    };
    expect(serviceGroupHasExistingData(existingGroup)).toBe(true);

    const replaced = applyServiceHistorySuggestion(existingGroup, suggestion, "replace");
    expect(replaced.description).toBe("Troca de óleo e filtros");
    expect(replaced.laborPrice).toBe("120,00");
    expect(replaced.discount).toBe("0,00");
    expect(replaced.parts).toHaveLength(2);
    expect(replaced.parts[0].description).toBe("Óleo 5W30");
    expect(replaced.parts[0].quantity).toBe("4");
    expect(replaced.parts[0].unitPrice).toBe("55,00");
    expect(replaced.parts[0].discount).toBe("0,00");
    expect(replaced.parts[0].localKey).not.toBe("existing-part-1");

    const appended = applyServiceHistorySuggestion(existingGroup, suggestion, "append_parts");
    expect(appended.description).toBe("Troca de óleo e filtros");
    expect(appended.laborPrice).toBe("80,00");
    expect(appended.discount).toBe("10,00");
    expect(appended.parts).toHaveLength(3);
    expect(appended.parts[0].localKey).toBe("existing-part-1");
    expect(appended.parts[1].description).toBe("Óleo 5W30");
  });

  it("shows service history autocomplete on typing and imports labor and parts on click", async () => {
    const user = userEvent.setup();
    const calls: Array<{ query: string; vehicleId: unknown; excludeOrderId: unknown }> = [];
    const suggestion: ServiceHistorySuggestion = {
      serviceItemId: 88,
      serviceOrderId: 42,
      openedAt: "2026-11-12T10:00:00Z",
      vehicleId: 7,
      vehiclePlate: "ABC1D23",
      vehicleBrand: "Honda",
      vehicleModel: "Civic",
      vehicleYear: 2020,
      description: "Troca de óleo e filtros",
      laborPriceCents: 12000,
      parts: [
        { description: "Óleo 5W30", quantity: 4, unitPriceCents: 5500 },
        { description: "Filtro de óleo", quantity: 1, unitPriceCents: 4500 },
      ],
      vehicleMatch: "same_model",
      usageCount: 3,
    };

    mockIPC((cmd, args) => {
      if (cmd === "search_service_history") {
        const payload = args as { query: string; vehicleId: unknown; excludeOrderId: unknown };
        calls.push(payload);
        return payload.query.toLowerCase().includes("oleo") ? [suggestion] : [];
      }
      return null;
    });

    render(<ControlledItemsEditor vehicleId={9} excludeOrderId={105} />);

    const svcInput = screen.getByLabelText("Serviço");
    await user.type(svcInput, "oleo");

    await waitFor(() => {
      expect(calls).toContainEqual({
        query: "oleo",
        vehicleId: 9,
        excludeOrderId: 105,
        limit: 8,
      });
    });

    const option = await screen.findByRole("option", { name: /Troca de óleo e filtros/i });
    expect(option).toHaveTextContent("Mesmo modelo");
    expect(option).toHaveTextContent("Usado 3×");
    expect(option).toHaveTextContent("OS #42");
    expect(option).toHaveTextContent("2 peças: Óleo 5W30 (4x), Filtro de óleo (1x)");

    await user.click(option);

    expect(svcInput).toHaveValue("Troca de óleo e filtros");
    expect(screen.getByLabelText("Mão de obra (R$)")).toHaveValue("120,00");
    const partInputs = screen.getAllByLabelText("Peça");
    expect(partInputs).toHaveLength(2);
    expect(partInputs[0]).toHaveValue("Óleo 5W30");
    expect(partInputs[1]).toHaveValue("Filtro de óleo");
    // 120,00 + 4*55,00 + 45,00 = 385,00
    expect(screen.getByText(/Subtotal do serviço \(2 peças\):/i)).toBeInTheDocument();
    expect(screen.getByText(/385,00/)).toBeInTheDocument();
  });

  it("supports keyboard navigation, Escape isolation, and free-text Enter without submitting", async () => {
    const user = userEvent.setup();
    const handleSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    const parentEscSpy = vi.fn();
    function handleWindowKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        parentEscSpy(event);
      }
    }
    window.addEventListener("keydown", handleWindowKeyDown);

    mockIPC((cmd) => {
      if (cmd === "search_service_history") {
        return [
          {
            serviceItemId: 1,
            serviceOrderId: 15,
            openedAt: "2026-10-01T09:00:00Z",
            vehicleId: 2,
            vehiclePlate: "XYZ9Z99",
            vehicleBrand: "Fiat",
            vehicleModel: "Argo",
            vehicleYear: 2022,
            description: "Revisão de freios",
            laborPriceCents: 15000,
            parts: [{ description: "Pastilha dianteira", quantity: 1, unitPriceCents: 18000 }],
            vehicleMatch: "none",
            usageCount: 1,
          },
        ] satisfies ServiceHistorySuggestion[];
      }
      return null;
    });

    try {
      render(
        <form onSubmit={handleSubmit}>
          <ControlledItemsEditor />
          <button type="submit">Salvar</button>
        </form>,
      );

      const svcInput = screen.getByLabelText("Serviço");
      await user.type(svcInput, "freio");
      await screen.findByRole("option", { name: /Revisão de freios/i });

      // Enter with no option highlighted keeps free text and does not submit
      await user.keyboard("{Enter}");
      expect(svcInput).toHaveValue("freio");
      expect(handleSubmit).not.toHaveBeenCalled();

      // Escape closes dropdown and stops propagation
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
      expect(parentEscSpy).not.toHaveBeenCalled();

      // ArrowDown opens/highlights and Enter imports
      await user.keyboard("{ArrowDown}{Enter}");
      await user.tab();
      expect(svcInput).toHaveValue("Revisão de freios");
      expect(screen.getByLabelText("Peça")).toHaveValue("Pastilha dianteira");
      expect(handleSubmit).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", handleWindowKeyDown);
    }
  });

  it("asks confirmation before overwriting existing service data and supports append_parts and replace", async () => {
    const user = userEvent.setup();
    mockIPC((cmd) => {
      if (cmd === "search_service_history") {
        return [
          {
            serviceItemId: 2,
            serviceOrderId: 22,
            openedAt: "2026-10-15T09:00:00Z",
            vehicleId: 3,
            vehiclePlate: "DEF2E45",
            vehicleBrand: "Ford",
            vehicleModel: "Ka",
            vehicleYear: 2020,
            description: "Troca de embreagem",
            laborPriceCents: 45000,
            parts: [{ description: "Kit embreagem", quantity: 1, unitPriceCents: 60000 }],
            vehicleMatch: "same_vehicle",
            usageCount: 1,
          },
        ] satisfies ServiceHistorySuggestion[];
      }
      return null;
    });

    render(
      <ControlledItemsEditor
        initialState={{
          services: [
            {
              localKey: "svc-1",
              description: "",
              laborPrice: "200,00",
              discount: "0,00",
              parts: [
                {
                  localKey: "part-1",
                  description: "Atuador hidráulico",
                  quantity: "1",
                  unitPrice: "150,00",
                  discount: "0,00",
                },
              ],
            },
          ],
          standaloneParts: [],
        }}
      />,
    );

    const svcInput = screen.getByLabelText("Serviço");
    await user.type(svcInput, "embreagem");
    await user.click(await screen.findByRole("option", { name: /Troca de embreagem/i }));

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/Importar [“"]Troca de embreagem[”"] da OS #22/i);

    await user.click(within(alert).getByRole("button", { name: "Manter e adicionar peças" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Mão de obra (R$)")).toHaveValue("200,00");
    expect(screen.getAllByLabelText("Peça")).toHaveLength(2);

    await user.clear(svcInput);
    await user.type(svcInput, "embreagem");
    await user.click(await screen.findByRole("option", { name: /Troca de embreagem/i }));
    const replaceAlert = screen.getByRole("alert");
    await user.click(within(replaceAlert).getByRole("button", { name: "Substituir atuais" }));

    expect(screen.getByLabelText("Mão de obra (R$)")).toHaveValue("450,00");
    const partsAfterReplace = screen.getAllByLabelText("Peça");
    expect(partsAfterReplace).toHaveLength(1);
    expect(partsAfterReplace[0]).toHaveValue("Kit embreagem");
  });
});
