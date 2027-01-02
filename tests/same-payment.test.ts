import { ActionRow } from "discord.js";
import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHandlers } from "../bot/handlers";
import { mailMessage } from "../bot/mail-message";
import { SerialQueue } from "../bot/queue";
import { sendRecurringReminders } from "../bot/recurring-reminder";
import { CATEGORIES, type Category } from "../lib/categories";
import { rememberCategory } from "../lib/category-memory";
import type { Db } from "../lib/db/client";
import { bankMails, type BankMailRow } from "../lib/db/schema";
import { parseOwnAccounts } from "../lib/mail/accounts";
import type { MailTx } from "../lib/mail/match";
import { planMails } from "../lib/mail/plan";
import { saveRecurring } from "../lib/recurring";
import { ingestSlip, type IngestInput } from "../lib/slips/ingest";
import type { SlipData } from "../lib/slips/read";
import {
  listTransactions,
  reviseTransaction,
  saveManual,
} from "../lib/transactions";
import { clearDb, slip, testDb } from "./helpers";

// เงินก้อนเดียวที่มาได้จากอีเมล สลิป คำสั่งที่พิมพ์เอง และคำเตือนรายการประจำ

const OWNER = "111";
const ROOM = "222";
const ACCOUNTS = parseOwnAccounts("SCB/1234:ใช้จ่าย,KKP/5678:ออม");
const RENT = 3500_00;
const mailUrl = (id: string) => `https://discord.com/channels/1/${ROOM}/${id}`;
const at = (time: string) => new Date(`${time}:00+07:00`);

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(() => clearDb(db));

const all = () => listTransactions(db, {});

const setup = (db_ = db, queue = new SerialQueue()) =>
  createHandlers({
    db: db_,
    config: {
      ownerId: OWNER,
      channelId: ROOM,
      ownerNames: ["สมชาย ใจดี"],
      ownAccounts: ACCOUNTS,
      mailWebhookId: "333",
    },
    queue,
    readSlip: async () => slip(),
    readMail: vi.fn(),
    onWaiting: vi.fn(),
    isStopping: () => false,
    slipChannel: vi.fn(),
    logError: (error) => {
      throw error;
    },
  });

const buttonsOf = (body: any) =>
  (body.components ?? []).flatMap((line: any) =>
    line
      .toJSON()
      .components.map((b: any) => ({ id: b.custom_id, label: b.label })),
  );
const textOf = (body: any) =>
  [body.content, ...(body.embeds ?? []).map((e: any) => e.toJSON().description)]
    .filter(Boolean)
    .join("\n");

/** กดปุ่มลำดับที่ n ในข้อความ คืนข้อความหลังกด */
async function press(body: any, n = 0, bot = setup()) {
  const interaction: any = {
    user: { id: OWNER },
    guildId: "1",
    customId: buttonsOf(body)[n].id,
    createdAt: at("2027-01-06T08:30"),
    isRepliable: () => true,
    isChatInputCommand: () => false,
    isButton: () => true,
    isModalSubmit: () => false,
    message: {
      content: body.content ?? "",
      embeds: body.embeds ?? [],
      components: body.components.map(
        (line: any) => new (ActionRow as any)(line.toJSON()),
      ),
    },
    deferUpdate: vi.fn(async () => {}),
    editReply: vi.fn(async (_: any) => ({})),
    followUp: vi.fn(async (_: any) => ({})),
  };
  await bot.onInteraction(interaction);
  return { ...body, ...interaction.editReply.mock.calls.at(-1)?.[0] };
}

const addRent = (day = 5, name = "ค่าหอ", amountSatang = RENT) =>
  saveRecurring(
    db,
    { name, day, amountSatang, category: "ที่พัก" },
    at("2027-01-02T12:00"),
  );
