import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ClipboardList,
  FileText,
  Loader2,
  Pencil,
  Plus,
  Search,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { listClients } from "../api/clients";
import {
  archiveVehicle,
  createVehicle,
  listVehicles,
  unarchiveVehicle,
  updateVehicle,
} from "../api/vehicles";
import { ClientComboBox } from "../components/clients/ClientComboBox";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Modal } from "../components/ui/Modal";
import { useToast } from "../components/ui/Toast";
import {
  EMPTY_AUTO_FILL_FIELDS,
  mergeAutoFilledVehicleFields,
  type PlateAutoFillFields,
  usePlateLookup,
} from "../hooks/usePlateLookup";
import type { Client } from "../types/client";
import { AppError } from "../types/error";
import type { NavigateHandler, ScreenNavigationContext } from "../types/navigation";
import type { PlateLookupFoundResult, VehicleInput, VehicleWithClient } from "../types/vehicle";
import {
  formatInteger,
  formatPlate,
  normalizePlate,
  parseMileageInput,
  toOptionalTrimmed,
} from "../utils/format";

export interface VehiclesPageProps {
  onNavigate?: NavigateHandler;
  initialContext?: ScreenNavigationContext | null;
  onConsumeContext?: () => void;
  refreshVersion?: number;
}

interface VehicleFormState {
  clientId: string;
  plate: string;
  brand: string;
  model: string;
  year: string;
  color: string;
  mileage: string;
  notes: string;
}

const EMPTY_FORM: VehicleFormState = {
  clientId: "",
  plate: "",
  brand: "",
  model: "",
  year: "",
  color: "",
  mileage: "",
  notes: "",
};

function areFormsEqual(a: VehicleFormState, b: VehicleFormState): boolean {
  return (
    a.clientId === b.clientId &&
    a.plate === b.plate &&
    a.brand === b.brand &&
    a.model === b.model &&
    a.year === b.year &&
    a.color === b.color &&
    a.mileage === b.mileage &&
    a.notes === b.notes
  );
}

