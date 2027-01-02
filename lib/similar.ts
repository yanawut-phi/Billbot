import { and, eq, gte, like, lt, notInArray } from "drizzle-orm";
import { OPENING, OPENING_SAVINGS } from "./categories";
import { dayKey } from "./dates";
import type { Db } from "./db/client";
import { transactions, type Transaction } from "./db/schema";
import { nearest } from "./mail/match";
import { periodRange } from "./periods";
import { recordedRound } from "./recurring-rounds";
import { manualKey } from "./transactions";

type Payment = Pick<
  Transaction,
  "type" | "category" | "amountSatang" | "occurredAt"
>;

/** ยังไม่ระบุประเภทเป็นได้ทั้งเงินเข้าและเงินออก */
const sameType = (a: Pick<Payment, "type">, b: Pick<Payment, "type">) =>
  a.type === b.type || a.type === "pending" || b.type === "pending";

/**
 * รายการที่บันทึกไว้แล้วและอาจเป็นเงินก้อนเดียวกัน: ยอดเท่ากันในวันเดียวกัน
 * หรือบันทึกจากคำเตือนรายการประจำของรอบที่ตรงกัน ซึ่งวันที่เป็นวันครบกำหนด ไม่ใช่วันที่จ่ายจริง
 */
export async function findSimilar(
  db: Pick<Db, "select">,
  paid: Payment,
  { manualOnly = false, except = "" } = {},
): Promise<Transaction | undefined> {
  const { from, to } = periodRange(dayKey(paid.occurredAt));
  const sameDay = await db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.amountSatang, paid.amountSatang),
        gte(transactions.occurredAt, from),
        lt(transactions.occurredAt, to),
        // เงินที่มีอยู่เดิมไม่ใช่การรับหรือจ่าย
        notInArray(transactions.category, [OPENING, OPENING_SAVINGS]),
        manualOnly ? like(transactions.dedupeKey, manualKey("%")) : undefined,
      ),
    );
  const couldBe = (tx: Transaction) => tx.id !== except && sameType(paid, tx);
  return (
    nearest(paid, sameDay.filter(couldBe)) ??
    (await recordedRound(
      db,
      paid,
      // ยอดแค่ใกล้กันมีบ่อยเกินไปในหนึ่งเดือน จึงต้องเป็นหมวดเดียวกันด้วย
      (tx) =>
        couldBe(tx) &&
        (tx.amountSatang === paid.amountSatang ||
          tx.category === paid.category),
    ))
  );
}
