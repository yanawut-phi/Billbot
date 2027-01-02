import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { rememberCategory } from "../lib/category-memory";
import type { Db } from "../lib/db/client";
import {
  bankMails,
  transactions,
  type BankMailRow,
  type Transaction,
} from "../lib/db/schema";
import { parseOwnAccounts } from "../lib/mail/accounts";
import type { MailTx } from "../lib/mail/match";
import { planMails } from "../lib/mail/plan";
import { linkRecorded, recordMail } from "../lib/mail/record";
import {
  deleteTransaction,
  listTransactions,
  saveManual,
  updateTransaction,
} from "../lib/transactions";
import { loadOverview } from "../lib/overview";
import { clearDb, testDb } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(() => clearDb(db));

const ACCOUNTS = parseOwnAccounts("SCB/1234:ใช้จ่าย,KKP/5678:ออม");
/** เวลาไทยของวันที่ 30 ธ.ค. 2569 */
const at = (time: string) => new Date(`2026-12-30T${time}:00+07:00`);

/** จ่ายร้านข้าวแกง 60 บาทจากไทยพาณิชย์ */
async function addMail(mailId: string, over: Partial<BankMailRow> = {}) {
  const [row] = await db
    .insert(bankMails)
    .values({
      mailId,
      messageId: "900",
      outcome: "watched",
      direction: "out",
      amountSatang: 60_00,
      occurredAt: at("12:30"),
      ownKind: "spending",
      bank: "ไทยพาณิชย์",
      ownAccount: "1234",
      counterAccount: "9876",
      counterName: "ร้านข้าวแกง",
      counterBank: "กสิกรไทย",
      ...over,
    })
    .returning();
  return row as MailTx;
}
const fromUnknown = {
  counterAccount: null,
  counterName: null,
  counterBank: null,
};
/** สองฉบับของการโอน 50 บาทจากไทยพาณิชย์เข้าบัญชีออม ฝั่งรับไม่บอกว่าจากใคร */
const addOut = (over: Partial<BankMailRow> = {}) =>
  addMail("out", {
    amountSatang: 50_00,
    ...fromUnknown,
    counterAccount: "5678",
    counterBank: "เกียรตินาคินภัทร",
    ...over,
  });
const addIn = (over: Partial<BankMailRow> = {}) =>
  addMail("in", {
    direction: "in",
    amountSatang: 50_00,
    occurredAt: at("12:31"),
    ownKind: "saving",
    bank: "เกียรตินาคินภัทร",
    ownAccount: "5678",
    ...fromUnknown,
    ...over,
  });
const addSlip = async (over: Partial<Transaction> = {}) => {
  const [tx] = await db
    .insert(transactions)
    .values({
      type: "expense",
      amountSatang: 60_00,
      occurredAt: at("12:30"),
      senderName: "สมชาย ใจดี",
      senderBank: "ไทยพาณิชย์",
      receiverName: "ร้านข้าวแกง",
      receiverBank: "กสิกรไทย",
      category: "อาหาร",
      dedupeKey: `ref:${Math.random()}`,
      ...over,
    })
    .returning();
  return tx!;
};
const press = (mailId: string, category: "อาหาร" | null = "อาหาร") =>
  recordMail(db, mailId, category, ACCOUNTS);
const all = () => listTransactions(db, {});
const rowOf = async (mailId: string) =>
  (await db.select().from(bankMails).where(eq(bankMails.mailId, mailId)))[0]!;
const planOf = async (mail: MailTx, category: "อาหาร" | null = "อาหาร") =>
  (await planMails(db, [{ mail, category }], ACCOUNTS))[0]!;

