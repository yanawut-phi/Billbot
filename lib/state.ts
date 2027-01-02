import { eq } from "drizzle-orm";
import type { Db } from "./db/client";
import { botState } from "./db/schema";
import { firstDay, isPeriodKey, shiftPeriod } from "./periods";

export async function getState(
  db: Pick<Db, "select">,
  key: string,
): Promise<string | null> {
  const [row] = await db.select().from(botState).where(eq(botState.key, key));
  return row?.value ?? null;
}

/** จำค่าของบอทไว้ในฐานข้อมูล ปิดแล้วเปิดใหม่จึงทำต่อจากเดิมได้ */
export async function setState(
  db: Db,
  key: string,
  value: string,
): Promise<void> {
  await db
    .insert(botState)
    .values({ key, value })
    .onConflictDoUpdate({ target: botState.key, set: { value } });
}

/** ช่วงล่าสุดที่บอทส่งสรุปแล้ว */
export const LAST_SUMMARY = "last_summary";

/** วันสุดท้ายที่บอทส่งสรุป ถ้าขาดไปแล้วอย่างน้อยสองคืน คืน null เมื่อยังปกติหรือไม่เคยส่ง */
export async function silentSince(
  db: Pick<Db, "select">,
  today: string,
): Promise<string | null> {
  const last = await getState(db, LAST_SUMMARY);
  if (last === null || !isPeriodKey(last)) return null;
  // สรุปรายเดือนและรายปีส่งหลังสรุปของวันสุดท้ายในช่วงนั้น
  const day = shiftPeriod(firstDay(shiftPeriod(last, 1)), -1);
  return day < shiftPeriod(today, -2) ? day : null;
}
