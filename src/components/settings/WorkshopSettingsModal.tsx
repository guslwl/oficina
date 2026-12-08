import { AlertTriangle, Check, Copy, Eye, EyeOff, Loader2, RefreshCw } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import {
  getIntegrationBalance,
  getMcpServerStatus,
  getSimplesApiKey,
  setSimplesApiKey,
  updateMcpSettings,
  updateWorkshopSettings,
} from "../../api/settings";
import { AppError } from "../../types/error";
import type {
  McpServerStatus,
  UpdateWorkshopSettingsInput,
  WorkshopSettings,
} from "../../types/settings";
import type { IntegrationBalance } from "../../types/vehicle";
import {
  formatCpfCnpj,
  formatPhone,
  isValidCnpj,
  isValidEmail,
  isValidPhone,
  toOptionalTrimmed,
} from "../../utils/format";
import { formatCurrencyCents } from "../../utils/money";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { Modal } from "../ui/Modal";
import { useToast } from "../ui/Toast";

export interface WorkshopSettingsModalProps {
  open: boolean;
  settings: WorkshopSettings;
  onClose: () => void;
  onSaved: (updated: WorkshopSettings) => void;
}

interface WorkshopFormSnapshot {
  legalName: string;
  tradeName: string;
  cnpj: string;
  address: string;
  phone: string;
  email: string;
}

function normalizeSnapshot(values: WorkshopFormSnapshot): WorkshopFormSnapshot {
  return {
    legalName: values.legalName.trim(),
    tradeName: toOptionalTrimmed(values.tradeName) ?? "",
    cnpj: values.cnpj.trim(),
    address: values.address.trim(),
    phone: values.phone.trim(),
    email: toOptionalTrimmed(values.email) ?? "",
  };
}

function settingsToSnapshot(settings: WorkshopSettings): WorkshopFormSnapshot {
  return {
    legalName: settings.legalName,
    tradeName: settings.tradeName ?? "",
    cnpj: settings.cnpj ? formatCpfCnpj(settings.cnpj) : "",
    address: settings.address,
    phone: settings.phone ? formatPhone(settings.phone) : "",
    email: settings.email ?? "",
  };
}

function snapshotsEqual(a: WorkshopFormSnapshot, b: WorkshopFormSnapshot): boolean {
  return (
    a.legalName === b.legalName &&
    a.tradeName === b.tradeName &&
    a.cnpj === b.cnpj &&
    a.address === b.address &&
    a.phone === b.phone &&
    a.email === b.email
  );
}

const DEFAULT_MCP_STATUS: McpServerStatus = {
  enabled: false,
  port: 47821,
  readOnly: true,
  running: false,
  url: "http://127.0.0.1:47821/mcp",
  lastError: null,
};

export function buildMcpSetupPrompt(port: number): string {
  const baseUrl = `http://127.0.0.1:${port}`;
  const mcpUrl = `${baseUrl}/mcp`;
  const skillUrl = `${baseUrl}/skills/oficina-mcp/SKILL.md`;
  const toolsUrl = `${baseUrl}/skills/oficina-mcp/references/tools.md`;

  const configJson = JSON.stringify(
    {
      mcpServers: {
        oficina: {
          url: mcpUrl,
        },
      },
    },
    null,
    2,
  );

  return [
    "Configure o servidor MCP da Oficina (Streamable HTTP) na sua configuração de MCP (ex.: mcp_config.json):",
    "",
    "```json",
    configJson,
    "```",
    "",
    "Antes de operar o sistema, leia as skills públicas servidas pelo próprio aplicativo para entender todas as ferramentas, regras de negócio (valores em centavos, busca antes de criar, Read-Modify-Write e confirmações) e tratamento de erros:",
    `- Skill principal (obrigatória): ${skillUrl}`,
    `- Referência completa das ferramentas: ${toolsUrl}`,
    "",
    "Se preferir, salve esses arquivos localmente na sua pasta de skills. O aplicativo desktop Oficina precisa permanecer aberto com o servidor MCP ativado (e com o modo somente leitura desmarcado caso precise criar ou editar registros).",
  ].join("\n");
}

