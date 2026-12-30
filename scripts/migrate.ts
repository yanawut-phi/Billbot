import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { parseDatabaseUrl } from "../lib/db/client";

const raw = process.env.DATABASE_URL;
if (!raw) {
  console.error("ยังไม่ได้ใส่ DATABASE_URL ในไฟล์ .env");
  process.exit(1);
}
const client = postgres(parseDatabaseUrl(raw), {
  max: 1,
  prepare: false,
  onnotice: () => {},
});
try {
  await migrate(drizzle(client), { migrationsFolder: "drizzle" });
  console.log("สร้างตารางในฐานข้อมูลเรียบร้อย");
} finally {
  await client.end();
}
