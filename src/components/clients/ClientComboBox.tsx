import { X } from "lucide-react";
import { type KeyboardEvent, useMemo, useState } from "react";
import { createClient } from "../../api/clients";
import type { Client } from "../../types/client";
import { AppError } from "../../types/error";
import { capitalizeFieldWords } from "../../utils/capitalizeFieldWords";
import {
  formatCpfCnpj,
  formatPhone,
  isValidCpf,
  isValidCpfCnpj,
  isValidEmail,
  isValidPhone,
  toOptionalTrimmed,
} from "../../utils/format";
import { Button } from "../ui/Button";
import { ComboBox, type ComboBoxOption } from "../ui/ComboBox";
import { Input } from "../ui/Input";

export interface ClientComboBoxProps {
  id?: string;
  label?: string;
  required?: boolean;
  clients: Client[];
  value: string;
  onChange: (clientId: string) => void;
  onClientCreated: (client: Client) => void;
  error?: string;
  disabled?: boolean;
  onInlineCreateOpenChange?: (open: boolean) => void;
}

interface InlineClientPrefill {
  name: string;
  phone: string;
  document: string;
  email: string;
}

const BR_MOBILE_START_REGEX = /^[1-9]{2}9/;

function prefillFromQuery(query: string): InlineClientPrefill {
  const trimmed = query.trim();
  if (!trimmed) {
    return { name: "", phone: "", document: "", email: "" };
  }
  if (trimmed.includes("@")) {
    return { name: "", phone: "", document: "", email: trimmed };
  }

  const digits = trimmed.replace(/\D/g, "");
  const hasOnlyDocOrPhoneChars = /^[\d.\-/()\s+]+$/.test(trimmed);

  if (hasOnlyDocOrPhoneChars && digits.length === 14) {
    return { name: "", phone: "", document: formatCpfCnpj(digits), email: "" };
  }

  if (hasOnlyDocOrPhoneChars && digits.length === 11) {
    if (trimmed.includes("(") || trimmed.includes(")")) {
      return { name: "", phone: formatPhone(digits), document: "", email: "" };
    }
    if (isValidCpf(digits) || !BR_MOBILE_START_REGEX.test(digits)) {
      return { name: "", phone: "", document: formatCpfCnpj(digits), email: "" };
    }
    return { name: "", phone: formatPhone(digits), document: "", email: "" };
  }

  if (
    hasOnlyDocOrPhoneChars &&
    (trimmed.includes(".") || trimmed.includes("/")) &&
    digits.length > 0
  ) {
    return { name: "", phone: "", document: formatCpfCnpj(trimmed), email: "" };
  }

  if (/^[\d()\s+-]{6,}$/.test(trimmed)) {
    return { name: "", phone: formatPhone(trimmed), document: "", email: "" };
  }

  return { name: trimmed, phone: "", document: "", email: "" };
}

function validateInlineClientFields(fields: {
  name: string;
  phone: string;
  document: string;
  email: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};

  if (!fields.name.trim()) {
    errors.name = "Nome do cliente é obrigatório.";
  }

  if (fields.phone.trim() && !isValidPhone(fields.phone)) {
    errors.phone = "Telefone inválido. Informe DDD + número (10 ou 11 dígitos).";
  }

  if (fields.document.trim() && !isValidCpfCnpj(fields.document)) {
    errors.document = "CPF/CNPJ inválido. Verifique os dígitos informados.";
  }

  if (fields.email.trim() && !isValidEmail(fields.email)) {
    errors.email = "E-mail inválido.";
  }

  return errors;
}

interface InlineClientCreatePanelProps {
  initialQuery: string;
  onCancel: () => void;
  onCreated: (newValue: string) => void;
  onClientCreated: (client: Client) => void;
}