export function WorkshopSettingsModal({
  open,
  settings,
  onClose,
  onSaved,
}: WorkshopSettingsModalProps) {
  const { showToast } = useToast();
  const apiKeyInputId = useId();
  const mcpPortInputId = useId();
  const mcpEnabledInputId = useId();
  const mcpReadOnlyInputId = useId();
  const [legalName, setLegalName] = useState(settings.legalName);
  const [tradeName, setTradeName] = useState(settings.tradeName ?? "");
  const [cnpj, setCnpj] = useState(settings.cnpj);
  const [address, setAddress] = useState(settings.address);
  const [phone, setPhone] = useState(settings.phone);
  const [email, setEmail] = useState(settings.email ?? "");
  const [simplesApiKey, setSimplesApiKeyValue] = useState("");
  const [initialSimplesApiKey, setInitialSimplesApiKey] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);
  const [mcpStatus, setMcpStatus] = useState<McpServerStatus>(DEFAULT_MCP_STATUS);
  const [mcpEnabled, setMcpEnabled] = useState(false);
  const [mcpPort, setMcpPort] = useState("47821");
  const [mcpReadOnly, setMcpReadOnly] = useState(true);
  const [initialMcpSnapshot, setInitialMcpSnapshot] = useState({
    enabled: false,
    port: "47821",
    readOnly: true,
  });
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [balanceState, setBalanceState] = useState<
    | { status: "idle" }
    | { status: "loading" }
    | { status: "ok"; balance: IntegrationBalance }
    | { status: "error"; message: string }
  >({ status: "idle" });
  const [initialBaseline, setInitialBaseline] = useState<WorkshopFormSnapshot>(() =>
    normalizeSnapshot(settingsToSnapshot(settings)),
  );
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const wasOpenRef = useRef(false);
  const isMountedRef = useRef(true);
  const apiKeyRequestIdRef = useRef(0);
  const mcpRequestIdRef = useRef(0);
  const balanceRequestIdRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

  const loadBalance = useCallback(async (overrideKey?: string | null) => {
    const requestId = ++balanceRequestIdRef.current;
    setBalanceState({ status: "loading" });

    try {
      const res = await getIntegrationBalance(overrideKey);
      if (!isMountedRef.current || balanceRequestIdRef.current !== requestId) {
        return;
      }
      if (!res || res.status === "not_configured") {
        setBalanceState({ status: "idle" });
        return;
      }
      setBalanceState({ status: "ok", balance: res });
    } catch (error) {
      if (!isMountedRef.current || balanceRequestIdRef.current !== requestId) {
        return;
      }
      setBalanceState({
        status: "error",
        message:
          error instanceof AppError
            ? error.message
            : "Não foi possível consultar o saldo da integração.",
      });
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      const snapshot = settingsToSnapshot(settings);
      setLegalName(snapshot.legalName);
      setTradeName(snapshot.tradeName);
      setCnpj(snapshot.cnpj);
      setAddress(snapshot.address);
      setPhone(snapshot.phone);
      setEmail(snapshot.email);
      setSimplesApiKeyValue("");
      setInitialSimplesApiKey("");
      setShowApiKey(false);
      setMcpStatus(DEFAULT_MCP_STATUS);
      setMcpEnabled(false);
      setMcpPort("47821");
      setMcpReadOnly(true);
      setInitialMcpSnapshot({ enabled: false, port: "47821", readOnly: true });
      setCopiedPrompt(false);
      setBalanceState({ status: "idle" });
      balanceRequestIdRef.current += 1;
      setInitialBaseline(normalizeSnapshot(snapshot));
      setErrorMessage(null);
      setFieldErrors({});
      setConfirmDiscard(false);

      const requestId = ++apiKeyRequestIdRef.current;
      void getSimplesApiKey()
        .then((loadedKey) => {
          if (!isMountedRef.current || apiKeyRequestIdRef.current !== requestId) {
            return;
          }
          const normalized = typeof loadedKey === "string" ? loadedKey : "";
          setSimplesApiKeyValue(normalized);
          setInitialSimplesApiKey(normalized);
          if (normalized.trim().length > 0) {
            void loadBalance();
          }
        })
        .catch(() => {
          // Keep empty field if config key cannot be read
        });

      const mcpReqId = ++mcpRequestIdRef.current;
      void getMcpServerStatus()
        .then((loadedStatus) => {
          if (!isMountedRef.current || mcpRequestIdRef.current !== mcpReqId || !loadedStatus) {
            return;
          }
          const portStr = String(loadedStatus.port);
          setMcpStatus(loadedStatus);
          setMcpEnabled(loadedStatus.enabled);
          setMcpPort(portStr);
          setMcpReadOnly(loadedStatus.readOnly);
          setInitialMcpSnapshot({
            enabled: loadedStatus.enabled,
            port: portStr,
            readOnly: loadedStatus.readOnly,
          });
        })
        .catch(() => {
          // Keep default MCP state if status cannot be read
        });
    }
    wasOpenRef.current = open;
  }, [open, settings, loadBalance]);

  const currentNormalized = normalizeSnapshot({
    legalName,
    tradeName,
    cnpj,
    address,
    phone,
    email,
  });
  const workshopDirty = !snapshotsEqual(currentNormalized, initialBaseline);
  const apiKeyDirty = simplesApiKey.trim() !== initialSimplesApiKey.trim();
  const mcpDirty =
    mcpEnabled !== initialMcpSnapshot.enabled ||
    mcpPort.trim() !== initialMcpSnapshot.port ||
    mcpReadOnly !== initialMcpSnapshot.readOnly;
  const isDirty = workshopDirty || apiKeyDirty || mcpDirty;

  function clearFieldError(field: string) {
    setConfirmDiscard(false);
    setFieldErrors((prev) => {
      if (!(field in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function handleRequestClose() {
    if (saving) {
      return;
    }
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }

  function parseMcpPortInput(): number | null {
    const trimmed = mcpPort.trim();
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
      return null;
    }
    return parsed;
  }

  async function handleCopyPrompt(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPrompt(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedPrompt(false);
      }, 2000);
    } catch {
      showToast({
        message: "Não foi possível copiar para a área de transferência.",
        variant: "error",
      });
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving) {
      return;
    }
    setErrorMessage(null);
    setFieldErrors({});
    setConfirmDiscard(false);

    const nextErrors: Record<string, string> = {};
    const trimmedLegalName = legalName.trim();
    const trimmedCnpj = cnpj.trim();
    const trimmedPhone = phone.trim();
    const trimmedEmail = email.trim();
    const trimmedApiKey = simplesApiKey.trim();
    const parsedMcpPort = parseMcpPortInput();

    if ((mcpDirty || mcpEnabled) && parsedMcpPort === null) {
      nextErrors.mcpPort = "A porta do servidor MCP deve estar entre 1024 e 65535.";
    }

    if (!workshopDirty && (apiKeyDirty || mcpDirty) && !trimmedLegalName) {
      if (Object.keys(nextErrors).length > 0) {
        setFieldErrors(nextErrors);
        return;
      }
      setSaving(true);
      try {
        if (apiKeyDirty) {
          await setSimplesApiKey(trimmedApiKey || null);
        }
        if (mcpDirty && parsedMcpPort !== null) {
          const updatedMcp = await updateMcpSettings({
            enabled: mcpEnabled,
            port: parsedMcpPort,
            readOnly: mcpReadOnly,
          });
          setMcpStatus(updatedMcp);
        }
        showToast({
          message: mcpDirty
            ? "Configurações de integração salvas com sucesso."
            : "Chave da integração salva com sucesso.",
          variant: "success",
        });
        onClose();
      } catch (error) {
        if (error instanceof AppError && error.field === "port") {
          setFieldErrors({ mcpPort: error.message });
        } else {
          setErrorMessage(
            error instanceof AppError
              ? error.message
              : "Não foi possível salvar as configurações de integração.",
          );
        }
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!trimmedLegalName) {
      nextErrors.legalName = "Razão Social é obrigatória.";
    }
    if (trimmedCnpj && !isValidCnpj(trimmedCnpj)) {
      nextErrors.cnpj = "CNPJ inválido. Verifique os dígitos informados.";
    }
    if (trimmedPhone && !isValidPhone(trimmedPhone)) {
      nextErrors.phone = "Telefone inválido. Informe DDD + número (10 ou 11 dígitos).";
    }
    if (trimmedEmail && !isValidEmail(trimmedEmail)) {
      nextErrors.email = "E-mail inválido.";
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }

    const formattedCnpj = trimmedCnpj ? formatCpfCnpj(trimmedCnpj) : "";
    const formattedPhone = trimmedPhone ? formatPhone(trimmedPhone) : "";

    const input: UpdateWorkshopSettingsInput = {
      legalName: trimmedLegalName,
      tradeName: toOptionalTrimmed(tradeName),
      cnpj: formattedCnpj,
      address: address.trim(),
      phone: formattedPhone,
      email: toOptionalTrimmed(trimmedEmail),
    };

    setSaving(true);
    try {
      const updated = await updateWorkshopSettings(input);
      onSaved(updated);
      if (apiKeyDirty) {
        await setSimplesApiKey(trimmedApiKey || null);
      }
      if (mcpDirty && parsedMcpPort !== null) {
        const updatedMcp = await updateMcpSettings({
          enabled: mcpEnabled,
          port: parsedMcpPort,
          readOnly: mcpReadOnly,
        });
        setMcpStatus(updatedMcp);
      }
      showToast({
        message: "Configurações da mecânica salvas com sucesso.",
        variant: "success",
      });
      onClose();
    } catch (error) {
      if (error instanceof AppError) {
        if (error.field === "port") {
          setFieldErrors({ mcpPort: error.message });
        } else if (error.field) {
          setFieldErrors({ [error.field]: error.message });
        } else {
          setErrorMessage(error.message);
        }
      } else {
        setErrorMessage("Não foi possível salvar as configurações da mecânica.");
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={handleRequestClose}
      dismissible={!saving}
      title="Configurações da Mecânica"
      description="Dados exibidos no cabeçalho de impressão e PDF das Ordens de Serviço."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={handleRequestClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="submit" form="workshop-settings-form" loading={saving}>
            Salvar Configurações
          </Button>
        </>
      }
    >
      {confirmDiscard ? (
        <div
          role="alert"
          className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900"
        >
          <p className="font-medium">Há alterações não salvas. Deseja descartar?</p>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setConfirmDiscard(false)}
              disabled={saving}
            >
              Continuar editando
            </Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                setConfirmDiscard(false);
                onClose();
              }}
              disabled={saving}
            >
              Descartar alterações
            </Button>
          </div>
        </div>
      ) : null}

      <form id="workshop-settings-form" noValidate onSubmit={handleSubmit} className="space-y-4">
        {errorMessage ? (
          <div
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
            role="alert"
          >
            {errorMessage}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Input
              label="Razão Social *"
              value={legalName}
              onChange={(e) => {
                setLegalName(e.target.value);
                clearFieldError("legalName");
              }}
              placeholder="Ex.: Auto Mecânica Silva Ltda"
              autoComplete="organization"
              error={fieldErrors.legalName}
              disabled={saving}
              required
            />
          </div>

          <Input
            label="Nome Fantasia"
            value={tradeName}
            onChange={(e) => {
              setTradeName(e.target.value);
              clearFieldError("tradeName");
            }}
            placeholder="Ex.: Oficina do Silva"
            autoComplete="organization"
            error={fieldErrors.tradeName}
            disabled={saving}
          />

          <Input
            label="CNPJ"
            value={cnpj}
            onChange={(e) => {
              setCnpj(e.target.value);
              clearFieldError("cnpj");
            }}
            onBlur={() => setCnpj((prev) => formatCpfCnpj(prev))}
            placeholder="00.000.000/0001-00"
            inputMode="numeric"
            autoComplete="off"
            error={fieldErrors.cnpj}
            disabled={saving}
          />

          <div className="sm:col-span-2">
            <Input
              label="Endereço"
              value={address}
              onChange={(e) => {
                setAddress(e.target.value);
                clearFieldError("address");
              }}
              placeholder="Rua, número, bairro, cidade - UF"
              autoComplete="street-address"
              error={fieldErrors.address}
              disabled={saving}
            />
          </div>

          <Input
            label="Telefone"
            type="tel"
            value={phone}
            onChange={(e) => {
              setPhone(e.target.value);
              clearFieldError("phone");
            }}
            onBlur={() => setPhone((prev) => formatPhone(prev))}
            placeholder="(11) 99999-9999"
            inputMode="tel"
            autoComplete="tel"
            error={fieldErrors.phone}
            disabled={saving}
          />

          <Input
            label="E-mail"
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              clearFieldError("email");
            }}
            placeholder="contato@oficina.com.br"
            inputMode="email"
            autoComplete="email"
            error={fieldErrors.email}
            disabled={saving}
          />
        </div>

        <div className="space-y-3 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Integração — Consulta de Placa
              </h3>
              <p className="text-xs text-slate-600">
                Salva localmente na configuração do aplicativo para autopreencher dados do veículo
                ao informar a placa.
              </p>
            </div>
            {simplesApiKey.trim().length > 0 ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                icon={
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${balanceState.status === "loading" ? "animate-spin" : ""}`}
                  />
                }
                disabled={saving || balanceState.status === "loading"}
                onClick={() => void loadBalance(simplesApiKey.trim())}
              >
                {balanceState.status === "ok" ? "Atualizar saldo" : "Consultar saldo"}
              </Button>
            ) : null}
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={apiKeyInputId} className="text-sm font-medium text-slate-700">
              Chave da integração
            </label>
            <div className="relative">
              <input
                id={apiKeyInputId}
                type={showApiKey ? "text" : "password"}
                value={simplesApiKey}
                onChange={(e) => {
                  setSimplesApiKeyValue(e.target.value);
                  setConfirmDiscard(false);
                  if (e.target.value.trim() === "") {
                    setBalanceState({ status: "idle" });
                  }
                }}
                placeholder="Informe a chave da integração..."
                autoComplete="off"
                disabled={saving}
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-3 pr-10 text-sm text-slate-900 placeholder:text-slate-500 transition-colors focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500"
              />
              <button
                type="button"
                aria-label={
                  showApiKey ? "Ocultar chave da integração" : "Mostrar chave da integração"
                }
                onClick={() => setShowApiKey((prev) => !prev)}
                disabled={saving}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
              >
                {showApiKey ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {balanceState.status === "loading" ? (
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" aria-hidden="true" />
              <span>Consultando saldo da integração...</span>
            </div>
          ) : balanceState.status === "ok" ? (
            balanceState.balance.isLowBalance ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                  aria-hidden="true"
                />
                <div className="space-y-0.5">
                  <p className="font-semibold">
                    {balanceState.balance.balanceCents <= 0
                      ? `Saldo da integração zerado (${balanceState.balance.balanceFormatted})`
                      : `Saldo baixo na integração: ${balanceState.balance.balanceFormatted}`}
                  </p>
                  <p className="text-amber-800">
                    {balanceState.balance.lowBalanceThresholdCents
                      ? `O saldo atingiu o mínimo configurado (${formatCurrencyCents(balanceState.balance.lowBalanceThresholdCents)}). Recarregue créditos para evitar interrupções.`
                      : "Recarregue créditos no painel da integração para continuar consultando placas."}
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                <span>
                  Saldo atual da integração:{" "}
                  <strong className="font-semibold text-slate-900">
                    {balanceState.balance.balanceFormatted}
                  </strong>
                </span>
              </div>
            )
          ) : balanceState.status === "error" ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              <span>{balanceState.message}</span>
              <button
                type="button"
                onClick={() => void loadBalance(simplesApiKey.trim())}
                disabled={saving}
                className="font-semibold text-red-800 underline underline-offset-2 hover:text-red-900 cursor-pointer"
              >
                Tentar novamente
              </button>
            </div>
          ) : null}
        </div>

        <div className="space-y-3 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Integração IA (MCP)</h3>
              <p className="text-xs text-slate-600">
                Servidor local Streamable HTTP (127.0.0.1) para conectar agentes de IA com segurança
                enquanto o aplicativo estiver aberto.
              </p>
            </div>
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                mcpStatus.lastError
                  ? "bg-red-100 text-red-800"
                  : mcpStatus.running
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-slate-100 text-slate-700"
              }`}
            >
              {mcpStatus.lastError ? "Erro" : mcpStatus.running ? "Ativo" : "Inativo"}
            </span>
          </div>

          {mcpStatus.lastError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <span>{mcpStatus.lastError}</span>
            </div>
          ) : null}

          <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <label
              htmlFor={mcpEnabledInputId}
              className="flex cursor-pointer items-start gap-2.5 text-sm text-slate-800"
            >
              <input
                id={mcpEnabledInputId}
                type="checkbox"
                checked={mcpEnabled}
                onChange={(e) => {
                  setMcpEnabled(e.target.checked);
                  setConfirmDiscard(false);
                  clearFieldError("mcpPort");
                }}
                disabled={saving}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                <span className="font-medium text-slate-900">Ativar servidor MCP local</span>
                <span className="block text-xs text-slate-600">
                  Inicia automaticamente junto com o aplicativo na porta configurada abaixo.
                </span>
              </span>
            </label>

            <label
              htmlFor={mcpReadOnlyInputId}
              className="flex cursor-pointer items-start gap-2.5 text-sm text-slate-800"
            >
              <input
                id={mcpReadOnlyInputId}
                type="checkbox"
                checked={mcpReadOnly}
                onChange={(e) => {
                  setMcpReadOnly(e.target.checked);
                  setConfirmDiscard(false);
                }}
                disabled={saving}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                <span className="font-medium text-slate-900">Modo somente leitura</span>
                <span className="block text-xs text-slate-600">
                  Quando ativo, o agente pode apenas consultar dados (sem criar, editar ou arquivar
                  registros).
                </span>
              </span>
            </label>
          </div>

          {(() => {
            const previewPort = parseMcpPortInput() ?? mcpStatus.port;
            const previewUrl = `http://127.0.0.1:${previewPort}/mcp`;
            return (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end">
                <Input
                  id={mcpPortInputId}
                  label="Porta local"
                  type="number"
                  min={1024}
                  max={65535}
                  value={mcpPort}
                  onChange={(e) => {
                    setMcpPort(e.target.value);
                    clearFieldError("mcpPort");
                  }}
                  error={fieldErrors.mcpPort}
                  hint={`Endpoint: ${previewUrl}`}
                  disabled={saving}
                />

                <div className="flex flex-wrap items-center gap-2 sm:pb-6">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    icon={
                      copiedPrompt ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )
                    }
                    disabled={saving}
                    onClick={() => void handleCopyPrompt(buildMcpSetupPrompt(previewPort))}
                  >
                    {copiedPrompt ? "Prompt copiado!" : "Copiar prompt para configuração"}
                  </Button>
                </div>
              </div>
            );
          })()}
        </div>
      </form>
    </Modal>
  );
}