describe("จ่ายและรับตรงที่บัญชีออม", () => {
  const KKP = {
    ownKind: "saving",
    bank: "เกียรตินาคินภัทร",
    ownAccount: "5678",
  } as const;
  const balance = async () => {
    const { ready, saved } = await loadOverview(db, "2026-12-30", "2026-12-30");
    return { ready, saved };
  };
  it("กดบันทึกแล้วหักจากเงินออม", async () => {
    await addMail("m1", KKP);
    expect(await press("m1")).toMatchObject({ how: "saved", atSavings: true });
    expect(await balance()).toEqual({ ready: 0, saved: -60_00 });
  });
  it("จากบัญชีใช้จ่ายยังหักจากคงเหลือ", async () => {
    await addMail("m1");
    expect(await press("m1")).toMatchObject({ atSavings: false });
    expect(await balance()).toEqual({ ready: -60_00, saved: 0 });
  });
  it("ส่งสลิปก่อน อีเมลมาแล้วย้ายไปหักจากเงินออม", async () => {
    await addSlip({ senderBank: "เกียรตินาคินภัทร" });
    expect(await balance()).toEqual({ ready: -60_00, saved: 0 });
    const mail = await addMail("m1", KKP);
    await linkRecorded(db, [await planOf(mail)]);
    expect(await balance()).toEqual({ ready: 0, saved: -60_00 });
  });
  it("เพิ่มบัญชีใน OWN_ACCOUNTS หลังอีเมลมาถึง แล้วกดบันทึก ใช้ค่าล่าสุด", async () => {
    await addMail("m1", { ...KKP, ownKind: null });
    expect(await press("m1")).toMatchObject({ atSavings: true });
    expect(await balance()).toEqual({ ready: 0, saved: -60_00 });
  });
  it("เอาบัญชีออกจาก OWN_ACCOUNTS แล้วกดบันทึก ยังจำที่เคยรู้", async () => {
    await addMail("m1", KKP);
    expect(await recordMail(db, "m1", null, [])).toMatchObject({
      atSavings: true,
    });
    expect(await balance()).toEqual({ ready: 0, saved: -60_00 });
  });
  it("เงินเข้าบัญชีออมที่กลายเป็นการโอนทีหลัง ยอดรวมถูกทั้งก่อนและหลัง", async () => {
    await addIn();
    await press("in", null);
    expect(await balance()).toEqual({ ready: 0, saved: 50_00 });
    await addOut();
    expect(await press("out", null)).toMatchObject({
      how: "merged",
      atSavings: false,
    });
    // โอนจากบัญชีใช้จ่ายที่ไม่มียอดยกมา จึงดึงเงินออมกลับมาชดเชยทั้งหมด
    expect(await balance()).toEqual({ ready: 0, saved: 0 });
  });
});

