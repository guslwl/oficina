import type { ServiceOrderDetail, ServiceOrderItem } from "../../types/serviceOrder";
import type { WorkshopSettings } from "../../types/settings";
import {
  formatCpfCnpj,
  formatDate,
  formatDateTime,
  formatPhone,
  formatPlate,
  formatPrintTimestamp,
} from "../../utils/format";
import { computeLineNetCents, formatCurrencyCents } from "../../utils/money";
import { formatServiceLocation } from "../../utils/serviceOrderItemDetails";
import { PartWarrantyNotice } from "../serviceOrders/PartWarrantyNotice";
import { groupOrderItems } from "../serviceOrders/serviceOrderDraft";
import { STATUS_LABELS } from "../ui/Badge";
import { DEFAULT_PRINT_LAYOUT, type ServiceOrderPrintLayout } from "./printLayout";

export interface ServiceOrderPrintViewProps {
  detail: ServiceOrderDetail;
  workshop: WorkshopSettings;
  headingLevel?: "h1" | "h2";
  layout?: ServiceOrderPrintLayout;
  printedAt?: Date;
}

const DEFAULT_WORKSHOP_NAME = "Oficina Mecânica";

function PrintServiceLocation({ service }: { service: ServiceOrderItem }) {
  const location = formatServiceLocation(service);
  return location ? (
    <span className="block text-xs font-normal text-slate-600 print:text-black">{location}</span>
  ) : null;
}

interface PrintViewContext {
  detail: ServiceOrderDetail;
  primaryWorkshopName: string;
  secondaryLegalName: string | null;
  formattedWorkshopCnpj: string;
  formattedWorkshopPhone: string;
  workshopEmail: string;
  workshopAddress: string;
  formattedClientPhone: string;
  formattedClientDocument: string;
  clientEmail: string;
  HeadingTag: "h1" | "h2";
  SectionHeadingTag: "h2" | "h3";
  serviceGroups: ReturnType<typeof groupOrderItems>["serviceGroups"];
  standaloneParts: ServiceOrderItem[];
  anyItemHasDiscount: boolean;
  hasAnyDiscount: boolean;
  printedAtFormatted: string;
  notes: string;
}

export function ServiceOrderPrintView({
  detail,
  workshop,
  headingLevel = "h1",
  layout = DEFAULT_PRINT_LAYOUT,
  printedAt,
}: ServiceOrderPrintViewProps) {
  const { order, client, items, totals } = detail;

  const trimmedLegalName = workshop.legalName.trim();
  const trimmedTradeName = workshop.tradeName?.trim() ?? "";
  const primaryWorkshopName = trimmedTradeName || trimmedLegalName || DEFAULT_WORKSHOP_NAME;
  const secondaryLegalName =
    trimmedTradeName && trimmedLegalName && trimmedTradeName !== trimmedLegalName
      ? trimmedLegalName
      : null;

  const { serviceGroups, standaloneParts } = groupOrderItems(items);
  const anyItemHasDiscount = items.some((item) => item.discountCents > 0);
  const hasAnyDiscount = totals.itemsDiscountCents > 0 || totals.orderDiscountCents > 0;

  const context: PrintViewContext = {
    detail,
    primaryWorkshopName,
    secondaryLegalName,
    formattedWorkshopCnpj: formatCpfCnpj(workshop.cnpj),
    formattedWorkshopPhone: formatPhone(workshop.phone),
    workshopEmail: workshop.email?.trim() ?? "",
    workshopAddress: workshop.address.trim(),
    formattedClientPhone: formatPhone(client.phone),
    formattedClientDocument: formatCpfCnpj(client.document),
    clientEmail: client.email?.trim() ?? "",
    HeadingTag: headingLevel,
    SectionHeadingTag: headingLevel === "h1" ? "h2" : "h3",
    serviceGroups,
    standaloneParts,
    anyItemHasDiscount,
    hasAnyDiscount,
    printedAtFormatted: formatPrintTimestamp(printedAt ?? new Date()),
    notes: order.footerNotes?.trim() ?? "",
  };

  if (layout === "cards") {
    return <CardsPrintLayout ctx={context} />;
  }
  if (layout === "minimal") {
    return <MinimalPrintLayout ctx={context} />;
  }
  return <ClassicPrintLayout ctx={context} />;
}

function CanceledBanner({ isCanceled }: { isCanceled: boolean }) {
  if (!isCanceled) {
    return null;
  }
  return (
    <div
      role="note"
      className="print-avoid-break print-exact mb-4 border-2 border-slate-900 bg-slate-100 px-4 py-2 text-center text-xs font-bold uppercase tracking-wider text-slate-950 print:border-black print:bg-slate-200 print:text-black"
    >
      DOCUMENTO CANCELADO — SEM VALOR OPERACIONAL
    </div>
  );
}

/* =========================================================
   LAYOUT 1: CLÁSSICO LIMPO
   ========================================================= */
