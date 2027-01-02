import { and, eq, exists, inArray, lt, min, sql, type SQL } from "drizzle-orm";
import { balanceAt, replay, type Balance } from "./balance";
import { isSavings, type TxType } from "./categories";
import { dayKey } from "./dates";
import type { Db } from "./db/client";
import { bankMails, transactions } from "./db/schema";
import { isTableMissing } from "./errors";
import {
  bucketsOf,
  firstDay,
  periodRange,
  shiftPeriod,
  unitOf,
} from "./periods";

/** เงินที่เคลื่อนไหวในช่วงนั้น savings คือที่โอนเข้าเงินออม ซึ่งไม่ใช่รายจ่าย */
export type Flow = { income: number; expense: number; savings: number };
/** หนึ่งช่องของกราฟและตาราง: หนึ่งวัน หรือหนึ่งเดือนเมื่อดูทั้งปี ยอด Balance คือเมื่อจบช่องนั้น */
export type Point = Flow &
  Balance & { key: string; count: number; future: boolean };
export type CategoryTotal = { category: string; total: number; count: number };

/** Balance คือยอดเมื่อจบช่วง นับต่อเนื่องมาตั้งแต่รายการแรก ไม่ใช่เฉพาะในช่วง */
export type Overview = Flow &
  Balance & {
    /** เงินออมที่ถูกดึงมาชดเชยคงเหลือที่ติดลบในช่วงนี้ */
    pulled: number;
    /** รายรับและรายจ่ายในช่วงนี้ที่เข้าออกบัญชีออมโดยตรง จึงไม่เปลี่ยนคงเหลือ */
    savingsIn: number;
    savingsOut: number;
    /** ทุกประเภท รวมรายการรอระบุและโอนให้ตัวเองที่ไม่อยู่ในยอด */
    count: number;
    pendingCount: number;
    byCategory: CategoryTotal[];
    /** ช่วงก่อนหน้าที่ยาวเท่ากัน เป็น null เมื่อเริ่มใช้ระบบหลังต้นช่วงนั้น เพราะยอดไม่ครบ */
    previous: (Flow & Balance) | null;
    points: Point[];
    /** รายจ่ายเฉลี่ยต่อช่องของกราฟ */
    average: number;
    peak: Point | null;
    /** วันของรายการแรกสุดในระบบ */
    first: string | null;
  };

type DayTotal = {
  day: string;
  type: TxType;
  category: string;
  atSavings: boolean;
  total: number;
  count: number;
};

/**
 * รับหรือจ่ายตรงที่บัญชีออม รู้ได้จากอีเมลธนาคารที่คู่กับรายการนี้เท่านั้น
 * ใช้ exists แทน join เพราะรายการหนึ่งมีอีเมลได้หลายฉบับ join แล้วจะนับซ้ำ
 */
const atSavings = (db: Db) =>
  exists(
    db
      .select({ one: sql`1` })
      .from(bankMails)
      .where(
        and(
          eq(bankMails.transactionId, transactions.id),
          eq(bankMails.ownKind, "saving"),
          inArray(bankMails.outcome, ["saved", "matched"]),
          sql`${bankMails.direction} = case ${transactions.type} when 'income' then 'in' when 'expense' then 'out' end`,
        ),
      ),
  ) as SQL<boolean>;

/** เริ่มจากรายการแรกเสมอเพราะคงเหลือนับต่อเนื่อง รวมยอดเป็นรายวันในฐานข้อมูล แล้วรวมเป็นวัน เดือน หรือปีจากชุดเดียวกัน ตัวเลขทุกจุดบนหน้าจึงตรงกัน */
async function dayTotals(db: Db, to: Date): Promise<DayTotal[]> {
  const day = sql<string>`to_char(${transactions.occurredAt} at time zone 'Asia/Bangkok', 'YYYY-MM-DD')`;
  const totals = (direct: SQL<boolean>) =>
    db
      .select({
        day,
        atSavings: direct,
        type: transactions.type,
        category: transactions.category,
        total: sql<string>`sum(${transactions.amountSatang})`,
        count: sql<string>`count(*)`,
      })
      .from(transactions)
      .where(lt(transactions.occurredAt, to))
      .groupBy(sql`1`, sql`2`, transactions.type, transactions.category);
  const rows = await totals(atSavings(db)).catch((error: unknown) => {
    // เว็บอาจขึ้นรุ่นใหม่ก่อนรัน db:migrate ต้องไม่ทำให้ทั้งหน้าพัง
    if (isTableMissing(error)) return totals(sql<boolean>`false`);
    throw error;
  });
  return rows.map((r) => ({
    ...r,
    total: Number(r.total),
    count: Number(r.count),
  }));
}

