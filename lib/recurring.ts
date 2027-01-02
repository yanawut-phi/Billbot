import { asc, eq, sql } from "drizzle-orm";
import { INCOME_CATEGORY, type Category, type TxType } from "./categories";
import { dayKey } from "./dates";
import type { Db } from "./db/client";
import { recurring, type Recurring } from "./db/schema";
import { shiftPeriod } from "./periods";
import { isUuid } from "./transactions";

export const recurringType = (item: Pick<Recurring, "category">): TxType =>
  item.category === INCOME_CATEGORY ? "income" : "expense";

/** วันครบกำหนดของเดือนนั้น เดือนที่ไม่มีวันนี้ใช้วันสุดท้ายแทน */
export function dueDay(month: string, day: number): string {
  const last = shiftPeriod(`${shiftPeriod(month, 1)}-01`, -1);
  const due = `${month}-${String(day).padStart(2, "0")}`;
  return due < last ? due : last;
}

/** ชื่อเดิมคือแก้ของเดิม ถ้าวันครบกำหนดของเดือนนี้ผ่านไปแล้วจะเริ่มดูเดือนหน้า */
export async function saveRecurring(
  db: Db,
  item: Pick<Recurring, "name" | "day" | "amountSatang"> & {
    category?: Category;
  },
  now: Date,
): Promise<Recurring> {
  const { category, ...values } = item;
  const today = dayKey(now);
  const month = today.slice(0, 7);
  const handledMonth =
    dueDay(month, item.day) < today ? month : shiftPeriod(month, -1);
  const [saved] = await db
    .insert(recurring)
    .values({
      ...values,
      category: category ?? "บิลและค่าบริการ",
      handledMonth,
    })
    .onConflictDoUpdate({
      target: recurring.name,
      set: {
        ...values,
        ...(category && { category }),
        // เดือนที่ดูไปแล้วต้องไม่ถูกเตือนซ้ำเพราะเลื่อนวัน
        handledMonth: sql`greatest(${recurring.handledMonth}, excluded.handled_month)`,
      },
    })
    .returning();
  return saved!;
}

export const listRecurring = (db: Db): Promise<Recurring[]> =>
  db.select().from(recurring).orderBy(asc(recurring.day), asc(recurring.name));

export async function getRecurring(
  db: Db,
  id: string,
): Promise<Recurring | undefined> {
  if (!isUuid(id)) return undefined;
  return (await db.select().from(recurring).where(eq(recurring.id, id)))[0];
}

export async function removeRecurring(db: Db, name: string): Promise<boolean> {
  const removed = await db
    .delete(recurring)
    .where(eq(recurring.name, name))
    .returning({ id: recurring.id });
  return removed.length > 0;
}
