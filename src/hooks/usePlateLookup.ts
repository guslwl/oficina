import { useCallback, useEffect, useRef, useState } from "react";
import { lookupVehicleByPlate } from "../api/vehicles";
import { useToast } from "../components/ui/Toast";
import { AppError } from "../types/error";
import type { IntegrationBalance, PlateLookupFoundResult } from "../types/vehicle";
import { normalizePlate } from "../utils/format";

export interface PlateAutoFillFields {
  brand: string;
  model: string;
  year: string;
  color: string;
}

export const EMPTY_AUTO_FILL_FIELDS: PlateAutoFillFields = {
  brand: "",
  model: "",
  year: "",
  color: "",
};

export type PlateAutoFillFieldName = keyof PlateAutoFillFields;

export interface MergeAutoFillResult {
  nextValues: PlateAutoFillFields;
  nextAutoFilled: PlateAutoFillFields;
  updatedFields: PlateAutoFillFieldName[];
}

export function mergeAutoFilledVehicleFields(
  current: PlateAutoFillFields,
  lastAutoFilled: PlateAutoFillFields,
  incoming: PlateLookupFoundResult,
): MergeAutoFillResult {
  const incomingValues: PlateAutoFillFields = {
    brand: incoming.brand?.trim() ?? "",
    model: incoming.model?.trim() ?? "",
    year: incoming.year !== null && incoming.year !== undefined ? String(incoming.year) : "",
    color: incoming.color?.trim() ?? "",
  };

  const nextValues: PlateAutoFillFields = { ...current };
  const nextAutoFilled: PlateAutoFillFields = { ...lastAutoFilled };
  const updatedFields: PlateAutoFillFieldName[] = [];

  for (const field of ["brand", "model", "year", "color"] as const) {
    const currentValue = current[field];
    const previousAuto = lastAutoFilled[field];
    const nextValue = incomingValues[field];
    const wasAutoFilled = previousAuto !== "" && currentValue === previousAuto;
    const isEmpty = currentValue.trim() === "";

    if ((isEmpty && nextValue !== "") || wasAutoFilled) {
      nextValues[field] = nextValue;
      nextAutoFilled[field] = nextValue;
      if (nextValue !== currentValue) {
        updatedFields.push(field);
      }
    } else if (!isEmpty && !wasAutoFilled) {
      nextAutoFilled[field] = "";
    }
  }

  return { nextValues, nextAutoFilled, updatedFields };
}

export type PlateLookupStatus =
  | "idle"
  | "loading"
  | "found"
  | "not_found"
  | "not_configured"
  | "error";

export interface UsePlateLookupOptions {
  plate: string;
  enabled: boolean;
  debounceMs?: number;
  onFound: (vehicle: PlateLookupFoundResult) => void;
}

export interface UsePlateLookupReturn {
  status: PlateLookupStatus;
  message: string | null;
  cached: boolean;
  triggerImmediate: () => void;
  retry: () => void;
  reset: () => void;
}

export function usePlateLookup({
  plate,
  enabled,
  debounceMs = 450,
  onFound,
}: UsePlateLookupOptions): UsePlateLookupReturn {
  const { showToast } = useToast();
  const [status, setStatus] = useState<PlateLookupStatus>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [cached, setCached] = useState(false);

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const lastAttemptedPlateRef = useRef<string | null>(null);
  const onFoundRef = useRef(onFound);
  onFoundRef.current = onFound;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  const notifyLowBalance = useCallback((balance?: IntegrationBalance | null) => {
    if (!balance?.isLowBalance) {
      return;
    }
    if (balance.balanceCents <= 0) {
      showToastRef.current({
        variant: "warning",
        durationMs: 7000,
        message: `Saldo da integração zerado (${balance.balanceFormatted}). Recarregue créditos para continuar consultando placas.`,
      });
      return;
    }
    showToastRef.current({
      variant: "warning",
      durationMs: 7000,
      message: `Saldo baixo na integração (${balance.balanceFormatted}). Recarregue créditos para evitar interrupções.`,
    });
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
    };
  }, [clearTimer]);

  const runLookup = useCallback(
    async (normalizedPlate: string) => {
      if (lastAttemptedPlateRef.current === normalizedPlate) {
        return;
      }

      clearTimer();
      lastAttemptedPlateRef.current = normalizedPlate;
      const requestId = ++requestIdRef.current;

      setStatus("loading");
      setMessage("Consultando placa...");
      setCached(false);

      try {
        const result = await lookupVehicleByPlate(normalizedPlate);
        if (!mountedRef.current || requestId !== requestIdRef.current) {
          return;
        }

        if (!result) {
          setStatus("idle");
          setMessage(null);
          setCached(false);
          return;
        }

        if (result.status === "found") {
          onFoundRef.current(result);
          setStatus("found");
          setCached(result.cached);
          setMessage(
            result.cached
              ? "Dados preenchidos pelo cache local."
              : "Dados preenchidos via integração.",
          );
          notifyLowBalance(result.balance);
          return;
        }

        if (result.status === "not_found") {
          setStatus("not_found");
          setCached(result.cached);
          setMessage("Placa não encontrada na base. Preencha os dados manualmente.");
          notifyLowBalance(result.balance);
          return;
        }

        setStatus("not_configured");
        setCached(false);
        setMessage(
          "Chave da integração não configurada. Preencha manualmente ou configure nas Configurações.",
        );
      } catch (err) {
        if (!mountedRef.current || requestId !== requestIdRef.current) {
          return;
        }
        const errorMessage =
          err instanceof AppError
            ? err.message
            : "Não foi possível consultar a placa na integração.";
        setStatus("error");
        setCached(false);
        setMessage(errorMessage);
        if (err instanceof AppError && err.code === "INSUFFICIENT_BALANCE") {
          showToastRef.current({
            variant: "error",
            durationMs: 7000,
            message: errorMessage,
          });
        }
      }
    },
    [clearTimer, notifyLowBalance],
  );

  useEffect(() => {
    clearTimer();

    if (!enabled) {
      requestIdRef.current += 1;
      return;
    }

    const normalized = normalizePlate(plate);
    if (!normalized) {
      requestIdRef.current += 1;
      lastAttemptedPlateRef.current = null;
      setStatus("idle");
      setMessage(null);
      setCached(false);
      return;
    }

    if (normalized === lastAttemptedPlateRef.current) {
      return;
    }

    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void runLookup(normalized);
    }, debounceMs);

    return () => {
      clearTimer();
    };
  }, [plate, enabled, debounceMs, clearTimer, runLookup]);

  const triggerImmediate = useCallback(() => {
    if (!enabled) {
      return;
    }
    const normalized = normalizePlate(plate);
    if (!normalized || normalized === lastAttemptedPlateRef.current) {
      return;
    }
    void runLookup(normalized);
  }, [enabled, plate, runLookup]);

  const retry = useCallback(() => {
    if (!enabled) {
      return;
    }
    const normalized = normalizePlate(plate);
    if (!normalized) {
      return;
    }
    lastAttemptedPlateRef.current = null;
    void runLookup(normalized);
  }, [enabled, plate, runLookup]);

  const reset = useCallback(() => {
    clearTimer();
    requestIdRef.current += 1;
    lastAttemptedPlateRef.current = null;
    setStatus("idle");
    setMessage(null);
    setCached(false);
  }, [clearTimer]);

  return {
    status,
    message,
    cached,
    triggerImmediate,
    retry,
    reset,
  };
}
