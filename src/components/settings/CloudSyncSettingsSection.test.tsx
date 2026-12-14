import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as settingsApi from "../../api/settings";
import type { CloudSyncStatus } from "../../types/settings";
import { ToastProvider } from "../ui/Toast";
import { CloudSyncSettingsSection, DEFAULT_CLOUD_SYNC_STATUS } from "./CloudSyncSettingsSection";

vi.mock("../../api/settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/settings")>();
  return {
    ...actual,
    updateCloudSyncSettings: vi.fn(),
    testCloudSyncConnection: vi.fn(),
    syncCloudDatabase: vi.fn(),
    pushCloudDatabase: vi.fn(),
    pullCloudDatabase: vi.fn(),
  };
});

function renderSection(
  status: CloudSyncStatus = DEFAULT_CLOUD_SYNC_STATUS,
  onStatusChange = vi.fn(),
) {
  return render(
    <ToastProvider>
      <CloudSyncSettingsSection status={status} onStatusChange={onStatusChange} />
    </ToastProvider>,
  );
}

describe("CloudSyncSettingsSection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("enables auto-pull and auto-push by default and saves S3/R2 configuration", async () => {
    const user = userEvent.setup();
    const onStatusChange = vi.fn();
    const savedStatus: CloudSyncStatus = {
      ...DEFAULT_CLOUD_SYNC_STATUS,
      enabled: true,
      configured: true,
      endpointUrl: "https://acct.r2.cloudflarestorage.com",
      bucket: "oficina-backups",
      accessKeyId: "AKIA123",
      hasSecretAccessKey: true,
      state: "local_ahead",
    };
    vi.mocked(settingsApi.updateCloudSyncSettings).mockResolvedValue(savedStatus);

    renderSection(DEFAULT_CLOUD_SYNC_STATUS, onStatusChange);

    expect(screen.getByLabelText(/Auto-pull ao iniciar o aplicativo/i)).toBeChecked();
    expect(screen.getByLabelText(/Auto-push após alterações e ao fechar/i)).toBeChecked();

    await user.click(screen.getByLabelText(/Ativar sincronização na nuvem/i));
    await user.type(
      screen.getByLabelText(/URL do Endpoint S3 \/ R2/i),
      "https://acct.r2.cloudflarestorage.com",
    );
    await user.type(screen.getByLabelText(/^Bucket$/i), "oficina-backups");
    await user.type(screen.getByLabelText(/Access Key ID/i), "AKIA123");
    await user.type(screen.getByLabelText(/^Secret Access Key$/i), "super-secret");

    await user.click(screen.getByRole("button", { name: /Salvar nuvem/i }));

    await waitFor(() => {
      expect(settingsApi.updateCloudSyncSettings).toHaveBeenCalledWith({
        enabled: true,
        endpointUrl: "https://acct.r2.cloudflarestorage.com",
        region: "auto",
        bucket: "oficina-backups",
        objectKey: "oficina.oficina",
        accessKeyId: "AKIA123",
        secretAccessKey: "super-secret",
        autoPullOnStartup: true,
        autoPushEnabled: true,
      });
    });
    expect(onStatusChange).toHaveBeenCalledWith(savedStatus);
  });

  it("tests connection and displays confirmation message", async () => {
    const user = userEvent.setup();
    vi.mocked(settingsApi.testCloudSyncConnection).mockResolvedValue({
      ok: true,
      objectExists: false,
      remoteEtag: null,
      message: "Conexão confirmada! O bucket está acessível e pronto para o primeiro envio.",
    });

    renderSection();

    await user.click(screen.getByRole("button", { name: /Testar conexão/i }));

    expect(
      await screen.findByText(/Conexão confirmada! O bucket está acessível/i),
    ).toBeInTheDocument();
  });

  it("renders conflict resolution actions and allows forced pull with local backup", async () => {
    const user = userEvent.setup();
    const onStatusChange = vi.fn();
    const conflictStatus: CloudSyncStatus = {
      ...DEFAULT_CLOUD_SYNC_STATUS,
      enabled: true,
      configured: true,
      endpointUrl: "https://acct.r2.cloudflarestorage.com",
      bucket: "oficina-backups",
      accessKeyId: "AKIA123",
      hasSecretAccessKey: true,
      state: "conflict",
    };
    const resolvedStatus: CloudSyncStatus = {
      ...conflictStatus,
      state: "up_to_date",
    };
    vi.mocked(settingsApi.pullCloudDatabase).mockResolvedValue({
      action: "pulled",
      message: "Banco de dados atualizado a partir da nuvem com sucesso.",
      databaseReloaded: true,
      backupPath: "C:/backup/oficina.sync-backup-123.oficina",
      status: resolvedStatus,
    });

    renderSection(conflictStatus, onStatusChange);

    await user.click(
      screen.getByRole("button", { name: /Baixar da nuvem \(salvar backup local\)/i }),
    );

    await waitFor(() => {
      expect(settingsApi.pullCloudDatabase).toHaveBeenCalledWith(true);
    });
    expect(onStatusChange).toHaveBeenCalledWith(resolvedStatus);
  });

  it("continues locally without replacing either database or sending a sync request", async () => {
    const user = userEvent.setup();
    renderSection({
      ...DEFAULT_CLOUD_SYNC_STATUS,
      enabled: true,
      configured: true,
      state: "conflict",
    });

    expect(screen.getByRole("alert")).toHaveTextContent("Suas alterações continuam");
    await user.click(screen.getByRole("button", { name: "Continuar sem sincronizar" }));
    expect(screen.getByRole("alert")).toHaveTextContent("A sincronização foi pausada");
    expect(screen.queryByRole("button", { name: /Baixar da nuvem/i })).not.toBeInTheDocument();
    expect(settingsApi.pullCloudDatabase).not.toHaveBeenCalled();
    expect(settingsApi.pushCloudDatabase).not.toHaveBeenCalled();
    expect(settingsApi.syncCloudDatabase).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Rever opções do conflito" }));
    expect(screen.getByRole("button", { name: /Baixar da nuvem/i })).toBeEnabled();
  });

  it("asks before replacing the remote database and can cancel without sending", async () => {
    const user = userEvent.setup();
    const status: CloudSyncStatus = {
      ...DEFAULT_CLOUD_SYNC_STATUS,
      enabled: true,
      configured: true,
      state: "conflict",
    };
    vi.mocked(settingsApi.pushCloudDatabase).mockResolvedValue({
      action: "pushed",
      message: "Banco de dados enviado para a nuvem com sucesso.",
      databaseReloaded: false,
      backupPath: null,
      status: { ...status, state: "up_to_date" },
    });
    renderSection(status);

    const overwrite = screen.getByRole("button", { name: /Enviar local/i });
    await user.click(overwrite);
    expect(settingsApi.pushCloudDatabase).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancelar sobrescrita" }));
    expect(settingsApi.pushCloudDatabase).not.toHaveBeenCalled();

    await user.click(overwrite);
    await user.click(screen.getByRole("button", { name: "Confirmar sobrescrita na nuvem" }));
    expect(settingsApi.pushCloudDatabase).toHaveBeenCalledOnce();
    expect(settingsApi.pushCloudDatabase).toHaveBeenCalledWith(true);
  });
});
