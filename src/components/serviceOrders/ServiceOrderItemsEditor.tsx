import { Plus, PlusSquare, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatCurrencyCents } from "../../utils/money";
import { Button } from "../ui/Button";
import {
  computeDraftPartNetCents,
  computeDraftServiceNetCents,
  createEmptyPartRow,
  createEmptyServiceGroup,
  type DraftItemsState,
  type DraftPartRow,
} from "./serviceOrderDraft";

export interface ServiceOrderItemsEditorProps {
  value: DraftItemsState;
  onChange: (next: DraftItemsState) => void;
  active: boolean;
  disabled?: boolean;
}

interface PartRowEditorProps {
  part: DraftPartRow;
  disabled: boolean;
  isTreeBranch: boolean;
  registerInputRef: (key: string, el: HTMLInputElement | null) => void;
  onChange: (updated: DraftPartRow) => void;
  onRemove: () => void;
}

function PartRowEditor({
  part,
  disabled,
  isTreeBranch,
  registerInputRef,
  onChange,
  onRemove,
}: PartRowEditorProps) {
  const lineNetCents = computeDraftPartNetCents(part);
  const branchClass = isTreeBranch
    ? "relative before:pointer-events-none before:absolute before:-left-3.5 before:top-1/2 before:h-0.5 before:w-3.5 before:bg-slate-200"
    : "";

  return (
    <div
      className={`${branchClass} grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2 sm:grid-cols-12 sm:items-center`.trim()}
    >
      <div className="sm:col-span-5">
        <label
          htmlFor={`part-desc-${part.localKey}`}
          className="mb-1 block text-xs font-medium text-slate-600 sm:sr-only"
        >
          Peça
        </label>
        <input
          id={`part-desc-${part.localKey}`}
          ref={(el) => registerInputRef(part.localKey, el)}
          type="text"
          value={part.description}
          disabled={disabled}
          onChange={(e) => onChange({ ...part, description: e.target.value })}
          placeholder="Nome da peça..."
          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500"
        />
      </div>

      <div className="grid grid-cols-3 gap-2 sm:contents">
        <div className="sm:col-span-1">
          <label
            htmlFor={`part-qty-${part.localKey}`}
            className="mb-1 block text-xs font-medium text-slate-600 sm:sr-only"
          >
            Qtd
          </label>
          <input
            id={`part-qty-${part.localKey}`}
            type="number"
            min={1}
            value={part.quantity}
            disabled={disabled}
            onChange={(e) => onChange({ ...part, quantity: e.target.value })}
            className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs tabular-nums text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500"
          />
        </div>

        <div className="sm:col-span-2">
          <label
            htmlFor={`part-unit-${part.localKey}`}
            className="mb-1 block text-xs font-medium text-slate-600 sm:sr-only"
          >
            Unit. (R$)
          </label>
          <input
            id={`part-unit-${part.localKey}`}
            type="text"
            value={part.unitPrice}
            disabled={disabled}
            onChange={(e) => onChange({ ...part, unitPrice: e.target.value })}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500"
          />
        </div>

        <div className="sm:col-span-2">
          <label
            htmlFor={`part-disc-${part.localKey}`}
            className="mb-1 block text-xs font-medium text-slate-600 sm:sr-only"
          >
            Desc. (R$)
          </label>
          <input
            id={`part-disc-${part.localKey}`}
            type="text"
            value={part.discount}
            disabled={disabled}
            onChange={(e) => onChange({ ...part, discount: e.target.value })}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500"
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 sm:col-span-2 sm:justify-end">
        <span className="text-xs font-semibold tabular-nums text-slate-800">
          {formatCurrencyCents(lineNetCents)}
        </span>
        <button
          type="button"
          aria-label="Remover peça"
          title="Remover peça"
          disabled={disabled}
          onClick={onRemove}
          className="rounded-md p-1 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 disabled:opacity-50 cursor-pointer"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function ServiceOrderItemsEditor({
  value,
  onChange,
  active,
  disabled = false,
}: ServiceOrderItemsEditorProps) {
  const inputRefs = useRef<Map<string, HTMLInputElement | null>>(new Map());
  const [pendingFocusKey, setPendingFocusKey] = useState<string | null>(null);
  const [activeServiceKey, setActiveServiceKey] = useState<string | null>(
    value.services[0]?.localKey ?? null,
  );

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
    if (!active || disabled) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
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
  }, [active, disabled, handleAddService, handleAddPartToService, handleAddStandalonePart]);

  const isEmpty = value.services.length === 0 && value.standaloneParts.length === 0;
  const standaloneTotalCents = value.standaloneParts.reduce(
    (sum, part) => sum + computeDraftPartNetCents(part),
    0,
  );

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-800">Serviços e Peças</h3>
          <p className="text-xs text-slate-500">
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

      {isEmpty ? (
        <div className="space-y-2 rounded-lg border border-dashed border-slate-300 bg-white p-5 text-center">
          <p className="text-xs text-slate-500">Nenhum serviço ou peça adicionado.</p>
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

            return (
              <div
                key={service.localKey}
                onFocusCapture={() => setActiveServiceKey(service.localKey)}
                className="space-y-2.5 rounded-lg border border-slate-200 bg-white p-3"
              >
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-end">
                  <div className="flex items-end gap-2 sm:col-span-6">
                    <span className="flex h-9 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-xs font-bold text-slate-700">
                      {idx + 1}.
                    </span>
                    <div className="min-w-0 flex-1">
                      <label
                        htmlFor={`svc-desc-${service.localKey}`}
                        className="mb-1 block text-xs font-medium text-slate-600"
                      >
                        Serviço
                      </label>
                      <input
                        id={`svc-desc-${service.localKey}`}
                        ref={(el) => registerInputRef(service.localKey, el)}
                        type="text"
                        value={service.description}
                        disabled={disabled}
                        onChange={(e) => {
                          const description = e.target.value;
                          onChange({
                            ...value,
                            services: value.services.map((s) =>
                              s.localKey === service.localKey ? { ...s, description } : s,
                            ),
                          });
                        }}
                        placeholder="Ex.: Troca de óleo e filtros"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:contents">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor={`svc-labor-${service.localKey}`}
                        className="mb-1 block text-xs font-medium text-slate-600"
                      >
                        Mão de obra (R$)
                      </label>
                      <input
                        id={`svc-labor-${service.localKey}`}
                        type="text"
                        value={service.laborPrice}
                        disabled={disabled}
                        onChange={(e) => {
                          const laborPrice = e.target.value;
                          onChange({
                            ...value,
                            services: value.services.map((s) =>
                              s.localKey === service.localKey ? { ...s, laborPrice } : s,
                            ),
                          });
                        }}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm tabular-nums text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label
                        htmlFor={`svc-disc-${service.localKey}`}
                        className="mb-1 block text-xs font-medium text-slate-600"
                      >
                        Desc. (R$)
                      </label>
                      <input
                        id={`svc-disc-${service.localKey}`}
                        type="text"
                        value={service.discount}
                        disabled={disabled}
                        onChange={(e) => {
                          const discount = e.target.value;
                          onChange({
                            ...value,
                            services: value.services.map((s) =>
                              s.localKey === service.localKey ? { ...s, discount } : s,
                            ),
                          });
                        }}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm tabular-nums text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-1 sm:col-span-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<PlusSquare className="h-3.5 w-3.5 text-blue-600" />}
                      onClick={() => handleAddPartToService(service.localKey)}
                      disabled={disabled}
                      title="Adicionar peça a este serviço (Alt+P)"
                      aria-label={`Adicionar peça ao serviço ${idx + 1}`}
                      className="border-blue-200 text-blue-700 hover:bg-blue-50"
                    >
                      Peça
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Remover serviço ${idx + 1}`}
                      title="Remover serviço"
                      disabled={disabled}
                      onClick={() =>
                        onChange({
                          ...value,
                          services: value.services.filter((s) => s.localKey !== service.localKey),
                        })
                      }
                      className="text-slate-400 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                {service.parts.length > 0 ? (
                  <div className="ml-5 space-y-2 border-l-2 border-slate-200 pl-3.5 sm:ml-7">
                    <div className="hidden gap-2 px-2 text-xs font-medium text-slate-500 sm:grid sm:grid-cols-12">
                      <span className="sm:col-span-5">Peça</span>
                      <span className="sm:col-span-1">Qtd</span>
                      <span className="sm:col-span-2">Unit. (R$)</span>
                      <span className="sm:col-span-2">Desc. (R$)</span>
                      <span className="text-right sm:col-span-2">Líquido</span>
                    </div>

                    {service.parts.map((part) => (
                      <PartRowEditor
                        key={part.localKey}
                        part={part}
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
                  <div className="ml-5 border-l-2 border-dashed border-slate-200 pl-3.5 sm:ml-7">
                    <p className="py-1 text-xs text-slate-400">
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

              <div className="hidden gap-2 px-2 text-xs font-medium text-slate-500 sm:grid sm:grid-cols-12">
                <span className="sm:col-span-5">Peça</span>
                <span className="sm:col-span-1">Qtd</span>
                <span className="sm:col-span-2">Unit. (R$)</span>
                <span className="sm:col-span-2">Desc. (R$)</span>
                <span className="text-right sm:col-span-2">Líquido</span>
              </div>

              <div className="space-y-2">
                {value.standaloneParts.map((part) => (
                  <PartRowEditor
                    key={part.localKey}
                    part={part}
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
