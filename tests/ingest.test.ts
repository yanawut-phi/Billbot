import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "../lib/db/client";
import { bankMails } from "../lib/db/schema";
import { recordMail } from "../lib/mail/record";
import {
  ingestSlip,
  SlipUnreadableError,
  type IngestInput,
} from "../lib/slips/ingest";
import { loadOverview } from "../lib/overview";
import type { SlipData } from "../lib/slips/read";
import {
  deleteTransaction,
  listTransactions,
  saveManual,
  updateTransaction,
} from "../lib/transactions";
import { clearDb, slip, testDb } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(() => clearDb(db));
const input = (
  attachmentId: string,
  over: Partial<IngestInput> = {},
): IngestInput => ({
  attachmentId,
  image: { data: Buffer.alloc(0), mediaType: "image/png" },
  sentAt: new Date("2026-12-30T08:00:00Z"),
  messageUrl: "https://discord.com/channels/1/2/3",
  note: null,
  ownerNames: ["สมชาย จริงใจ"],
  ...over,
});
const add = (
  id: string,
  data: Partial<SlipData> = {},
  over: Partial<IngestInput> = {},
) => ingestSlip(db, async () => slip(data), input(id, over));

describe("บันทึกสลิป", () => {
  it("บันทึกครบทุกช่อง", async () => {
    const r = await add("a1", {}, { note: "มื้อเที่ยง" });
    expect(r).toMatchObject({
      kind: "saved",
      dateGuessed: false,
      tx: {
        type: "expense",
        amountSatang: 125050,
        category: "อาหาร",
        note: "มื้อเที่ยง",
        occurredAt: new Date("2026-12-30T07:05:00Z"),
      },
    });
  });
  it("โอนเข้าบัญชีตัวเองเป็นเงินออม ไม่ว่า AI จะเดาหมวดอะไร", async () => {
    const own = { name: "นาย สมชาย จ***", bank: "ออมสิน" };
    expect(await add("a1", { receiver: own })).toMatchObject({
      tx: { type: "transfer", category: "เงินออม" },
    });
  });
  it("สลิปเดิมส่งคนละรูปไม่บันทึกซ้ำ", async () => {
    await add("a1");
    expect((await add("a2", { reference: "01636414-0512abc" })).kind).toBe(
      "duplicate",
    );
    expect(await listTransactions(db, {})).toHaveLength(1);
  });
  it("รหัสอ้างอิงอ่านเพี้ยนบางตัวอักษรก็ยังกันซ้ำได้", async () => {
    await add("a1", { reference: "202612306AbcuibilFEEMMfRx" });
    expect(
      (await add("a2", { reference: "202612306AbcuibifEEmMfRx" })).kind,
    ).toBe("duplicate");
  });
  it("รายการคนละใบที่ยอดและเวลาเท่ากันไม่นับว่าซ้ำ", async () => {
    await add("a1", { reference: "015364140512BTF01234" });
    expect((await add("a2", { reference: "015364140512BTF01235" })).kind).toBe(
      "saved",
    );
    await add("b1", { reference: "202612306AbcuibilFEEMMfRx" });
    expect(
      (await add("b2", { reference: "202612306QwtyzKpLsNvDhJg" })).kind,
    ).toBe("saved");
    expect(
      (await add("b3", { reference: "202612306AbcuibilFEEMMfRy", minute: 6 }))
        .kind,
    ).toBe("saved");
  });
  it("ไม่มีรหัสอ้างอิงก็ยังกันซ้ำได้", async () => {
    await add("a1", { reference: null });
    expect((await add("a2", { reference: null })).kind).toBe("duplicate");
    expect((await add("a3", { reference: null, amount: "10" })).kind).toBe(
      "saved",
    );
  });
  it.each([
    ["รอบหลัง", "015364140512BTF01234", null],
    ["รอบแรก", null, "015364140512BTF01234"],
    ["รอบหลังได้แค่ขีด", "015364140512BTF01234", "-"],
  ])(
    "ใบเดิมที่อ่านเลขอ้างอิงไม่ได้%s ไม่บันทึกซ้ำ",
    async (_, first, second) => {
      const saved = await add("a1", { reference: first });
      const again = await add("a2", { reference: second });
      if (saved.kind !== "saved") throw new Error("expected saved");
      expect(again).toMatchObject({
        kind: "duplicate",
        tx: { id: saved.tx.id },
      });
      expect(await listTransactions(db, {})).toHaveLength(1);
    },
  );
  describe("มีเลขอ้างอิงจาก QR", () => {
    const count = async () => (await listTransactions(db, {})).length;

    it("AI อ่านเลขไม่ออก แต่ QR บอกว่าคนละใบ บันทึกทั้งสองใบ", async () => {
      await add("a1", { reference: "AAA", qrReference: "Q1" });
      const other = await add("a2", { reference: null, qrReference: "Q2" });
      expect(other.kind).toBe("saved");
      expect(await count()).toBe(2);
    });
    it.each([[null], ["รหัสลูกค้า-01"]])(
      "เลขที่พิมพ์เหมือนกัน (%s) แต่ QR บอกว่าคนละใบ บันทึกทั้งสองใบ",
      async (reference) => {
        await add("a1", { reference, qrReference: "Q1" });
        expect((await add("a2", { reference, qrReference: "Q2" })).kind).toBe(
          "saved",
        );
        expect((await add("a3", { reference, qrReference: "Q2" })).kind).toBe(
          "duplicate",
        );
        expect((await add("a4", { reference })).kind).toBe("duplicate");
        expect(await count()).toBe(2);
      },
    );
    it("ใบเก่าที่ AI อ่านเลขไม่ออก ส่งใหม่แล้วยังอ่านไม่ออกแต่มี QR ยังนับว่าซ้ำ", async () => {
      await add("a1", { reference: null });
      const again = { reference: null, qrReference: "Q1" };
      expect((await add("a2", again)).kind).toBe("duplicate");
    });
    it("รอบแรกมีแต่ QR รอบหลังมีแต่เลขที่พิมพ์ ยังกันซ้ำแบบเดิม", async () => {
      await add("a1", { reference: null, qrReference: "Q1" });
      expect((await add("a2", { reference: "AAA" })).kind).toBe("duplicate");
    });
    it("AI อ่านเลขเพี้ยนใกล้กันจนเหมือนใบเดิม แต่ QR บอกว่าคนละใบ", async () => {
      await add("a1", {
        reference: "202612306AbcuibilFEEMMfRx",
        qrReference: "Q1",
      });
      const other = {
        reference: "202612306AbcuibilFEEMMfRy",
        qrReference: "Q2",
      };
      expect((await add("a2", other)).kind).toBe("saved");
    });
    it.each<[string, Partial<SlipData>]>([
      ["เลขอ้างอิง", { reference: null }],
      ["เลขอ้างอิงเป็นอีกเลข", { reference: "ZZZZZZZZZZZZ99" }],
      ["วันที่", { day: null }],
      ["เวลา", { hour: 3 }],
      ["ยอดเงิน", { amount: "1,250.60" }],
    ])("ใบเดิมที่รอบหลังอ่าน%sผิด ยังรู้ว่าซ้ำ", async (_, over) => {
      const saved = await add("a1", { qrReference: "Q1" });
      if (saved.kind !== "saved") throw new Error(saved.kind);
      expect(await add("a2", { qrReference: "Q1", ...over })).toMatchObject({
        kind: "duplicate",
        tx: { id: saved.tx.id },
      });
      expect(await count()).toBe(1);
    });
    it("ใบที่บันทึกก่อนมีการอ่าน QR ยังกันซ้ำแบบเดิม แล้วจำ QR ไว้", async () => {
      await add("a1", { reference: "AAA" });
      const again = { reference: null, qrReference: "Q1" };
      expect((await add("a2", again)).kind).toBe("duplicate");
      expect(
        (await add("a3", { reference: null, qrReference: "Q2" })).kind,
      ).toBe("saved");
      expect((await add("a4", { ...again, minute: 9 })).kind).toBe("duplicate");
    });
    it("รอบหลังมองไม่เห็น QR ยังกันซ้ำแบบเดิม", async () => {
      await add("a1", { reference: "AAA", qrReference: "Q1" });
      expect((await add("a2", { reference: null })).kind).toBe("duplicate");
      expect((await add("a3", { reference: "AAA" })).kind).toBe("duplicate");
    });
    it("ลบรายการแล้วส่งใบเดิมใหม่ บันทึกได้อีกครั้ง และยังกันซ้ำต่อ", async () => {
      const first = await add("a1", { qrReference: "Q1" });
      if (first.kind !== "saved") throw new Error(first.kind);
      await deleteTransaction(db, first.tx.id);
      expect((await add("a2", { qrReference: "Q1" })).kind).toBe("saved");
      expect((await add("a3", { qrReference: "Q1", minute: 9 })).kind).toBe(
        "duplicate",
      );
    });
    it("สองรูปของใบเดียวกันเข้ามาพร้อมกัน บันทึกครั้งเดียว", async () => {
      const kinds = await Promise.all([
        add("a1", { reference: "AAA", qrReference: "Q1" }),
        add("a2", { reference: "BBB", qrReference: "Q1" }),
      ]);
      expect(kinds.map((r) => r.kind).sort()).toEqual(["duplicate", "saved"]);
      expect(await count()).toBe(1);
    });
  });
  it.each<[string, Partial<SlipData>]>([
    ["คนละนาที", { minute: 6 }],
    ["คนละยอด", { amount: "10" }],
    ["อ่านวันที่ไม่ออก", { day: null }],
    ["อ่านชั่วโมงไม่ออก", { hour: null }],
    ["อ่านนาทีไม่ออก", { minute: null }],
  ])("ไม่มีเลขอ้างอิงและ%s ยังบันทึกแยก", async (_, over) => {
    // รายการเดิมต้องมีเวลาเท่ากับค่าที่ได้เมื่ออ่านเวลาไม่ออก ไม่อย่างนั้นจะผ่านเพราะเวลาไม่ตรงกัน
    const stored = {
      ...(over.hour === null ? { hour: 0 } : {}),
      ...(over.minute === null ? { minute: 0 } : {}),
    };
    await add("a1", stored);
    expect((await add("a2", { reference: null, ...over })).kind).toBe("saved");
  });
  it("ยอดและเวลาตรงกับรายการที่พิมพ์เอง ไม่ใช่สลิปซ้ำ จึงยังบันทึก", async () => {
    const first = await add("a1");
    if (first.kind !== "saved") throw new Error(first.kind);
    const { amountSatang, occurredAt, id } = first.tx;
    await deleteTransaction(db, id);
    await saveManual(db, "1", {
      type: "income",
      category: "เงินเดือนและรายได้",
      amountSatang,
      occurredAt,
      note: null,
    });
    expect((await add("a2")).kind).toBe("saved");
    expect(await listTransactions(db, {})).toHaveLength(2);
  });
  it("รูปที่อ่านแล้วไม่เรียก AI อีก แม้ลบรายการไปแล้ว", async () => {
    const read = vi.fn(async () => slip());
    const r = await ingestSlip(db, read, input("a1"));
    if (r.kind !== "saved") throw new Error("expected saved");
    await deleteTransaction(db, r.tx.id);
    expect((await ingestSlip(db, read, input("a1"))).kind).toBe(
      "already_processed",
    );
    expect(read).toHaveBeenCalledTimes(1);
    expect((await add("a2")).kind).toBe("saved");
  });
  it("รูปที่ไม่ใช่สลิปไม่บันทึก และอ่านใหม่เฉพาะเมื่อสั่ง", async () => {
    expect((await add("a1", { is_slip: false })).kind).toBe("not_slip");
    expect(await listTransactions(db, {})).toHaveLength(0);
    expect((await add("a1")).kind).toBe("not_slip");
    const again = await Promise.all([
      add("a1", { reference: "AAA" }, { reread: true }),
      add("a1", { reference: "BBB" }, { reread: true }),
    ]);
    expect(again.map((r) => r.kind).sort()).toEqual([
      "already_processed",
      "saved",
    ]);
    expect((await add("a1", {}, { reread: true })).kind).toBe(
      "already_processed",
    );
    expect(await listTransactions(db, {})).toHaveLength(1);
  });
  it("อ่านวันที่ไม่ออกใช้เวลาที่ส่งและแจ้งไว้", async () => {
    expect(await add("a1", { day: null })).toMatchObject({
      dateGuessed: true,
      tx: { occurredAt: new Date("2026-12-30T08:00:00Z") },
    });
  });
  it("อ่านล้มเหลวแล้วลองใหม่ได้", async () => {
    await expect(add("a1", { amount: null })).rejects.toThrow(
      SlipUnreadableError,
    );
    await expect(
      ingestSlip(db, async () => Promise.reject(new Error("API")), input("a1")),
    ).rejects.toThrow("API");
    expect((await add("a1")).kind).toBe("saved");
  });
});

