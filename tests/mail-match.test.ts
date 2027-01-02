import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../lib/db/client";
import {
  bankMails,
  transactions,
  type BankMailRow,
  type Transaction,
} from "../lib/db/schema";
import {
  compareWithSlips,
  couldBeSame,
  pairUp,
  type MailTx,
} from "../lib/mail/match";
import { clearDb, testDb } from "./helpers";

/** เวลาไทยของวันที่ 30 ธ.ค. 2569 */
const at = (time: string) =>
  new Date(`2026-12-30T${time.length === 5 ? `${time}:00` : time}+07:00`);

let n = 0;
const mail = (over: Partial<BankMailRow> = {}) => ({
  mailId: `m${++n}`,
  messageId: null,
  outcome: "watched" as const,
  transactionId: null,
  direction: "out" as const,
  amountSatang: 60_00,
  occurredAt: at("12:30"),
  timeGuessed: false,
  ownKind: null,
  bank: "ไทยพาณิชย์",
  ownAccount: "1234",
  counterAccount: null,
  counterName: null,
  counterBank: null,
  processedAt: at("12:55"),
  ...over,
});
const asTx = (over: Partial<BankMailRow> = {}) => mail(over) as MailTx;
const slip = (over: Partial<Transaction> = {}): Transaction => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  type: "expense",
  amountSatang: 60_00,
  occurredAt: at("12:30"),
  senderName: "สมชาย ใจดี",
  senderBank: "ไทยพาณิชย์",
  receiverName: "ร้านข้าวแกง",
  receiverBank: "กสิกรไทย",
  reference: null,
  category: "อาหาร",
  note: null,
  messageUrl: null,
  dedupeKey: `ref:${n}`,
  createdAt: at("12:31"),
  ...over,
});

describe("อีเมลกับสลิปอาจเป็นรายการเดียวกัน", () => {
  it.each<[string, Partial<BankMailRow>, Partial<Transaction>, boolean]>([
    ["ยอด เวลา ทิศทาง และธนาคารตรงกัน", {}, {}, true],
    ["ยอดต่างกันหนึ่งสตางค์", { amountSatang: 60_01 }, {}, false],
    ["อีเมลช้ากว่าสองนาทีพอดี", { occurredAt: at("12:32") }, {}, true],
    ["อีเมลเร็วกว่าสองนาทีพอดี", { occurredAt: at("12:28") }, {}, true],
    ["เกินไปหนึ่งวินาที", { occurredAt: at("12:32:01") }, {}, false],
    ["เร็วเกินไปหนึ่งวินาที", { occurredAt: at("12:27:59") }, {}, false],
    [
      "ข้ามเที่ยงคืนและสิ้นปี",
      { occurredAt: new Date("2026-12-31T17:00:30Z") },
      { occurredAt: new Date("2026-12-31T16:59:00Z") },
      true,
    ],
    ["อ่านเวลาในอีเมลไม่ออก", { timeGuessed: true }, {}, false],
    ["เงินออกกับสลิปรายรับ", {}, { type: "income" }, false],
    ["เงินเข้ากับสลิปรายจ่าย", { direction: "in" }, {}, false],
    ["เงินออกกับสลิปที่รอระบุประเภท", {}, { type: "pending" }, true],
    [
      "เงินเข้ากับสลิปรายรับ ดูธนาคารผู้รับ",
      { direction: "in" },
      { type: "income", senderBank: "กรุงไทย", receiverBank: "ไทยพาณิชย์" },
      true,
    ],
    [
      "เงินเข้าคนละธนาคารกับผู้รับบนสลิป",
      { direction: "in" },
      { type: "income", senderBank: "ไทยพาณิชย์", receiverBank: "กรุงไทย" },
      false,
    ],
    ["เงินออกคนละธนาคาร", {}, { senderBank: "เกียรตินาคินภัทร" }, false],
    ["สลิปเขียนชื่อธนาคารแบบย่อ", {}, { senderBank: "SCB" }, true],
    ["สลิปเขียนชื่อย่อของธนาคารอื่น", {}, { senderBank: "KKP" }, false],
    ["อ่านธนาคารบนสลิปไม่ออก", {}, { senderBank: null }, true],
    ["ไม่รู้จักชื่อที่อยู่บนสลิป", {}, { senderBank: "พร้อมเพย์" }, true],
    ["พิมพ์เองด้วย /expense", {}, { dedupeKey: "manual:1" }, false],
  ])("%s", (_, m, s, expected) => {
    expect(couldBeSame(asTx(m), slip(s))).toBe(expected);
  });
  it("โอนให้ตัวเอง ตรงกับทั้งอีเมลขาออกและขาเข้า", () => {
    const own = slip({ type: "transfer", receiverBank: "เกียรตินาคินภัทร" });
    const into = asTx({ direction: "in", bank: "เกียรตินาคินภัทร" });
    expect(couldBeSame(asTx(), own)).toBe(true);
    expect(couldBeSame(into, own)).toBe(true);
    expect([...pairUp([asTx(), into], [own]).values()]).toEqual([own, own]);
  });
});