describe("กดบันทึก", () => {
  it("ได้รายการครบทุกช่อง และจำว่าอีเมลฉบับนี้บันทึกแล้ว", async () => {
    await addMail("m1");
    const result = await press("m1");
    expect(result).toMatchObject({ how: "saved", remembered: false });
    expect(await all()).toMatchObject([
      {
        id: result!.tx.id,
        type: "expense",
        category: "อาหาร",
        amountSatang: 60_00,
        occurredAt: at("12:30"),
        senderName: "บัญชีลงท้าย 1234",
        senderBank: "ไทยพาณิชย์",
        receiverName: "ร้านข้าวแกง",
        receiverBank: "กสิกรไทย",
        dedupeKey: "mail:m1",
      },
    ]);
    expect(await rowOf("m1")).toMatchObject({
      outcome: "saved",
      transactionId: result!.tx.id,
    });
  });
  it("เงินเข้าเป็นรายรับ ไม่บอกผู้โอนก็เว้นไว้ ไม่มีหมวดก็เป็นอื่นๆ", async () => {
    await addIn();
    expect(await press("in", null)).toMatchObject({
      tx: {
        type: "income",
        category: "อื่นๆ",
        senderName: null,
        senderBank: null,
        receiverName: "บัญชีลงท้าย 5678",
        receiverBank: "เกียรตินาคินภัทร",
      },
    });
  });
  it("ไม่มีชื่อผู้รับ ใช้เลขท้ายบัญชีแทน", async () => {
    await addMail("m1", { counterName: null });
    expect((await press("m1"))!.tx.receiverName).toBe("บัญชีลงท้าย 9876");
  });
  it("กดซ้ำ แม้พร้อมกัน บันทึกครั้งเดียว", async () => {
    await addMail("m1");
    const results = await Promise.all([press("m1"), press("m1")]);
    expect(results.map((r) => r!.how).sort()).toEqual(["recorded", "saved"]);
    expect(results[0]!.tx.id).toBe(results[1]!.tx.id);
    expect(await all()).toHaveLength(1);
    expect((await rowOf("m1")).outcome).toBe("saved");
  });
  it("กดซ้ำหลังแก้ยอดและเวลาเอง ยังรู้ว่าเป็นรายการเดิม", async () => {
    await addMail("m1");
    const { tx } = (await press("m1"))!;
    await updateTransaction(db, tx.id, {
      amountSatang: 1,
      occurredAt: at("01:00"),
    });
    expect(await press("m1")).toMatchObject({
      how: "recorded",
      tx: { id: tx.id, amountSatang: 1 },
    });
    expect(await all()).toHaveLength(1);
  });
  it("ลบรายการไปแล้วกดปุ่มอีกครั้ง บันทึกใหม่ได้", async () => {
    await addMail("m1");
    await deleteTransaction(db, (await press("m1"))!.tx.id);
    const again = await press("m1");
    expect(again!.how).toBe("saved");
    expect(await all()).toHaveLength(1);
    expect((await rowOf("m1")).transactionId).toBe(again!.tx.id);
  });
  it("กู้ข้อมูลแล้วอีเมลลืมว่าบันทึกไปแล้ว ยังไม่บันทึกซ้ำ", async () => {
    await addMail("m1");
    await press("m1");
    await db
      .update(bankMails)
      .set({ outcome: "watched", transactionId: null, timeGuessed: true });
    expect((await press("m1"))!.how).toBe("recorded");
    expect(await all()).toHaveLength(1);
  });
  it.each(["waiting", "unreadable", "not_transaction"] as const)(
    "ฉบับที่ไม่มียอด (%s) หรือไม่มีในระบบ ไม่บันทึกอะไร",
    async (outcome) => {
      await db.insert(bankMails).values({ mailId: "m1", outcome });
      expect(await press("m1")).toBeNull();
      expect(await press("ไม่มี")).toBeNull();
      expect(await all()).toEqual([]);
    },
  );
  it("แต่ละรายการในฉบับเดียวกันบันทึกแยกกัน", async () => {
    await addMail("m1");
    await addMail("m1.2");
    await press("m1");
    expect((await press("m1.2"))!.how).toBe("saved");
    expect((await all()).map((tx) => tx.dedupeKey).sort()).toEqual([
      "mail:m1",
      "mail:m1.2",
    ]);
  });
});

describe("หมวดที่เจ้าของเคยแก้", () => {
  it("ใช้แทนหมวดที่ AI เลือก ทั้งตอนแสดงและตอนบันทึก", async () => {
    const mail = await addMail("m1");
    await rememberCategory(db, {
      type: "expense",
      receiverName: "ร้านข้าวแกง",
      category: "บันเทิง",
    });
    expect(await planOf(mail)).toMatchObject({
      kind: { type: "expense", category: "บันเทิง" },
      remembered: true,
    });
    expect(await press("m1")).toMatchObject({
      remembered: true,
      tx: { category: "บันเทิง" },
    });
  });
  it("ไม่มีชื่อผู้รับ จำจากเลขท้ายบัญชี", async () => {
    await addMail("m1", { counterName: null });
    await rememberCategory(db, (await press("m1"))!.tx);
    const next = await addMail("m2", {
      counterName: null,
      occurredAt: at("18:00"),
    });
    expect((await planOf(next, null)).kind.category).toBe("อาหาร");
  });
  it("ไม่ใช้กับเงินเข้า", async () => {
    for (const receiverName of ["ร้านข้าวแกง", "บัญชีลงท้าย 1234"])
      await rememberCategory(db, {
        type: "expense",
        receiverName,
        category: "บันเทิง",
      });
    const mail = await addMail("m1", { direction: "in" });
    expect(await planOf(mail)).toMatchObject({
      kind: { type: "income", category: "อาหาร" },
      remembered: false,
    });
  });
});

