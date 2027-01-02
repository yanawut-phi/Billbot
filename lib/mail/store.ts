import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { bankMails, type BankMailRow } from "../db/schema";
import { ownAccountKind, type OwnAccount } from "./accounts";
import type { MailReading } from "./check";
import { MAX_ITEMS, type MailReadings } from "./split";

type MailRef = {
  /** id จาก Gmail */
  mailId: string;
  /** ข้อความใน Discord ที่มีอีเมลนี้ ถ้ามี */
  messageId: string | null;
};

/** แถวแรกใช้ id จาก Gmail ตรงๆ รายการถัดไปในฉบับเดียวกันต่อท้ายด้วย .2 .3 ซึ่งไม่ซ้ำกับ id ของ Gmail */
const rowId = (mailId: string, i: number) =>
  i === 0 ? mailId : `${mailId}.${i + 1}`;

/** ทุกรายการของอีเมลฉบับนี้ตามลำดับ แถวแรกบอกผลของทั้งฉบับ ว่างถ้ายังไม่เคยเห็น */
export const getMails = (db: Db, mailId: string): Promise<BankMailRow[]> =>
  db
    .select()
    .from(bankMails)
    .where(
      inArray(
        bankMails.mailId,
        Array.from({ length: MAX_ITEMS }, (_, i) => rowId(mailId, i)),
      ),
    )
    .orderBy(asc(bankMails.mailId));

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
 * หลายรายการในฉบับเดียวจำได้ครบหรือไม่จำเลย
 * คืน false ถ้าฉบับนี้อ่านสำเร็จไปแล้ว ผลเดิมไม่เปลี่ยน
 */
export async function watchMail(
  db: Db,
  { mailId, messageId }: MailRef,
  reading: MailReading | MailReadings | null,
  accounts: OwnAccount[],
): Promise<boolean> {
  const [first, ...others] = Array.isArray(reading) ? reading : [reading];
  // รายงานนับตามเวลานี้ ฉบับที่เคยรออ่านจึงต้องได้เวลาใหม่
  const processedAt = new Date();
  const valuesOf = (item: MailReading | null) => ({
    messageId,
    ...columnsOf(item, accounts),
    processedAt,
  });
  return db.transaction(async (t) => {
    const values = valuesOf(first);
    const written = await t
      .insert(bankMails)
      .values({ mailId, ...values })
      .onConflictDoUpdate({
        target: bankMails.mailId,
        set: values,
        setWhere: inArray(bankMails.outcome, ["waiting", "unreadable"]),
      })
      .returning({ mailId: bankMails.mailId });
    if (written.length === 0) return false;
    if (others.length > 0)
      await t.insert(bankMails).values(
        others.map((item, i) => ({
          mailId: rowId(mailId, i + 1),
          ...valuesOf(item),
        })),
      );
    return true;
  });
}
