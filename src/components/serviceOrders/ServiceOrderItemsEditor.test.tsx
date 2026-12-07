import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ServiceOrderItemsEditor } from "./ServiceOrderItemsEditor";
import {
  createInitialDraftItemsState,
  type DraftItemsState,
  draftStateToItemInputs,
  itemsToDraftState,
} from "./serviceOrderDraft";

function ControlledItemsEditor({
  initialState = createInitialDraftItemsState(),
  active = true,
  shortcutsEnabled = true,
  error,
}: {
  initialState?: DraftItemsState;
  active?: boolean;
  shortcutsEnabled?: boolean;
  error?: string;
}) {
  const [draft, setDraft] = useState<DraftItemsState>(initialState);
  return (
    <ServiceOrderItemsEditor
      value={draft}
      onChange={setDraft}
      active={active}
      shortcutsEnabled={shortcutsEnabled}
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
    expect(screen.getByLabelText("Serviço")).toHaveValue("Revisão de freios");

    await user.click(within(confirmAlert).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Serviço")).toHaveValue("Revisão de freios");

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
});
