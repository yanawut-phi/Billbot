// เปิดเว็บด้วยข้อมูลตัวอย่างโดยไม่ต้องมีฐานข้อมูลจริง: npm run demo
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { TxType } from "../lib/categories";
import { monthKey } from "../lib/dates";
import { budgets, transactions } from "../lib/db/schema";
import { periodRange, shiftPeriod } from "../lib/periods";

const PASSWORD = "demo-password";
const pg = new PGlite();
const db = drizzle(pg);
await migrate(db, { migrationsFolder: "drizzle" });

const me = "นาย ตัวอย่าง ทดลอง";
const MONTHS = 14;
const DAY_MS = 86_400_000;

type Row = [
  day: number,
  type: TxType,
  baht: number,
  /** null = พิมพ์เองด้วย /income หรือ /expense */
  other: string | null,
  category: string,
  note?: string,
];
const monthly: Row[] = [
  [
    1,
    "income",
    28000,
    "บริษัท ตัวอย่างการค้า จำกัด",
    "เงินเดือนและรายได้",
    "เงินเดือน",
  ],
  [1, "expense", 6500, "หอพักบ้านสวน", "ที่พัก", "ค่าห้อง"],
  [2, "transfer", 3000, me, "เงินออม", "เข้าบัญชีเก็บเงิน"],
  [3, "expense", 1284.5, "การไฟฟ้านครหลวง", "บิลและค่าบริการ"],
];
/** รายการเฉพาะบางเดือน นับย้อนจากเดือนนี้ */
const special: Record<number, Row[]> = {
  [MONTHS - 1]: [
    [1, "transfer", 5200, null, "ยอดยกมา"],
    [1, "transfer", 40000, null, "เงินออมยกมา"],
  ],
  // เดือนที่จ่ายเกินจนต้องใช้เงินออม
  1: [[18, "expense", 189000, "ร้านรถมือสองพี่ชัย", "เดินทาง", "รถยนต์"]],
  0: [
    [4, "expense", 1590, "ร้านหนังสือริมทาง", "การศึกษา", "หนังสือเรียน"],
    [5, "pending", 450, "น.ส. มาลี ก***", "โอนให้คนอื่น"],
    [5, "income", 1200, "นาย ปิติ ส***", "อื่นๆ", "คืนเงินค่าตั๋ว"],
    [6, "expense", 60, null, "อาหาร", "ข้าวมันไก่ เงินสด"],
    [15, "income", 3500, null, "เงินเดือนและรายได้", "สอนพิเศษ"],
    [20, "transfer", 2000, me, "ถอนเงินออม", "จ่ายค่าเทอมน้อง"],
  ],
};
const daily: [other: string, category: string, from: number, to: number][] = [
  ["ร้านข้าวแกงป้าแดง", "อาหาร", 45, 90],
  ["ร้านก๋วยเตี๋ยวเรือลุงหมาน", "อาหาร", 60, 180],
  ["ร้านกาแฟหน้ามอ", "อาหาร", 55, 220],
  ["รถไฟฟ้า", "เดินทาง", 30, 320],
  ["ร้านสะดวกซื้อปากซอย", "ช้อปปิ้ง", 40, 450],
  ["คลินิกหมอใจดี", "สุขภาพ", 300, 900],
  ["โรงหนังกลางเมือง", "บันเทิง", 180, 520],
  ["นาย ปิติ ส***", "โอนให้คนอื่น", 100, 600],
];
// สุ่มแบบกำหนดจุดเริ่ม เปิดกี่ครั้งก็ได้ข้อมูลชุดเดิม
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const now = Date.now();
const current = monthKey(new Date(now));
const rows: { at: number; row: Row }[] = [];
for (let back = MONTHS - 1; back >= 0; back--) {
  const { from, to } = periodRange(shiftPeriod(current, -back));
  const add = (row: Row, hour: number) =>
    rows.push({
      at: from.getTime() + (row[0] - 1) * DAY_MS + hour * 3_600_000,
      row,
    });
  for (const row of [...monthly, ...(special[back] ?? [])])
    add(row, 9 + random() * 3);
  for (let day = 1; from.getTime() + day * DAY_MS <= to.getTime(); day++)
    for (let n = Math.floor(random() * 3.2); n > 0; n--) {
      const [other, category, low, high] =
        daily[Math.floor(random() ** 1.6 * daily.length)]!;
      const baht = Math.round(low + random() * (high - low));
      add([day, "expense", baht, other, category], 8 + random() * 13);
    }
}
await db.insert(transactions).values(
  rows
    .filter(({ at }) => at <= now)
    .map(({ at, row: [, type, baht, other, category, note] }, i) => ({
      type,
      amountSatang: Math.round(baht * 100),
      occurredAt: new Date(at),
      senderName:
        type === "income" ? other : type === "pending" || !other ? null : me,
      receiverName: type === "income" ? me : other,
      category,
      note,
      messageUrl: other && "https://discord.com/channels/0/0/0",
      dedupeKey: `${other ? "demo" : "manual"}:${i}`,
    })),
);

await db.insert(budgets).values(
  Object.entries({
    อาหาร: 3000,
    เดินทาง: 1500,
    ช้อปปิ้ง: 2000,
    บันเทิง: 1500,
  }).map(([category, baht]) => ({ category, limitSatang: baht * 100 })),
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