describe("จับคู่หนึ่งต่อหนึ่ง", () => {
  it("จ่ายเท่ากันสองครั้งแต่มีสลิปใบเดียว เหลืออีเมลหนึ่งฉบับ", () => {
    const [first, second] = [asTx(), asTx({ occurredAt: at("12:31") })];
    const pairs = pairUp([first, second], [slip()]);
    expect([...pairs.keys()]).toEqual([first]);
  });
  it("มีหลายใบที่ใกล้กัน เลือกใบที่เวลาใกล้ที่สุด", () => {
    const [far, near] = [slip({ occurredAt: at("12:28") }), slip()];
    const m = asTx();
    expect(pairUp([m], [far, near]).get(m)).toBe(near);
  });
  it("ใบที่ใกล้ที่สุดเป็นคู่เดียวของฉบับอื่น สลับให้จับคู่ได้ครบ", () => {
    // ฉบับหลังใกล้ใบ 12:32 ที่สุด แต่ฉบับแรกจับคู่ได้แค่ใบนั้น
    const early = asTx({ occurredAt: at("12:30") });
    const late = asTx({ occurredAt: at("12:32:30") });
    const a = slip({ occurredAt: at("12:32") });
    const b = slip({ occurredAt: at("12:34") });
    for (const mails of [
      [early, late],
      [late, early],
    ]) {
      const pairs = pairUp(mails, [a, b]);
      expect(pairs.get(early)).toBe(a);
      expect(pairs.get(late)).toBe(b);
    }
  });
  it("ฉบับที่มาก่อนไม่เสียคู่ให้ฉบับที่มาทีหลัง", () => {
    const first = asTx({ occurredAt: at("12:31") });
    const closer = asTx({ occurredAt: at("12:30") });
    expect(pairUp([first, closer], [slip()]).has(first)).toBe(true);
    expect(pairUp([first, closer], [slip()]).has(closer)).toBe(false);
  });
  it("จำนวนคู่มากที่สุดเท่าที่เป็นไปได้ ไม่ว่าจะเรียงลำดับอย่างไร", () => {
    // สุ่มแบบกำหนดเมล็ด แล้วเทียบกับการลองทุกทาง
    let seed = 7;
    const random = (max: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 16) % max;
    };
    const best = (mails: MailTx[], slips: Transaction[]): number => {
      const [m, ...rest] = mails;
      if (!m) return 0;
      return Math.max(
        best(rest, slips),
        ...slips.flatMap((s, i) =>
          couldBeSame(m, s) ? [1 + best(rest, slips.toSpliced(i, 1))] : [],
        ),
      );
    };
    for (let round = 0; round < 300; round++) {
      const time = () => new Date(at("12:30").getTime() + random(9) * 60_000);
      const mails = Array.from({ length: 1 + random(4) }, () =>
        asTx({
          occurredAt: time(),
          bank: ["ไทยพาณิชย์", "เกียรตินาคินภัทร"][random(2)]!,
        }),
      );
      const slips = Array.from({ length: random(5) }, () =>
        slip({
          occurredAt: time(),
          senderBank: ["ไทยพาณิชย์", "KKP", null][random(3)]!,
        }),
      );
      const pairs = pairUp(mails, slips);
      expect(pairs.size).toBe(best(mails, slips));
      expect(new Set(pairs.values()).size).toBe(pairs.size);
      for (const [m, s] of pairs) expect(couldBeSame(m, s)).toBe(true);
    }
  });
});

