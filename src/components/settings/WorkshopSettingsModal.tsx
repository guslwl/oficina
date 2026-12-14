import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import {
  getCloudSyncStatus,
  getIntegrationBalance,
  getMcpServerStatus,
  getPortalServerStatus,
  getSimplesApiKey,
  setSimplesApiKey,
  updateMcpSettings,
  updatePortalSettings,
  updateWorkshopSettings,
} from "../../api/settings";
import { AppError } from "../../types/error";
import type {
  CloudSyncStatus,
  McpServerStatus,
  PortalServerStatus,
  UpdateWorkshopSettingsInput,
  WorkshopSettings,
} from "../../types/settings";
import type { IntegrationBalance } from "../../types/vehicle";
import { capitalizeEditedFieldWords } from "../../utils/capitalizeFieldWords";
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
import { AppearanceSettings } from "./AppearanceSettings";
import { CloudSyncSettingsSection, DEFAULT_CLOUD_SYNC_STATUS } from "./CloudSyncSettingsSection";

export type SettingsTab = "workshop" | "appearance" | "plates" | "mcp" | "portal" | "cloud";

export interface WorkshopSettingsModalProps {
  open: boolean;
  workshopAvailable?: boolean;
  settings: WorkshopSettings;
  initialTab?: SettingsTab;
  onCloudSyncStatusChange?: (next: CloudSyncStatus) => void;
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

const DEFAULT_PORTAL_STATUS: PortalServerStatus = {
  enabled: false,
  port: 47822,
  running: false,
  url: "http://127.0.0.1:47822",
  hasPassword: false,
  lastError: null,
};

export function buildCloudflaredCommand(port: number): string {
  return `cloudflared tunnel --url http://127.0.0.1:${port}`;
}

function parsePortInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) {
    return null;
  }
  return parsed;
}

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

const PLATE_LOOKUP_URL = "https://simplesapi.com.br/consulta-placa";

const SETTINGS_TABS = [
  { id: "workshop", label: "Oficina" },
  { id: "appearance", label: "Aparência" },
  { id: "plates", label: "Consulta de placas" },
  { id: "mcp", label: "Integração IA" },
  { id: "portal", label: "Portal externo" },
  { id: "cloud", label: "Nuvem" },
] as const;