async function remind(day = "2027-01-06", db_ = db) {
  const send = vi.fn(async (_: any) => {});
  await sendRecurringReminders(db_, send, mailUrl, at(`${day}T00:01`));
  return send.mock.calls.map(([body]) => body);
}
async function addMail(
  time: string,
  over: Partial<BankMailRow> = {},
): Promise<MailTx> {
  const [row] = await db
    .insert(bankMails)
    .values({
      mailId: "m1",
      messageId: "900",
      outcome: "watched",
      direction: "out",
      amountSatang: RENT,
      occurredAt: at(time),
      ownKind: "spending",
      bank: "ไทยพาณิชย์",
      ownAccount: "1234",
      counterAccount: "9876",
      counterName: "หอพัก *สุขใจ*",
      counterBank: "กสิกรไทย",
      ...over,
    })
    .returning();
  return row as MailTx;
}
const show = async (...mails: MailTx[]) =>
  mailMessage(
    await planMails(
      db,
      mails.map((mail) => ({ mail, category: "ที่พัก" as Category })),
      ACCOUNTS,
    ),
    ACCOUNTS,
  );
const type = (time = "2027-01-05T00:00", over = {}) =>
  saveManual(db, `c${time}`, {
    type: "expense",
    category: "ที่พัก",
    amountSatang: RENT,
    occurredAt: at(time),
    note: "ค่าหอ",
    ...over,
  });

