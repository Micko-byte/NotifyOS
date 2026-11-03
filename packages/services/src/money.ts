/** Works on the decimal string directly, so money never passes through a float. */
export function formatMoney(amount: string, currency: string) {
  const negative = amount.startsWith("-");
  const [whole, fraction = ""] = amount.replace("-", "").split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${currency} ${grouped}.${fraction.padEnd(2, "0").slice(0, 2)}`;
}
