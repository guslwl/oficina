import { emit } from "@tauri-apps/api/event";
import { mockIPC } from "@tauri-apps/api/mocks";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../../App";
import type { Client } from "../../types/client";
import type { DashboardSummary } from "../../types/dashboard";
import type { DatabaseStatus } from "../../types/database";
import type { WorkshopSettings } from "../../types/settings";
import { DatabaseSwitcher } from "./DatabaseSwitcher";

interface DbFixture {
  settings: WorkshopSettings;
  clients: Client[];
}

function makeStatus(overrides?: Partial<DatabaseStatus>): DatabaseStatus {
  return {
    activePath: "C:\\Users\\Usuario\\AppData\\Roaming\\com.oficina.app\\oficina.db",
    fileName: "oficina.db",
    directory: "C:\\Users\\Usuario\\AppData\\Roaming\\com.oficina.app",
    defaultPath: "C:\\Users\\Usuario\\AppData\\Roaming\\com.oficina.app\\oficina.db",
    isDefault: true,
    recentDatabases: [
      {
        path: "D:\\Backups\\filial-norte.db",
        fileName: "filial-norte.db",
        directory: "D:\\Backups",
      },
    ],
    startupWarning: null,
    ...overrides,
  };
}

describe("DatabaseSwitcher unit interactions", () => {
  it("opens popover menu, triggers actions, and closes on Escape", async () => {
    const user = userEvent.setup();
    const onOpenExisting = vi.fn();
    const onCreateNew = vi.fn();
    const onSwitchToPath = vi.fn();
    const onResetToDefault = vi.fn();
    const onRemoveRecent = vi.fn();
    const onOpenFolder = vi.fn();

    render(
      <DatabaseSwitcher
        status={makeStatus({
          activePath: "D:\\Backups\\filial-norte.db",
          fileName: "filial-norte.db",
          directory: "D:\\Backups",
          isDefault: false,
          recentDatabases: [
            {
              path: "D:\\Backups\\filial-norte.db",
              fileName: "filial-norte.db",
              directory: "D:\\Backups",
            },
            {
              path: "E:\\Arquivo\\oficina-2025.db",
              fileName: "oficina-2025.db",
              directory: "E:\\Arquivo",
            },
          ],
        })}
        onOpenExisting={onOpenExisting}
        onCreateNew={onCreateNew}
        onSwitchToPath={onSwitchToPath}
        onResetToDefault={onResetToDefault}
        onRemoveRecent={onRemoveRecent}
        onOpenFolder={onOpenFolder}
      />,
    );

    const trigger = screen.getByRole("button", { name: /Banco de dados ativo: filial-norte\.db/i });
    expect(within(trigger).getByText("Externo")).toBeInTheDocument();

    await user.click(trigger);
    const menu = screen.getByRole("menu", { name: "Opções de banco de dados" });
    expect(menu).toBeInTheDocument();

    await user.click(
      within(menu).getByRole("button", { name: "Remover oficina-2025.db dos recentes" }),
    );
    expect(onRemoveRecent).toHaveBeenCalledWith("E:\\Arquivo\\oficina-2025.db");

    await user.click(within(menu).getByRole("menuitem", { name: /oficina-2025\.db/i }));
    expect(onSwitchToPath).toHaveBeenCalledWith("E:\\Arquivo\\oficina-2025.db");

    await user.click(trigger);
    await user.click(screen.getByRole("menuitem", { name: /Abrir outro banco/i }));
    expect(onOpenExisting).toHaveBeenCalledTimes(1);

    await user.click(trigger);
    await user.click(screen.getByRole("menuitem", { name: /Criar novo banco/i }));
    expect(onCreateNew).toHaveBeenCalledTimes(1);

    await user.click(trigger);
    await user.click(screen.getByRole("menuitem", { name: /Voltar para o banco padrão/i }));
    expect(onResetToDefault).toHaveBeenCalledTimes(1);

    await user.click(trigger);
    await user.click(screen.getByRole("menuitem", { name: /Abrir pasta/i }));
    expect(onOpenFolder).toHaveBeenCalledTimes(1);

    await user.click(trigger);
    expect(screen.getByRole("menu", { name: "Opções de banco de dados" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(
      screen.queryByRole("menu", { name: "Opções de banco de dados" }),
    ).not.toBeInTheDocument();
  });
});

describe("App multi-database switching integration", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it("reloads workshop settings and active screen data cleanly across switches and dismisses startup warnings", async () => {
    const user = userEvent.setup();

    const defaultPath = "C:\\AppData\\com.oficina.app\\oficina.db";
    const externalPath = "D:\\Oficinas\\filial-b.db";
    const createdPath = "D:\\Oficinas\\nova-unidade.oficina";

    const fixtures: Record<string, DbFixture> = {
      [defaultPath]: {
        settings: {
          id: 1,
          legalName: "Oficina Matriz Ltda",
          tradeName: "Oficina Matriz",
          cnpj: "12.345.678/0001-95",
          address: "Rua Matriz, 10",
          phone: "(11) 1111-1111",
          email: "matriz@oficina.com",
          updatedAt: "2026-12-07T00:00:00Z",
        },
        clients: [
          {
            id: 1,
            name: "Cliente Matriz",
            phone: "(11) 99999-0001",
            document: null,
            email: null,
            notes: null,
            createdAt: "2026-12-01T00:00:00Z",
            updatedAt: "2026-12-01T00:00:00Z",
            archivedAt: null,
          },
        ],
      },
      [externalPath]: {
        settings: {
          id: 1,
          legalName: "Oficina Filial B Ltda",
          tradeName: "Filial B",
          cnpj: "98.765.432/0001-10",
          address: "Av. Filial, 200",
          phone: "(21) 2222-2222",
          email: "filialb@oficina.com",
          updatedAt: "2026-12-07T00:00:00Z",
        },
        clients: [
          {
            id: 10,
            name: "Cliente Filial B",
            phone: "(21) 98888-0002",
            document: null,
            email: null,
            notes: null,
            createdAt: "2026-12-02T00:00:00Z",
            updatedAt: "2026-12-02T00:00:00Z",
            archivedAt: null,
          },
        ],
      },
      [createdPath]: {
        settings: {
          id: 1,
          legalName: "",
          tradeName: null,
          cnpj: "",
          address: "",
          phone: "",
          email: null,
          updatedAt: "2026-12-08T00:00:00Z",
        },
        clients: [],
      },
    };

    let activePath = defaultPath;
    let startupWarning: string | null =
      "Não foi possível abrir o banco configurado (Z:\\removido.db). O banco padrão foi carregado.";
    let recentPaths: string[] = [externalPath];

    function currentStatus(): DatabaseStatus {
      const fileName = activePath.split("\\").pop() ?? activePath;
      const directory = activePath.slice(0, Math.max(0, activePath.length - fileName.length - 1));
      return {
        activePath,
        fileName,
        directory,
        defaultPath,
        isDefault: activePath === defaultPath,
        recentDatabases: recentPaths.map((path) => {
          const name = path.split("\\").pop() ?? path;
          const dir = path.slice(0, Math.max(0, path.length - name.length - 1));
          return { path, fileName: name, directory: dir };
        }),
        startupWarning,
      };
    }

    function invoke(cmd: string, args?: unknown) {
      const activeFixture = fixtures[activePath];
      switch (cmd) {
        case "get_database_status":
          return currentStatus();
        case "pick_database_file":
          return externalPath;
        case "pick_new_database_file":
          return createdPath;
        case "switch_database": {
          const { path } = args as { path: string };
          activePath = path;
          startupWarning = null;
          if (path !== defaultPath) {
            recentPaths = [path, ...recentPaths.filter((p) => p !== path)];
          }
          return currentStatus();
        }
        case "create_database": {
          const { path } = args as { path: string };
          activePath = path;
          startupWarning = null;
          recentPaths = [path, ...recentPaths.filter((p) => p !== path)];
          return currentStatus();
        }
        case "reset_to_default_database":
          activePath = defaultPath;
          startupWarning = null;
          return currentStatus();
        case "remove_recent_database": {
          const { path } = args as { path: string };
          recentPaths = recentPaths.filter((p) => p !== path);
          return currentStatus();
        }
        case "open_database_folder":
          return null;
        case "get_workshop_settings":
          return activeFixture.settings;
        case "get_dashboard_summary": {
          const summary: DashboardSummary = {
            openCount: 0,
            inProgressCount: 0,
            waitingPartsCount: 0,
            completedCount: 0,
            activeClientsCount: activeFixture.clients.length,
            activeVehiclesCount: 0,
            recentOrders: [],
          };
          return summary;
        }
        case "list_clients":
          return activeFixture.clients;
        case "list_vehicles":
          return [];
        case "list_service_orders":
          return [];
        default:
          return null;
      }
    }

    mockIPC(invoke, { shouldMockEvents: true });

    render(<App />);

    // Startup fallback warning banner appears and can be dismissed
    expect(await screen.findByText("Aviso sobre o banco de dados")).toBeInTheDocument();
    expect(screen.getByText(/Z:\\removido\.db/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Dispensar" }));
    expect(screen.queryByText("Aviso sobre o banco de dados")).not.toBeInTheDocument();

    // Navigate to Clientes on default DB
    const nav = screen.getByRole("navigation", { name: /Navegação principal/i });
    await user.click(within(nav).getByRole("button", { name: "Clientes" }));
    expect(await screen.findByText("Cliente Matriz")).toBeInTheDocument();
    expect(screen.getAllByText("Oficina Matriz").length).toBeGreaterThanOrEqual(1);

    // Switch to external DB via picker
    const dbButton = screen.getByRole("button", { name: /Banco de dados ativo: oficina\.db/i });
    await user.click(dbButton);
    await user.click(screen.getByRole("menuitem", { name: /Abrir outro banco/i }));

    // Clients screen remounts with Filial B data & workshop name updates
    expect(await screen.findByText("Cliente Filial B")).toBeInTheDocument();
    expect(screen.queryByText("Cliente Matriz")).not.toBeInTheDocument();
    expect(screen.getAllByText("Filial B").length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByRole("button", { name: /Banco de dados ativo: filial-b\.db \(Externo\)/i }),
    ).toBeInTheDocument();

    // Create new DB -> shows unconfigured workshop onboarding
    await user.click(
      screen.getByRole("button", { name: /Banco de dados ativo: filial-b\.db \(Externo\)/i }),
    );
    await user.click(screen.getByRole("menuitem", { name: /Criar novo banco/i }));
    expect(await screen.findByText("Configure os dados da oficina")).toBeInTheDocument();
    expect(screen.queryByText("Cliente Filial B")).not.toBeInTheDocument();

    // Reset back to default DB
    await user.click(
      screen.getByRole("button", {
        name: /Banco de dados ativo: nova-unidade\.oficina \(Externo\)/i,
      }),
    );
    await user.click(screen.getByRole("menuitem", { name: /Voltar para o banco padrão/i }));
    expect(await screen.findByText("Cliente Matriz")).toBeInTheDocument();

    // Opening a file from the operating system replaces the current database session.
    activePath = createdPath;
    await act(() => emit("oficina:database-opened", currentStatus()));
    expect(await screen.findByText("Configure os dados da oficina")).toBeInTheDocument();
    expect(screen.queryByText("Cliente Matriz")).not.toBeInTheDocument();

    startupWarning = "Não foi possível abrir o arquivo inválido.oficina.";
    await act(() => emit("oficina:database-opened", currentStatus()));
    expect(await screen.findByText(startupWarning)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Banco de dados ativo: nova-unidade\.oficina/i }),
    ).toBeInTheDocument();
  });
});
