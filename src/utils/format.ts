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

const TIME_ONLY_FORMATTER = new Intl.DateTimeFormat("pt-BR", {
  hour: "2-digit",
  minute: "2-digit",
});

export function formatPrintTimestamp(date: Date = new Date()): string {
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return `${DATE_ONLY_FORMATTER.format(date)} às ${TIME_ONLY_FORMATTER.format(date)}`;
}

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

const INTEGER_FORMATTER = new Intl.NumberFormat("pt-BR");
const MAX_MILEAGE = 9_999_999;
const EMAIL_REGEX = /^[^\s@]+@([^\s@.]+\.)+[^\s@.]+$/;
const CPF_WEIGHTS_1 = [10, 9, 8, 7, 6, 5, 4, 3, 2] as const;
const CPF_WEIGHTS_2 = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2] as const;
const CNPJ_WEIGHTS_1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] as const;
const CNPJ_WEIGHTS_2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] as const;

function computeMod11Digit(digits: string, weights: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < weights.length; i += 1) {
    sum += Number(digits[i]) * weights[i];
  }
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

/**
 * Formats a CPF (11 digits -> `000.000.000-00`) or CNPJ (14 digits -> `00.000.000/0001-00`).
 * Returns `""` for null/empty strings and preserves `raw.trim()` for other digit lengths.
 */
export function formatCpfCnpj(raw: string | null | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) {
    return "";
  }
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === 11) {
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  }
  if (digits.length === 14) {
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
  }
  return trimmed;
}

/**
 * Formats a Brazilian phone number (`(00) 0000-0000` for 10 digits, `(00) 00000-0000` for 11 digits).
 * Returns `""` for null/empty strings and preserves `raw.trim()` for other lengths.
 */
export function formatPhone(raw: string | null | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) {
    return "";
  }
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length === 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }
  return trimmed;
}

/**
 * Validates a Brazilian CPF including check digits and rejecting repeated-digit sequences.
 */
export function isValidCpf(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || !/^[\d.\-\s]+$/.test(trimmed)) {
    return false;
  }
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) {
    return false;
  }
  const d1 = computeMod11Digit(digits, CPF_WEIGHTS_1);
  const d2 = computeMod11Digit(digits, CPF_WEIGHTS_2);
  return d1 === Number(digits[9]) && d2 === Number(digits[10]);
}

/**
 * Validates a Brazilian CNPJ including check digits and rejecting repeated-digit sequences.
 */
export function isValidCnpj(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || !/^[\d.\-/\s]+$/.test(trimmed)) {
    return false;
  }
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length !== 14 || /^(\d)\1{13}$/.test(digits)) {
    return false;
  }
  const d1 = computeMod11Digit(digits, CNPJ_WEIGHTS_1);
  const d2 = computeMod11Digit(digits, CNPJ_WEIGHTS_2);
  return d1 === Number(digits[12]) && d2 === Number(digits[13]);
}

/**
 * Validates either a CPF (11 digits) or CNPJ (14 digits) with check-digit verification.
 */
export function isValidCpfCnpj(raw: string): boolean {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 11) {
    return isValidCpf(raw);
  }
  if (digits.length === 14) {
    return isValidCnpj(raw);
  }
  return false;
}

/**
 * Validates a Brazilian landline (10 digits) or mobile (11 digits) phone number.
 */
export function isValidPhone(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || !/^[\d()\-\s.]+$/.test(trimmed)) {
    return false;
  }
  const digits = trimmed.replace(/\D/g, "");
  return digits.length === 10 || digits.length === 11;
}

/**
 * Validates an email address (no whitespace, `@`, and domain containing a dot).
 */
export function isValidEmail(raw: string): boolean {
  const trimmed = raw.trim();
  return Boolean(trimmed) && EMAIL_REGEX.test(trimmed);
}

/**
 * Parses a vehicle mileage string into a non-negative integer (`0`..`9_999_999`),
 * accepting plain digits and pt-BR thousands separators (`"45.000"`, `"45 000"`, `"45000"`, `"0"`).
 * Returns `null` if empty or invalid (negative, decimal comma/dot, letters, non-integer, or `> 9_999_999`).
 *
 * Note: Callers handling an optional mileage field must check `raw.trim() === ""` before calling
 * this function, because empty input returns `null`.
 */
export function parseMileageInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  let digitsOnly: string;
  if (/^\d+$/.test(trimmed)) {
    digitsOnly = trimmed;
  } else if (/^\d{1,3}(\.\d{3})+$/.test(trimmed)) {
    digitsOnly = trimmed.replace(/\./g, "");
  } else if (/^\d{1,3}( \d{3})+$/.test(trimmed)) {
    digitsOnly = trimmed.replace(/ /g, "");
  } else {
    return null;
  }

  const parsed = Number.parseInt(digitsOnly, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > MAX_MILEAGE) {
    return null;
  }
  return parsed;
}

/**
 * Formats an integer using pt-BR locale grouping (e.g. `45000` -> `"45.000"`).
 */
export function formatInteger(value: number): string {
  const safeValue = Number.isFinite(value) ? Math.trunc(value) : 0;
  return INTEGER_FORMATTER.format(safeValue);
}
