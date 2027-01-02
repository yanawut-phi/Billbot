import {
  interpretMail,
  type BankMail,
  type MailReading,
  type MailTransaction,
} from "./check";
import type { MailReader } from "./read";

/** ผลของอีเมลหนึ่งฉบับ มีมากกว่าหนึ่งช่องเฉพาะเมื่อทุกช่องเป็นรายการเงิน */
export type MailReadings = [MailReading, ...MailTransaction[]];

/**
 * ไทยพาณิชย์แจ้งสิ่งที่ทำในการเข้าแอปหนึ่งครั้ง จึงอาจมีหลายรายการในฉบับเดียว แต่ละรายการขึ้นต้นด้วยหัวข้อนี้
 * ยังไม่เคยเห็นฉบับจริงที่มีหลายรายการ ถ้ารูปแบบต่างจากนี้ interpretMail จะแจ้งว่ามีหลายรายการแทน
 * ยอมให้มีตัวอักษรที่มองไม่เห็นคั่น เพราะธนาคารอาจใช้ตัดคำไทย
 */
const ITEM = new RegExp(
  `^(?=.*${[..."ประเภทของรายการ"].join("[\\u200b-\\u200d\\u2060]*")})`,
  "m",
);

/** แต่ละรายการถาม AI หนึ่งครั้ง มากกว่านี้จะใช้โควตาต่อนาทีหมดจนอ่านไม่จบสักรอบ */
export const MAX_ITEMS = 5;

/** แยกเป็นฉบับละรายการ ยอดและเวลาของรายการหนึ่งจึงใช้ยืนยันอีกรายการไม่ได้ */
export function splitMail(mail: BankMail): BankMail[] {
  const [head, ...items] = mail.text.split(ITEM);
  if (items.length < 2) return [mail];
  return items.map((item) => ({ ...mail, text: `${head}${item}` }));
}

/**
 * อ่านทุกรายการในอีเมล คืนรายการเงินทั้งหมด หรือผลเดียวที่ใช้กับทั้งฉบับ
 * ถ้ามีรายการที่อ่านไม่ออกจะไม่คืนรายการอื่นด้วย เจ้าของจะได้ไม่เข้าใจว่าครบแล้ว
 */
export async function interpretMails(
  mail: BankMail,
  read: MailReader,
  ownerNames: string[],
): Promise<MailReadings> {
  const items = splitMail(mail);
  const total = items.length;
  if (total > MAX_ITEMS)
    return [
      {
        kind: "unreadable",
        reason: `อีเมลนี้มี ${total} รายการ บอทอ่านได้ไม่เกิน ${MAX_ITEMS}`,
      },
    ];
  const found: MailTransaction[] = [];
  for (const [i, item] of items.entries()) {
    const reading = await interpretMail(item, read, ownerNames);
    if (reading.kind === "transaction") found.push(reading);
    if (reading.kind === "unreadable") {
      const which = total > 1 ? `รายการที่ ${i + 1} จาก ${total}: ` : "";
      return [{ ...reading, reason: `${which}${reading.reason}` }];
    }
  }
  const [first, ...others] = found;
  return first ? [first, ...others] : [{ kind: "not_transaction" }];
}
