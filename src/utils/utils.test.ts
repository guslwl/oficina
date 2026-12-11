import { describe, expect, it } from "vitest";
import {
  createEmptyPartRow,
  createInitialDraftItemsState,
  draftStateToItemInputs,
} from "../components/serviceOrders/serviceOrderDraft";
import { capitalizeFieldWords } from "./capitalizeFieldWords";
import {
  formatCpfCnpj,
  formatDate,
  formatDateTime,
  formatInteger,
  formatPhone,
  formatPlate,
  formatPrintTimestamp,
  isValidCnpj,
  isValidCpf,
  isValidCpfCnpj,
  isValidEmail,
  isValidPhone,
  isValidPlate,
  normalizePlate,
  parseMileageInput,
  toOptionalTrimmed,
} from "./format";
import {
  centsToInputValue,
  computeLineNetCents,
  computeServiceOrderTotals,
  formatCurrencyCents,
  parseCurrencyToCents,
} from "./money";

describe("word capitalization", () => {
  it.each([
    ["  revisão  de óleo ABS 5w30", "  Revisão  de Óleo ABS 5w30"],
    ["joão DA silva e maria dos santos", "João da Silva e Maria dos Santos"],
    ["bucha COM anel para motor e eixo", "Bucha com Anel para Motor e Eixo"],
    ["troca:  filtro novo; óleo", "Troca:  filtro Novo; óleo"],
    ["joão d'ávila-silva", "João D'ávila-silva"],
    [
      "revisão (lado (mais frio) esquerdo) e ajuste",
      "Revisão (lado (mais frio) esquerdo) e Ajuste",
    ],
    ["revisão (lado esquerdo", "Revisão (lado esquerdo"],
    ["troca: COM garantia (Peça DE estoque)", "Troca: COM Garantia (Peça DE estoque)"],
  ])("formats %j as %j", (input, expected) => {
    expect(capitalizeFieldWords(input)).toBe(expected);
    expect(capitalizeFieldWords(expected)).toBe(expected);
  });
});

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
    expect(parseCurrencyToCents("1.200")).toBe(120000);
    expect(parseCurrencyToCents("12.500")).toBe(1250000);
    expect(parseCurrencyToCents("1.234.567")).toBe(123456700);
    expect(parseCurrencyToCents("R$ 1.200")).toBe(120000);
    expect(parseCurrencyToCents("10.5")).toBe(1050);
    expect(parseCurrencyToCents("150.00")).toBe(15000);
    expect(parseCurrencyToCents("10,120")).toBe(1012);
    expect(parseCurrencyToCents("10.50.00")).toBeNull();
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
    expect(formatPrintTimestamp(new Date(2026, 11, 8, 8, 6))).toBe("08/12/2026 às 08:06");
    expect(formatPrintTimestamp(new Date("invalid"))).toBe("—");
    expect(toOptionalTrimmed("   ")).toBeNull();
    expect(toOptionalTrimmed("  ok  ")).toBe("ok");
  });
});

