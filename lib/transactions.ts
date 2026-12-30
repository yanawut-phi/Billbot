import { and, desc, eq, gte, ilike, lt, or, sql } from "drizzle-orm";
import type { TxType } from "./categories";
import { monthRange } from "./dates";
import type { Db } from "./db/client";
import { transactions, type Transaction } from "./db/schema";
import { composeThai } from "./text";

/** ความยาวโน้ตสูงสุด ใช้ทั้งใน /slip หน้าต่างแก้ไข และตอนบันทึก */
export const NOTE_MAX = 200;

const isUuid = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

export async function getTransaction(
  db: Db,
  id: string,
): Promise<Transaction | undefined> {
  if (!isUuid(id)) return undefined;
  return (
    await db.select().from(transactions).where(eq(transactions.id, id))
  )[0];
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
  month?: string;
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
  if (f.month) {
    const { from, to } = monthRange(f.month);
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

export type MonthSummary = {
  income: number;
  expense: number;
  pendingCount: number;
  byCategory: { category: string; total: number }[];
};

export async function monthSummary(
  db: Db,
  month: string,
): Promise<MonthSummary> {
  const { from, to } = monthRange(month);
  const rows = await db
    .select({
      type: transactions.type,
      category: transactions.category,
      total: sql<string>`sum(${transactions.amountSatang})`,
      count: sql<string>`count(*)`,
    })
    .from(transactions)
    .where(
      and(gte(transactions.occurredAt, from), lt(transactions.occurredAt, to)),
    )
    .groupBy(transactions.type, transactions.category);

  const sum = (type: TxType) =>
    rows
      .filter((r) => r.type === type)
      .reduce((n, r) => n + Number(r.total), 0);
  return {
    income: sum("income"),
    expense: sum("expense"),
    pendingCount: rows
      .filter((r) => r.type === "pending")
      .reduce((n, r) => n + Number(r.count), 0),
    byCategory: rows
      .filter((r) => r.type === "expense")
      .map((r) => ({ category: r.category, total: Number(r.total) }))
      .sort((a, b) => b.total - a.total),
  };
}
