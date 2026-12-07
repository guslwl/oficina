import type { ServiceOrderDetail } from "../../types/serviceOrder";
import type { WorkshopSettings } from "../../types/settings";
import { formatDate, formatDateTime, formatPlate } from "../../utils/format";
import { computeLineNetCents, formatCurrencyCents } from "../../utils/money";
import { groupOrderItems } from "../serviceOrders/serviceOrderDraft";
import { STATUS_LABELS } from "../ui/Badge";

export interface ServiceOrderPrintViewProps {
  detail: ServiceOrderDetail;
  workshop: WorkshopSettings;
}

const DEFAULT_LEGAL_NAME = "Oficina Mecânica (Razão Social não configurada)";

export function ServiceOrderPrintView({ detail, workshop }: ServiceOrderPrintViewProps) {
  const { order, vehicle, client, items, totals } = detail;
  const legalName = workshop.legalName.trim() || DEFAULT_LEGAL_NAME;
  const { serviceGroups, standaloneParts } = groupOrderItems(items);

  return (
    <article className="print-sheet rounded-lg border border-slate-300 bg-white p-6 text-slate-900 shadow-xs">
      {/* 1. Workshop Header */}
      <header className="flex flex-col justify-between gap-4 border-b-2 border-slate-800 pb-4 sm:flex-row sm:items-start">
        <div className="space-y-1">
          <h1 className="text-xl font-bold tracking-tight text-slate-900">{legalName}</h1>
          {workshop.tradeName?.trim() ? (
            <p className="text-sm font-medium text-slate-700">{workshop.tradeName.trim()}</p>
          ) : null}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
            {workshop.cnpj.trim() ? <span>CNPJ: {workshop.cnpj.trim()}</span> : null}
            {workshop.phone.trim() ? <span>Tel: {workshop.phone.trim()}</span> : null}
            {workshop.email?.trim() ? <span>E-mail: {workshop.email.trim()}</span> : null}
          </div>
          {workshop.address.trim() ? (
            <p className="text-xs text-slate-600">{workshop.address.trim()}</p>
          ) : null}
        </div>

        {/* 2. OS Metadata */}
        <div className="shrink-0 rounded-md border border-slate-300 bg-slate-50 px-4 py-2.5 text-left sm:text-right">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Ordem de Serviço
          </p>
          <p className="text-lg font-bold text-slate-900">OS #{order.id}</p>
          <p className="mt-1 text-xs font-medium text-slate-700">
            Status: <span className="font-semibold">{STATUS_LABELS[order.status]}</span>
          </p>
          <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-600">
            <p>Abertura: {formatDateTime(order.openedAt)}</p>
            {order.dueAt ? <p>Previsão: {formatDate(order.dueAt)}</p> : null}
            {order.completedAt ? <p>Conclusão: {formatDateTime(order.completedAt)}</p> : null}
          </div>
        </div>
      </header>

      {/* 3. Client & Vehicle Block */}
      <section className="mt-4 grid grid-cols-1 gap-4 rounded-md border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-2">
        <div className="space-y-1">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Cliente</h2>
          <p className="text-sm font-semibold text-slate-900">{client.name}</p>
          <div className="space-y-0.5 text-xs text-slate-600">
            {client.phone ? <p>Telefone: {client.phone}</p> : null}
            {client.document ? <p>CPF/CNPJ: {client.document}</p> : null}
            {client.email ? <p>E-mail: {client.email}</p> : null}
          </div>
        </div>

        <div className="space-y-1">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Veículo</h2>
          <p className="text-sm font-semibold text-slate-900">
            {vehicle.brand} {vehicle.model} —{" "}
            <span className="font-mono">{formatPlate(vehicle.plate)}</span>
          </p>
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600">
            {vehicle.year ? <span>Ano: {vehicle.year}</span> : null}
            {vehicle.color ? <span>Cor: {vehicle.color}</span> : null}
            {vehicle.mileage !== null && vehicle.mileage !== undefined ? (
              <span>Km: {vehicle.mileage.toLocaleString("pt-BR")}</span>
            ) : null}
          </div>
        </div>
      </section>

      {/* 4. Description & Diagnosis */}
      <section className="mt-4 space-y-2.5 text-xs">
        <div className="rounded-md border border-slate-200 p-3">
          <h2 className="font-semibold uppercase tracking-wider text-slate-500">
            Descrição / Solicitação
          </h2>
          <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{order.description}</p>
        </div>

        {order.diagnosis ? (
          <div className="rounded-md border border-slate-200 p-3">
            <h2 className="font-semibold uppercase tracking-wider text-slate-500">Diagnóstico</h2>
            <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{order.diagnosis}</p>
          </div>
        ) : null}
      </section>

      {/* 5. Items Table */}
      <section className="mt-4">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">
          Serviços e Peças
        </h2>
        <div className="overflow-x-auto rounded-md border border-slate-200">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-slate-100 text-slate-700">
              <tr>
                <th className="border-b border-slate-200 px-3 py-2 font-semibold">Tipo</th>
                <th className="border-b border-slate-200 px-3 py-2 font-semibold">Descrição</th>
                <th className="border-b border-slate-200 px-3 py-2 text-right font-semibold">
                  Qtd
                </th>
                <th className="border-b border-slate-200 px-3 py-2 text-right font-semibold">
                  Valor Unit.
                </th>
                <th className="border-b border-slate-200 px-3 py-2 text-right font-semibold">
                  Desconto
                </th>
                <th className="border-b border-slate-200 px-3 py-2 text-right font-semibold">
                  Subtotal Líquido
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-center text-slate-500">
                    Nenhum item registrado nesta Ordem de Serviço.
                  </td>
                </tr>
              ) : (
                <>
                  {serviceGroups.map(({ service, parts }, idx) => (
                    <PrintServiceGroupRows
                      key={service.id}
                      index={idx + 1}
                      service={service}
                      parts={parts}
                    />
                  ))}
                  {standaloneParts.length > 0 ? (
                    <>
                      {serviceGroups.length > 0 ? (
                        <tr className="bg-slate-50/40">
                          <td
                            colSpan={6}
                            className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500"
                          >
                            Peças avulsas
                          </td>
                        </tr>
                      ) : null}
                      {standaloneParts.map((part) => (
                        <tr key={part.id}>
                          <td className="px-3 py-2 font-medium text-slate-700">Peça</td>
                          <td className="px-3 py-2 text-slate-900">
                            <span>{part.description}</span>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{part.quantity}</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {formatCurrencyCents(part.unitPriceCents)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-slate-600">
                            {formatCurrencyCents(part.discountCents)}
                          </td>
                          <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-900">
                            {formatCurrencyCents(computeLineNetCents(part))}
                          </td>
                        </tr>
                      ))}
                    </>
                  ) : null}
                </>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* 6. Financial Summary */}
      <section className="mt-4 flex justify-end">
        <dl className="w-full max-w-xs space-y-1.5 rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs">
          <div className="flex items-center justify-between text-slate-600">
            <dt>Bruto dos itens</dt>
            <dd className="tabular-nums font-medium">
              {formatCurrencyCents(totals.grossItemsCents)}
            </dd>
          </div>
          <div className="flex items-center justify-between text-slate-600">
            <dt>Descontos nos itens</dt>
            <dd className="tabular-nums font-medium">
              - {formatCurrencyCents(totals.itemsDiscountCents)}
            </dd>
          </div>
          <div className="flex items-center justify-between text-slate-700">
            <dt>Subtotal dos itens</dt>
            <dd className="tabular-nums font-medium">
              {formatCurrencyCents(totals.itemsSubtotalCents)}
            </dd>
          </div>
          <div className="flex items-center justify-between text-slate-600">
            <dt>Desconto da OS</dt>
            <dd className="tabular-nums font-medium">
              - {formatCurrencyCents(order.discountCents)}
            </dd>
          </div>
          <div className="flex items-center justify-between border-t border-slate-300 pt-2 text-sm font-bold text-slate-900">
            <dt>Total Geral</dt>
            <dd className="tabular-nums">{formatCurrencyCents(totals.totalCents)}</dd>
          </div>
        </dl>
      </section>

      {/* 7. Footer Notes */}
      <footer className="mt-5 border-t border-slate-200 pt-3">
        {order.footerNotes?.trim() ? (
          <div className="mb-4 rounded-md border border-slate-200 bg-slate-50/50 p-3">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Observações
            </h2>
            <p className="mt-1 whitespace-pre-wrap text-xs text-slate-700">{order.footerNotes}</p>
          </div>
        ) : null}
        <div className="mt-6 grid grid-cols-2 gap-8 pt-4 text-center text-[11px] text-slate-500">
          <div className="border-t border-slate-300 pt-1">Assinatura do Responsável</div>
          <div className="border-t border-slate-300 pt-1">Assinatura do Cliente</div>
        </div>
      </footer>
    </article>
  );
}

