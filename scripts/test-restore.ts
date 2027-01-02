// ซ้อมกู้คืนลงฐานข้อมูลชั่วคราวในเครื่องนี้ ไม่ต่อฐานข้อมูลจริง: npm run restore:test
import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { changedTables, readBackup, restoreBackup } from "../lib/backup";
import { dayKey } from "../lib/dates";
import type { Db } from "../lib/db/client";
import * as schema from "../lib/db/schema";
import { describeError } from "../lib/errors";
import { formatBaht } from "../lib/money";
import { loadOverview } from "../lib/overview";
import { formatPeriod } from "../lib/periods";
import { fail, readBackupFile } from "./backup-file";

/** ชื่อไฟล์ขึ้นต้นด้วยวันที่สำรอง ชื่อสุดท้ายจึงใหม่ที่สุด */
async function newest(): Promise<string> {
  const names = await readdir("backups").catch(() => []);
  const name = names
    .filter((n) => /^slips-.*\.json$/.test(n))
    .sort()
    .at(-1);
  return name
    ? `backups/${name}`
    : fail("ไม่มีไฟล์สำรอง .json ในโฟลเดอร์ backups รัน npm run export ก่อน");
}

const path = process.argv[2] ?? (await newest());
const backup = await readBackupFile(path);
console.log(`ไฟล์ ${path}`);

const client = new PGlite();
const pg = drizzle(client, { schema });
const db = pg as unknown as Db;
try {
  await migrate(pg, {
    migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
  });
  await restoreBackup(db, backup);
  const changed = changedTables(backup, await readBackup(db));
  if (changed.length)
    throw new Error(`ข้อมูลหลังกู้ไม่ตรงกับในไฟล์: ${changed.join(", ")}`);
  console.log(
    "กู้คืนได้ครบ ข้อมูลตรงกับในไฟล์ทุกตาราง (ซ้อมในเครื่องนี้ ไม่ได้แตะฐานข้อมูลจริง)\n",
  );

  const days = backup.transactions.map((tx) => dayKey(tx.occurredAt)).sort();
  const last = days.at(-1);
  console.log(
    last
      ? `รายการ ${days.length} (${formatPeriod(days[0]!)} ถึง ${formatPeriod(last)})`
      : "ไฟล์นี้ไม่มีรายการเลย ถ้าตอนสำรองมีรายการอยู่แล้ว อย่าใช้ไฟล์นี้",
  );
  console.log(
    `รูปที่อ่านแล้ว ${backup.processedAttachments.length}, งบ ${backup.budgets.length}, รายการประจำ ${backup.recurring.length}, อีเมลธนาคาร ${backup.bankMails.length}`,
  );
  if (last) {
    const { ready, saved } = await loadOverview(db, last);
    console.log(
      `\nยอดเมื่อสิ้นวันที่ ${formatPeriod(last)}: คงเหลือ ${formatBaht(ready)} เงินออม ${formatBaht(saved)}`,
    );
    console.log(
      "เทียบกับหน้าภาพรวมของวันนั้นบนเว็บ ถ้าไม่ตรง ดูว่ามีรายการที่เพิ่ม แก้ หรือลบหลังสำรองไหม",
    );
  }
} catch (error) {
  console.error("ซ้อมกู้คืนไม่สำเร็จ:", describeError(error));
  process.exitCode = 1;
} finally {
  // ถ้าไม่ปิด โปรแกรมจะค้างต่ออีกราว 10 วินาที
  await client.close();
}
