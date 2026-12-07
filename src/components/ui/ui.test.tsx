import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Wrench } from "lucide-react";
import { createRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Badge, ServiceOrderStatusBadge, STATUS_BADGE_VARIANT } from "./Badge";
import { Button } from "./Button";
import { CurrencyInput } from "./CurrencyInput";
import { Input } from "./Input";
import { Modal } from "./Modal";
import { ToastProvider, useToast } from "./Toast";

function StackedModals() {
  const [openA, setOpenA] = useState(true);
  const [openB, setOpenB] = useState(true);
  return (
    <div>
      <Modal open={openA} onClose={() => setOpenA(false)} title="Modal A">
        <p>Conteúdo A</p>
      </Modal>
      <Modal open={openB} onClose={() => setOpenB(false)} title="Modal B">
        <p>Conteúdo B</p>
      </Modal>
    </div>
  );
}

function ModalHarness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Abrir Modal
      </button>
      <button type="button">Botão Externo</button>
      <Modal open={open} onClose={() => setOpen(false)} title="Diálogo com Foco">
        <input aria-label="Campo 1" />
        <button type="button" onClick={() => setOpen(false)}>
          Ação Interna
        </button>
      </Modal>
    </div>
  );
}

function AutoFocusModalHarness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Disparar
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Com AutoFocus">
        {/* biome-ignore lint/a11y/noAutofocus: test verifies Modal respects child autoFocus */}
        <input aria-label="Campo Focado" autoFocus />
      </Modal>
    </div>
  );
}

function CurrencyHarness() {
  const [val, setVal] = useState("0,00");
  const [bareVal, setBareVal] = useState("0,00");
  return (
    <div>
      <CurrencyInput label="Desconto (R$)" value={val} onValueChange={setVal} />
      <CurrencyInput bare aria-label="Unitário" value={bareVal} onValueChange={setBareVal} />
    </div>
  );
}

function OrphanConsumer() {
  const { showToast } = useToast();
  return (
    <button type="button" onClick={() => showToast({ message: "Fora do provider" })}>
      Disparar Órfão
    </button>
  );
}

function ToastHarness({ onAction }: { onAction: () => void }) {
  const { showToast } = useToast();
  return (
    <div>
      <button
        type="button"
        onClick={() =>
          showToast({
            message: "OS #12 salva com sucesso.",
            variant: "success",
            actionLabel: "Abrir OS",
            onAction,
            durationMs: 3000,
          })
        }
      >
        Mostrar Toast
      </button>
      <button
        type="button"
        onClick={() =>
          showToast({
            message: "Aviso manual",
            variant: "warning",
            durationMs: 4500,
          })
        }
      >
        Mostrar Aviso
      </button>
    </div>
  );
}

