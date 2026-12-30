import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export function parseDatabaseUrl(databaseUrl: string): string {
  // ห้ามใช้ new URL ตรงๆ เพราะข้อความ error ของมันมีค่าที่ใส่มา ซึ่งรวมรหัสผ่าน
  const url = URL.parse(databaseUrl);
  if (!url || !/^postgres(ql)?:$/.test(url.protocol) || !url.hostname) {
    throw new Error(
      "DATABASE_URL ไม่ถูกต้อง ต้องขึ้นต้นด้วย postgresql:// และไม่มีข้อความอื่นนำหน้า",
    );
  }
  // Neon ใส่ค่านี้มาใน connection string แต่ postgres.js ไม่ได้ใช้
  url.searchParams.delete("channel_binding");
  return url.toString();
}

/** ค่าว่างหรือค่าที่ผิดใช้ค่าเริ่มต้น เพราะ 0 หรือ NaN ทำให้ทุก query ค้าง */
export function poolSize(value: string | undefined): number {
  const size = Number(value);
  return Number.isInteger(size) && size > 0 ? size : 3;
}

export function connect(databaseUrl: string) {
  const client = postgres(parseDatabaseUrl(databaseUrl), {
    prepare: false,
    max: poolSize(process.env.DB_MAX_CONNECTIONS),
    // ปล่อยการเชื่อมต่อเมื่อว่าง เพื่อให้ Neon พักเครื่องได้และไม่กินโควตาฟรี
    idle_timeout: 20,
    connect_timeout: 15,
  });
  return {
    db: drizzle(client, { schema }) as unknown as Db,
    close: () => client.end(),
  };
}

const globalDb = globalThis as unknown as { slipLedgerDb?: Db };

export function getDb(): Db {
  if (!globalDb.slipLedgerDb) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("ยังไม่ได้ตั้งค่า DATABASE_URL");
    globalDb.slipLedgerDb = connect(url).db;
  }
  return globalDb.slipLedgerDb;
}
