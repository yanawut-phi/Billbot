import { eq } from "drizzle-orm";
import type { Db } from "./db/client";
import { botState } from "./db/schema";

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
