import { jsPDF } from "jspdf";
import { groupOrderItems } from "../components/serviceOrders/serviceOrderDraft";
import { STATUS_LABELS } from "../components/ui/Badge";
import {
  formatCpfCnpj,
  formatDate,
  formatDateTime,
  formatInteger,
  formatPhone,
  formatPlate,
} from "../utils/format";
import { computeLineNetCents, formatCurrencyCents } from "../utils/money";
import type { ServiceOrderDetail, ServiceOrderItem, WorkshopSettings } from "./types";

export interface GeneratedOrderPdf {
  blob: Blob;
  file: File;
  filename: string;
}

const PAGE_WIDTH = 210;
const PAGE_HEIGHT = 297;
const MARGIN_X = 14;
const MARGIN_TOP = 15;
const MARGIN_BOTTOM = 16;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const MAX_Y = PAGE_HEIGHT - MARGIN_BOTTOM;

/**
 * Normalizes text so jsPDF's WinAnsi `helvetica` font never renders garbled glyphs
 * (e.g. replacing `↳` U+21B3 with `> ` and em/en dashes with ASCII `-`).
 */
export function toWinAnsiSafeText(input: string): string {
  const replaced = input
    .replace(/\u21b3\s*/g, "> ")
    .replace(/[\u2014\u2013]/g, "-")
    .replace(/\u2022/g, "-")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\u2026/g, "...");

  let out = "";
  for (let i = 0; i < replaced.length; i += 1) {
    const code = replaced.charCodeAt(i);
    if (code === 10 || code === 13 || code === 9 || (code >= 32 && code <= 255)) {
      out += replaced[i];
    } else {
      out += " ";
    }
  }
  return out;
}

export function buildPdfFilename(detail: ServiceOrderDetail): string {
  const plateSlug = formatPlate(detail.vehicle.plate).replace(/[^A-Z0-9-]/gi, "") || "VEICULO";
  return `OS-${detail.order.id}-${plateSlug}.pdf`;
}

