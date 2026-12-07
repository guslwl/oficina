import {
  ArrowRight,
  Car,
  CheckCircle2,
  ClipboardList,
  Clock,
  RefreshCw,
  Users,
  Wrench,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { getDashboardSummary } from "../api/dashboard";
import type { AppScreen } from "../components/layout/Sidebar";
import { ServiceOrderStatusBadge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import type { DashboardSummary } from "../types/dashboard";
import { AppError } from "../types/error";
import { formatDateTime, formatPlate } from "../utils/format";
import { formatCurrencyCents } from "../utils/money";

export interface DashboardPageProps {
  onNavigate: (screen: AppScreen) => void;
}

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getDashboardSummary();
      setSummary(data);
    } catch (err) {
      setError(
        err instanceof AppError ? err.message : "Não foi possível carregar o resumo do painel.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const kpiCards = summary
    ? [
        {
          label: "OS Abertas",
          value: summary.openCount,
          icon: ClipboardList,
          accent: "bg-blue-50 text-blue-600",
        },
        {
          label: "Em Andamento",
          value: summary.inProgressCount,
          icon: Wrench,
          accent: "bg-amber-50 text-amber-600",
        },
        {
          label: "Aguardando Peças",
          value: summary.waitingPartsCount,
          icon: Clock,
          accent: "bg-slate-100 text-slate-700",
        },
        {
          label: "Concluídas",
          value: summary.completedCount,
          icon: CheckCircle2,
          accent: "bg-emerald-50 text-emerald-600",
        },
        {
          label: "Clientes Ativos",
          value: summary.activeClientsCount,
          icon: Users,
          accent: "bg-indigo-50 text-indigo-600",
        },
        {
          label: "Veículos Ativos",
          value: summary.activeVehiclesCount,
          icon: Car,
          accent: "bg-cyan-50 text-cyan-600",
        },
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Painel</h1>
          <p className="text-sm text-slate-500">Visão geral das ordens de serviço e cadastros.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw className="h-4 w-4" />}
            onClick={() => void loadSummary()}
            loading={loading}
          >
            Atualizar
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon={<ClipboardList className="h-4 w-4" />}
            onClick={() => onNavigate("service_orders")}
          >
            Ordens de Serviço
          </Button>
        </div>
      </div>

      {error ? (
        <div
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
          role="alert"
        >
          {error}
        </div>
      ) : null}

      {loading && !summary ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Carregando painel...
        </div>
      ) : summary ? (
        <>
          <section
            aria-label="Indicadores principais"
            className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
          >
            {kpiCards.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.label}
                  className="rounded-xl border border-slate-200 bg-white p-4 shadow-2xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-500">{card.label}</span>
                    <div className={`rounded-lg p-1.5 ${card.accent}`}>
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </div>
                  </div>
                  <p className="mt-2 text-2xl font-bold tabular-nums text-slate-900">
                    {card.value}
                  </p>
                </div>
              );
            })}
          </section>

          <section className="rounded-xl border border-slate-200 bg-white shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <h2 className="text-sm font-semibold text-slate-900">Ordens de Serviço Recentes</h2>
              <Button variant="ghost" size="sm" onClick={() => onNavigate("service_orders")}>
                Ver todas
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            {summary.recentOrders.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Nenhuma ordem de serviço ativa registrada até o momento.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                    <tr>
                      <th className="border-b border-slate-200 px-4 py-2.5 font-medium">OS</th>
                      <th className="border-b border-slate-200 px-4 py-2.5 font-medium">Cliente</th>
                      <th className="border-b border-slate-200 px-4 py-2.5 font-medium">Veículo</th>
                      <th className="border-b border-slate-200 px-4 py-2.5 font-medium">Status</th>
                      <th className="border-b border-slate-200 px-4 py-2.5 text-right font-medium">
                        Total
                      </th>
                      <th className="border-b border-slate-200 px-4 py-2.5 font-medium">
                        Atualização
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {summary.recentOrders.map((order) => (
                      <tr key={order.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 font-semibold text-slate-900">#{order.id}</td>
                        <td className="px-4 py-3 text-slate-700">{order.clientName}</td>
                        <td className="px-4 py-3 text-slate-600">
                          {order.vehicleBrand} {order.vehicleModel} (
                          <span className="font-mono">{formatPlate(order.vehiclePlate)}</span>)
                        </td>
                        <td className="px-4 py-3">
                          <ServiceOrderStatusBadge status={order.status} />
                        </td>
                        <td className="px-4 py-3 text-right font-medium tabular-nums text-slate-900">
                          {formatCurrencyCents(order.totalCents)}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-500">
                          {formatDateTime(order.updatedAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
