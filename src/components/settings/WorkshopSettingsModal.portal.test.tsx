import { mockIPC } from "@tauri-apps/api/mocks";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { McpServerStatus, PortalServerStatus, WorkshopSettings } from "../../types/settings";
import { ToastProvider } from "../ui/Toast";
import { buildCloudflaredCommand, WorkshopSettingsModal } from "./WorkshopSettingsModal";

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

const DEFAULT_MCP: McpServerStatus = {
  enabled: false,
  port: 47821,
  readOnly: true,
  running: false,
  url: "http://127.0.0.1:47821/mcp",
  lastError: null,
};

describe("WorkshopSettingsModal Portal Externo (Celular) section", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("displays Parado, Em execução, and Erro statuses with local URL and Cloudflare Tunnel guide", async () => {
    const user = userEvent.setup();
    const portalStates: PortalServerStatus[] = [
      {
        enabled: false,
        port: 47822,
        running: false,
        url: "http://127.0.0.1:47822",
        hasPassword: false,
        lastError: null,
      },
      {
        enabled: true,
        port: 47822,
        running: true,
        url: "http://127.0.0.1:47822",
        hasPassword: true,
        lastError: null,
      },
      {
        enabled: true,
        port: 47822,
        running: false,
        url: "http://127.0.0.1:47822",
        hasPassword: true,
        lastError: "Porta 47822 já está em uso.",
      },
    ];

    // 1. Parado
    mockIPC((cmd) => {
      if (cmd === "get_mcp_server_status") return DEFAULT_MCP;
      if (cmd === "get_portal_server_status") return portalStates[0];
      return null;
    });

    const { unmount } = render(
      <ToastProvider>
        <WorkshopSettingsModal
          open={true}
          settings={POPULATED_SETTINGS}
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </ToastProvider>,
    );

    await user.click(screen.getByRole("tab", { name: "Portal externo" }));
    expect(await screen.findByText("Portal Externo (Celular)")).toBeVisible();
    expect(screen.getByText("Parado")).toBeInTheDocument();
    expect(screen.getByText("URL local: http://127.0.0.1:47822")).toBeInTheDocument();
    expect(screen.getByText(/1\. Quick Tunnel no Windows/i)).toBeInTheDocument();
    expect(screen.getByText(/winget install Cloudflare\.cloudflared/i)).toBeInTheDocument();
    expect(screen.getByText(/2\. Named Tunnel como serviço do Windows/i)).toBeInTheDocument();
    expect(screen.getByText(/cloudflared service install/i)).toBeInTheDocument();
    expect(screen.getByText(/Cloudflare Access/i)).toBeInTheDocument();
    unmount();

    // 2. Em execução
    mockIPC((cmd) => {
      if (cmd === "get_mcp_server_status") return DEFAULT_MCP;
      if (cmd === "get_portal_server_status") return portalStates[1];
      return null;
    });

    const runningRender = render(
      <ToastProvider>
        <WorkshopSettingsModal
          open={true}
          settings={POPULATED_SETTINGS}
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </ToastProvider>,
    );
    await user.click(screen.getByRole("tab", { name: "Portal externo" }));
    expect(await screen.findByText("Em execução")).toBeVisible();
    expect(screen.getByText(/Senha configurada\./i)).toBeInTheDocument();
    runningRender.unmount();

    // 3. Erro
    mockIPC((cmd) => {
      if (cmd === "get_mcp_server_status") return DEFAULT_MCP;
      if (cmd === "get_portal_server_status") return portalStates[2];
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
    await user.click(screen.getByRole("tab", { name: "Portal externo" }));
    expect(await screen.findByText("Erro")).toBeVisible();
    expect(screen.getByText("Porta 47822 já está em uso.")).toBeInTheDocument();
  });

  it("validates port range, MCP port conflict, password requirements, and toggles password visibility distinctly", async () => {
    const user = userEvent.setup();
    const updatePortalSpy = vi.fn();

    mockIPC((cmd) => {
      if (cmd === "get_mcp_server_status") return DEFAULT_MCP;
      if (cmd === "get_portal_server_status") {
        return {
          enabled: false,
          port: 47822,
          running: false,
          url: "http://127.0.0.1:47822",
          hasPassword: false,
          lastError: null,
        } satisfies PortalServerStatus;
      }
      if (cmd === "update_portal_settings") {
        updatePortalSpy();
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

    await user.click(screen.getByRole("tab", { name: "Portal externo" }));
    const portalPortInput = await screen.findByLabelText("Porta do portal");
    expect(portalPortInput).toHaveValue(47822);

    // Distinct password visibility toggle aria-labels (does not collide with MCP/integration key toggle)
    const portalPasswordInput = screen.getByLabelText("Senha / PIN de acesso");
    expect(portalPasswordInput).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: "Mostrar senha do portal" }));
    expect(portalPasswordInput).toHaveAttribute("type", "text");
    await user.click(screen.getByRole("button", { name: "Ocultar senha do portal" }));
    expect(portalPasswordInput).toHaveAttribute("type", "password");

    // Enabling without hasPassword and empty password triggers validation error
    await user.click(screen.getByLabelText(/Ativar servidor do portal externo/i));
    await user.click(screen.getByRole("button", { name: "Salvar Configurações" }));
    expect(
      await screen.findByText("Defina uma senha/PIN de acesso antes de ativar o portal externo."),
    ).toBeInTheDocument();

    // Short password (< 4 chars) rejected
    await user.type(portalPasswordInput, "123");
    await user.click(screen.getByRole("button", { name: "Salvar Configurações" }));
    expect(
      await screen.findByText("A senha de acesso deve ter entre 4 e 128 caracteres."),
    ).toBeInTheDocument();

    // Out-of-range port (< 1024) rejected
    await user.clear(portalPasswordInput);
    await user.type(portalPasswordInput, "1234");
    await user.clear(portalPortInput);
    await user.type(portalPortInput, "80");
    await user.click(screen.getByRole("button", { name: "Salvar Configurações" }));
    expect(
      await screen.findByText("A porta do portal externo deve estar entre 1024 e 65535."),
    ).toBeInTheDocument();

    // Conflict with MCP port (47821) rejected client-side
    await user.clear(portalPortInput);
    await user.type(portalPortInput, "47821");
    await user.click(screen.getByRole("button", { name: "Salvar Configurações" }));
    expect(
      await screen.findByText(
        "A porta do portal externo não pode ser igual à porta do servidor MCP.",
      ),
    ).toBeInTheDocument();

    expect(updatePortalSpy).not.toHaveBeenCalled();
  });

  it("saves portal independently when Razão Social is empty, preserves blank password when hasPassword is true, and copies cloudflared command", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const updatePortalCalls: unknown[] = [];
    mockIPC((cmd, args) => {
      if (cmd === "get_mcp_server_status") return DEFAULT_MCP;
      if (cmd === "get_portal_server_status") {
        return {
          enabled: false,
          port: 47822,
          running: false,
          url: "http://127.0.0.1:47822",
          hasPassword: true,
          lastError: null,
        } satisfies PortalServerStatus;
      }
      if (cmd === "update_portal_settings") {
        const { input } = args as { input: unknown };
        updatePortalCalls.push(input);
        return {
          enabled: true,
          port: 48200,
          running: true,
          url: "http://127.0.0.1:48200",
          hasPassword: true,
          lastError: null,
        } satisfies PortalServerStatus;
      }
      return null;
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

    await user.click(screen.getByRole("tab", { name: "Portal externo" }));
    expect(await screen.findByText("Portal Externo (Celular)")).toBeVisible();
    await user.click(screen.getByLabelText(/Ativar servidor do portal externo/i));

    const portalPortInput = screen.getByLabelText("Porta do portal");
    await user.clear(portalPortInput);
    await user.type(portalPortInput, "48200");

    // Copy cloudflared command for updated port
    expect(buildCloudflaredCommand(48200)).toBe("cloudflared tunnel --url http://127.0.0.1:48200");
    await user.click(screen.getByRole("button", { name: "Copiar comando cloudflared" }));
    expect(await screen.findByRole("button", { name: "Comando copiado!" })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith("cloudflared tunnel --url http://127.0.0.1:48200");

    // Leave password blank -> preserves existing hash (sends password: null) and saves without Razão Social
    await user.click(screen.getByRole("button", { name: "Salvar Configurações" }));

    await waitFor(() => {
      expect(updatePortalCalls).toEqual([{ enabled: true, port: 48200, password: null }]);
    });
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("routes AppError.field errors separately for MCP (mcpPort) vs Portal (portalPort & portalPassword)", async () => {
    const user = userEvent.setup();
    let mode: "mcp_port_err" | "portal_port_err" | "portal_pw_err" = "mcp_port_err";

    mockIPC((cmd) => {
      if (cmd === "get_mcp_server_status") return DEFAULT_MCP;
      if (cmd === "get_portal_server_status") {
        return {
          enabled: false,
          port: 47822,
          running: false,
          url: "http://127.0.0.1:47822",
          hasPassword: true,
          lastError: null,
        } satisfies PortalServerStatus;
      }
      if (cmd === "update_mcp_settings") {
        if (mode === "mcp_port_err") {
          throw { code: "CONFLICT", field: "port", message: "Erro na porta do MCP." };
        }
        return { ...DEFAULT_MCP, port: 47830, url: "http://127.0.0.1:47830/mcp" };
      }
      if (cmd === "update_portal_settings") {
        if (mode === "portal_port_err") {
          throw { code: "CONFLICT", field: "port", message: "Erro na porta do Portal." };
        }
        if (mode === "portal_pw_err") {
          throw {
            code: "VALIDATION_ERROR",
            field: "password",
            message: "Erro na senha do Portal.",
          };
        }
      }
      return null;
    });

    render(
      <ToastProvider>
        <WorkshopSettingsModal
          open={true}
          settings={EMPTY_SETTINGS}
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />
      </ToastProvider>,
    );

    await user.click(screen.getByRole("tab", { name: "Integração IA" }));
    const mcpPortInput = await screen.findByLabelText("Porta local");
    const portalPortInput = screen.getByLabelText("Porta do portal");
    const portalPasswordInput = screen.getByLabelText("Senha / PIN de acesso");

    // 1. MCP port error routes to mcpPort field only
    await user.clear(mcpPortInput);
    await user.type(mcpPortInput, "47830");
    await user.click(screen.getByRole("button", { name: "Salvar Configurações" }));
    expect(await screen.findByText("Erro na porta do MCP.")).toBeInTheDocument();
    expect(mcpPortInput).toHaveAttribute("aria-invalid", "true");
    expect(portalPortInput).toHaveAttribute("aria-invalid", "false");

    // 2. Portal port error routes to portalPort field
    mode = "portal_port_err";
    await user.click(screen.getByRole("tab", { name: "Portal externo" }));
    await user.clear(portalPortInput);
    await user.type(portalPortInput, "47831");
    await user.click(screen.getByRole("button", { name: "Salvar Configurações" }));
    expect(await screen.findByText("Erro na porta do Portal.")).toBeInTheDocument();
    expect(portalPortInput).toHaveAttribute("aria-invalid", "true");

    // 3. Portal password error routes to portalPassword field
    mode = "portal_pw_err";
    await user.clear(portalPortInput);
    await user.type(portalPortInput, "47832");
    await user.type(portalPasswordInput, "nova123");
    await user.click(screen.getByRole("button", { name: "Salvar Configurações" }));
    expect(await screen.findByText("Erro na senha do Portal.")).toBeInTheDocument();
    expect(portalPasswordInput).toHaveAttribute("aria-invalid", "true");
  });

  it("allows disabling the portal even when its port matches a disabled MCP port", async () => {
    const user = userEvent.setup();
    const updatePortalCalls: unknown[] = [];

    mockIPC((cmd, args) => {
      if (cmd === "get_mcp_server_status") {
        return {
          ...DEFAULT_MCP,
          enabled: false,
          port: 47821,
          running: false,
        } satisfies McpServerStatus;
      }
      if (cmd === "get_portal_server_status") {
        return {
          enabled: true,
          port: 47821,
          running: true,
          url: "http://127.0.0.1:47821",
          hasPassword: true,
          lastError: null,
        } satisfies PortalServerStatus;
      }
      if (cmd === "update_portal_settings") {
        const { input } = args as { input: unknown };
        updatePortalCalls.push(input);
        return {
          enabled: false,
          port: 47821,
          running: false,
          url: "http://127.0.0.1:47821",
          hasPassword: true,
          lastError: null,
        } satisfies PortalServerStatus;
      }
      return null;
    });

    const onClose = vi.fn();
    render(
      <ToastProvider>
        <WorkshopSettingsModal
          open={true}
          settings={EMPTY_SETTINGS}
          onClose={onClose}
          onSaved={vi.fn()}
        />
      </ToastProvider>,
    );

    await user.click(screen.getByRole("tab", { name: "Portal externo" }));
    expect(await screen.findByText("Em execução")).toBeVisible();
    await user.click(screen.getByLabelText(/Ativar servidor do portal externo/i));
    await user.click(screen.getByRole("button", { name: "Salvar Configurações" }));

    await waitFor(() => {
      expect(updatePortalCalls).toEqual([{ enabled: false, port: 47821, password: null }]);
    });
    expect(
      screen.queryByText("A porta do portal externo não pode ser igual à porta do servidor MCP."),
    ).not.toBeInTheDocument();
    expect(onClose).toHaveBeenCalled();
  });
});
