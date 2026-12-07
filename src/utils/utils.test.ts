import { describe, expect, it } from "vitest";
import {
  formatDate,
  formatDateTime,
  formatPlate,
  isValidPlate,
  normalizePlate,
  toOptionalTrimmed,
} from "./format";
import {
  centsToInputValue,
  computeLineNetCents,
  computeServiceOrderTotals,
  formatCurrencyCents,
  parseCurrencyToCents,
} from "./money";

describe("money utilities", () => {
  it("formats integer cents into BRL currency", () => {
    expect(formatCurrencyCents(0)).toMatch(/R\$\s*0,00/);
    expect(formatCurrencyCents(15000)).toMatch(/R\$\s*150,00/);
    expect(formatCurrencyCents(125099)).toMatch(/R\$\s*1\.250,99/);
  });

  it("converts cents to input string and parses BRL/decimal strings cleanly", () => {
    expect(centsToInputValue(15050)).toBe("150,50");
    expect(parseCurrencyToCents("150,00")).toBe(15000);
    expect(parseCurrencyToCents("R$ 1.250,75")).toBe(125075);
    expect(parseCurrencyToCents("99.90")).toBe(9990);
    expect(parseCurrencyToCents("42")).toBe(4200);
    expect(parseCurrencyToCents("")).toBe(0);
    expect(parseCurrencyToCents("-10,00")).toBeNull();
    expect(parseCurrencyToCents("abc")).toBeNull();
  });

  it("computes line net and ServiceOrderTotals strictly in integer cents", () => {
    expect(
      computeLineNetCents({
        kind: "service",
        quantity: 2,
        unitPriceCents: 12000,
        discountCents: 1500,
      }),
    ).toBe(22500);

    const totals = computeServiceOrderTotals(
      [
        { kind: "service", quantity: 1, unitPriceCents: 20000, discountCents: 2000 },
        { kind: "part", quantity: 3, unitPriceCents: 5000, discountCents: 500 },
      ],
      1000,
    );

    expect(totals).toEqual({
      grossItemsCents: 35000,
      itemsDiscountCents: 2500,
      itemsSubtotalCents: 32500,
      orderDiscountCents: 1000,
      totalCents: 31500,
      servicesTotalCents: 18000,
      partsTotalCents: 14500,
    });
  });
});

describe("plate and date format utilities", () => {
  it("normalizes valid legacy and Mercosul plates and rejects invalid ones", () => {
    expect(normalizePlate("abc1234")).toBe("ABC1234");
    expect(normalizePlate("  abc-1d23 ")).toBe("ABC1D23");
    expect(normalizePlate("ABC-1234")).toBe("ABC1234");
    expect(isValidPlate("XYZ9K12")).toBe(true);

    expect(normalizePlate("")).toBeNull();
    expect(normalizePlate("AB1234")).toBeNull();
    expect(normalizePlate("ABCD123")).toBeNull();
    expect(normalizePlate("ABC12D3")).toBeNull();
    expect(normalizePlate("ABC--1234")).toBeNull();
    expect(normalizePlate("A-BC1234")).toBeNull();
    expect(normalizePlate("1234567")).toBeNull();
    expect(normalizePlate("ÁBC1234")).toBeNull();
    expect(isValidPlate("INVALID")).toBe(false);
  });

  it("formats legacy plates with hyphen and Mercosul without hyphen", () => {
    expect(formatPlate("ABC1234")).toBe("ABC-1234");
    expect(formatPlate("ABC1D23")).toBe("ABC1D23");
  });

  it("formats dates and optional trimmed strings", () => {
    expect(formatDate("2026-12-07")).toBe("07/12/2026");
    expect(formatDate(null)).toBe("—");
    expect(formatDateTime(null)).toBe("—");
    expect(formatDateTime("2026-12-07T15:30:00Z")).toContain("2026");
    expect(toOptionalTrimmed("   ")).toBeNull();
    expect(toOptionalTrimmed("  ok  ")).toBe("ok");
  });
});