function InlineClientCreatePanel({
  initialQuery,
  onCancel,
  onCreated,
  onClientCreated,
}: InlineClientCreatePanelProps) {
  const prefill = useMemo(() => prefillFromQuery(initialQuery), [initialQuery]);
  const [name, setName] = useState(prefill.name);
  const [phone, setPhone] = useState(prefill.phone);
  const [document, setDocument] = useState(prefill.document);
  const [email, setEmail] = useState(prefill.email);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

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

  function changeName(name: string) {
    setName(name);
    clearFieldError("name");
  }

  async function handleCreate() {
    if (saving) {
      return;
    }
    setFormError(null);
    setFieldErrors({});

    const validationErrors = validateInlineClientFields({ name, phone, document, email });
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      return;
    }

    setSaving(true);
    try {
      const created = await createClient({
        name: capitalizeFieldWords(name).trim(),
        phone: formatPhone(phone),
        document: toOptionalTrimmed(formatCpfCnpj(document)),
        email: toOptionalTrimmed(email),
        notes: null,
      });
      onClientCreated(created);
      onCreated(String(created.id));
    } catch (err) {
      if (err instanceof AppError) {
        if (err.field) {
          setFieldErrors({ [err.field]: err.message });
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError("Erro ao salvar cliente.");
      }
    } finally {
      setSaving(false);
    }
  }

  function handleFieldKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (saving) {
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      void handleCreate();
    }
  }

  function handlePanelKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!saving) {
        onCancel();
      }
    }
  }

  return (
    <section
      aria-label="Cadastro rápido de cliente"
      onKeyDown={handlePanelKeyDown}
      className="mt-2 space-y-3 rounded-lg border border-blue-300 bg-white p-3 shadow-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-blue-900">Novo Cliente (cadastro rápido)</span>
        <button
          type="button"
          aria-label="Cancelar cadastro de cliente"
          onClick={onCancel}
          disabled={saving}
          className="rounded p-1 text-slate-500 transition-colors hover:bg-blue-50 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 cursor-pointer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {formError ? (
        <div
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
          role="alert"
        >
          {formError}
        </div>
      ) : null}

      <Input
        label="Nome *"
        value={name}
        onChange={(e) => changeName(e.target.value)}
        onApplyCapitalization={changeName}
        onKeyDown={handleFieldKeyDown}
        placeholder="Nome completo ou razão social"
        error={fieldErrors.name}
        disabled={saving}
        autoFocus
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input
          label="Telefone"
          type="tel"
          inputMode="tel"
          value={phone}
          onChange={(e) => {
            setPhone(e.target.value);
            clearFieldError("phone");
          }}
          onBlur={() => setPhone((prev) => formatPhone(prev))}
          onKeyDown={handleFieldKeyDown}
          placeholder="(11) 99999-9999"
          error={fieldErrors.phone}
          disabled={saving}
        />

        <Input
          label="CPF/CNPJ"
          inputMode="numeric"
          value={document}
          onChange={(e) => {
            setDocument(e.target.value);
            clearFieldError("document");
          }}
          onBlur={() => setDocument((prev) => formatCpfCnpj(prev))}
          onKeyDown={handleFieldKeyDown}
          placeholder="000.000.000-00 ou 00.000.000/0001-00"
          error={fieldErrors.document}
          disabled={saving}
        />
      </div>

      <Input
        label="E-mail"
        type="email"
        value={email}
        onChange={(e) => {
          setEmail(e.target.value);
          clearFieldError("email");
        }}
        onKeyDown={handleFieldKeyDown}
        placeholder="cliente@email.com"
        error={fieldErrors.email}
        disabled={saving}
      />

      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onCancel} disabled={saving}>
          Cancelar
        </Button>
        <Button variant="primary" size="sm" onClick={() => void handleCreate()} loading={saving}>
          Salvar Cliente
        </Button>
      </div>
    </section>
  );
}

export function ClientComboBox({
  id,
  label = "Cliente *",
  required = false,
  clients,
  value,
  onChange,
  onClientCreated,
  error,
  disabled = false,
  onInlineCreateOpenChange,
}: ClientComboBoxProps) {
  const options = useMemo<ComboBoxOption[]>(
    () =>
      clients.map((client) => {
        const formattedPhone = formatPhone(client.phone);
        const formattedDocument = formatCpfCnpj(client.document);
        return {
          value: String(client.id),
          label: client.name,
          sublabel: [formattedPhone, formattedDocument].filter(Boolean).join(" • ") || undefined,
          searchText: [
            client.phone,
            formattedPhone,
            client.document ?? "",
            formattedDocument,
            client.email ?? "",
          ].join(" "),
        };
      }),
    [clients],
  );

  return (
    <ComboBox
      id={id}
      label={label}
      required={required}
      placeholder="Digite nome, telefone ou CPF/CNPJ..."
      options={options}
      value={value}
      onChange={onChange}
      error={error}
      disabled={disabled}
      emptyMessage="Nenhum cliente encontrado."
      createLabel={(q) => (q ? `Cadastrar cliente "${q}"` : "Cadastrar novo cliente")}
      onInlineCreateOpenChange={onInlineCreateOpenChange}
      renderInlineCreate={({ query, onCancel, onCreated }) => (
        <InlineClientCreatePanel
          initialQuery={query}
          onCancel={onCancel}
          onCreated={onCreated}
          onClientCreated={onClientCreated}
        />
      )}
    />
  );
}
