import { ChevronLeft, ChevronRight, LogOut, RefreshCw, Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ServiceOrderStatusBadge } from "../../components/ui/Badge";
import { formatDate, formatDateTime, formatPlate } from "../../utils/format";
import { formatCurrencyCents } from "../../utils/money";
import { listPortalServiceOrders, PortalApiError } from "../api";
import type {
  PortalServiceOrderListResponse,
  ServiceOrderListItem,
  ServiceOrderStatus,
  WorkshopSettings,
} from "../types";

export interface OrderListViewProps {
  workshop: WorkshopSettings | null;
  onSelectOrder: (orderId: number) => void;
  onLogout: () => void;
}

const PORTAL_PAGE_LIMIT = 15;

const STATUS_FILTER_CHIPS: Array<{ value: ServiceOrderStatus | ""; label: string }> = [
  { value: "", label: "Todas" },
  { value: "open", label: "Aberta" },
  { value: "in_progress", label: "Em andamento" },
  { value: "waiting_parts", label: "Aguardando peças" },
  { value: "completed", label: "Concluída" },
  { value: "canceled", label: "Cancelada" },
];

const ACTIVE_ORDER_STATUSES = new Set<ServiceOrderStatus>(["open", "in_progress", "waiting_parts"]);

function getLocalTodayIsoDate(): string {
  const now = new Date();
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isOrderDueOverdue(order: ServiceOrderListItem): boolean {
  if (order.archivedAt !== null || !ACTIVE_ORDER_STATUSES.has(order.status) || !order.dueAt) {
    return false;
  }
  const datePart = order.dueAt.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
    return false;
  }
  return datePart < getLocalTodayIsoDate();
}

