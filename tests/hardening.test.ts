import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { tryLogin } from "../lib/auth";
import { parseDateInput } from "../lib/dates";
import { connect, type Db } from "../lib/db/client";
import { parseBaht } from "../lib/money";
import { ingestSlip } from "../lib/slips/ingest";
import { isOwnerName } from "../lib/slips/names";
import type { SlipData } from "../lib/slips/read";
import { listTransactions } from "../lib/transactions";
import { txMessage } from "../bot/ui";
import { clearDb, slip, testDb } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(() => clearDb(db));
const add = (attachmentId: string, data: Partial<SlipData> = {}) =>
  ingestSlip(db, async () => slip(data), {
    attachmentId,
    image: { data: Buffer.alloc(0), mediaType: "image/png" },
    sentAt: new Date("2026-12-30T08:00:00Z"),
    messageUrl: null,
    note: null,
    ownerNames: ["สมชาย จริงใจ"],
  });

describe("ข้อมูลแปลกจาก AI", () => {
  it("จ่ายบิลคนละเดือนที่ใช้รหัสลูกค้าเดิมไม่ถูกนับว่าซ้ำ", async () => {
    await add("a1", { reference: "25690910025", month: 11 });
    expect(
      (await add("a2", { reference: "25690910025", month: 12 })).kind,
    ).toBe("saved");
    expect(
      (await add("a3", { reference: "25690910025", month: 12, amount: "20" }))
        .kind,
    ).toBe("saved");
    expect(
      (await add("a4", { reference: "25690910025", month: 12 })).kind,
    ).toBe("duplicate");
  });
  it("อ่านวันที่ไม่ออกในรอบสองก็ยังรู้ว่าเป็นใบเดิม", async () => {
    await add("a1");
    expect((await add("a2", { day: null })).kind).toBe("duplicate");
  });
  it.each([
    ["อนาคต", { year: 2596 }],
    ["เก่าเกินจริง", { year: 256 }],
  ])("วันที่%sถือว่าอ่านผิดและใช้เวลาที่ส่งแทน", async (_, date) => {
    expect(await add("a1", date)).toMatchObject({
      kind: "saved",
      dateGuessed: true,
      tx: { occurredAt: new Date("2026-12-30T08:00:00Z") },
    });
  });
  it("ชื่อว่างไม่ทำให้ข้อความตอบกลับพัง", async () => {
    const r = await add("a1", { sender: { name: "", bank: " " }, memo: "" });
    if (r.kind !== "saved") throw new Error(r.kind);
    expect(r.tx).toMatchObject({
      senderName: null,
      senderBank: null,
      note: null,
    });
    expect(() => txMessage(r.tx).embeds[0]!.toJSON()).not.toThrow();
  });
  it("อักขระที่ฐานข้อมูลไม่รับหรือข้อความยาวผิดปกติไม่ทำให้พัง", async () => {
    expect(
      (
        await add("a1", {
          memo: "a\u0000b",
          reference: "X".repeat(20_000) + "é".repeat(5000),
        })
      ).kind,
    ).toBe("saved");
    let ref = "";
    for (let i = 0; i < 9000; i++)
      ref += String.fromCharCode(65 + ((i * i * 31 + i * 7) % 26));
    expect((await add("a2", { reference: ref })).kind).toBe("saved");
  });
  it.each(["-1,250.50", "+1,250.50", "- ฿1,250.50", "−1,250.50 Baht"])(
    "ยอดที่มีเครื่องหมาย %s",
    async (amount) => {
      expect(await add("a1", { amount })).toMatchObject({
        kind: "saved",
        tx: { amountSatang: 125050 },
      });
    },
  );
});

describe("ชนกันของงานที่เกิดพร้อมกัน", () => {
  it("รูปเดียวกันถูกอ่านพร้อมกันสองครั้ง บันทึกครั้งเดียวและไม่ error", async () => {
    const results = await Promise.all([
      add("a1", { reference: "AAA" }),
      add("a1", { reference: "BBB" }),
    ]);
    expect(results.map((r) => r.kind).sort()).toEqual([
      "already_processed",
      "saved",
    ]);
    expect(await listTransactions(db, {})).toHaveLength(1);
  });
  it("ยิงเดารหัสพร้อมกันเยอะๆ ข้ามเพดานไม่ได้", async () => {
    vi.stubEnv("WEB_PASSWORD", "a-long-test-password");
    vi.stubEnv("SESSION_SECRET", "s".repeat(32));
    const at = new Date("2026-12-30T00:00:00Z");
    const guess = () => tryLogin(db, "nope", "1.1.1.1", at);
    const results = [];
    // สลับทั้งแบบยิงพร้อมกันและทีละครั้ง นับเฉพาะครั้งที่ระบบยอมตรวจรหัสให้
    for (let round = 0; round < 4; round++) {
      results.push(...(await Promise.all(Array.from({ length: 20 }, guess))));
      for (let i = 0; i < 3; i++) results.push(await guess());
    }
    expect(results.filter((r) => r === "wrong")).toHaveLength(8);
    expect(await tryLogin(db, "a-long-test-password", "1.1.1.1", at)).toBe(
      "blocked",
    );
  });
});

describe("ข้อมูลแปลกจากผู้ใช้", () => {
  it("ค้นหาด้วยอักขระ NUL ไม่ทำให้เว็บพัง", async () => {
    await expect(listTransactions(db, { q: "\u0000" })).resolves.toEqual([]);
    await expect(listTransactions(db, { q: "a\u0000" })).resolves.toEqual([]);
  });
  it.each([
    ["1,25", null],
    ["1,2,3", null],
    ["๑,๒๕๐.๕๐", 125050],
    ["1250.5", 125050],
  ])("ยอด %s", (text, expected) => expect(parseBaht(text)).toBe(expected));
  it("วันที่ในหน้าต่างแก้ไข", () => {
    const now = new Date("2026-12-30T10:00:00Z");
    expect(parseDateInput("30/12/0569 14:05", now)).toBeNull();
    expect(parseDateInput("30/12/2570 14:05", now)).toBeNull();
    expect(parseDateInput("๓๐/๑๒/๒๕๖๙ ๑๔:๐๕", now)?.toISOString()).toBe(
      "2026-12-30T07:05:00.000Z",
    );
  });
  it("สระอำสองแบบในชื่อถือว่าเหมือนกัน", () => {
    expect(isOwnerName("นาย อ\u0e4d\u0e32นาจ ใ***", ["อ\u0e33นาจ ใจดี"])).toBe(
      true,
    );
    expect(
      isOwnerName("นาย อ\u0e33นาจ ใ***", ["อ\u0e4d\u0e32นาจ\u200b ใจดี"]),
    ).toBe(true);
  });
  it("connection string ผิดรูปแบบไม่ทำให้รหัสผ่านหลุดในข้อความ error", () => {
    let caught: unknown;
    try {
      connect("psql 'postgres://user:S3CRET@host/db'");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(
      JSON.stringify(caught, Object.getOwnPropertyNames(caught)) +
        String((caught as { input?: string }).input),
    ).not.toContain("S3CRET");
  });
});
