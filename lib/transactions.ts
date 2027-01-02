import { and, desc, eq, gte, ilike, lt, or } from "drizzle-orm";
import type { TxType } from "./categories";
import type { Db } from "./db/client";
import { transactions, type Transaction } from "./db/schema";
import { periodRange } from "./periods";
import { composeThai } from "./text";

/** ความยาวโน้ตสูงสุด ใช้ทั้งในคำสั่ง หน้าต่างแก้ไข และตอนบันทึก */
export const NOTE_MAX = 200;

export const isUuid = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

export async function getTransaction(
  db: Db,
  id: string,
): Promise<Transaction | undefined> {
  if (!isUuid(id)) return undefined;
  return (
    await db.select().from(transactions).where(eq(transactions.id, id))
  )[0];
}

const MANUAL = "manual:";
/** พิมพ์เองด้วย /income หรือ /expense ไม่ได้มาจากสลิป จึงไม่มีผู้โอนและผู้รับ */
export const isManual = (tx: Pick<Transaction, "dedupeKey">) =>
  tx.dedupeKey.startsWith(MANUAL);

const MAIL = "mail:";
export const mailKey = (mailId: string) => `${MAIL}${mailId}`;
/** บันทึกจากอีเมลธนาคาร จึงไม่มีเลขอ้างอิงให้เทียบกับสลิป */
export const isFromMail = (tx: Pick<Transaction, "dedupeKey">) =>
  tx.dedupeKey.startsWith(MAIL);

export const manualKey = (commandId: string) => `${MANUAL}${commandId}`;

/** commandId เดิมคืนรายการเดิม ไม่บันทึกซ้ำ */
export async function saveManual(
  db: Db,
  commandId: string,
  values: Pick<
    Transaction,
    "type" | "category" | "amountSatang" | "occurredAt" | "note"
  >,
): Promise<Transaction> {
  const dedupeKey = manualKey(commandId);
  const [tx] = await db
    .insert(transactions)
    .values({ ...values, dedupeKey })
    .onConflictDoNothing({ target: transactions.dedupeKey })
    .returning();
  if (tx) return tx;
  const [existing] = await db
    .select()
    .from(transactions)
    .where(eq(transactions.dedupeKey, dedupeKey));
  return existing!;
}

export type TransactionPatch = Partial<
  Pick<
    Transaction,
    "type" | "amountSatang" | "occurredAt" | "category" | "note" | "messageUrl"
  >
>;

export async function updateTransaction(
  db: Db,
  id: string,
  patch: TransactionPatch,
): Promise<Transaction | undefined> {
  if (!isUuid(id)) return undefined;
  return (
    await db
      .update(transactions)
      .set(patch)
      .where(eq(transactions.id, id))
      .returning()
  )[0];
}

/** แก้โดยอิงค่าล่าสุดในฐานข้อมูล และล็อกแถวไว้ไม่ให้งานอื่นแก้แทรกระหว่างอ่านกับเขียน */
export async function reviseTransaction(
  db: Db,
  id: string,
  patch: (current: Transaction) => TransactionPatch,
): Promise<Transaction | undefined> {
  if (!isUuid(id)) return undefined;
  const target = eq(transactions.id, id);
  return db.transaction(async (t) => {
    const [current] = await t
      .select()
      .from(transactions)
      .where(target)
      .for("update");
    if (!current) return undefined;
    const [tx] = await t
      .update(transactions)
      .set(patch(current))
      .where(target)
      .returning();
    return tx;
  });
}

export async function deleteTransaction(db: Db, id: string): Promise<boolean> {
  if (!isUuid(id)) return false;
  return (
    (
      await db
        .delete(transactions)
        .where(eq(transactions.id, id))
        .returning({ id: transactions.id })
    ).length > 0
  );
}

export type Filter = {
  /** ดูรูปแบบใน periods.ts */
  period?: string;
  type?: TxType;
  category?: string;
  q?: string;
};
export const LIST_LIMIT = 500;

export async function listTransactions(
  db: Db,
  f: Filter,
  limit = LIST_LIMIT,
): Promise<Transaction[]> {
  const where = [];
  if (f.period) {
    const { from, to } = periodRange(f.period);
    where.push(
      gte(transactions.occurredAt, from),
      lt(transactions.occurredAt, to),
    );
  }
  if (f.type) where.push(eq(transactions.type, f.type));
  if (f.category) where.push(eq(transactions.category, f.category));
  if (f.q) {
    const like = `%${composeThai(f.q)
      .replaceAll("\0", "")
      .replace(/[\\%_]/g, "\\$&")}%`;
    where.push(
      or(
        ilike(transactions.senderName, like),
        ilike(transactions.receiverName, like),
        ilike(transactions.note, like),
        ilike(transactions.reference, like),
      ),
    );
  }
  return db
    .select()
    .from(transactions)
    .where(and(...where))
    .orderBy(desc(transactions.occurredAt), desc(transactions.createdAt))
    .limit(limit);
}
