import { parseDatabaseUrl } from "../lib/db/client";

/** DATABASE_URL จาก .env ถ้าไม่มีหรือผิดรูปแบบ บอกเหตุผลแล้วจบโปรแกรม */
export function databaseUrl(): string {
  const raw = process.env.DATABASE_URL;
  if (!raw) {
    console.error("ยังไม่ได้ใส่ DATABASE_URL ในไฟล์ .env");
    process.exit(1);
  }
  try {
    return parseDatabaseUrl(raw);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
