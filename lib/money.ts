import { arabicDigits } from "./text";

/** "1,234.50 บาท" -> 123450 สตางค์, อ่านไม่ได้หรือใส่จุลภาคผิดหลักคืน null */
export function parseBaht(text: string): number | null {
  const cleaned = arabicDigits(text)
    .replace(/[\s฿]/g, "")
    .replace(/(บาท|THB|Baht)/gi, "");
  const match = /^(\d{1,3}(?:,\d{3}){1,3}|\d{1,10})(?:\.(\d{1,2}))?$/.exec(
    cleaned,
  );
  if (!match) return null;
  const satang =
    Number(match[1]!.replaceAll(",", "")) * 100 +
    Number((match[2] ?? "").padEnd(2, "0"));
  return satang > 0 ? satang : null;
}

/** "0" หรือ "0.00" ใช้เป็นคำสั่งยกเลิก ซึ่ง parseBaht ไม่รับ */
export const isZeroBaht = (text: string) =>
  /^\s*0+(\.0+)?\s*$/.test(arabicDigits(text));

export function formatBaht(satang: number): string {
  return new Intl.NumberFormat("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(satang / 100);
}
