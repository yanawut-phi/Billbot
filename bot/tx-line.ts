import { TYPE_LABEL } from "../lib/categories";
import { thai } from "../lib/dates";
import type { Transaction } from "../lib/db/schema";
import type { MailTx } from "../lib/mail/match";
import { formatBaht } from "../lib/money";
import { cleanText } from "../lib/text";
import { plain } from "./ui";

const dayOf = thai({ day: "numeric", month: "short" });

/** อีเมลที่ยังไม่ได้กดบันทึกในบรรทัดเดียว พร้อมลิงก์ไปที่ปุ่มบันทึก */
export function mailLine(
  mail: MailTx,
  mailUrl: (messageId: string) => string,
): string {
  const name = cleanText(mail.counterName, 80) ?? "ไม่มีชื่อ";
  const link = mail.messageId && ` [ไปที่อีเมล](${mailUrl(mail.messageId)})`;
  return `${dayOf.format(mail.occurredAt)} ${plain(name)} ${formatBaht(mail.amountSatang)}${link ?? ""}`;
}

/** รายการที่บันทึกแล้วในบรรทัดเดียว เช่น "30 ธ.ค. ร้านข้าวแกง 60.00 (อาหาร)" */
export function txLine(tx: Transaction): string {
  const name =
    cleanText(
      tx.note ?? (tx.type === "income" ? tx.senderName : tx.receiverName),
      80,
    ) ?? "ไม่มีชื่อ";
  const kind = tx.type === "pending" ? TYPE_LABEL.pending : tx.category;
  return `${dayOf.format(tx.occurredAt)} ${plain(name)} ${formatBaht(tx.amountSatang)} (${kind})`;
}
