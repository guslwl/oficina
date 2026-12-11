import { jsPDF } from "jspdf";
import type { ServiceOrderPrintLayout } from "../components/print/printLayout";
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
import {
  formatPartCondition,
  formatServiceLocation,
  PART_WARRANTY_WARNING,
} from "../utils/serviceOrderItemDetails";
import type { ServiceOrderDetail, ServiceOrderItem, WorkshopSettings } from "./types";

export const DEFAULT_MOBILE_PDF_LAYOUT: ServiceOrderPrintLayout = "cards";

export interface GeneratedOrderPdf {
  blob: Blob;
  file: File;
  filename: string;
  layout: ServiceOrderPrintLayout;
}

const PAGE_WIDTH = 210;
const PAGE_HEIGHT = 297;
const MARGIN_X = 14;
const MARGIN_TOP = 14;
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

interface PartRowMeasurement {
  descLines: string[];
  metaLine: string;
  netText: string;
  discountText: string | null;
  warningLines: string[];
  height: number;
}

/**
 * Generates a vector A4 PDF using Layout 2 ("Cartões (WhatsApp)") as the default
 * mobile export format: service-grouped cards, high-contrast status/plate badges,
 * and a dark Total Geral footer bar for clear reading on smartphones.
 */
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

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm <= MAX_Y) {
      return;
    }
    doc.addPage();
    y = MARGIN_TOP;
  };

  // Top accent bar (Layout 2 signature: border-t-4 border-t-slate-900)
  doc.setFillColor(15, 23, 42);
  doc.rect(MARGIN_X, y, CONTENT_WIDTH, 2, "F");
  y += 5.5;

  // Canceled banner
  if (order.status === "canceled") {
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.5);
    doc.rect(MARGIN_X, y, CONTENT_WIDTH, 8, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(safe("DOCUMENTO CANCELADO - SEM VALOR OPERACIONAL"), PAGE_WIDTH / 2, y + 5.2, {
      align: "center",
    });
    y += 11.5;
  }

  // Header: Workshop info (left) + Status Pill & OS # (right)
  const legalName = workshop?.legalName?.trim() ?? "";
  const tradeName = workshop?.tradeName?.trim() ?? "";
  const primaryName = tradeName || legalName || "Oficina Mecânica";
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
    workshopLines.push(contactParts.join("  |  "));
  }
  if (workshop?.address?.trim()) {
    workshopLines.push(workshop.address.trim());
  }

  const rightColWidth = 64;
  const leftColWidth = CONTENT_WIDTH - rightColWidth - 6;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  const titleLines = doc.splitTextToSize(safe(primaryName), leftColWidth) as string[];
  doc.text(titleLines, MARGIN_X, y + 5);

  let leftY = y + 5 + titleLines.length * 6;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.2);
  doc.setTextColor(71, 85, 105);
  for (const line of workshopLines) {
    const wrapped = doc.splitTextToSize(safe(line), leftColWidth) as string[];
    doc.text(wrapped, MARGIN_X, leftY);
    leftY += wrapped.length * 4;
  }

  // Right header: "ORDEM DE SERVIÇO" + dark status pill + bold "OS #id" + dates
  const rightEdge = MARGIN_X + CONTENT_WIDTH;
  const statusText = safe(STATUS_LABELS[order.status]);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  const pillWidth = Math.max(20, doc.getTextWidth(statusText) + 6);
  const pillHeight = 5.4;
  const pillX = rightEdge - pillWidth;
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(pillX, y + 0.3, pillWidth, pillHeight, 2.5, 2.5, "F");
  doc.setTextColor(255, 255, 255);
  doc.text(statusText, pillX + pillWidth / 2, y + 4, { align: "center" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(safe("ORDEM DE SERVIÇO"), pillX - 2.5, y + 4, { align: "right" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(safe(`OS #${order.id}`), rightEdge, y + 12.2, { align: "right" });

  const dateLines = [
    `Abertura: ${formatDateTime(order.openedAt)}`,
    ...(order.dueAt ? [`Previsão: ${formatDate(order.dueAt)}`] : []),
    ...(order.completedAt ? [`Conclusão: ${formatDateTime(order.completedAt)}`] : []),
  ];
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  let rightY = y + 16.8;
  for (const dateLine of dateLines) {
    doc.text(safe(dateLine), rightEdge, rightY, { align: "right" });
    rightY += 4;
  }

  y = Math.max(leftY, rightY) + 2;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.35);
  doc.line(MARGIN_X, y, rightEdge, y);
  y += 4.5;

  // Client & Vehicle Cards (2 rounded slate-50 cards)
  const colGap = 4;
  const halfWidth = (CONTENT_WIDTH - colGap) / 2;
  const cardPadX = 3.5;
  const cardInnerWidth = halfWidth - cardPadX * 2;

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
  doc.setFontSize(10.5);
  const clientNameLines = doc.splitTextToSize(safe(client.name), cardInnerWidth) as string[];

  const plateLabel = safe(formatPlate(vehicle.plate));
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  const plateBadgeWidth = Math.max(18, doc.getTextWidth(plateLabel) + 4.5);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  const vehicleModelWidth = Math.max(24, cardInnerWidth - plateBadgeWidth - 3);
  const vehicleModelLines = doc.splitTextToSize(
    safe(`${vehicle.brand} ${vehicle.model}`),
    vehicleModelWidth,
  ) as string[];

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.2);
  const clientDetailLines = clientDetails.flatMap(
    (line) => doc.splitTextToSize(safe(line), cardInnerWidth) as string[],
  );
  const vehicleSpecLines =
    vehicleSpecs.length > 0
      ? (doc.splitTextToSize(safe(vehicleSpecs.join("  |  ")), cardInnerWidth) as string[])
      : [];

  const clientBlockHeight = 9.5 + clientNameLines.length * 4.8 + clientDetailLines.length * 4 + 2.5;
  const vehicleBlockHeight =
    9.5 + Math.max(5.5, vehicleModelLines.length * 4.8) + vehicleSpecLines.length * 4 + 2.5;
  const infoCardHeight = Math.max(20, clientBlockHeight, vehicleBlockHeight);

  ensureSpace(infoCardHeight + 4);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.roundedRect(MARGIN_X, y, halfWidth, infoCardHeight, 2, 2, "FD");
  doc.roundedRect(MARGIN_X + halfWidth + colGap, y, halfWidth, infoCardHeight, 2, 2, "FD");

  // Client card content
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text("CLIENTE", MARGIN_X + cardPadX, y + 4.8);
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(clientNameLines, MARGIN_X + cardPadX, y + 9.8);
  if (clientDetailLines.length > 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.2);
    doc.setTextColor(51, 65, 85);
    doc.text(clientDetailLines, MARGIN_X + cardPadX, y + 9.8 + clientNameLines.length * 4.8);
  }

  // Vehicle card content
  const vehCardX = MARGIN_X + halfWidth + colGap;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text(safe("VEÍCULO"), vehCardX + cardPadX, y + 4.8);
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(vehicleModelLines, vehCardX + cardPadX, y + 9.8);

  // Plate pill badge inside Vehicle card
  const plateBadgeX = vehCardX + halfWidth - cardPadX - plateBadgeWidth;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.roundedRect(plateBadgeX, y + 5.7, plateBadgeWidth, 5.4, 1.2, 1.2, "FD");
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text(plateLabel, plateBadgeX + plateBadgeWidth / 2, y + 9.4, { align: "center" });

  if (vehicleSpecLines.length > 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.2);
    doc.setTextColor(51, 65, 85);
    doc.text(
      vehicleSpecLines,
      vehCardX + cardPadX,
      y + 9.8 + Math.max(5.5, vehicleModelLines.length * 4.8),
    );
  }

  y += infoCardHeight + 4.5;

  // Solicitação do Cliente & Diagnóstico Técnico (Layout 2: left accent bar, 2 columns if both)
  const hasDiagnosis = Boolean(order.diagnosis?.trim());
  const descColWidth = hasDiagnosis ? halfWidth : CONTENT_WIDTH;
  const accentOffset = 3.5;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  const requestLines = doc.splitTextToSize(
    safe(order.description.trim()),
    descColWidth - accentOffset,
  ) as string[];
  const diagnosisLines = hasDiagnosis
    ? (doc.splitTextToSize(
        safe(order.diagnosis?.trim() ?? ""),
        descColWidth - accentOffset,
      ) as string[])
    : [];

  const descBlockHeight = 5 + Math.max(requestLines.length, diagnosisLines.length) * 4.3 + 1;
  ensureSpace(descBlockHeight + 4);

  // Left accent bar (slate-900) + Solicitação
  doc.setFillColor(15, 23, 42);
  doc.rect(MARGIN_X, y, 0.9, descBlockHeight, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  doc.text(safe("SOLICITAÇÃO DO CLIENTE"), MARGIN_X + accentOffset, y + 3.2);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  doc.text(requestLines, MARGIN_X + accentOffset, y + 7.8);

  if (hasDiagnosis) {
    const diagX = MARGIN_X + halfWidth + colGap;
    doc.setFillColor(203, 213, 225);
    doc.rect(diagX, y, 0.9, descBlockHeight, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(safe("DIAGNÓSTICO TÉCNICO"), diagX + accentOffset, y + 3.2);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    doc.text(diagnosisLines, diagX + accentOffset, y + 7.8);
  }

  y += descBlockHeight + 5;

  // Services and Parts — Cards per Service (Layout 2)
  const { serviceGroups, standaloneParts } = groupOrderItems(items);
  const hasAnyDiscount = totals.itemsDiscountCents > 0 || totals.orderDiscountCents > 0;

  ensureSpace(16);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(safe("SERVIÇOS E PEÇAS"), MARGIN_X, y + 3);
  y += 5.5;

  const measurePartRow = (part: ServiceOrderItem): PartRowMeasurement => {
    const netText = safe(formatCurrencyCents(computeLineNetCents(part)));
    const discountText =
      part.discountCents > 0 ? safe(`desc. - ${formatCurrencyCents(part.discountCents)}`) : null;
    const metaLine = safe(
      `${formatInteger(part.quantity)} x ${formatCurrencyCents(part.unitPriceCents)}`,
    );
    const priceColWidth = 34;
    const descWidth = CONTENT_WIDTH - 8 - priceColWidth - 4;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    const descLines = doc.splitTextToSize(safe(part.description), descWidth) as string[];
    const condition = formatPartCondition(part);
    doc.setFontSize(8);
    const warningLines = condition
      ? (doc.splitTextToSize(safe(`${condition}\n${PART_WARRANTY_WARNING}`), descWidth) as string[])
      : [];
    const leftHeight = descLines.length * 4.2 + 4.2 + warningLines.length * 3.8;
    const rightHeight = discountText ? 8.5 : 4.5;
    const height = Math.max(11.5, Math.max(leftHeight, rightHeight) + 3.5);
    return { descLines, metaLine, netText, discountText, warningLines, height };
  };

  const drawPartRow = (measured: PartRowMeasurement, rowTopY: number, drawDivider: boolean) => {
    doc.setFillColor(255, 255, 255);
    doc.rect(MARGIN_X, rowTopY, CONTENT_WIDTH, measured.height, "F");

    if (drawDivider) {
      doc.setDrawColor(241, 245, 249);
      doc.setLineWidth(0.25);
      doc.line(MARGIN_X + 0.3, rowTopY, rightEdge - 0.3, rowTopY);
    }

    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    doc.text(measured.descLines, MARGIN_X + 4, rowTopY + 4.8);

    doc.setFontSize(7.8);
    doc.setTextColor(100, 116, 139);
    const metaY = rowTopY + 4.8 + measured.descLines.length * 4.2;
    doc.text(measured.metaLine, MARGIN_X + 4, metaY);

    if (measured.warningLines.length > 0) {
      doc.setFontSize(8);
      doc.setTextColor(120, 53, 15);
      measured.warningLines.forEach((line, index) => {
        doc.text(line, MARGIN_X + 4, metaY + (index + 1) * 3.8);
      });
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(measured.netText, rightEdge - 4, rowTopY + 5, { align: "right" });

    if (measured.discountText) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(4, 120, 87);
      doc.text(measured.discountText, rightEdge - 4, rowTopY + 9.2, { align: "right" });
    }
  };

  if (items.length === 0) {
    ensureSpace(12);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.roundedRect(MARGIN_X, y, CONTENT_WIDTH, 11, 2, 2, "FD");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(safe("Nenhum item registrado nesta Ordem de Serviço."), PAGE_WIDTH / 2, y + 6.6, {
      align: "center",
    });
    y += 14.5;
  } else {
    for (const [idx, group] of serviceGroups.entries()) {
      const { service, parts } = group;
      const serviceNet = computeLineNetCents(service);
      const serviceGross = service.quantity * service.unitPriceCents;
      const groupTotal =
        serviceNet + parts.reduce((acc, part) => acc + computeLineNetCents(part), 0);

      const badgeText = String(idx + 1).padStart(2, "0");
      const badgeW = 7.5;
      const priceColW = service.discountCents > 0 ? 44 : 30;
      const serviceDescW = CONTENT_WIDTH - 4 - badgeW - 3 - priceColW - 6;

      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      const serviceDescLines = doc.splitTextToSize(
        safe(service.description),
        serviceDescW,
      ) as string[];
      const serviceSubtitle = safe(
        service.quantity > 1
          ? `MÃO DE OBRA - ${formatInteger(service.quantity)} x ${formatCurrencyCents(service.unitPriceCents)}`
          : "MÃO DE OBRA",
      );
      const serviceLocation = formatServiceLocation(service);
      const serviceSubtitleLines = serviceLocation
        ? [safe(serviceLocation), serviceSubtitle]
        : [serviceSubtitle];

      const headerLeftH = serviceDescLines.length * 4.4 + 4.4 + (serviceLocation ? 3.6 : 0);
      const headerRightH = service.discountCents > 0 ? 10 : 5;
      const headerHeight = Math.max(12.5, Math.max(headerLeftH, headerRightH) + 4);

      const measuredParts = parts.map(measurePartRow);
      const partsTotalHeight = measuredParts.reduce((sum, p) => sum + p.height, 0);
      const footerHeight = parts.length > 0 ? 8 : 0;
      const fullCardHeight = headerHeight + partsTotalHeight + footerHeight;

      const fitsSinglePage = fullCardHeight <= MAX_Y - MARGIN_TOP;
      if (fitsSinglePage) {
        ensureSpace(fullCardHeight + 3.5);
      } else {
        ensureSpace(headerHeight + (measuredParts[0]?.height ?? 0) + 4);
      }

      const cardStartY = y;

      // Draw service header (slate-50)
      doc.setFillColor(248, 250, 252);
      doc.rect(MARGIN_X, y, CONTENT_WIDTH, headerHeight, "F");
      if (parts.length > 0) {
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.3);
        doc.line(MARGIN_X, y + headerHeight, rightEdge, y + headerHeight);
      }

      // Numbered dark badge (01, 02...)
      doc.setFillColor(15, 23, 42);
      doc.roundedRect(MARGIN_X + 3.5, y + 3, badgeW, 5.4, 1.2, 1.2, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.8);
      doc.setTextColor(255, 255, 255);
      doc.text(badgeText, MARGIN_X + 3.5 + badgeW / 2, y + 6.7, { align: "center" });

      // Service title & subtitle
      const svcTextX = MARGIN_X + 3.5 + badgeW + 2.8;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text(serviceDescLines, svcTextX, y + 6.3);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text(serviceSubtitleLines, svcTextX, y + 6.3 + serviceDescLines.length * 4.4);

      // Service price (with optional strikethrough gross + emerald discount badge)
      const netText = safe(formatCurrencyCents(serviceNet));
      if (service.discountCents > 0) {
        const discLabel = safe(`- ${formatCurrencyCents(service.discountCents)}`);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7.2);
        const discBadgeW = doc.getTextWidth(discLabel) + 3.2;
        const discBadgeX = rightEdge - 4 - discBadgeW;

        doc.setFillColor(236, 253, 245);
        doc.setDrawColor(167, 243, 208);
        doc.setLineWidth(0.25);
        doc.roundedRect(discBadgeX, y + 2.4, discBadgeW, 4.4, 1, 1, "FD");
        doc.setTextColor(6, 95, 70);
        doc.text(discLabel, discBadgeX + discBadgeW / 2, y + 5.4, { align: "center" });

        const grossText = safe(formatCurrencyCents(serviceGross));
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        const grossW = doc.getTextWidth(grossText);
        const grossRightX = discBadgeX - 2;
        doc.text(grossText, grossRightX, y + 5.4, { align: "right" });
        doc.setDrawColor(148, 163, 184);
        doc.setLineWidth(0.25);
        doc.line(grossRightX - grossW, y + 4.6, grossRightX, y + 4.6);

        doc.setFont("helvetica", "bold");
        doc.setFontSize(9.5);
        doc.setTextColor(15, 23, 42);
        doc.text(netText, rightEdge - 4, y + 10.6, { align: "right" });
      } else {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(9.5);
        doc.setTextColor(15, 23, 42);
        doc.text(netText, rightEdge - 4, y + 6.7, { align: "right" });
      }

      y += headerHeight;

      // Linked parts
      let splitAcrossPages = false;
      for (const [partIdx, measured] of measuredParts.entries()) {
        if (!fitsSinglePage && y + measured.height > MAX_Y) {
          splitAcrossPages = true;
          doc.addPage();
          y = MARGIN_TOP;
        }
        drawPartRow(measured, y, partIdx > 0);
        y += measured.height;
      }

      // Service + parts footer
      if (parts.length > 0) {
        if (!fitsSinglePage && y + footerHeight > MAX_Y) {
          splitAcrossPages = true;
          doc.addPage();
          y = MARGIN_TOP;
        }
        doc.setFillColor(248, 250, 252);
        doc.rect(MARGIN_X, y, CONTENT_WIDTH, footerHeight, "F");
        doc.setDrawColor(241, 245, 249);
        doc.setLineWidth(0.25);
        doc.line(MARGIN_X, y, rightEdge, y);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text(safe("Total do serviço + peças"), MARGIN_X + 4, y + 5.2);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8.5);
        doc.setTextColor(30, 41, 59);
        doc.text(safe(formatCurrencyCents(groupTotal)), rightEdge - 4, y + 5.2, {
          align: "right",
        });
        y += footerHeight;
      }

      // Outer rounded border when kept on a single page
      if (!splitAcrossPages) {
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.35);
        doc.roundedRect(MARGIN_X, cardStartY, CONTENT_WIDTH, y - cardStartY, 2, 2, "D");
      }

      y += 3.5;
    }

    // Standalone parts card
    if (standaloneParts.length > 0) {
      const measuredStandalone = standaloneParts.map(measurePartRow);
      const standaloneHeaderH = 8.5;
      const standaloneTotalH =
        standaloneHeaderH + measuredStandalone.reduce((sum, p) => sum + p.height, 0);
      const fitsSinglePage = standaloneTotalH <= MAX_Y - MARGIN_TOP;

      if (fitsSinglePage) {
        ensureSpace(standaloneTotalH + 3.5);
      } else {
        ensureSpace(standaloneHeaderH + (measuredStandalone[0]?.height ?? 0) + 4);
      }

      const cardStartY = y;
      doc.setFillColor(248, 250, 252);
      doc.rect(MARGIN_X, y, CONTENT_WIDTH, standaloneHeaderH, "F");
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.3);
      doc.line(MARGIN_X, y + standaloneHeaderH, rightEdge, y + standaloneHeaderH);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.5);
      doc.setTextColor(51, 65, 85);
      doc.text(safe("PEÇAS AVULSAS"), MARGIN_X + 4, y + 5.5);
      y += standaloneHeaderH;

      let splitAcrossPages = false;
      for (const [partIdx, measured] of measuredStandalone.entries()) {
        if (!fitsSinglePage && y + measured.height > MAX_Y) {
          splitAcrossPages = true;
          doc.addPage();
          y = MARGIN_TOP;
        }
        drawPartRow(measured, y, partIdx > 0);
        y += measured.height;
      }

      if (!splitAcrossPages) {
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.35);
        doc.roundedRect(MARGIN_X, cardStartY, CONTENT_WIDTH, y - cardStartY, 2, 2, "D");
      }

      y += 3.5;
    }
  }

  y += 1.5;

  // Observations + Totals Card (Layout 2: side by side when observations exist, dark Total Geral footer)
  const notesText = order.footerNotes?.trim() ?? "";
  const summaryRows: Array<{
    label: string;
    value: string;
    accent?: "emerald";
    separator?: boolean;
  }> = [
    { label: "Serviços (Mão de obra)", value: formatCurrencyCents(totals.servicesTotalCents) },
    { label: "Peças", value: formatCurrencyCents(totals.partsTotalCents) },
  ];
  if (hasAnyDiscount) {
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
      accent: "emerald",
    });
  }
  if (totals.orderDiscountCents > 0) {
    summaryRows.push({
      label: "Desconto da OS",
      value: `- ${formatCurrencyCents(totals.orderDiscountCents)}`,
      accent: "emerald",
    });
  }

  const totalsWidth = notesText ? 76 : 84;
  const totalsUpperH = 5 + summaryRows.length * 5.2 + 2;
  const totalsFooterH = 10.5;
  const totalsHeight = totalsUpperH + totalsFooterH;

  let notesLines: string[] = [];
  let notesBoxHeight = 0;
  const notesWidth = CONTENT_WIDTH - totalsWidth - 5;
  if (notesText) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    notesLines = doc.splitTextToSize(safe(notesText), notesWidth - 7) as string[];
    notesBoxHeight = Math.max(20, 9.5 + notesLines.length * 4.2 + 2.5);
  }

  const bottomSectionHeight = Math.max(totalsHeight, notesBoxHeight);
  ensureSpace(bottomSectionHeight + 5);

  if (notesText) {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.roundedRect(MARGIN_X, y, notesWidth, notesBoxHeight, 2, 2, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(safe("OBSERVAÇÕES"), MARGIN_X + 3.5, y + 4.8);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text(notesLines, MARGIN_X + 3.5, y + 9.6);
  }

  // Totals card (slate-50 upper + slate-900 bottom bar)
  const totalsX = rightEdge - totalsWidth;
  doc.setFillColor(248, 250, 252);
  doc.rect(totalsX, y, totalsWidth, totalsUpperH, "F");

  let sumY = y + 5.2;
  for (const row of summaryRows) {
    if (row.separator) {
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.25);
      doc.line(totalsX + 3.5, sumY - 3.3, totalsX + totalsWidth - 3.5, sumY - 3.3);
    }
    doc.setFont("helvetica", row.accent ? "bold" : "normal");
    doc.setFontSize(8.2);
    if (row.accent === "emerald") {
      doc.setTextColor(4, 120, 87);
    } else {
      doc.setTextColor(51, 65, 85);
    }
    doc.text(safe(row.label), totalsX + 3.5, sumY);
    doc.setFont("helvetica", "bold");
    doc.text(safe(row.value), totalsX + totalsWidth - 3.5, sumY, { align: "right" });
    sumY += 5.2;
  }

  // Dark Total Geral footer bar
  const footerBarY = y + totalsUpperH;
  doc.setFillColor(15, 23, 42);
  doc.rect(totalsX, footerBarY, totalsWidth, totalsFooterH, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(255, 255, 255);
  doc.text("TOTAL GERAL", totalsX + 3.5, footerBarY + 6.6);
  doc.setFontSize(11.5);
  doc.text(
    safe(formatCurrencyCents(totals.totalCents)),
    totalsX + totalsWidth - 3.5,
    footerBarY + 6.8,
    {
      align: "right",
    },
  );

  // Outer border for totals card
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.roundedRect(totalsX, y, totalsWidth, totalsHeight, 2, 2, "D");

  // Page Footers
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(MARGIN_X, PAGE_HEIGHT - 12, rightEdge, PAGE_HEIGHT - 12);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      safe(`Documento digital - ${primaryName} - OS #${order.id}`),
      MARGIN_X,
      PAGE_HEIGHT - 8,
    );
    doc.text(safe(`Página ${p} de ${totalPages}`), rightEdge, PAGE_HEIGHT - 8, {
      align: "right",
    });
  }

  const blob = doc.output("blob");
  const file = new File([blob], filename, { type: "application/pdf" });
  return { blob, file, filename, layout: DEFAULT_MOBILE_PDF_LAYOUT };
}
