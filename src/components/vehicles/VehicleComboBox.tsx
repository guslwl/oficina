import { X } from "lucide-react";
import { type KeyboardEvent, useMemo, useState } from "react";
import { createVehicle } from "../../api/vehicles";
import type { Client } from "../../types/client";
import { AppError } from "../../types/error";
import type { VehicleWithClient } from "../../types/vehicle";
import { formatPlate, isValidPlate, normalizePlate, toOptionalTrimmed } from "../../utils/format";
import { ClientComboBox } from "../clients/ClientComboBox";
import { Button } from "../ui/Button";
import { ComboBox, type ComboBoxOption } from "../ui/ComboBox";
import { Input } from "../ui/Input";

export interface VehicleComboBoxProps {
  id?: string;
  label?: string;
  required?: boolean;
  vehicles: VehicleWithClient[];
  clients: Client[];
  value: string;
  onChange: (vehicleId: string) => void;
  onVehicleCreated: (vehicle: VehicleWithClient) => void;
  onClientCreated: (client: Client) => void;
  error?: string;
  disabled?: boolean;
  onInlineCreateOpenChange?: (open: boolean) => void;
}

interface InlineVehiclePrefill {
  plate: string;
  brand: string;
  model: string;
}

function prefillFromQuery(query: string): InlineVehiclePrefill {
  const trimmed = query.trim();
  if (!trimmed) {
    return { plate: "", brand: "", model: "" };
  }
  if (isValidPlate(trimmed) || /^[A-Za-z]{3}-?[0-9][0-9A-Za-z]{0,3}$/.test(trimmed)) {
    return { plate: trimmed.toUpperCase(), brand: "", model: "" };
  }
  const parts = trimmed.split(/\s+/);
  if (parts.length > 1) {
    return {
      plate: "",
      brand: parts[0],
      model: parts.slice(1).join(" "),
    };
  }
  return { plate: "", brand: "", model: trimmed };
}

interface InlineVehicleCreatePanelProps {
  initialQuery: string;
  clients: Client[];
  onCancel: () => void;
  onCreated: (newValue: string) => void;
  onVehicleCreated: (vehicle: VehicleWithClient) => void;
  onClientCreated: (client: Client) => void;
}