export function OrderListView({ workshop, onSelectOrder, onLogout }: OrderListViewProps) {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<ServiceOrderStatus | "">("");
  const [page, setPage] = useState(1);

  const [data, setData] = useState<PortalServiceOrderListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const requestIdRef = useRef(0);

  useEffect(() => {
    if (search === "") {
      setDebouncedSearch("");
      setPage(1);
      return;
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const fetchOrders = useCallback(async () => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;

    setLoading(true);
    setErrorMessage(null);

    try {
      const response = await listPortalServiceOrders({
        search: debouncedSearch,
        status: statusFilter,
        page,
        limit: PORTAL_PAGE_LIMIT,
      });

      if (requestId !== requestIdRef.current) {
        return;
      }

      setData(response);
      if (response.page !== page) {
        setPage(response.page);
      }
    } catch (err) {
      if (requestId !== requestIdRef.current) {
        return;
      }
      if (err instanceof PortalApiError && err.status === 401) {
        return;
      }
      setErrorMessage(
        err instanceof PortalApiError
          ? err.message
          : "Não foi possível carregar as ordens de serviço.",
      );
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [debouncedSearch, statusFilter, page]);

  useEffect(() => {
    void fetchOrders();
  }, [fetchOrders]);

  function handleSelectStatus(nextStatus: ServiceOrderStatus | "") {
    if (nextStatus === statusFilter) {
      return;
    }
    setStatusFilter(nextStatus);
    setPage(1);
  }

  function handleClearSearch() {
    setSearch("");
    setDebouncedSearch("");
    setPage(1);
  }

  function handleRefresh() {
    void fetchOrders();
  }

  const workshopTitle = workshop?.tradeName?.trim() || workshop?.legalName?.trim() || "Oficina";
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = data?.totalPages ?? 0;
  const hasFilters = search.trim().length > 0 || statusFilter !== "";

  const totalLabel = total === 1 ? "1 ordem" : `${total} ordens`;
  const pageStatusLabel = totalPages > 0 ? `Página ${page} de ${totalPages}` : "Página 1";

  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto max-w-2xl space-y-3 px-3 pt-3 pb-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="truncate text-lg font-bold text-slate-900">Ordens de Serviço</h1>
              <p className="truncate text-xs text-slate-500">{workshopTitle}</p>
            </div>

            <button
              type="button"
              onClick={onLogout}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 active:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Sair</span>
            </button>
          </div>

          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              autoComplete="off"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar placa, cliente, descrição ou #OS..."
              aria-label="Buscar ordens de serviço"
              className={`min-h-[44px] w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200 [&::-webkit-search-cancel-button]:hidden ${
                search ? "pr-11" : "pr-3.5"
              }`}
            />
            {search ? (
              <button
                type="button"
                aria-label="Limpar busca"
                onClick={handleClearSearch}
                className="absolute inset-y-0 right-0 flex min-w-[44px] items-center justify-center rounded-r-xl text-slate-500 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <fieldset
            aria-label="Filtrar por status"
            className="portal-no-scrollbar m-0 flex items-center gap-1.5 overflow-x-auto border-0 p-0 pb-0.5"
          >
            {STATUS_FILTER_CHIPS.map((chip) => {
              const selected = statusFilter === chip.value;
              return (
                <button
                  key={chip.label}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => handleSelectStatus(chip.value)}
                  className={`min-h-[40px] shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer ${
                    selected
                      ? "border-blue-600 bg-blue-600 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </fieldset>

          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span className="tabular-nums">{loading && !data ? "Carregando..." : totalLabel}</span>
            <span className="tabular-nums">{pageStatusLabel}</span>
          </div>
        </div>
      </header>

      <main
        aria-busy={loading || undefined}
        className="mx-auto max-w-2xl space-y-2.5 px-3 pt-3 pb-28"
      >
        {errorMessage && items.length > 0 ? (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700"
          >
            {errorMessage}
          </div>
        ) : null}

        {loading && items.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Carregando ordens de serviço...
          </div>
        ) : errorMessage && items.length === 0 ? (
          <div
            role="alert"
            className="space-y-3 rounded-2xl border border-red-200 bg-white p-6 text-center"
          >
            <p className="text-sm font-medium text-red-700">{errorMessage}</p>
            <button
              type="button"
              onClick={handleRefresh}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
            >
              Tentar novamente
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6 text-center">
            <p className="text-sm text-slate-600">
              {hasFilters
                ? "Nenhuma ordem de serviço encontrada para os filtros aplicados."
                : "Nenhuma ordem de serviço cadastrada até o momento."}
            </p>
            {hasFilters ? (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setDebouncedSearch("");
                  setStatusFilter("");
                  setPage(1);
                }}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                Limpar filtros
              </button>
            ) : null}
          </div>
        ) : (
          <div className={`space-y-2.5 transition-opacity ${loading ? "opacity-65" : ""}`}>
            {items.map((order) => {
              const overdue = isOrderDueOverdue(order);

              return (
                <button
                  key={order.id}
                  type="button"
                  onClick={() => onSelectOrder(order.id)}
                  className="block w-full rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-2xs transition-colors hover:border-blue-300 hover:bg-slate-50/70 active:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-bold text-blue-700">#{order.id}</span>
                      <ServiceOrderStatusBadge status={order.status} />
                    </div>
                    <span className="text-base font-bold tabular-nums text-slate-900">
                      {formatCurrencyCents(order.totalCents)}
                    </span>
                  </div>

                  <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-sm font-semibold text-slate-900">
                      {order.vehicleBrand} {order.vehicleModel}
                    </span>
                    <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-700">
                      {formatPlate(order.vehiclePlate)}
                    </span>
                  </div>

                  <p className="mt-1 text-xs font-medium text-slate-700">{order.clientName}</p>

                  <p className="mt-1.5 line-clamp-2 text-xs text-slate-600">{order.description}</p>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                    <span>Atualizada: {formatDateTime(order.updatedAt)}</span>
                    {order.dueAt ? (
                      <span className={overdue ? "font-semibold text-red-700" : ""}>
                        Previsão: {formatDate(order.dueAt)}
                        {overdue ? " (vencida)" : ""}
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </main>

      <nav
        aria-label="Paginação e atualização"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 backdrop-blur pb-[env(safe-area-inset-bottom)]"
      >
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-3 py-2">
          <button
            type="button"
            disabled={loading || page <= 1 || !data?.hasPrevPage}
            onClick={() => setPage((prev) => Math.max(1, prev - 1))}
            className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 active:bg-slate-100 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            <span>Anterior</span>
          </button>

          <span className="text-center text-xs font-semibold tabular-nums text-slate-700">
            {pageStatusLabel}
          </span>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loading || !data?.hasNextPage}
              onClick={() => setPage((prev) => prev + 1)}
              className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 active:bg-slate-100 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              <span>Próxima</span>
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              aria-label="Atualizar"
              disabled={loading}
              onClick={handleRefresh}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 active:bg-blue-800 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw
                className={`h-4 w-4 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span className="sr-only sm:not-sr-only sm:ml-1.5">Atualizar</span>
            </button>
          </div>
        </div>
      </nav>
    </div>
  );
}
