import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../lib/db/client";
import { bankMails } from "../lib/db/schema";
import { parseOwnAccounts } from "../lib/mail/accounts";
import type { MailReading, MailTransaction } from "../lib/mail/check";
import type { MailReadings } from "../lib/mail/split";
import { getMails, needsReading, watchMail } from "../lib/mail/store";
import { listTransactions } from "../lib/transactions";
import { clearDb, testDb } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(() => clearDb(db));

const MAIL = { mailId: "18f0c2a9b7d3e415", messageId: "700" };
const reading: MailTransaction = {
  kind: "transaction",
  direction: "out",
  bank: "ไทยพาณิชย์",
  amountSatang: 60_00,
  occurredAt: new Date("2026-12-30T05:30:00Z"),
  timeGuessed: false,
  ownAccount: "1234",
  counterparty: { account: "4321", name: "ร้านข้าวแกง", bank: "กสิกรไทย" },
  reference: "REF123",
  category: "อาหาร",
};
const UNREADABLE: MailReading = {
  kind: "unreadable",
  reason: "ไม่พบยอดที่ AI ตอบในอีเมล",
};
const find = async (mailId = MAIL.mailId) =>
  (await db.select().from(bankMails).where(eq(bankMails.mailId, mailId)))[0];

describe("จำอีเมลธนาคารที่อ่านแล้ว", () => {
  it("เก็บสิ่งที่ใช้จับคู่ และไม่แตะรายการเงิน", async () => {
    expect(await watchMail(db, MAIL, reading, [])).toBe(true);
    expect(await find()).toEqual({
      ...MAIL,
      outcome: "watched",
      transactionId: null,
      direction: "out",
      amountSatang: 60_00,
      occurredAt: reading.occurredAt,
      timeGuessed: false,
      ownKind: null,
      bank: "ไทยพาณิชย์",
      ownAccount: "1234",
      counterAccount: "4321",
      counterName: "ร้านข้าวแกง",
      counterBank: "กสิกรไทย",
      processedAt: expect.any(Date),
    });
    expect(await listTransactions(db, {})).toEqual([]);
  });
  it("จำว่าเงินเข้าออกจากบัญชีใช้จ่ายหรือบัญชีออม ตามค่าตั้งตอนที่อ่าน", async () => {
    const saving = parseOwnAccounts("SCB/1234:ออม,KBANK/4321:ใช้จ่าย");
    await watchMail(db, MAIL, null, saving);
    expect(await find()).toMatchObject({ outcome: "waiting", ownKind: null });
    await watchMail(db, MAIL, reading, saving);
    expect(await find()).toMatchObject({ ownKind: "saving" });
    const spending = parseOwnAccounts("SCB/1234:ใช้จ่าย");
    await watchMail(db, MAIL, reading, spending);
    expect(await find()).toMatchObject({ ownKind: "saving" });
  });
  it.each<[string, MailReading | null, string]>([
    ["อ่านไม่ออก", UNREADABLE, "unreadable"],
    ["ไม่ใช่รายการเงิน", { kind: "not_transaction" }, "not_transaction"],
    ["ยังอ่านไม่ได้ เช่น โควตาหมด", null, "waiting"],
  ])("%s จำไว้โดยไม่มียอด", async (_, result, outcome) => {
    await watchMail(db, MAIL, result, []);
    expect(await find()).toMatchObject({
      outcome,
      amountSatang: null,
      direction: null,
      occurredAt: null,
    });
  });
  it("หลายรายการในฉบับเดียว จำได้ทุกรายการตามลำดับ และไม่ปนกับฉบับอื่น", async () => {
    const item = (amountSatang: number) => ({ ...reading, amountSatang });
    const many: MailReadings = [item(1), item(2), item(3)];
    await watchMail(db, { ...MAIL, mailId: `${MAIL.mailId}2` }, reading, []);
    expect(await watchMail(db, MAIL, many, [])).toBe(true);
    const saved = await getMails(db, MAIL.mailId);
    expect(saved.map((mail) => mail.amountSatang)).toEqual([1, 2, 3]);
    expect(saved.every((mail) => mail.messageId === "700")).toBe(true);
    expect(await watchMail(db, MAIL, [reading], [])).toBe(false);
    expect(await getMails(db, MAIL.mailId)).toEqual(saved);
  });
  it("จำรายการหลังไม่สำเร็จ ต้องไม่เหลือแค่รายการแรก", async () => {
    const bad = { ...reading, amountSatang: -1 };
    await expect(watchMail(db, MAIL, [reading, bad], [])).rejects.toThrow();
    expect(await getMails(db, MAIL.mailId)).toEqual([]);
  });
  it("ฉบับเดิมส่งมาซ้ำ ไม่ทับผลเดิม", async () => {
    await watchMail(db, MAIL, reading, []);
    const before = await find();
    const again = { ...reading, amountSatang: 1 };
    expect(await watchMail(db, { ...MAIL, messageId: "701" }, again, [])).toBe(
      false,
    );
    expect(await watchMail(db, MAIL, null, [])).toBe(false);
    expect(await find()).toEqual(before);
  });
  it.each<[string, MailReading | null]>([
    ["รออ่าน", null],
    ["อ่านไม่ออก", UNREADABLE],
  ])("ฉบับที่%s อ่านใหม่แล้วได้ผลล่าสุดและเวลาล่าสุด", async (_, first) => {
    await watchMail(db, MAIL, first, []);
    const old = new Date("2026-12-01T00:00:00Z");
    await db.update(bankMails).set({ processedAt: old });
    expect(await watchMail(db, MAIL, reading, [])).toBe(true);
    const mail = await find();
    expect(mail).toMatchObject({ outcome: "watched", amountSatang: 60_00 });
    expect(mail!.processedAt.getTime()).toBeGreaterThan(old.getTime());
  });
  it("อ่านเฉพาะฉบับที่ไม่เคยเห็นหรือยังรออยู่", async () => {
    const needed = async (manual: boolean, mailId = MAIL.mailId) =>
      needsReading((await getMails(db, mailId))[0], manual);
    expect(await needed(false)).toBe(true);
    await watchMail(db, MAIL, null, []);
    expect(await needed(false)).toBe(true);
    await watchMail(db, MAIL, UNREADABLE, []);
    expect(await needed(false)).toBe(false);
    expect(await needed(true)).toBe(true);
    expect(await needed(false, "ฉบับอื่น")).toBe(true);
    await watchMail(db, MAIL, reading, []);
    expect(await needed(true)).toBe(false);
  });
  it("ฉบับเดียวกันเข้ามาพร้อมกันหลายครั้ง นับเป็นฉบับเดียว", async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, () => watchMail(db, MAIL, reading, [])),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await db.$count(bankMails)).toBe(1);
  });
});

