import { TYPE_LABEL } from "../lib/categories";
import { thai } from "../lib/dates";
import type { Transaction } from "../lib/db/schema";
import { formatBaht } from "../lib/money";
import { cleanText } from "../lib/text";
import { plain } from "./ui";

/** รายการที่บันทึกแล้วในบรรทัดเดียว เช่น "30 ธ.ค. ร้านข้าวแกง 60.00 (อาหาร)" */
export function txLine(tx: Transaction): string {
  const name =
    cleanText(
      tx.note ?? (tx.type === "income" ? tx.senderName : tx.receiverName),
      80,
    ) ?? "ไม่มีชื่อ";
  const day = thai({ day: "numeric", month: "short" }).format(tx.occurredAt);
  const kind = tx.type === "pending" ? TYPE_LABEL.pending : tx.category;
  return `${day} ${plain(name)} ${formatBaht(tx.amountSatang)} (${kind})`;
}
