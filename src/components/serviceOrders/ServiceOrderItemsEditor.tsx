import { ChevronDown, Plus, PlusSquare, Trash2, X } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useCapitalizationOnBlur } from "../../hooks/useCapitalizationOnBlur";
import type {
  ServiceHistorySuggestion,
  ServicePosition,
  ServiceSide,
} from "../../types/serviceOrder";
import { formatCurrencyCents } from "../../utils/money";
import {
  formatPartCondition,
  formatServiceLocation,
  SERVICE_POSITION_OPTIONS,
  SERVICE_SIDE_OPTIONS,
} from "../../utils/serviceOrderItemDetails";
import { Button } from "../ui/Button";
import { CurrencyInput } from "../ui/CurrencyInput";
import { ServiceDescriptionAutocomplete } from "./ServiceDescriptionAutocomplete";
import {
  applyServiceHistorySuggestion,
  computeDraftPartNetCents,
  computeDraftServiceNetCents,
  createEmptyPartRow,
  createEmptyServiceGroup,
  type DraftItemsState,
  type DraftPartRow,
  type DraftServiceGroup,
  type ServiceHistoryImportMode,
  serviceGroupHasExistingData,
} from "./serviceOrderDraft";

export interface ServiceOrderItemsEditorProps {
  value: DraftItemsState;
  onChange: (next: DraftItemsState) => void;
  active: boolean;
  disabled?: boolean;
  shortcutsEnabled?: boolean;
  vehicleId?: number | null;
  excludeOrderId?: number | null;
  error?: string;
}

const PART_GRID_COLS = "md:grid-cols-[minmax(0,1fr)_72px_108px_108px_124px]";
const LOCATION_SELECT_CLASS =
  "w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500";

function ItemDetailsDisclosure({
  label,
  value,
  className,
  children,
}: {
  label: string;
  value: string;
  className: string;
  children: ReactNode;
}) {
  return (
    <details className={`group ${className}`}>
      <summary className="grid min-h-8 cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded px-1 py-1 text-xs text-slate-600 hover:text-blue-700 focus-visible:outline-2 focus-visible:outline-blue-500 [&::-webkit-details-marker]:hidden [@media(pointer:coarse)]:min-h-11">
        <span className="font-medium">{label}</span>
        <span className="break-words text-right text-slate-500">{value}</span>
        <ChevronDown className="h-3.5 w-3.5 group-open:rotate-180" aria-hidden="true" />
      </summary>
      {children}
    </details>
  );
}

function preventEnterSubmit(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === "Enter") {
    event.preventDefault();
  }
}

interface PartRowEditorProps {
  part: DraftPartRow;
  partIndex: number;
  disabled: boolean;
  isTreeBranch: boolean;
  registerInputRef: (key: string, el: HTMLInputElement | null) => void;
  onChange: (updated: DraftPartRow) => void;
  onRemove: () => void;
}