function ClassicPrintLayout({ ctx }: { ctx: PrintViewContext }) {
  const {
    detail: { order, vehicle, client, items, totals },
    primaryWorkshopName,
    secondaryLegalName,
    formattedWorkshopCnpj,
    formattedWorkshopPhone,
    workshopEmail,
    workshopAddress,
    formattedClientPhone,
    formattedClientDocument,
    clientEmail,
    HeadingTag,
    SectionHeadingTag,
    serviceGroups,
    standaloneParts,
    anyItemHasDiscount,
    hasAnyDiscount,
    printedAtFormatted,
    notes,
  } = ctx;

  const colCount = anyItemHasDiscount ? 5 : 4;

  return (
    <article
      data-print-layout="classic"
      className="print-sheet rounded-lg border border-slate-300 bg-white p-6 text-slate-900 shadow-xs print:text-black"
    >
      <CanceledBanner isCanceled={order.status === "canceled"} />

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

      <section className="mt-4">
        <SectionHeadingTag className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-600 print:text-slate-800">
          Serviços e Peças
        </SectionHeadingTag>
        <div className="overflow-x-auto rounded-md border border-slate-200 print:overflow-visible print:border-slate-500">
          <table className="w-full border-collapse text-left text-xs">
            <caption className="sr-only">Serviços e peças da Ordem de Serviço #{order.id}</caption>
            {anyItemHasDiscount ? (
              <colgroup>
                <col className="w-[44%]" />
                <col className="w-[8%]" />
                <col className="w-[16%]" />
                <col className="w-[15%]" />
                <col className="w-[17%]" />
              </colgroup>
            ) : (
              <colgroup>
                <col className="w-[54%]" />
                <col className="w-[10%]" />
                <col className="w-[18%]" />
                <col className="w-[18%]" />
              </colgroup>
            )}
            <thead className="print-exact bg-slate-100 text-slate-800 print:bg-slate-200 print:text-black">
              <tr className="print-avoid-break">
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
                {anyItemHasDiscount ? (
                  <th
                    scope="col"
                    className="whitespace-nowrap border-b border-slate-300 px-3 py-2 text-right font-semibold print:border-slate-800"
                  >
                    Desconto
                  </th>
                ) : null}
                <th
                  scope="col"
                  className="whitespace-nowrap border-b border-slate-300 px-3 py-2 text-right font-semibold print:border-slate-800"
                >
                  Subtotal
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 print:divide-slate-400">
              {items.length === 0 ? (
                <tr className="print-avoid-break">
                  <td
                    colSpan={colCount}
                    className="px-3 py-4 text-center text-slate-500 print:text-slate-800"
                  >
                    Nenhum item registrado nesta Ordem de Serviço.
                  </td>
                </tr>
              ) : (
                <>
                  {serviceGroups.map(({ service, parts }, idx) => (
                    <ClassicServiceGroupRows
                      key={service.id}
                      index={idx + 1}
                      service={service}
                      parts={parts}
                      showDiscountCol={anyItemHasDiscount}
                    />
                  ))}
                  {standaloneParts.length > 0 ? (
                    <>
                      {serviceGroups.length > 0 ? (
                        <tr className="print-avoid-break print-exact bg-slate-50/40 print:bg-slate-100">
                          <td
                            colSpan={colCount}
                            className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600 print:text-slate-800"
                          >
                            Peças avulsas
                          </td>
                        </tr>
                      ) : null}
                      {standaloneParts.map((part) => (
                        <tr key={part.id} className="print-avoid-break">
                          <td className="break-words px-3 py-2 text-slate-900 print:text-black">
                            <span>{part.description}</span>
                            <PartWarrantyNotice part={part} />
                          </td>
                          <ClassicItemNumericCells
                            item={part}
                            showDiscountCol={anyItemHasDiscount}
                          />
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
          {hasAnyDiscount ? (
            <div className="flex items-center justify-between border-t border-slate-200 pt-1.5 text-slate-700 print:border-slate-400 print:text-slate-800">
              <dt>Bruto dos itens</dt>
              <dd className="font-medium tabular-nums">
                {formatCurrencyCents(totals.grossItemsCents)}
              </dd>
            </div>
          ) : null}
          {totals.itemsDiscountCents > 0 ? (
            <div className="flex items-center justify-between text-slate-700 print:text-slate-800">
              <dt>Descontos nos itens</dt>
              <dd className="font-medium tabular-nums">
                - {formatCurrencyCents(totals.itemsDiscountCents)}
              </dd>
            </div>
          ) : null}
          {totals.orderDiscountCents > 0 ? (
            <>
              <div className="flex items-center justify-between text-slate-800 print:text-black">
                <dt>Subtotal dos itens</dt>
                <dd className="font-medium tabular-nums">
                  {formatCurrencyCents(totals.itemsSubtotalCents)}
                </dd>
              </div>
              <div className="flex items-center justify-between text-slate-700 print:text-slate-800">
                <dt>Desconto da OS</dt>
                <dd className="font-medium tabular-nums">
                  - {formatCurrencyCents(totals.orderDiscountCents)}
                </dd>
              </div>
            </>
          ) : null}
          <div className="flex items-center justify-between border-t border-slate-300 pt-2 text-sm font-bold text-slate-900 print:border-slate-800 print:text-black">
            <dt>Total Geral</dt>
            <dd className="tabular-nums">{formatCurrencyCents(totals.totalCents)}</dd>
          </div>
        </dl>
      </section>

      <footer className="print-avoid-break mt-5 space-y-3">
        {notes ? (
          <div className="print-exact rounded-md border border-slate-200 bg-slate-50/50 p-3 print:border-slate-500 print:bg-slate-50">
            <SectionHeadingTag className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 print:text-slate-800">
              Observações
            </SectionHeadingTag>
            <p className="mt-1 whitespace-pre-wrap break-words text-xs text-slate-700 print:text-black">
              {notes}
            </p>
          </div>
        ) : null}

        <div className="flex flex-col justify-between gap-1 border-t border-slate-200 pt-3 text-[11px] text-slate-500 sm:flex-row sm:items-center print:flex-row print:items-center print:border-slate-400 print:text-slate-700">
          <span>
            {primaryWorkshopName} • OS #{order.id}
          </span>
          <span className="font-medium tabular-nums text-slate-600 print:text-slate-800">
            Impresso em {printedAtFormatted}
          </span>
        </div>
      </footer>
    </article>
  );
}

function ClassicServiceGroupRows({
  index,
  service,
  parts,
  showDiscountCol,
}: {
  index: number;
  service: ServiceOrderItem;
  parts: ServiceOrderItem[];
  showDiscountCol: boolean;
}) {
  return (
    <>
      <tr className="print-avoid-break print-exact bg-slate-50/70 print:bg-slate-100">
        <td className="break-words px-3 py-2 text-slate-900 print:text-black">
          <span className="mr-1.5 font-mono text-slate-500 print:text-slate-800">{index}.</span>
          <span className="font-semibold text-slate-900 print:text-black">
            {service.description}
          </span>
          <PrintServiceLocation service={service} />
        </td>
        <ClassicItemNumericCells item={service} showDiscountCol={showDiscountCol} isService />
      </tr>
      {parts.map((part) => (
        <tr key={part.id} className="print-avoid-break">
          <td className="px-3 py-2 text-slate-800 print:text-black">
            <span className="inline-flex items-start gap-1.5 pl-4">
              <span aria-hidden="true" className="shrink-0 text-slate-500 print:text-slate-800">
                ↳
              </span>
              <span className="sr-only">Peça vinculada ao serviço {service.description}: </span>
              <span className="min-w-0 break-words">
                {part.description}
                <PartWarrantyNotice part={part} />
              </span>
            </span>
          </td>
          <ClassicItemNumericCells item={part} showDiscountCol={showDiscountCol} />
        </tr>
      ))}
    </>
  );
}

function ClassicItemNumericCells({
  item,
  showDiscountCol,
  isService = false,
}: {
  item: ServiceOrderItem;
  showDiscountCol: boolean;
  isService?: boolean;
}) {
  const showQty = !isService || item.quantity > 1;
  const showUnit = !isService || item.quantity > 1 || item.discountCents > 0;

  return (
    <>
      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums print:text-black">
        {showQty ? item.quantity.toLocaleString("pt-BR") : ""}
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums print:text-black">
        {showUnit ? formatCurrencyCents(item.unitPriceCents) : ""}
      </td>
      {showDiscountCol ? (
        <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-600 print:text-slate-800">
          {item.discountCents > 0 ? `- ${formatCurrencyCents(item.discountCents)}` : "—"}
        </td>
      ) : null}
      <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums text-slate-900 print:text-black">
        {formatCurrencyCents(computeLineNetCents(item))}
      </td>
    </>
  );
}

/* =========================================================
   LAYOUT 2: CARTÕES POR SERVIÇO (WHATSAPP)
   ========================================================= */
function CardsPrintLayout({ ctx }: { ctx: PrintViewContext }) {
  const {
    detail: { order, vehicle, client, items, totals },
    primaryWorkshopName,
    secondaryLegalName,
    formattedWorkshopCnpj,
    formattedWorkshopPhone,
    workshopEmail,
    workshopAddress,
    formattedClientPhone,
    formattedClientDocument,
    clientEmail,
    HeadingTag,
    SectionHeadingTag,
    serviceGroups,
    standaloneParts,
    hasAnyDiscount,
    printedAtFormatted,
    notes,
  } = ctx;

  return (
    <article
      data-print-layout="cards"
      className="print-sheet overflow-hidden rounded-lg border border-slate-300 border-t-4 border-t-slate-900 bg-white p-6 text-slate-900 shadow-xs print:border-t-black print:text-black"
    >
      <CanceledBanner isCanceled={order.status === "canceled"} />

      <header className="print-avoid-break flex flex-col justify-between gap-4 border-b border-slate-200 pb-4 sm:flex-row sm:items-start print:flex-row print:items-start print:border-slate-400">
        <div className="min-w-0 space-y-1">
          <HeadingTag className="break-words text-2xl font-extrabold tracking-tight text-slate-900 print:text-black">
            {primaryWorkshopName}
          </HeadingTag>
          {secondaryLegalName ? (
            <p className="break-words text-xs font-medium text-slate-600 print:text-slate-800">
              {secondaryLegalName}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600 print:text-slate-800">
            {formattedWorkshopCnpj ? <span>CNPJ: {formattedWorkshopCnpj}</span> : null}
            {formattedWorkshopPhone ? <span>Tel: {formattedWorkshopPhone}</span> : null}
            {workshopEmail ? <span>E-mail: {workshopEmail}</span> : null}
          </div>
          {workshopAddress ? (
            <p className="break-words text-xs text-slate-500 print:text-slate-800">
              {workshopAddress}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-col gap-1 sm:items-end print:items-end">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 print:text-slate-800">
              Ordem de Serviço
            </span>
            <span className="print-exact rounded-full bg-slate-900 px-2.5 py-0.5 text-xs font-semibold text-white print:bg-black print:text-white">
              {STATUS_LABELS[order.status]}
            </span>
          </div>
          <p className="text-2xl font-extrabold tabular-nums text-slate-900 print:text-black">
            OS #{order.id}
          </p>
          <div className="space-y-0.5 text-xs text-slate-600 sm:text-right print:text-right print:text-slate-800">
            <p>Abertura: {formatDateTime(order.openedAt)}</p>
            {order.dueAt ? <p>Previsão: {formatDate(order.dueAt)}</p> : null}
            {order.completedAt ? <p>Conclusão: {formatDateTime(order.completedAt)}</p> : null}
          </div>
        </div>
      </header>

      <section className="print-avoid-break mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 print:grid-cols-2">
        <div className="print-exact min-w-0 space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-3.5 print:border-slate-500 print:bg-slate-50">
          <SectionHeadingTag className="text-[11px] font-bold uppercase tracking-wider text-slate-500 print:text-slate-800">
            Cliente
          </SectionHeadingTag>
          <p className="break-words text-base font-bold text-slate-900 print:text-black">
            {client.name}
          </p>
          <div className="space-y-0.5 text-xs text-slate-700 print:text-slate-800">
            {formattedClientPhone ? <p>Telefone: {formattedClientPhone}</p> : null}
            {formattedClientDocument ? <p>CPF/CNPJ: {formattedClientDocument}</p> : null}
            {clientEmail ? <p className="break-words">E-mail: {clientEmail}</p> : null}
          </div>
        </div>

        <div className="print-exact min-w-0 space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-3.5 print:border-slate-500 print:bg-slate-50">
          <SectionHeadingTag className="text-[11px] font-bold uppercase tracking-wider text-slate-500 print:text-slate-800">
            Veículo
          </SectionHeadingTag>
          <div className="flex flex-wrap items-center gap-2">
            <p className="break-words text-base font-bold text-slate-900 print:text-black">
              {vehicle.brand} {vehicle.model}
            </p>
            <span className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-xs font-bold text-slate-900 print:border-slate-600 print:text-black">
              {formatPlate(vehicle.plate)}
            </span>
          </div>
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-700 print:text-slate-800">
            {vehicle.year ? <span>Ano: {vehicle.year}</span> : null}
            {vehicle.color ? <span>Cor: {vehicle.color}</span> : null}
            {vehicle.mileage !== null && vehicle.mileage !== undefined ? (
              <span>Km: {vehicle.mileage.toLocaleString("pt-BR")}</span>
            ) : null}
          </div>
        </div>
      </section>

      <section
        className={`mt-4 grid grid-cols-1 gap-4 text-xs ${
          order.diagnosis ? "sm:grid-cols-2 print:grid-cols-2" : ""
        }`}
      >
        <div className="print-avoid-break border-l-2 border-slate-900 py-0.5 pl-3 print:border-black">
          <SectionHeadingTag className="font-bold uppercase tracking-wider text-slate-500 print:text-slate-800">
            Solicitação do Cliente
          </SectionHeadingTag>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800 print:text-black">
            {order.description}
          </p>
        </div>

        {order.diagnosis ? (
          <div className="print-avoid-break border-l-2 border-slate-300 py-0.5 pl-3 print:border-slate-600">
            <SectionHeadingTag className="font-bold uppercase tracking-wider text-slate-500 print:text-slate-800">
              Diagnóstico Técnico
            </SectionHeadingTag>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800 print:text-black">
              {order.diagnosis}
            </p>
          </div>
        ) : null}
      </section>

      <section className="mt-5 space-y-3">
        <SectionHeadingTag className="text-xs font-bold uppercase tracking-wider text-slate-500 print:text-slate-800">
          Serviços e Peças
        </SectionHeadingTag>

        {items.length === 0 ? (
          <div className="print-avoid-break rounded-lg border border-slate-200 px-4 py-4 text-center text-xs text-slate-500 print:border-slate-500 print:text-slate-800">
            Nenhum item registrado nesta Ordem de Serviço.
          </div>
        ) : (
          <>
            {serviceGroups.map(({ service, parts }, idx) => {
              const serviceNet = computeLineNetCents(service);
              const serviceGross = service.quantity * service.unitPriceCents;
              const groupTotal =
                serviceNet + parts.reduce((acc, part) => acc + computeLineNetCents(part), 0);

              return (
                <div
                  key={service.id}
                  className="print-avoid-break overflow-hidden rounded-lg border border-slate-200 print:border-slate-500"
                >
                  <div className="print-exact flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3 print:border-slate-400 print:bg-slate-100">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span className="print-exact inline-flex shrink-0 items-center justify-center rounded-md bg-slate-900 px-2 py-0.5 text-xs font-bold tabular-nums text-white print:bg-black print:text-white">
                        {String(idx + 1).padStart(2, "0")}
                      </span>
                      <div className="min-w-0">
                        <p className="break-words text-sm font-bold text-slate-900 print:text-black">
                          {service.description}
                        </p>
                        <PrintServiceLocation service={service} />
                        <p className="mt-0.5 text-[11px] font-medium uppercase tracking-wide text-slate-500 print:text-slate-700">
                          Mão de obra
                          {service.quantity > 1
                            ? ` • ${service.quantity.toLocaleString("pt-BR")} × ${formatCurrencyCents(service.unitPriceCents)}`
                            : ""}
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      {service.discountCents > 0 ? (
                        <>
                          <div className="flex items-center justify-end gap-2">
                            <span className="text-xs tabular-nums text-slate-400 line-through print:text-slate-600">
                              {formatCurrencyCents(serviceGross)}
                            </span>
                            <span className="print-exact rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-emerald-800 print:border-slate-400 print:bg-white print:text-black">
                              - {formatCurrencyCents(service.discountCents)}
                            </span>
                          </div>
                          <p className="mt-0.5 text-sm font-bold tabular-nums text-slate-900 print:text-black">
                            {formatCurrencyCents(serviceNet)}
                          </p>
                        </>
                      ) : (
                        <p className="text-sm font-bold tabular-nums text-slate-900 print:text-black">
                          {formatCurrencyCents(serviceNet)}
                        </p>
                      )}
                    </div>
                  </div>

                  {parts.length > 0 ? (
                    <>
                      <div className="divide-y divide-slate-100 bg-white print:divide-slate-300">
                        {parts.map((part) => (
                          <CardsPartRow
                            key={part.id}
                            part={part}
                            parentServiceDescription={service.description}
                          />
                        ))}
                      </div>
                      <div className="print-exact flex items-center justify-between border-t border-slate-100 bg-slate-50/60 px-4 py-2 text-xs print:border-slate-300 print:bg-slate-50">
                        <span className="font-medium text-slate-500 print:text-slate-800">
                          Total do serviço + peças
                        </span>
                        <span className="font-bold tabular-nums text-slate-800 print:text-black">
                          {formatCurrencyCents(groupTotal)}
                        </span>
                      </div>
                    </>
                  ) : null}
                </div>
              );
            })}

            {standaloneParts.length > 0 ? (
              <div className="print-avoid-break overflow-hidden rounded-lg border border-slate-200 print:border-slate-500">
                <div className="print-exact border-b border-slate-200 bg-slate-50 px-4 py-2.5 print:border-slate-400 print:bg-slate-100">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-700 print:text-black">
                    Peças avulsas
                  </p>
                </div>
                <div className="divide-y divide-slate-100 bg-white print:divide-slate-300">
                  {standaloneParts.map((part) => (
                    <CardsPartRow key={part.id} part={part} />
                  ))}
                </div>
              </div>
            ) : null}
          </>
        )}
      </section>

      <section
        className={`print-avoid-break mt-5 grid grid-cols-1 items-start gap-4 ${
          notes ? "sm:grid-cols-12 print:grid-cols-12" : ""
        }`}
      >
        {notes ? (
          <div className="sm:col-span-7 print:col-span-7">
            <div className="print-exact rounded-lg border border-slate-200 bg-slate-50 p-3.5 print:border-slate-500 print:bg-slate-50">
              <SectionHeadingTag className="text-[11px] font-bold uppercase tracking-wider text-slate-500 print:text-slate-800">
                Observações
              </SectionHeadingTag>
              <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-700 print:text-black">
                {notes}
              </p>
            </div>
          </div>
        ) : null}

        <div className={notes ? "sm:col-span-5 print:col-span-5" : "flex justify-end"}>
          <dl className="w-full max-w-xs overflow-hidden rounded-lg border border-slate-200 text-xs sm:ml-auto print:border-slate-500">
            <div className="print-exact space-y-1.5 bg-slate-50 px-4 py-3 print:bg-slate-50">
              <div className="flex justify-between text-slate-700 print:text-slate-800">
                <dt>Serviços (Mão de obra)</dt>
                <dd className="font-semibold tabular-nums">
                  {formatCurrencyCents(totals.servicesTotalCents)}
                </dd>
              </div>
              <div className="flex justify-between text-slate-700 print:text-slate-800">
                <dt>Peças</dt>
                <dd className="font-semibold tabular-nums">
                  {formatCurrencyCents(totals.partsTotalCents)}
                </dd>
              </div>
              {hasAnyDiscount ? (
                <div className="flex justify-between border-t border-slate-200 pt-1.5 text-slate-600 print:border-slate-400 print:text-slate-800">
                  <dt>Bruto dos itens</dt>
                  <dd className="tabular-nums">{formatCurrencyCents(totals.grossItemsCents)}</dd>
                </div>
              ) : null}
              {totals.itemsDiscountCents > 0 ? (
                <div className="flex justify-between font-medium text-emerald-700 print:text-black">
                  <dt>Descontos nos itens</dt>
                  <dd className="tabular-nums">
                    - {formatCurrencyCents(totals.itemsDiscountCents)}
                  </dd>
                </div>
              ) : null}
              {totals.orderDiscountCents > 0 ? (
                <div className="flex justify-between font-medium text-emerald-700 print:text-black">
                  <dt>Desconto da OS</dt>
                  <dd className="tabular-nums">
                    - {formatCurrencyCents(totals.orderDiscountCents)}
                  </dd>
                </div>
              ) : null}
            </div>
            <div className="print-exact flex items-center justify-between bg-slate-900 px-4 py-3 text-white print:bg-black print:text-white">
              <dt className="text-xs font-bold uppercase tracking-wider">Total Geral</dt>
              <dd className="text-base font-extrabold tabular-nums">
                {formatCurrencyCents(totals.totalCents)}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <footer className="print-avoid-break mt-5 flex flex-col justify-between gap-1 border-t border-slate-200 pt-3 text-[11px] text-slate-500 sm:flex-row sm:items-center print:flex-row print:items-center print:border-slate-400 print:text-slate-700">
        <span>Documento digital • {primaryWorkshopName}</span>
        <span className="font-medium tabular-nums text-slate-600 print:text-slate-800">
          Impresso em {printedAtFormatted}
        </span>
      </footer>
    </article>
  );
}

function CardsPartRow({
  part,
  parentServiceDescription,
}: {
  part: ServiceOrderItem;
  parentServiceDescription?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2.5">
      <div className="min-w-0">
        {parentServiceDescription ? (
          <span className="sr-only">Peça vinculada ao serviço {parentServiceDescription}: </span>
        ) : null}
        <p className="break-words text-sm text-slate-800 print:text-black">{part.description}</p>
        <p className="text-xs tabular-nums text-slate-500 print:text-slate-700">
          {part.quantity.toLocaleString("pt-BR")} × {formatCurrencyCents(part.unitPriceCents)}
        </p>
        <PartWarrantyNotice part={part} />
      </div>
      <div className="shrink-0 text-right">
        <p className="text-sm font-semibold tabular-nums text-slate-900 print:text-black">
          {formatCurrencyCents(computeLineNetCents(part))}
        </p>
        {part.discountCents > 0 ? (
          <p className="text-[11px] font-medium tabular-nums text-emerald-700 print:text-slate-800">
            desc. - {formatCurrencyCents(part.discountCents)}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/* =========================================================
   LAYOUT 3: EXECUTIVO MINIMALISTA (ALTA DENSIDADE / 1 PÁGINA)
   ========================================================= */
function MinimalPrintLayout({ ctx }: { ctx: PrintViewContext }) {
  const {
    detail: { order, vehicle, client, items, totals },
    primaryWorkshopName,
    secondaryLegalName,
    formattedWorkshopCnpj,
    formattedWorkshopPhone,
    workshopEmail,
    workshopAddress,
    formattedClientPhone,
    formattedClientDocument,
    clientEmail,
    HeadingTag,
    SectionHeadingTag,
    serviceGroups,
    standaloneParts,
    printedAtFormatted,
    notes,
  } = ctx;

  return (
    <article
      data-print-layout="minimal"
      className="print-sheet rounded-lg border border-slate-300 bg-white p-6 text-slate-900 shadow-xs print:text-black"
    >
      <CanceledBanner isCanceled={order.status === "canceled"} />

      <header className="print-avoid-break flex flex-col justify-between gap-4 pb-4 sm:flex-row sm:items-start print:flex-row print:items-start">
        <div className="min-w-0 space-y-1">
          <HeadingTag className="break-words text-xl font-bold tracking-tight text-slate-950 print:text-black">
            {primaryWorkshopName}
          </HeadingTag>
          {secondaryLegalName ? (
            <p className="break-words text-xs font-medium text-slate-600 print:text-slate-800">
              {secondaryLegalName}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-slate-600 print:text-slate-800">
            {formattedWorkshopCnpj ? <span>CNPJ: {formattedWorkshopCnpj}</span> : null}
            {formattedWorkshopPhone ? <span>Tel: {formattedWorkshopPhone}</span> : null}
            {workshopEmail ? <span>E-mail: {workshopEmail}</span> : null}
          </div>
          {workshopAddress ? (
            <p className="break-words text-xs text-slate-500 print:text-slate-800">
              {workshopAddress}
            </p>
          ) : null}
        </div>

        <div className="shrink-0 space-y-1 sm:text-right print:text-right">
          <div className="flex items-center gap-2 sm:justify-end print:justify-end">
            <span className="font-mono text-lg font-bold text-slate-950 print:text-black">
              OS #{order.id}
            </span>
            <span className="rounded border border-slate-400 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700 print:border-black print:text-black">
              {STATUS_LABELS[order.status]}
            </span>
          </div>
          <div className="space-y-0.5 text-[11px] tabular-nums text-slate-500 print:text-slate-800">
            <p>Abertura: {formatDateTime(order.openedAt)}</p>
            {order.dueAt ? <p>Previsão: {formatDate(order.dueAt)}</p> : null}
            {order.completedAt ? <p>Conclusão: {formatDateTime(order.completedAt)}</p> : null}
          </div>
        </div>
      </header>

      <section className="print-avoid-break grid grid-cols-2 gap-3 border-y border-slate-300 py-3 text-xs sm:grid-cols-4 print:grid-cols-4 print:border-slate-600">
        <div className="min-w-0">
          <SectionHeadingTag className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 print:text-slate-700">
            Cliente
          </SectionHeadingTag>
          <p className="mt-0.5 break-words font-semibold text-slate-900 print:text-black">
            {client.name}
          </p>
          {formattedClientDocument ? (
            <p className="text-slate-500 print:text-slate-800">
              CPF/CNPJ: {formattedClientDocument}
            </p>
          ) : null}
        </div>

        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 print:text-slate-700">
            Contato
          </p>
          {formattedClientPhone ? (
            <p className="mt-0.5 font-medium text-slate-800 print:text-black">
              {formattedClientPhone}
            </p>
          ) : null}
          {clientEmail ? (
            <p className="break-all text-slate-500 print:text-slate-800">{clientEmail}</p>
          ) : null}
          {!formattedClientPhone && !clientEmail ? (
            <p className="mt-0.5 text-slate-400 print:text-slate-700">—</p>
          ) : null}
        </div>

        <div className="min-w-0">
          <SectionHeadingTag className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 print:text-slate-700">
            Veículo
          </SectionHeadingTag>
          <p className="mt-0.5 break-words font-semibold text-slate-900 print:text-black">
            {vehicle.brand} {vehicle.model}
          </p>
          <p className="text-slate-500 print:text-slate-800">
            {vehicle.year ? `Ano: ${vehicle.year}` : ""}
            {vehicle.year && vehicle.color ? " • " : ""}
            {vehicle.color ? vehicle.color : ""}
          </p>
        </div>

        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 print:text-slate-700">
            Placa / Km
          </p>
          <p className="mt-0.5 font-mono font-bold text-slate-900 print:text-black">
            {formatPlate(vehicle.plate)}
          </p>
          {vehicle.mileage !== null && vehicle.mileage !== undefined ? (
            <p className="tabular-nums text-slate-500 print:text-slate-800">
              {vehicle.mileage.toLocaleString("pt-BR")} km
            </p>
          ) : null}
        </div>
      </section>

      <section
        className={`mt-4 grid grid-cols-1 gap-4 text-xs ${
          order.diagnosis ? "sm:grid-cols-2 print:grid-cols-2" : ""
        }`}
      >
        <div className="print-avoid-break border-l-2 border-slate-300 pl-3 print:border-slate-600">
          <SectionHeadingTag className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 print:text-slate-800">
            Solicitação
          </SectionHeadingTag>
          <p className="mt-0.5 whitespace-pre-wrap break-words leading-relaxed text-slate-800 print:text-black">
            {order.description}
          </p>
        </div>

        {order.diagnosis ? (
          <div className="print-avoid-break border-l-2 border-slate-300 pl-3 print:border-slate-600">
            <SectionHeadingTag className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 print:text-slate-800">
              Diagnóstico
            </SectionHeadingTag>
            <p className="mt-0.5 whitespace-pre-wrap break-words leading-relaxed text-slate-800 print:text-black">
              {order.diagnosis}
            </p>
          </div>
        ) : null}
      </section>

      <section className="mt-5 overflow-x-auto print:overflow-visible">
        <table className="w-full border-collapse text-left text-xs">
          <caption className="sr-only">Serviços e peças da Ordem de Serviço #{order.id}</caption>
          <thead>
            <tr className="print-avoid-break border-b border-slate-900 text-[11px] font-semibold uppercase tracking-wider text-slate-500 print:border-black print:text-slate-800">
              <th scope="col" className="w-[56%] pb-2 pr-3">
                Descrição
              </th>
              <th scope="col" className="w-[24%] px-3 pb-2 text-right">
                Detalhe
              </th>
              <th scope="col" className="w-[20%] pb-2 pl-3 text-right">
                Valor
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 print:divide-slate-300">
            {items.length === 0 ? (
              <tr className="print-avoid-break">
                <td colSpan={3} className="py-4 text-center text-slate-500 print:text-slate-800">
                  Nenhum item registrado nesta Ordem de Serviço.
                </td>
              </tr>
            ) : (
              <>
                {serviceGroups.map(({ service, parts }, idx) => (
                  <MinimalServiceGroupRows
                    key={service.id}
                    index={idx + 1}
                    service={service}
                    parts={parts}
                  />
                ))}
                {standaloneParts.length > 0 ? (
                  <>
                    {serviceGroups.length > 0 ? (
                      <tr className="print-avoid-break">
                        <td
                          colSpan={3}
                          className="pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 print:text-slate-800"
                        >
                          Peças avulsas
                        </td>
                      </tr>
                    ) : null}
                    {standaloneParts.map((part) => (
                      <MinimalPartRow key={part.id} part={part} indented={false} />
                    ))}
                  </>
                ) : null}
              </>
            )}
          </tbody>
        </table>
      </section>

      <section className="print-avoid-break mt-4 flex justify-end border-t border-slate-300 pt-3 print:border-slate-600">
        <dl className="w-full max-w-[260px] space-y-1 text-xs">
          <div className="flex justify-between text-slate-600 print:text-slate-800">
            <dt>Serviços (Mão de obra)</dt>
            <dd className="tabular-nums">{formatCurrencyCents(totals.servicesTotalCents)}</dd>
          </div>
          <div className="flex justify-between text-slate-600 print:text-slate-800">
            <dt>Peças</dt>
            <dd className="tabular-nums">{formatCurrencyCents(totals.partsTotalCents)}</dd>
          </div>
          {totals.itemsDiscountCents > 0 ? (
            <div className="flex justify-between text-slate-600 print:text-slate-800">
              <dt>Descontos nos itens</dt>
              <dd className="tabular-nums">- {formatCurrencyCents(totals.itemsDiscountCents)}</dd>
            </div>
          ) : null}
          {totals.orderDiscountCents > 0 ? (
            <div className="flex justify-between text-slate-600 print:text-slate-800">
              <dt>Desconto da OS</dt>
              <dd className="tabular-nums">- {formatCurrencyCents(totals.orderDiscountCents)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between border-t-2 border-slate-900 pt-1.5 text-base font-bold text-slate-950 print:border-black print:text-black">
            <dt>Total Geral</dt>
            <dd className="tabular-nums">{formatCurrencyCents(totals.totalCents)}</dd>
          </div>
        </dl>
      </section>

      <footer className="print-avoid-break mt-5 space-y-3">
        {notes ? (
          <div className="border-l-2 border-slate-400 pl-3 text-xs text-slate-700 print:border-slate-700 print:text-black">
            <span className="font-semibold text-slate-900 print:text-black">Observações:</span>{" "}
            <span className="whitespace-pre-wrap break-words">{notes}</span>
          </div>
        ) : null}

        <div className="flex flex-col justify-between gap-1 border-t border-slate-200 pt-2.5 text-[11px] text-slate-500 sm:flex-row sm:items-center print:flex-row print:items-center print:border-slate-400 print:text-slate-700">
          <span>
            OS #{order.id} • {primaryWorkshopName}
          </span>
          <span className="tabular-nums">Impresso em {printedAtFormatted}</span>
        </div>
      </footer>
    </article>
  );
}

function MinimalServiceGroupRows({
  index,
  service,
  parts,
}: {
  index: number;
  service: ServiceOrderItem;
  parts: ServiceOrderItem[];
}) {
  return (
    <>
      <tr className="print-avoid-break">
        <td className="py-2.5 pr-3 align-top">
          <span className="mr-1.5 font-mono text-xs text-slate-400 print:text-slate-700">
            {index}.
          </span>
          <span className="break-words font-semibold text-slate-900 print:text-black">
            {service.description}
          </span>
          <PrintServiceLocation service={service} />
        </td>
        <td className="whitespace-nowrap px-3 py-2.5 text-right align-top tabular-nums text-slate-500 print:text-slate-800">
          {service.quantity > 1
            ? `${service.quantity.toLocaleString("pt-BR")} × ${formatCurrencyCents(service.unitPriceCents)}`
            : ""}
        </td>
        <td className="py-2.5 pl-3 text-right align-top tabular-nums">
          <div className="font-semibold text-slate-900 print:text-black">
            {formatCurrencyCents(computeLineNetCents(service))}
          </div>
          {service.discountCents > 0 ? (
            <div className="text-[11px] text-slate-500 print:text-slate-800">
              desc. -{formatCurrencyCents(service.discountCents)}
            </div>
          ) : null}
        </td>
      </tr>
      {parts.map((part) => (
        <MinimalPartRow
          key={part.id}
          part={part}
          indented
          parentServiceDescription={service.description}
        />
      ))}
    </>
  );
}

function MinimalPartRow({
  part,
  indented,
  parentServiceDescription,
}: {
  part: ServiceOrderItem;
  indented: boolean;
  parentServiceDescription?: string;
}) {
  return (
    <tr className="print-avoid-break">
      <td
        className={`py-1.5 pr-3 align-top text-slate-700 print:text-black ${
          indented ? "pl-5" : ""
        }`}
      >
        {parentServiceDescription ? (
          <span className="sr-only">Peça vinculada ao serviço {parentServiceDescription}: </span>
        ) : null}
        <div
          className={
            indented
              ? "break-words border-l-2 border-slate-200 pl-3 print:border-slate-400"
              : "break-words"
          }
        >
          {part.description}
          <PartWarrantyNotice part={part} />
        </div>
      </td>
      <td className="whitespace-nowrap px-3 py-1.5 text-right align-top tabular-nums text-slate-500 print:text-slate-800">
        {part.quantity.toLocaleString("pt-BR")} un × {formatCurrencyCents(part.unitPriceCents)}
      </td>
      <td className="py-1.5 pl-3 text-right align-top tabular-nums">
        <div className="font-medium text-slate-800 print:text-black">
          {formatCurrencyCents(computeLineNetCents(part))}
        </div>
        {part.discountCents > 0 ? (
          <div className="text-[11px] text-slate-500 print:text-slate-800">
            desc. -{formatCurrencyCents(part.discountCents)}
          </div>
        ) : null}
      </td>
    </tr>
  );
}
