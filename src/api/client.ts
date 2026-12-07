import { type InvokeArgs, invoke } from "@tauri-apps/api/core";
import { AppError, type AppErrorPayload } from "../types/error";

function isErrorPayload(value: unknown): value is AppErrorPayload {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.code === "string" &&
    typeof record.message === "string" &&
    (record.field === undefined || record.field === null || typeof record.field === "string")
  );
}

export function parseAppError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }

  if (isErrorPayload(error)) {
    return new AppError({
      code: error.code,
      message: error.message,
      field: error.field ?? undefined,
    });
  }

  if (typeof error === "string") {
    try {
      const parsed: unknown = JSON.parse(error);
      if (isErrorPayload(parsed)) {
        return new AppError({
          code: parsed.code,
          message: parsed.message,
          field: parsed.field ?? undefined,
        });
      }
    } catch {
      // Not JSON; fall through to string message
    }
    return new AppError({
      code: "INTERNAL_ERROR",
      message: error || "Erro inesperado ao executar operação.",
    });
  }

  if (error instanceof Error) {
    try {
      const parsed: unknown = JSON.parse(error.message);
      if (isErrorPayload(parsed)) {
        return new AppError({
          code: parsed.code,
          message: parsed.message,
          field: parsed.field ?? undefined,
        });
      }
    } catch {
      // Not JSON; fall through to Error.message
    }
    return new AppError({
      code: "INTERNAL_ERROR",
      message: error.message || "Erro inesperado ao executar operação.",
    });
  }

  return new AppError({
    code: "INTERNAL_ERROR",
    message: "Erro inesperado ao executar operação.",
  });
}

export async function invokeCommand<T>(command: string, args?: InvokeArgs): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw parseAppError(error);
  }
}
