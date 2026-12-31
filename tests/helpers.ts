import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { Db } from "../lib/db/client";
import * as schema from "../lib/db/schema";
import type { SlipData } from "../lib/slips/read";

export async function testDb(): Promise<Db> {
  const db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  return db as unknown as Db;
}

export async function clearDb(db: Db): Promise<void> {
  await db.execute(
    sql`truncate transactions, processed_attachments, bot_state, login_failures, budgets, recurring, bank_mails`,
  );
}

export const slip = (over: Partial<SlipData> = {}): SlipData => ({
  is_slip: true,
  amount: "1,250.50",
  day: 30,
  month: 12,
  year: 2569,
  hour: 14,
  minute: 5,
  sender: { name: "นาย สมชาย จ***", bank: "กสิกรไทย" },
  receiver: { name: "ร้านข้าวแกงป้าแดง", bank: "กรุงไทย" },
  reference: "0163-6414 0512ABC",
  memo: null,
  category: "อาหาร",
  ...over,
});
