import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ComboBox, type ComboBoxOption } from "./ComboBox";
import { Modal } from "./Modal";

const SAMPLE_OPTIONS: ComboBoxOption[] = [
  { value: "1", label: "João Silva", sublabel: "(11) 99999-1111", searchText: "111.222.333-44" },
  {
    value: "2",
    label: "Maria Oliveira",
    sublabel: "(11) 98888-2222",
    searchText: "555.666.777-88",
  },
  { value: "3", label: "ABC-1234 — Fiat Uno", sublabel: "Carlos", searchText: "ABC1234" },
];

function ControlledComboBox({ initialValue = "" }: { initialValue?: string }) {
  const [val, setVal] = useState(initialValue);
  return (
    <ComboBox
      label="Item"
      options={SAMPLE_OPTIONS}
      value={val}
      onChange={setVal}
      placeholder="Buscar..."
    />
  );
}

function InlineControlledComboBox() {
  const [options, setOptions] = useState(SAMPLE_OPTIONS);
  const [val, setVal] = useState("");

  return (
    <ComboBox
      label="Cliente"
      options={options}
      value={val}
      onChange={setVal}
      createLabel={(q) => (q ? `Cadastrar cliente "${q}"` : "Cadastrar novo cliente")}
      renderInlineCreate={({ query, onCancel, onCreated }) => (
        <div data-testid="inline-panel">
          <span>Query: {query}</span>
          <button type="button" onClick={onCancel}>
            Cancelar Inline
          </button>
          <button
            type="button"
            onClick={() => {
              setOptions((prev) => [...prev, { value: "99", label: query || "Novo" }]);
              onCreated("99");
            }}
          >
            Confirmar Inline
          </button>
        </div>
      )}
    />
  );
}