describe("กดใต้อีเมล", () => {
  it.each([
    ["วันครบกำหนดพอดี", "2027-01-05T18:00"],
    ["ก่อนวันครบกำหนด", "2027-01-04T18:00"],
    ["หลังวันครบกำหนด", "2027-01-05T23:59"],
  ])("บันทึกจากคำเตือนรายการประจำไปแล้ว จ่าย%s ถามก่อน", async (_, time) => {
    await addRent();
    const before = await show(await addMail(time));
    const [reminder] = await remind();
    // อีเมลรออยู่ คำเตือนจึงถามก่อน เจ้าของยืนยันว่าบันทึกแยก
    await press(await press(reminder));
    const [recorded] = await all();
    expect(recorded).toMatchObject({ note: "ค่าหอ" });

    const asked = await press(before);
    expect(await all()).toHaveLength(1);
    expect(asked.content).toContain("5 ม.ค. ค่าหอ 3,500.00 (ที่พัก)");
    expect(asked.content).toContain(before.content);
    expect(buttonsOf(asked)).toEqual([
      { id: "mail-apart:m1:ที่พัก", label: "บันทึกแยก" },
    ]);
    const saved = await press(asked);
    expect(saved.content).toBe("บันทึกจากอีเมลแล้ว");
    expect(await all()).toHaveLength(2);
  });
  it("พิมพ์ /expense หลังอีเมลมาถึง ถามก่อน", async () => {
    const before = await show(await addMail("2027-01-05T18:00"));
    await type();
    const asked = await press(before);
    expect(await all()).toHaveLength(1);
    expect(textOf(asked)).toContain("บันทึกแยก");
  });
  it("ข้อความเตือนเรื่องยอดเท่ากันไว้แล้ว กดครั้งเดียวบันทึก", async () => {
    await type();
    const warned = await show(await addMail("2027-01-05T18:00"));
    expect(warned.content).toContain("วันเดียวกันมียอดเท่ากัน");
    expect(buttonsOf(warned)).toEqual([
      { id: "mail-apart:m1:ที่พัก", label: "บันทึก" },
    ]);
    await press(warned);
    expect(await all()).toHaveLength(2);
  });
  it("จ่ายช้ากว่าที่กดจากคำเตือน ข้อความใต้อีเมลบอกไว้เลย", async () => {
    await addRent();
    const [reminder] = await remind();
    await press(reminder);
    const body = await show(await addMail("2027-01-08T18:00"));
    expect(body.content).toContain(
      "รายการประจำของรอบนี้บันทึกไว้แล้ว: 5 ม.ค. ค่าหอ 3,500.00 (ที่พัก)",
    );
    expect(await all()).toHaveLength(1);
  });
  it.each<[string, string, Partial<BankMailRow>]>([
    ["รอบถัดไป", "2027-02-04T18:00", {}],
    ["รอบก่อน", "2026-12-20T18:00", {}],
    ["ยอดต่างเกิน 10%", "2027-01-08T18:00", { amountSatang: 3900_00 }],
    ["เงินเข้า", "2027-01-08T18:00", { direction: "in" }],
  ])(
    "บันทึกจากคำเตือนแล้ว อีเมลของ%s กดครั้งเดียวบันทึก",
    async (_, time, over) => {
      await addRent();
      const [reminder] = await remind();
      await press(reminder);
      const body = await show(await addMail(time, over));
      expect(body.content).not.toContain("รายการประจำ");
      expect(buttonsOf(body)[0].id).toBe("mail:m1:ที่พัก");
      await press(body);
      expect(await all()).toHaveLength(2);
    },
  );
  it("วันนั้นมียอดเท่ากันหลายรายการ ถามเทียบกับรายการที่เวลาใกล้ที่สุด", async () => {
    for (const hour of ["08", "17", "23"])
      await type(`2027-01-05T${hour}:00`, { note: `มื้อ ${hour}` });
    const body = await show(await addMail("2027-01-05T18:00"));
    expect(textOf(body)).toContain("มื้อ 17");
  });
  it("หลายรายการในฉบับเดียว ถามเฉพาะรายการที่กด", async () => {
    const before = await show(
      await addMail("2027-01-05T18:00"),
      await addMail("2027-01-05T19:00", {
        mailId: "m1.2",
        amountSatang: 50_00,
      }),
    );
    await type();
    const asked = await press(before);
    expect(await all()).toHaveLength(1);
    expect(buttonsOf(asked)).toEqual([
      { id: "mail-apart:m1:ที่พัก", label: "บันทึกแยก 1 (3,500.00)" },
      { id: "mail:m1.2:ที่พัก", label: "บันทึก 2 (50.00)" },
    ]);
    await press(asked, 1);
    expect(await all()).toHaveLength(2);
  });
  it("ชื่อและโน้ตยาวจนเกินที่ Discord รับ ไม่ตัดกลางอีโมจิ", async () => {
    const mails: MailTx[] = [];
    for (let n = 0; n < 5; n++) {
      const amountSatang = 1_000_000_00 + n;
      const counterName = `ร้าน ${n}`;
      await rememberCategory(db, {
        type: "expense",
        receiverName: counterName,
        category: CATEGORIES[n]!,
      });
      await type(`2027-01-05T1${n}:00`, {
        amountSatang,
        note: "😀*".repeat(100),
      });
      mails.push(
        await addMail("2027-01-05T18:00", {
          mailId: `m${n}`,
          amountSatang,
          ownAccount: `999${n}`,
          counterName,
          timeGuessed: true,
        }),
      );
    }
    // เลื่อนทีละตัว จึงต้องมีรอบที่จุดตัดตกกลางอีโมจิ
    for (let shift = 0; shift < 6; shift++) {
      await db.execute(
        sql`update transactions set note = ${"ก".repeat(shift) + "😀*".repeat(90)}`,
      );
      const cut = (await show(...mails)).content!;
      expect(cut, `${shift}`).toHaveLength(2000);
      expect(cut.isWellFormed(), `${shift}`).toBe(true);
    }
  });
  it("ข้อความเดิมยาวเกือบเต็ม คำถามยังอยู่ครบและไม่เกินที่ Discord รับ", async () => {
    const before = await show(await addMail("2027-01-05T18:00"));
    await type();
    const asked = await press({ ...before, content: "ก".repeat(1990) });
    expect(asked.content.length).toBeLessThanOrEqual(2000);
    expect(asked.content).toContain('กด "บันทึกแยก"');
    // จุดตัดตกกลางอีโมจิได้ เลื่อนหนึ่งตัวจึงต้องมีรอบที่ตัดกลาง
    for (const shift of ["", "ก"]) {
      const content = shift + "😀".repeat(990);
      const cut = await press({ ...before, content });
      expect(cut.content.length).toBeLessThanOrEqual(2000);
      expect(cut.content.isWellFormed(), shift).toBe(true);
    }
  });
});

