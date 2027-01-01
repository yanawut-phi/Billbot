import { getTableName, is, sql } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  BACKUP_TABLES,
  parseBackup,
  readBackup,
  restoreBackup,
  type Backup,
} from "../lib/backup";
import { setBudget } from "../lib/budgets";
import type { Db } from "../lib/db/client";
import * as schema from "../lib/db/schema";
import { loadOverview } from "../lib/overview";
import { saveRecurring } from "../lib/recurring";
import { watchMail } from "../lib/mail/store";
import { ingestSlip } from "../lib/slips/ingest";
import type { SlipData } from "../lib/slips/read";
import { saveManual } from "../lib/transactions";
import { clearDb, slip, testDb } from "./helpers";

let source: Db;
let target: Db;
beforeAll(async () => {
  [source, target] = await Promise.all([testDb(), testDb()]);
});
beforeEach(async () => {
  await clearDb(source);
  await clearDb(target);
});

const NOW = new Date("2026-12-30T08:00:00.123Z");
const send = (db: Db, attachmentId: string, data: Partial<SlipData> = {}) =>
  ingestSlip(db, async () => slip(data), {
    attachmentId,
    image: { data: Buffer.alloc(0), mediaType: "image/png" },
    sentAt: NOW,
    messageUrl: "https://discord.com/channels/1/2/3",
    note: null,
    ownerNames: ["สมชาย จริงใจ"],
  });

const MAIL = { mailId: "18f0c2a9b7d3e415", messageId: "700" };
/** ข้อมูลครบทุกตาราง รวมรูปที่ไม่ใช่สลิปและการล็อกอินที่พลาด */
async function fill(db: Db) {
  await send(db, "a1");
  await send(db, "a2", { is_slip: false });
  await saveManual(db, "m1", {
    type: "income",
    category: "เงินเดือนและรายได้",
    amountSatang: 999_999_999_99,
    occurredAt: NOW,
    note: 'โบนัส 🎉 "ปลายปี", บรรทัด\nใหม่',
  });
  await setBudget(db, "อาหาร", 1000_00, NOW);
  await saveRecurring(
    db,
    { name: "ค่าเน็ต", day: 5, amountSatang: 599_00 },
    NOW,
  );
  await db
    .insert(schema.botState)
    .values({ key: "last_message_id", value: "123456789012345678" });
  await watchMail(
    db,
    MAIL,
    {
      kind: "transaction",
      direction: "out",
      bank: "ไทยพาณิชย์",
      amountSatang: 60_00,
      occurredAt: NOW,
      timeGuessed: false,
      ownAccount: "1234",
      counterparty: { account: "4321", name: null, bank: "กสิกรไทย" },
      reference: null,
      category: "อาหาร",
    },
    [],
  );
  await db.insert(schema.loginFailures).values({ ipHash: "hash-ของ-ip" });
}
const file = async (db: Db) => JSON.stringify(await readBackup(db));
const sorted = (backup: Backup) =>
  Object.fromEntries(
    Object.entries(backup).map(([key, rows]) => [
      key,
      Array.isArray(rows) ? rows.map((r) => JSON.stringify(r)).sort() : rows,
    ]),
  );
const EMPTY = {
  version: 1,
  transactions: [],
  processedAttachments: [],
  botState: [],
  budgets: [],
  recurring: [],
  bankMails: [],
};

