import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { reportDay, sendMailReport } from "../bot/mail-report";
import type { Db } from "../lib/db/client";
import { bankMails, type BankMailRow } from "../lib/db/schema";
import { recordMail } from "../lib/mail/record";
import { ingestSlip } from "../lib/slips/ingest";
import { deleteTransaction, listTransactions } from "../lib/transactions";
import { clearDb, slip, testDb } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(() => clearDb(db));

/** เวลาไทย */
const at = (time: string) => new Date(`${time}:00+07:00`);
const MORNING = at("2026-12-31T08:00");

let n = 0;
const add = (over: Partial<BankMailRow> = {}) =>
  db.insert(bankMails).values({
    mailId: `m${++n}`,
    outcome: "watched",
    direction: "out",
    amountSatang: 60_00,
    occurredAt: at("2026-12-30T12:30"),
    bank: "ไทยพาณิชย์",
    processedAt: at("2026-12-30T12:55"),
    ...over,
  });
const blank = { direction: null, amountSatang: null, occurredAt: null };
const sendSlip = (amount: string, hour: number, minute: number) =>
  ingestSlip(
    db,
    async () =>
      slip({
        amount,
        hour,
        minute,
        reference: null,
        sender: { name: "สมชาย ใจดี", bank: "ไทยพาณิชย์" },
      }),
    {
      attachmentId: `a${++n}`,
      image: { data: Buffer.alloc(0), mediaType: "image/png" },
      sentAt: at("2026-12-30T20:00"),
      messageUrl: null,
      note: null,
      ownerNames: ["สมชาย ใจดี"],
    },
  );
const report = async (now = MORNING) => {
  const send = vi.fn(async (_: any) => {});
  await sendMailReport(db, send, now);
  return send.mock.calls.map(([body]) => body.embeds[0].toJSON());
};

describe("รายงานเทียบอีเมลกับรายการที่บันทึก", () => {
  it("บอกจำนวนที่บันทึกแล้ว และรายละเอียดของฉบับที่ยังไม่บันทึก", async () => {
    await add();
    await add({
      amountSatang: 1_250_50,
      occurredAt: at("2026-12-30T18:05"),
      counterName: "ร้าน*ก*",
      counterBank: "กสิกรไทย",
    });
    await add({
      direction: "in",
      bank: "เกียรตินาคินภัทร",
      occurredAt: at("2026-12-30T09:00"),
      counterAccount: "4321",
    });
    await sendSlip("60", 12, 30);
    const before = await listTransactions(db, {});
    const [embed, ...rest] = await report();
    expect(rest).toEqual([]);
    expect(embed.title).toBe(
      "เทียบอีเมลธนาคารกับรายการที่บันทึก 30 ธันวาคม 2569",
    );
    expect(embed.description.split("\n")).toEqual([
      "อีเมลแจ้ง 3 รายการ บันทึกแล้ว 1 ยังไม่บันทึก 2",
      "",
      "ยังไม่ได้บันทึก กดปุ่มใต้อีเมลหรือส่งสลิปในห้องสลิปได้",
      "• 30 ธ.ค. 09:00 เกียรตินาคินภัทร +60.00 จาก บัญชีลงท้าย 4321",
      "• 30 ธ.ค. 18:05 ไทยพาณิชย์ -1,250.50 ไปยัง ร้าน\\*ก\\* กสิกรไทย",
    ]);
    expect(await listTransactions(db, {})).toEqual(before);
  });
  it("ตรงทุกฉบับ ยังส่งให้รู้ว่าระบบทำงาน", async () => {
    await add();
    await sendSlip("60", 12, 31);
    const [embed] = await report();
    expect(embed.description).toBe(
      "อีเมลแจ้ง 1 รายการ บันทึกแล้ว 1 ยังไม่บันทึก 0",
    );
  });
  it("ฉบับที่กดบันทึกแล้วไม่ถูกทวง และบอกเมื่อถูกลบทีหลัง", async () => {
    await add({ mailId: "kept" });
    await add({ mailId: "deleted", amountSatang: 70_00 });
    await recordMail(db, "kept", null, []);
    const { tx } = (await recordMail(db, "deleted", null, []))!;
    await deleteTransaction(db, tx.id);
    const [embed] = await report();
    expect(embed.description.split("\n")).toEqual([
      "อีเมลแจ้ง 1 รายการ บันทึกแล้ว 1 ยังไม่บันทึก 0",
      "ลบหลังบันทึก 1 รายการ",
    ]);
  });
  it("บอกจำนวนฉบับที่อ่านไม่ออก รออ่าน และไม่ใช่รายการ", async () => {
    await add({ ...blank, outcome: "unreadable" });
    await add({ ...blank, outcome: "unreadable" });
    await add({ ...blank, outcome: "waiting" });
    await add({ ...blank, outcome: "not_transaction" });
    const [embed] = await report();
    expect(embed.description.split("\n")).toEqual([
      "อ่านไม่ออก 2 ฉบับ",
      "รออ่าน 1 ฉบับ",
      "ไม่ใช่รายการเงิน 1 ฉบับ",
    ]);
  });
  it("อ่านเวลาไม่ออก บอกไว้แทนการแสดงเวลาที่เดา", async () => {
    await add({ timeGuessed: true });
    const [embed] = await report();
    expect(embed.description).toContain(
      "• 30 ธ.ค. (อ่านเวลาไม่ออก) ไทยพาณิชย์ -60.00",
    );
    expect(embed.description).not.toContain("12:30");
  });
  it("ไม่มีอีเมล ไม่ส่งอะไรและไม่จำอะไร", async () => {
    expect(await report()).toEqual([]);
    await add();
    expect(await report()).toHaveLength(1);
  });
  it("หลายร้อยฉบับยังไม่เกินที่ Discord รับ", async () => {
    await db.insert(bankMails).values(
      Array.from({ length: 300 }, (_, i) => ({
        mailId: `x${i}`,
        outcome: "watched" as const,
        direction: "out" as const,
        amountSatang: 100 + i,
        occurredAt: at("2026-12-30T12:30"),
        bank: "ไทยพาณิชย์",
        counterName: "*".repeat(200),
        processedAt: at("2026-12-30T12:55"),
      })),
    );
    const [embed] = await report();
    expect(embed.description.length).toBeLessThanOrEqual(4096);
    expect(embed.description).toMatch(/\nและอีก \d+ รายการ$/);
  });
});

