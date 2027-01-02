import { readFile } from "node:fs/promises";
import { parseBackup, type Backup } from "../lib/backup";

export function fail(problem: string): never {
  console.error(`${problem} (ยังไม่ได้เปลี่ยนอะไรในฐานข้อมูล)`);
  process.exit(1);
}

/** เปิดไฟล์สำรอง ถ้าใช้ไม่ได้ บอกเหตุผลแล้วจบโปรแกรม */
export async function readBackupFile(path: string): Promise<Backup> {
  const file = await readFile(path, "utf8").catch(() =>
    fail(`เปิดไฟล์ ${path} ไม่ได้ ตรวจชื่อไฟล์อีกครั้ง`),
  );
  return (
    parseBackup(file) ??
    fail("ไฟล์นี้เสียหรือไม่ใช่ไฟล์สำรอง ต้องเป็นไฟล์ .json จาก npm run export")
  );
}
