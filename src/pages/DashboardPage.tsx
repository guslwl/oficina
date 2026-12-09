import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Car,
  CheckCircle2,
  ClipboardList,
  Clock,
  Plus,
  RefreshCw,
  Users,
  Wrench,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { getDashboardSummary } from "../api/dashboard";
import { Badge, ServiceOrderStatusBadge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import type { DashboardSummary } from "../types/dashboard";
import { AppError } from "../types/error";
import type { NavigateHandler } from "../types/navigation";
import type { ServiceOrderListItem } from "../types/serviceOrder";
import { formatDate, formatDateTime, formatInteger, formatPlate } from "../utils/format";
import { formatCurrencyCents } from "../utils/money";

export interface DashboardPageProps {
  onNavigate: NavigateHandler;
  refreshVersion?: number;
}

interface KpiCardConfig {
  label: string;
  value: number;
  subtitle?: string;
  icon: typeof ClipboardList;
  accent: string;
  onClick: () => void;
}

const TIME_FORMATTER = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
});

function getLocalTodayIsoDate(): string {
  const now = new Date();
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isOrderOverdue(order: ServiceOrderListItem): boolean {
  if (
    !order.dueAt ||
    (order.status !== "open" && order.status !== "in_progress" && order.status !== "waiting_parts")
  ) {
    return false;
  }

  const trimmed = order.dueAt.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed < getLocalTodayIsoDate();
  }

  const dueDate = new Date(trimmed);
  if (Number.isNaN(dueDate.getTime())) {
    return false;
  }

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return dueDate.getTime() < startOfToday;
}

function KpiCardButton({ card, compact = false }: { card: KpiCardConfig; compact?: boolean }) {
  const Icon = card.icon;

  return (
    <button
      type="button"
      onClick={card.onClick}
      data-cuelume-navigate=""
      className={`group flex w-full flex-col justify-between rounded-xl border border-slate-200 bg-white text-left shadow-2xs transition hover:border-blue-300 hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer ${
        compact ? "p-3.5" : "p-4"
      }`}
    >
      <span className="flex w-full items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-600">{card.label}</span>
        <span className={`shrink-0 rounded-lg p-1.5 ${card.accent}`}>
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
      </span>

      <span className={`flex w-full items-end justify-between gap-2 ${compact ? "mt-2" : "mt-3"}`}>
        <span>
          <span className="text-2xl font-bold tabular-nums text-slate-900">
            {formatInteger(card.value)}
          </span>
          {card.subtitle ? (
            <span className="block text-xs font-normal text-slate-600">{card.subtitle}</span>
          ) : null}
        </span>
        <ArrowUpRight
          className="h-4 w-4 shrink-0 text-slate-400 transition-colors group-hover:text-blue-600"
          aria-hidden="true"
        />
      </span>
    </button>
  );
}