interface PrintServiceGroupRowsProps {
  index: number;
  service: ServiceOrderDetail["items"][number];
  parts: ServiceOrderDetail["items"];
}

function PrintServiceGroupRows({ index, service, parts }: PrintServiceGroupRowsProps) {
  return (
    <>
      <tr className="bg-slate-50/70">
        <td className="px-3 py-2 font-medium text-slate-700">Serviço</td>
        <td className="px-3 py-2 text-slate-900">
          <span className="mr-1.5 font-mono text-slate-500">{index}.</span>
          <span className="font-semibold text-slate-900">{service.description}</span>
        </td>
        <td className="px-3 py-2 text-right tabular-nums">{service.quantity}</td>
        <td className="px-3 py-2 text-right tabular-nums">
          {formatCurrencyCents(service.unitPriceCents)}
        </td>
        <td className="px-3 py-2 text-right tabular-nums text-slate-600">
          {formatCurrencyCents(service.discountCents)}
        </td>
        <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-900">
          {formatCurrencyCents(computeLineNetCents(service))}
        </td>
      </tr>
      {parts.map((part) => (
        <tr key={part.id}>
          <td className="px-3 py-2 font-medium text-slate-600">Peça</td>
          <td className="px-3 py-2 text-slate-700">
            <span className="inline-flex items-center gap-1.5 pl-4">
              <span aria-hidden="true" className="text-slate-400">
                ↳
              </span>
              <span>{part.description}</span>
            </span>
          </td>
          <td className="px-3 py-2 text-right tabular-nums">{part.quantity}</td>
          <td className="px-3 py-2 text-right tabular-nums">
            {formatCurrencyCents(part.unitPriceCents)}
          </td>
          <td className="px-3 py-2 text-right tabular-nums text-slate-600">
            {formatCurrencyCents(part.discountCents)}
          </td>
          <td className="px-3 py-2 text-right font-medium tabular-nums text-slate-900">
            {formatCurrencyCents(computeLineNetCents(part))}
          </td>
        </tr>
      ))}
    </>
  );
}
