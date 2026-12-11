import { ArrowLeft, Car, MessageCircle, Phone, Share2, User } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PartWarrantyNotice } from "../../components/serviceOrders/PartWarrantyNotice";
import { groupOrderItems } from "../../components/serviceOrders/serviceOrderDraft";
import { ServiceOrderStatusBadge } from "../../components/ui/Badge";
import {
  formatCpfCnpj,
  formatDate,
  formatDateTime,
  formatInteger,
  formatPhone,
  formatPlate,
} from "../../utils/format";
import { computeLineNetCents, formatCurrencyCents } from "../../utils/money";
import { formatServiceLocation } from "../../utils/serviceOrderItemDetails";
import { getPortalServiceOrderDetail, PortalApiError } from "../api";
import { buildClientWhatsAppUrl, buildTelUrl } from "../shareSummary";
import type { ServiceOrderDetail, WorkshopSettings } from "../types";
import { ShareSheet } from "./ShareSheet";

export interface OrderDetailViewProps {
  orderId: number;
  workshop: WorkshopSettings | null;
  onBack: () => void;
}

export function OrderDetailView({ orderId, workshop, onBack }: OrderDetailViewProps) {
  const [detail, setDetail] = useState<ServiceOrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);

  const requestIdRef = useRef(0);

  const fetchDetail = useCallback(async () => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;

    setLoading(true);
    setErrorMessage(null);

    try {
      const response = await getPortalServiceOrderDetail(orderId);
      if (requestId !== requestIdRef.current) {
        return;
      }
      setDetail(response);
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
          : "Não foi possível carregar os detalhes da Ordem de Serviço.",
      );
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [orderId]);

  useEffect(() => {
    void fetchDetail();
  }, [fetchDetail]);

  if (loading && !detail) {
    return (
      <div className="min-h-dvh bg-slate-50 text-slate-900">
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-3 py-2.5">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Voltar</span>
            </button>
            <span className="text-sm font-bold text-slate-900">OS #{orderId}</span>
            <span className="w-20" />
          </div>
        </header>
        <div className="mx-auto max-w-2xl px-3 py-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Carregando detalhes da OS #{orderId}...
          </div>
        </div>
      </div>
    );
  }

  if (errorMessage || !detail) {
    return (
      <div className="min-h-dvh bg-slate-50 text-slate-900">
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-3 py-2.5">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Voltar</span>
            </button>
            <span className="text-sm font-bold text-slate-900">OS #{orderId}</span>
            <span className="w-20" />
          </div>
        </header>
        <div className="mx-auto max-w-2xl px-3 py-6">
          <div
            role="alert"
            className="space-y-3 rounded-2xl border border-red-200 bg-white p-6 text-center"
          >
            <p className="text-sm font-medium text-red-700">
              {errorMessage ?? "Ordem de serviço não encontrada."}
            </p>
            <div className="flex justify-center gap-2">
              <button
                type="button"
                onClick={() => void fetchDetail()}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 cursor-pointer"
              >
                Tentar novamente
              </button>
              <button
                type="button"
                onClick={onBack}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                Voltar
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const { order, vehicle, client, items, totals } = detail;
  const { serviceGroups, standaloneParts } = groupOrderItems(items);
  const formattedPhone = formatPhone(client.phone);
  const formattedDocument = formatCpfCnpj(client.document);
  const telUrl = buildTelUrl(client.phone);
  const whatsappUrl = buildClientWhatsAppUrl(client.phone);

  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-3 py-2.5">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 active:bg-slate-100 cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Voltar</span>
          </button>

          <div className="flex min-w-0 items-center gap-2">
            <h1 className="truncate text-base font-bold text-slate-900">OS #{order.id}</h1>
            <ServiceOrderStatusBadge status={order.status} />
          </div>

          <button
            type="button"
            onClick={() => setShareOpen(true)}
            aria-label="Compartilhar OS"
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-sm font-semibold text-white hover:bg-blue-700 active:bg-blue-800 cursor-pointer"
          >
            <Share2 className="h-4 w-4" aria-hidden="true" />
            <span>Compartilhar</span>
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-3 px-3 pt-3 pb-28">
        {order.status === "canceled" ? (
          <div
            role="note"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-center text-xs font-bold uppercase tracking-wider text-red-800"
          >
            Ordem de Serviço Cancelada
          </div>
        ) : null}

        {/* Vehicle Card */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
            <Car className="h-4 w-4 text-blue-600" aria-hidden="true" />
            <h2>Veículo</h2>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <p className="text-base font-bold text-slate-900">
              {vehicle.brand} {vehicle.model}
            </p>
            <span className="rounded-md border border-slate-300 bg-slate-50 px-2 py-0.5 font-mono text-xs font-bold text-slate-800">
              {formatPlate(vehicle.plate)}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
            {vehicle.year ? <span>Ano: {vehicle.year}</span> : null}
            {vehicle.color ? <span>Cor: {vehicle.color}</span> : null}
            {vehicle.mileage !== null && vehicle.mileage !== undefined ? (
              <span>Km: {formatInteger(vehicle.mileage)}</span>
            ) : null}
          </div>
        </section>

        {/* Client Card */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
            <User className="h-4 w-4 text-blue-600" aria-hidden="true" />
            <h2>Cliente</h2>
          </div>
          <p className="mt-2 text-base font-bold text-slate-900">{client.name}</p>
          <div className="mt-1 space-y-0.5 text-xs text-slate-600">
            {formattedPhone ? <p>Telefone: {formattedPhone}</p> : null}
            {formattedDocument ? <p>CPF/CNPJ: {formattedDocument}</p> : null}
            {client.email?.trim() ? (
              <p className="break-words">E-mail: {client.email.trim()}</p>
            ) : null}
          </div>

          {telUrl || whatsappUrl ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {telUrl ? (
                <a
                  href={telUrl}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-sm font-semibold text-slate-800 hover:bg-slate-100"
                >
                  <Phone className="h-4 w-4 text-blue-600" aria-hidden="true" />
                  <span>Ligar</span>
                </a>
              ) : null}
              {whatsappUrl ? (
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 text-sm font-semibold text-emerald-800 hover:bg-emerald-100"
                >
                  <MessageCircle className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <span>WhatsApp</span>
                </a>
              ) : null}
            </div>
          ) : null}
        </section>

        {/* Dates Card */}
        <section className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-4 text-xs shadow-2xs">
          <div>
            <p className="font-semibold uppercase tracking-wide text-slate-500">Abertura</p>
            <p className="mt-0.5 font-medium text-slate-800">{formatDateTime(order.openedAt)}</p>
          </div>
          <div>
            <p className="font-semibold uppercase tracking-wide text-slate-500">Atualização</p>
            <p className="mt-0.5 font-medium text-slate-800">{formatDateTime(order.updatedAt)}</p>
          </div>
          {order.dueAt ? (
            <div>
              <p className="font-semibold uppercase tracking-wide text-slate-500">Previsão</p>
              <p className="mt-0.5 font-medium text-slate-800">{formatDate(order.dueAt)}</p>
            </div>
          ) : null}
          {order.completedAt ? (
            <div>
              <p className="font-semibold uppercase tracking-wide text-slate-500">Conclusão</p>
              <p className="mt-0.5 font-medium text-slate-800">
                {formatDateTime(order.completedAt)}
              </p>
            </div>
          ) : null}
        </section>

        {/* Request & Diagnosis */}
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Solicitação
            </h2>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">
              {order.description}
            </p>
          </div>

          {order.diagnosis?.trim() ? (
            <div className="border-t border-slate-100 pt-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Diagnóstico
              </h2>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">
                {order.diagnosis}
              </p>
            </div>
          ) : null}
        </section>

        {/* Services & Parts */}
        <section className="space-y-2.5">
          <h2 className="px-1 text-xs font-bold uppercase tracking-wider text-slate-500">
            Serviços e Peças
          </h2>

          {items.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-5 text-center text-sm text-slate-500">
              Nenhum item registrado nesta Ordem de Serviço.
            </div>
          ) : (
            <>
              {serviceGroups.map(({ service, parts }, idx) => {
                const serviceNet = computeLineNetCents(service);
                const location = formatServiceLocation(service);
                const groupTotal =
                  serviceNet + parts.reduce((sum, part) => sum + computeLineNetCents(part), 0);

                return (
                  <div
                    key={service.id}
                    className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs"
                  >
                    <div className="flex items-start justify-between gap-3 bg-slate-50/80 px-4 py-3">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900">
                          {idx + 1}. {service.description}
                        </p>
                        {location ? <p className="text-xs text-slate-600">{location}</p> : null}
                        <p className="mt-0.5 text-xs text-slate-500">
                          Mão de obra
                          {service.quantity > 1
                            ? ` • ${formatInteger(service.quantity)} × ${formatCurrencyCents(service.unitPriceCents)}`
                            : ""}
                          {service.discountCents > 0
                            ? ` • Desc: -${formatCurrencyCents(service.discountCents)}`
                            : ""}
                        </p>
                      </div>
                      <span className="shrink-0 text-sm font-bold tabular-nums text-slate-900">
                        {formatCurrencyCents(serviceNet)}
                      </span>
                    </div>

                    {parts.length > 0 ? (
                      <div className="divide-y divide-slate-100 border-t border-slate-200">
                        {parts.map((part) => (
                          <div
                            key={part.id}
                            className="flex items-start justify-between gap-3 px-4 py-2.5 text-xs"
                          >
                            <div className="flex min-w-0 items-start gap-1.5">
                              <span aria-hidden="true" className="shrink-0 text-slate-400">
                                ↳
                              </span>
                              <div className="min-w-0">
                                <p className="font-medium text-slate-800">{part.description}</p>
                                <p className="mt-0.5 text-slate-500 tabular-nums">
                                  {formatInteger(part.quantity)} ×{" "}
                                  {formatCurrencyCents(part.unitPriceCents)}
                                  {part.discountCents > 0
                                    ? ` • Desc: -${formatCurrencyCents(part.discountCents)}`
                                    : ""}
                                </p>
                                <PartWarrantyNotice part={part} />
                              </div>
                            </div>
                            <span className="shrink-0 font-semibold tabular-nums text-slate-900">
                              {formatCurrencyCents(computeLineNetCents(part))}
                            </span>
                          </div>
                        ))}
                        <div className="flex items-center justify-between bg-slate-50/50 px-4 py-2 text-xs">
                          <span className="font-medium text-slate-500">
                            Total do serviço + peças
                          </span>
                          <span className="font-bold tabular-nums text-slate-900">
                            {formatCurrencyCents(groupTotal)}
                          </span>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {standaloneParts.length > 0 ? (
                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
                  <div className="border-b border-slate-200 bg-slate-50/80 px-4 py-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                      Peças avulsas
                    </h3>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {standaloneParts.map((part) => (
                      <div
                        key={part.id}
                        className="flex items-start justify-between gap-3 px-4 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-slate-800">{part.description}</p>
                          <p className="mt-0.5 text-slate-500 tabular-nums">
                            {formatInteger(part.quantity)} ×{" "}
                            {formatCurrencyCents(part.unitPriceCents)}
                            {part.discountCents > 0
                              ? ` • Desc: -${formatCurrencyCents(part.discountCents)}`
                              : ""}
                          </p>
                          <PartWarrantyNotice part={part} />
                        </div>
                        <span className="shrink-0 font-semibold tabular-nums text-slate-900">
                          {formatCurrencyCents(computeLineNetCents(part))}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </>
          )}
        </section>

        {/* Financial Summary */}
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Resumo Financeiro
          </h2>
          <dl className="mt-2.5 space-y-1.5 text-sm">
            <div className="flex items-center justify-between text-slate-600">
              <dt>Serviços (Mão de obra)</dt>
              <dd className="font-medium tabular-nums">
                {formatCurrencyCents(totals.servicesTotalCents)}
              </dd>
            </div>
            <div className="flex items-center justify-between text-slate-600">
              <dt>Peças</dt>
              <dd className="font-medium tabular-nums">
                {formatCurrencyCents(totals.partsTotalCents)}
              </dd>
            </div>
            {totals.itemsDiscountCents > 0 ? (
              <div className="flex items-center justify-between text-emerald-700">
                <dt>Descontos nos itens</dt>
                <dd className="font-medium tabular-nums">
                  - {formatCurrencyCents(totals.itemsDiscountCents)}
                </dd>
              </div>
            ) : null}
            {totals.orderDiscountCents > 0 ? (
              <div className="flex items-center justify-between text-emerald-700">
                <dt>Desconto da OS</dt>
                <dd className="font-medium tabular-nums">
                  - {formatCurrencyCents(totals.orderDiscountCents)}
                </dd>
              </div>
            ) : null}
            <div className="flex items-center justify-between border-t border-slate-200 pt-2 text-base font-bold text-slate-900">
              <dt>Total Geral</dt>
              <dd className="tabular-nums">{formatCurrencyCents(totals.totalCents)}</dd>
            </div>
          </dl>
        </section>

        {/* Observations */}
        {order.footerNotes?.trim() ? (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Observações
            </h2>
            <p className="mt-1.5 whitespace-pre-wrap break-words text-sm text-slate-700">
              {order.footerNotes.trim()}
            </p>
          </section>
        ) : null}
      </main>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white/95 backdrop-blur pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto flex max-w-2xl items-center gap-2 px-3 py-2">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50 active:bg-slate-100 cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Voltar</span>
          </button>

          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 active:bg-blue-800 cursor-pointer"
          >
            <Share2 className="h-4 w-4" aria-hidden="true" />
            <span>Compartilhar</span>
          </button>
        </div>
      </div>

      <ShareSheet
        open={shareOpen}
        detail={detail}
        workshop={workshop}
        onClose={() => setShareOpen(false)}
      />
    </div>
  );
}
