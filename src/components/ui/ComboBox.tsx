import { Check, ChevronDown, Plus, X } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

export interface ComboBoxOption {
  value: string;
  label: string;
  sublabel?: string;
  searchText?: string;
}

export interface ComboBoxInlineCreateContext {
  query: string;
  onCancel: () => void;
  onCreated: (newValue: string) => void;
}

export interface ComboBoxProps {
  id?: string;
  label?: string;
  required?: boolean;
  placeholder?: string;
  options: ComboBoxOption[];
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: string;
  disabled?: boolean;
  emptyMessage?: string;
  createLabel?: (query: string) => string;
  renderInlineCreate?: (ctx: ComboBoxInlineCreateContext) => ReactNode;
  onInlineCreateOpenChange?: (open: boolean) => void;
}

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function compactAlnum(value: string): string {
  return normalizeText(value).replace(/[^a-z0-9]/g, "");
}

function matchesOption(option: ComboBoxOption, rawQuery: string): boolean {
  const normalizedQuery = normalizeText(rawQuery);
  if (!normalizedQuery) {
    return true;
  }

  const rawHaystack = [option.label, option.sublabel ?? "", option.searchText ?? ""].join(" ");
  const normalizedHaystack = normalizeText(rawHaystack);
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);

  if (tokens.every((token) => normalizedHaystack.includes(token))) {
    return true;
  }

  const compactQuery = compactAlnum(rawQuery);
  if (compactQuery.length >= 2) {
    return compactAlnum(rawHaystack).includes(compactQuery);
  }

  return false;
}