describe("UI Components", () => {
  describe("Button", () => {
    it("renders with default type=button and handles click", async () => {
      const user = userEvent.setup();
      const onClick = vi.fn();

      render(
        <Button
          variant="primary"
          size="md"
          icon={<Wrench data-testid="btn-icon" />}
          onClick={onClick}
        >
          Salvar
        </Button>,
      );

      const button = screen.getByRole("button", { name: "Salvar" });
      expect(button).toHaveAttribute("type", "button");
      expect(screen.getByTestId("btn-icon")).toBeInTheDocument();

      await user.click(button);
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    it("disables interaction and sets aria-busy when loading", async () => {
      const user = userEvent.setup();
      const onClick = vi.fn();

      render(
        <Button variant="danger" size="lg" loading onClick={onClick}>
          Excluindo
        </Button>,
      );

      const button = screen.getByRole("button", { name: "Excluindo" });
      expect(button).toBeDisabled();
      expect(button).toHaveAttribute("aria-busy", "true");

      await user.click(button);
      expect(onClick).not.toHaveBeenCalled();
      const spinner = button.querySelector("svg");
      expect(spinner).toHaveClass("motion-safe:animate-spin");
    });

    it("uses accessible focus rings for secondary/ghost variants and supports ref prop", () => {
      const btnRef = createRef<HTMLButtonElement>();
      render(
        <div>
          <Button ref={btnRef} variant="secondary">
            Secundário
          </Button>
          <Button variant="ghost">Fantasma</Button>
        </div>,
      );

      const secondary = screen.getByRole("button", { name: "Secundário" });
      const ghost = screen.getByRole("button", { name: "Fantasma" });
      expect(btnRef.current).toBe(secondary);
      expect(secondary).toHaveClass("focus-visible:ring-blue-500");
      expect(ghost).toHaveClass("focus-visible:ring-blue-500");
    });
  });

  describe("Input", () => {
    it("associates label with generated id and renders hint", () => {
      render(<Input label="Placa" hint="Ex.: ABC1D23" placeholder="ABC1D23" />);

      const input = screen.getByLabelText("Placa");
      expect(input).toHaveAttribute("aria-invalid", "false");
      expect(input).toHaveClass("placeholder:text-slate-500");
      const hint = screen.getByText("Ex.: ABC1D23");
      expect(input).toHaveAttribute("aria-describedby", hint.id);
    });

    it("sets aria-invalid and links error message via aria-describedby", () => {
      render(<Input label="Nome" error="Nome é obrigatório." />);

      const input = screen.getByLabelText("Nome");
      expect(input).toHaveAttribute("aria-invalid", "true");
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent("Nome é obrigatório.");
      expect(input).toHaveAttribute("aria-describedby", alert.id);
    });

    it("keeps hint visible alongside error and merges consumer aria-describedby", () => {
      const inputRef = createRef<HTMLInputElement>();
      render(
        <div>
          <span id="external-help">Ajuda externa</span>
          <Input
            ref={inputRef}
            label="Documento"
            hint="Apenas números"
            error="CPF inválido"
            aria-describedby="external-help"
          />
        </div>,
      );

      const input = screen.getByLabelText("Documento");
      expect(inputRef.current).toBe(input);
      const alert = screen.getByRole("alert");
      const hint = screen.getByText("Apenas números");
      expect(alert).toBeInTheDocument();
      expect(hint).toBeInTheDocument();
      expect(input).toHaveAttribute("aria-describedby", `external-help ${alert.id} ${hint.id}`);
    });
  });

  describe("Modal", () => {
    it("renders nothing when closed", () => {
      render(
        <Modal open={false} onClose={vi.fn()} title="Teste">
          <p>Conteúdo</p>
        </Modal>,
      );
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("renders accessible dialog and closes on close button, backdrop click, or Escape", async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();

      render(
        <Modal
          open
          onClose={onClose}
          title="Editar Registro"
          description="Preencha os campos"
          footer={<Button onClick={onClose}>Confirmar</Button>}
        >
          <p>Corpo do modal</p>
        </Modal>,
      );

      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveAttribute("aria-modal", "true");
      expect(dialog).toHaveAccessibleName("Editar Registro");
      expect(screen.getByText("Corpo do modal")).toBeInTheDocument();

      const backdrop = screen.getByTestId("modal-backdrop");
      expect(backdrop).toHaveAttribute("aria-hidden", "true");
      await user.click(backdrop);
      expect(onClose).toHaveBeenCalledTimes(1);

      await user.keyboard("{Escape}");
      expect(onClose).toHaveBeenCalledTimes(2);

      const closeButton = screen.getByRole("button", { name: "Fechar" });
      await user.click(closeButton);
      expect(onClose).toHaveBeenCalledTimes(3);
    });

    it("blocks backdrop, Escape, and close button when dismissible is false", async () => {
      const user = userEvent.setup();
      const onClose = vi.fn();

      render(
        <Modal open dismissible={false} onClose={onClose} title="Salvando dados">
          <p>Aguarde</p>
        </Modal>,
      );

      const closeButton = screen.getByRole("button", { name: "Fechar" });
      expect(closeButton).toBeDisabled();

      await user.click(screen.getByTestId("modal-backdrop"));
      await user.keyboard("{Escape}");
      await user.click(closeButton);

      expect(onClose).not.toHaveBeenCalled();
    });

    it("closes only the top modal on Escape and preserves body scroll lock until all close", async () => {
      const user = userEvent.setup();
      document.body.style.overflow = "auto";

      render(<StackedModals />);

      const modalA = screen.getByRole("dialog", { name: "Modal A" });
      const modalB = screen.getByRole("dialog", { name: "Modal B" });
      expect(modalA).toBeInTheDocument();
      expect(modalB).toBeInTheDocument();
      expect(Number(modalB.style.zIndex)).toBeGreaterThan(Number(modalA.style.zIndex));
      expect(document.body.style.overflow).toBe("hidden");

      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog", { name: "Modal B" })).not.toBeInTheDocument();
      expect(screen.getByRole("dialog", { name: "Modal A" })).toBeInTheDocument();
      expect(document.body.style.overflow).toBe("hidden");

      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog", { name: "Modal A" })).not.toBeInTheDocument();
      expect(document.body.style.overflow).toBe("auto");

      document.body.style.overflow = "";
    });

    it("does not close underlying modal when top modal is non-dismissible", async () => {
      const user = userEvent.setup();
      const onCloseA = vi.fn();
      const onCloseB = vi.fn();

      render(
        <div>
          <Modal open onClose={onCloseA} title="Modal A">
            <p>A</p>
          </Modal>
          <Modal open dismissible={false} onClose={onCloseB} title="Modal B">
            <p>B</p>
          </Modal>
        </div>,
      );

      await user.keyboard("{Escape}");
      expect(onCloseB).not.toHaveBeenCalled();
      expect(onCloseA).not.toHaveBeenCalled();
    });

    it("traps focus inside modal and restores focus to trigger element on close", async () => {
      const user = userEvent.setup();

      render(<ModalHarness />);

      const trigger = screen.getByRole("button", { name: "Abrir Modal" });
      await user.click(trigger);

      const dialog = screen.getByRole("dialog", { name: "Diálogo com Foco" });
      expect(dialog.contains(document.activeElement)).toBe(true);

      const closeBtn = within(dialog).getByRole("button", { name: "Fechar" });
      const input1 = within(dialog).getByLabelText("Campo 1");
      const innerBtn = within(dialog).getByRole("button", { name: "Ação Interna" });

      await user.tab();
      expect(closeBtn).toHaveFocus();

      await user.tab();
      expect(input1).toHaveFocus();

      await user.tab();
      expect(innerBtn).toHaveFocus();

      await user.tab();
      expect(closeBtn).toHaveFocus();

      await user.tab({ shift: true });
      expect(innerBtn).toHaveFocus();

      await user.click(innerBtn);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it("respects autoFocus on internal element and still restores trigger focus on close", async () => {
      const user = userEvent.setup();

      render(<AutoFocusModalHarness />);

      const trigger = screen.getByRole("button", { name: "Disparar" });
      await user.click(trigger);

      expect(screen.getByLabelText("Campo Focado")).toHaveFocus();

      await user.keyboard("{Escape}");
      expect(trigger).toHaveFocus();
    });
  });

  describe("Badge", () => {
    it("renders variants including indigo and all service order status badges in pt-BR", () => {
      render(
        <div>
          <Badge variant="info">Informação</Badge>
          <Badge variant="indigo" data-testid="indigo-badge">
            Índigo
          </Badge>
          <ServiceOrderStatusBadge status="open" />
          <ServiceOrderStatusBadge status="in_progress" />
          <ServiceOrderStatusBadge status="waiting_parts" />
          <ServiceOrderStatusBadge status="completed" />
          <ServiceOrderStatusBadge status="canceled" />
        </div>,
      );

      expect(screen.getByText("Informação")).toBeInTheDocument();
      expect(screen.getByTestId("indigo-badge")).toHaveClass("bg-indigo-50", "text-indigo-700");
      expect(STATUS_BADGE_VARIANT).toEqual({
        open: "info",
        in_progress: "indigo",
        waiting_parts: "warning",
        completed: "success",
        canceled: "danger",
      });
      expect(screen.getByText("Aberta")).toBeInTheDocument();
      expect(screen.getByText("Em andamento")).toBeInTheDocument();
      expect(screen.getByText("Aguardando peças")).toBeInTheDocument();
      expect(screen.getByText("Concluída")).toBeInTheDocument();
      expect(screen.getByText("Cancelada")).toBeInTheDocument();
    });
  });

  describe("CurrencyInput", () => {
    it("auto-selects 0,00 on focus, formats valid currency on blur, and preserves invalid input", async () => {
      const user = userEvent.setup();

      render(<CurrencyHarness />);

      const input = screen.getByLabelText("Desconto (R$)") as HTMLInputElement;
      const bareInput = screen.getByLabelText("Unitário") as HTMLInputElement;
      expect(input).toHaveAttribute("inputmode", "decimal");
      expect(bareInput).toHaveAttribute("inputmode", "decimal");

      fireEvent.focus(input);
      expect(input.selectionStart).toBe(0);
      expect(input.selectionEnd).toBe(4);

      await user.clear(input);
      await user.type(input, "150");
      fireEvent.blur(input);
      expect(input).toHaveValue("150,00");

      await user.clear(bareInput);
      await user.type(bareInput, "abc");
      fireEvent.blur(bareInput);
      expect(bareInput).toHaveValue("abc");

      await user.clear(bareInput);
      fireEvent.blur(bareInput);
      expect(bareInput).toHaveValue("0,00");
    });
  });

  describe("Toast", () => {
    it("returns safe no-op showToast when used outside ToastProvider", () => {
      render(<OrphanConsumer />);
      expect(() => {
        fireEvent.click(screen.getByRole("button", { name: "Disparar Órfão" }));
      }).not.toThrow();
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });

    it("renders toast stack with action button, manual close, and auto-dismiss", () => {
      vi.useFakeTimers();
      try {
        const onAction = vi.fn();

        render(
          <ToastProvider>
            <ToastHarness onAction={onAction} />
          </ToastProvider>,
        );

        fireEvent.click(screen.getByRole("button", { name: "Mostrar Toast" }));
        const status = screen.getByRole("status");
        expect(status).toHaveTextContent("OS #12 salva com sucesso.");
        expect(status.parentElement).toHaveClass("no-print", "print:hidden");
        expect(status.parentElement).toHaveAttribute("aria-live", "polite");

        fireEvent.click(within(status).getByRole("button", { name: "Abrir OS" }));
        expect(onAction).toHaveBeenCalledTimes(1);
        expect(screen.queryByRole("status")).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: "Mostrar Aviso" }));
        const warningToast = screen.getByRole("status");
        expect(warningToast).toHaveTextContent("Aviso manual");

        const closeBtn = within(warningToast).getByRole("button", { name: "Fechar notificação" });
        expect(closeBtn).toHaveClass("text-slate-500", "focus-visible:ring-2");
        fireEvent.click(closeBtn);
        expect(screen.queryByRole("status")).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole("button", { name: "Mostrar Aviso" }));
        expect(screen.getByRole("status")).toHaveTextContent("Aviso manual");
        act(() => {
          vi.advanceTimersByTime(4500);
        });
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