export function WorkshopSettingsModal({
  open,
  settings,
  workshopAvailable = true,
  initialTab = "workshop",
  onCloudSyncStatusChange,
  onClose,
  onSaved,
}: WorkshopSettingsModalProps) {
  const { showToast } = useToast();
  const tabsId = useId();
  const [tab, setTab] = useState<SettingsTab>("workshop");
  const currentTab = workshopAvailable ? tab : "appearance";

  function showFieldErrors(errors: Record<string, string>) {
    setFieldErrors(errors);
    const field = Object.keys(errors)[0];
    if (field?.startsWith("mcp")) setTab("mcp");
    else if (field?.startsWith("portal")) setTab("portal");
    else if (field) setTab("workshop");
  }

  function panelProps(id: SettingsTab) {
    return {
      id: `${tabsId}-panel-${id}`,
      role: "tabpanel",
      "aria-labelledby": `${tabsId}-tab-${id}`,
      hidden: currentTab !== id,
    };
  }
  const apiKeyInputId = useId();
  const mcpPortInputId = useId();
  const mcpEnabledInputId = useId();
  const mcpReadOnlyInputId = useId();
  const portalPortInputId = useId();
  const portalEnabledInputId = useId();
  const portalPasswordInputId = useId();
  const portalPasswordErrorId = `${portalPasswordInputId}-error`;
  const portalPasswordHintId = `${portalPasswordInputId}-hint`;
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
  const [portalStatus, setPortalStatus] = useState<PortalServerStatus>(DEFAULT_PORTAL_STATUS);
  const [portalEnabled, setPortalEnabled] = useState(false);
  const [portalPort, setPortalPort] = useState("47822");
  const [portalPassword, setPortalPassword] = useState("");
  const [showPortalPassword, setShowPortalPassword] = useState(false);
  const [initialPortalSnapshot, setInitialPortalSnapshot] = useState({
    enabled: false,
    port: "47822",
  });
  const [copiedCloudflared, setCopiedCloudflared] = useState(false);
  const [cloudSyncStatus, setCloudSyncStatus] =
    useState<CloudSyncStatus>(DEFAULT_CLOUD_SYNC_STATUS);
  const cloudSyncRequestIdRef = useRef(0);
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
  const portalRequestIdRef = useRef(0);
  const balanceRequestIdRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);
  const copyCloudflaredTimerRef = useRef<number | null>(null);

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
      if (copyCloudflaredTimerRef.current !== null) {
        window.clearTimeout(copyCloudflaredTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setTab(initialTab);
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
      setPortalStatus(DEFAULT_PORTAL_STATUS);
      setPortalEnabled(false);
      setPortalPort("47822");
      setPortalPassword("");
      setShowPortalPassword(false);
      setInitialPortalSnapshot({ enabled: false, port: "47822" });
      setCopiedCloudflared(false);
      setCloudSyncStatus(DEFAULT_CLOUD_SYNC_STATUS);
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

      const portalReqId = ++portalRequestIdRef.current;
      void getPortalServerStatus()
        .then((loadedStatus) => {
          if (
            !isMountedRef.current ||
            portalRequestIdRef.current !== portalReqId ||
            !loadedStatus
          ) {
            return;
          }
          const portStr = String(loadedStatus.port);
          setPortalStatus(loadedStatus);
          setPortalEnabled(loadedStatus.enabled);
          setPortalPort(portStr);
          setInitialPortalSnapshot({
            enabled: loadedStatus.enabled,
            port: portStr,
          });
        })
        .catch(() => {
          // Keep default portal state if status cannot be read
        });

      const cloudReqId = ++cloudSyncRequestIdRef.current;
      void getCloudSyncStatus()
        .then((loadedCloud) => {
          if (
            !isMountedRef.current ||
            cloudSyncRequestIdRef.current !== cloudReqId ||
            !loadedCloud
          ) {
            return;
          }
          setCloudSyncStatus(loadedCloud);
          onCloudSyncStatusChange?.(loadedCloud);
        })
        .catch(() => {
          // Keep default cloud sync state if status cannot be read
        });
    }
    wasOpenRef.current = open;
  }, [open, settings, loadBalance, initialTab, onCloudSyncStatusChange]);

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
  const portalDirty =
    portalEnabled !== initialPortalSnapshot.enabled ||
    portalPort.trim() !== initialPortalSnapshot.port ||
    portalPassword.trim().length > 0;
  const isDirty = workshopDirty || apiKeyDirty || mcpDirty || portalDirty;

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

  function changeLegalName(name: string) {
    setLegalName(name);
    clearFieldError("legalName");
  }

  function changeTradeName(name: string) {
    setTradeName(name);
    clearFieldError("tradeName");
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

  async function handleCopyCloudflared(command: string) {
    try {
      await navigator.clipboard.writeText(command);
      setCopiedCloudflared(true);
      if (copyCloudflaredTimerRef.current !== null) {
        window.clearTimeout(copyCloudflaredTimerRef.current);
      }
      copyCloudflaredTimerRef.current = window.setTimeout(() => {
        setCopiedCloudflared(false);
      }, 2000);
    } catch {
      showToast({
        message: "Não foi possível copiar para a área de transferência.",
        variant: "error",
      });
    }
  }

  async function saveIntegrationAndPortalSettings(params: {
    trimmedApiKey: string;
    parsedMcpPort: number | null;
    parsedPortalPort: number | null;
    trimmedPortalPassword: string;
  }): Promise<boolean> {
    if (apiKeyDirty) {
      try {
        await setSimplesApiKey(params.trimmedApiKey || null);
        setInitialSimplesApiKey(params.trimmedApiKey);
      } catch (error) {
        setErrorMessage(
          error instanceof AppError
            ? error.message
            : "Não foi possível salvar a chave da integração.",
        );
        return false;
      }
    }

    if (mcpDirty && params.parsedMcpPort !== null) {
      try {
        const updatedMcp = await updateMcpSettings({
          enabled: mcpEnabled,
          port: params.parsedMcpPort,
          readOnly: mcpReadOnly,
        });
        setMcpStatus(updatedMcp);
        setInitialMcpSnapshot({
          enabled: updatedMcp.enabled,
          port: String(updatedMcp.port),
          readOnly: updatedMcp.readOnly,
        });
      } catch (error) {
        if (error instanceof AppError) {
          if (error.field === "port") {
            showFieldErrors({ mcpPort: error.message });
          } else if (error.field) {
            showFieldErrors({ [error.field]: error.message });
          } else {
            setErrorMessage(error.message);
          }
        } else {
          setErrorMessage("Não foi possível salvar as configurações do servidor MCP.");
        }
        return false;
      }
    }

    if (portalDirty && params.parsedPortalPort !== null) {
      try {
        const updatedPortal = await updatePortalSettings({
          enabled: portalEnabled,
          port: params.parsedPortalPort,
          password: params.trimmedPortalPassword.length > 0 ? params.trimmedPortalPassword : null,
        });
        setPortalStatus(updatedPortal);
        setInitialPortalSnapshot({
          enabled: updatedPortal.enabled,
          port: String(updatedPortal.port),
        });
        setPortalPassword("");
      } catch (error) {
        if (error instanceof AppError) {
          if (error.field === "port") {
            showFieldErrors({ portalPort: error.message });
          } else if (error.field === "password") {
            showFieldErrors({ portalPassword: error.message });
          } else if (error.field) {
            showFieldErrors({ [error.field]: error.message });
          } else {
            setErrorMessage(error.message);
          }
        } else {
          setErrorMessage("Não foi possível salvar as configurações do portal externo.");
        }
        return false;
      }
    }

    return true;
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (saving || !workshopAvailable) {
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
    const parsedMcpPort = parsePortInput(mcpPort);
    const parsedPortalPort = parsePortInput(portalPort);
    const trimmedPortalPassword = portalPassword.trim();

    if ((mcpDirty || mcpEnabled) && parsedMcpPort === null) {
      nextErrors.mcpPort = "A porta do servidor MCP deve estar entre 1024 e 65535.";
    }
    if ((portalDirty || portalEnabled) && parsedPortalPort === null) {
      nextErrors.portalPort = "A porta do portal externo deve estar entre 1024 e 65535.";
    }
    if (parsedMcpPort !== null && parsedPortalPort !== null && parsedMcpPort === parsedPortalPort) {
      if (portalDirty && portalEnabled) {
        nextErrors.portalPort =
          "A porta do portal externo não pode ser igual à porta do servidor MCP.";
      } else if (mcpDirty && mcpEnabled && portalEnabled) {
        nextErrors.mcpPort =
          "A porta do servidor MCP não pode ser igual à porta do Portal Externo.";
      }
    }
    if (
      trimmedPortalPassword.length > 0 &&
      (trimmedPortalPassword.length < 4 || trimmedPortalPassword.length > 128)
    ) {
      nextErrors.portalPassword = "A senha de acesso deve ter entre 4 e 128 caracteres.";
    } else if (portalEnabled && !portalStatus.hasPassword && trimmedPortalPassword.length === 0) {
      nextErrors.portalPassword =
        "Defina uma senha/PIN de acesso antes de ativar o portal externo.";
    }

    if (!workshopDirty && (apiKeyDirty || mcpDirty || portalDirty) && !trimmedLegalName) {
      if (Object.keys(nextErrors).length > 0) {
        showFieldErrors(nextErrors);
        return;
      }
      setSaving(true);
      try {
        const savedOk = await saveIntegrationAndPortalSettings({
          trimmedApiKey,
          parsedMcpPort,
          parsedPortalPort,
          trimmedPortalPassword,
        });
        if (!savedOk) {
          return;
        }
        showToast({
          message:
            portalDirty && !mcpDirty && !apiKeyDirty
              ? "Configurações do portal externo salvas com sucesso."
              : mcpDirty || portalDirty
                ? "Configurações de integração salvas com sucesso."
                : "Chave da integração salva com sucesso.",
          variant: "success",
        });
        onClose();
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
      showFieldErrors(nextErrors);
      return;
    }

    const formattedCnpj = trimmedCnpj ? formatCpfCnpj(trimmedCnpj) : "";
    const formattedPhone = trimmedPhone ? formatPhone(trimmedPhone) : "";

    const input: UpdateWorkshopSettingsInput = {
      legalName: capitalizeEditedFieldWords(trimmedLegalName, initialBaseline.legalName),
      tradeName: toOptionalTrimmed(
        capitalizeEditedFieldWords(currentNormalized.tradeName, initialBaseline.tradeName),
      ),
      cnpj: formattedCnpj,
      address: address.trim(),
      phone: formattedPhone,
      email: toOptionalTrimmed(trimmedEmail),
    };

    setSaving(true);
    try {
      try {
        const updated = await updateWorkshopSettings(input);
        const saved = normalizeSnapshot(settingsToSnapshot(updated));
        setLegalName(saved.legalName);
        setTradeName(saved.tradeName);
        setInitialBaseline(saved);
        onSaved(updated);
      } catch (error) {
        if (error instanceof AppError) {
          if (error.field) {
            showFieldErrors({ [error.field]: error.message });
          } else {
            setErrorMessage(error.message);
          }
        } else {
          setErrorMessage("Não foi possível salvar as configurações da mecânica.");
        }
        return;
      }

      const savedAux = await saveIntegrationAndPortalSettings({
        trimmedApiKey,
        parsedMcpPort,
        parsedPortalPort,
        trimmedPortalPassword,
      });
      if (!savedAux) {
        return;
      }

      showToast({
        message: "Configurações da mecânica salvas com sucesso.",
        variant: "success",
      });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={handleRequestClose}
      dismissible={!saving}
      title="Configurações"
      size="lg"
      panelClassName="h-[min(40rem,calc(100dvh-2rem))]"
      footer={
        <>
          <Button variant="secondary" onClick={handleRequestClose} disabled={saving}>
            {currentTab === "appearance" && !isDirty ? "Fechar configurações" : "Cancelar"}
          </Button>
          {workshopAvailable && (currentTab !== "appearance" || isDirty) ? (
            <Button type="submit" form="workshop-settings-form" loading={saving}>
              Salvar Configurações
            </Button>
          ) : null}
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

      <div
        role="tablist"
        aria-label="Seções de configurações"
        className="mb-5 flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1"
      >
        {SETTINGS_TABS.map(({ id, label }, index) => {
          const selected = currentTab === id;
          return (
            <button
              key={id}
              id={`${tabsId}-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${tabsId}-panel-${id}`}
              tabIndex={selected ? 0 : -1}
              disabled={saving || (!workshopAvailable && id !== "appearance")}
              data-cuelume-select=""
              onClick={() => setTab(id)}
              onKeyDown={(event) => {
                if (!workshopAvailable) return;
                const last = SETTINGS_TABS.length - 1;
                const nextIndex = {
                  ArrowLeft: index === 0 ? last : index - 1,
                  ArrowRight: index === last ? 0 : index + 1,
                  Home: 0,
                  End: last,
                }[event.key];
                if (nextIndex === undefined) return;
                event.preventDefault();
                const next = SETTINGS_TABS[nextIndex].id;
                setTab(next);
                document.getElementById(`${tabsId}-tab-${next}`)?.focus();
              }}
              className={`rounded-md px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-blue-500 disabled:opacity-50 ${
                selected
                  ? "bg-white text-blue-700 shadow-xs"
                  : "cursor-pointer text-slate-600 hover:text-slate-900"
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      <div {...panelProps("appearance")}>
        <AppearanceSettings />
      </div>

      <form id="workshop-settings-form" noValidate onSubmit={handleSubmit} className="space-y-4">
        {errorMessage ? (
          <div
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
            role="alert"
          >
            {errorMessage}
          </div>
        ) : null}

        <div {...panelProps("workshop")}>
          <p className="mb-4 text-sm text-slate-600">
            Dados exibidos no cabeçalho de impressão e PDF das Ordens de Serviço.
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Input
                label="Razão Social *"
                value={legalName}
                onChange={(e) => changeLegalName(e.target.value)}
                onApplyCapitalization={changeLegalName}
                placeholder="Ex.: Auto Mecânica Silva Ltda"
                error={fieldErrors.legalName}
                disabled={saving}
                required
              />
            </div>

            <Input
              label="Nome Fantasia"
              value={tradeName}
              onChange={(e) => changeTradeName(e.target.value)}
              onApplyCapitalization={changeTradeName}
              placeholder="Ex.: Oficina do Silva"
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
              error={fieldErrors.cnpj}
              disabled={saving}
            />

            <div className="sm:col-span-2">
              <Input
                label="Endereço"
                value={address}
                spellCheck
                onChange={(e) => {
                  setAddress(e.target.value);
                  clearFieldError("address");
                }}
                placeholder="Rua, número, bairro, cidade - UF"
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
              error={fieldErrors.email}
              disabled={saving}
            />
          </div>
        </div>

        <div {...panelProps("plates")} className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Integração — Consulta de Placa
              </h3>
              <p className="text-xs text-slate-600">
                Salva localmente na configuração do aplicativo para autopreencher dados do veículo
                ao informar a placa.
              </p>
              <a
                href={PLATE_LOOKUP_URL}
                target="_blank"
                rel="noopener noreferrer"
                data-cuelume-open=""
                className="mt-2 inline-flex items-center gap-1.5 rounded text-xs font-semibold text-blue-700 underline underline-offset-2 hover:text-blue-800 focus-visible:outline-2 focus-visible:outline-blue-500"
              >
                Acessar Simples API
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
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

        <div {...panelProps("mcp")} className="space-y-3">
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
            const previewPort = parsePortInput(mcpPort) ?? mcpStatus.port;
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

        <div {...panelProps("portal")} className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Portal Externo (Celular)</h3>
              <p className="text-xs text-slate-600">
                Portal web somente leitura (127.0.0.1) para consultar Ordens de Serviço no celular
                via Cloudflare Tunnel.
              </p>
            </div>
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                portalStatus.lastError
                  ? "bg-red-100 text-red-800"
                  : portalStatus.running
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-slate-100 text-slate-700"
              }`}
            >
              {portalStatus.lastError ? "Erro" : portalStatus.running ? "Em execução" : "Parado"}
            </span>
          </div>

          {portalStatus.lastError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <span>{portalStatus.lastError}</span>
            </div>
          ) : null}

          <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <label
              htmlFor={portalEnabledInputId}
              className="flex cursor-pointer items-start gap-2.5 text-sm text-slate-800"
            >
              <input
                id={portalEnabledInputId}
                type="checkbox"
                checked={portalEnabled}
                onChange={(e) => {
                  setPortalEnabled(e.target.checked);
                  setConfirmDiscard(false);
                  clearFieldError("portalPort");
                  clearFieldError("portalPassword");
                }}
                disabled={saving}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                <span className="font-medium text-slate-900">
                  Ativar servidor do portal externo
                </span>
                <span className="block text-xs text-slate-600">
                  Inicia automaticamente um servidor HTTP somente leitura junto com o aplicativo.
                </span>
              </span>
            </label>
          </div>

          {(() => {
            const previewPortalPort = parsePortInput(portalPort) ?? portalStatus.port;
            const previewPortalUrl = `http://127.0.0.1:${previewPortalPort}`;
            const cloudflaredCommand = buildCloudflaredCommand(previewPortalPort);
            const passwordDescribedBy = [
              fieldErrors.portalPassword ? portalPasswordErrorId : null,
              portalPasswordHintId,
            ]
              .filter(Boolean)
              .join(" ");

            return (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-start">
                  <Input
                    id={portalPortInputId}
                    label="Porta do portal"
                    type="number"
                    min={1024}
                    max={65535}
                    value={portalPort}
                    onChange={(e) => {
                      setPortalPort(e.target.value);
                      clearFieldError("portalPort");
                    }}
                    error={fieldErrors.portalPort}
                    hint={`URL local: ${portalStatus.running && !portalDirty ? portalStatus.url : previewPortalUrl}`}
                    disabled={saving}
                  />

                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor={portalPasswordInputId}
                      className="text-sm font-medium text-slate-700"
                    >
                      Senha / PIN de acesso
                    </label>
                    <div className="relative">
                      <input
                        id={portalPasswordInputId}
                        type={showPortalPassword ? "text" : "password"}
                        value={portalPassword}
                        onChange={(e) => {
                          setPortalPassword(e.target.value);
                          clearFieldError("portalPassword");
                        }}
                        placeholder={
                          portalStatus.hasPassword
                            ? "•••••••• (manter senha atual)"
                            : "Mínimo 4 caracteres"
                        }
                        autoComplete="new-password"
                        aria-invalid={Boolean(fieldErrors.portalPassword)}
                        aria-describedby={passwordDescribedBy || undefined}
                        disabled={saving}
                        className={`w-full rounded-lg border bg-white py-2 pl-3 pr-10 text-sm text-slate-900 placeholder:text-slate-500 transition-colors focus:outline-none focus:ring-2 disabled:bg-slate-100 disabled:text-slate-500 ${
                          fieldErrors.portalPassword
                            ? "border-red-500 focus:border-red-500 focus:ring-red-200"
                            : "border-slate-300 focus:border-blue-500 focus:ring-blue-200"
                        }`}
                      />
                      <button
                        type="button"
                        aria-label={
                          showPortalPassword ? "Ocultar senha do portal" : "Mostrar senha do portal"
                        }
                        onClick={() => setShowPortalPassword((prev) => !prev)}
                        disabled={saving}
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                      >
                        {showPortalPassword ? (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    {fieldErrors.portalPassword ? (
                      <p
                        id={portalPasswordErrorId}
                        className="text-xs font-medium text-red-600"
                        role="alert"
                      >
                        {fieldErrors.portalPassword}
                      </p>
                    ) : null}
                    <p id={portalPasswordHintId} className="text-xs text-slate-500">
                      {portalStatus.hasPassword
                        ? "Senha configurada. Deixe em branco para manter a senha atual."
                        : "Obrigatória para ativar o portal (mínimo de 4 caracteres)."}
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800">
                      Comando Cloudflare Tunnel (Quick Tunnel)
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      icon={
                        copiedCloudflared ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )
                      }
                      disabled={saving}
                      onClick={() => void handleCopyCloudflared(cloudflaredCommand)}
                    >
                      {copiedCloudflared ? "Comando copiado!" : "Copiar comando cloudflared"}
                    </Button>
                  </div>

                  <code className="block overflow-x-auto rounded border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800">
                    {cloudflaredCommand}
                  </code>

                  <div className="space-y-2 text-xs text-slate-600">
                    <div>
                      <p className="font-semibold text-slate-800">
                        1. Quick Tunnel no Windows (sem domínio próprio)
                      </p>
                      <p>
                        Instale com{" "}
                        <code className="font-mono">winget install Cloudflare.cloudflared</code> e
                        execute o comando acima no PowerShell ou Prompt de Comando para gerar uma
                        URL temporária <code className="font-mono">trycloudflare.com</code>.
                      </p>
                    </div>
                    <div>
                      <p className="font-semibold text-slate-800">
                        2. Named Tunnel como serviço do Windows (URL fixa)
                      </p>
                      <p>
                        Em <strong>Cloudflare Zero Trust → Networks → Tunnels</strong>, crie um
                        túnel apontando para <code className="font-mono">{previewPortalUrl}</code> e
                        instale o serviço no Windows como Administrador com{" "}
                        <code className="font-mono">cloudflared service install &lt;TOKEN&gt;</code>
                        .
                      </p>
                    </div>
                    <p className="rounded border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-blue-900">
                      <strong>Dica de segurança:</strong> recomendamos ativar também o{" "}
                      <strong>Cloudflare Access</strong> (autenticação por e-mail/OTP) no domínio do
                      túnel para proteção adicional além da senha do portal.
                    </p>
                  </div>
                </div>
              </>
            );
          })()}
        </div>

        <div {...panelProps("cloud")}>
          <CloudSyncSettingsSection
            status={cloudSyncStatus}
            disabled={saving}
            onStatusChange={(next) => {
              setCloudSyncStatus(next);
              onCloudSyncStatusChange?.(next);
            }}
          />
        </div>
      </form>
    </Modal>
  );
}
