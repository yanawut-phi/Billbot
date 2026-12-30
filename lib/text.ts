/** สระอำพิมพ์ได้สองแบบที่หน้าตาเหมือนกัน (ำ กับ ํ+า) รวมเป็นแบบเดียวเพื่อให้ค้นหาและเทียบชื่อได้ */
export const composeThai = (text: string) =>
  text.normalize("NFC").replace(/\u0e4d([\u0e48-\u0e4b]?)\u0e32/g, "$1\u0e33");

/** ๐-๙ -> 0-9 */
export const arabicDigits = (text: string) =>
  text.replace(/[๐-๙]/g, (d) => String(d.charCodeAt(0) - 0x0e50));

/** ข้อความจาก AI หรือผู้ใช้ก่อนลงฐานข้อมูล: ตัดอักขระควบคุม (Postgres ไม่รับ NUL) จำกัดความยาว และให้ค่าว่างเป็น null */
export function cleanText(
  text: string | null | undefined,
  max: number,
): string | null {
  const cleaned = composeThai(text ?? "")
    .toWellFormed()
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .trim();
  return [...cleaned].slice(0, max).join("").trim() || null;
}
