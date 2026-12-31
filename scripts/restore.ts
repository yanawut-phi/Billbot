// กู้ข้อมูลจากไฟล์สำรองลงฐานข้อมูลว่าง: npm run restore -- backups/slips-2026-12-31-0900.json
import { readFile } from "node:fs/promises";
import { parseBackup, restoreBackup } from "../lib/backup";
import { connect } from "../lib/db/client";
import { describeError, isTableMissing } from "../lib/errors";
import { databaseUrl } from "./env";

function fail(problem: string): never {
  console.error(`${problem} (ยังไม่ได้เปลี่ยนอะไรในฐานข้อมูล)`);
  process.exit(1);
}

const path = process.argv[2];
if (!path) fail("วิธีใช้: npm run restore -- backups/<ชื่อไฟล์>.json");
const file = await readFile(path, "utf8").catch(() =>
  fail(`เปิดไฟล์ ${path} ไม่ได้ ตรวจชื่อไฟล์อีกครั้ง`),
);
const backup = parseBackup(file);
if (!backup)
  fail("ไฟล์นี้เสียหรือไม่ใช่ไฟล์สำรอง ต้องเป็นไฟล์ .json จาก npm run export");

const { db, close } = connect(databaseUrl());
try {
  if (await restoreBackup(db, backup))
    console.log(
      `กู้คืน ${backup.transactions.length} รายการ และงบ ${backup.budgets.length} หมวดแล้ว`,
    );
  else {
    console.error(
      "ฐานข้อมูลนี้มีข้อมูลอยู่แล้ว จึงไม่ได้เปลี่ยนอะไร ให้กู้ลงฐานข้อมูลใหม่ก่อนเปิดบอท",
    );
    process.exitCode = 1;
  }
} catch (error) {
  console.error(
    "กู้คืนไม่สำเร็จ:",
    isTableMissing(error)
      ? "ยังไม่มีตาราง รัน npm run db:migrate ก่อน"
      : describeError(error),
  );
  process.exitCode = 1;
} finally {
  await close();
}
