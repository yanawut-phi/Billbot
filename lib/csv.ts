import { TYPE_LABEL } from "./categories";
import { formatDateInput } from "./dates";
import type { Transaction } from "./db/schema";

/**
 * ข้อความบนสลิปเป็นของคนอื่น ถ้าขึ้นต้นด้วยเครื่องหมายอย่าง = Excel จะรันเป็นสูตร
 * ส่วนเลขอ้างอิงยาวๆ Excel จะปัดเป็นเลขกลมหรือตัดศูนย์หน้า จึงใส่ ' นำหน้าทั้งสองแบบ
 */
function text(value: string | null): string {
  const v = value ?? "";
  const risky = /^[=+\-@\t\r]/.test(v) || /^[\d.,eE+-]+$/.test(v);
  return `"${risky ? "'" : ""}${v.replaceAll('"', '""')}"`;
}

const COLUMNS: [title: string, cell: (tx: Transaction) => string][] = [
  ["วันเวลา", (tx) => `"${formatDateInput(tx.occurredAt)}"`],
  ["ประเภท", (tx) => text(TYPE_LABEL[tx.type])],
  ["จำนวนเงิน (บาท)", (tx) => (tx.amountSatang / 100).toFixed(2)],
  ["ผู้โอน", (tx) => text(tx.senderName)],
  ["ธนาคารผู้โอน", (tx) => text(tx.senderBank)],
  ["ผู้รับ", (tx) => text(tx.receiverName)],
  ["ธนาคารผู้รับ", (tx) => text(tx.receiverBank)],
  ["หมวดหมู่", (tx) => text(tx.category)],
  ["โน้ต", (tx) => text(tx.note)],
  ["เลขอ้างอิง", (tx) => text(tx.reference)],
  ["ลิงก์สลิป", (tx) => text(tx.messageUrl)],
  ["รหัสรายการ", (tx) => text(tx.id)],
];

/** ขึ้นต้นด้วย BOM เพื่อให้ Excel อ่านภาษาไทยถูก */
export function toCsv(items: Transaction[]): string {
  const rows = [
    COLUMNS.map(([title]) => text(title)),
    ...items.map((tx) => COLUMNS.map(([, cell]) => cell(tx))),
  ];
  return `\uFEFF${rows.map((cells) => `${cells.join(",")}\r\n`).join("")}`;
}
