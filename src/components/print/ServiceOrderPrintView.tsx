import type { ServiceOrderDetail, ServiceOrderItem } from "../../types/serviceOrder";
import type { WorkshopSettings } from "../../types/settings";
import {
  formatCpfCnpj,
  formatDate,
  formatDateTime,
  formatPhone,
  formatPlate,
} from "../../utils/format";
import { computeLineNetCents, formatCurrencyCents } from "../../utils/money";
import { groupOrderItems } from "../serviceOrders/serviceOrderDraft";
import { STATUS_LABELS } from "../ui/Badge";

export interface ServiceOrderPrintViewProps {
  detail: ServiceOrderDetail;
  workshop: WorkshopSettings;
  headingLevel?: "h1" | "h2";
}

const DEFAULT_WORKSHOP_NAME = "Oficina Mecânica";

export function ServiceOrderPrintView({
  detail,
  workshop,
  headingLevel = "h1",
}: ServiceOrderPrintViewProps) {
  const { order, vehicle, client, items, totals } = detail;

  const trimmedLegalName = workshop.legalName.trim();
  const trimmedTradeName = workshop.tradeName?.trim() ?? "";
  const primaryWorkshopName = trimmedTradeName || trimmedLegalName || DEFAULT_WORKSHOP_NAME;
  const secondaryLegalName =
    trimmedTradeName && trimmedLegalName && trimmedTradeName !== trimmedLegalName
      ? trimmedLegalName
      : null;

  const formattedWorkshopCnpj = formatCpfCnpj(workshop.cnpj);
  const formattedWorkshopPhone = formatPhone(workshop.phone);
  const workshopEmail = workshop.email?.trim() ?? "";
  const workshopAddress = workshop.address.trim();

  const formattedClientPhone = formatPhone(client.phone);
  const formattedClientDocument = formatCpfCnpj(client.document);
  const clientEmail = client.email?.trim() ?? "";

  const HeadingTag = headingLevel;
  const SectionHeadingTag = headingLevel === "h1" ? "h2" : "h3";
  const { serviceGroups, standaloneParts } = groupOrderItems(items);

  return (
    <article className="print-sheet rounded-lg border border-slate-300 bg-white p-6 text-slate-900 shadow-xs print:text-black">
      {order.status === "canceled" ? (
        <div
          role="note"
          className="print-avoid-break print-exact mb-4 border-2 border-slate-900 bg-slate-100 px-4 py-2 text-center text-xs font-bold uppercase tracking-wider text-slate-950 print:border-black print:bg-slate-200 print:text-black"
        >
          DOCUMENTO CANCELADO — SEM VALOR OPERACIONAL
        </div>
      ) : null}

      {/* 1. Workshop Header */}
      <header className="print-avoid-break flex flex-col justify-between gap-4 border-b-2 border-slate-800 pb-4 sm:flex-row sm:items-start print:flex-row print:items-start print:border-black">
        <div className="min-w-0 space-y-1">
          <HeadingTag className="break-words text-xl font-bold tracking-tight text-slate-900 print:text-black">
            {primaryWorkshopName}
          </HeadingTag>
          {secondaryLegalName ? (
            <p className="break-words text-sm font-medium text-slate-700 print:text-slate-800">
              {secondaryLegalName}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 print:text-slate-800">
            {formattedWorkshopCnpj ? <span>CNPJ: {formattedWorkshopCnpj}</span> : null}
            {formattedWorkshopPhone ? <span>Tel: {formattedWorkshopPhone}</span> : null}
            {workshopEmail ? <span>E-mail: {workshopEmail}</span> : null}
          </div>
          {workshopAddress ? (
            <p className="break-words text-xs text-slate-600 print:text-slate-800">
              {workshopAddress}
            </p>
          ) : null}
        </div>

        {/* 2. OS Metadata */}
        <div className="print-exact shrink-0 rounded-md border border-slate-300 bg-slate-50 px-4 py-2.5 text-left sm:text-right print:border-slate-500 print:bg-slate-50 print:text-right">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-600 print:text-slate-800">
            Ordem de Serviço
          </p>
          <p className="text-lg font-bold text-slate-900 print:text-black">OS #{order.id}</p>
          <p className="mt-1 text-xs font-medium text-slate-700 print:text-slate-800">
            Status: <span className="font-semibold">{STATUS_LABELS[order.status]}</span>
          </p>
          <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-600 print:text-slate-800">
            <p>Abertura: {formatDateTime(order.openedAt)}</p>
            {order.dueAt ? <p>Previsão: {formatDate(order.dueAt)}</p> : null}
            {order.completedAt ? <p>Conclusão: {formatDateTime(order.completedAt)}</p> : null}
          </div>
        </div>
      </header>

      {/* 3. Client & Vehicle Block */}
      <section className="print-avoid-break print-exact mt-4 grid grid-cols-1 gap-4 rounded-md border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-2 print:grid-cols-2 print:border-slate-500 print:bg-slate-50">
        <div className="min-w-0 space-y-1">
          <SectionHeadingTag className="text-xs font-semibold uppercase tracking-wider text-slate-600 print:text-slate-800">
            Cliente
          </SectionHeadingTag>
          <p className="break-words text-sm font-semibold text-slate-900 print:text-black">
            {client.name}
          </p>
          <div className="space-y-0.5 text-xs text-slate-600 print:text-slate-800">
            {formattedClientPhone ? <p>Telefone: {formattedClientPhone}</p> : null}
            {formattedClientDocument ? <p>CPF/CNPJ: {formattedClientDocument}</p> : null}
            {clientEmail ? <p className="break-words">E-mail: {clientEmail}</p> : null}
          </div>
        </div>

        <div className="min-w-0 space-y-1">
          <SectionHeadingTag className="text-xs font-semibold uppercase tracking-wider text-slate-600 print:text-slate-800">
            Veículo
          </SectionHeadingTag>
          <p className="break-words text-sm font-semibold text-slate-900 print:text-black">
            {vehicle.brand} {vehicle.model} —{" "}
            <span className="font-mono">{formatPlate(vehicle.plate)}</span>
          </p>
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600 print:text-slate-800">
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
        <div className="print-avoid-break rounded-md border border-slate-200 p-3 print:border-slate-500">
          <SectionHeadingTag className="font-semibold uppercase tracking-wider text-slate-600 print:text-slate-800">
            Descrição / Solicitação
          </SectionHeadingTag>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800 print:text-black">
            {order.description}
          </p>
        </div>

        {order.diagnosis ? (
          <div className="print-avoid-break rounded-md border border-slate-200 p-3 print:border-slate-500">
            <SectionHeadingTag className="font-semibold uppercase tracking-wider text-slate-600 print:text-slate-800">
              Diagnóstico
            </SectionHeadingTag>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800 print:text-black">
              {order.diagnosis}
            </p>
          </div>
        ) : null}
      </section>

      {/* 5. Items Table */}
      <section className="mt-4">
        <SectionHeadingTag className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-600 print:text-slate-800">
          Serviços e Peças
        </SectionHeadingTag>
        <div className="overflow-x-auto rounded-md border border-slate-200 print:overflow-visible print:border-slate-500">
          <table className="w-full border-collapse text-left text-xs">
            <caption className="sr-only">Serviços e peças da Ordem de Serviço #{order.id}</caption>
            <colgroup>
              <col className="w-[10%]" />
              <col className="w-[40%]" />
              <col className="w-[8%]" />
              <col className="w-[14%]" />
              <col className="w-[13%]" />
              <col className="w-[15%]" />
            </colgroup>
            <thead className="print-exact bg-slate-100 text-slate-800 print:bg-slate-200 print:text-black">
              <tr className="print-avoid-break">
                <th
                  scope="col"
                  className="whitespace-nowrap border-b border-slate-300 px-3 py-2 font-semibold print:border-slate-800"
                >
                  Tipo
                </th>
                <th
                  scope="col"
                  className="border-b border-slate-300 px-3 py-2 font-semibold print:border-slate-800"
                >
                  Descrição
                </th>
                <th
                  scope="col"
                  className="whitespace-nowrap border-b border-slate-300 px-3 py-2 text-right font-semibold print:border-slate-800"
                >
                  Qtd
                </th>
                <th
                  scope="col"
                  className="whitespace-nowrap border-b border-slate-300 px-3 py-2 text-right font-semibold print:border-slate-800"
                >
                  Valor Unit.
                </th>
                <th
                  scope="col"
                  className="whitespace-nowrap border-b border-slate-300 px-3 py-2 text-right font-semibold print:border-slate-800"
                >
                  Desconto
                </th>
                <th
                  scope="col"
                  className="whitespace-nowrap border-b border-slate-300 px-3 py-2 text-right font-semibold print:border-slate-800"
                >
                  Subtotal Líquido
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 print:divide-slate-400">
              {items.length === 0 ? (
                <tr className="print-avoid-break">
                  <td
                    colSpan={6}
                    className="px-3 py-4 text-center text-slate-500 print:text-slate-800"
                  >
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
                        <tr className="print-avoid-break print-exact bg-slate-50/40 print:bg-slate-100">
                          <td
                            colSpan={6}
                            className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600 print:text-slate-800"
                          >
                            Peças avulsas
                          </td>
                        </tr>
                      ) : null}
                      {standaloneParts.map((part) => (
                        <tr key={part.id} className="print-avoid-break">
                          <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-700 print:text-slate-800">
                            Peça
                          </td>
                          <td className="break-words px-3 py-2 text-slate-900 print:text-black">
                            <span>{part.description}</span>
                          </td>
                          <PrintItemNumericCells item={part} />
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
      <section className="print-avoid-break mt-4 flex justify-end">
        <dl className="print-exact w-full max-w-xs space-y-1.5 rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs print:border-slate-500 print:bg-slate-50">
          <div className="flex items-center justify-between text-slate-700 print:text-slate-800">
            <dt>Serviços (Mão de obra)</dt>
            <dd className="font-medium tabular-nums">
              {formatCurrencyCents(totals.servicesTotalCents)}
            </dd>
          </div>
          <div className="flex items-center justify-between text-slate-700 print:text-slate-800">
            <dt>Peças</dt>
            <dd className="font-medium tabular-nums">
              {formatCurrencyCents(totals.partsTotalCents)}
            </dd>
          </div>
          <div className="flex items-center justify-between border-t border-slate-200 pt-1.5 text-slate-700 print:border-slate-400 print:text-slate-800">
            <dt>Bruto dos itens</dt>
            <dd className="font-medium tabular-nums">
              {formatCurrencyCents(totals.grossItemsCents)}
            </dd>
          </div>
          {totals.itemsDiscountCents > 0 ? (
            <div className="flex items-center justify-between text-slate-700 print:text-slate-800">
              <dt>Descontos nos itens</dt>
              <dd className="font-medium tabular-nums">
                - {formatCurrencyCents(totals.itemsDiscountCents)}
              </dd>
            </div>
          ) : null}
          <div className="flex items-center justify-between text-slate-800 print:text-black">
            <dt>Subtotal dos itens</dt>
            <dd className="font-medium tabular-nums">
              {formatCurrencyCents(totals.itemsSubtotalCents)}
            </dd>
          </div>
          {totals.orderDiscountCents > 0 ? (
            <div className="flex items-center justify-between text-slate-700 print:text-slate-800">
              <dt>Desconto da OS</dt>
              <dd className="font-medium tabular-nums">
                - {formatCurrencyCents(totals.orderDiscountCents)}
              </dd>
            </div>
          ) : null}
          <div className="flex items-center justify-between border-t border-slate-300 pt-2 text-sm font-bold text-slate-900 print:border-slate-800 print:text-black">
            <dt>Total Geral</dt>
            <dd className="tabular-nums">{formatCurrencyCents(totals.totalCents)}</dd>
          </div>
        </dl>
      </section>

      {/* 7. Footer Notes & Signatures */}
      <footer className="mt-5 border-t border-slate-200 pt-3 print:border-slate-500">
        {order.footerNotes?.trim() ? (
          <div className="print-avoid-break print-exact mb-4 rounded-md border border-slate-200 bg-slate-50/50 p-3 print:border-slate-500 print:bg-slate-50">
            <SectionHeadingTag className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 print:text-slate-800">
              Observações
            </SectionHeadingTag>
            <p className="mt-1 whitespace-pre-wrap break-words text-xs text-slate-700 print:text-black">
              {order.footerNotes}
            </p>
          </div>
        ) : null}

        <div className="print-avoid-break mt-10 pt-10">
          <div className="grid grid-cols-2 gap-8 text-center text-[11px] text-slate-700 print:grid-cols-2 print:text-black">
            <div className="border-t border-slate-500 pt-1.5 print:border-slate-800">
              <p className="font-semibold">Assinatura do Responsável</p>
              <p className="mt-0.5 break-words text-[10px] text-slate-600 print:text-slate-800">
                Responsável: {primaryWorkshopName}
              </p>
            </div>
            <div className="border-t border-slate-500 pt-1.5 print:border-slate-800">
              <p className="font-semibold">Assinatura do Cliente</p>
              <p className="mt-0.5 break-words text-[10px] text-slate-600 print:text-slate-800">
                {formattedClientDocument
                  ? `Cliente: ${client.name} — CPF/CNPJ: ${formattedClientDocument}`
                  : `Cliente: ${client.name}`}
              </p>
            </div>
          </div>
          <p className="mt-6 text-right text-xs text-slate-700 print:text-black">
            Data: ____/____/______
          </p>
        </div>
      </footer>
    </article>
  );
}

interface PrintServiceGroupRowsProps {
  index: number;
  service: ServiceOrderItem;
  parts: ServiceOrderItem[];
}

function PrintServiceGroupRows({ index, service, parts }: PrintServiceGroupRowsProps) {
  return (
    <>
      <tr className="print-avoid-break print-exact bg-slate-50/70 print:bg-slate-100">
        <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-700 print:text-slate-800">
          Serviço
        </td>
        <td className="break-words px-3 py-2 text-slate-900 print:text-black">
          <span className="mr-1.5 font-mono text-slate-500 print:text-slate-800">{index}.</span>
          <span className="font-semibold text-slate-900 print:text-black">
            {service.description}
          </span>
        </td>
        <PrintItemNumericCells item={service} />
      </tr>
      {parts.map((part) => (
        <tr key={part.id} className="print-avoid-break">
          <td className="whitespace-nowrap px-3 py-2 font-medium text-slate-600 print:text-slate-800">
            Peça
          </td>
          <td className="px-3 py-2 text-slate-800 print:text-black">
            <span className="inline-flex items-start gap-1.5 pl-4">
              <span aria-hidden="true" className="shrink-0 text-slate-500 print:text-slate-800">
                ↳
              </span>
              <span className="sr-only">Peça vinculada ao serviço {service.description}: </span>
              <span className="break-words">{part.description}</span>
            </span>
          </td>
          <PrintItemNumericCells item={part} />
        </tr>
      ))}
    </>
  );
}

function PrintItemNumericCells({ item }: { item: ServiceOrderItem }) {
  return (
    <>
      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums print:text-black">
        {item.quantity.toLocaleString("pt-BR")}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums print:text-black">
        {formatCurrencyCents(item.unitPriceCents)}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-600 print:text-slate-800">
        {formatCurrencyCents(item.discountCents)}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums text-slate-900 print:text-black">
        {formatCurrencyCents(computeLineNetCents(item))}
      </td>
    </>
  );
}
