// กู้ข้อมูลจากไฟล์สำรองลงฐานข้อมูลว่าง: npm run restore -- backups/slips-2026-12-31-0900.json
import { restoreBackup } from "../lib/backup";
import { connect } from "../lib/db/client";
import { describeError, isTableMissing } from "../lib/errors";
import { fail, readBackupFile } from "./backup-file";
import { databaseUrl } from "./env";

const path = process.argv[2];
if (!path) fail("วิธีใช้: npm run restore -- backups/<ชื่อไฟล์>.json");
const backup = await readBackupFile(path);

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
