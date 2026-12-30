import type { Db } from "../lib/db/client";
import { botState } from "../lib/db/schema";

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