describe("มีสลิปของรายการนี้อยู่แล้ว", () => {
  it("กดแล้วไม่บันทึกซ้ำ และจำคู่ไว้", async () => {
    await addMail("m1");
    const slip = await addSlip({ occurredAt: at("12:32") });
    expect(await press("m1")).toMatchObject({
      how: "recorded",
      tx: { id: slip.id },
    });
    expect(await all()).toHaveLength(1);
    expect(await rowOf("m1")).toMatchObject({
      outcome: "matched",
      transactionId: slip.id,
    });
  });
  it("บอกตั้งแต่ตอนแสดง แล้วจำคู่โดยไม่ต้องกด", async () => {
    const mail = await addMail("m1");
    const slip = await addSlip();
    const plans = await planMails(db, [{ mail, category: null }], ACCOUNTS);
    expect(plans[0]!.recorded?.id).toBe(slip.id);
    expect((await rowOf("m1")).outcome).toBe("watched");
    await linkRecorded(db, plans);
    expect(await rowOf("m1")).toMatchObject({
      outcome: "matched",
      transactionId: slip.id,
    });
  });
  it("จำคู่ไม่ทับฉบับที่บันทึกไปแล้ว", async () => {
    const mail = await addMail("m1");
    await press("m1");
    await linkRecorded(
      db,
      await planMails(db, [{ mail, category: null }], ACCOUNTS),
    );
    expect((await rowOf("m1")).outcome).toBe("saved");
  });
  it("จ่ายเท่ากันสองครั้งแต่มีสลิปใบเดียว อีกฉบับยังบันทึกได้", async () => {
    await addMail("m1");
    await addMail("m2", { occurredAt: at("12:31") });
    await addSlip();
    expect((await press("m1"))!.how).toBe("recorded");
    expect((await press("m2"))!.how).toBe("saved");
    expect(await all()).toHaveLength(2);
  });
  it("สองรายการในฉบับเดียวไม่อ้างสลิปใบเดียวกัน", async () => {
    const mails = [await addMail("m1"), await addMail("m1.2")];
    await addSlip();
    const plans = await planMails(
      db,
      mails.map((mail) => ({ mail, category: null })),
      ACCOUNTS,
    );
    expect(plans.map((p) => !!p.recorded)).toEqual([true, false]);
    expect(plans[1]!.similar).toBeUndefined();
  });
  it("มีหลายใบ เลือกใบที่เวลาใกล้ที่สุด", async () => {
    const mail = await addMail("m1");
    await addSlip({ occurredAt: at("12:28") });
    const near = await addSlip({ occurredAt: at("12:31") });
    expect((await planOf(mail)).recorded?.id).toBe(near.id);
  });
  it("ทำรายการคาบเกี่ยวเที่ยงคืน ยังจับคู่กับสลิปของอีกวันได้", async () => {
    const mail = await addMail("m1", { occurredAt: at("00:01") });
    const slip = await addSlip({
      occurredAt: new Date(at("00:00").getTime() - 60_000),
    });
    expect((await planOf(mail)).recorded?.id).toBe(slip.id);
  });
  it("ลบสลิปที่เป็นคู่ไปแล้ว บันทึกจากอีเมลได้", async () => {
    await addMail("m1");
    await addSlip();
    await deleteTransaction(db, (await press("m1"))!.tx.id);
    expect((await press("m1"))!.how).toBe("saved");
    expect((await rowOf("m1")).outcome).toBe("saved");
  });
});