describe("เทียบอีเมลกับสลิปที่บันทึกไว้", () => {
  let db: Db;
  beforeAll(async () => {
    db = await testDb();
  });
  beforeEach(() => clearDb(db));
  const noon = at("12:00");
  const midnight = new Date("2026-12-30T17:00:00Z");
  const compare = (from: Date | null = null, to = midnight) =>
    compareWithSlips(db, { from, to });

  it("แยกฉบับที่มีสลิป ไม่มีสลิป และที่ไม่มียอด", async () => {
    const [paid, lost] = [
      mail(),
      mail({ amountSatang: 45_00, occurredAt: at("18:00") }),
    ];
    const blank = {
      direction: null,
      amountSatang: null,
      occurredAt: null,
      bank: null,
      ownAccount: null,
    };
    await db
      .insert(bankMails)
      .values([
        paid,
        lost,
        mail({ ...blank, outcome: "unreadable" }),
        mail({ ...blank, outcome: "waiting" }),
        mail({ ...blank, outcome: "not_transaction" }),
      ]);
    await db.insert(transactions).values(slip());
    const result = await compare();
    expect(result.matched.map((m) => m.mailId)).toEqual([paid.mailId]);
    expect(result.missing.map((m) => m.mailId)).toEqual([lost.mailId]);
    expect(result.others.map((m) => m.outcome).sort()).toEqual([
      "not_transaction",
      "unreadable",
      "waiting",
    ]);
  });
  it("ฉบับที่กดบันทึกหรือจับคู่แล้วนับว่าบันทึก แม้แก้เวลาของรายการไปแล้ว", async () => {
    const tx = slip({ occurredAt: new Date("2026-11-01T00:00:00Z") });
    await db.insert(transactions).values(tx);
    await db
      .insert(bankMails)
      .values([
        mail({ outcome: "saved", transactionId: tx.id }),
        mail({ outcome: "matched", transactionId: tx.id, direction: "in" }),
      ]);
    const result = await compare();
    expect(result.matched).toHaveLength(2);
    expect(result.missing).toEqual([]);
  });
  it("รายการที่เจ้าของลบหลังบันทึก ไม่ถูกทวงและไม่นับว่าบันทึก", async () => {
    await db
      .insert(bankMails)
      .values(mail({ outcome: "saved", transactionId: slip().id }));
    expect(await compare()).toMatchObject({
      matched: [],
      missing: [],
      others: [{ outcome: "saved" }],
    });
  });
  it("รายการที่เป็นคู่ของฉบับอื่นแล้ว ไม่ถูกนับให้ฉบับที่ยังไม่บันทึก", async () => {
    const tx = slip();
    const pressed = mail({ outcome: "saved", transactionId: tx.id });
    const forgotten = mail({ occurredAt: at("12:31") });
    await db.insert(transactions).values(tx);
    await db.insert(bankMails).values([forgotten, pressed]);
    const result = await compare();
    expect(result.matched.map((m) => m.mailId)).toEqual([pressed.mailId]);
    expect(result.missing.map((m) => m.mailId)).toEqual([forgotten.mailId]);
  });
  it("นับเฉพาะฉบับที่อ่านในช่วงนั้น รวมต้นช่วงแต่ไม่รวมท้ายช่วง", async () => {
    const times = ["11:59:59", "12:00", "23:59:59"].map(at);
    await db
      .insert(bankMails)
      .values([...times, midnight].map((processedAt) => mail({ processedAt })));
    expect((await compare(noon)).missing).toHaveLength(2);
    expect((await compare()).missing).toHaveLength(3);
  });
  it("สลิปที่เป็นคู่ของฉบับในรายงานก่อนหน้า ไม่ถูกนับให้ฉบับใหม่ซ้ำ", async () => {
    // ฉบับใหม่ทำรายการก่อนและเวลาตรงกับสลิปกว่า แต่มาถึงทีหลัง
    const old = mail({ occurredAt: at("12:31"), processedAt: at("11:00") });
    const fresh = mail({ processedAt: at("13:00") });
    await db.insert(bankMails).values([old, fresh]);
    await db.insert(transactions).values(slip());
    const result = await compare(noon);
    expect(result.matched).toEqual([]);
    expect(result.missing.map((m) => m.mailId)).toEqual([fresh.mailId]);
  });
  it("เรียงฉบับที่ไม่มีสลิปตามเวลาทำรายการ", async () => {
    await db
      .insert(bankMails)
      .values(
        ["15:00", "09:00", "12:00"].map((t) => mail({ occurredAt: at(t) })),
      );
    const { missing } = await compare();
    expect(missing.map((m) => m.occurredAt)).toEqual(
      ["09:00", "12:00", "15:00"].map(at),
    );
  });
  it("ฉบับที่อ่านเวลาไม่ออก อยู่ในกลุ่มไม่พบสลิป", async () => {
    await db.insert(bankMails).values(mail({ timeGuessed: true }));
    await db.insert(transactions).values(slip());
    expect((await compare()).missing).toHaveLength(1);
  });
  it("ไม่มีอีเมลเลย หรือยังไม่ได้สร้างตาราง ได้ผลว่าง", async () => {
    const empty = { matched: [], missing: [], others: [] };
    expect(await compare()).toEqual(empty);
    const old = await testDb();
    await old.execute(sql`drop table bank_mails`);
    expect(await compareWithSlips(old, { from: null, to: midnight })).toEqual(
      empty,
    );
  });
});