describe("สำรองแล้วกู้คืน", () => {
  it("ได้ข้อมูลเท่าเดิมทุกตาราง", async () => {
    await fill(source);
    const text = await file(source);
    expect(await restoreBackup(target, parseBackup(text)!)).toBe(true);
    const restored = await readBackup(target);
    expect(sorted(restored)).toEqual(sorted(await readBackup(source)));
    expect(restored.transactions).toHaveLength(2);
    expect(restored.processedAttachments).toHaveLength(2);
    expect(restored.budgets).toHaveLength(1);
    expect(restored.recurring).toHaveLength(1);
    expect(restored.bankMails).toHaveLength(1);
    expect(await loadOverview(target, "2026-12")).toEqual(
      await loadOverview(source, "2026-12"),
    );
  });
  it("สลิปใบเดิมและรูปเดิมหลังกู้ ยังนับว่าซ้ำ", async () => {
    await fill(source);
    await restoreBackup(target, parseBackup(await file(source))!);
    expect((await send(target, "ส่งรูปใหม่")).kind).toBe("duplicate");
    expect((await send(target, "a1")).kind).toBe("already_processed");
    // จำได้ว่าไม่ใช่สลิป จึงไม่อ่านใหม่ ทั้งที่รอบนี้ AI จะตอบว่าเป็นสลิป
    expect((await send(target, "a2")).kind).toBe("not_slip");
  });
  it("รายการมากกว่าที่เขียนได้ในคำสั่งเดียว", async () => {
    const [row] = await source
      .insert(schema.transactions)
      .values({
        type: "expense",
        category: "อาหาร",
        amountSatang: 100,
        occurredAt: NOW,
        dedupeKey: "x",
      })
      .returning();
    const transactions = Array.from({ length: 6000 }, (_, i) => ({
      ...row!,
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      dedupeKey: `x${i}`,
    }));
    await restoreBackup(target, { ...EMPTY, version: 1, transactions });
    expect((await readBackup(target)).transactions).toHaveLength(6000);
  });
  it("ไฟล์จากรุ่นที่ยังไม่มีรายการประจำและอีเมลธนาคาร ยังกู้คืนได้", async () => {
    await fill(source);
    const {
      recurring: _,
      bankMails: __,
      ...old
    } = JSON.parse(await file(source));
    const backup = parseBackup(JSON.stringify(old))!;
    expect(await restoreBackup(target, backup)).toBe(true);
    const restored = await readBackup(target);
    expect(restored.transactions).toHaveLength(2);
    expect(restored.recurring).toEqual([]);
    expect(restored.bankMails).toEqual([]);
  });
  it("สำรองได้ก่อนรัน db:migrate ที่เพิ่มตารางใหม่", async () => {
    const old = await testDb();
    await old.execute(sql`drop table recurring, bank_mails`);
    await send(old, "a1");
    const backup = await readBackup(old);
    expect(backup.transactions).toHaveLength(1);
    expect(backup.budgets).toEqual([]);
    expect(backup.recurring).toEqual([]);
    expect(backup.bankMails).toEqual([]);
  });
  it("ไม่เก็บข้อมูลการล็อกอิน", async () => {
    await fill(source);
    expect(await file(source)).not.toContain("hash-ของ-ip");
  });
  it("เพิ่มตารางใหม่แล้วลืมสำรอง เทสต์นี้ต้องไม่ผ่าน", () => {
    const all = Object.values(schema).flatMap((table) =>
      is(table, PgTable) ? [getTableName(table)] : [],
    );
    const covered = Object.values(BACKUP_TABLES).map((t) => getTableName(t));
    expect([...covered, "login_failures"].sort()).toEqual(all.sort());
  });
});

describe("ไม่เขียนทับและไม่เขียนครึ่งเดียว", () => {
  it.each<[string, (db: Db) => Promise<unknown>]>([
    ["รายการ", (db) => send(db, "b1")],
    ["รูปที่อ่านแล้ว", (db) => send(db, "b2", { is_slip: false })],
    [
      "ค่าของบอท",
      (db) => db.insert(schema.botState).values({ key: "k", value: "v" }),
    ],
    ["งบ", (db) => setBudget(db, "เดินทาง", 100, NOW)],
    [
      "รายการประจำ",
      (db) => saveRecurring(db, { name: "x", day: 1, amountSatang: 1 }, NOW),
    ],
    ["อีเมลที่อ่านแล้ว", (db) => watchMail(db, MAIL, null, [])],
  ])("ปลายทางมี%sอยู่แล้ว ไม่แตะอะไรเลย", async (_, add) => {
    await fill(source);
    await add(target);
    const before = await readBackup(target);
    expect(await restoreBackup(target, parseBackup(await file(source))!)).toBe(
      false,
    );
    expect(await readBackup(target)).toEqual(before);
  });
  it("ผิดกลางทาง ย้อนกลับทั้งหมด", async () => {
    await fill(source);
    const backup = await readBackup(source);
    backup.budgets.push(backup.budgets[0]!);
    await expect(restoreBackup(target, backup)).rejects.toThrow();
    expect(await readBackup(target)).toEqual(EMPTY);
  });
});

describe("ไฟล์ที่ใช้ไม่ได้", () => {
  it("ไฟล์ขาดครึ่ง ว่าง หรือเป็น CSV", async () => {
    await fill(source);
    const text = await file(source);
    for (const bad of [
      text.slice(0, text.length / 2),
      text.slice(0, -1),
      "",
      "null",
      "[]",
      "{}",
      '"วันเวลา","ประเภท"\r\n',
    ])
      expect(parseBackup(bad)).toBeNull();
  });
  it.each<[string, (b: any) => void]>([
    ["รุ่นของไฟล์ไม่รู้จัก", (b) => (b.version = 2)],
    ["ขาดหนึ่งตาราง", (b) => delete b.budgets],
    ["ขาดหนึ่งช่อง", (b) => delete b.transactions[0].dedupeKey],
    ["มีช่องที่ไม่รู้จัก", (b) => (b.transactions[0].extra = 1)],
    ["ยอดติดลบ", (b) => (b.transactions[0].amountSatang = -1)],
    ["ยอดเป็นทศนิยม", (b) => (b.transactions[0].amountSatang = 1.5)],
    ["วันที่ว่าง", (b) => (b.transactions[0].occurredAt = null)],
    ["วันที่ไม่มีจริง", (b) => (b.transactions[0].occurredAt = "2026-13-01")],
    ["ประเภทไม่รู้จัก", (b) => (b.transactions[0].type = "x")],
  ])("%s", async (_, spoil) => {
    await fill(source);
    const backup = JSON.parse(await file(source));
    expect(parseBackup(JSON.stringify(backup))).not.toBeNull();
    spoil(backup);
    expect(parseBackup(JSON.stringify(backup))).toBeNull();
  });
});
