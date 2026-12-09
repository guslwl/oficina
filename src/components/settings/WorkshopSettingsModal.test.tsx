import { mockIPC } from "@tauri-apps/api/mocks";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { McpServerStatus, WorkshopSettings } from "../../types/settings";
import { ToastProvider } from "../ui/Toast";
import { WorkshopSettingsModal } from "./WorkshopSettingsModal";

const EMPTY_SETTINGS: WorkshopSettings = {
  id: 1,
  legalName: "",
  tradeName: null,
  cnpj: "",
  address: "",
  phone: "",
  email: null,
  updatedAt: "",
};

const POPULATED_SETTINGS: WorkshopSettings = {
  id: 1,
  legalName: "Auto Mecânica Silva Ltda",
  tradeName: "Oficina Silva",
  cnpj: "12.345.678/0001-95",
  address: "Rua das Flores, 100",
  phone: "(11) 99999-0000",
  email: "contato@silva.com.br",
  updatedAt: "2026-12-08T10:00:00Z",
};

describe("WorkshopSettingsModal MCP integration section", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("loads MCP status, allows enabling/port/readOnly save even without Razão Social, and copies config", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const updateMcpCalls: unknown[] = [];
    let currentMcp: McpServerStatus = {
      enabled: false,
      port: 47821,
      readOnly: true,
      running: false,
      url: "http://127.0.0.1:47821/mcp",
      lastError: null,
    };

    mockIPC((cmd, args) => {
      switch (cmd) {
        case "get_simples_api_key":
          return null;
        case "get_mcp_server_status":
          return currentMcp;
        case "update_mcp_settings": {
          const { input } = args as {
            input: { enabled: boolean; port: number; readOnly: boolean };
          };
          updateMcpCalls.push(input);
          currentMcp = {
            ...input,
            running: input.enabled,
            url: `http://127.0.0.1:${input.port}/mcp`,
            lastError: null,
          };
          return currentMcp;
        }
        default:
          return null;
      }
    });

    const onClose = vi.fn();
    const onSaved = vi.fn();

    render(
      <ToastProvider>
        <WorkshopSettingsModal
          open={true}
          settings={EMPTY_SETTINGS}
          onClose={onClose}
          onSaved={onSaved}
        />
      </ToastProvider>,
    );

    await user.click(screen.getByRole("tab", { name: "Integração IA" }));
    expect(await screen.findByText("Integração IA (MCP)")).toBeInTheDocument();
    expect(screen.getByText("Inativo")).toBeInTheDocument();

    await user.click(screen.getByLabelText(/Ativar servidor MCP local/i));
    await user.click(screen.getByLabelText(/Modo somente leitura/i));
    const portInput = screen.getByLabelText("Porta local");
    await user.clear(portInput);
    await user.type(portInput, "48100");

    expect(screen.queryByRole("button", { name: "Copiar URL" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copiar config MCP" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Copiar prompt para configuração" }));
    expect(await screen.findByRole("button", { name: "Prompt copiado!" })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledTimes(1);
    const copiedPrompt = writeText.mock.calls[0]?.[0] as string;
    expect(copiedPrompt).toContain("http://127.0.0.1:48100/mcp");
    expect(copiedPrompt).toContain('"mcpServers"');
    expect(copiedPrompt).toContain("http://127.0.0.1:48100/skills/oficina-mcp/SKILL.md");
    expect(copiedPrompt).toContain("http://127.0.0.1:48100/skills/oficina-mcp/references/tools.md");

    await user.click(screen.getByRole("button", { name: "Salvar Configurações" }));

    await waitFor(() => {
      expect(updateMcpCalls).toEqual([{ enabled: true, port: 48100, readOnly: false }]);
    });
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("validates invalid MCP port range before submitting", async () => {
    const user = userEvent.setup();
    const updateMcpSpy = vi.fn();

    mockIPC((cmd) => {
      if (cmd === "get_simples_api_key") {
        return null;
      }
      if (cmd === "get_mcp_server_status") {
        return {
          enabled: true,
          port: 47821,
          readOnly: true,
          running: true,
          url: "http://127.0.0.1:47821/mcp",
          lastError: null,
        };
      }
      if (cmd === "update_mcp_settings") {
        updateMcpSpy();
      }
      return null;
    });

    render(
      <ToastProvider>
        <WorkshopSettingsModal
          open={true}
          settings={POPULATED_SETTINGS}
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </ToastProvider>,
    );

    await user.click(screen.getByRole("tab", { name: "Integração IA" }));
    expect(await screen.findByText("Ativo")).toBeInTheDocument();
    const portInput = screen.getByLabelText("Porta local");
    await user.clear(portInput);
    await user.type(portInput, "80");

    await user.click(screen.getByRole("button", { name: "Salvar Configurações" }));

    expect(
      await screen.findByText("A porta do servidor MCP deve estar entre 1024 e 65535."),
    ).toBeInTheDocument();
    expect(updateMcpSpy).not.toHaveBeenCalled();
  });
});