describe("โอนระหว่างบัญชีตัวเองที่มีอีเมลสองฉบับ", () => {
  const SAVING = {
    type: "transfer",
    category: "เงินออม",
    amountSatang: 50_00,
    senderBank: "ไทยพาณิชย์",
    receiverName: "บัญชีลงท้าย 5678",
    receiverBank: "เกียรตินาคินภัทร",
  };
  it.each([
    ["มาครบแล้วกดฝั่งโอนก่อน", "out", "in"],
    ["มาครบแล้วกดฝั่งรับก่อน", "in", "out"],
  ])("%s ได้รายการเดียว", async (_, first, second) => {
    await addOut();
    await addIn();
    expect(await press(first, null)).toMatchObject({
      how: "saved",
      tx: { ...SAVING, senderName: "บัญชีลงท้าย 1234" },
    });
    expect(await rowOf(second)).toMatchObject({ outcome: "matched" });
    expect((await press(second, null))!.how).toBe("recorded");
    expect(await all()).toHaveLength(1);
  });
  it("บันทึกฝั่งโอนก่อนฝั่งรับมาถึง ฉบับหลังบอกว่าบันทึกแล้ว", async () => {
    await addOut();
    await press("out", null);
    expect((await planOf(await addIn(), null)).recorded).toMatchObject(SAVING);
  });
  it("บันทึกฝั่งรับเป็นรายรับก่อนฝั่งโอนมาถึง กดฉบับหลังแล้วเปลี่ยนรายการเดิม", async () => {
    await addIn();
    const income = (await press("in", null))!.tx;
    expect(income.type).toBe("income");
    const plan = await planOf(await addOut(), null);
    expect(plan.recorded).toBeUndefined();
    expect(plan.merge?.id).toBe(income.id);
    expect(plan.similar).toBeUndefined();
    expect(await press("out", null)).toMatchObject({
      how: "merged",
      tx: { id: income.id, ...SAVING, senderName: "บัญชีลงท้าย 1234" },
    });
    expect(await all()).toHaveLength(1);
    expect(await rowOf("out")).toMatchObject({
      outcome: "matched",
      transactionId: income.id,
    });
  });
  it("ฝั่งรับไม่บอกผู้โอน แต่เห็นฝั่งโอนแล้ว แสดงเป็นเงินออมตั้งแต่แรก", async () => {
    await addOut();
    expect((await planOf(await addIn(), null)).kind).toEqual({
      type: "transfer",
      category: "เงินออม",
    });
  });
  it("ถอนเงินออมผ่านพร้อมเพย์ที่ใส่เลขท้ายไว้ใน OWN_ACCOUNTS", async () => {
    const accounts = parseOwnAccounts(
      "SCB/1234:ใช้จ่าย,SCB/2222:ใช้จ่าย,KKP/5678:ออม",
    );
    await addMail("out", {
      bank: "เกียรตินาคินภัทร",
      ownAccount: "5678",
      ...fromUnknown,
      counterAccount: "2222",
      counterBank: "พร้อมเพย์",
    });
    await addMail("in", { direction: "in", ...fromUnknown });
    const result = await recordMail(db, "in", null, accounts);
    expect(result!.tx).toMatchObject({
      type: "transfer",
      category: "ถอนเงินออม",
      senderBank: "เกียรตินาคินภัทร",
      receiverBank: "ไทยพาณิชย์",
    });
    expect((await recordMail(db, "out", null, accounts))!.how).toBe("recorded");
  });
  it.each<[string, Partial<BankMailRow>, Partial<BankMailRow>]>([
    ["ปลายทางเป็นบัญชีคนอื่น", { counterAccount: "9999" }, {}],
    ["ห่างกันเกินสองนาที", {}, { occurredAt: at("12:33") }],
    ["ยอดไม่เท่ากัน", {}, { amountSatang: 51_00 }],
    ["อ่านเวลาไม่ออก", {}, { timeGuessed: true }],
    ["ฝั่งรับบอกว่ามาจากธนาคารอื่น", {}, { counterBank: "กรุงไทย" }],
  ])("%s ไม่ใช่คู่กัน บันทึกแยก", async (_, out, into) => {
    await addOut(out);
    await addIn(into);
    await press("out", null);
    expect(await press("in", null)).toMatchObject({
      how: "saved",
      tx: { type: "income" },
    });
    expect(await all()).toHaveLength(2);
  });
  it("โอนเท่ากันสองครั้งติดกัน ได้สองรายการ ไม่ใช่สี่", async () => {
    await addOut();
    await addMail("out2", {
      ...(await rowOf("out")),
      mailId: "out2",
      occurredAt: at("12:31"),
    });
    await addIn();
    await addMail("in2", { ...(await rowOf("in")), mailId: "in2" });
    for (const id of ["in", "out", "in2", "out2"]) await press(id, null);
    expect((await all()).map((tx) => tx.type)).toEqual([
      "transfer",
      "transfer",
    ]);
  });
  it("โอนเท่ากันสองครั้งแต่ฝั่งรับมาฉบับเดียว ครั้งที่สองไม่หาย", async () => {
    await addOut();
    await addIn();
    await press("out", null);
    await addMail("out2", {
      ...(await rowOf("out")),
      mailId: "out2",
      outcome: "watched",
      transactionId: null,
    });
    expect((await press("out2", null))!.how).toBe("saved");
    expect(await all()).toHaveLength(2);
  });
  it("แก้ยอดและหมวดของการโอนไปแล้ว ฉบับของอีกฝั่งยังรู้ และไม่แก้กลับ", async () => {
    await addOut();
    const { tx } = (await press("out", null))!;
    await updateTransaction(db, tx.id, {
      amountSatang: 49_00,
      category: "อื่นๆ",
    });
    await addIn();
    expect(await press("in", null)).toMatchObject({
      how: "recorded",
      tx: { id: tx.id, amountSatang: 49_00, category: "อื่นๆ" },
    });
    expect(await all()).toHaveLength(1);
  });
  it("มีสลิปของการโอนนี้แล้ว ทั้งสองฉบับไม่บันทึกซ้ำ", async () => {
    await addOut();
    await addIn();
    await addSlip({
      type: "transfer",
      category: "เงินออม",
      amountSatang: 50_00,
      receiverBank: "เกียรตินาคินภัทร",
    });
    expect((await press("in", null))!.how).toBe("recorded");
    expect((await press("out", null))!.how).toBe("recorded");
    expect(await all()).toHaveLength(1);
  });
});

