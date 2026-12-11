import type {
  ServiceHistorySuggestion,
  ServiceOrderItem,
  ServiceOrderItemInput,
  ServiceOrderTotals,
  ServicePosition,
  ServiceSide,
} from "../../types/serviceOrder";
import {
  centsToInputValue,
  computeServiceOrderTotals,
  parseCurrencyToCents,
} from "../../utils/money";

export interface DraftPartRow {
  localKey: string;
  description: string;
  quantity: string;
  unitPrice: string;
  discount: string;
  customerSupplied?: boolean;
  isUsed?: boolean;
}

export interface DraftServiceGroup {
  localKey: string;
  description: string;
  laborPrice: string;
  discount: string;
  parts: DraftPartRow[];
  side?: ServiceSide | null;
  position?: ServicePosition | null;
}

export interface DraftItemsState {
  services: DraftServiceGroup[];
  standaloneParts: DraftPartRow[];
}

export interface GroupedServiceOrderItems {
  serviceGroups: Array<{
    service: ServiceOrderItem;
    parts: ServiceOrderItem[];
  }>;
  standaloneParts: ServiceOrderItem[];
}

let keyCounter = 0;
function nextLocalKey(prefix: string): string {
  keyCounter += 1;
  return `${prefix}-${Date.now()}-${keyCounter}`;
}

export function createEmptyPartRow(): DraftPartRow {
  return {
    localKey: nextLocalKey("part"),
    description: "",
    quantity: "1",
    unitPrice: "0,00",
    discount: "0,00",
  };
}

export function createEmptyServiceGroup(): DraftServiceGroup {
  return {
    localKey: nextLocalKey("svc"),
    description: "",
    laborPrice: "0,00",
    discount: "0,00",
    parts: [],
  };
}

export function createInitialDraftItemsState(): DraftItemsState {
  return {
    services: [createEmptyServiceGroup()],
    standaloneParts: [],
  };
}

export function groupOrderItems(items: ServiceOrderItem[]): GroupedServiceOrderItems {
  const services = items.filter((item) => item.kind === "service");
  const serviceIdSet = new Set(services.map((svc) => svc.id));
  const partsByParent = new Map<number, ServiceOrderItem[]>();
  const standaloneParts: ServiceOrderItem[] = [];

  for (const item of items) {
    if (item.kind !== "part") {
      continue;
    }
    const parentId = item.parentItemId ?? null;
    if (parentId !== null && serviceIdSet.has(parentId)) {
      const existing = partsByParent.get(parentId) ?? [];
      existing.push(item);
      partsByParent.set(parentId, existing);
    } else {
      standaloneParts.push(item);
    }
  }

  return {
    serviceGroups: services.map((service) => ({
      service,
      parts: partsByParent.get(service.id) ?? [],
    })),
    standaloneParts,
  };
}

export function itemsToDraftState(items: ServiceOrderItem[]): DraftItemsState {
  const { serviceGroups, standaloneParts } = groupOrderItems(items);
  const toDraftPart = (part: ServiceOrderItem): DraftPartRow => ({
    localKey: nextLocalKey(`part-${part.id}`),
    description: part.description,
    quantity: String(part.quantity),
    unitPrice: centsToInputValue(part.unitPriceCents),
    discount: centsToInputValue(part.discountCents),
    customerSupplied: part.customerSupplied ?? false,
    isUsed: part.isUsed ?? false,
  });

  return {
    services: serviceGroups.map(({ service, parts }) => ({
      localKey: nextLocalKey(`svc-${service.id}`),
      description: service.description,
      laborPrice: centsToInputValue(service.quantity * service.unitPriceCents),
      discount: centsToInputValue(service.discountCents),
      side: service.side ?? null,
      position: service.position ?? null,
      parts: parts.map(toDraftPart),
    })),
    standaloneParts: standaloneParts.map(toDraftPart),
  };
}

function parsePartRow(
  part: DraftPartRow,
  parentItemIndex: number | null,
): ServiceOrderItemInput | string {
  if (!part.description.trim()) {
    return "Informe a descrição de todas as peças adicionadas.";
  }
  const qty = Number.parseInt(part.quantity, 10);
  if (!Number.isFinite(qty) || qty <= 0) {
    return `Quantidade inválida para a peça "${part.description}".`;
  }
  const unitPriceCents = parseCurrencyToCents(part.unitPrice);
  if (unitPriceCents === null || unitPriceCents < 0) {
    return `Valor unitário inválido para a peça "${part.description}".`;
  }
  const discountCents = parseCurrencyToCents(part.discount);
  if (discountCents === null || discountCents < 0) {
    return `Desconto inválido para a peça "${part.description}".`;
  }
  if (discountCents > qty * unitPriceCents) {
    return `Desconto da peça "${part.description}" não pode ultrapassar o valor bruto.`;
  }
  return {
    kind: "part",
    description: part.description.trim(),
    quantity: qty,
    unitPriceCents,
    discountCents,
    parentItemId: null,
    parentItemIndex,
    ...(part.customerSupplied && { customerSupplied: true }),
    ...(part.isUsed && { isUsed: true }),
  };
}

