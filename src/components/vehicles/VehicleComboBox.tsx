import { Loader2, X } from "lucide-react";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { createVehicle } from "../../api/vehicles";
import {
  EMPTY_AUTO_FILL_FIELDS,
  mergeAutoFilledVehicleFields,
  type PlateAutoFillFields,
  usePlateLookup,
} from "../../hooks/usePlateLookup";
import type { Client } from "../../types/client";
import { AppError } from "../../types/error";
import type { PlateLookupFoundResult, VehicleWithClient } from "../../types/vehicle";
import {
  formatPlate,
  isValidPlate,
  normalizePlate,
  parseMileageInput,
  toOptionalTrimmed,
} from "../../utils/format";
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

const PARTIAL_OR_FULL_PLATE_REGEX = /^[A-Za-z]{3}-?(?:[0-9]{1,4}|[0-9][A-Za-z][0-9]{0,2})$/;

function prefillFromQuery(query: string): InlineVehiclePrefill {
  const trimmed = query.trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return { plate: "", brand: "", model: "" };
  }
  if (isValidPlate(trimmed) || PARTIAL_OR_FULL_PLATE_REGEX.test(trimmed)) {
    return { plate: trimmed.toUpperCase(), brand: "", model: "" };
  }
  return { plate: "", brand: "", model: "" };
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
  const plateHintId = useId();
  const panelRef = useRef<HTMLFieldSetElement>(null);
  const prefill = useMemo(() => prefillFromQuery(initialQuery), [initialQuery]);
  const [clientId, setClientId] = useState("");
  const [lastCreatedClient, setLastCreatedClient] = useState<Client | null>(null);
  const [plate, setPlate] = useState(prefill.plate);
  const [brand, setBrand] = useState(prefill.brand);
  const [model, setModel] = useState(prefill.model);
  const [year, setYear] = useState("");
  const [color, setColor] = useState("");
  const [mileage, setMileage] = useState("");
  const [inlineClientOpen, setInlineClientOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const fieldsRef = useRef<PlateAutoFillFields>({ brand, model, year, color });
  fieldsRef.current = { brand, model, year, color };
  const lastAutoFilledRef = useRef<PlateAutoFillFields>(EMPTY_AUTO_FILL_FIELDS);

  const handlePlateLookupFound = useCallback((result: PlateLookupFoundResult) => {
    const { nextValues, nextAutoFilled, updatedFields } = mergeAutoFilledVehicleFields(
      fieldsRef.current,
      lastAutoFilledRef.current,
      result,
    );
    lastAutoFilledRef.current = nextAutoFilled;

    if (updatedFields.length === 0) {
      return;
    }

    if (updatedFields.includes("brand")) {
      setBrand(nextValues.brand);
    }
    if (updatedFields.includes("model")) {
      setModel(nextValues.model);
    }
    if (updatedFields.includes("year")) {
      setYear(nextValues.year);
    }
    if (updatedFields.includes("color")) {
      setColor(nextValues.color);
    }

    setFieldErrors((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const field of updatedFields) {
        if (next[field]) {
          delete next[field];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const plateLookup = usePlateLookup({
    plate,
    enabled: true,
    onFound: handlePlateLookupFound,
  });

  useEffect(() => {
    const firstInput = panelRef.current?.querySelector<HTMLInputElement>("input:not([disabled])");
    firstInput?.focus();
  }, []);

  function clearFieldError(field: string) {
    setFieldErrors((prev) => {
      if (!prev[field]) {
        return prev;
      }
      const { [field]: _removed, ...rest } = prev;
      return rest;
    });
  }

  const normalizedPlatePreview = normalizePlate(plate);
  const isPlatePreviewValid = Boolean(normalizedPlatePreview && !fieldErrors.plate);
  const platePreviewHint =
    plate.trim().length > 0 && !fieldErrors.plate
      ? normalizedPlatePreview
        ? `Placa válida: ${normalizedPlatePreview}`
        : "Formatos aceitos: ABC1234 ou ABC1D23"
      : "Formatos aceitos: antigo (ABC1234) ou Mercosul (ABC1D23)";

  const maxAllowedYear = new Date().getFullYear() + 1;

  async function handleCreate() {
    if (saving || inlineClientOpen) {
      return;
    }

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
      const trimmedYear = year.trim();
      if (!/^\d+$/.test(trimmedYear)) {
        nextErrors.year = `Ano inválido (entre 1900 e ${maxAllowedYear}).`;
      } else {
        const yr = Number.parseInt(trimmedYear, 10);
        if (!Number.isFinite(yr) || yr < 1900 || yr > maxAllowedYear) {
          nextErrors.year = `Ano inválido (entre 1900 e ${maxAllowedYear}).`;
        } else {
          parsedYear = yr;
        }
      }
    }

    let parsedMileage: number | null = null;
    if (mileage.trim() !== "") {
      const km = parseMileageInput(mileage);
      if (km === null) {
        nextErrors.mileage =
          "Quilometragem inválida. Informe um número inteiro até 9.999.999 (ex.: 45.000).";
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

  function handlePanelKeyDown(event: KeyboardEvent<HTMLFieldSetElement>) {
    if (event.key !== "Escape") {
      return;
    }
    const innerComboOpen = Boolean(
      panelRef.current?.querySelector('[role="combobox"][aria-expanded="true"]'),
    );
    if (event.defaultPrevented || innerComboOpen) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (saving || inlineClientOpen) {
      return;
    }
    onCancel();
  }

  function handleFieldKeyDown(event: KeyboardEvent<HTMLInputElement>, allowSubmit = false) {
    if (event.key !== "Enter") {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (
      allowSubmit &&
      clientId.trim() !== "" &&
      plate.trim() !== "" &&
      brand.trim() !== "" &&
      model.trim() !== ""
    ) {
      void handleCreate();
    }
  }

  return (
    <fieldset
      ref={panelRef}
      aria-label="Novo Veículo (cadastro rápido)"
      onKeyDown={handlePanelKeyDown}
      className="mt-2 min-w-0 space-y-3 rounded-lg border border-blue-200 bg-blue-50/50 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-blue-900">Novo Veículo (cadastro rápido)</span>
        <button
          type="button"
          aria-label="Cancelar cadastro de veículo"
          onClick={onCancel}
          disabled={saving}
          className="rounded p-1 text-slate-500 transition-colors hover:bg-blue-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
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
          clearFieldError("clientId");
        }}
        onClientCreated={(createdClient) => {
          setLastCreatedClient(createdClient);
          onClientCreated(createdClient);
        }}
        onInlineCreateOpenChange={setInlineClientOpen}
        error={fieldErrors.clientId}
        disabled={saving}
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1">
          <Input
            label="Placa *"
            value={plate}
            onChange={(e) => {
              setPlate(e.target.value.toUpperCase());
              clearFieldError("plate");
            }}
            onBlur={plateLookup.triggerImmediate}
            onKeyDown={(e) => handleFieldKeyDown(e, false)}
            placeholder="ABC1D23"
            maxLength={8}
            autoCapitalize="characters"
            aria-describedby={plateHintId}
            error={fieldErrors.plate}
            disabled={saving}
          />
          <p
            id={plateHintId}
            aria-live="polite"
            className={
              plateLookup.status === "loading"
                ? "flex items-center gap-1.5 text-xs font-medium text-blue-700"
                : plateLookup.status === "found"
                  ? "text-xs font-medium text-emerald-700"
                  : plateLookup.status === "not_found" || plateLookup.status === "not_configured"
                    ? "text-xs text-amber-700"
                    : plateLookup.status === "error"
                      ? "text-xs text-red-700"
                      : isPlatePreviewValid
                        ? "text-xs font-medium text-emerald-700"
                        : "text-xs text-slate-500"
            }
          >
            {plateLookup.status === "loading" ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
            ) : null}
            <span>
              {plateLookup.status !== "idle" && plateLookup.message
                ? plateLookup.message
                : platePreviewHint}
            </span>
          </p>
          {plateLookup.status === "error" ? (
            <button
              type="button"
              onClick={plateLookup.retry}
              disabled={saving}
              className="self-start text-xs font-semibold text-blue-700 underline underline-offset-2 hover:text-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
            >
              Tentar novamente
            </button>
          ) : null}
        </div>

        <Input
          label="Marca *"
          value={brand}
          onChange={(e) => {
            setBrand(e.target.value);
            clearFieldError("brand");
          }}
          onKeyDown={(e) => handleFieldKeyDown(e, false)}
          placeholder="Ex.: Volkswagen"
          error={fieldErrors.brand}
          disabled={saving}
        />

        <Input
          label="Modelo *"
          value={model}
          onChange={(e) => {
            setModel(e.target.value);
            clearFieldError("model");
          }}
          onKeyDown={(e) => handleFieldKeyDown(e, false)}
          placeholder="Ex.: Gol 1.6"
          error={fieldErrors.model}
          disabled={saving}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Input
          label="Ano"
          type="number"
          min={1900}
          max={maxAllowedYear}
          value={year}
          onChange={(e) => {
            setYear(e.target.value);
            clearFieldError("year");
          }}
          onKeyDown={(e) => handleFieldKeyDown(e, false)}
          placeholder="2022"
          error={fieldErrors.year}
          disabled={saving}
        />

        <Input
          label="Cor"
          value={color}
          onChange={(e) => {
            setColor(e.target.value);
            clearFieldError("color");
          }}
          onKeyDown={(e) => handleFieldKeyDown(e, false)}
          placeholder="Prata"
          error={fieldErrors.color}
          disabled={saving}
        />

        <Input
          label="Quilometragem"
          type="text"
          inputMode="numeric"
          value={mileage}
          onChange={(e) => {
            setMileage(e.target.value);
            clearFieldError("mileage");
          }}
          onKeyDown={(e) => handleFieldKeyDown(e, true)}
          placeholder="Ex.: 45.000"
          error={fieldErrors.mileage}
          disabled={saving}
        />
      </div>

      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onCancel} disabled={saving}>
          Cancelar
        </Button>
        <Button
          variant="primary"
          size="sm"
          onClick={() => void handleCreate()}
          loading={saving}
          disabled={inlineClientOpen}
        >
          Salvar Veículo
        </Button>
      </div>
    </fieldset>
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
        sublabel:
          [vehicle.clientName, vehicle.year, vehicle.color].filter(Boolean).join(" • ") ||
          undefined,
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