describe("ComboBox", () => {
  it("filters options case-insensitively, accent-insensitively, and by searchText", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    render(
      <ComboBox
        label="Item"
        options={SAMPLE_OPTIONS}
        value=""
        onChange={onChange}
        placeholder="Buscar..."
      />,
    );

    const input = screen.getByRole("combobox", { name: "Item" });
    await user.type(input, "joao");

    const listbox = screen.getByRole("listbox");
    expect(within(listbox).getByText("João Silva")).toBeInTheDocument();
    expect(within(listbox).queryByText("Maria Oliveira")).not.toBeInTheDocument();

    await user.clear(input);
    await user.type(input, "abc1234");
    expect(within(listbox).getByText("ABC-1234 — Fiat Uno")).toBeInTheDocument();
    expect(within(listbox).queryByText("João Silva")).not.toBeInTheDocument();

    await user.clear(input);
    await user.type(input, "555666777");
    expect(within(listbox).getByText("Maria Oliveira")).toBeInTheDocument();
  });

  it("selects option via mouse click and keyboard navigation (ArrowDown, ArrowUp, Enter)", async () => {
    const user = userEvent.setup();

    render(<ControlledComboBox />);

    const input = screen.getByRole("combobox", { name: "Item" });
    await user.click(input);
    await user.click(screen.getByRole("option", { name: /Maria Oliveira/i }));
    expect(input).toHaveValue("Maria Oliveira");

    await user.click(input);
    await user.keyboard("{ArrowDown}{ArrowUp}{Enter}");
    expect(input).toHaveValue("João Silva");

    await user.click(input);
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowUp}{Enter}");
    expect(input).toHaveValue("Maria Oliveira");
  });

  it("clears selection via clear button", async () => {
    const user = userEvent.setup();

    render(<ControlledComboBox initialValue="1" />);

    const input = screen.getByRole("combobox", { name: "Item" });
    expect(input).toHaveValue("João Silva");

    await user.click(screen.getByRole("button", { name: "Limpar seleção" }));
    expect(input).toHaveValue("");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });

  it("opens inline creation panel, cancels cleanly, and selects newly created value on onCreated", async () => {
    const user = userEvent.setup();

    render(<InlineControlledComboBox />);

    const input = screen.getByRole("combobox", { name: "Cliente" });
    await user.type(input, "Novo Cliente Teste");

    await user.click(
      screen.getByRole("option", { name: /Cadastrar cliente "Novo Cliente Teste"/ }),
    );
    expect(screen.getByTestId("inline-panel")).toHaveTextContent("Query: Novo Cliente Teste");

    await user.click(screen.getByRole("button", { name: "Cancelar Inline" }));
    expect(screen.queryByTestId("inline-panel")).not.toBeInTheDocument();

    await user.clear(input);
    await user.type(input, "Cliente Final");
    await user.click(screen.getByRole("option", { name: /Cadastrar cliente "Cliente Final"/ }));
    await user.click(screen.getByRole("button", { name: "Confirmar Inline" }));

    expect(screen.queryByTestId("inline-panel")).not.toBeInTheDocument();
    expect(input).toHaveValue("Cliente Final");
  });

  it("closes only the dropdown on first Escape inside a Modal, then closes Modal on second Escape", async () => {
    const user = userEvent.setup();
    const onCloseModal = vi.fn();

    render(
      <Modal open onClose={onCloseModal} title="Teste Modal">
        <ComboBox label="Cliente" options={SAMPLE_OPTIONS} value="" onChange={vi.fn()} />
      </Modal>,
    );

    const input = screen.getByRole("combobox", { name: "Cliente" });
    await user.click(input);
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(onCloseModal).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(onCloseModal).toHaveBeenCalledTimes(1);
  });

  it("displays error with aria-invalid and role=alert linked via aria-describedby", () => {
    render(
      <ComboBox
        label="Cliente"
        options={SAMPLE_OPTIONS}
        value=""
        onChange={vi.fn()}
        error="Selecione um cliente ativo."
      />,
    );

    const input = screen.getByRole("combobox", { name: "Cliente" });
    expect(input).toHaveAttribute("aria-invalid", "true");
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Selecione um cliente ativo.");
    expect(input).toHaveAttribute("aria-describedby", alert.id);
  });

  it("keeps selected label visible on Tab focus without opening dropdown, and allows searching on click or typing", async () => {
    const user = userEvent.setup();

    render(
      <div>
        <button type="button">Antes</button>
        <ControlledComboBox initialValue="1" />
      </div>,
    );

    const beforeBtn = screen.getByRole("button", { name: "Antes" });
    await user.click(beforeBtn);
    await user.tab();

    const input = screen.getByRole("combobox", { name: "Item" });
    expect(input).toHaveFocus();
    expect(input).toHaveValue("João Silva");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    await user.keyboard("Maria");
    const listbox = screen.getByRole("listbox");
    expect(within(listbox).getByText("Maria Oliveira")).toBeInTheDocument();
    expect(within(listbox).queryByText("João Silva")).not.toBeInTheDocument();
  });

  it("resets query on Escape and calculates ArrowUp last index from full list when closed", async () => {
    const user = userEvent.setup();

    render(<ControlledComboBox initialValue="1" />);

    const input = screen.getByRole("combobox", { name: "Item" });
    await user.click(input);
    await user.type(input, "maria");

    expect(within(screen.getByRole("listbox")).getAllByRole("option")).toHaveLength(1);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(input).toHaveValue("João Silva");

    await user.keyboard("{ArrowUp}{Enter}");
    expect(input).toHaveValue("ABC-1234 — Fiat Uno");
  });

  it("exposes WAI-ARIA option tabIndex=-1, listbox aria-labelledby, chevron label toggle, and loading state", async () => {
    const user = userEvent.setup();

    render(<ComboBox label="Item" options={SAMPLE_OPTIONS} value="" onChange={vi.fn()} loading />);

    const input = screen.getByRole("combobox", { name: "Item" });
    expect(input).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Abrir opções" })).toBeInTheDocument();

    await user.click(input);
    const chevronClose = screen.getByRole("button", { name: "Fechar opções" });
    expect(chevronClose).toBeInTheDocument();

    const listbox = screen.getByRole("listbox");
    const label = screen.getByText("Item");
    expect(listbox).toHaveAttribute("aria-labelledby", label.id);

    const options = within(listbox).getAllByRole("option");
    for (const option of options) {
      expect(option).toHaveAttribute("tabindex", "-1");
    }
  });

  it("restores focus to combobox input after inline creation completes and calls scrollIntoView", async () => {
    const user = userEvent.setup();
    const scrollIntoViewMock = vi.fn();
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    try {
      render(<InlineControlledComboBox />);

      const input = screen.getByRole("combobox", { name: "Cliente" });
      await user.click(input);
      expect(scrollIntoViewMock).toHaveBeenCalledWith({ block: "nearest" });

      await user.type(input, "Oficina Nova");
      await user.click(screen.getByRole("option", { name: /Cadastrar cliente "Oficina Nova"/ }));
      await user.click(screen.getByRole("button", { name: "Confirmar Inline" }));

      expect(input).toHaveFocus();
      expect(input).toHaveValue("Oficina Nova");
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
    }
  });
});