describe("ส่งสลิปของรายการที่บันทึกจากคำเตือนหรือพิมพ์เองไว้แล้ว", () => {
  const send = (
    day: number,
    over: Partial<SlipData> = {},
    options: Partial<IngestInput> = {},
  ) =>
    ingestSlip(
      db,
      async () =>
        slip({
          amount: "3,500.00",
          day,
          month: 1,
          year: 2570,
          hour: 18,
          minute: 0,
          category: "ที่พัก",
          ...over,
        }),
      {
        attachmentId: "a",
        image: {} as any,
        sentAt: at("2027-01-31T12:00"),
        messageUrl: null,
        note: null,
        ownerNames: ["สมชาย จริงใจ"],
        ...options,
      },
    );
  const fromReminder = async () => {
    await addRent();
    const [reminder] = await remind();
    await press(reminder);
    return (await all())[0]!;
  };
  const NO_NAME = { name: null, bank: null };

  it.each<[string, number, Partial<SlipData>]>([
    ["จ่ายก่อนวันครบกำหนด", 2, {}],
    ["จ่ายวันครบกำหนด", 5, {}],
    ["จ่ายช้า", 25, {}],
    ["ยอดเท่ากันแต่ AI เลือกคนละหมวด", 4, { category: "โอนให้คนอื่น" }],
    ["หมวดเดียวกันแต่ยอดจริงต่างเล็กน้อย", 4, { amount: "3,620.00" }],
    ["ไม่รู้ว่าเงินเข้าหรือออก", 4, { sender: NO_NAME, receiver: NO_NAME }],
  ])("กดจากคำเตือนแล้ว %s ถามก่อน", async (_, day, over) => {
    const { id } = await fromReminder();
    const asked = { kind: "from_manual", tx: { id } };
    expect(await send(day, over)).toMatchObject(asked);
    // ไม่จำว่าอ่านรูปนี้แล้ว ถ้าตอบไม่สำเร็จจะได้ถามใหม่
    expect(await send(day, over)).toMatchObject(asked);
    expect(await all()).toHaveLength(1);
  });
  it.each<[string, Partial<SlipData>]>([
    ["วันเดียวกัน", {}],
    ["คนละหมวด", { category: "อาหาร" }],
    ["อ่านเวลาบนสลิปไม่ออก", { hour: null, minute: null }],
  ])("พิมพ์ /expense แล้ว %s ถามก่อน", async (_, over) => {
    const { id } = await type("2027-01-05T09:00");
    expect(await send(5, over)).toMatchObject({
      kind: "from_manual",
      tx: { id },
    });
    expect(await all()).toHaveLength(1);
  });
  it("วันนั้นมียอดเท่ากันหลายรายการ ถามเทียบกับรายการที่เวลาใกล้ที่สุด", async () => {
    await type("2027-01-05T08:00");
    const { id } = await type("2027-01-05T17:00");
    await type("2027-01-05T23:00");
    expect(await send(5)).toMatchObject({ kind: "from_manual", tx: { id } });
  });
  it("เจ้าของเคยแก้หมวดของผู้รับนี้ ใช้หมวดนั้นเทียบ ไม่ใช่หมวดที่ AI เดา", async () => {
    await rememberCategory(db, {
      type: "expense",
      receiverName: slip().receiver.name,
      category: "ที่พัก",
    });
    await saveManual(db, "recurring:1:2027-01", {
      type: "expense",
      category: "ที่พัก",
      amountSatang: RENT,
      occurredAt: at("2027-01-05T00:00"),
      note: "ค่าหอ",
    });
    expect(
      await send(7, { amount: "3,620.00", category: "อาหาร" }),
    ).toMatchObject({ kind: "from_manual" });
  });
  it.each([
    [6, "ค่าหอ ก"],
    [19, "ค่าหอ ข"],
  ])(
    "รายการประจำราคาเท่ากันสองรายการ สลิปวันที่ %i ถามเทียบกับ %s",
    async (day, note) => {
      for (const [due, name] of [
        ["05", "ค่าหอ ก"],
        ["20", "ค่าหอ ข"],
      ])
        await saveManual(db, `recurring:${due}:2027-01`, {
          type: "expense",
          category: "ที่พัก",
          amountSatang: RENT,
          occurredAt: at(`2027-01-${due}T00:00`),
          note: name!,
        });
      expect(await send(day)).toMatchObject({
        kind: "from_manual",
        tx: { note },
      });
    },
  );
  it("เจ้าของบอกว่าคนละรายการ บันทึกแยก และส่งใบเดิมอีกไม่ถามซ้ำ", async () => {
    await fromReminder();
    await send(4);
    expect(await send(4, {}, { apart: true })).toMatchObject({
      kind: "saved",
    });
    expect(await send(4, {}, { attachmentId: "b" })).toMatchObject({
      kind: "duplicate",
    });
    expect(await all()).toHaveLength(2);
  });
  it("มีทั้งที่บันทึกจากอีเมลและพิมพ์เอง ถามเทียบกับอีเมลซึ่งมีเวลาตรงกัน", async () => {
    await type();
    await press(await show(await addMail("2027-01-05T18:00")));
    const own = { name: "นาย สมชาย จ***", bank: "ไทยพาณิชย์" };
    expect(await send(5, { sender: own })).toMatchObject({
      kind: "from_mail",
    });
  });
  it.each<[string, number, Partial<SlipData>]>([
    ["ยอดใกล้กันแต่คนละหมวด", 4, { amount: "3,620.00", category: "อาหาร" }],
    ["ยอดต่างเกิน 10%", 4, { amount: "3,900.00" }],
    ["อยู่ในรอบถัดไป", 30, {}],
    [
      "เป็นเงินเข้า",
      4,
      {
        sender: { name: "หอพัก สุขใจ", bank: "กรุงไทย" },
        receiver: { name: "นาย สมชาย จ***", bank: "ไทยพาณิชย์" },
      },
    ],
  ])("กดจากคำเตือนแล้ว %s บันทึกเลย", async (_, day, over) => {
    await fromReminder();
    expect(await send(day, over)).toMatchObject({ kind: "saved" });
  });
  it.each<[string, number, object]>([
    ["คนละวัน", 6, {}],
    ["ยอดไม่เท่ากัน", 5, { amountSatang: RENT + 1 }],
    ["เป็นเงินเข้า", 5, { type: "income", category: "เงินเดือนและรายได้" }],
  ])("พิมพ์เองไว้แต่%s บันทึกเลย", async (_, day, over) => {
    await type("2027-01-05T09:00", over);
    expect(await send(day)).toMatchObject({ kind: "saved" });
  });
  it.each(["ยอดยกมา", "เงินออมยกมา"])(
    "%s ไม่ใช่การจ่าย จึงไม่ถาม แม้ยอดเท่ากันในวันเดียวกัน",
    async (category) => {
      await type("2027-01-05T00:00", { type: "transfer", category });
      const own = { name: "นาย สมชาย จ***", bank: "ออมสิน" };
      expect(await send(5, { receiver: own })).toMatchObject({ kind: "saved" });
      expect(
        await send(
          5,
          { sender: NO_NAME, receiver: NO_NAME, hour: 9, reference: "B" },
          { attachmentId: "b" },
        ),
      ).toMatchObject({ kind: "saved" });
    },
  );
});