describe("ฐานข้อมูลไม่รับข้อมูลที่ผิด", () => {
  const row = {
    ...MAIL,
    outcome: "watched" as const,
    direction: "out" as const,
    amountSatang: 100,
    occurredAt: reading.occurredAt,
  };
  it.each<[string, object]>([
    ["เลขบัญชียาวกว่าสี่ตัว", { ownAccount: "0001234567" }],
    ["เลขบัญชีอีกฝ่ายยาวกว่าสี่ตัว", { counterAccount: "0001234567" }],
    ["ยอดเป็นศูนย์", { amountSatang: 0 }],
    ["ผลที่ไม่รู้จัก", { outcome: "x" }],
    ["ทิศทางที่ไม่รู้จัก", { direction: "x" }],
    ["ชนิดบัญชีที่ไม่รู้จัก", { ownKind: "x" }],
    ["รายการที่ไม่มียอด", { amountSatang: null }],
    ["รายการที่ไม่มีทิศทาง", { direction: null }],
    ["รายการที่ไม่มีเวลา", { occurredAt: null }],
  ])("%s", async (_, bad) => {
    await expect(
      db.insert(bankMails).values({ ...row, ...bad } as typeof row),
    ).rejects.toThrow();
    await db.insert(bankMails).values(row);
  });
});