describe("สลิปที่ส่งหลังกดบันทึกจากอีเมล", () => {
  /** จ่าย 1,250.50 เวลา 14:05 จากกสิกรไทย ตรงกับสลิปตัวอย่าง */
  async function fromMail(over: Partial<typeof bankMails.$inferInsert> = {}) {
    await db.insert(bankMails).values({
      mailId: "m1",
      outcome: "watched",
      direction: "out",
      amountSatang: 1250_50,
      occurredAt: new Date("2026-12-30T07:05:00Z"),
      bank: "กสิกรไทย",
      ownAccount: "1234",
      counterName: "ร้านข้าวแกงป้าแดง",
      ...over,
    });
    return (await recordMail(db, "m1", "อาหาร", []))!.tx;
  }
  const all = () => listTransactions(db, {});

  it.each<[string, Partial<SlipData>, object?]>([
    ["เวลาตรงกัน", {}],
    ["ไม่มีเลขอ้างอิง", { reference: null }],
    ["เวลาต่างกันสองนาที", { minute: 7 }],
    ["อ่านเวลาบนสลิปไม่ออก", { hour: null, minute: null }],
    ["อ่านวันที่บนสลิปไม่ออก", { day: null }],
    [
      "อีเมลอ่านเวลาไม่ออก",
      { hour: 20 },
      { timeGuessed: true, occurredAt: new Date("2026-12-29T17:00:00Z") },
    ],
    ["ไม่รู้ว่าเงินเข้าหรือออก", { sender: { name: null, bank: null } }],
  ])("%s ถามก่อน ยังไม่บันทึก", async (_, data, mail = {}) => {
    const tx = await fromMail(mail);
    expect(await add("a1", data)).toMatchObject({
      kind: "from_mail",
      tx: { id: tx.id },
    });
    expect(await all()).toHaveLength(1);
    // ไม่จำว่าอ่านรูปนี้แล้ว ถ้าตอบไม่สำเร็จจะได้ถามใหม่
    expect(await add("a1", data)).toMatchObject({ kind: "from_mail" });
  });
  it("ทำรายการคาบเกี่ยวเที่ยงคืน ยังถามก่อน", async () => {
    await fromMail({ occurredAt: new Date("2026-12-30T17:01:00Z") });
    expect(await add("a1", { hour: 23, minute: 59 })).toMatchObject({
      kind: "from_mail",
    });
  });
  it("สลิปโอนให้ตัวเองของเงินออมที่บันทึกจากอีเมลแล้ว ถามก่อน", async () => {
    await fromMail();
    const own = { name: "นาย สมชาย จ***", bank: "ออมสิน" };
    expect(await add("a1", { receiver: own })).toMatchObject({
      kind: "from_mail",
    });
  });
  it("แก้ยอดหรือเวลาของรายการจากอีเมลไปแล้ว ยังรู้ว่าอาจซ้ำ", async () => {
    const { id } = await fromMail();
    await updateTransaction(db, id, {
      amountSatang: 1,
      occurredAt: new Date(),
    });
    expect(await add("a1")).toMatchObject({ kind: "from_mail" });
  });
  it("เจ้าของบอกว่าคนละรายการ บันทึกแยก และจำสลิปใบนั้นได้", async () => {
    await fromMail();
    await add("a1", { qrReference: "QR-0001" });
    expect(
      await add("a1", { qrReference: "QR-0001" }, { apart: true }),
    ).toMatchObject({ kind: "saved", tx: { amountSatang: 125050 } });
    expect(await all()).toHaveLength(2);
    expect(await add("a2")).toMatchObject({ kind: "duplicate" });
    expect(await add("a3", { qrReference: "QR-0001" })).toMatchObject({
      kind: "duplicate",
    });
    expect(await all()).toHaveLength(2);
  });
  it("บันทึกแยกใบที่ไม่มีเลขอ้างอิงแล้วส่งซ้ำ นับว่าซ้ำกับสลิป ไม่ถามอีก", async () => {
    await fromMail();
    const data = { reference: null };
    const saved = await add("a1", data, { apart: true });
    expect(saved).toMatchObject({ kind: "saved" });
    expect(await add("a2", data)).toMatchObject({
      kind: "duplicate",
      tx: { id: (saved as { tx: { id: string } }).tx.id },
    });
  });
  it.each<[string, Partial<SlipData>]>([
    ["ห่างกันเกินสองนาที", { minute: 8 }],
    ["ยอดไม่เท่ากัน", { amount: "1,250.51" }],
    ["จากบัญชีธนาคารอื่น", { sender: { name: "สมชาย จริงใจ", bank: "SCB" } }],
    [
      "เป็นเงินเข้า",
      {
        sender: { name: "วิภา ตัวอย่าง", bank: null },
        receiver: { name: "สมชาย จริงใจ", bank: null },
      },
    ],
    ["อ่านเวลาไม่ออกและคนละวัน", { day: 29, hour: null }],
  ])("%s เป็นคนละรายการ บันทึกตามปกติ", async (_, data) => {
    await fromMail();
    expect(await add("a1", data)).toMatchObject({ kind: "saved" });
    expect(await all()).toHaveLength(2);
  });
  it("ลบรายการจากอีเมลไปแล้ว บันทึกสลิปตามปกติ", async () => {
    await deleteTransaction(db, (await fromMail()).id);
    expect(await add("a1")).toMatchObject({ kind: "saved" });
  });
  it("อีเมลที่ยังไม่ได้กดบันทึก ไม่ขวางสลิป", async () => {
    await db.insert(bankMails).values({
      mailId: "m1",
      outcome: "watched",
      direction: "out",
      amountSatang: 1250_50,
      occurredAt: new Date("2026-12-30T07:05:00Z"),
    });
    expect(await add("a1")).toMatchObject({ kind: "saved" });
  });
  describe("อีเมลมาแล้วแต่ไม่ได้กดบันทึก", () => {
    const waiting = (
      mailId: string,
      over: Partial<typeof bankMails.$inferInsert> = {},
    ) =>
      db.insert(bankMails).values({
        mailId,
        outcome: "watched",
        direction: "out",
        amountSatang: 1250_50,
        occurredAt: new Date("2026-12-30T07:05:00Z"),
        bank: "กสิกรไทย",
        ownKind: "saving",
        ...over,
      });
    const links = async () =>
      Object.fromEntries(
        (await db.select().from(bankMails)).map((m) => [
          m.mailId,
          m.transactionId,
        ]),
      );
    const savedId = async (...args: Parameters<typeof add>) => {
      const result = await add(...args);
      expect(result.kind).toBe("saved");
      return (result as { tx: { id: string } }).tx.id;
    };

    it("จำว่าสลิปเป็นรายการเดียวกัน ยอดจึงหักจากบัญชีเดียวกับในอีเมล", async () => {
      await waiting("m1");
      const id = await savedId("a1");
      expect(await links()).toEqual({ m1: id });
      expect(await loadOverview(db, "2026-12-30")).toMatchObject({
        ready: 0,
        saved: -1250_50,
      });
      expect((await recordMail(db, "m1", "อาหาร", []))!.how).toBe("recorded");
      expect(await all()).toHaveLength(1);
    });
    it.each([
      ["จากสลิป", () => savedId("a0")],
      [
        "จากอีเมล",
        async () => (await recordMail(db, "m1", "อาหาร", []))!.tx.id,
      ],
    ])(
      "ลบรายการที่บันทึก%sแล้วส่งสลิปใหม่ ยังหักจากบัญชีเดียวกับในอีเมล",
      async (_, save) => {
        await waiting("m1");
        await deleteTransaction(db, await save());
        const id = await savedId("a1");
        expect(await links()).toEqual({ m1: id });
        expect(await loadOverview(db, "2026-12-30")).toMatchObject({
          ready: 0,
          saved: -1250_50,
        });
      },
    );
    it("หลายฉบับเลือกฉบับที่เวลาใกล้ที่สุด และจำฉบับเดียว", async () => {
      await waiting("far", { occurredAt: new Date("2026-12-30T07:04:00Z") });
      await waiting("near", { occurredAt: new Date("2026-12-30T07:05:20Z") });
      const id = await savedId("a1");
      expect(await links()).toEqual({ far: null, near: id });
    });
    it("โอนให้ตัวเองเป็นคู่ได้ทั้งฉบับขาออกและขาเข้า", async () => {
      await waiting("out");
      await waiting("in", { direction: "in", bank: "ออมสิน" });
      const own = { name: "นาย สมชาย จ***", bank: "ออมสิน" };
      const id = await savedId("a1", { receiver: own });
      expect(await links()).toEqual({ out: id, in: id });
    });
    it.each<
      [string, Partial<typeof bankMails.$inferInsert>, Partial<SlipData>]
    >([
      ["ยอดไม่เท่ากัน", { amountSatang: 1250_51 }, {}],
      ["ห่างกันเกินสองนาที", {}, { minute: 8 }],
      ["คนละธนาคาร", { bank: "ไทยพาณิชย์" }, {}],
      ["เป็นเงินเข้า", { direction: "in" }, {}],
      ["อีเมลอ่านเวลาไม่ออก", { timeGuessed: true }, {}],
      [
        "สลิปอ่านเวลาไม่ออก",
        { occurredAt: new Date("2026-12-29T17:00:00Z") },
        { hour: null, minute: null },
      ],
    ])("%s ไม่ถือว่าเป็นคู่กัน", async (_, mail, data) => {
      await waiting("m1", mail);
      await savedId("a1", data);
      expect(await links()).toEqual({ m1: null });
    });
    it("จ่ายเท่ากันใกล้กัน สลิปใบที่สองไม่แย่งอีเมลที่มีคู่แล้ว", async () => {
      await waiting("m1");
      const first = await savedId("a1");
      await savedId("a2", { minute: 6, reference: "0163-9999 7777XYZ" });
      expect(await links()).toEqual({ m1: first });
    });
    it("สลิปซ้ำไม่แย่งอีเมลของรายการอื่น", async () => {
      await savedId("a1");
      await waiting("m1");
      expect((await add("a2")).kind).toBe("duplicate");
      expect(await links()).toEqual({ m1: null });
    });
  });
  it("ยังไม่ได้เพิ่มตารางอีเมล สลิปยังบันทึกได้", async () => {
    const old = await testDb();
    await old.execute(sql`drop table bank_mails`);
    expect(
      await ingestSlip(old, async () => slip(), input("a1")),
    ).toMatchObject({ kind: "saved" });
  });
});