describe("document, contact, and mileage utilities", () => {
  it("formats CPF and CNPJ strings and preserves invalid lengths trimmed", () => {
    expect(formatCpfCnpj(null)).toBe("");
    expect(formatCpfCnpj(undefined)).toBe("");
    expect(formatCpfCnpj("")).toBe("");
    expect(formatCpfCnpj("   ")).toBe("");
    expect(formatCpfCnpj("52998224725")).toBe("529.982.247-25");
    expect(formatCpfCnpj(" 529.982.247-25 ")).toBe("529.982.247-25");
    expect(formatCpfCnpj("11222333000181")).toBe("11.222.333/0001-81");
    expect(formatCpfCnpj(" 11.222.333/0001-81 ")).toBe("11.222.333/0001-81");
    expect(formatCpfCnpj("  12345  ")).toBe("12345");
  });

  it("formats 10- and 11-digit phones and preserves other lengths trimmed", () => {
    expect(formatPhone(null)).toBe("");
    expect(formatPhone(undefined)).toBe("");
    expect(formatPhone("")).toBe("");
    expect(formatPhone("   ")).toBe("");
    expect(formatPhone("1133445566")).toBe("(11) 3344-5566");
    expect(formatPhone("11987654321")).toBe("(11) 98765-4321");
    expect(formatPhone(" 11 98765-4321 ")).toBe("(11) 98765-4321");
    expect(formatPhone("  0800 123  ")).toBe("0800 123");
  });

  it("validates CPF, CNPJ, and combined CPF/CNPJ check digits", () => {
    expect(isValidCpf("52998224725")).toBe(true);
    expect(isValidCpf("529.982.247-25")).toBe(true);
    expect(isValidCpf("12345678909")).toBe(true);
    expect(isValidCpf("52998224726")).toBe(false);
    expect(isValidCpf("11111111111")).toBe(false);
    expect(isValidCpf("000.000.000-00")).toBe(false);
    expect(isValidCpf("1234567890")).toBe(false);
    expect(isValidCpf("52998224725a")).toBe(false);
    expect(isValidCpf("")).toBe(false);

    expect(isValidCnpj("11222333000181")).toBe(true);
    expect(isValidCnpj("11.222.333/0001-81")).toBe(true);
    expect(isValidCnpj("11444777000161")).toBe(true);
    expect(isValidCnpj("11222333000182")).toBe(false);
    expect(isValidCnpj("00000000000000")).toBe(false);
    expect(isValidCnpj("11.111.111/1111-11")).toBe(false);
    expect(isValidCnpj("1122233300018")).toBe(false);
    expect(isValidCnpj("11222333000181a")).toBe(false);
    expect(isValidCnpj("")).toBe(false);

    expect(isValidCpfCnpj("529.982.247-25")).toBe(true);
    expect(isValidCpfCnpj("11.222.333/0001-81")).toBe(true);
    expect(isValidCpfCnpj("529.982.247-26")).toBe(false);
    expect(isValidCpfCnpj("11.222.333/0001-82")).toBe(false);
    expect(isValidCpfCnpj("123456789012")).toBe(false);
  });

  it("validates phone numbers and email addresses", () => {
    expect(isValidPhone("1133445566")).toBe(true);
    expect(isValidPhone("(11) 3344-5566")).toBe(true);
    expect(isValidPhone("11987654321")).toBe(true);
    expect(isValidPhone("(11) 98765-4321")).toBe(true);
    expect(isValidPhone("abc")).toBe(false);
    expect(isValidPhone("11987654321abc")).toBe(false);
    expect(isValidPhone("123456789")).toBe(false);
    expect(isValidPhone("123456789012")).toBe(false);
    expect(isValidPhone("")).toBe(false);

    expect(isValidEmail("contato@oficina.com")).toBe(true);
    expect(isValidEmail("mecanico.chefe+os@auto.com.br")).toBe(true);
    expect(isValidEmail("  contato@oficina.com  ")).toBe(true);
    expect(isValidEmail("")).toBe(false);
    expect(isValidEmail("sem-arroba.com")).toBe(false);
    expect(isValidEmail("contato@")).toBe(false);
    expect(isValidEmail("@oficina.com")).toBe(false);
    expect(isValidEmail("contato@oficina")).toBe(false);
    expect(isValidEmail("contato@.oficina.com")).toBe(false);
    expect(isValidEmail("contato@oficina.com.")).toBe(false);
    expect(isValidEmail("contato@oficina..com")).toBe(false);
    expect(isValidEmail("contato @oficina.com")).toBe(false);
    expect(isValidEmail("contato@oficina .com")).toBe(false);
  });

  it("parses and formats vehicle mileage integers cleanly", () => {
    expect(parseMileageInput("45.000")).toBe(45000);
    expect(parseMileageInput("45 000")).toBe(45000);
    expect(parseMileageInput("45000")).toBe(45000);
    expect(parseMileageInput("0")).toBe(0);
    expect(parseMileageInput("1.234.567")).toBe(1234567);
    expect(parseMileageInput("9.999.999")).toBe(9999999);

    expect(parseMileageInput("")).toBeNull();
    expect(parseMileageInput("   ")).toBeNull();
    expect(parseMileageInput("-100")).toBeNull();
    expect(parseMileageInput("45,5")).toBeNull();
    expect(parseMileageInput("45,000")).toBeNull();
    expect(parseMileageInput("45.5")).toBeNull();
    expect(parseMileageInput("45.12")).toBeNull();
    expect(parseMileageInput("45km")).toBeNull();
    expect(parseMileageInput("abc")).toBeNull();
    expect(parseMileageInput("10000000")).toBeNull();
    expect(parseMileageInput("10.000.000")).toBeNull();

    expect(formatInteger(0)).toBe("0");
    expect(formatInteger(45000)).toBe("45.000");
    expect(formatInteger(1234567)).toBe("1.234.567");
    expect(formatInteger(-1500)).toBe("-1.500");
  });
});

describe("serviceOrderDraft standalone parts", () => {
  it("ignores untouched initial service placeholder when standalone parts exist", () => {
    const draft = createInitialDraftItemsState();
    const part = createEmptyPartRow();
    part.description = "Filtro de óleo";
    part.quantity = "2";
    part.unitPrice = "45,00";
    draft.standaloneParts.push(part);

    const parsed = draftStateToItemInputs(draft);
    expect(parsed).toEqual([
      {
        kind: "part",
        description: "Filtro de óleo",
        quantity: 2,
        unitPriceCents: 4500,
        discountCents: 0,
        parentItemId: null,
        parentItemIndex: null,
      },
    ]);
  });

  it("still requires description if the single blank service has modified labor or discount", () => {
    const draftWithLabor = createInitialDraftItemsState();
    draftWithLabor.services[0].laborPrice = "100,00";
    const part = createEmptyPartRow();
    part.description = "Filtro de óleo";
    draftWithLabor.standaloneParts.push(part);

    expect(draftStateToItemInputs(draftWithLabor)).toBe(
      "Informe a descrição de todos os serviços adicionados.",
    );

    const draftWithDiscount = createInitialDraftItemsState();
    draftWithDiscount.services[0].discount = "10,00";
    draftWithDiscount.standaloneParts.push(part);

    expect(draftStateToItemInputs(draftWithDiscount)).toBe(
      "Informe a descrição de todos os serviços adicionados.",
    );
  });
});
