import { X } from "lucide-react";
import { type KeyboardEvent, useMemo, useState } from "react";
import { createClient } from "../../api/clients";
import type { Client } from "../../types/client";
import { AppError } from "../../types/error";
import { toOptionalTrimmed } from "../../utils/format";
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

function prefillFromQuery(query: string): InlineClientPrefill {
  const trimmed = query.trim();
  if (!trimmed) {
    return { name: "", phone: "", document: "", email: "" };
  }
  if (trimmed.includes("@")) {
    return { name: "", phone: "", document: "", email: trimmed };
  }
  if (/^\d[\d./-]{4,}$/.test(trimmed) && (trimmed.includes(".") || trimmed.includes("/"))) {
    return { name: "", phone: "", document: trimmed, email: "" };
  }
  if (/^[\d()\s+-]{6,}$/.test(trimmed)) {
    return { name: "", phone: trimmed, document: "", email: "" };
  }
  return { name: trimmed, phone: "", document: "", email: "" };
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

  async function handleCreate() {
    setFormError(null);
    setFieldErrors({});

    const trimmedName = name.trim();
    if (!trimmedName) {
      setFieldErrors({ name: "Nome do cliente é obrigatório." });
      return;
    }

    setSaving(true);
    try {
      const created = await createClient({
        name: trimmedName,
        phone: phone.trim(),
        document: toOptionalTrimmed(document),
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
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      void handleCreate();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
  }

  return (
    <div className="mt-2 space-y-3 rounded-lg border border-blue-200 bg-blue-50/50 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-blue-900">Novo Cliente (cadastro rápido)</span>
        <button
          type="button"
          aria-label="Cancelar cadastro de cliente"
          onClick={onCancel}
          disabled={saving}
          className="rounded p-1 text-slate-400 transition-colors hover:bg-blue-100 hover:text-slate-600 cursor-pointer"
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
        onChange={(e) => setName(e.target.value)}
        onKeyDown={handleFieldKeyDown}
        placeholder="Nome completo ou razão social"
        error={fieldErrors.name}
        autoFocus
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input
          label="Telefone"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          onKeyDown={handleFieldKeyDown}
          placeholder="(11) 99999-9999"
          error={fieldErrors.phone}
        />

        <Input
          label="CPF/CNPJ"
          value={document}
          onChange={(e) => setDocument(e.target.value)}
          onKeyDown={handleFieldKeyDown}
          placeholder="000.000.000-00"
          error={fieldErrors.document}
        />
      </div>

      <Input
        label="E-mail"
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        onKeyDown={handleFieldKeyDown}
        placeholder="cliente@email.com"
        error={fieldErrors.email}
      />

      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onCancel} disabled={saving}>
          Cancelar
        </Button>
        <Button variant="primary" size="sm" onClick={() => void handleCreate()} loading={saving}>
          Salvar Cliente
        </Button>
      </div>
    </div>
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
      clients.map((client) => ({
        value: String(client.id),
        label: client.name,
        sublabel: [client.phone, client.document].filter(Boolean).join(" • ") || undefined,
        searchText: [client.phone, client.document ?? "", client.email ?? ""].join(" "),
      })),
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