export function generateServiceOrderPdf(
  detail: ServiceOrderDetail,
  workshop: WorkshopSettings | null,
): GeneratedOrderPdf {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const { order, vehicle, client, items, totals } = detail;
  const filename = buildPdfFilename(detail);

  const safe = (text: string): string => toWinAnsiSafeText(text);

  let y = MARGIN_TOP;

  const ensureSpace = (neededMm: number, onNewPage?: () => void) => {
    if (y + neededMm <= MAX_Y) {
      return;
    }
    doc.addPage();
    y = MARGIN_TOP;
    onNewPage?.();
  };

  // Canceled banner
  if (order.status === "canceled") {
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.5);
    doc.rect(MARGIN_X, y, CONTENT_WIDTH, 8, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(safe("DOCUMENTO CANCELADO - SEM VALOR OPERACIONAL"), PAGE_WIDTH / 2, y + 5.3, {
      align: "center",
    });
    y += 12;
  }

  // Workshop Header + OS Metadata Box
  const legalName = workshop?.legalName?.trim() ?? "";
  const tradeName = workshop?.tradeName?.trim() ?? "";
  const primaryName = tradeName || legalName || "Oficina Mecanica";
  const secondaryLegal = tradeName && legalName && tradeName !== legalName ? legalName : null;

  const workshopLines: string[] = [];
  if (secondaryLegal) {
    workshopLines.push(secondaryLegal);
  }
  const cnpj = formatCpfCnpj(workshop?.cnpj);
  const phone = formatPhone(workshop?.phone);
  const email = workshop?.email?.trim() ?? "";
  const contactParts: string[] = [];
  if (cnpj) contactParts.push(`CNPJ: ${cnpj}`);
  if (phone) contactParts.push(`Tel: ${phone}`);
  if (email) contactParts.push(`E-mail: ${email}`);
  if (contactParts.length > 0) {
    workshopLines.push(contactParts.join(" | "));
  }
  if (workshop?.address?.trim()) {
    workshopLines.push(workshop.address.trim());
  }

  const osBoxWidth = 58;
  const leftWidth = CONTENT_WIDTH - osBoxWidth - 6;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  const titleLines = doc.splitTextToSize(safe(primaryName), leftWidth) as string[];
  doc.text(titleLines, MARGIN_X, y + 4.5);

  let leftY = y + 4.5 + titleLines.length * 5.5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  for (const line of workshopLines) {
    const wrapped = doc.splitTextToSize(safe(line), leftWidth) as string[];
    doc.text(wrapped, MARGIN_X, leftY);
    leftY += wrapped.length * 4;
  }

  const osBoxLines = [
    `Status: ${STATUS_LABELS[order.status]}`,
    `Abertura: ${formatDateTime(order.openedAt)}`,
    ...(order.dueAt ? [`Previsao: ${formatDate(order.dueAt)}`] : []),
    ...(order.completedAt ? [`Conclusao: ${formatDateTime(order.completedAt)}`] : []),
  ];
  const osBoxHeight = Math.max(24, 13 + osBoxLines.length * 4.2);

  const osBoxX = MARGIN_X + CONTENT_WIDTH - osBoxWidth;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.roundedRect(osBoxX, y, osBoxWidth, osBoxHeight, 1.5, 1.5, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text(safe("ORDEM DE SERVICO"), osBoxX + osBoxWidth - 3, y + 4.5, { align: "right" });

  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(safe(`OS #${order.id}`), osBoxX + osBoxWidth - 3, y + 10, { align: "right" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  let osLineY = y + 14.8;
  for (const info of osBoxLines) {
    doc.text(safe(info), osBoxX + osBoxWidth - 3, osLineY, { align: "right" });
    osLineY += 4.2;
  }

  y = Math.max(leftY, y + osBoxHeight) + 3;
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.6);
  doc.line(MARGIN_X, y, MARGIN_X + CONTENT_WIDTH, y);
  y += 5;

  // Client & Vehicle Block
  const colGap = 4;
  const halfWidth = (CONTENT_WIDTH - colGap) / 2;
  const clientDetails: string[] = [];
  const formattedClientPhone = formatPhone(client.phone);
  const formattedClientDoc = formatCpfCnpj(client.document);
  if (formattedClientPhone) clientDetails.push(`Telefone: ${formattedClientPhone}`);
  if (formattedClientDoc) clientDetails.push(`CPF/CNPJ: ${formattedClientDoc}`);
  if (client.email?.trim()) clientDetails.push(`E-mail: ${client.email.trim()}`);

  const vehicleSpecs: string[] = [];
  if (vehicle.year) vehicleSpecs.push(`Ano: ${vehicle.year}`);
  if (vehicle.color) vehicleSpecs.push(`Cor: ${vehicle.color}`);
  if (vehicle.mileage !== null && vehicle.mileage !== undefined) {
    vehicleSpecs.push(`Km: ${formatInteger(vehicle.mileage)}`);
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  const clientNameWrapped = doc.splitTextToSize(safe(client.name), halfWidth - 6) as string[];
  const vehicleTitleWrapped = doc.splitTextToSize(
    safe(`${vehicle.brand} ${vehicle.model} - ${formatPlate(vehicle.plate)}`),
    halfWidth - 6,
  ) as string[];

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  const clientDetailWrapped = clientDetails.flatMap(
    (line) => doc.splitTextToSize(safe(line), halfWidth - 6) as string[],
  );
  const vehicleSpecWrapped =
    vehicleSpecs.length > 0
      ? (doc.splitTextToSize(safe(vehicleSpecs.join(" | ")), halfWidth - 6) as string[])
      : [];

  const cardHeight = Math.max(
    18,
    10 +
      Math.max(
        clientNameWrapped.length * 4.5 + clientDetailWrapped.length * 4,
        vehicleTitleWrapped.length * 4.5 + vehicleSpecWrapped.length * 4,
      ) +
      3,
  );

  ensureSpace(cardHeight + 4);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.roundedRect(MARGIN_X, y, halfWidth, cardHeight, 1.5, 1.5, "FD");
  doc.roundedRect(MARGIN_X + halfWidth + colGap, y, halfWidth, cardHeight, 1.5, 1.5, "FD");

  // Client column
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text("CLIENTE", MARGIN_X + 3, y + 4.8);
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(clientNameWrapped, MARGIN_X + 3, y + 9.5);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.2);
  doc.setTextColor(71, 85, 105);
  if (clientDetailWrapped.length > 0) {
    doc.text(clientDetailWrapped, MARGIN_X + 3, y + 9.5 + clientNameWrapped.length * 4.5);
  }

  // Vehicle column
  const vehX = MARGIN_X + halfWidth + colGap + 3;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text("VEICULO", vehX, y + 4.8);
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(vehicleTitleWrapped, vehX, y + 9.5);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.2);
  doc.setTextColor(71, 85, 105);
  if (vehicleSpecWrapped.length > 0) {
    doc.text(vehicleSpecWrapped, vehX, y + 9.5 + vehicleTitleWrapped.length * 4.5);
  }

  y += cardHeight + 4;

  // Helper for text boxes (Solicitação / Diagnóstico / Observações)
  const renderTextBlock = (heading: string, body: string) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    const wrapped = doc.splitTextToSize(safe(body.trim()), CONTENT_WIDTH - 6) as string[];
    const boxHeight = 9 + wrapped.length * 4.3;
    ensureSpace(boxHeight + 3);

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.roundedRect(MARGIN_X, y, CONTENT_WIDTH, boxHeight, 1.5, 1.5, "FD");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(safe(heading), MARGIN_X + 3, y + 4.6);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    doc.text(wrapped, MARGIN_X + 3, y + 9.2);

    y += boxHeight + 3.5;
  };

  renderTextBlock("DESCRICAO / SOLICITACAO", order.description);
  if (order.diagnosis?.trim()) {
    renderTextBlock("DIAGNOSTICO", order.diagnosis);
  }

  // Services and Parts Table
  const { serviceGroups, standaloneParts } = groupOrderItems(items);
  const anyItemHasDiscount = items.some((item) => item.discountCents > 0);

  ensureSpace(18);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text("SERVICOS E PECAS", MARGIN_X, y + 3.5);
  y += 5.5;

  const colDescWidth = anyItemHasDiscount ? 90 : 114;
  const colQtyWidth = 14;
  const colUnitWidth = 26;
  const colDiscWidth = anyItemHasDiscount ? 24 : 0;

  const xDesc = MARGIN_X + 2.5;
  const xQtyRight = MARGIN_X + colDescWidth + colQtyWidth - 2;
  const xUnitRight = MARGIN_X + colDescWidth + colQtyWidth + colUnitWidth - 2;
  const xDiscRight = MARGIN_X + colDescWidth + colQtyWidth + colUnitWidth + colDiscWidth - 2;
  const xSubRight = MARGIN_X + CONTENT_WIDTH - 2.5;

  const drawTableHeader = () => {
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.rect(MARGIN_X, y, CONTENT_WIDTH, 7, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);
    doc.text("Descricao", xDesc, y + 4.7);
    doc.text("Qtd", xQtyRight, y + 4.7, { align: "right" });
    doc.text("Valor Unit.", xUnitRight, y + 4.7, { align: "right" });
    if (anyItemHasDiscount) {
      doc.text("Desconto", xDiscRight, y + 4.7, { align: "right" });
    }
    doc.text("Subtotal", xSubRight, y + 4.7, { align: "right" });
    y += 7;
  };

  drawTableHeader();

  const drawTableRow = (
    label: string,
    item: ServiceOrderItem,
    options: { isService?: boolean; isLinkedPart?: boolean; shaded?: boolean } = {},
  ) => {
    const { isService = false, isLinkedPart = false, shaded = false } = options;
    const prefix = isLinkedPart ? "  > " : "";
    doc.setFont("helvetica", isService ? "bold" : "normal");
    doc.setFontSize(8.5);
    const wrapped = doc.splitTextToSize(
      safe(`${prefix}${label}`),
      colDescWidth - (isLinkedPart ? 6 : 4),
    ) as string[];
    const rowHeight = Math.max(6.8, wrapped.length * 4 + 2.8);

    ensureSpace(rowHeight + 2, drawTableHeader);

    if (shaded) {
      doc.setFillColor(248, 250, 252);
      doc.rect(MARGIN_X, y, CONTENT_WIDTH, rowHeight, "F");
    }

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(MARGIN_X, y + rowHeight, MARGIN_X + CONTENT_WIDTH, y + rowHeight);

    doc.setTextColor(15, 23, 42);
    doc.setFont("helvetica", isService ? "bold" : "normal");
    doc.text(wrapped, isLinkedPart ? xDesc + 3 : xDesc, y + 4.5);

    const showQty = !isService || item.quantity > 1;
    const showUnit = !isService || item.quantity > 1 || item.discountCents > 0;

    doc.setFont("helvetica", "normal");
    doc.setTextColor(51, 65, 85);
    if (showQty) {
      doc.text(safe(formatInteger(item.quantity)), xQtyRight, y + 4.5, { align: "right" });
    }
    if (showUnit) {
      doc.text(safe(formatCurrencyCents(item.unitPriceCents)), xUnitRight, y + 4.5, {
        align: "right",
      });
    }
    if (anyItemHasDiscount) {
      const discText =
        item.discountCents > 0 ? `- ${formatCurrencyCents(item.discountCents)}` : "-";
      doc.text(safe(discText), xDiscRight, y + 4.5, { align: "right" });
    }

    doc.setFont("helvetica", "bold");
    doc.setTextColor(15, 23, 42);
    doc.text(safe(formatCurrencyCents(computeLineNetCents(item))), xSubRight, y + 4.5, {
      align: "right",
    });

    y += rowHeight;
  };

  if (items.length === 0) {
    ensureSpace(10);
    doc.setDrawColor(226, 232, 240);
    doc.rect(MARGIN_X, y, CONTENT_WIDTH, 9, "D");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text("Nenhum item registrado nesta Ordem de Servico.", PAGE_WIDTH / 2, y + 5.7, {
      align: "center",
    });
    y += 12;
  } else {
    for (const [idx, group] of serviceGroups.entries()) {
      drawTableRow(`${idx + 1}. ${group.service.description}`, group.service, {
        isService: true,
        shaded: true,
      });
      for (const part of group.parts) {
        drawTableRow(part.description, part, { isLinkedPart: true });
      }
    }

    if (standaloneParts.length > 0) {
      if (serviceGroups.length > 0) {
        ensureSpace(7, drawTableHeader);
        doc.setFillColor(248, 250, 252);
        doc.rect(MARGIN_X, y, CONTENT_WIDTH, 6.2, "F");
        doc.setDrawColor(226, 232, 240);
        doc.line(MARGIN_X, y + 6.2, MARGIN_X + CONTENT_WIDTH, y + 6.2);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7.5);
        doc.setTextColor(71, 85, 105);
        doc.text("PECAS AVULSAS", xDesc, y + 4.2);
        y += 6.2;
      }
      for (const part of standaloneParts) {
        drawTableRow(part.description, part);
      }
    }
    y += 4;
  }

  // Financial Summary Box
  const summaryRows: Array<{ label: string; value: string; bold?: boolean; separator?: boolean }> =
    [
      { label: "Servicos (Mao de obra)", value: formatCurrencyCents(totals.servicesTotalCents) },
      { label: "Pecas", value: formatCurrencyCents(totals.partsTotalCents) },
    ];
  if (totals.itemsDiscountCents > 0 || totals.orderDiscountCents > 0) {
    summaryRows.push({
      label: "Bruto dos itens",
      value: formatCurrencyCents(totals.grossItemsCents),
      separator: true,
    });
  }
  if (totals.itemsDiscountCents > 0) {
    summaryRows.push({
      label: "Descontos nos itens",
      value: `- ${formatCurrencyCents(totals.itemsDiscountCents)}`,
    });
  }
  if (totals.orderDiscountCents > 0) {
    summaryRows.push({
      label: "Desconto da OS",
      value: `- ${formatCurrencyCents(totals.orderDiscountCents)}`,
    });
  }
  summaryRows.push({
    label: "Total Geral",
    value: formatCurrencyCents(totals.totalCents),
    bold: true,
    separator: true,
  });

  const summaryBoxWidth = 82;
  const summaryBoxX = MARGIN_X + CONTENT_WIDTH - summaryBoxWidth;
  const summaryBoxHeight = 6 + summaryRows.length * 5.2;

  ensureSpace(summaryBoxHeight + 6);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.roundedRect(summaryBoxX, y, summaryBoxWidth, summaryBoxHeight, 1.5, 1.5, "FD");

  let sumY = y + 5;
  for (const row of summaryRows) {
    if (row.separator) {
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.25);
      doc.line(summaryBoxX + 3, sumY - 3.3, summaryBoxX + summaryBoxWidth - 3, sumY - 3.3);
    }
    doc.setFont("helvetica", row.bold ? "bold" : "normal");
    doc.setFontSize(row.bold ? 10 : 8.5);
    doc.setTextColor(row.bold ? 15 : 51, row.bold ? 23 : 65, row.bold ? 42 : 85);
    doc.text(safe(row.label), summaryBoxX + 3.5, sumY);
    doc.text(safe(row.value), summaryBoxX + summaryBoxWidth - 3.5, sumY, { align: "right" });
    sumY += 5.2;
  }

  y += summaryBoxHeight + 5;

  // Observations
  if (order.footerNotes?.trim()) {
    renderTextBlock("OBSERVACOES", order.footerNotes);
  }

  // Page Footers
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(MARGIN_X, PAGE_HEIGHT - 12, MARGIN_X + CONTENT_WIDTH, PAGE_HEIGHT - 12);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(safe(`${primaryName} - OS #${order.id}`), MARGIN_X, PAGE_HEIGHT - 8);
    doc.text(safe(`Pagina ${p} de ${totalPages}`), MARGIN_X + CONTENT_WIDTH, PAGE_HEIGHT - 8, {
      align: "right",
    });
  }

  const blob = doc.output("blob");
  const file = new File([blob], filename, { type: "application/pdf" });
  return { blob, file, filename };
}