export function draftStateToItemInputs(draft: DraftItemsState): ServiceOrderItemInput[] | string {
  const inputs: ServiceOrderItemInput[] = [];

  for (const svc of draft.services) {
    const isSingleBlankDefault =
      draft.services.length === 1 &&
      svc.description.trim() === "" &&
      svc.parts.length === 0 &&
      !svc.side &&
      !svc.position &&
      parseCurrencyToCents(svc.laborPrice) === 0 &&
      parseCurrencyToCents(svc.discount) === 0;

    if (isSingleBlankDefault) {
      continue;
    }

    if (!svc.description.trim()) {
      return "Informe a descrição de todos os serviços adicionados.";
    }

    const laborPriceCents = parseCurrencyToCents(svc.laborPrice);
    if (laborPriceCents === null || laborPriceCents < 0) {
      return `Valor de mão de obra inválido para "${svc.description}".`;
    }

    const discountCents = parseCurrencyToCents(svc.discount);
    if (discountCents === null || discountCents < 0) {
      return `Desconto inválido para "${svc.description}".`;
    }

    if (discountCents > laborPriceCents) {
      return `Desconto de "${svc.description}" não pode ultrapassar o valor da mão de obra.`;
    }

    const serviceIndex = inputs.length;
    inputs.push({
      kind: "service",
      description: svc.description.trim(),
      quantity: 1,
      unitPriceCents: laborPriceCents,
      discountCents,
      parentItemId: null,
      parentItemIndex: null,
      ...(svc.side && { side: svc.side }),
      ...(svc.position && { position: svc.position }),
    });

    for (const part of svc.parts) {
      const parsedPart = parsePartRow(part, serviceIndex);
      if (typeof parsedPart === "string") {
        return parsedPart;
      }
      inputs.push(parsedPart);
    }
  }

  for (const part of draft.standaloneParts) {
    const parsedPart = parsePartRow(part, null);
    if (typeof parsedPart === "string") {
      return parsedPart;
    }
    inputs.push(parsedPart);
  }

  return inputs;
}

export function computeDraftPartNetCents(part: DraftPartRow): number {
  const qty = Math.max(0, Number.parseInt(part.quantity, 10) || 0);
  const unitPriceCents = Math.max(0, parseCurrencyToCents(part.unitPrice) ?? 0);
  const gross = qty * unitPriceCents;
  const discountCents = Math.min(Math.max(0, parseCurrencyToCents(part.discount) ?? 0), gross);
  return Math.max(0, gross - discountCents);
}

export function computeDraftServiceNetCents(service: DraftServiceGroup): number {
  const labor = Math.max(0, parseCurrencyToCents(service.laborPrice) ?? 0);
  const discount = Math.min(Math.max(0, parseCurrencyToCents(service.discount) ?? 0), labor);
  return Math.max(0, labor - discount);
}

export function computeDraftTotals(
  draft: DraftItemsState,
  orderDiscountStr: string,
): ServiceOrderTotals {
  const flatItems: Array<{
    kind: "service" | "part";
    quantity: number;
    unitPriceCents: number;
    discountCents: number;
  }> = [];

  for (const svc of draft.services) {
    const labor = Math.max(0, parseCurrencyToCents(svc.laborPrice) ?? 0);
    const discount = Math.min(Math.max(0, parseCurrencyToCents(svc.discount) ?? 0), labor);
    flatItems.push({
      kind: "service",
      quantity: 1,
      unitPriceCents: labor,
      discountCents: discount,
    });
    for (const part of svc.parts) {
      const qty = Math.max(0, Number.parseInt(part.quantity, 10) || 0);
      const unitPriceCents = Math.max(0, parseCurrencyToCents(part.unitPrice) ?? 0);
      const gross = qty * unitPriceCents;
      const partDisc = Math.min(Math.max(0, parseCurrencyToCents(part.discount) ?? 0), gross);
      flatItems.push({
        kind: "part",
        quantity: qty,
        unitPriceCents,
        discountCents: partDisc,
      });
    }
  }

  for (const part of draft.standaloneParts) {
    const qty = Math.max(0, Number.parseInt(part.quantity, 10) || 0);
    const unitPriceCents = Math.max(0, parseCurrencyToCents(part.unitPrice) ?? 0);
    const gross = qty * unitPriceCents;
    const partDisc = Math.min(Math.max(0, parseCurrencyToCents(part.discount) ?? 0), gross);
    flatItems.push({
      kind: "part",
      quantity: qty,
      unitPriceCents,
      discountCents: partDisc,
    });
  }

  return computeServiceOrderTotals(flatItems, parseCurrencyToCents(orderDiscountStr) ?? 0);
}

export type ServiceHistoryImportMode = "replace" | "append_parts";

export function serviceGroupHasExistingData(service: DraftServiceGroup): boolean {
  if (service.parts.length > 0) {
    return true;
  }
  if ((parseCurrencyToCents(service.laborPrice) ?? 0) > 0) {
    return true;
  }
  if ((parseCurrencyToCents(service.discount) ?? 0) > 0) {
    return true;
  }
  return false;
}

export function applyServiceHistorySuggestion(
  service: DraftServiceGroup,
  suggestion: ServiceHistorySuggestion,
  mode: ServiceHistoryImportMode = "replace",
): DraftServiceGroup {
  const importedParts: DraftPartRow[] = suggestion.parts.map((part) => ({
    localKey: nextLocalKey("part"),
    description: part.description,
    quantity: String(part.quantity),
    unitPrice: centsToInputValue(part.unitPriceCents),
    discount: "0,00",
  }));

  if (mode === "append_parts") {
    const existingLaborCents = parseCurrencyToCents(service.laborPrice) ?? 0;
    return {
      ...service,
      description: suggestion.description,
      laborPrice:
        existingLaborCents > 0 ? service.laborPrice : centsToInputValue(suggestion.laborPriceCents),
      parts: [...service.parts, ...importedParts],
    };
  }

  return {
    ...service,
    description: suggestion.description,
    laborPrice: centsToInputValue(suggestion.laborPriceCents),
    discount: "0,00",
    parts: importedParts,
  };
}