describe("สรุปและค้นหา", () => {
  beforeEach(async () => {
    await add("e1", { reference: "R1", amount: "100" });
    await add("e2", {
      reference: "R2",
      amount: "50.25",
      category: "เดินทาง",
      memo: "ลด 50%",
    });
    await add("i1", {
      reference: "R3",
      amount: "1000",
      sender: { name: "มาลี", bank: null },
      receiver: { name: "สมชาย จริงใจ", bank: null },
    });
    await add("p1", {
      reference: "R4",
      amount: "7",
      sender: { name: null, bank: null },
    });
    await add("t1", {
      reference: "R5",
      amount: "500",
      receiver: { name: "สมชาย จริงใจ", bank: null },
    });
    // 1 ม.ค. 2570 เวลา 00:30 น. ตามเวลาไทย
    await add(
      "n1",
      {
        reference: "R6",
        amount: "9",
        day: 1,
        month: 1,
        year: 2570,
        hour: 0,
        minute: 30,
      },
      { sentAt: new Date("2027-01-01T01:00:00Z") },
    );
  });
  it("ไม่นับรายการรอระบุและโอนให้ตัวเอง", async () => {
    expect(await loadOverview(db, "2026-12")).toMatchObject({
      income: 100000,
      expense: 15025,
      pendingCount: 1,
      byCategory: [
        { category: "อาหาร", total: 10000, count: 1 },
        { category: "เดินทาง", total: 5025, count: 1 },
      ],
    });
    expect((await loadOverview(db, "2027-01")).expense).toBe(900);
  });
  it("กรองและค้นหา โดย % เป็นตัวอักษรธรรมดา", async () => {
    expect(await listTransactions(db, { period: "2026-12" })).toHaveLength(5);
    expect(await listTransactions(db, { type: "income" })).toHaveLength(1);
    expect(await listTransactions(db, { category: "เดินทาง" })).toHaveLength(1);
    expect(await listTransactions(db, { q: "50%" })).toHaveLength(1);
    expect(await listTransactions(db, { q: "ป้าแดง" })).toHaveLength(4);
  });
  it("แก้ไขแล้วยอดเปลี่ยนตาม และ id มั่วไม่ทำให้พัง", async () => {
    const [p] = await listTransactions(db, { type: "pending" });
    await updateTransaction(db, p!.id, { type: "expense" });
    expect(await loadOverview(db, "2026-12")).toMatchObject({
      expense: 15725,
      pendingCount: 0,
    });
    expect(
      await updateTransaction(db, "nope", { type: "expense" }),
    ).toBeUndefined();
    expect(await deleteTransaction(db, "nope")).toBe(false);
  });
});
