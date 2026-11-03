type Plain<T> = T extends Date ? string
  : T extends { toFixed(digits?: number): string; toNumber(): number } ? string
  : T extends (infer U)[] ? Plain<U>[]
  : T extends object ? { [K in keyof T]: Plain<T[K]> }
  : T;

/** Dates and Prisma Decimals cannot cross from a server component to a client one, so they become strings. */
export function toClient<T>(value: T): Plain<T> {
  return JSON.parse(JSON.stringify(value)) as Plain<T>;
}

export { formatMoney } from "@services/money";

/** Fixed format and UTC, so the server and browser render the same text. */
export function formatDate(value: string | Date | null | undefined) {
  if (!value) return "";
  return new Date(value).toISOString().slice(0, 10);
}

/** 0.16 becomes 16%. Moves the decimal point in the string, so no float rounding can creep in. */
export function formatRate(rate: string) {
  const [whole, fraction = ""] = rate.split(".");
  const digits = fraction.padEnd(2, "0");
  const percent = `${Number(whole + digits.slice(0, 2))}${digits.length > 2 ? `.${digits.slice(2)}` : ""}`;
  return `${percent.includes(".") ? percent.replace(/\.?0+$/, "") : percent}%`;
}

export function titleCase(text: string) {
  return text.charAt(0) + text.slice(1).toLowerCase().replace(/_/g, " ");
}
