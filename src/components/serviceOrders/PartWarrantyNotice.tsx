import type { ServiceOrderItemDetails } from "../../types/serviceOrder";
import { formatPartCondition, PART_WARRANTY_WARNING } from "../../utils/serviceOrderItemDetails";

export function PartWarrantyNotice({ part }: { part: ServiceOrderItemDetails }) {
  const condition = formatPartCondition(part);
  if (!condition) {
    return null;
  }

  return (
    <span className="mt-1 block break-words border-l-2 border-amber-600 bg-amber-50 px-2 py-1 text-xs font-normal text-amber-950 print:border-black print:bg-transparent print:text-black">
      <strong className="block">{condition}</strong>
      {PART_WARRANTY_WARNING}
    </span>
  );
}