function DashboardSkeleton() {
  return (
    <div role="status" aria-live="polite" className="space-y-6">
      <span className="sr-only">Carregando painel...</span>

      <div className="space-y-4" aria-hidden="true">
        <div className="space-y-2">
          <div className="h-3.5 w-36 rounded bg-slate-200 motion-safe:animate-pulse" />
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[0, 1, 2, 3].map((item) => (
              <div
                key={item}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs motion-safe:animate-pulse"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="h-3.5 w-24 rounded bg-slate-200" />
                  <div className="h-7 w-7 rounded-lg bg-slate-200" />
                </div>
                <div className="mt-3 h-7 w-14 rounded bg-slate-200" />
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="h-3.5 w-28 rounded bg-slate-200 motion-safe:animate-pulse" />
          <div className="grid grid-cols-2 gap-4">
            {[0, 1].map((item) => (
              <div
                key={item}
                className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-2xs motion-safe:animate-pulse"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="h-3.5 w-28 rounded bg-slate-200" />
                  <div className="h-7 w-7 rounded-lg bg-slate-200" />
                </div>
                <div className="mt-2 h-7 w-12 rounded bg-slate-200" />
              </div>
            ))}
          </div>
        </div>
      </div>

      <div
        aria-hidden="true"
        className="rounded-xl border border-slate-200 bg-white shadow-2xs motion-safe:animate-pulse"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div className="h-4 w-48 rounded bg-slate-200" />
          <div className="h-7 w-20 rounded bg-slate-200" />
        </div>
        <div className="divide-y divide-slate-200">
          {[0, 1, 2, 3, 4].map((row) => (
            <div key={row} className="grid grid-cols-6 items-center gap-4 px-4 py-3.5">
              <div className="h-4 w-12 rounded bg-slate-200" />
              <div className="h-4 w-28 rounded bg-slate-200" />
              <div className="space-y-1.5">
                <div className="h-4 w-36 rounded bg-slate-200" />
                <div className="h-3 w-28 rounded bg-slate-100" />
              </div>
              <div className="h-5 w-20 rounded-full bg-slate-200" />
              <div className="ml-auto h-4 w-16 rounded bg-slate-200" />
              <div className="ml-auto h-4 w-20 rounded bg-slate-200" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function DashboardPage({ onNavigate, refreshVersion }: DashboardPageProps) {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);

  const loadSummary = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError(null);

    try {
      const data = await getDashboardSummary();
      if (!mountedRef.current || requestId !== requestIdRef.current) {
        return;
      }
      setSummary(data);
      setLastUpdatedAt(new Date());
    } catch (err) {
      if (!mountedRef.current || requestId !== requestIdRef.current) {
        return;
      }
      setError(
        err instanceof AppError ? err.message : "Não foi possível carregar o resumo do painel.",
      );
    } finally {
      if (mountedRef.current && requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadSummary();

    return () => {
      mountedRef.current = false;
    };
  }, [loadSummary]);

  useEffect(() => {
    if (!refreshVersion) {
      return;
    }
    void loadSummary();
  }, [refreshVersion, loadSummary]);

  const operationalCards: KpiCardConfig[] = summary
    ? [
        {
          label: "OS Abertas",
          value: summary.openCount,
          icon: ClipboardList,
          accent: "bg-blue-50 text-blue-600",
          onClick: () => onNavigate("service_orders", { statusFilter: "open" }),
        },
        {
          label: "Em Andamento",
          value: summary.inProgressCount,
          icon: Wrench,
          accent: "bg-indigo-50 text-indigo-600",
          onClick: () => onNavigate("service_orders", { statusFilter: "in_progress" }),
        },
        {
          label: "Aguardando Peças",
          value: summary.waitingPartsCount,
          icon: Clock,
          accent: "bg-amber-50 text-amber-600",
          onClick: () => onNavigate("service_orders", { statusFilter: "waiting_parts" }),
        },
        {
          label: "Concluídas",
          value: summary.completedCount,
          subtitle: "Total ativo",
          icon: CheckCircle2,
          accent: "bg-emerald-50 text-emerald-600",
          onClick: () => onNavigate("service_orders", { statusFilter: "completed" }),
        },
      ]
    : [];

  const registryCards: KpiCardConfig[] = summary
    ? [
        {
          label: "Clientes Ativos",
          value: summary.activeClientsCount,
          icon: Users,
          accent: "bg-slate-100 text-slate-700",
          onClick: () => onNavigate("clients"),
        },
        {
          label: "Veículos Ativos",
          value: summary.activeVehiclesCount,
          icon: Car,
          accent: "bg-cyan-50 text-cyan-700",
          onClick: () => onNavigate("vehicles"),
        },
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Painel</h1>
          <p className="text-sm text-slate-600">Visão geral das ordens de serviço e cadastros.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {lastUpdatedAt ? (
            <span className="text-xs text-slate-600">
              Atualizado às {TIME_FORMATTER.format(lastUpdatedAt)}
            </span>
          ) : null}
          <Button
            variant="secondary"
            size="md"
            icon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void loadSummary()}
            loading={loading}
          >
            Atualizar
          </Button>
          <Button
            variant="primary"
            size="md"
            icon={<Plus className="h-4 w-4" />}
            onClick={() => onNavigate("service_orders", { openNewOrder: true })}
          >
            Nova Ordem de Serviço
          </Button>
        </div>
      </div>

      {error ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"
          role="alert"
        >
          <div className="space-y-0.5">
            <p className="font-medium">{error}</p>
            {summary ? (
              <p className="text-xs text-red-700">
                Os dados exibidos abaixo podem estar desatualizados.
              </p>
            ) : null}
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadSummary()}
            loading={loading}
          >
            Tentar novamente
          </Button>
        </div>
      ) : null}

      {loading && !summary ? (
        <DashboardSkeleton />
      ) : summary ? (
        <div
          aria-busy={loading}
          className={`space-y-6 transition-opacity ${loading ? "opacity-60" : "opacity-100"}`}
        >
          <section aria-label="Indicadores principais" className="space-y-4">
            <div className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Fila Operacional de OS
              </h2>
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                {operationalCards.map((card) => (
                  <KpiCardButton key={card.label} card={card} />
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Base Cadastral
              </h2>
              <div className="grid grid-cols-2 gap-4">
                {registryCards.map((card) => (
                  <KpiCardButton key={card.label} card={card} compact />
                ))}
              </div>
            </div>
          </section>

          <section
            aria-labelledby="recent-orders-heading"
            className="rounded-xl border border-slate-200 bg-white shadow-2xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <div className="flex flex-wrap items-baseline gap-2">
                <h2 id="recent-orders-heading" className="text-sm font-semibold text-slate-900">
                  Ordens de Serviço Recentes
                </h2>
                <span className="text-xs text-slate-600">Últimas 5 atualizadas</span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                aria-label="Ver todas as ordens de serviço"
                onClick={() => onNavigate("service_orders")}
              >
                Ver todas
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            {summary.recentOrders.length === 0 ? (
              <div className="flex flex-col items-center px-6 py-10 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-600">
                  <ClipboardList className="h-6 w-6" aria-hidden="true" />
                </div>
                <p className="mt-3 text-sm font-medium text-slate-900">
                  Nenhuma ordem de serviço ativa registrada até o momento.
                </p>
                <p className="mt-1 max-w-md text-sm text-slate-600">
                  Crie a primeira ordem de serviço para acompanhar prazos, valores e o andamento na
                  oficina.
                </p>
                <div className="mt-4">
                  <Button
                    variant="primary"
                    size="md"
                    icon={<Plus className="h-4 w-4" />}
                    onClick={() => onNavigate("service_orders", { openNewOrder: true })}
                  >
                    Criar primeira Ordem de Serviço
                  </Button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <caption className="sr-only">Últimas 5 ordens de serviço atualizadas</caption>
                  <thead className="bg-slate-50 text-xs uppercase text-slate-600">
                    <tr>
                      <th
                        scope="col"
                        className="border-b border-slate-200 px-4 py-2.5 font-medium whitespace-nowrap"
                      >
                        OS
                      </th>
                      <th scope="col" className="border-b border-slate-200 px-4 py-2.5 font-medium">
                        Cliente
                      </th>
                      <th scope="col" className="border-b border-slate-200 px-4 py-2.5 font-medium">
                        Veículo
                      </th>
                      <th
                        scope="col"
                        className="border-b border-slate-200 px-4 py-2.5 font-medium whitespace-nowrap"
                      >
                        Status
                      </th>
                      <th
                        scope="col"
                        className="border-b border-slate-200 px-4 py-2.5 font-medium whitespace-nowrap"
                      >
                        Previsão
                      </th>
                      <th
                        scope="col"
                        className="border-b border-slate-200 px-4 py-2.5 text-right font-medium whitespace-nowrap"
                      >
                        Total
                      </th>
                      <th
                        scope="col"
                        className="border-b border-slate-200 px-4 py-2.5 font-medium whitespace-nowrap"
                      >
                        Atualização
                      </th>
                      <th
                        scope="col"
                        className="border-b border-slate-200 px-4 py-2.5 text-right font-medium whitespace-nowrap"
                      >
                        Ações
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {summary.recentOrders.map((order) => {
                      const overdue = isOrderOverdue(order);

                      return (
                        <tr key={order.id}>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                onNavigate("service_orders", { openOrderId: order.id })
                              }
                              className="cursor-pointer rounded font-semibold text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                            >
                              #{order.id}
                            </button>
                          </td>
                          <td className="px-4 py-3 text-slate-800">
                            <div
                              className="max-w-[180px] truncate font-medium"
                              title={order.clientName}
                            >
                              {order.clientName}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-slate-700">
                            <div className="whitespace-nowrap">
                              {order.vehicleBrand} {order.vehicleModel} (
                              <span className="font-mono text-xs text-slate-600">
                                {formatPlate(order.vehiclePlate)}
                              </span>
                              )
                            </div>
                            {order.description ? (
                              <div
                                className="mt-0.5 max-w-[260px] truncate text-xs text-slate-600"
                                title={order.description}
                              >
                                {order.description}
                              </div>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <ServiceOrderStatusBadge status={order.status} />
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            {order.dueAt ? (
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={
                                    overdue ? "font-medium text-red-700" : "text-slate-700"
                                  }
                                >
                                  {formatDate(order.dueAt)}
                                </span>
                                {overdue ? <Badge variant="danger">Atrasada</Badge> : null}
                              </div>
                            ) : (
                              <span className="text-slate-600">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right font-medium tabular-nums text-slate-900 whitespace-nowrap">
                            {formatCurrencyCents(order.totalCents)}
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                            {formatDateTime(order.updatedAt)}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <Button
                              variant="ghost"
                              size="sm"
                              title={`Abrir ordem de serviço #${order.id}`}
                              aria-label={`Abrir ordem de serviço #${order.id}`}
                              icon={<ArrowUpRight className="h-3.5 w-3.5" />}
                              data-cuelume-tap="navigate"
                              onClick={() =>
                                onNavigate("service_orders", { openOrderId: order.id })
                              }
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center shadow-2xs">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
            <AlertTriangle className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="mt-3 text-sm font-semibold text-slate-900">
            Não foi possível carregar o painel
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            O resumo operacional e as ordens de serviço recentes não estão disponíveis no momento.
          </p>
          <div className="mt-4">
            <Button
              variant="primary"
              size="md"
              icon={<RefreshCw className="h-4 w-4" />}
              onClick={() => void loadSummary()}
              loading={loading}
            >
              Recarregar painel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
