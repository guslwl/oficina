import type { ChangeEvent, FocusEvent } from "react";
import { centsToInputValue, parseCurrencyToCents } from "../../utils/money";
import { Input, type InputProps } from "./Input";

export interface CurrencyInputProps extends Omit<InputProps, "type" | "value" | "inputMode"> {
  value: string;
  onValueChange?: (value: string) => void;
  bare?: boolean;
}

/**
 * BRL currency text input with decimal mobile keyboard, zero-value auto-selection on focus,
 * and automatic formatting via centsToInputValue on blur when valid.
 */
export function CurrencyInput({
  value,
  onValueChange,
  onChange,
  onFocus,
  onBlur,
  bare = false,
  label,
  error,
  hint,
  className = "",
  ...rest
}: CurrencyInputProps) {
  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    onChange?.(event);
    onValueChange?.(event.target.value);
  }

  function handleFocus(event: FocusEvent<HTMLInputElement>) {
    if (event.currentTarget.value.trim() === "0,00") {
      event.currentTarget.select();
    }
    onFocus?.(event);
  }

  function handleBlur(event: FocusEvent<HTMLInputElement>) {
    const currentValue = event.currentTarget.value;
    const parsedCents = parseCurrencyToCents(currentValue);
    if (parsedCents !== null) {
      const formatted = centsToInputValue(parsedCents);
      if (formatted !== currentValue) {
        onValueChange?.(formatted);
        if (onChange) {
          event.currentTarget.value = formatted;
          onChange({
            ...event,
            target: event.currentTarget,
            currentTarget: event.currentTarget,
          } as ChangeEvent<HTMLInputElement>);
        }
      }
    }
    onBlur?.(event);
  }

  if (bare) {
    return (
      <input
        type="text"
        autoComplete="off"
        inputMode="decimal"
        value={value}
        aria-invalid={error ? true : undefined}
        onChange={handleChange}
        onFocus={handleFocus}
        onBlur={handleBlur}
        className={`w-full rounded-md border bg-white px-2.5 py-1.5 text-xs tabular-nums text-slate-900 placeholder:text-slate-500 transition-colors focus:outline-none focus:ring-2 focus:ring-offset-0 disabled:bg-slate-100 disabled:text-slate-500 ${
          error
            ? "border-red-500 focus:border-red-500 focus:ring-red-200"
            : "border-slate-300 focus:border-blue-500 focus:ring-blue-200"
        } ${className}`.trim()}
        {...rest}
      />
    );
  }

  return (
    <Input
      type="text"
      inputMode="decimal"
      label={label}
      error={error}
      hint={hint}
      value={value}
      onChange={handleChange}
      onFocus={handleFocus}
      onBlur={handleBlur}
      className={`tabular-nums ${className}`.trim()}
      {...rest}
    />
  );
}
