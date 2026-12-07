import type { ServiceOrderItemKind, ServiceOrderTotals } from "../types/serviceOrder";

export interface CalculableLineItem {
  kind: ServiceOrderItemKind;
  quantity: number;
  unitPriceCents: number;
  discountCents?: number | null;
}

const BRL_FORMATTER = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

/**
 * Formats an integer cents value into BRL currency (e.g. 15000 -> "R$ 150,00").
 */
export function formatCurrencyCents(cents: number): string {
  const safeCents = Number.isFinite(cents) ? Math.trunc(cents) : 0;
  return BRL_FORMATTER.format(safeCents / 100);
}

/**
 * Formats integer cents to plain decimal string for inputs (e.g. 15000 -> "150,00").
 */
export function centsToInputValue(cents: number): string {
  const safeCents = Number.isFinite(cents) ? Math.trunc(cents) : 0;
  const sign = safeCents < 0 ? "-" : "";
  const abs = Math.abs(safeCents);
  const reais = Math.trunc(abs / 100);
  const remainder = abs % 100;
  return `${sign}${reais},${String(remainder).padStart(2, "0")}`;
}

/**
 * Parses a BRL / decimal string into integer cents without floating-point drift.
 * Accepts "150,00", "1.250,50", "1.200", "R$ 150,00", "150.00", "150".
 * Returns null if invalid or negative.
 */
export function parseCurrencyToCents(raw: string): number | null {
  const cleaned = raw
    .trim()
    .replace(/^R\$\s*/i, "")
    .replace(/\s+/g, "");
  if (!cleaned) {
    return 0;
  }
  if (cleaned.startsWith("-")) {
    return null;
  }

  let normalized = cleaned;
  const hasComma = normalized.includes(",");
  const hasDot = normalized.includes(".");

  if (hasComma && hasDot) {
    const lastComma = normalized.lastIndexOf(",");
    const lastDot = normalized.lastIndexOf(".");
    if (lastComma > lastDot) {
      // pt-BR format: 1.250,50
      normalized = normalized.replace(/\./g, "").replace(",", ".");
    } else {
      // en-US format: 1,250.50
      normalized = normalized.replace(/,/g, "");
    }
  } else if (hasComma) {
    normalized = normalized.replace(",", ".");
  } else if (hasDot && /^\d{1,3}(\.\d{3})+$/.test(normalized)) {
    // pt-BR thousands separator without decimals: "1.200", "12.500", "1.234.567"
    normalized = normalized.replace(/\./g, "");
  }

  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    return null;
  }

  const [wholePart, fracPart = ""] = normalized.split(".");
  if (fracPart.length > 2) {
    // Reject ambiguous >2 decimal places or truncate? Better reject >2 decimals to avoid silent loss, or check if trailing zeros.
    const extra = fracPart.slice(2);
    if (!/^0+$/.test(extra)) {
      return null;
    }
  }

  const reais = Number.parseInt(wholePart, 10);
  const centStr = fracPart.slice(0, 2).padEnd(2, "0");
  const cents = Number.parseInt(centStr, 10);

  if (!Number.isSafeInteger(reais) || !Number.isSafeInteger(cents)) {
    return null;
  }

  const total = reais * 100 + cents;
  return Number.isSafeInteger(total) ? total : null;
}

/**
 * Computes line net total in integer cents.
 */
export function computeLineNetCents(item: CalculableLineItem): number {
  const qty = Math.max(0, Math.trunc(item.quantity));
  const unit = Math.max(0, Math.trunc(item.unitPriceCents));
  const gross = qty * unit;
  const discount = Math.min(gross, Math.max(0, Math.trunc(item.discountCents ?? 0)));
  return gross - discount;
}

/**
 * Computes full ServiceOrderTotals strictly using integer-cent arithmetic.
 */
export function computeServiceOrderTotals(
  items: readonly CalculableLineItem[],
  orderDiscountCents = 0,
): ServiceOrderTotals {
  let grossItemsCents = 0;
  let itemsDiscountCents = 0;
  let servicesTotalCents = 0;
  let partsTotalCents = 0;

  for (const item of items) {
    const qty = Math.max(0, Math.trunc(item.quantity));
    const unit = Math.max(0, Math.trunc(item.unitPriceCents));
    const gross = qty * unit;
    const discount = Math.min(gross, Math.max(0, Math.trunc(item.discountCents ?? 0)));
    const net = gross - discount;

    grossItemsCents += gross;
    itemsDiscountCents += discount;
    if (item.kind === "service") {
      servicesTotalCents += net;
    } else {
      partsTotalCents += net;
    }
  }

  const itemsSubtotalCents = grossItemsCents - itemsDiscountCents;
  const safeOrderDiscount = Math.max(0, Math.trunc(orderDiscountCents));
  const totalCents = Math.max(0, itemsSubtotalCents - safeOrderDiscount);

  return {
    grossItemsCents,
    itemsDiscountCents,
    itemsSubtotalCents,
    orderDiscountCents: safeOrderDiscount,
    totalCents,
    servicesTotalCents,
    partsTotalCents,
  };
}
