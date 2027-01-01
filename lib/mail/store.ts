import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { bankMails, type BankMailRow } from "../db/schema";
import { ownAccountKind, type OwnAccount } from "./accounts";
import type { MailReading } from "./check";

type MailRef = {
  /** id จาก Gmail */
  mailId: string;
  /** ข้อความใน Discord ที่มีอีเมลนี้ ถ้ามี */
  messageId: string | null;
};

export async function getMail(
  db: Db,
  mailId: string,
): Promise<BankMailRow | undefined> {
  const [mail] = await db
    .select()
    .from(bankMails)
    .where(eq(bankMails.mailId, mailId));
  return mail;
}

/** ควรส่งให้ AI อ่านหรือไม่ ฉบับที่อ่านไม่ออกแล้วไม่อ่านซ้ำเอง รอเจ้าของสั่ง (manual) */
export const needsReading = (
  mail: Pick<BankMailRow, "outcome"> | undefined,
  manual: boolean,
): boolean =>
  !mail ||
  mail.outcome === "waiting" ||
  (manual && mail.outcome === "unreadable");

/** ฉบับที่รออ่าน สุ่มลำดับเพื่อไม่ให้ฉบับที่ติดปัญหาบังฉบับอื่นทุกรอบ */
export const waitingMails = (db: Db) =>
  db
    .select({
      mailId: bankMails.mailId,
      messageId: sql<string>`${bankMails.messageId}`,
    })
    .from(bankMails)
    .where(
      and(eq(bankMails.outcome, "waiting"), isNotNull(bankMails.messageId)),
    )
    .orderBy(sql`random()`);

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