export async function firstTransactionDay(db: Db): Promise<string | null> {
  const [row] = await db
    .select({ at: min(transactions.occurredAt) })
    .from(transactions);
  return row?.at ? dayKey(row.at) : null;
}

const sumOf = (rows: DayTotal[], match: (row: DayTotal) => boolean) =>
  rows.reduce((n, r) => (match(r) ? n + r.total : n), 0);
const countOf = (rows: DayTotal[]) => rows.reduce((n, r) => n + r.count, 0);
const flowOf = (rows: DayTotal[]): Flow => ({
  income: sumOf(rows, (r) => r.type === "income"),
  expense: sumOf(rows, (r) => r.type === "expense"),
  savings: sumOf(rows, isSavings),
});

export async function loadOverview(
  db: Db,
  key: string,
  today = dayKey(new Date()),
): Promise<Overview> {
  const before = shiftPeriod(key, -1);
  const buckets = bucketsOf(key);
  const [rows, first] = await Promise.all([
    dayTotals(db, periodRange(buckets.at(-1)!).to),
    firstTransactionDay(db),
  ]);

  const balances = replay(rows);
  const current = rows.filter((r) => r.day.startsWith(key));
  // ช่วงที่ยังไม่จบเทียบแค่ถึงวันเดียวกันของช่วงก่อน ไม่อย่างนั้นต้นเดือนจะดูเหมือนใช้น้อยลงเสมอ
  const elapsed =
    unitOf(key) !== "day" && today.startsWith(key)
      ? today.slice(key.length)
      : null;
  const previous = rows.filter(
    (r) =>
      r.day.startsWith(before) &&
      (elapsed === null || r.day.slice(before.length) <= elapsed),
  );

  const points = buckets.map((bucket): Point => {
    const inBucket = rows.filter((r) => r.day.startsWith(bucket));
    const count = countOf(inBucket);
    return {
      key: bucket,
      ...flowOf(inBucket),
      ...balanceAt(balances, bucket),
      count,
      future: count === 0 && bucket > today.slice(0, bucket.length),
    };
  });
  // ก่อนเริ่มใช้ระบบไม่มีข้อมูล ไม่ใช่ไม่ได้ใช้เงิน จึงไม่เอามาเฉลี่ย
  const used = points.filter(
    (p) => !p.future && first && p.key >= first.slice(0, p.key.length),
  );
  const spent = points.reduce((n, p) => n + p.expense, 0);

  const categories = new Map<string, CategoryTotal>();
  for (const { type, category, total, count } of current) {
    if (type !== "expense") continue;
    const sum = categories.get(category) ?? { category, total: 0, count: 0 };
    sum.total += total;
    sum.count += count;
    categories.set(category, sum);
  }

  return {
    ...flowOf(current),
    ...balanceAt(balances, key),
    pulled: balances
      .filter(({ day }) => day.startsWith(key))
      .reduce((n, { pulled }) => n + pulled, 0),
    count: countOf(current),
    savingsIn: sumOf(current, (r) => r.type === "income" && r.atSavings),
    savingsOut: sumOf(current, (r) => r.type === "expense" && r.atSavings),
    pendingCount: countOf(current.filter((r) => r.type === "pending")),
    byCategory: [...categories.values()].sort((a, b) => b.total - a.total),
    previous:
      first && first <= firstDay(before)
        ? {
            ...flowOf(previous),
            ...balanceAt(balances, before + (elapsed ?? "")),
          }
        : null,
    points,
    average: Math.round(spent / Math.max(used.length, 1)),
    peak: points.reduce<Point | null>(
      (top, p) => (p.expense > (top?.expense ?? 0) ? p : top),
      null,
    ),
    first,
  };
}

/** เปลี่ยนไปกี่เปอร์เซ็นต์ เป็น null เมื่อเดิมเป็นศูนย์เพราะไม่มีฐานให้เทียบ */
export const percentChange = (now: number, before: number): number | null =>
  before === 0 ? null : ((now - before) / before) * 100;
