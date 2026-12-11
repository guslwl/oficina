import { History } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { searchServiceHistory } from "../../api/serviceOrders";
import { useCapitalizationOnBlur } from "../../hooks/useCapitalizationOnBlur";
import type {
  ServiceHistorySuggestion,
  ServiceHistoryVehicleMatch,
} from "../../types/serviceOrder";
import { formatDate } from "../../utils/format";
import { formatCurrencyCents } from "../../utils/money";

export interface ServiceDescriptionAutocompleteProps {
  id: string;
  inputRef: (el: HTMLInputElement | null) => void;
  value: string;
  disabled: boolean;
  vehicleId?: number | null;
  excludeOrderId?: number | null;
  onChange: (description: string) => void;
  onSelectSuggestion: (suggestion: ServiceHistorySuggestion) => void;
}

const SEARCH_DEBOUNCE_MS = 180;
const MAX_VISIBLE_PARTS = 3;

function getVehicleMatchBadge(
  match: ServiceHistoryVehicleMatch,
): { label: string; className: string } | null {
  switch (match) {
    case "same_vehicle":
      return {
        label: "Mesmo veículo",
        className: "border-emerald-200 bg-emerald-50 text-emerald-700",
      };
    case "same_model":
      return {
        label: "Mesmo modelo",
        className: "border-blue-200 bg-blue-50 text-blue-700",
      };
    case "same_brand":
      return {
        label: "Mesma marca",
        className: "border-slate-200 bg-slate-100 text-slate-700",
      };
    case "none":
      return null;
  }
}

function formatPartsSummary(suggestion: ServiceHistorySuggestion): string {
  if (suggestion.parts.length === 0) {
    return "Sem peças";
  }
  const countLabel = suggestion.parts.length === 1 ? "1 peça" : `${suggestion.parts.length} peças`;
  const preview = suggestion.parts
    .slice(0, MAX_VISIBLE_PARTS)
    .map((part) => `${part.description} (${part.quantity}x)`)
    .join(", ");
  const extraCount = suggestion.parts.length - MAX_VISIBLE_PARTS;
  const suffix = extraCount > 0 ? ` +${extraCount}` : "";
  return `${countLabel}: ${preview}${suffix}`;
}

