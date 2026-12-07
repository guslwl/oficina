import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Wrench } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { Badge, ServiceOrderStatusBadge } from "./Badge";
import { Button } from "./Button";
import { Input } from "./Input";
import { Modal } from "./Modal";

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
    });
  });

  describe("Input", () => {
    it("associates label with generated id and renders hint", () => {
      render(<Input label="Placa" hint="Ex.: ABC1D23" placeholder="ABC1D23" />);

      const input = screen.getByLabelText("Placa");
      expect(input).toHaveAttribute("aria-invalid", "false");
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

    it("renders accessible dialog and closes on close button or Escape", async () => {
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

      await user.keyboard("{Escape}");
      expect(onClose).toHaveBeenCalledTimes(1);

      const closeButtons = screen.getAllByRole("button", { name: "Fechar" });
      await user.click(closeButtons[closeButtons.length - 1]);
      expect(onClose).toHaveBeenCalledTimes(2);
    });
  });

  describe("Badge", () => {
    it("renders variants and all service order status badges in pt-BR", () => {
      render(
        <div>
          <Badge variant="info">Informação</Badge>
          <ServiceOrderStatusBadge status="open" />
          <ServiceOrderStatusBadge status="in_progress" />
          <ServiceOrderStatusBadge status="waiting_parts" />
          <ServiceOrderStatusBadge status="completed" />
          <ServiceOrderStatusBadge status="canceled" />
        </div>,
      );

      expect(screen.getByText("Informação")).toBeInTheDocument();
      expect(screen.getByText("Aberta")).toBeInTheDocument();
      expect(screen.getByText("Em andamento")).toBeInTheDocument();
      expect(screen.getByText("Aguardando peças")).toBeInTheDocument();
      expect(screen.getByText("Concluída")).toBeInTheDocument();
      expect(screen.getByText("Cancelada")).toBeInTheDocument();
    });
  });
});
