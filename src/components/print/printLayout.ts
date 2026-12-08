export type ServiceOrderPrintLayout = "classic" | "cards" | "minimal";

export const DEFAULT_PRINT_LAYOUT: ServiceOrderPrintLayout = "classic";

export interface PrintLayoutOption {
  id: ServiceOrderPrintLayout;
  label: string;
  shortDescription: string;
}

export const PRINT_LAYOUT_OPTIONS: readonly PrintLayoutOption[] = [
  {
    id: "classic",
    label: "Clássico Limpo",
    shortDescription: "Tabela limpa em tons neutros (ideal para P&B)",
  },
  {
    id: "cards",
    label: "Cartões (WhatsApp)",
    shortDescription: "Blocos por serviço com leitura fácil no celular",
  },
  {
    id: "minimal",
    label: "Executivo Minimalista",
    shortDescription: "Compacto em 3 colunas para caber em 1 página",
  },
];

const PRINT_LAYOUT_STORAGE_KEY = "oficina:print-layout";

function isValidPrintLayout(value: unknown): value is ServiceOrderPrintLayout {
  return value === "classic" || value === "cards" || value === "minimal";
}

export function loadSavedPrintLayout(): ServiceOrderPrintLayout {
  try {
    const stored = window.localStorage.getItem(PRINT_LAYOUT_STORAGE_KEY);
    return isValidPrintLayout(stored) ? stored : DEFAULT_PRINT_LAYOUT;
  } catch {
    return DEFAULT_PRINT_LAYOUT;
  }
}

export function savePrintLayout(layout: ServiceOrderPrintLayout): void {
  try {
    window.localStorage.setItem(PRINT_LAYOUT_STORAGE_KEY, layout);
  } catch {
    // Ignore storage unavailability (e.g. private mode / restricted environments)
  }
}