describe("กดในคำเตือนรายการประจำ", () => {
  it("บันทึกใต้อีเมลไปแล้ว ถามก่อน", async () => {
    await addRent();
    const [reminder] = await remind();
    await press(await show(await addMail("2027-01-05T18:00")));
    const asked = await press(reminder);
    expect(await all()).toHaveLength(1);
    expect(asked.content).toContain(
      "5 ม.ค. หอพัก \\*สุขใจ\\* 3,500.00 (ที่พัก)",
    );
    const [{ id, label }] = buttonsOf(asked);
    expect(id).toMatch(/^recurring-apart:.+:2027-01$/);
    expect(label).toBe("บันทึกแยก");
    const saved = await press(asked);
    expect(saved.content).toBe("");
    expect(await all()).toHaveLength(2);
    // กดซ้ำจากข้อความเดิมได้รายการเดิม ไม่ถามและไม่เพิ่ม
    await press(asked);
    expect((await press(reminder)).content).toBe("");
    expect(await all()).toHaveLength(2);
  });
  it("ส่งสลิปไปแล้ว ถามก่อน แม้คนละหมวด", async () => {
    await addRent();
    const [reminder] = await remind();
    await ingestSlip(
      db,
      async () => slip({ amount: "3,500.00", day: 5, month: 1, year: 2570 }),
      {
        attachmentId: "a",
        image: {} as any,
        sentAt: at("2027-01-06T08:00"),
        messageUrl: null,
        note: null,
        ownerNames: ["สมชาย จริงใจ"],
      },
    );
    const asked = await press(reminder);
    expect(await all()).toHaveLength(1);
    expect(asked.content).toContain("ร้านข้าวแกงป้าแดง 3,500.00 (อาหาร)");
  });
  it("มีอีเมลรอกดบันทึก บอกในคำเตือนพร้อมลิงก์ และถามก่อนถ้ายังกด", async () => {
    await addRent();
    await addMail("2027-01-04T18:00", { amountSatang: 3600_00 });
    const [reminder] = await remind();
    const line = `4 ม.ค. หอพัก \\*สุขใจ\\* 3,600.00 [ไปที่อีเมล](${mailUrl("900")})`;
    expect(textOf(reminder)).toContain(line);
    expect(textOf(reminder)).toContain("ไม่มีทั้งสลิปและอีเมล");
    const asked = await press(reminder);
    expect(asked.content).toContain(line);
    // แสดงครบแล้ว ไม่มีอะไรเหลือให้บอก
    expect(textOf(reminder) + asked.content).not.toContain("และอีก");
    expect(await all()).toEqual([]);
  });
  it("กดใต้อีเมลกับในคำเตือนพร้อมกัน ได้รายการเดียว", async () => {
    for (const reminderFirst of [true, false]) {
      await clearDb(db);
      await addRent();
      const [reminder] = await remind();
      const mail = await show(await addMail("2027-01-04T18:00"));
      const bot = setup();
      const both = [() => press(mail, 0, bot), () => press(reminder, 0, bot)];
      if (reminderFirst) both.reverse();
      await Promise.all(both.map((run) => run()));
      expect(await all()).toHaveLength(1);
    }
  });
  it("กดระหว่างที่บอทกำลังอ่านสลิปของรายการเดียวกัน รอจนอ่านเสร็จแล้วถาม", async () => {
    await addRent();
    const [reminder] = await remind();
    const queue = new SerialQueue();
    let finish = () => {};
    // บอทอ่านสลิปในคิวนี้ ดู bot/app.ts
    const reading = queue.add(async () => {
      await new Promise<void>((resolve) => (finish = resolve));
      await type();
    });
    const pressing = press(reminder, 0, setup(db, queue));
    await new Promise((resolve) => setTimeout(resolve, 50));
    finish();
    await reading;
    expect((await pressing).content).toContain("ยังไม่ได้บันทึก");
    expect(await all()).toHaveLength(1);
  });
  it("ยอดใกล้กันมีมากกว่าที่แสดง บอกว่ายังมีอีกเท่าไร", async () => {
    await addRent();
    for (let n = 0; n < 5; n++) {
      await saveManual(db, `อื่น${n}`, {
        type: "expense",
        category: "ช้อปปิ้ง",
        amountSatang: RENT,
        occurredAt: at(`2027-01-04T0${n}:00`),
        note: null,
      });
      await addMail(`2027-01-04T1${n}:00`, { mailId: `ฉบับ${n}` });
    }
    const [message] = await remind();
    // แสดงอย่างละ 3 จากอย่างละ 5
    expect(textOf(message)).toContain("และอีก 4 รายการที่ยอดใกล้กัน");
    expect((await press(message)).content).toContain(
      "และอีก 4 รายการที่ยอดใกล้กัน",
    );
  });
  it("ไม่มีอะไรใกล้เคียง กดครั้งเดียวบันทึก และคำเตือนไม่พูดถึงอีเมลฉบับไหน", async () => {
    await addRent();
    await addMail("2027-01-05T18:00", { amountSatang: 3900_00 });
    await addMail("2027-01-05T18:00", { mailId: "m2", direction: "in" });
    await addMail("2026-12-20T18:00", { mailId: "m3" });
    const [reminder] = await remind();
    expect(textOf(reminder)).not.toContain("ไปที่อีเมล");
    await press(reminder);
    expect(await all()).toHaveLength(1);
  });
  it("สองรายการราคาเท่ากัน บันทึกทั้งคู่ได้โดยไม่ถาม ไม่ว่ากดอันไหนก่อน", async () => {
    for (const order of [
      [0, 1],
      [1, 0],
    ]) {
      await clearDb(db);
      await addRent(5, "ค่าหอ ก");
      await addRent(5, "ค่าหอ ข");
      const reminders = await remind();
      for (const n of order) await press(reminders[n]);
      expect(await all()).toHaveLength(2);
    }
  });
  it("อีเมลเป็นของรายการที่ยอดใกล้กว่า ไม่พูดถึงในอีกรายการ", async () => {
    await addRent(5, "ดูหนัง", 159_00);
    await addRent(5, "ฟังเพลง", 149_00);
    await addMail("2027-01-05T18:00", { amountSatang: 159_00 });
    const reminders = await remind();
    expect(reminders.map((r) => textOf(r).includes("ไปที่อีเมล"))).toEqual([
      true,
      false,
    ]);
  });
  it("อีเมลที่มีสลิปแล้วหรือบันทึกแล้ว ไม่นับว่ารอกดบันทึก", async () => {
    await addRent();
    await addMail("2027-01-05T18:00", { amountSatang: 3600_00 });
    await ingestSlip(
      db,
      async () =>
        slip({
          amount: "3,600.00",
          day: 5,
          month: 1,
          year: 2570,
          hour: 18,
          minute: 0,
          sender: { name: "นาย สมชาย จ***", bank: "ไทยพาณิชย์" },
        }),
      {
        attachmentId: "a",
        image: {} as any,
        sentAt: at("2027-01-05T18:10"),
        messageUrl: null,
        note: null,
        ownerNames: ["สมชาย จริงใจ"],
      },
    );
    const [reminder] = await remind();
    expect(textOf(reminder)).toContain("3,600.00 (อาหาร)");
    expect(textOf(reminder)).not.toContain("ไปที่อีเมล");
  });
  it("ยังไม่มีตารางอีเมล คำเตือนและปุ่มยังใช้ได้", async () => {
    const old = await testDb();
    await old.execute(sql`drop table bank_mails`);
    await saveRecurring(
      old,
      { name: "ค่าหอ", day: 5, amountSatang: RENT, category: "ที่พัก" },
      at("2027-01-02T12:00"),
    );
    const [reminder] = await remind("2027-01-06", old);
    await press(reminder, 0, setup(old));
    expect(await listTransactions(old, {})).toHaveLength(1);
  });
});
