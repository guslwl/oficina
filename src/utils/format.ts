const LEGACY_PLATE_REGEX = /^[A-Z]{3}[0-9]{4}$/;
const MERCOSUL_PLATE_REGEX = /^[A-Z]{3}[0-9][A-Z][0-9]{2}$/;

/**
 * Normalizes a Brazilian license plate (legacy LLLNNNN or Mercosul LLLNLNN).
 * Strips an optional single hyphen at index 3, trims outer whitespace, and uppercases.
 * Returns null if the input does not match either valid Brazilian format.
 */
export function normalizePlate(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  // Reject non-ASCII or internal spaces
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed.charCodeAt(i) > 127 || trimmed[i] === " ") {
      return null;
    }
  }

  let candidate = trimmed;
  if (candidate.includes("-")) {
    if (candidate.length !== 8 || candidate[3] !== "-") {
      return null;
    }
    candidate = `${candidate.slice(0, 3)}${candidate.slice(4)}`;
    if (candidate.includes("-")) {
      return null;
    }
  }

  if (candidate.length !== 7) {
    return null;
  }

  const upper = candidate.toUpperCase();
  if (LEGACY_PLATE_REGEX.test(upper) || MERCOSUL_PLATE_REGEX.test(upper)) {
    return upper;
  }

  return null;
}

export function isValidPlate(raw: string): boolean {
  return normalizePlate(raw) !== null;
}

/**
 * Formats a normalized 7-char plate for display (e.g. "ABC1234" -> "ABC-1234", "ABC1D23" -> "ABC1D23").
 */
export function formatPlate(plate: string): string {
  const normalized = normalizePlate(plate);
  if (!normalized) {
    return plate.trim().toUpperCase();
  }
  if (LEGACY_PLATE_REGEX.test(normalized)) {
    return `${normalized.slice(0, 3)}-${normalized.slice(3)}`;
  }
  return normalized;
}

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
  timeStyle: "short",
});

const DATE_ONLY_FORMATTER = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short",
});

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) {
    return "—";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return DATE_TIME_FORMATTER.format(date);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) {
    return "—";
  }
  // Handle YYYY-MM-DD cleanly without timezone off-by-one shift
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [year, month, day] = iso.split("-");
    return `${day}/${month}/${year}`;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return DATE_ONLY_FORMATTER.format(date);
}

export function toOptionalTrimmed(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
