// สำรองลงคอมสองไฟล์ CSV ไว้เปิดด้วย Excel และ JSON ไว้กู้คืน: npm run export
import { mkdir, writeFile } from "node:fs/promises";
import { readBackup } from "../lib/backup";
import { toCsv } from "../lib/csv";
import { dayKey, formatTime } from "../lib/dates";
import { connect } from "../lib/db/client";
import { describeError, isTableMissing } from "../lib/errors";
import { listTransactions } from "../lib/transactions";
import { databaseUrl } from "./env";

const { db, close } = connect(databaseUrl());
try {
  const items = await listTransactions(db, {}, Number.MAX_SAFE_INTEGER);
  const now = new Date();
  const time = formatTime(now).replace(":", "");
  const path = `backups/slips-${dayKey(now)}-${time}`;
  await mkdir("backups", { recursive: true });
  await writeFile(`${path}.csv`, toCsv(items));
  console.log(`บันทึก ${items.length} รายการลง ${path}.csv แล้ว`);
  await writeFile(`${path}.json`, JSON.stringify(await readBackup(db)));
  console.log(`บันทึกข้อมูลสำหรับกู้คืนลง ${path}.json แล้ว`);
} catch (error) {
  console.error(
    "ส่งออกไม่ครบ:",
    isTableMissing(error)
      ? "ฐานข้อมูลยังเป็นรุ่นเก่า รัน npm run db:migrate แล้วลองใหม่"
      : describeError(error),
  );
  process.exitCode = 1;
} finally {
  await close();
}
