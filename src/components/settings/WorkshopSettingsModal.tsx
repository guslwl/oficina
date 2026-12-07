import { type FormEvent, useEffect, useRef, useState } from "react";
import { updateWorkshopSettings } from "../../api/settings";
import { AppError } from "../../types/error";
import type { UpdateWorkshopSettingsInput, WorkshopSettings } from "../../types/settings";
import {
  formatCpfCnpj,
  formatPhone,
  isValidCnpj,
  isValidEmail,
  isValidPhone,
  toOptionalTrimmed,
} from "../../utils/format";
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

export function WorkshopSettingsModal({
  open,
  settings,
  onClose,
  onSaved,
}: WorkshopSettingsModalProps) {
  const { showToast } = useToast();
  const [legalName, setLegalName] = useState(settings.legalName);
  const [tradeName, setTradeName] = useState(settings.tradeName ?? "");
  const [cnpj, setCnpj] = useState(settings.cnpj);
  const [address, setAddress] = useState(settings.address);
  const [phone, setPhone] = useState(settings.phone);
  const [email, setEmail] = useState(settings.email ?? "");
  const [initialBaseline, setInitialBaseline] = useState<WorkshopFormSnapshot>(() =>
    normalizeSnapshot(settingsToSnapshot(settings)),
  );
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      const snapshot = settingsToSnapshot(settings);
      setLegalName(snapshot.legalName);
      setTradeName(snapshot.tradeName);
      setCnpj(snapshot.cnpj);
      setAddress(snapshot.address);
      setPhone(snapshot.phone);
      setEmail(snapshot.email);
      setInitialBaseline(normalizeSnapshot(snapshot));
      setErrorMessage(null);
      setFieldErrors({});
      setConfirmDiscard(false);
    }
    wasOpenRef.current = open;
  }, [open, settings]);

  const currentNormalized = normalizeSnapshot({
    legalName,
    tradeName,
    cnpj,
    address,
    phone,
    email,
  });
  const isDirty = !snapshotsEqual(currentNormalized, initialBaseline);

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
      showToast({
        message: "Configurações da mecânica salvas com sucesso.",
        variant: "success",
      });
      onClose();
    } catch (error) {
      if (error instanceof AppError) {
        if (error.field) {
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
      </form>
    </Modal>
  );
}
