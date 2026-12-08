export type AppErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "CONFLICT"
  | "DATABASE_ERROR"
  | "INSUFFICIENT_BALANCE"
  | "INTERNAL_ERROR"
  | string;

export interface AppErrorPayload {
  code: AppErrorCode;
  message: string;
  field?: string;
}

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly field?: string;

  constructor(payload: AppErrorPayload) {
    super(payload.message);
    this.name = "AppError";
    this.code = payload.code;
    this.field = payload.field;
  }
}
