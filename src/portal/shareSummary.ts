import { groupOrderItems } from "../components/serviceOrders/serviceOrderDraft";
import { STATUS_LABELS } from "../components/ui/Badge";
import {
  formatDate,
  formatDateTime,
  formatInteger,
  formatPhone,
  formatPlate,
} from "../utils/format";
import { computeLineNetCents, formatCurrencyCents } from "../utils/money";
import {
  formatPartCondition,
  formatServiceLocation,
  PART_WARRANTY_WARNING,
} from "../utils/serviceOrderItemDetails";
import type { ServiceOrderDetail, ServiceOrderItem, WorkshopSettings } from "./types";

export function buildTelUrl(phone: string | null | undefined): string | null {
  const raw = phone?.trim() ?? "";
  if (!raw) {
    return null;
  }
  const digits = raw.replace(/\D/g, "");
  if (!digits) {
    return null;
  }
  return raw.startsWith("+") ? `tel:+${digits}` : `tel:${digits}`;
}

export function buildClientWhatsAppUrl(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length === 10 || digits.length === 11) {
    return `https://wa.me/55${digits}`;
  }
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) {
    return `https://wa.me/${digits}`;
  }
  return null;
}

export function buildWhatsAppShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export function formatServiceOrderWhatsAppSummary(
  detail: ServiceOrderDetail,
  workshop: WorkshopSettings | null,
): string {
  const { order, vehicle, client, items, totals } = detail;
  const workshopName =
    workshop?.tradeName?.trim() || workshop?.legalName?.trim() || "Oficina Mecânica";
  const plateFormatted = formatPlate(vehicle.plate);
  const { serviceGroups, standaloneParts } = groupOrderItems(items);

  const lines: string[] = [
    `*${workshopName}*`,
    `*OS #${order.id}* — ${STATUS_LABELS[order.status]}`,
    `Abertura: ${formatDateTime(order.openedAt)}`,
  ];

  function appendPart(part: ServiceOrderItem) {
    const partNet = computeLineNetCents(part);
    lines.push(`   - ${part.quantity}x ${part.description} (${formatCurrencyCents(partNet)})`);
    const condition = formatPartCondition(part);
    if (condition) {
      lines.push(`     *Aviso de garantia* (${condition})\n     ${PART_WARRANTY_WARNING}`);
    }
  }

  if (order.dueAt) {
    lines.push(`Previsão: ${formatDate(order.dueAt)}`);
  }
  if (order.completedAt) {
    lines.push(`Conclusão: ${formatDateTime(order.completedAt)}`);
  }

  lines.push("");
  lines.push(`*Cliente:* ${client.name}`);
  const formattedPhone = formatPhone(client.phone);
  if (formattedPhone) {
    lines.push(`Telefone: ${formattedPhone}`);
  }

  const vehicleExtra: string[] = [];
  if (vehicle.year) {
    vehicleExtra.push(`Ano ${vehicle.year}`);
  }
  if (vehicle.color) {
    vehicleExtra.push(vehicle.color);
  }
  if (vehicle.mileage !== null && vehicle.mileage !== undefined) {
    vehicleExtra.push(`${formatInteger(vehicle.mileage)} km`);
  }
  lines.push(
    `*Veículo:* ${vehicle.brand} ${vehicle.model} (${plateFormatted})${
      vehicleExtra.length > 0 ? ` — ${vehicleExtra.join(" • ")}` : ""
    }`,
  );

  lines.push("");
  lines.push(`*Solicitação:*\n${order.description.trim()}`);

  if (order.diagnosis?.trim()) {
    lines.push("");
    lines.push(`*Diagnóstico:*\n${order.diagnosis.trim()}`);
  }

  if (items.length > 0) {
    lines.push("");
    lines.push("*Serviços e Peças:*");

    for (const [idx, group] of serviceGroups.entries()) {
      const serviceNet = computeLineNetCents(group.service);
      const location = formatServiceLocation(group.service);
      lines.push(
        `${idx + 1}. ${group.service.description}${location ? ` (${location})` : ""} — ${formatCurrencyCents(serviceNet)}`,
      );
      for (const part of group.parts) {
        appendPart(part);
      }
    }

    if (standaloneParts.length > 0) {
      if (serviceGroups.length > 0) {
        lines.push("Peças avulsas:");
      }
      for (const part of standaloneParts) {
        appendPart(part);
      }
    }
  }

  lines.push("");
  lines.push("*Resumo Financeiro:*");
  lines.push(`Serviços: ${formatCurrencyCents(totals.servicesTotalCents)}`);
  lines.push(`Peças: ${formatCurrencyCents(totals.partsTotalCents)}`);
  if (totals.itemsDiscountCents > 0) {
    lines.push(`Descontos nos itens: - ${formatCurrencyCents(totals.itemsDiscountCents)}`);
  }
  if (totals.orderDiscountCents > 0) {
    lines.push(`Desconto da OS: - ${formatCurrencyCents(totals.orderDiscountCents)}`);
  }
  lines.push(`*Total Geral: ${formatCurrencyCents(totals.totalCents)}*`);

  if (order.footerNotes?.trim()) {
    lines.push("");
    lines.push(`*Observações:*\n${order.footerNotes.trim()}`);
  }

  return lines.join("\n");
}