function PartRowEditor({
  part,
  partIndex,
  disabled,
  isTreeBranch,
  registerInputRef,
  onChange,
  onRemove,
}: PartRowEditorProps) {
  const descriptionId = `part-desc-${part.localKey}`;
  const { recordEdit, applyOnBlur } = useCapitalizationOnBlur(changeDescription);
  const lineNetCents = computeDraftPartNetCents(part);
  const branchClass = isTreeBranch
    ? "relative before:pointer-events-none before:absolute before:-left-3.5 before:top-6 before:h-0.5 before:w-3.5 before:bg-slate-200"
    : "";
  const removeLabel = part.description.trim()
    ? `Remover peça ${part.description.trim()}`
    : `Remover peça ${partIndex + 1}`;

  function changeDescription(description: string) {
    onChange({ ...part, description });
  }

  return (
    <div
      className={`${branchClass} grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2 ${PART_GRID_COLS} md:items-center`.trim()}
    >
      <div>
        <label
          htmlFor={descriptionId}
          className="mb-1 block text-xs font-medium text-slate-600 md:sr-only"
        >
          Peça
        </label>
        <input
          id={descriptionId}
          ref={(el) => registerInputRef(part.localKey, el)}
          type="text"
          autoComplete="off"
          spellCheck
          value={part.description}
          disabled={disabled}
          onChange={(e) => {
            recordEdit(e.currentTarget.value);
            changeDescription(e.currentTarget.value);
          }}
          onBlur={(e) => applyOnBlur(e.currentTarget.value)}
          onKeyDown={preventEnterSubmit}
          placeholder="Nome da peça..."
          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500"
        />
      </div>

      <div className="grid grid-cols-3 gap-2 md:contents">
        <div>
          <label
            htmlFor={`part-qty-${part.localKey}`}
            className="mb-1 block text-xs font-medium text-slate-600 md:sr-only"
          >
            Qtd
          </label>
          <input
            id={`part-qty-${part.localKey}`}
            type="number"
            autoComplete="off"
            min={1}
            value={part.quantity}
            disabled={disabled}
            onChange={(e) => onChange({ ...part, quantity: e.target.value })}
            onKeyDown={preventEnterSubmit}
            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs tabular-nums text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500"
          />
        </div>

        <div>
          <label
            htmlFor={`part-unit-${part.localKey}`}
            className="mb-1 block text-xs font-medium text-slate-600 md:sr-only"
          >
            Unit. (R$)
          </label>
          <CurrencyInput
            bare
            id={`part-unit-${part.localKey}`}
            value={part.unitPrice}
            disabled={disabled}
            onValueChange={(unitPrice) => onChange({ ...part, unitPrice })}
            onKeyDown={preventEnterSubmit}
          />
        </div>

        <div>
          <label
            htmlFor={`part-disc-${part.localKey}`}
            className="mb-1 block text-xs font-medium text-slate-600 md:sr-only"
          >
            Desc. (R$)
          </label>
          <CurrencyInput
            bare
            id={`part-disc-${part.localKey}`}
            value={part.discount}
            disabled={disabled}
            onValueChange={(discount) => onChange({ ...part, discount })}
            onKeyDown={preventEnterSubmit}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 md:justify-end">
        <span className="text-xs font-semibold tabular-nums text-slate-800">
          {formatCurrencyCents(lineNetCents)}
        </span>
        <button
          type="button"
          aria-label={removeLabel}
          title="Remover peça"
          disabled={disabled}
          onClick={onRemove}
          className="rounded-md p-1 text-slate-500 transition-colors hover:bg-red-50 hover:text-red-600 focus-visible:bg-red-50 focus-visible:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:opacity-50 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
      <ItemDetailsDisclosure
        label="Origem e condição"
        value={formatPartCondition(part, true)}
        className="col-span-full border-t border-slate-200"
      >
        <div className="flex flex-wrap gap-x-4 gap-y-1 px-1 pb-1 pt-1">
          <label className="inline-flex min-h-7 items-center gap-1.5 text-xs text-slate-700">
            <input
              type="checkbox"
              className="h-4 w-4 shrink-0 accent-blue-600"
              checked={part.customerSupplied ?? false}
              disabled={disabled}
              onChange={(event) => onChange({ ...part, customerSupplied: event.target.checked })}
            />
            Peça fornecida pelo cliente
          </label>
          <label className="inline-flex min-h-7 items-center gap-1.5 text-xs text-slate-700">
            <input
              type="checkbox"
              className="h-4 w-4 shrink-0 accent-blue-600"
              checked={part.isUsed ?? false}
              disabled={disabled}
              onChange={(event) => onChange({ ...part, isUsed: event.target.checked })}
            />
            Peça usada
          </label>
        </div>
      </ItemDetailsDisclosure>
    </div>
  );
}

function PartsColumnHeader() {
  return (
    <div
      className={`hidden gap-2 px-2 text-xs font-medium text-slate-600 md:grid ${PART_GRID_COLS}`}
    >
      <span>Peça</span>
      <span>Qtd</span>
      <span>Unit. (R$)</span>
      <span>Desc. (R$)</span>
      <span className="text-right">Líquido</span>
    </div>
  );
}