export function VehiclesPage({
  onNavigate,
  initialContext,
  onConsumeContext,
  refreshVersion,
}: VehiclesPageProps = {}) {
  const { showToast } = useToast();
  const plateHintId = useId();
  const requestIdRef = useRef(0);
  const onConsumeContextRef = useRef(onConsumeContext);
  onConsumeContextRef.current = onConsumeContext;

  const [vehicles, setVehicles] = useState<VehicleWithClient[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [search, setSearch] = useState(() => initialContext?.search ?? "");
  const [debouncedSearch, setDebouncedSearch] = useState(() => initialContext?.search ?? "");
  const [clientIdFilter, setClientIdFilter] = useState(() =>
    initialContext?.clientId ? String(initialContext.clientId) : "",
  );
  const [showArchived, setShowArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<VehicleWithClient | null>(null);
  const [initialForm, setInitialForm] = useState<VehicleFormState>(EMPTY_FORM);
  const [form, setForm] = useState<VehicleFormState>(EMPTY_FORM);
  const [confirmOwnershipTransfer, setConfirmOwnershipTransfer] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [inlineClientOpen, setInlineClientOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const formRef = useRef(form);
  formRef.current = form;
  const lastAutoFilledRef = useRef<PlateAutoFillFields>(EMPTY_AUTO_FILL_FIELDS);

  const handlePlateLookupFound = useCallback((result: PlateLookupFoundResult) => {
    const current = formRef.current;
    const { nextValues, nextAutoFilled, updatedFields } = mergeAutoFilledVehicleFields(
      {
        brand: current.brand,
        model: current.model,
        year: current.year,
        color: current.color,
      },
      lastAutoFilledRef.current,
      result,
    );
    lastAutoFilledRef.current = nextAutoFilled;

    if (updatedFields.length === 0) {
      return;
    }

    setForm((prev) => ({
      ...prev,
      brand: nextValues.brand,
      model: nextValues.model,
      year: nextValues.year,
      color: nextValues.color,
    }));
    setConfirmDiscard(false);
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
    plate: form.plate,
    enabled: formOpen && editingVehicle === null,
    onFound: handlePlateLookupFound,
  });

  const [archiveTarget, setArchiveTarget] = useState<VehicleWithClient | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const [unarchiveTarget, setUnarchiveTarget] = useState<VehicleWithClient | null>(null);
  const [unarchiving, setUnarchiving] = useState(false);
  const [unarchiveError, setUnarchiveError] = useState<string | null>(null);

  const loadClientsList = useCallback(async () => {
    try {
      const clientsData = await listClients();
      if (Array.isArray(clientsData)) {
        setClients(clientsData);
      }
    } catch {
      // Keep previously loaded clients if secondary refresh fails
    }
  }, []);

  const loadVehiclesData = useCallback(
    async (searchTerm: string, includeArchived: boolean, clientFilter: string) => {
      const requestId = ++requestIdRef.current;
      setLoading(true);
      setPageError(null);
      const parsedClientId = clientFilter ? Number.parseInt(clientFilter, 10) : null;
      try {
        const vehiclesData = await listVehicles({
          clientId:
            parsedClientId !== null && Number.isFinite(parsedClientId) ? parsedClientId : null,
          search: searchTerm,
          includeArchived,
        });
        if (requestId !== requestIdRef.current) {
          return;
        }
        setVehicles(vehiclesData);
      } catch (err) {
        if (requestId !== requestIdRef.current) {
          return;
        }
        setPageError(
          err instanceof AppError ? err.message : "Não foi possível carregar os veículos.",
        );
      } finally {
        if (requestId === requestIdRef.current) {
          setLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    void loadClientsList();
  }, [loadClientsList]);

  useEffect(() => {
    if (!initialContext) {
      return;
    }
    if (initialContext.clientId !== undefined) {
      setClientIdFilter(initialContext.clientId ? String(initialContext.clientId) : "");
    }
    if (initialContext.search !== undefined) {
      setSearch(initialContext.search);
      setDebouncedSearch(initialContext.search);
    }
    onConsumeContextRef.current?.();
  }, [initialContext]);

  useEffect(() => {
    if (search === "") {
      setDebouncedSearch("");
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
    }, 200);
    return () => {
      window.clearTimeout(timer);
    };
  }, [search]);

  useEffect(() => {
    void loadVehiclesData(debouncedSearch, showArchived, clientIdFilter);
  }, [loadVehiclesData, debouncedSearch, showArchived, clientIdFilter]);

  useEffect(() => {
    if (!refreshVersion) {
      return;
    }
    void loadVehiclesData(debouncedSearch, showArchived, clientIdFilter);
    void loadClientsList();
  }, [
    refreshVersion,
    loadVehiclesData,
    loadClientsList,
    debouncedSearch,
    showArchived,
    clientIdFilter,
  ]);

  function clearFieldError(field: string) {
    setFieldErrors((prev) => {
      if (!prev[field]) {
        return prev;
      }
      const { [field]: _removed, ...rest } = prev;
      return rest;
    });
  }

  function updateFormField<K extends keyof VehicleFormState>(field: K, value: VehicleFormState[K]) {
    setForm((prev) => ({ ...prev, [field]: value }));
    setConfirmDiscard(false);
    clearFieldError(field);
  }

  function openCreateModal() {
    const nextInitial: VehicleFormState = {
      ...EMPTY_FORM,
      clientId: clientIdFilter,
    };
    setEditingVehicle(null);
    setInitialForm(nextInitial);
    setForm(nextInitial);
    setConfirmOwnershipTransfer(false);
    setConfirmDiscard(false);
    setInlineClientOpen(false);
    setFormError(null);
    setFieldErrors({});
    lastAutoFilledRef.current = EMPTY_AUTO_FILL_FIELDS;
    plateLookup.reset();
    setFormOpen(true);
    void loadClientsList();
  }

  function handleInlineClientCreated(client: Client) {
    setClients((prev) =>
      [...prev.filter((c) => c.id !== client.id), client].sort((a, b) =>
        a.name.localeCompare(b.name, "pt-BR"),
      ),
    );
  }

  function openEditModal(vehicle: VehicleWithClient) {
    const nextInitial: VehicleFormState = {
      clientId: String(vehicle.clientId),
      plate: formatPlate(vehicle.plate),
      brand: vehicle.brand,
      model: vehicle.model,
      year: vehicle.year !== null ? String(vehicle.year) : "",
      color: vehicle.color ?? "",
      mileage: vehicle.mileage !== null ? formatInteger(vehicle.mileage) : "",
      notes: vehicle.notes ?? "",
    };
    setEditingVehicle(vehicle);
    setInitialForm(nextInitial);
    setForm(nextInitial);
    setConfirmOwnershipTransfer(false);
    setConfirmDiscard(false);
    setInlineClientOpen(false);
    setFormError(null);
    setFieldErrors({});
    lastAutoFilledRef.current = EMPTY_AUTO_FILL_FIELDS;
    plateLookup.reset();
    setFormOpen(true);
    void loadClientsList();
  }

  const isDirty = formOpen && (!areFormsEqual(form, initialForm) || confirmOwnershipTransfer);
  const isOwnerChanged =
    editingVehicle !== null &&
    form.clientId !== "" &&
    form.clientId !== String(editingVehicle.clientId);

  function requestCloseFormModal() {
    if (saving) {
      return;
    }
    if (isDirty) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    setInlineClientOpen(false);
    setFormOpen(false);
  }

  function forceCloseFormModal() {
    setConfirmDiscard(false);
    setInlineClientOpen(false);
    lastAutoFilledRef.current = EMPTY_AUTO_FILL_FIELDS;
    plateLookup.reset();
    setFormOpen(false);
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (saving || inlineClientOpen) {
      return;
    }
    setFormError(null);
    setFieldErrors({});

    const nextErrors: Record<string, string> = {};
    const clientId = Number.parseInt(form.clientId, 10);
    if (!Number.isFinite(clientId) || clientId <= 0) {
      nextErrors.clientId = "Selecione um cliente ativo.";
    }

    if (isOwnerChanged && !confirmOwnershipTransfer) {
      nextErrors.ownershipTransfer =
        "Confirme a transferência de proprietário e do histórico de Ordens de Serviço.";
    }

    const normalizedPlate = normalizePlate(form.plate);
    if (!normalizedPlate) {
      nextErrors.plate =
        "Placa inválida. Use o padrão antigo (ABC1234 / ABC-1234) ou Mercosul (ABC1D23).";
    }

    if (!form.brand.trim()) {
      nextErrors.brand = "Marca é obrigatória.";
    }
    if (!form.model.trim()) {
      nextErrors.model = "Modelo é obrigatório.";
    }

    const maxAllowedYear = new Date().getFullYear() + 1;
    let parsedYear: number | null = null;
    if (form.year.trim()) {
      const trimmedYear = form.year.trim();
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
    if (form.mileage.trim() !== "") {
      const km = parseMileageInput(form.mileage);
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

    const input: VehicleInput = {
      clientId,
      plate: normalizedPlate,
      brand: form.brand.trim(),
      model: form.model.trim(),
      year: parsedYear,
      color: toOptionalTrimmed(form.color),
      mileage: parsedMileage,
      notes: toOptionalTrimmed(form.notes),
    };

    setSaving(true);
    try {
      const formattedPlate = formatPlate(normalizedPlate);
      if (editingVehicle) {
        await updateVehicle(editingVehicle.id, input);
        showToast({
          message: `Veículo ${formattedPlate} atualizado com sucesso.`,
          variant: "success",
        });
      } else {
        await createVehicle(input);
        showToast({
          message: `Veículo ${formattedPlate} cadastrado com sucesso.`,
          variant: "success",
        });
      }
      setConfirmDiscard(false);
      setInlineClientOpen(false);
      lastAutoFilledRef.current = EMPTY_AUTO_FILL_FIELDS;
      plateLookup.reset();
      setFormOpen(false);
      await loadVehiclesData(debouncedSearch, showArchived, clientIdFilter);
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

  async function handleConfirmArchive() {
    if (!archiveTarget) {
      return;
    }
    setArchiving(true);
    setArchiveError(null);
    try {
      const archivedPlate = formatPlate(archiveTarget.plate);
      await archiveVehicle(archiveTarget.id);
      setArchiveTarget(null);
      showToast({
        message: `Veículo ${archivedPlate} arquivado.`,
        variant: "success",
      });
      await loadVehiclesData(debouncedSearch, showArchived, clientIdFilter);
    } catch (err) {
      setArchiveError(
        err instanceof AppError ? err.message : "Não foi possível arquivar o veículo.",
      );
    } finally {
      setArchiving(false);
    }
  }

  async function handleConfirmUnarchive() {
    if (!unarchiveTarget) {
      return;
    }
    setUnarchiving(true);
    setUnarchiveError(null);
    try {
      const restoredPlate = formatPlate(unarchiveTarget.plate);
      await unarchiveVehicle(unarchiveTarget.id);
      setUnarchiveTarget(null);
      showToast({
        message: `Veículo ${restoredPlate} restaurado com sucesso.`,
        variant: "success",
      });
      await loadVehiclesData(debouncedSearch, showArchived, clientIdFilter);
    } catch (err) {
      setUnarchiveError(
        err instanceof AppError ? err.message : "Não foi possível desarquivar o veículo.",
      );
    } finally {
      setUnarchiving(false);
    }
  }

  function handleClearFilters() {
    setSearch("");
    setDebouncedSearch("");
    setClientIdFilter("");
    setShowArchived(false);
  }

  const normalizedFormPlate = normalizePlate(form.plate);
  const isPlatePreviewValid = Boolean(normalizedFormPlate && !fieldErrors.plate);
  const platePreviewHint =
    form.plate.trim().length > 0 && !fieldErrors.plate
      ? normalizedFormPlate
        ? `Placa válida: ${normalizedFormPlate}`
        : "Formatos aceitos: ABC1234 ou ABC1D23"
      : "Formatos aceitos: antigo (ABC1234) ou Mercosul (ABC1D23)";

  const maxAllowedYear = new Date().getFullYear() + 1;
  const hasActiveFilters = search.length > 0 || clientIdFilter !== "" || showArchived;
  const selectedFilterClient = clients.find((c) => String(c.id) === clientIdFilter) ?? null;

  function renderNotesBadge(notes: string | null) {
    if (!notes?.trim()) {
      return null;
    }
    return (
      <span
        title={notes}
        className="inline-flex shrink-0 items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600"
      >
        <FileText className="h-3 w-3" aria-hidden="true" />
        <span>Obs.</span>
        <span className="sr-only">: {notes}</span>
      </span>
    );
  }

  function renderVehicleActions(vehicle: VehicleWithClient) {
    const isArchived = vehicle.archivedAt !== null;
    const displayPlate = formatPlate(vehicle.plate);

    if (isArchived) {
      return (
        <Button
          variant="ghost"
          size="sm"
          icon={<ArchiveRestore className="h-3.5 w-3.5 text-emerald-700" />}
          aria-label={`Desarquivar veículo ${displayPlate}`}
          onClick={() => {
            setUnarchiveError(null);
            setUnarchiveTarget(vehicle);
          }}
          className="text-emerald-700 hover:bg-emerald-50"
        >
          Desarquivar
        </Button>
      );
    }

    return (
      <>
        {onNavigate ? (
          <Button
            variant="ghost"
            size="sm"
            icon={<ClipboardList className="h-3.5 w-3.5" />}
            aria-label={`Ver OS de ${displayPlate}`}
            onClick={() =>
              onNavigate("service_orders", {
                search: displayPlate,
              })
            }
          >
            Ver OS
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          icon={<Pencil className="h-3.5 w-3.5" />}
          aria-label={`Editar veículo ${displayPlate}`}
          onClick={() => openEditModal(vehicle)}
        >
          Editar
        </Button>
        <Button
          variant="ghost"
          size="sm"
          icon={<Archive className="h-3.5 w-3.5" />}
          aria-label={`Arquivar veículo ${displayPlate}`}
          onClick={() => {
            setArchiveError(null);
            setArchiveTarget(vehicle);
          }}
          className="text-slate-600 hover:bg-red-50 hover:text-red-700"
        >
          Arquivar
        </Button>
      </>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Veículos</h1>
          <p className="text-sm text-slate-600">Frota vinculada aos clientes cadastrados.</p>
        </div>
        <Button icon={<Plus className="h-4 w-4" />} onClick={openCreateModal}>
          Novo Veículo
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:max-w-sm">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por placa, marca, modelo ou cliente..."
            aria-label="Buscar veículos"
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-9 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 [&::-webkit-search-cancel-button]:hidden"
          />
          {search ? (
            <button
              type="button"
              aria-label="Limpar busca"
              onClick={() => setSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only">Limpar busca</span>
            </button>
          ) : null}
        </div>

        <select
          aria-label="Filtrar por cliente"
          value={clientIdFilter}
          onChange={(e) => setClientIdFilter(e.target.value)}
          className="max-w-xs rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
        >
          <option value="">Todos os clientes</option>
          {clients.map((client) => (
            <option key={client.id} value={String(client.id)}>
              {client.name}
            </option>
          ))}
        </select>

        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 select-none hover:bg-slate-50">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <span>Mostrar arquivados</span>
        </label>

        {clientIdFilter ? (
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs text-blue-800">
            {selectedFilterClient ? (
              <span className="font-medium">Cliente: {selectedFilterClient.name}</span>
            ) : null}
            <button
              type="button"
              onClick={() => setClientIdFilter("")}
              className="inline-flex items-center gap-1 rounded font-semibold text-blue-700 hover:text-blue-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
            >
              <span>Limpar filtro de cliente</span>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ) : null}

        <span className="text-xs font-medium text-slate-600 sm:ml-auto" aria-live="polite">
          {formatInteger(vehicles.length)} veículo(s)
        </span>
      </div>

      {pageError ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
          role="alert"
        >
          <span>{pageError}</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadVehiclesData(debouncedSearch, showArchived, clientIdFilter)}
          >
            Tentar novamente
          </Button>
        </div>
      ) : null}

      {!(pageError && vehicles.length === 0) ? (
        <div
          aria-busy={loading && vehicles.length > 0 ? "true" : undefined}
          className={`overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs transition-opacity ${
            loading && vehicles.length > 0 ? "opacity-60" : ""
          }`.trim()}
        >
          {loading && vehicles.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-600">Carregando veículos...</div>
          ) : vehicles.length === 0 ? (
            hasActiveFilters ? (
              <div className="flex flex-col items-center gap-3 p-8 text-center">
                <p className="text-sm text-slate-600">
                  Nenhum veículo encontrado para os filtros aplicados.
                </p>
                <Button variant="secondary" size="sm" onClick={handleClearFilters}>
                  Limpar filtros
                </Button>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3 p-8 text-center">
                <p className="text-sm text-slate-600">Nenhum veículo cadastrado ainda.</p>
                <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={openCreateModal}>
                  Cadastrar primeiro veículo
                </Button>
              </div>
            )
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <caption className="sr-only">Lista de veículos</caption>
                <thead className="bg-slate-50 text-xs uppercase text-slate-600">
                  <tr>
                    <th scope="col" className="border-b border-slate-200 px-4 py-3 font-medium">
                      Placa
                    </th>
                    <th scope="col" className="border-b border-slate-200 px-4 py-3 font-medium">
                      Veículo
                    </th>
                    <th scope="col" className="border-b border-slate-200 px-4 py-3 font-medium">
                      Cliente
                    </th>
                    <th scope="col" className="border-b border-slate-200 px-4 py-3 font-medium">
                      Ano / Cor
                    </th>
                    <th
                      scope="col"
                      className="border-b border-slate-200 px-4 py-3 text-right font-medium"
                    >
                      Km
                    </th>
                    <th
                      scope="col"
                      className="border-b border-slate-200 px-4 py-3 text-right font-medium"
                    >
                      Ações
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {vehicles.map((vehicle) => {
                    const isArchived = vehicle.archivedAt !== null;
                    const displayPlate = formatPlate(vehicle.plate);
                    const vehicleLabel = `${vehicle.brand} ${vehicle.model}`;
                    const yearColor =
                      [vehicle.year, vehicle.color].filter(Boolean).join(" / ") || "—";
                    const kmLabel =
                      vehicle.mileage !== null ? `${formatInteger(vehicle.mileage)} km` : "—";

                    return (
                      <tr
                        key={vehicle.id}
                        className={
                          isArchived
                            ? "bg-slate-50/80 text-slate-500 hover:bg-slate-100/70"
                            : "hover:bg-slate-50/70"
                        }
                      >
                        <td className="whitespace-nowrap px-4 py-3 font-mono font-semibold text-slate-900">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`whitespace-nowrap ${
                                isArchived ? "text-slate-500" : ""
                              }`.trim()}
                            >
                              {displayPlate}
                            </span>
                            {isArchived ? <Badge variant="neutral">Arquivado</Badge> : null}
                          </div>
                        </td>
                        <td className="max-w-[220px] px-4 py-3 font-medium text-slate-800">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate" title={vehicleLabel}>
                              {vehicleLabel}
                            </span>
                            {renderNotesBadge(vehicle.notes)}
                          </div>
                        </td>
                        <td className="max-w-[220px] px-4 py-3 text-slate-600">
                          <div className="truncate" title={vehicle.clientName}>
                            {vehicle.clientName}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-600">{yearColor}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-600">
                          {kmLabel}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {renderVehicleActions(vehicle)}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      <Modal
        open={formOpen}
        onClose={requestCloseFormModal}
        dismissible={!saving && !archiving}
        title={editingVehicle ? "Editar Veículo" : "Novo Veículo"}
        size="lg"
        footer={
          confirmDiscard ? (
            <div role="alert" className="flex w-full flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-amber-800">
                Existem alterações não salvas. Deseja descartá-las?
              </span>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => setConfirmDiscard(false)}>
                  Continuar editando
                </Button>
                <Button variant="danger" size="sm" onClick={forceCloseFormModal}>
                  Descartar alterações
                </Button>
              </div>
            </div>
          ) : (
            <>
              <Button variant="secondary" onClick={requestCloseFormModal} disabled={saving}>
                Cancelar
              </Button>
              <Button
                type="submit"
                form="vehicle-form"
                loading={saving}
                disabled={inlineClientOpen || (isOwnerChanged && !confirmOwnershipTransfer)}
              >
                {editingVehicle ? "Salvar Alterações" : "Cadastrar Veículo"}
              </Button>
            </>
          )
        }
      >
        <form id="vehicle-form" noValidate onSubmit={handleSave} className="space-y-4">
          {formError ? (
            <div
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              role="alert"
            >
              {formError}
            </div>
          ) : null}

          <ClientComboBox
            id="vehicle-client-select"
            label="Cliente *"
            required
            clients={clients}
            value={form.clientId}
            onChange={(clientId) => {
              updateFormField("clientId", clientId);
              setConfirmOwnershipTransfer(false);
              clearFieldError("ownershipTransfer");
            }}
            onClientCreated={handleInlineClientCreated}
            onInlineCreateOpenChange={setInlineClientOpen}
            error={fieldErrors.clientId}
            disabled={saving}
          />

          {isOwnerChanged ? (
            <div
              role="alert"
              className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                  aria-hidden="true"
                />
                <div className="space-y-2">
                  <p className="font-medium">
                    Atenção: alterar o proprietário reatribui todas as Ordens de Serviço históricas
                    deste veículo para o novo cliente.
                  </p>
                  <label className="flex cursor-pointer items-start gap-2 text-xs font-medium text-amber-900 select-none">
                    <input
                      type="checkbox"
                      checked={confirmOwnershipTransfer}
                      disabled={saving}
                      onChange={(e) => {
                        setConfirmOwnershipTransfer(e.target.checked);
                        setConfirmDiscard(false);
                        clearFieldError("ownershipTransfer");
                      }}
                      className="mt-0.5 h-4 w-4 rounded border-amber-400 text-amber-700 focus:ring-amber-500"
                    />
                    <span>
                      Confirmo a transferência de proprietário e do histórico de Ordens de Serviço
                    </span>
                  </label>
                  {fieldErrors.ownershipTransfer ? (
                    <p className="text-xs font-medium text-red-700">
                      {fieldErrors.ownershipTransfer}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="flex flex-col gap-1">
              <Input
                label="Placa *"
                value={form.plate}
                onChange={(e) => updateFormField("plate", e.target.value.toUpperCase())}
                onBlur={plateLookup.triggerImmediate}
                placeholder="ABC1D23"
                maxLength={8}
                autoCapitalize="characters"
                aria-describedby={plateHintId}
                error={fieldErrors.plate}
                disabled={saving}
                required
              />
              <p
                id={plateHintId}
                aria-live="polite"
                className={
                  plateLookup.status === "loading"
                    ? "flex items-center gap-1.5 text-xs font-medium text-blue-700"
                    : plateLookup.status === "found"
                      ? "text-xs font-medium text-emerald-700"
                      : plateLookup.status === "not_found" ||
                          plateLookup.status === "not_configured"
                        ? "text-xs text-amber-700"
                        : plateLookup.status === "error"
                          ? "text-xs text-red-700"
                          : isPlatePreviewValid
                            ? "text-xs font-medium text-emerald-700"
                            : "text-xs text-slate-600"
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
              value={form.brand}
              onChange={(e) => updateFormField("brand", e.target.value)}
              placeholder="Ex.: Volkswagen"
              error={fieldErrors.brand}
              disabled={saving}
              required
            />

            <Input
              label="Modelo *"
              value={form.model}
              onChange={(e) => updateFormField("model", e.target.value)}
              placeholder="Ex.: Gol 1.6"
              error={fieldErrors.model}
              disabled={saving}
              required
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input
              label="Ano"
              type="number"
              min={1900}
              max={maxAllowedYear}
              value={form.year}
              onChange={(e) => updateFormField("year", e.target.value)}
              placeholder="2022"
              error={fieldErrors.year}
              disabled={saving}
            />

            <Input
              label="Cor"
              value={form.color}
              onChange={(e) => updateFormField("color", e.target.value)}
              placeholder="Prata"
              error={fieldErrors.color}
              disabled={saving}
            />

            <Input
              label="Quilometragem"
              type="text"
              inputMode="numeric"
              value={form.mileage}
              onChange={(e) => updateFormField("mileage", e.target.value)}
              placeholder="Ex.: 45.000"
              error={fieldErrors.mileage}
              disabled={saving}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="vehicle-notes" className="text-sm font-medium text-slate-700">
              Observações
            </label>
            <textarea
              id="vehicle-notes"
              rows={2}
              value={form.notes}
              disabled={saving}
              onChange={(e) => updateFormField("notes", e.target.value)}
              placeholder="Detalhes do veículo..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500"
            />
          </div>
        </form>
      </Modal>

      <Modal
        open={archiveTarget !== null}
        onClose={() => {
          if (!archiving) {
            setArchiveTarget(null);
          }
        }}
        dismissible={!saving && !archiving}
        title="Arquivar Veículo"
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setArchiveTarget(null)} disabled={archiving}>
              Cancelar
            </Button>
            <Button variant="danger" onClick={handleConfirmArchive} loading={archiving}>
              Arquivar Veículo
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-slate-700">
          <p>
            Deseja arquivar o veículo{" "}
            <strong>
              {archiveTarget?.brand} {archiveTarget?.model} (
              {archiveTarget ? formatPlate(archiveTarget.plate) : ""})
            </strong>
            ? A placa permanecerá reservada no sistema para evitar duplicidade no histórico.
          </p>
          {archiveError ? (
            <div
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              role="alert"
            >
              {archiveError}
            </div>
          ) : null}
        </div>
      </Modal>

      <Modal
        open={unarchiveTarget !== null}
        onClose={() => {
          if (!unarchiving) {
            setUnarchiveTarget(null);
          }
        }}
        dismissible={!unarchiving}
        title="Desarquivar Veículo"
        size="md"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setUnarchiveTarget(null)}
              disabled={unarchiving}
            >
              Cancelar
            </Button>
            <Button onClick={handleConfirmUnarchive} loading={unarchiving}>
              Desarquivar Veículo
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-slate-700">
          <p>
            Deseja desarquivar o veículo{" "}
            <strong>
              {unarchiveTarget?.brand} {unarchiveTarget?.model} (
              {unarchiveTarget ? formatPlate(unarchiveTarget.plate) : ""})
            </strong>
            ? Ele voltará a aparecer nas listagens e seleções ativas do sistema.
          </p>
          {unarchiveError ? (
            <div
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              role="alert"
            >
              {unarchiveError}
            </div>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
