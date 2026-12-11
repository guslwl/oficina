import type { ServiceOrderItemDetails, ServicePosition, ServiceSide } from "../types/serviceOrder";

export const SERVICE_SIDE_OPTIONS = {
  right: "Direito",
  left: "Esquerdo",
  both: "Ambos",
} satisfies Record<ServiceSide, string>;

export const SERVICE_POSITION_OPTIONS = {
  front: "Dianteiro",
  rear: "Traseiro",
} satisfies Record<ServicePosition, string>;

export const PART_WARRANTY_WARNING = "Esta peça não será coberta pela garantia da oficina.";

export function formatServiceLocation({ side, position }: ServiceOrderItemDetails): string {
  const sideLabel = side === "both" ? "Ambos os lados" : side && SERVICE_SIDE_OPTIONS[side];
  const positionLabel = position && SERVICE_POSITION_OPTIONS[position];
  return [sideLabel, positionLabel].filter(Boolean).join(" · ");
}

export function formatPartCondition(
  { customerSupplied, isUsed }: ServiceOrderItemDetails,
  compact = false,
): string {
  return [
    customerSupplied && (compact ? "Fornecida pelo cliente" : "Peça fornecida pelo cliente"),
    isUsed && (compact ? "Usada" : "Peça usada"),
  ]
    .filter(Boolean)
    .join(" · ");
}
