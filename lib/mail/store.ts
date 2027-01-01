import { eq, inArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { bankMails } from "../db/schema";
import { ownAccountKind, type OwnAccount } from "./accounts";
import type { MailReading } from "./check";

type MailRef = {
  /** id จาก Gmail */
  mailId: string;
  /** ข้อความใน Discord ที่มีอีเมลนี้ ถ้ามี */
  messageId: string | null;
};

/** ควรส่งให้ AI อ่านหรือไม่ ฉบับที่อ่านไม่ออกแล้วไม่อ่านซ้ำเอง รอเจ้าของสั่ง */
export async function needsReading(db: Db, mailId: string): Promise<boolean> {
  const [mail] = await db
    .select({ outcome: bankMails.outcome })
    .from(bankMails)
    .where(eq(bankMails.mailId, mailId));
  return !mail || mail.outcome === "waiting";
}

function columnsOf(reading: MailReading | null, accounts: OwnAccount[]) {
  if (reading?.kind !== "transaction")
    return { outcome: reading?.kind ?? ("waiting" as const) };
  const { direction, amountSatang, occurredAt, timeGuessed, bank } = reading;
  return {
    outcome: "watched" as const,
    direction,
    amountSatang,
    occurredAt,
    timeGuessed,
    ownKind: ownAccountKind(accounts, bank, reading.ownAccount),
    bank,
    ownAccount: reading.ownAccount,
    counterAccount: reading.counterparty.account,
    counterName: reading.counterparty.name,
    counterBank: reading.counterparty.bank,
  };
}

/**
 * จำผลอ่านในโหมดแจ้งอย่างเดียว ไม่แตะรายการเงิน reading เป็น null เมื่อยังอ่านไม่ได้ เช่น โควตาหมด
 * คืน false ถ้าฉบับนี้อ่านสำเร็จไปแล้ว ผลเดิมไม่เปลี่ยน
 */
export async function watchMail(
  db: Db,
  { mailId, messageId }: MailRef,
  reading: MailReading | null,
  accounts: OwnAccount[],
): Promise<boolean> {
  const values = {
    messageId,
    ...columnsOf(reading, accounts),
    // รายงานนับตามเวลานี้ ฉบับที่เคยรออ่านจึงต้องได้เวลาใหม่
    processedAt: new Date(),
  };
  const written = await db
    .insert(bankMails)
    .values({ mailId, ...values })
    .onConflictDoUpdate({
      target: bankMails.mailId,
      set: values,
      setWhere: inArray(bankMails.outcome, ["waiting", "unreadable"]),
    })
    .returning({ mailId: bankMails.mailId });
  return written.length > 0;
}