describe("ยอดเท่ากันในวันเดียวกัน แต่ยืนยันไม่ได้ว่าเป็นรายการเดียวกัน", () => {
  const manual = (over = {}) =>
    saveManual(db, "c1", {
      type: "expense",
      category: "อาหาร",
      amountSatang: 60_00,
      occurredAt: at("08:00"),
      note: "ข้าวเช้า",
      ...over,
    });
  it("เตือนเรื่องรายการที่พิมพ์เอง แต่ยังบันทึกได้", async () => {
    const mail = await addMail("m1");
    const typed = await manual();
    const plan = await planOf(mail);
    expect(plan.recorded).toBeUndefined();
    expect(plan.similar?.id).toBe(typed.id);
    expect((await press("m1"))!.how).toBe("saved");
  });
  it("เตือนเรื่องสลิปที่อ่านเวลาไม่ออก และอีเมลที่อ่านเวลาไม่ออก", async () => {
    const slip = await addSlip({ occurredAt: at("00:00") });
    expect((await planOf(await addMail("m1"))).similar?.id).toBe(slip.id);
    const guessed = await addMail("m2", {
      timeGuessed: true,
      occurredAt: at("00:00"),
    });
    const plan = await planOf(guessed);
    expect(plan.recorded).toBeUndefined();
    expect(plan.similar?.id).toBe(slip.id);
  });
  it.each<[string, object]>([
    ["คนละวัน", { occurredAt: new Date(at("08:00").getTime() - 86_400_000) }],
    [
      "หนึ่งนาทีก่อนวันนั้น",
      { occurredAt: new Date(at("00:00").getTime() - 1) },
    ],
    ["คนละทิศทาง", { type: "income" }],
    ["คนละยอด", { amountSatang: 61_00 }],
  ])("%s ไม่เตือน", async (_, over) => {
    await manual(over);
    expect((await planOf(await addMail("m1"))).similar).toBeUndefined();
  });
  it("รายการที่เป็นคู่ของอีเมลฉบับอื่นแล้ว ไม่เตือน", async () => {
    await addMail("m1");
    await press("m1");
    const later = await addMail("m2", { occurredAt: at("18:00") });
    expect((await planOf(later)).similar).toBeUndefined();
  });
});
