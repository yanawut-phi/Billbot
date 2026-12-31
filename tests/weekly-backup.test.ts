import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendWeeklyBackup } from "../bot/weekly-backup";
import { parseBackup, readBackup, restoreBackup } from "../lib/backup";
import { setBudget } from "../lib/budgets";
import type { Db } from "../lib/db/client";
import { processedAttachments } from "../lib/db/schema";
import { saveManual } from "../lib/transactions";
import { clearDb, testDb } from "./helpers";

let db: Db;
let target: Db;
beforeAll(async () => {
  [db, target] = await Promise.all([testDb(), testDb()]);
});
beforeEach(async () => {
  await Promise.all([clearDb(db), clearDb(target)]);
});

/** เวลาไทย วันที่ 28 ธ.ค. 2026 และ 4 ม.ค. 2027 เป็นวันจันทร์ */
const at = (time: string) => new Date(`${time}:00+07:00`);
const outbox = () => {
  const send = vi.fn(async (_: any) => {});
  return {
    send,
    files: () => send.mock.calls.flatMap(([body]) => body.files ?? []),
    texts: () => send.mock.calls.map(([body]) => body.content as string),
  };
};
const add = (id: string) =>
  saveManual(db, id, {
    type: "expense",
    category: "อาหาร",
    amountSatang: 60_00,
    occurredAt: at("2026-12-30T12:30"),
    note: "ข้าวเที่ยง",
  });

describe("ส่งไฟล์สำรองทุกสัปดาห์", () => {
  it("ครั้งแรกส่งทันที แล้วส่งอีกครั้งเมื่อถึงวันจันทร์ตามเวลาไทย", async () => {
    const box = outbox();
    const sentAfter = async (time: string) => {
      await sendWeeklyBackup(db, box.send, { now: at(time) });
      return box.files().map((f) => f.name);
    };
    expect(await sentAfter("2026-12-31T09:00")).toEqual([
      "slips-2026-12-31.json",
    ]);
    expect(await sentAfter("2026-12-31T21:00")).toHaveLength(1);
    expect(await sentAfter("2027-01-03T23:59")).toHaveLength(1);
    expect(await sentAfter("2027-01-04T00:00")).toEqual([
      "slips-2026-12-31.json",
      "slips-2027-01-04.json",
    ]);
    expect(await sentAfter("2027-01-04T00:01")).toHaveLength(2);
  });
  it("ปิดบอทข้ามวันจันทร์ เปิดมาวันไหนก็ได้ไฟล์เดียว", async () => {
    await sendWeeklyBackup(db, outbox().send, { now: at("2026-12-28T00:01") });
    const box = outbox();
    await sendWeeklyBackup(db, box.send, { now: at("2027-01-20T18:00") });
    await sendWeeklyBackup(db, box.send, { now: at("2027-01-24T18:00") });
    expect(box.files()).toHaveLength(1);
  });
  it("ไฟล์ที่ได้กู้คืนลงฐานข้อมูลว่างได้ครบทุกตาราง", async () => {
    await add("a");
    await add("b");
    await setBudget(db, "อาหาร", 4000_00, at("2026-12-30T12:00"));
    await db
      .insert(processedAttachments)
      .values({ attachmentId: "1", outcome: "not_slip" });
    const before = await readBackup(db);
    const box = outbox();
    await sendWeeklyBackup(db, box.send, { now: at("2026-12-31T09:00") });
    const backup = parseBackup(box.files()[0].attachment.toString("utf8"));
    expect(await restoreBackup(target, backup!)).toBe(true);
    expect(await readBackup(target)).toEqual(before);
    expect(before.transactions).toHaveLength(2);
    expect(box.texts()[0]).toContain("2 รายการ");
  });
  it("ส่งไม่สำเร็จ ไม่นับว่าส่งแล้ว รอบถัดไปส่งใหม่", async () => {
    const box = outbox();
    box.send.mockRejectedValueOnce(new Error("เน็ตหลุด"));
    const now = at("2026-12-31T09:00");
    await expect(sendWeeklyBackup(db, box.send, { now })).rejects.toThrow(
      "เน็ตหลุด",
    );
    box.send.mockClear();
    await sendWeeklyBackup(db, box.send, { now });
    expect(box.files()).toHaveLength(1);
  });
});

describe("ส่งไฟล์ไม่ได้", () => {
  it("ส่งของสัปดาห์นี้แล้ว ไม่ถามซ้ำว่าส่งได้ไหม", async () => {
    const box = outbox();
    const blocked = vi.fn(async () => undefined);
    for (const day of ["28", "29", "30"])
      await sendWeeklyBackup(db, box.send, {
        now: at(`2026-12-${day}T09:00`),
        blocked,
      });
    expect(box.files()).toHaveLength(1);
    expect(blocked).toHaveBeenCalledTimes(1);
  });
  it("บอกเหตุผลสัปดาห์ละครั้งโดยไม่แนบไฟล์ และส่งให้เมื่อแก้แล้ว", async () => {
    const box = outbox();
    const run = (time: string, reason?: string) =>
      sendWeeklyBackup(db, box.send, {
        now: at(time),
        blocked: async () => reason,
      });
    await run("2026-12-29T09:00", "ห้องไม่เป็นส่วนตัว");
    await run("2026-12-30T09:00", "ห้องไม่เป็นส่วนตัว");
    expect(box.texts()).toEqual([
      expect.stringContaining("ห้องไม่เป็นส่วนตัว"),
    ]);
    expect(box.files()).toHaveLength(0);
    await run("2026-12-31T09:00");
    expect(box.files()).toHaveLength(1);
    await run("2027-01-04T09:00", "ห้องไม่เป็นส่วนตัว");
    expect(box.texts()).toHaveLength(3);
    expect(box.files()).toHaveLength(1);
  });
  it("ไฟล์ใหญ่เกินที่ Discord รับ บอกให้ใช้ npm run export แทน", async () => {
    await add("a");
    const box = outbox();
    const now = at("2026-12-31T09:00");
    await sendWeeklyBackup(db, box.send, { now, maxBytes: 100 });
    await sendWeeklyBackup(db, box.send, { now, maxBytes: 100 });
    expect(box.texts()).toEqual([expect.stringContaining("npm run export")]);
    expect(box.files()).toHaveLength(0);
  });
});
