import { useRef } from "react";
import { capitalizeFieldWords } from "../utils/capitalizeFieldWords";

export function useCapitalizationOnBlur(onApply?: (value: string) => void) {
  const lastEditedValue = useRef<string | null>(null);

  function recordEdit(value: string) {
    lastEditedValue.current = value;
  }

  function applyOnBlur(value: string) {
    const wasEdited = lastEditedValue.current === value;
    lastEditedValue.current = null;
    if (!onApply || !wasEdited) {
      return;
    }

    const formatted = capitalizeFieldWords(value);
    if (formatted !== value) {
      onApply(formatted);
    }
  }

  return { recordEdit, applyOnBlur };
}
