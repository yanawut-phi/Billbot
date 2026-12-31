import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { INCOME_CATEGORY, type Category, type TxType } from "./categories";
import { dayKey } from "./dates";
import type { Db } from "./db/client";
import {
  recurring,
  transactions,
  type Recurring,
  type Transaction,
} from "./db/schema";
import { isTableMissing } from "./errors";
import { periodRange, shiftPeriod } from "./periods";
import { isUuid } from "./transactions";

/** จ่ายก่อนวันครบกำหนดได้กี่วันจึงยังนับเป็นของรอบนั้น */
const EARLY_DAYS = 7;
/** บอทปิดไปนาน เตือนย้อนหลังแค่ไม่กี่เดือนล่าสุด */
const CATCH_UP_MONTHS = 3;
const MAX_SIMILAR = 3;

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

/** หนึ่งรอบของรายการประจำ from ถึง to คือช่วงที่นับว่าจ่ายของรอบนี้ */
type Round = {
  item: Recurring;
  month: string;
  due: string;
  from: Date;
  to: Date;
};
export type DueRound = Round & {
  paid: boolean;
  /** ยอดใกล้กันแต่คนละหมวดหรือยังไม่ระบุประเภท อาจเป็นรายการนี้ที่ลงไว้ผิด */
  similar: Transaction[];
};

function roundOf(item: Recurring, month: string): Round {
  const startOf = (m: string) =>
    periodRange(shiftPeriod(dueDay(m, item.day), -EARLY_DAYS)).from;
  return {
    item,
    month,
    due: dueDay(month, item.day),
    from: startOf(month),
    to: startOf(shiftPeriod(month, 1)),
  };
}

function waitingRounds(item: Recurring, today: string): Round[] {
  const rounds: Round[] = [];
  let month = shiftPeriod(item.handledMonth, 1);
  while (dueDay(month, item.day) < today) {
    rounds.push(roundOf(item, month));
    month = shiftPeriod(month, 1);
  }
  return rounds.slice(-CATCH_UP_MONTHS);
}

const gap = (round: Round, tx: Transaction) =>
  Math.abs(tx.amountSatang - round.item.amountSatang);
const daysOff = (round: Round, tx: Transaction) =>
  Math.abs(tx.occurredAt.getTime() - periodRange(round.due).from.getTime());
/** อยู่ในช่วงของรอบ และยอดต่างกันไม่เกิน 10% */
const isNear = (round: Round, tx: Transaction) =>
  tx.occurredAt >= round.from &&
  tx.occurredAt < round.to &&
  gap(round, tx) * 10 <= round.item.amountSatang;

/**
 * จับคู่รายการที่บันทึกแล้วกับรอบที่ใกล้ที่สุด หนึ่งรายการใช้ได้กับรอบเดียว
 * ไม่อย่างนั้นค่าดูหนัง 159 จะทำให้ค่าฟังเพลง 149 ดูเหมือนจ่ายแล้วด้วย
 */
function match(rounds: Round[], txs: Transaction[]) {
  const pairs = rounds
    .flatMap((round) =>
      txs
        .filter(
          (tx) =>
            tx.type === recurringType(round.item) &&
            tx.category === round.item.category &&
            isNear(round, tx),
        )
        .map((tx) => ({ round, tx })),
    )
    .sort(
      (a, b) =>
        gap(a.round, a.tx) - gap(b.round, b.tx) ||
        daysOff(a.round, a.tx) - daysOff(b.round, b.tx),
    );
  const paid = new Set<string>();
  const used = new Set<string>();
  for (const { round, tx } of pairs) {
    const key = keyOf(round);
    if (paid.has(key) || used.has(tx.id)) continue;
    paid.add(key);
    used.add(tx.id);
  }
  return { paid, used };
}
const keyOf = ({ item, month }: Round) => `${item.id}:${month}`;

/** รอบที่ครบกำหนดแล้วและยังไม่ได้ดู เก่าสุดก่อน */
export async function dueRounds(db: Db, now: Date): Promise<DueRound[]> {
  const items = await listRecurring(db).catch((error: unknown) => {
    // บอทอาจขึ้นรุ่นใหม่ก่อนรัน db:migrate ต้องไม่ทำให้งานถัดไปหยุด
    if (isTableMissing(error)) return [];
    throw error;
  });
  const today = dayKey(now);
  const waiting = items
    .flatMap((item) => waitingRounds(item, today))
    .sort((a, b) => a.due.localeCompare(b.due));
  if (!waiting.length) return [];

  // รวมรอบข้างเคียงของทุกรายการ รายการที่จ่ายของรอบอื่นไปแล้วจะได้ไม่ถูกนับซ้ำ
  const months = waiting.map((round) => round.month).sort();
  const all: Round[] = [];
  const last = shiftPeriod(months.at(-1)!, 1);
  for (let m = shiftPeriod(months[0]!, -1); m <= last; m = shiftPeriod(m, 1))
    all.push(...items.map((item) => roundOf(item, m)));
  const times = all.flatMap(({ from, to }) => [from.getTime(), to.getTime()]);
  const txs = await db
    .select()
    .from(transactions)
    .where(
      and(
        inArray(transactions.type, ["income", "expense", "pending"]),
        gte(transactions.occurredAt, new Date(Math.min(...times))),
        lt(transactions.occurredAt, new Date(Math.max(...times))),
      ),
    );
  const { paid, used } = match(all, txs);
  return waiting.map((round) => ({
    ...round,
    paid: paid.has(keyOf(round)),
    similar: txs
      .filter(
        (tx) =>
          !used.has(tx.id) &&
          (tx.type === "pending" || tx.type === recurringType(round.item)) &&
          isNear(round, tx),
      )
      .sort((a, b) => gap(round, a) - gap(round, b))
      .slice(0, MAX_SIMILAR),
  }));
}

export async function markHandled(
  db: Db,
  { item, month }: Pick<Round, "item" | "month">,
): Promise<void> {
  await db
    .update(recurring)
    .set({ handledMonth: month })
    .where(and(eq(recurring.id, item.id), lt(recurring.handledMonth, month)));
}