export function ServiceOrderItemsEditor({
  value,
  onChange,
  active,
  disabled = false,
  shortcutsEnabled = true,
  vehicleId = null,
  excludeOrderId = null,
  error,
}: ServiceOrderItemsEditorProps) {
  const inputRefs = useRef<Map<string, HTMLInputElement | null>>(new Map());
  const [pendingFocusKey, setPendingFocusKey] = useState<string | null>(null);
  const [activeServiceKey, setActiveServiceKey] = useState<string | null>(
    value.services[0]?.localKey ?? null,
  );
  const [confirmRemoveServiceKey, setConfirmRemoveServiceKey] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<{
    serviceKey: string;
    suggestion: ServiceHistorySuggestion;
  } | null>(null);

  const latestRef = useRef({ value, onChange, activeServiceKey });
  latestRef.current = { value, onChange, activeServiceKey };

  const registerInputRef = useCallback((key: string, el: HTMLInputElement | null) => {
    if (el) {
      inputRefs.current.set(key, el);
    } else {
      inputRefs.current.delete(key);
    }
  }, []);

  useEffect(() => {
    if (value.services.length === 0) {
      if (activeServiceKey !== null) {
        setActiveServiceKey(null);
      }
      if (confirmRemoveServiceKey !== null) {
        setConfirmRemoveServiceKey(null);
      }
      if (pendingImport !== null) {
        setPendingImport(null);
      }
      return;
    }
    if (!activeServiceKey || !value.services.some((s) => s.localKey === activeServiceKey)) {
      setActiveServiceKey(value.services[0].localKey);
    }
    if (confirmRemoveServiceKey) {
      const target = value.services.find((s) => s.localKey === confirmRemoveServiceKey);
      if (!target || target.parts.length === 0) {
        setConfirmRemoveServiceKey(null);
      }
    }
    if (pendingImport && !value.services.some((s) => s.localKey === pendingImport.serviceKey)) {
      setPendingImport(null);
    }
  }, [value.services, activeServiceKey, confirmRemoveServiceKey, pendingImport]);

  useEffect(() => {
    if (!pendingFocusKey) {
      return;
    }
    const target = inputRefs.current.get(pendingFocusKey);
    if (target) {
      target.focus();
      setPendingFocusKey(null);
    }
  }, [pendingFocusKey]);

  const handleAddService = useCallback(() => {
    const { value: current, onChange: emit } = latestRef.current;
    const newService = createEmptyServiceGroup();
    emit({
      ...current,
      services: [...current.services, newService],
    });
    setActiveServiceKey(newService.localKey);
    setPendingFocusKey(newService.localKey);
  }, []);

  const handleAddPartToService = useCallback((serviceKey: string) => {
    const { value: current, onChange: emit } = latestRef.current;
    const newPart = createEmptyPartRow();
    emit({
      ...current,
      services: current.services.map((svc) =>
        svc.localKey === serviceKey ? { ...svc, parts: [...svc.parts, newPart] } : svc,
      ),
    });
    setActiveServiceKey(serviceKey);
    setConfirmRemoveServiceKey((prev) => (prev === serviceKey ? null : prev));
    setPendingFocusKey(newPart.localKey);
  }, []);

  const handleAddStandalonePart = useCallback(() => {
    const { value: current, onChange: emit } = latestRef.current;
    const newPart = createEmptyPartRow();
    emit({
      ...current,
      standaloneParts: [...current.standaloneParts, newPart],
    });
    setPendingFocusKey(newPart.localKey);
  }, []);

  useEffect(() => {
    if (!active || !shortcutsEnabled || disabled) {
      return;
    }

    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (!event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }

      const key = event.key.toLowerCase();
      if (key === "s") {
        event.preventDefault();
        event.stopPropagation();
        handleAddService();
      } else if (key === "p") {
        event.preventDefault();
        event.stopPropagation();
        const { value: current, activeServiceKey: activeKey } = latestRef.current;
        const targetService =
          current.services.find((svc) => svc.localKey === activeKey) ??
          current.services[current.services.length - 1];
        if (targetService) {
          handleAddPartToService(targetService.localKey);
        } else {
          handleAddStandalonePart();
        }
      } else if (key === "a") {
        event.preventDefault();
        event.stopPropagation();
        handleAddStandalonePart();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    active,
    shortcutsEnabled,
    disabled,
    handleAddService,
    handleAddPartToService,
    handleAddStandalonePart,
  ]);

  function removeService(serviceKey: string) {
    onChange({
      ...value,
      services: value.services.filter((s) => s.localKey !== serviceKey),
    });
    setConfirmRemoveServiceKey((prev) => (prev === serviceKey ? null : prev));
    setPendingImport((prev) => (prev?.serviceKey === serviceKey ? null : prev));
  }

  function handleRequestRemoveService(service: DraftServiceGroup) {
    setPendingImport((prev) => (prev?.serviceKey === service.localKey ? null : prev));
    if (service.parts.length === 0) {
      removeService(service.localKey);
      return;
    }
    setConfirmRemoveServiceKey(service.localKey);
  }

  function applyHistoryImport(
    serviceKey: string,
    suggestion: ServiceHistorySuggestion,
    mode: ServiceHistoryImportMode,
  ) {
    onChange({
      ...value,
      services: value.services.map((s) =>
        s.localKey === serviceKey ? applyServiceHistorySuggestion(s, suggestion, mode) : s,
      ),
    });
    setPendingImport(null);
    setConfirmRemoveServiceKey((prev) => (prev === serviceKey ? null : prev));
  }

  function handleSelectHistorySuggestion(
    service: DraftServiceGroup,
    suggestion: ServiceHistorySuggestion,
  ) {
    setConfirmRemoveServiceKey((prev) => (prev === service.localKey ? null : prev));
    if (!serviceGroupHasExistingData(service)) {
      applyHistoryImport(service.localKey, suggestion, "replace");
      return;
    }
    setPendingImport({ serviceKey: service.localKey, suggestion });
  }

  const isEmpty = value.services.length === 0 && value.standaloneParts.length === 0;
  const standaloneTotalCents = value.standaloneParts.reduce(
    (sum, part) => sum + computeDraftPartNetCents(part),
    0,
  );

  return (
    <div
      className={`space-y-3 rounded-lg border bg-slate-50 p-3 ${
        error ? "border-red-400 ring-1 ring-red-200" : "border-slate-200"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-800">Serviços e Peças</h3>
          <p className="text-xs text-slate-600">
            Atalhos:{" "}
            <kbd className="rounded border border-slate-300 bg-white px-1 py-0.5 font-mono text-[11px] text-slate-700">
              Alt+S
            </kbd>{" "}
            serviço ·{" "}
            <kbd className="rounded border border-slate-300 bg-white px-1 py-0.5 font-mono text-[11px] text-slate-700">
              Alt+P
            </kbd>{" "}
            peça ·{" "}
            <kbd className="rounded border border-slate-300 bg-white px-1 py-0.5 font-mono text-[11px] text-slate-700">
              Alt+A
            </kbd>{" "}
            peça avulsa
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            icon={<Plus className="h-3.5 w-3.5" />}
            onClick={handleAddStandalonePart}
            disabled={disabled}
            title="Adicionar peça avulsa (Alt+A)"
          >
            Peça Avulsa
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon={<Plus className="h-3.5 w-3.5" />}
            onClick={handleAddService}
            disabled={disabled}
            title="Adicionar serviço (Alt+S)"
          >
            Adicionar Serviço
          </Button>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
        >
          {error}
        </div>
      ) : null}

      {isEmpty ? (
        <div className="space-y-2 rounded-lg border border-dashed border-slate-300 bg-white p-5 text-center">
          <p className="text-xs text-slate-600">Nenhum serviço ou peça adicionado.</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={handleAddService}
              disabled={disabled}
            >
              Adicionar primeiro serviço
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={handleAddStandalonePart}
              disabled={disabled}
            >
              Adicionar peça avulsa
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {value.services.map((service, idx) => {
            const serviceNet = computeDraftServiceNetCents(service);
            const partsNet = service.parts.reduce(
              (sum, part) => sum + computeDraftPartNetCents(part),
              0,
            );
            const countLabel =
              service.parts.length === 1 ? "1 peça" : `${service.parts.length} peças`;
            const isActiveService = activeServiceKey === service.localKey;
            const isConfirmingRemoval = confirmRemoveServiceKey === service.localKey;
            const servicePendingImport =
              pendingImport?.serviceKey === service.localKey ? pendingImport.suggestion : null;

            function updateLocation(
              location: Partial<Pick<DraftServiceGroup, "side" | "position">>,
            ) {
              onChange({
                ...value,
                services: value.services.map((row) =>
                  row.localKey === service.localKey ? { ...row, ...location } : row,
                ),
              });
            }

            return (
              <div
                key={service.localKey}
                onFocusCapture={() => setActiveServiceKey(service.localKey)}
                className={`space-y-2.5 rounded-lg border bg-white p-3 transition-colors ${
                  isActiveService ? "border-blue-300 ring-1 ring-blue-200" : "border-slate-200"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-slate-100 px-2 text-xs font-bold text-slate-700">
                      Serviço #{idx + 1}
                    </span>
                    {value.services.length > 1 && isActiveService ? (
                      <span className="inline-flex items-center rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700">
                        Ativo (Alt+P)
                      </span>
                    ) : null}
                  </div>

                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    aria-label={`Remover serviço ${idx + 1}`}
                    title="Remover serviço"
                    disabled={disabled}
                    onClick={() => handleRequestRemoveService(service)}
                    className="text-slate-500 hover:bg-red-50 hover:text-red-600 focus-visible:bg-red-50 focus-visible:text-red-600 focus-visible:ring-red-500"
                  >
                    Remover serviço
                  </Button>
                </div>

                <ItemDetailsDisclosure
                  label="Localização"
                  value={formatServiceLocation(service)}
                  className="border-b border-slate-100 pb-1"
                >
                  <div className="grid max-w-sm grid-cols-2 gap-2 px-1 pb-1 pt-1">
                    <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-slate-600">
                      Lado (opcional)
                      <select
                        className={LOCATION_SELECT_CLASS}
                        disabled={disabled}
                        value={service.side ?? ""}
                        onChange={(event) =>
                          updateLocation({
                            side: (event.target.value || null) as ServiceSide | null,
                          })
                        }
                      >
                        <option value="">Não informado</option>
                        {Object.entries(SERVICE_SIDE_OPTIONS).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex min-w-0 flex-col gap-1 text-xs font-medium text-slate-600">
                      Posição (opcional)
                      <select
                        className={LOCATION_SELECT_CLASS}
                        disabled={disabled}
                        value={service.position ?? ""}
                        onChange={(event) =>
                          updateLocation({
                            position: (event.target.value || null) as ServicePosition | null,
                          })
                        }
                      >
                        <option value="">Não informada</option>
                        {Object.entries(SERVICE_POSITION_OPTIONS).map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </ItemDetailsDisclosure>

                {isConfirmingRemoval ? (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                  >
                    <span className="font-medium">
                      Remover serviço e {service.parts.length}{" "}
                      {service.parts.length === 1 ? "peça" : "peças"}?
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={disabled}
                        onClick={() => setConfirmRemoveServiceKey(null)}
                      >
                        Cancelar
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={disabled}
                        onClick={() => removeService(service.localKey)}
                      >
                        Confirmar
                      </Button>
                    </div>
                  </div>
                ) : null}

                {servicePendingImport ? (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950"
                  >
                    <span className="font-medium">
                      Importar &ldquo;{servicePendingImport.description}&rdquo; da OS #
                      {servicePendingImport.serviceOrderId}? Este serviço já possui valores ou peças
                      preenchidos.
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={disabled}
                        onClick={() => setPendingImport(null)}
                      >
                        Cancelar
                      </Button>
                      {servicePendingImport.parts.length > 0 ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={disabled}
                          onClick={() =>
                            applyHistoryImport(
                              service.localKey,
                              servicePendingImport,
                              "append_parts",
                            )
                          }
                        >
                          Manter e adicionar peças
                        </Button>
                      ) : null}
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={disabled}
                        onClick={() =>
                          applyHistoryImport(service.localKey, servicePendingImport, "replace")
                        }
                      >
                        Substituir atuais
                      </Button>
                    </div>
                  </div>
                ) : null}

                <div className="grid grid-cols-1 gap-2 md:grid-cols-[minmax(0,1fr)_128px_128px_auto] md:items-end">
                  <div className="min-w-0">
                    <label
                      htmlFor={`svc-desc-${service.localKey}`}
                      className="mb-1 block text-xs font-medium text-slate-600"
                    >
                      Serviço
                    </label>
                    <ServiceDescriptionAutocomplete
                      id={`svc-desc-${service.localKey}`}
                      inputRef={(el) => registerInputRef(service.localKey, el)}
                      value={service.description}
                      disabled={disabled}
                      vehicleId={vehicleId}
                      excludeOrderId={excludeOrderId}
                      onChange={(description) => {
                        onChange({
                          ...value,
                          services: value.services.map((s) =>
                            s.localKey === service.localKey ? { ...s, description } : s,
                          ),
                        });
                      }}
                      onSelectSuggestion={(suggestion) =>
                        handleSelectHistorySuggestion(service, suggestion)
                      }
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 md:contents">
                    <div>
                      <label
                        htmlFor={`svc-labor-${service.localKey}`}
                        className="mb-1 block text-xs font-medium text-slate-600"
                      >
                        Mão de obra (R$)
                      </label>
                      <CurrencyInput
                        bare
                        id={`svc-labor-${service.localKey}`}
                        value={service.laborPrice}
                        disabled={disabled}
                        onValueChange={(laborPrice) => {
                          onChange({
                            ...value,
                            services: value.services.map((s) =>
                              s.localKey === service.localKey ? { ...s, laborPrice } : s,
                            ),
                          });
                        }}
                        onKeyDown={preventEnterSubmit}
                        className="rounded-lg! py-2! text-sm!"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor={`svc-disc-${service.localKey}`}
                        className="mb-1 block text-xs font-medium text-slate-600"
                      >
                        Desc. (R$)
                      </label>
                      <CurrencyInput
                        bare
                        id={`svc-disc-${service.localKey}`}
                        value={service.discount}
                        disabled={disabled}
                        onValueChange={(discount) => {
                          onChange({
                            ...value,
                            services: value.services.map((s) =>
                              s.localKey === service.localKey ? { ...s, discount } : s,
                            ),
                          });
                        }}
                        onKeyDown={preventEnterSubmit}
                        className="rounded-lg! py-2! text-sm!"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end md:justify-start">
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<PlusSquare className="h-3.5 w-3.5 text-blue-600" />}
                      onClick={() => handleAddPartToService(service.localKey)}
                      disabled={disabled}
                      title="Adicionar peça a este serviço (Alt+P)"
                      aria-label={`+ Peça — Adicionar peça ao serviço ${idx + 1}`}
                      className="h-9 border-blue-200 text-blue-700 hover:bg-blue-50"
                    >
                      + Peça
                    </Button>
                  </div>
                </div>

                {service.parts.length > 0 ? (
                  <div className="ml-4 space-y-2 border-l-2 border-slate-200 pl-3.5 sm:ml-6">
                    <PartsColumnHeader />

                    {service.parts.map((part, partIdx) => (
                      <PartRowEditor
                        key={part.localKey}
                        part={part}
                        partIndex={partIdx}
                        disabled={disabled}
                        isTreeBranch
                        registerInputRef={registerInputRef}
                        onChange={(updatedPart) =>
                          onChange({
                            ...value,
                            services: value.services.map((s) =>
                              s.localKey === service.localKey
                                ? {
                                    ...s,
                                    parts: s.parts.map((p) =>
                                      p.localKey === part.localKey ? updatedPart : p,
                                    ),
                                  }
                                : s,
                            ),
                          })
                        }
                        onRemove={() =>
                          onChange({
                            ...value,
                            services: value.services.map((s) =>
                              s.localKey === service.localKey
                                ? {
                                    ...s,
                                    parts: s.parts.filter((p) => p.localKey !== part.localKey),
                                  }
                                : s,
                            ),
                          })
                        }
                      />
                    ))}
                  </div>
                ) : (
                  <div className="ml-4 border-l-2 border-dashed border-slate-200 pl-3.5 sm:ml-6">
                    <p className="py-1 text-xs text-slate-600">
                      Nenhuma peça vinculada. Clique em <strong>+ Peça</strong> ou pressione{" "}
                      <strong>Alt+P</strong>.
                    </p>
                  </div>
                )}

                <div className="flex justify-end border-t border-slate-100 pt-2">
                  <span className="text-xs font-medium tabular-nums text-slate-600">
                    Subtotal do serviço ({countLabel}):{" "}
                    <strong className="text-slate-900">
                      {formatCurrencyCents(serviceNet + partsNet)}
                    </strong>
                  </span>
                </div>
              </div>
            );
          })}

          {value.standaloneParts.length > 0 ? (
            <div className="space-y-2.5 rounded-lg border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Peças Avulsas (sem serviço vinculado)
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Plus className="h-3.5 w-3.5" />}
                  onClick={handleAddStandalonePart}
                  disabled={disabled}
                >
                  Peça
                </Button>
              </div>

              <PartsColumnHeader />

              <div className="space-y-2">
                {value.standaloneParts.map((part, partIdx) => (
                  <PartRowEditor
                    key={part.localKey}
                    part={part}
                    partIndex={partIdx}
                    disabled={disabled}
                    isTreeBranch={false}
                    registerInputRef={registerInputRef}
                    onChange={(updatedPart) =>
                      onChange({
                        ...value,
                        standaloneParts: value.standaloneParts.map((p) =>
                          p.localKey === part.localKey ? updatedPart : p,
                        ),
                      })
                    }
                    onRemove={() =>
                      onChange({
                        ...value,
                        standaloneParts: value.standaloneParts.filter(
                          (p) => p.localKey !== part.localKey,
                        ),
                      })
                    }
                  />
                ))}
              </div>

              <div className="flex justify-end border-t border-slate-100 pt-2">
                <span className="text-xs font-medium tabular-nums text-slate-600">
                  Subtotal peças avulsas:{" "}
                  <strong className="text-slate-900">
                    {formatCurrencyCents(standaloneTotalCents)}
                  </strong>
                </span>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
