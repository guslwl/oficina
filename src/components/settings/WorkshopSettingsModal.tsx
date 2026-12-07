import { type FormEvent, useEffect, useState } from "react";
import { updateWorkshopSettings } from "../../api/settings";
import { AppError } from "../../types/error";
import type { UpdateWorkshopSettingsInput, WorkshopSettings } from "../../types/settings";
import { toOptionalTrimmed } from "../../utils/format";
import { Button } from "../ui/Button";
import { Input } from "../ui/Input";
import { Modal } from "../ui/Modal";

export interface WorkshopSettingsModalProps {
  open: boolean;
  settings: WorkshopSettings;
  onClose: () => void;
  onSaved: (updated: WorkshopSettings) => void;
}

export function WorkshopSettingsModal({
  open,
  settings,
  onClose,
  onSaved,
}: WorkshopSettingsModalProps) {
  const [legalName, setLegalName] = useState(settings.legalName);
  const [tradeName, setTradeName] = useState(settings.tradeName ?? "");
  const [cnpj, setCnpj] = useState(settings.cnpj);
  const [address, setAddress] = useState(settings.address);
  const [phone, setPhone] = useState(settings.phone);
  const [email, setEmail] = useState(settings.email ?? "");
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open) {
      setLegalName(settings.legalName);
      setTradeName(settings.tradeName ?? "");
      setCnpj(settings.cnpj);
      setAddress(settings.address);
      setPhone(settings.phone);
      setEmail(settings.email ?? "");
      setErrorMessage(null);
      setFieldErrors({});
    }
  }, [open, settings]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setErrorMessage(null);
    setFieldErrors({});

    const trimmedLegalName = legalName.trim();
    if (!trimmedLegalName) {
      setFieldErrors({ legalName: "Razão Social é obrigatória." });
      return;
    }

    const input: UpdateWorkshopSettingsInput = {
      legalName: trimmedLegalName,
      tradeName: toOptionalTrimmed(tradeName),
      cnpj: cnpj.trim(),
      address: address.trim(),
      phone: phone.trim(),
      email: toOptionalTrimmed(email),
    };

    setSaving(true);
    try {
      const updated = await updateWorkshopSettings(input);
      onSaved(updated);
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
      onClose={onClose}
      title="Configurações da Mecânica"
      description="Dados exibidos no cabeçalho de impressão e PDF das Ordens de Serviço."
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="submit" form="workshop-settings-form" loading={saving}>
            Salvar Configurações
          </Button>
        </>
      }
    >
      <form id="workshop-settings-form" onSubmit={handleSubmit} className="space-y-4">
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
              onChange={(e) => setLegalName(e.target.value)}
              placeholder="Ex.: Auto Mecânica Silva Ltda"
              error={fieldErrors.legalName}
              required
            />
          </div>

          <Input
            label="Nome Fantasia"
            value={tradeName}
            onChange={(e) => setTradeName(e.target.value)}
            placeholder="Ex.: Oficina do Silva"
            error={fieldErrors.tradeName}
          />

          <Input
            label="CNPJ"
            value={cnpj}
            onChange={(e) => setCnpj(e.target.value)}
            placeholder="00.000.000/0001-00"
            error={fieldErrors.cnpj}
          />

          <div className="sm:col-span-2">
            <Input
              label="Endereço"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Rua, número, bairro, cidade - UF"
              error={fieldErrors.address}
            />
          </div>

          <Input
            label="Telefone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="(11) 99999-9999"
            error={fieldErrors.phone}
          />

          <Input
            label="E-mail"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="contato@oficina.com.br"
            error={fieldErrors.email}
          />
        </div>
      </form>
    </Modal>
  );
}
