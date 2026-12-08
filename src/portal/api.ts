import type {
  PortalErrorPayload,
  PortalServiceOrderListResponse,
  PortalServiceOrderQuery,
  PortalSessionResponse,
  ServiceOrderDetail,
  WorkshopSettings,
} from "./types";

export class PortalApiError extends Error {
  status: number;
  code: string;
  retryAfterSeconds?: number;

  constructor(
    message: string,
    options: { status: number; code?: string; retryAfterSeconds?: number },
  ) {
    super(message);
    this.name = "PortalApiError";
    this.status = options.status;
    this.code = options.code ?? "PORTAL_ERROR";
    this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function parseErrorPayload(response: Response): Promise<PortalErrorPayload | null> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return null;
  }
  try {
    return (await response.json()) as PortalErrorPayload;
  } catch {
    return null;
  }
}

function parseRetryAfterHeader(response: Response): number | undefined {
  const raw = response.headers.get("retry-after");
  if (!raw) {
    return undefined;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

async function requestJson<T>(
  url: string,
  options: RequestInit & { protectedRoute?: boolean } = {},
): Promise<T> {
  const { protectedRoute = false, headers, ...fetchOptions } = options;

  const response = await fetch(url, {
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      ...(fetchOptions.body ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    ...fetchOptions,
  });

  if (!response.ok) {
    const payload = await parseErrorPayload(response);
    const retryAfterSeconds = payload?.retryAfterSeconds ?? parseRetryAfterHeader(response);

    if (response.status === 401 && protectedRoute) {
      unauthorizedHandler?.();
      throw new PortalApiError("Sessão expirada. Faça login novamente.", {
        status: 401,
        code: payload?.code ?? "UNAUTHORIZED",
      });
    }

    const fallbackMessage =
      response.status === 401
        ? "Senha incorreta."
        : response.status === 429
          ? "Muitas tentativas de login. Aguarde alguns instantes e tente novamente."
          : response.status === 404
            ? "Registro não encontrado."
            : "Erro ao comunicar com o servidor do portal.";

    throw new PortalApiError(payload?.message || fallbackMessage, {
      status: response.status,
      code: payload?.code ?? "HTTP_ERROR",
      retryAfterSeconds,
    });
  }

  return (await response.json()) as T;
}

export function getSession(): Promise<PortalSessionResponse> {
  return requestJson<PortalSessionResponse>("/api/auth/session");
}

export function login(password: string, rememberMe: boolean): Promise<PortalSessionResponse> {
  return requestJson<PortalSessionResponse>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ password, rememberMe }),
  });
}

export function logout(): Promise<PortalSessionResponse> {
  return requestJson<PortalSessionResponse>("/api/auth/logout", {
    method: "POST",
  });
}

export function getWorkshop(signal?: AbortSignal): Promise<WorkshopSettings> {
  return requestJson<WorkshopSettings>("/api/workshop", {
    protectedRoute: true,
    signal,
  });
}

export function listPortalServiceOrders(
  query: PortalServiceOrderQuery = {},
  signal?: AbortSignal,
): Promise<PortalServiceOrderListResponse> {
  const params = new URLSearchParams();
  const trimmedSearch = query.search?.trim();
  if (trimmedSearch) {
    params.set("search", trimmedSearch);
  }
  if (query.status) {
    params.set("status", query.status);
  }
  if (query.page !== undefined) {
    params.set("page", String(query.page));
  }
  if (query.limit !== undefined) {
    params.set("limit", String(query.limit));
  }

  const queryString = params.toString();
  const url = queryString ? `/api/service-orders?${queryString}` : "/api/service-orders";

  return requestJson<PortalServiceOrderListResponse>(url, {
    protectedRoute: true,
    signal,
  });
}

export function getPortalServiceOrderDetail(
  id: number,
  signal?: AbortSignal,
): Promise<ServiceOrderDetail> {
  return requestJson<ServiceOrderDetail>(`/api/service-orders/${id}`, {
    protectedRoute: true,
    signal,
  });
}
