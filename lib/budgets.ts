import { and, eq, gte, lt, sql } from "drizzle-orm";
import type { Category } from "./categories";
import { monthKey } from "./dates";
import type { Db } from "./db/client";
import { budgets, transactions } from "./db/schema";
import { isTableMissing } from "./errors";
import { periodRange } from "./periods";

/** ยังเหลือเยอะ, ใช้ถึง 80% แล้ว, เกินงบ */
export const LEVEL = { ok: 0, near: 1, over: 2 } as const;
export type Level = (typeof LEVEL)[keyof typeof LEVEL];

export type BudgetStatus = {
  category: string;
  limit: number;
  spent: number;
  level: Level;
  /** ระดับที่เตือนไปแล้วในเดือนนี้ */
  alerted: number;
};

export const budgetLevel = (spent: number, limit: number): Level =>
  spent > limit ? LEVEL.over : spent * 5 >= limit * 4 ? LEVEL.near : LEVEL.ok;

/** ปัดลง ไม่ให้ขึ้น 100% ทั้งที่ยังเหลือ คูณก่อนหาร ไม่อย่างนั้น 29% จะกลายเป็น 28.99 */
export const budgetPercent = (spent: number, limit: number): number =>
  Math.floor((spent * 100) / limit);

/** key เป็นเดือนหรือวัน นับรายจ่ายตั้งแต่ต้นเดือนถึงสิ้นช่วงนั้น หมวดที่ใช้ไปมากสุดเทียบกับงบขึ้นก่อน */
export async function loadBudgets(
  db: Db,
  key: string,
): Promise<BudgetStatus[]> {
  const month = key.slice(0, 7);
  const rows = await db
    .select({
      category: budgets.category,
      limit: budgets.limitSatang,
      alertedMonth: budgets.alertedMonth,
      alertedLevel: budgets.alertedLevel,
      spent: sql<string>`coalesce(sum(${transactions.amountSatang}), 0)`,
    })
    .from(budgets)
    .leftJoin(
      transactions,
      and(
        eq(transactions.category, budgets.category),
        eq(transactions.type, "expense"),
        gte(transactions.occurredAt, periodRange(month).from),
        lt(transactions.occurredAt, periodRange(key).to),
      ),
    )
    .groupBy(budgets.category)
    .catch((error: unknown) => {
      // เว็บอาจขึ้นรุ่นใหม่ก่อนรัน db:migrate ต้องไม่ทำให้ทั้งหน้าพัง
      if (isTableMissing(error)) return [];
      throw error;
    });
  return rows
    .map(({ category, limit, alertedMonth, alertedLevel, ...r }) => {
      const spent = Number(r.spent);
      return {
        category,
        limit,
        spent,
        level: budgetLevel(spent, limit),
        alerted: alertedMonth === month ? alertedLevel : LEVEL.ok,
      };
    })
    .sort((a, b) => b.spent / b.limit - a.spent / a.limit);
}

/** จำว่าเจ้าของรู้ระดับปัจจุบันแล้ว ถ้าระดับลดลงก็จำด้วย ใช้ถึงอีกครั้งจะได้เตือนใหม่ */
export async function markAlerted(
  db: Db,
  month: string,
  rows: BudgetStatus[],
): Promise<void> {
  for (const { category, level, alerted } of rows)
    if (level !== alerted)
      await db
        .update(budgets)
        .set({ alertedMonth: month, alertedLevel: level })
        .where(eq(budgets.category, category));
}

export async function setBudget(
  db: Db,
  category: Category,
  limitSatang: number,
  now: Date,
): Promise<void> {
  await db
    .insert(budgets)
    .values({ category, limitSatang })
    .onConflictDoUpdate({ target: budgets.category, set: { limitSatang } });
  // คำตอบของคำสั่งบอกยอดปัจจุบันไปแล้ว จึงไม่ต้องเตือนระดับที่เป็นอยู่ซ้ำ
  const month = monthKey(now);
  const rows = await loadBudgets(db, month);
  await markAlerted(
    db,
    month,
    rows.filter((b) => b.category === category),
  );
}

export async function removeBudget(
  db: Db,
  category: Category,
): Promise<boolean> {
  const removed = await db
    .delete(budgets)
    .where(eq(budgets.category, category))
    .returning({ category: budgets.category });
  return removed.length > 0;
}
