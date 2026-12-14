import {
  AlertTriangle,
  Check,
  Cloud,
  CloudDownload,
  CloudUpload,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { useEffect, useId, useState } from "react";
import {
  pullCloudDatabase,
  pushCloudDatabase,
  syncCloudDatabase,
  testCloudSyncConnection,
  updateCloudSyncSettings,
} from "../../api/settings";
import { AppError } from "../../types/error";
import type {
  CloudSyncActionResult,
  CloudSyncStateKind,
  CloudSyncStatus,
  UpdateCloudSyncSettingsInput,
} from "../../types/settings";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { useToast } from "../ui/Toast";

export const DEFAULT_CLOUD_SYNC_STATUS: CloudSyncStatus = {
  enabled: false,
  configured: false,
  endpointUrl: "",
  region: "auto",
  bucket: "",
  objectKey: "oficina.oficina",
  accessKeyId: "",
  hasSecretAccessKey: false,
  autoPullOnStartup: true,
  autoPushEnabled: true,
  syncing: false,
  state: "disabled",
  lastSyncedAt: null,
  lastSyncedEtag: null,
  remoteEtag: null,
  lastError: null,
};

export function formatCloudSyncStateBadge(
  state: CloudSyncStateKind,
  syncing: boolean,
): {
  label: string;
  className: string;
} {
  if (syncing) {
    return { label: "Sincronizando…", className: "bg-blue-100 text-blue-800" };
  }
  switch (state) {
    case "up_to_date":
      return { label: "Sincronizado", className: "bg-emerald-100 text-emerald-800" };
    case "local_ahead":
      return { label: "Alterações locais", className: "bg-amber-100 text-amber-800" };
    case "remote_ahead":
      return { label: "Atualização na nuvem", className: "bg-blue-100 text-blue-800" };
    case "remote_missing":
      return { label: "Pronto para 1º envio", className: "bg-blue-100 text-blue-800" };
    case "conflict":
      return { label: "Conflito", className: "bg-red-100 text-red-700" };
    case "error":
      return { label: "Erro", className: "bg-red-100 text-red-700" };
    case "unconfigured":
      return { label: "Incompleto", className: "bg-amber-100 text-amber-800" };
    case "disabled":
      return { label: "Desativado", className: "bg-slate-200 text-slate-700" };
  }
}

export interface CloudSyncSettingsSectionProps {
  status: CloudSyncStatus;
  disabled?: boolean;
  onStatusChange: (next: CloudSyncStatus) => void;
}

export function CloudSyncSettingsSection({
  status,
  disabled = false,
  onStatusChange,
}: CloudSyncSettingsSectionProps) {
  const { showToast } = useToast();
  const [enabled, setEnabled] = useState(status.enabled);
  const [endpointUrl, setEndpointUrl] = useState(status.endpointUrl);
  const [region, setRegion] = useState(status.region || "auto");
  const [bucket, setBucket] = useState(status.bucket);
  const [objectKey, setObjectKey] = useState(status.objectKey || "oficina.oficina");
  const [accessKeyId, setAccessKeyId] = useState(status.accessKeyId);
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [autoPullOnStartup, setAutoPullOnStartup] = useState(status.autoPullOnStartup);
  const [autoPushEnabled, setAutoPushEnabled] = useState(status.autoPushEnabled);

  const [savingSync, setSavingSync] = useState(false);
  const [testing, setTesting] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [conflictOptionsHidden, setConflictOptionsHidden] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const enabledId = useId();
  const autoPullId = useId();
  const autoPushId = useId();
  const endpointId = useId();
  const regionId = useId();
  const bucketId = useId();
  const objectKeyId = useId();
  const accessKeyIdInput = useId();
  const secretKeyId = useId();

  useEffect(() => {
    setEnabled(status.enabled);
    setEndpointUrl(status.endpointUrl);
    setRegion(status.region || "auto");
    setBucket(status.bucket);
    setObjectKey(status.objectKey || "oficina.oficina");
    setAccessKeyId(status.accessKeyId);
    setAutoPullOnStartup(status.autoPullOnStartup);
    setAutoPushEnabled(status.autoPushEnabled);
    setSecretAccessKey("");
    setFieldErrors({});
  }, [
    status.enabled,
    status.endpointUrl,
    status.region,
    status.bucket,
    status.objectKey,
    status.accessKeyId,
    status.autoPullOnStartup,
    status.autoPushEnabled,
  ]);

  const busy = disabled || savingSync || testing || syncBusy || status.syncing;

  function buildInput(): UpdateCloudSyncSettingsInput {
    return {
      enabled,
      endpointUrl: endpointUrl.trim(),
      region: region.trim() || "auto",
      bucket: bucket.trim(),
      objectKey: objectKey.trim() || "oficina.oficina",
      accessKeyId: accessKeyId.trim(),
      secretAccessKey: secretAccessKey.trim() ? secretAccessKey.trim() : null,
      autoPullOnStartup,
      autoPushEnabled,
    };
  }

  function clearFieldError(field: string) {
    setFieldErrors((prev) => {
      if (!prev[field]) {
        return prev;
      }
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function handleAppError(error: unknown, fallback: string) {
    if (error instanceof AppError) {
      if (error.field) {
        setFieldErrors((prev) => ({ ...prev, [error.field as string]: error.message }));
      }
      showToast({ message: error.message, variant: "error" });
      return;
    }
    showToast({ message: fallback, variant: "error" });
  }

  async function handleSave() {
    setSavingSync(true);
    setFieldErrors({});
    setTestFeedback(null);
    try {
      const updated = await updateCloudSyncSettings(buildInput());
      onStatusChange(updated);
      setSecretAccessKey("");
      showToast({
        message: "Configurações de sincronização na nuvem salvas.",
        variant: "success",
      });
    } catch (error) {
      handleAppError(error, "Não foi possível salvar a sincronização na nuvem.");
    } finally {
      setSavingSync(false);
    }
  }

  async function handleTestConnection() {
    setTesting(true);
    setFieldErrors({});
    setTestFeedback(null);
    try {
      const result = await testCloudSyncConnection(buildInput());
      setTestFeedback({ ok: result.ok, message: result.message });
    } catch (error) {
      const message =
        error instanceof AppError
          ? error.message
          : "Não foi possível testar a conexão com a nuvem.";
      if (error instanceof AppError && error.field) {
        setFieldErrors((prev) => ({ ...prev, [error.field as string]: error.message }));
      }
      setTestFeedback({ ok: false, message });
    } finally {
      setTesting(false);
    }
  }

  async function runSyncAction(fn: () => Promise<CloudSyncActionResult>, fallbackError: string) {
    setSyncBusy(true);
    try {
      const res = await fn();
      onStatusChange(res.status);
      showToast({
        message: res.message,
        variant: res.action === "conflict" ? "info" : "success",
      });
    } catch (error) {
      handleAppError(error, fallbackError);
    } finally {
      setSyncBusy(false);
    }
  }

  const badge = formatCloudSyncStateBadge(status.state, status.syncing || syncBusy);

  return (
    <div className="space-y-3 border-t border-slate-200 pt-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Cloud className="h-4 w-4 text-blue-600" aria-hidden="true" />
            Sincronização na Nuvem (S3 / Cloudflare R2)
          </h3>
          <p className="mt-0.5 text-xs text-slate-600">
            Salve e sincronize o banco de dados entre computadores usando Cloudflare R2, AWS S3 ou
            serviço compatível.
          </p>
        </div>
        <span
          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${badge.className}`}
        >
          {badge.label}
        </span>
      </div>

      {status.lastError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
          <span>{status.lastError}</span>
        </div>
      ) : null}

      {status.state === "conflict" ? (
        <div
          role="alert"
          className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
        >
          <p className="font-semibold">A versão na nuvem mudou. A sincronização foi pausada.</p>
          <p>Suas alterações continuam neste computador. As alterações não são mescladas.</p>
          {conflictOptionsHidden ? (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setConflictOptionsHidden(false)}
            >
              Rever opções do conflito
            </Button>
          ) : (
            <>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setConfirmOverwrite(false);
                    setConflictOptionsHidden(true);
                  }}
                >
                  Continuar sem sincronizar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  icon={<CloudDownload className="h-3.5 w-3.5" />}
                  disabled={busy}
                  onClick={() =>
                    void runSyncAction(
                      () => pullCloudDatabase(true),
                      "Não foi possível baixar o banco da nuvem.",
                    )
                  }
                >
                  Baixar da nuvem (salvar backup local)
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="danger"
                  icon={<CloudUpload className="h-3.5 w-3.5" />}
                  disabled={busy || confirmOverwrite}
                  onClick={() => setConfirmOverwrite(true)}
                >
                  Enviar local (sobrescrever nuvem)
                </Button>
              </div>
              <p>Ao baixar, o Oficina guarda um backup local antes de trocar o banco ativo.</p>
              {confirmOverwrite ? (
                <div className="space-y-2 rounded border border-amber-300 p-2">
                  <p>
                    Esta opção substitui a cópia na nuvem pelo banco deste computador, sem guardar
                    um backup da cópia remota.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => setConfirmOverwrite(false)}
                    >
                      Cancelar sobrescrita
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      disabled={busy}
                      onClick={() => {
                        setConfirmOverwrite(false);
                        void runSyncAction(
                          () => pushCloudDatabase(true),
                          "Não foi possível enviar o banco local.",
                        );
                      }}
                    >
                      Confirmar sobrescrita na nuvem
                    </Button>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
        <label
          htmlFor={enabledId}
          className="flex cursor-pointer items-start gap-2.5 text-sm text-slate-800"
        >
          <input
            id={enabledId}
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            disabled={busy}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <span>
            <span className="font-medium text-slate-900">Ativar sincronização na nuvem</span>
            <span className="block text-xs text-slate-600">
              Mantém o banco local rápido (offline-first) e sincroniza snapshots com a nuvem.
            </span>
          </span>
        </label>

        <label
          htmlFor={autoPullId}
          className="flex cursor-pointer items-start gap-2.5 text-sm text-slate-800"
        >
          <input
            id={autoPullId}
            type="checkbox"
            checked={autoPullOnStartup}
            onChange={(e) => setAutoPullOnStartup(e.target.checked)}
            disabled={busy}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <span>
            <span className="font-medium text-slate-900">Auto-pull ao iniciar o aplicativo</span>
            <span className="block text-xs text-slate-600">
              Baixa automaticamente a versão mais recente da nuvem quando o app abre.
            </span>
          </span>
        </label>

        <label
          htmlFor={autoPushId}
          className="flex cursor-pointer items-start gap-2.5 text-sm text-slate-800"
        >
          <input
            id={autoPushId}
            type="checkbox"
            checked={autoPushEnabled}
            onChange={(e) => setAutoPushEnabled(e.target.checked)}
            disabled={busy}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <span>
            <span className="font-medium text-slate-900">
              Auto-push após alterações e ao fechar
            </span>
            <span className="block text-xs text-slate-600">
              Envia alterações automaticamente em segundo plano e antes de encerrar o aplicativo.
            </span>
          </span>
        </label>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input
          id={endpointId}
          label="URL do Endpoint S3 / R2"
          value={endpointUrl}
          onChange={(e) => {
            setEndpointUrl(e.target.value);
            clearFieldError("endpointUrl");
          }}
          placeholder="https://<account-id>.r2.cloudflarestorage.com"
          error={fieldErrors.endpointUrl}
          disabled={busy}
        />

        <Input
          id={regionId}
          label="Região"
          value={region}
          onChange={(e) => setRegion(e.target.value)}
          placeholder="auto"
          hint="Use 'auto' para Cloudflare R2 ou a região da AWS (ex.: sa-east-1)."
          disabled={busy}
        />

        <Input
          id={bucketId}
          label="Bucket"
          value={bucket}
          onChange={(e) => {
            setBucket(e.target.value);
            clearFieldError("bucket");
          }}
          placeholder="meu-bucket-oficina"
          error={fieldErrors.bucket}
          disabled={busy}
        />

        <Input
          id={objectKeyId}
          label="Nome do arquivo na nuvem"
          value={objectKey}
          onChange={(e) => {
            setObjectKey(e.target.value);
            clearFieldError("objectKey");
          }}
          placeholder="oficina.oficina"
          error={fieldErrors.objectKey}
          disabled={busy}
        />

        <Input
          id={accessKeyIdInput}
          label="Access Key ID"
          value={accessKeyId}
          onChange={(e) => {
            setAccessKeyId(e.target.value);
            clearFieldError("accessKeyId");
          }}
          placeholder="Chave de acesso do bucket"
          error={fieldErrors.accessKeyId}
          disabled={busy}
        />

        <div className="flex flex-col gap-1">
          <label htmlFor={secretKeyId} className="text-sm font-medium text-slate-700">
            Secret Access Key
          </label>
          <div className="relative">
            <input
              id={secretKeyId}
              type={showSecret ? "text" : "password"}
              value={secretAccessKey}
              onChange={(e) => {
                setSecretAccessKey(e.target.value);
                clearFieldError("secretAccessKey");
              }}
              placeholder={
                status.hasSecretAccessKey
                  ? "•••••••• (manter chave atual)"
                  : "Chave secreta do bucket"
              }
              autoComplete="new-password"
              aria-invalid={Boolean(fieldErrors.secretAccessKey)}
              disabled={busy}
              className={`w-full rounded-lg border bg-white py-2 pl-3 pr-10 text-sm text-slate-900 placeholder:text-slate-500 transition-colors focus:outline-none focus:ring-2 disabled:bg-slate-100 disabled:text-slate-500 ${
                fieldErrors.secretAccessKey
                  ? "border-red-500 focus:border-red-500 focus:ring-red-200"
                  : "border-slate-300 focus:border-blue-500 focus:ring-blue-200"
              }`}
            />
            <button
              type="button"
              aria-label={showSecret ? "Ocultar Secret Access Key" : "Mostrar Secret Access Key"}
              onClick={() => setShowSecret((prev) => !prev)}
              disabled={busy}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
            >
              {showSecret ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
          {fieldErrors.secretAccessKey ? (
            <p className="text-xs font-medium text-red-600" role="alert">
              {fieldErrors.secretAccessKey}
            </p>
          ) : null}
          <p className="text-xs text-slate-500">
            {status.hasSecretAccessKey
              ? "Chave secreta salva. Deixe em branco para manter a atual."
              : "Necessária para assinar envios e downloads S3 / R2."}
          </p>
        </div>
      </div>

      {testFeedback ? (
        <div
          role={testFeedback.ok ? "status" : "alert"}
          className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
            testFeedback.ok
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {testFeedback.ok ? (
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
          )}
          <span>{testFeedback.message}</span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            icon={
              testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )
            }
            disabled={busy}
            onClick={() => void handleTestConnection()}
          >
            Testar conexão
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            loading={savingSync}
            disabled={busy}
            onClick={() => void handleSave()}
          >
            Salvar nuvem
          </Button>
        </div>

        {status.enabled && status.configured ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={
                syncBusy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )
              }
              disabled={busy}
              onClick={() =>
                void runSyncAction(
                  () => syncCloudDatabase(),
                  "Não foi possível sincronizar com a nuvem.",
                )
              }
            >
              Sincronizar agora
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={<CloudUpload className="h-3.5 w-3.5" />}
              disabled={busy}
              onClick={() =>
                void runSyncAction(
                  () => pushCloudDatabase(false),
                  "Não foi possível enviar o banco para a nuvem.",
                )
              }
            >
              Enviar
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={<CloudDownload className="h-3.5 w-3.5" />}
              disabled={busy}
              onClick={() =>
                void runSyncAction(
                  () => pullCloudDatabase(false),
                  "Não foi possível baixar o banco da nuvem.",
                )
              }
            >
              Baixar
            </Button>
          </div>
        ) : null}
      </div>

      {status.lastSyncedAt ? (
        <p className="text-xs text-slate-500">
          Última sincronização:{" "}
          <span className="font-medium text-slate-700">
            {new Date(status.lastSyncedAt).toLocaleString("pt-BR")}
          </span>
        </p>
      ) : null}
    </div>
  );
}