describe("ส่งเมื่อไร", () => {
  it("รอบของวันนี้เริ่มแปดโมง ก่อนนั้นยังเป็นรอบของเมื่อวาน", () => {
    expect(reportDay(at("2026-12-31T07:59"))).toBe("2026-12-30");
    expect(reportDay(at("2026-12-31T08:00"))).toBe("2026-12-31");
    expect(reportDay(at("2026-12-31T23:59"))).toBe("2026-12-31");
  });
  it("ก่อนแปดโมงยังไม่ส่ง แปดโมงส่งครั้งเดียว", async () => {
    await add();
    expect(await report(at("2026-12-31T00:01"))).toEqual([]);
    expect(await report(at("2026-12-31T07:59"))).toEqual([]);
    expect(await report(at("2026-12-31T08:00"))).toHaveLength(1);
    expect(await report(at("2026-12-31T08:01"))).toEqual([]);
    expect(await report(at("2027-01-01T08:00"))).toEqual([]);
  });
  it("ฉบับที่มาหลังเที่ยงคืน อยู่ในรายงานวันถัดไป ไม่ตกหล่นและไม่ซ้ำ", async () => {
    await add();
    await add({
      amountSatang: 70_00,
      occurredAt: at("2026-12-30T23:50"),
      processedAt: at("2026-12-31T00:00"),
    });
    const [first] = await report();
    expect(first.description).toContain("-60.00");
    expect(first.description).not.toContain("-70.00");
    const [second] = await report(at("2027-01-01T08:00"));
    expect(second.title).toContain("31 ธันวาคม 2569");
    expect(second.description).toContain("-70.00");
    expect(second.description).not.toContain("-60.00");
  });
  it("บอทปิดหลายวัน รวมเป็นฉบับเดียวและบอกช่วงวันที่", async () => {
    await add();
    expect(await report()).toHaveLength(1);
    await add({ processedAt: at("2026-12-31T10:00") });
    await add({ processedAt: at("2027-01-02T10:00") });
    const [embed, ...rest] = await report(at("2027-01-05T09:00"));
    expect(rest).toEqual([]);
    expect(embed.title).toBe(
      "เทียบอีเมลธนาคารกับรายการที่บันทึก 31 ธันวาคม 2569 ถึง 2 มกราคม 2570",
    );
    expect(embed.description).toContain("อีเมลแจ้ง 2 รายการ");
  });
  it("ส่งไม่สำเร็จ รอบหน้าส่งใหม่", async () => {
    await add();
    const broken = async () => {
      throw new Error("Discord ล่ม");
    };
    await expect(sendMailReport(db, broken, MORNING)).rejects.toThrow();
    expect(await report()).toHaveLength(1);
  });
});