export function ServiceDescriptionAutocomplete({
  id,
  inputRef,
  value,
  disabled,
  vehicleId = null,
  excludeOrderId = null,
  onChange,
  onSelectSuggestion,
}: ServiceDescriptionAutocompleteProps) {
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Map<number, HTMLButtonElement | null>>(new Map());
  const isFocusedRef = useRef(false);
  const hasUserTypedRef = useRef(false);
  const suppressQueryRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);

  const [suggestions, setSuggestions] = useState<ServiceHistorySuggestion[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const { recordEdit, applyOnBlur } = useCapitalizationOnBlur((description) => {
    suppressQueryRef.current = description;
    onChange(description);
  });

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    function handleOutsideMouseDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
        setHighlightedIndex(-1);
      }
    }

    document.addEventListener("mousedown", handleOutsideMouseDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideMouseDown);
    };
  }, [isOpen]);

  useEffect(() => {
    if (disabled && isOpen) {
      setIsOpen(false);
      setHighlightedIndex(-1);
    }
  }, [disabled, isOpen]);

  useEffect(() => {
    if (!isOpen || highlightedIndex < 0) {
      return;
    }
    const optionEl = optionRefs.current.get(highlightedIndex);
    optionEl?.scrollIntoView?.({ block: "nearest" });
  }, [isOpen, highlightedIndex]);

  useEffect(() => {
    if (!hasUserTypedRef.current || suppressQueryRef.current === value) {
      return;
    }

    const trimmed = value.trim();
    if (disabled || trimmed.length < 2) {
      requestIdRef.current += 1;
      setSuggestions([]);
      setIsOpen(false);
      setHighlightedIndex(-1);
      return;
    }

    let cancelled = false;
    const currentRequestId = requestIdRef.current + 1;
    requestIdRef.current = currentRequestId;

    const timer = setTimeout(() => {
      void searchServiceHistory({
        query: trimmed,
        vehicleId,
        excludeOrderId,
        limit: 8,
      })
        .then((results) => {
          if (cancelled || currentRequestId !== requestIdRef.current) {
            return;
          }
          const safeResults = Array.isArray(results) ? results : [];
          setSuggestions(safeResults);
          setHighlightedIndex(-1);
          setIsOpen(isFocusedRef.current && safeResults.length > 0);
        })
        .catch(() => {
          if (cancelled || currentRequestId !== requestIdRef.current) {
            return;
          }
          setSuggestions([]);
          setIsOpen(false);
          setHighlightedIndex(-1);
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [value, disabled, vehicleId, excludeOrderId]);

  function closeDropdown() {
    setIsOpen(false);
    setHighlightedIndex(-1);
  }

  function handleSelect(suggestion: ServiceHistorySuggestion) {
    suppressQueryRef.current = suggestion.description;
    hasUserTypedRef.current = false;
    closeDropdown();
    onSelectSuggestion(suggestion);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case "ArrowDown": {
        if (isOpen && suggestions.length > 0) {
          event.preventDefault();
          setHighlightedIndex((prev) => (prev < suggestions.length - 1 ? prev + 1 : 0));
        } else if (!isOpen && hasUserTypedRef.current && suggestions.length > 0) {
          event.preventDefault();
          setIsOpen(true);
          setHighlightedIndex(0);
        }
        break;
      }
      case "ArrowUp": {
        if (isOpen && suggestions.length > 0) {
          event.preventDefault();
          setHighlightedIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
        }
        break;
      }
      case "Enter": {
        event.preventDefault();
        if (isOpen && highlightedIndex >= 0 && highlightedIndex < suggestions.length) {
          event.stopPropagation();
          handleSelect(suggestions[highlightedIndex]);
        }
        break;
      }
      case "Escape": {
        if (isOpen) {
          event.preventDefault();
          event.stopPropagation();
          closeDropdown();
        }
        break;
      }
      case "Tab": {
        if (isOpen) {
          closeDropdown();
        }
        break;
      }
      default:
        break;
    }
  }

  const activeDescendantId =
    isOpen && highlightedIndex >= 0 && highlightedIndex < suggestions.length
      ? `${listboxId}-opt-${highlightedIndex}`
      : undefined;

  return (
    <div ref={containerRef} className="relative">
      <input
        id={id}
        ref={inputRef}
        type="text"
        role="combobox"
        autoComplete="off"
        spellCheck
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-activedescendant={activeDescendantId}
        value={value}
        disabled={disabled}
        onFocus={() => {
          isFocusedRef.current = true;
          if (hasUserTypedRef.current && value.trim().length >= 2 && suggestions.length > 0) {
            setIsOpen(true);
          }
        }}
        onBlur={(event) => {
          isFocusedRef.current = false;
          closeDropdown();
          applyOnBlur(event.currentTarget.value);
        }}
        onChange={(e) => {
          hasUserTypedRef.current = true;
          suppressQueryRef.current = null;
          recordEdit(e.currentTarget.value);
          onChange(e.currentTarget.value);
        }}
        onKeyDown={handleKeyDown}
        placeholder="Ex.: Troca de óleo e filtros"
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500"
      />
      {isOpen && suggestions.length > 0 ? (
        <div
          id={listboxId}
          role="listbox"
          aria-label="Histórico de serviços"
          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-72 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
        >
          <div className="flex items-center gap-1.5 border-b border-slate-100 px-3 py-1.5 text-[11px] font-medium text-slate-500">
            <History className="h-3 w-3 shrink-0 text-slate-400" aria-hidden="true" />
            <span>Histórico de serviços — clique para importar peças e valores</span>
          </div>

          {suggestions.map((suggestion, idx) => {
            const isHighlighted = idx === highlightedIndex;
            const matchBadge = getVehicleMatchBadge(suggestion.vehicleMatch);
            const partsTotalCents = suggestion.parts.reduce(
              (sum, part) => sum + part.quantity * part.unitPriceCents,
              0,
            );
            const packageTotalCents = suggestion.laborPriceCents + partsTotalCents;
            const vehicleSummary = [
              suggestion.vehicleBrand,
              suggestion.vehicleModel,
              suggestion.vehicleYear ? String(suggestion.vehicleYear) : null,
            ]
              .filter(Boolean)
              .join(" ");

            return (
              <button
                key={`${suggestion.serviceItemId}-${suggestion.serviceOrderId}`}
                ref={(el) => {
                  if (el) {
                    optionRefs.current.set(idx, el);
                  } else {
                    optionRefs.current.delete(idx);
                  }
                }}
                id={`${listboxId}-opt-${idx}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={isHighlighted}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setHighlightedIndex(idx)}
                onClick={() => handleSelect(suggestion)}
                className={`flex w-full flex-col gap-1 border-b border-slate-100 px-3 py-2 text-left transition-colors last:border-b-0 cursor-pointer ${
                  isHighlighted ? "bg-blue-50" : "hover:bg-slate-50"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="truncate text-sm font-medium text-slate-900">
                      {suggestion.description}
                    </span>
                    {matchBadge ? (
                      <span
                        className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${matchBadge.className}`}
                      >
                        {matchBadge.label}
                      </span>
                    ) : null}
                    {suggestion.usageCount > 1 ? (
                      <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        Usado {suggestion.usageCount}×
                      </span>
                    ) : null}
                  </div>
                  <span className="shrink-0 text-xs font-semibold tabular-nums text-slate-900">
                    {formatCurrencyCents(packageTotalCents)}
                  </span>
                </div>

                <div className="text-[11px] text-slate-500">
                  OS #{suggestion.serviceOrderId} · {formatDate(suggestion.openedAt)} ·{" "}
                  {vehicleSummary}
                </div>

                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600">
                  <span className="tabular-nums">
                    Mão de obra:{" "}
                    <strong className="font-medium text-slate-800">
                      {formatCurrencyCents(suggestion.laborPriceCents)}
                    </strong>
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span className="truncate">{formatPartsSummary(suggestion)}</span>
                </div>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