export function ComboBox({
  id,
  label,
  required = false,
  placeholder,
  options,
  value,
  onChange,
  error,
  hint,
  disabled = false,
  emptyMessage = "Nenhum item encontrado.",
  createLabel,
  renderInlineCreate,
  onInlineCreateOpenChange,
}: ComboBoxProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const listboxId = `${inputId}-listbox`;
  const errorId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [isInlineCreating, setIsInlineCreating] = useState(false);
  const [inlineQuery, setInlineQuery] = useState("");

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  );

  const filteredOptions = useMemo(
    () => options.filter((opt) => matchesOption(opt, query)),
    [options, query],
  );

  const hasCreateAction = Boolean(renderInlineCreate);
  const totalInteractiveItems = filteredOptions.length + (hasCreateAction ? 1 : 0);

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    function handleOutsideMouseDown(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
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
    }
  }, [disabled, isOpen]);

  const describedByParts: string[] = [];
  if (error) {
    describedByParts.push(errorId);
  } else if (hint) {
    describedByParts.push(hintId);
  }
  const describedBy = describedByParts.length > 0 ? describedByParts.join(" ") : undefined;

  const activeDescendantId =
    isOpen && totalInteractiveItems > 0 && highlightedIndex >= 0
      ? highlightedIndex < filteredOptions.length
        ? `${listboxId}-opt-${highlightedIndex}`
        : `${listboxId}-create`
      : undefined;

  function openDropdown(resetQuery: boolean) {
    if (disabled || isInlineCreating) {
      return;
    }
    if (resetQuery) {
      setQuery("");
    }
    setHighlightedIndex(0);
    setIsOpen(true);
  }

  function handleSelectOption(optionValue: string) {
    onChange(optionValue);
    setQuery("");
    setIsOpen(false);
  }

  function handleStartInlineCreate() {
    setInlineQuery(query.trim());
    setIsOpen(false);
    setIsInlineCreating(true);
    onInlineCreateOpenChange?.(true);
  }

  function handleCancelInlineCreate() {
    setIsInlineCreating(false);
    onInlineCreateOpenChange?.(false);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }

  function handleInlineCreated(newValue: string) {
    onChange(newValue);
    setQuery("");
    setIsInlineCreating(false);
    onInlineCreateOpenChange?.(false);
  }

  function handleClearSelection() {
    onChange("");
    setQuery("");
    setHighlightedIndex(0);
    setIsOpen(true);
    inputRef.current?.focus();
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (disabled || isInlineCreating) {
      return;
    }

    switch (event.key) {
      case "ArrowDown": {
        event.preventDefault();
        if (!isOpen) {
          openDropdown(true);
        } else if (totalInteractiveItems > 0) {
          setHighlightedIndex((prev) => (prev + 1) % totalInteractiveItems);
        }
        break;
      }
      case "ArrowUp": {
        event.preventDefault();
        if (!isOpen) {
          setIsOpen(true);
          setQuery("");
          setHighlightedIndex(Math.max(0, totalInteractiveItems - 1));
        } else if (totalInteractiveItems > 0) {
          setHighlightedIndex((prev) => (prev - 1 + totalInteractiveItems) % totalInteractiveItems);
        }
        break;
      }
      case "Enter": {
        if (!isOpen) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (highlightedIndex >= 0 && highlightedIndex < filteredOptions.length) {
          handleSelectOption(filteredOptions[highlightedIndex].value);
        } else if (hasCreateAction && highlightedIndex === filteredOptions.length) {
          handleStartInlineCreate();
        }
        break;
      }
      case "Escape": {
        if (!isOpen) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        setIsOpen(false);
        break;
      }
      case "Tab": {
        if (isOpen) {
          setIsOpen(false);
        }
        break;
      }
      default:
        break;
    }
  }

  const trimmedQuery = query.trim();
  const createButtonText = createLabel
    ? createLabel(trimmedQuery)
    : trimmedQuery
      ? `Cadastrar "${trimmedQuery}"`
      : "Cadastrar novo";

  return (
    <div ref={containerRef} className="flex flex-col gap-1">
      {label ? (
        <label htmlFor={inputId} className="text-sm font-medium text-slate-700">
          {label}
        </label>
      ) : null}

      <div className="relative">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          autoComplete="off"
          disabled={disabled || isInlineCreating}
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeDescendantId}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          aria-required={required || undefined}
          value={isOpen ? query : (selectedOption?.label ?? "")}
          placeholder={selectedOption ? selectedOption.label : placeholder}
          onFocus={() => {
            if (!isOpen) {
              openDropdown(true);
            }
          }}
          onClick={() => {
            if (!isOpen) {
              openDropdown(true);
            }
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlightedIndex(0);
            if (!isOpen) {
              setIsOpen(true);
            }
          }}
          onKeyDown={handleInputKeyDown}
          className={`w-full rounded-lg border bg-white py-2 pl-3 pr-14 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:outline-none focus:ring-2 focus:ring-offset-0 disabled:bg-slate-100 disabled:text-slate-500 ${
            error
              ? "border-red-500 focus:border-red-500 focus:ring-red-200"
              : "border-slate-300 focus:border-blue-500 focus:ring-blue-200"
          }`.trim()}
        />

        <div className="absolute inset-y-0 right-1.5 flex items-center gap-0.5">
          {value && !disabled && !isInlineCreating ? (
            <button
              type="button"
              aria-label="Limpar seleção"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleClearSelection}
              className="rounded p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="button"
            tabIndex={-1}
            aria-label="Abrir opções"
            disabled={disabled || isInlineCreating}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (isOpen) {
                setIsOpen(false);
              } else {
                openDropdown(true);
                inputRef.current?.focus();
              }
            }}
            className="rounded p-1 text-slate-400 transition-colors hover:text-slate-600 disabled:opacity-50 cursor-pointer"
          >
            <ChevronDown
              className={`h-4 w-4 transition-transform ${isOpen ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </button>
        </div>

        {isOpen ? (
          <div
            id={listboxId}
            role="listbox"
            className="absolute left-0 right-0 top-full z-30 mt-1 max-h-60 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
          >
            {filteredOptions.length === 0 ? (
              <div className="px-3 py-2 text-xs text-slate-500">{emptyMessage}</div>
            ) : (
              filteredOptions.map((option, idx) => {
                const isSelected = option.value === value;
                const isHighlighted = idx === highlightedIndex;
                return (
                  <button
                    key={option.value}
                    id={`${listboxId}-opt-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onClick={() => handleSelectOption(option.value)}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition-colors cursor-pointer ${
                      isHighlighted
                        ? "bg-blue-50 text-blue-900"
                        : isSelected
                          ? "bg-slate-50 text-slate-900"
                          : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{option.label}</div>
                      {option.sublabel ? (
                        <div className="truncate text-xs text-slate-500">{option.sublabel}</div>
                      ) : null}
                    </div>
                    {isSelected ? (
                      <Check className="h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
                    ) : null}
                  </button>
                );
              })
            )}

            {hasCreateAction ? (
              <div
                className={filteredOptions.length > 0 ? "mt-1 border-t border-slate-100 pt-1" : ""}
              >
                <button
                  id={`${listboxId}-create`}
                  type="button"
                  role="option"
                  aria-selected={false}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setHighlightedIndex(filteredOptions.length)}
                  onClick={handleStartInlineCreate}
                  className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium transition-colors cursor-pointer ${
                    highlightedIndex === filteredOptions.length
                      ? "bg-blue-50 text-blue-700"
                      : "text-blue-600 hover:bg-blue-50/70"
                  }`}
                >
                  <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{createButtonText}</span>
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {isInlineCreating && renderInlineCreate
        ? renderInlineCreate({
            query: inlineQuery,
            onCancel: handleCancelInlineCreate,
            onCreated: handleInlineCreated,
          })
        : null}

      {error ? (
        <p id={errorId} className="text-xs font-medium text-red-600" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-xs text-slate-500">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
