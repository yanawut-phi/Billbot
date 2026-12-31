import type { Db } from "./db/client";
import { botState } from "./db/schema";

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
