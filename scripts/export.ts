// สำรองรายการทั้งหมดเป็นไฟล์ CSV ลงคอม: npm run export
import { mkdir, writeFile } from "node:fs/promises";
import { toCsv } from "../lib/csv";
import { dayKey, formatTime } from "../lib/dates";
import { connect } from "../lib/db/client";
import { describeError } from "../lib/errors";
import { listTransactions } from "../lib/transactions";
import { databaseUrl } from "./env";

const { db, close } = connect(databaseUrl());
try {
  const items = await listTransactions(db, {}, Number.MAX_SAFE_INTEGER);
  const now = new Date();
  const time = formatTime(now).replace(":", "");
  const path = `backups/slips-${dayKey(now)}-${time}.csv`;
  await mkdir("backups", { recursive: true });
  await writeFile(path, toCsv(items));
  console.log(`บันทึก ${items.length} รายการลง ${path} แล้ว`);
} catch (error) {
  console.error("ส่งออกไม่สำเร็จ:", describeError(error));
  process.exitCode = 1;
} finally {
  await close();
}
