// เปิดเว็บด้วยข้อมูลตัวอย่างโดยไม่ต้องมีฐานข้อมูลจริง: npm run demo
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { TxType } from "../lib/categories";
import { monthRange, monthKey } from "../lib/dates";
import { transactions } from "../lib/db/schema";

const PASSWORD = "demo-password";
const pg = new PGlite();
const db = drizzle(pg);
await migrate(db, { migrationsFolder: "drizzle" });

const me = "นาย ตัวอย่าง ทดลอง";
const rows: [
  day: number,
  type: TxType,
  baht: number,
  other: string,
  category: string,
  note?: string,
][] = [
  [
    1,
    "income",
    28000,
    "บริษัท ตัวอย่างการค้า จำกัด",
    "เงินเดือนและรายได้",
    "เงินเดือน",
  ],
  [1, "expense", 6500, "หอพักบ้านสวน", "ที่พัก", "ค่าห้อง"],
  [2, "expense", 65, "ร้านข้าวแกงป้าแดง", "อาหาร"],
  [2, "transfer", 3000, me, "อื่นๆ", "เข้าบัญชีเก็บเงิน"],
  [3, "expense", 1284.5, "การไฟฟ้านครหลวง", "บิลและค่าบริการ"],
  [4, "expense", 89, "ร้านก๋วยเตี๋ยวเรือลุงหมาน", "อาหาร"],
  [4, "expense", 1590, "ร้านหนังสือริมทาง", "การศึกษา", "หนังสือเรียน"],
  [5, "pending", 450, "น.ส. มาลี ก***", "โอนให้คนอื่น"],
  [5, "income", 1200, "นาย ปิติ ส***", "อื่นๆ", "คืนเงินค่าตั๋ว"],
  [6, "expense", 320, "รถไฟฟ้า", "เดินทาง", "เติมบัตร"],
  [6, "expense", 215, "ร้านกาแฟหน้ามอ", "อาหาร"],
];
const month = monthRange(monthKey(new Date())).from.getTime();
await db.insert(transactions).values(
  rows.map(([day, type, baht, other, category, note], i) => ({
    type,
    amountSatang: Math.round(baht * 100),
    occurredAt: new Date(month + ((day - 1) * 24 + 8 + i) * 3_600_000),
    senderName: type === "income" ? other : type === "pending" ? null : me,
    receiverName: type === "income" ? me : other,
    category,
    note,
    messageUrl: "https://discord.com/channels/0/0/0",
    dedupeKey: `demo:${i}`,
  })),
);

const server = new PGLiteSocketServer({
  db: pg,
  port: 55432,
  host: "127.0.0.1",
  maxConnections: 10,
});
await server.start();
console.log(`เว็บตัวอย่าง: http://localhost:3100  รหัสผ่าน: ${PASSWORD}`);
const web = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "dev", "-p", "3100", "-H", "127.0.0.1"],
  {
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL:
        "postgres://postgres:postgres@127.0.0.1:55432/postgres?sslmode=disable",
      // PGlite มีเซสชันเดียว ถ้าเปิดหลายการเชื่อมต่อ query จะชนกัน
      DB_MAX_CONNECTIONS: "1",
      WEB_PASSWORD: PASSWORD,
      SESSION_SECRET: randomBytes(32).toString("hex"),
    },
  },
);
web.on("exit", () => process.exit(0));
