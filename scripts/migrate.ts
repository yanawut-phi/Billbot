import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { describeError } from "../lib/errors";
import { databaseUrl } from "./env";

const client = postgres(databaseUrl(), {
  max: 1,
  prepare: false,
  onnotice: () => {},
});
try {
  await migrate(drizzle(client), { migrationsFolder: "drizzle" });
  console.log("สร้างตารางในฐานข้อมูลเรียบร้อย");
} catch (error) {
  console.error("สร้างตารางไม่สำเร็จ:", describeError(error));
  process.exitCode = 1;
} finally {
  await client.end();
}
