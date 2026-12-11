import { type ComponentPropsWithRef, useId } from "react";
import { useCapitalizationOnBlur } from "../../hooks/useCapitalizationOnBlur";

export interface InputProps extends ComponentPropsWithRef<"input"> {
  label?: string;
  error?: string;
  hint?: string;
  onApplyCapitalization?: (value: string) => void;
}

export function Input({
  label,
  error,
  hint,
  id,
  className = "",
  onApplyCapitalization,
  onChange,
  onBlur,
  "aria-describedby": ariaDescribedByProp,
  ...rest
}: InputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const errorId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;
  const { recordEdit, applyOnBlur } = useCapitalizationOnBlur(onApplyCapitalization);

  const describedByParts: string[] = [];
  if (ariaDescribedByProp) {
    describedByParts.push(ariaDescribedByProp);
  }
  if (error) {
    describedByParts.push(errorId);
  }
  if (hint) {
    describedByParts.push(hintId);
  }
  const describedBy = describedByParts.length > 0 ? describedByParts.join(" ") : undefined;

  return (
    <div className="flex flex-col gap-1">
      {label ? (
        <label htmlFor={inputId} className="text-sm font-medium text-slate-700">
          {label}
        </label>
      ) : null}
      <input
        id={inputId}
        autoComplete="off"
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
        className={`w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 transition-colors focus:outline-none focus:ring-2 focus:ring-offset-0 disabled:bg-slate-100 disabled:text-slate-500 ${
          error
            ? "border-red-500 focus:border-red-500 focus:ring-red-200"
            : "border-slate-300 focus:border-blue-500 focus:ring-blue-200"
        } ${className}`.trim()}
        onChange={
          onApplyCapitalization && onChange
            ? (event) => {
                recordEdit(event.currentTarget.value);
                onChange(event);
              }
            : onChange
        }
        onBlur={
          onApplyCapitalization
            ? (event) => {
                applyOnBlur(event.currentTarget.value);
                onBlur?.(event);
              }
            : onBlur
        }
        {...rest}
      />
      {error ? (
        <p id={errorId} className="text-xs font-medium text-red-600" role="alert">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="text-xs text-slate-500">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