function InlineVehicleCreatePanel({
  initialQuery,
  clients,
  onCancel,
  onCreated,
  onVehicleCreated,
  onClientCreated,
}: InlineVehicleCreatePanelProps) {
  const prefill = useMemo(() => prefillFromQuery(initialQuery), [initialQuery]);
  const [clientId, setClientId] = useState("");
  const [lastCreatedClient, setLastCreatedClient] = useState<Client | null>(null);
  const [plate, setPlate] = useState(prefill.plate);
  const [brand, setBrand] = useState(prefill.brand);
  const [model, setModel] = useState(prefill.model);
  const [year, setYear] = useState("");
  const [color, setColor] = useState("");
  const [mileage, setMileage] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const platePreviewHint =
    plate.trim().length > 0 && !fieldErrors.plate
      ? isValidPlate(plate)
        ? `Placa válida: ${normalizePlate(plate)}`
        : "Formatos aceitos: ABC1234 ou ABC1D23"
      : "Formatos aceitos: antigo (ABC1234) ou Mercosul (ABC1D23)";

  async function handleCreate() {
    setFormError(null);
    setFieldErrors({});

    const nextErrors: Record<string, string> = {};
    const parsedClientId = Number.parseInt(clientId, 10);
    if (!Number.isFinite(parsedClientId) || parsedClientId <= 0) {
      nextErrors.clientId = "Selecione um cliente ativo.";
    }

    const normalizedPlate = normalizePlate(plate);
    if (!normalizedPlate) {
      nextErrors.plate =
        "Placa inválida. Use o padrão antigo (ABC1234 / ABC-1234) ou Mercosul (ABC1D23).";
    }

    if (!brand.trim()) {
      nextErrors.brand = "Marca é obrigatória.";
    }
    if (!model.trim()) {
      nextErrors.model = "Modelo é obrigatório.";
    }

    let parsedYear: number | null = null;
    if (year.trim()) {
      const yr = Number.parseInt(year.trim(), 10);
      if (!Number.isFinite(yr) || yr < 1900 || yr > 2100) {
        nextErrors.year = "Ano inválido (entre 1900 e 2100).";
      } else {
        parsedYear = yr;
      }
    }

    let parsedMileage: number | null = null;
    if (mileage.trim()) {
      const km = Number.parseInt(mileage.trim(), 10);
      if (!Number.isFinite(km) || km < 0) {
        nextErrors.mileage = "Quilometragem deve ser maior ou igual a zero.";
      } else {
        parsedMileage = km;
      }
    }

    if (Object.keys(nextErrors).length > 0 || !normalizedPlate) {
      setFieldErrors(nextErrors);
      return;
    }

    setSaving(true);
    try {
      const created = await createVehicle({
        clientId: parsedClientId,
        plate: normalizedPlate,
        brand: brand.trim(),
        model: model.trim(),
        year: parsedYear,
        color: toOptionalTrimmed(color),
        mileage: parsedMileage,
        notes: null,
      });

      const clientName =
        clients.find((c) => c.id === parsedClientId)?.name ??
        (lastCreatedClient?.id === parsedClientId ? lastCreatedClient.name : "");

      onVehicleCreated({ ...created, clientName });
      onCreated(String(created.id));
    } catch (err) {
      if (err instanceof AppError) {
        if (err.field) {
          setFieldErrors({ [err.field]: err.message });
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError("Erro ao salvar veículo.");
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
        <span className="text-xs font-semibold text-blue-900">Novo Veículo (cadastro rápido)</span>
        <button
          type="button"
          aria-label="Cancelar cadastro de veículo"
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

      <ClientComboBox
        label="Cliente *"
        required
        clients={clients}
        value={clientId}
        onChange={(nextClientId) => {
          setClientId(nextClientId);
          setFieldErrors((prev) => {
            if (!prev.clientId) return prev;
            const { clientId: _removed, ...rest } = prev;
            return rest;
          });
        }}
        onClientCreated={(createdClient) => {
          setLastCreatedClient(createdClient);
          onClientCreated(createdClient);
        }}
        error={fieldErrors.clientId}
        disabled={saving}
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Input
          label="Placa *"
          value={plate}
          onChange={(e) => setPlate(e.target.value.toUpperCase())}
          onKeyDown={handleFieldKeyDown}
          placeholder="ABC1D23"
          hint={platePreviewHint}
          error={fieldErrors.plate}
        />

        <Input
          label="Marca *"
          value={brand}
          onChange={(e) => setBrand(e.target.value)}
          onKeyDown={handleFieldKeyDown}
          placeholder="Ex.: Volkswagen"
          error={fieldErrors.brand}
        />

        <Input
          label="Modelo *"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          onKeyDown={handleFieldKeyDown}
          placeholder="Ex.: Gol 1.6"
          error={fieldErrors.model}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Input
          label="Ano"
          type="number"
          min={1900}
          max={2100}
          value={year}
          onChange={(e) => setYear(e.target.value)}
          onKeyDown={handleFieldKeyDown}
          placeholder="2022"
          error={fieldErrors.year}
        />

        <Input
          label="Cor"
          value={color}
          onChange={(e) => setColor(e.target.value)}
          onKeyDown={handleFieldKeyDown}
          placeholder="Prata"
          error={fieldErrors.color}
        />

        <Input
          label="Quilometragem"
          type="number"
          min={0}
          value={mileage}
          onChange={(e) => setMileage(e.target.value)}
          onKeyDown={handleFieldKeyDown}
          placeholder="45000"
          error={fieldErrors.mileage}
        />
      </div>

      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onCancel} disabled={saving}>
          Cancelar
        </Button>
        <Button variant="primary" size="sm" onClick={() => void handleCreate()} loading={saving}>
          Salvar Veículo
        </Button>
      </div>
    </div>
  );
}

export function VehicleComboBox({
  id,
  label = "Veículo *",
  required = false,
  vehicles,
  clients,
  value,
  onChange,
  onVehicleCreated,
  onClientCreated,
  error,
  disabled = false,
  onInlineCreateOpenChange,
}: VehicleComboBoxProps) {
  const options = useMemo<ComboBoxOption[]>(
    () =>
      vehicles.map((vehicle) => ({
        value: String(vehicle.id),
        label: `${formatPlate(vehicle.plate)} — ${vehicle.brand} ${vehicle.model}`,
        sublabel: vehicle.clientName,
        searchText: `${vehicle.plate} ${formatPlate(vehicle.plate)} ${vehicle.brand} ${vehicle.model} ${vehicle.clientName}`,
      })),
    [vehicles],
  );

  return (
    <ComboBox
      id={id}
      label={label}
      required={required}
      placeholder="Digite placa, marca, modelo ou cliente..."
      options={options}
      value={value}
      onChange={onChange}
      error={error}
      disabled={disabled}
      emptyMessage="Nenhum veículo encontrado."
      createLabel={(q) => (q ? `Cadastrar veículo "${q}"` : "Cadastrar novo veículo")}
      onInlineCreateOpenChange={onInlineCreateOpenChange}
      renderInlineCreate={({ query, onCancel, onCreated }) => (
        <InlineVehicleCreatePanel
          initialQuery={query}
          clients={clients}
          onCancel={onCancel}
          onCreated={onCreated}
          onVehicleCreated={onVehicleCreated}
          onClientCreated={onClientCreated}
        />
      )}
    />
  );
}
