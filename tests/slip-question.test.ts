import { ActionRow } from "discord.js";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHandlers } from "../bot/handlers";
import { SerialQueue } from "../bot/queue";
import type { Db } from "../lib/db/client";
import { bankMails, type Transaction } from "../lib/db/schema";
import { recordMail } from "../lib/mail/record";
import {
  deleteTransaction,
  listTransactions,
  saveManual,
} from "../lib/transactions";
import { clearDb, slip, testDb } from "./helpers";

// บอทถามว่าสลิปซ้ำกับรายการเดิมไหม ใต้คำถามมีปุ่มแก้ไขและลบของรายการเดิมด้วย

const OWNER = "111";
const ROOM = "222";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const PAID_AT = new Date("2026-12-30T07:05:00Z");
const IMAGE = {
  id: "a",
  name: "a.png",
  size: 10,
  url: "https://cdn.test/a",
  contentType: "image/png",
};

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(() => clearDb(db));

const all = () => listTransactions(db, {});
const typed = (over = {}) =>
  saveManual(db, "1", {
    type: "expense",
    category: "อาหาร",
    amountSatang: 1250_50,
    occurredAt: PAID_AT,
    note: "ข้าวแกง",
    ...over,
  });
async function fromMail() {
  await db.insert(bankMails).values({
    mailId: "m1",
    outcome: "watched",
    direction: "out",
    amountSatang: 1250_50,
    occurredAt: PAID_AT,
    bank: "กสิกรไทย",
    counterName: "ร้านป้าแดง",
  });
  return (await recordMail(db, "m1", "อาหาร", []))!.tx;
}

function setup() {
  const original: any = {
    id: "900",
    author: { id: OWNER },
    channelId: ROOM,
    content: "",
    createdAt: PAID_AT,
    url: "https://discord.com/channels/1/2/900",
    attachments: new Map([[IMAGE.id, IMAGE]]),
    reply: vi.fn(async (_: any) => ({})),
  };
  const bot = createHandlers({
    db,
    config: {
      ownerId: OWNER,
      channelId: ROOM,
      ownerNames: ["สมชาย จริงใจ"],
      ownAccounts: [],
    },
    queue: new SerialQueue(),
    readSlip: async () => slip(),
    readMail: vi.fn(),
    onWaiting: vi.fn(),
    isStopping: () => false,
    slipChannel: async () =>
      ({ messages: { fetch: async () => original } }) as any,
    logError: (error) => {
      throw error;
    },
    fetch: (async () => new Response(PNG)) as typeof fetch,
  });
  return { ...bot, original };
}
type Bot = ReturnType<typeof setup>;

const interaction = (body: any, over: object): any => ({
  user: { id: OWNER },
  channelId: ROOM,
  guildId: "1",
  createdAt: PAID_AT,
  isRepliable: () => true,
  isChatInputCommand: () => false,
  isButton: () => false,
  isModalSubmit: () => false,
  message: {
    content: body.content,
    embeds: body.embeds,
    components: body.components.map(
      (line: any) => new (ActionRow as any)(line.toJSON()),
    ),
    delete: vi.fn(async () => {}),
    edit: vi.fn(async () => {}),
  },
  deferReply: vi.fn(async () => {}),
  deferUpdate: vi.fn(async () => {}),
  update: vi.fn(async (_: any) => {}),
  editReply: vi.fn(async (_: any) => ({ url: "u" })),
  ...over,
});
const buttonsOf = (body: any): { label: string; custom_id: string }[] =>
  body.components.flatMap((line: any) => line.toJSON().components);
const labelsOf = (body: any) => buttonsOf(body).map(({ label }) => label);
const after = (body: any, i: any) => ({
  ...body,
  ...i.update.mock.calls.at(-1)?.[0],
  ...i.editReply.mock.calls.at(-1)?.[0],
});

/** ส่งสลิปในห้อง แล้วได้คำถามของบอท */
async function ask(bot: Bot) {
  await bot.processMessage(bot.original);
  const [body] = bot.original.reply.mock.calls[0]!;
  expect(body.content).toContain("ยังไม่ได้บันทึกสลิปนี้");
  return body;
}
/** ส่งด้วย /slip ซึ่งไม่มีปุ่มบันทึกแยก */
async function askBySlash(bot: Bot) {
  const i = interaction(
    { components: [] },
    {
      commandName: "slip",
      isChatInputCommand: () => true,
      options: { getAttachment: () => IMAGE, getString: () => null },
    },
  );
  await bot.onInteraction(i);
  const body = after({}, i);
  expect(body.content).toContain("ยังไม่ได้บันทึกสลิปนี้");
  return body;
}
/** กดปุ่มที่มีชื่อนี้ คืนข้อความหลังกด */
async function press(bot: Bot, body: any, label: string) {
  const customId = buttonsOf(body).find((b) => b.label === label)!.custom_id;
  const i = interaction(body, {
    customId,
    isButton: () => true,
    showModal: vi.fn(async () => {}),
  });
  await bot.onInteraction(i);
  return after(body, i);
}
/** กดบันทึกในหน้าต่างแก้ไขที่เปิดจากข้อความนี้ */
async function save(
  bot: Bot,
  body: any,
  tx: Transaction,
  category = "เดินทาง",
) {
  const values: Record<string, string> = {
    type: tx.type,
    category,
    amount: "1,250.50",
    date: "30/12/2569 14:05",
    note: "แก้แล้ว",
  };
  const i = interaction(body, {
    customId: `save:${tx.id}`,
    isModalSubmit: () => true,
    fields: {
      getStringSelectValues: (id: string) => [values[id]],
      getTextInputValue: (id: string) => values[id],
    },
  });
  await bot.onInteraction(i);
  return after(body, i);
}

describe.each([
  ["พิมพ์เอง", typed],
  ["บันทึกจากอีเมล", fromMail],
])("ถามว่าสลิปซ้ำกับรายการที่%sไหม", (_, record) => {
  it("กดลบแล้วเปลี่ยนใจไม่ลบ คำถามและปุ่มบันทึกแยกยังอยู่", async () => {
    await record();
    const bot = setup();
    const question = await ask(bot);
    const sure = await press(bot, question, "ลบ");
    expect(labelsOf(sure)).toEqual(["ยืนยันลบ", "ไม่ลบ", "บันทึกแยก"]);
    expect(sure.content).toBe(question.content);
    const kept = await press(bot, sure, "ไม่ลบ");
    expect(kept.content).toBe(question.content);
    expect(labelsOf(kept)).toEqual(["แก้ไข", "ลบ", "บันทึกแยก"]);
    await press(bot, kept, "บันทึกแยก");
    expect(await all()).toHaveLength(2);
  });
  it("ลบรายการเดิมแล้ว บอกว่าสลิปยังไม่ได้บันทึก และกดบันทึกได้", async () => {
    await record();
    const bot = setup();
    const gone = await press(
      bot,
      await press(bot, await ask(bot), "ลบ"),
      "ยืนยันลบ",
    );
    expect(await all()).toEqual([]);
    expect(gone.content).toContain("ลบรายการแล้ว");
    expect(gone.content).toContain("ยังไม่ได้บันทึกสลิปนี้");
    expect(gone.embeds).toEqual([]);
    expect(labelsOf(gone)).toEqual(["บันทึกแยก"]);
    await press(bot, gone, "บันทึกแยก");
    expect(await all()).toMatchObject([{ receiverName: "ร้านข้าวแกงป้าแดง" }]);
  });
  it("แก้ไขรายการเดิมกี่ครั้ง คำถามก็ยังอยู่ครั้งเดียว", async () => {
    const tx = await record();
    const bot = setup();
    const question = await ask(bot);
    const once = await save(bot, question, tx);
    expect(once.content).toContain(question.content);
    expect(once.embeds[0].toJSON().fields).toContainEqual(
      expect.objectContaining({ value: "แก้แล้ว" }),
    );
    expect(labelsOf(once)).toEqual(["แก้ไข", "ลบ", "บันทึกแยก"]);
    const twice = await save(bot, once, tx, "บันเทิง");
    expect(twice.content.split("ยังไม่ได้บันทึกสลิปนี้")).toHaveLength(2);
    expect(twice.content.split("จำแล้ว").length).toBeLessThanOrEqual(2);
    expect(labelsOf(twice)).toEqual(["แก้ไข", "ลบ", "บันทึกแยก"]);
  });
  it.each(["แก้ไข", "ลบ"])(
    "รายการเดิมถูกลบจากข้อความอื่นไปแล้ว กด%s ยังบันทึกสลิปได้",
    async (label) => {
      const tx = await record();
      const bot = setup();
      const question = await ask(bot);
      await deleteTransaction(db, tx.id);
      const gone = await press(bot, question, label);
      expect(gone.content).toContain("รายการนี้ถูกลบไปแล้ว");
      expect(gone.content).toContain("ยังไม่ได้บันทึกสลิปนี้");
      expect(labelsOf(gone)).toEqual(["บันทึกแยก"]);
      await press(bot, gone, "บันทึกแยก");
      expect(await all()).toHaveLength(1);
    },
  );
  it("รายการเดิมถูกลบระหว่างเปิดหน้าต่างแก้ไข กดบันทึกแล้วยังบันทึกสลิปได้", async () => {
    const tx = await record();
    const bot = setup();
    const question = await ask(bot);
    await deleteTransaction(db, tx.id);
    const gone = await save(bot, question, tx);
    expect(gone.content).toContain("ยังไม่ได้บันทึกสลิปนี้");
    expect(labelsOf(gone)).toEqual(["บันทึกแยก"]);
  });
  it("กดบันทึกแยกแล้วไม่สำเร็จ ข้อความเปลี่ยนไปแล้ว ปุ่มบันทึกแยกยังไม่หาย", async () => {
    await record();
    const bot = setup();
    const failed = {
      ...(await ask(bot)),
      content: "ลองใหม่ไม่สำเร็จ รอสักครู่แล้วกดอีกครั้ง",
    };
    const gone = await press(bot, await press(bot, failed, "ลบ"), "ยืนยันลบ");
    expect(gone.content).toContain("ยังไม่ได้บันทึกสลิปนี้");
    expect(labelsOf(gone)).toEqual(["บันทึกแยก"]);
  });
  it("/slip ไม่มีปุ่มบันทึกแยก ลบรายการเดิมแล้วบอกให้ส่งสลิปใหม่", async () => {
    await record();
    const bot = setup();
    const gone = await press(
      bot,
      await press(bot, await askBySlash(bot), "ลบ"),
      "ยืนยันลบ",
    );
    expect(gone.content).toContain("ยังไม่ได้บันทึกสลิปนี้ ส่งสลิปใหม่");
    expect(gone.components).toEqual([]);
  });
});

it("เปลี่ยนรายการเดิมเป็นเงินออมแล้วสลับฝากถอน คำถามยังอยู่", async () => {
  const tx = await typed({ type: "transfer", category: "เงินออม" });
  const bot = setup();
  // ข้อความนี้มาจากตอนที่รายการเดิมยังเป็นรายจ่าย
  await saveManual(db, "2", {
    type: "expense",
    category: "อาหาร",
    amountSatang: 1250_50,
    occurredAt: PAID_AT,
    note: null,
  });
  const question = await ask(bot);
  const i = interaction(question, {
    customId: `withdraw:${tx.id}`,
    isButton: () => true,
  });
  await bot.onInteraction(i);
  const body = after(question, i);
  expect(body.content).toContain(question.content);
  expect(labelsOf(body)).toContain("บันทึกแยก");
});

it("ข้อความที่ไม่ใช่คำถาม แก้และลบได้เหมือนเดิม", async () => {
  const bot = setup();
  await bot.processMessage(bot.original);
  const [saved] = bot.original.reply.mock.calls[0]!;
  const [tx] = await all();
  const edited = await save(bot, saved, tx!, tx!.category);
  expect(edited.content).toBe("");
  expect(labelsOf(edited)).toEqual(["แก้ไข", "ลบ"]);
  const gone = await press(bot, await press(bot, saved, "ลบ"), "ยืนยันลบ");
  expect(gone).toMatchObject({
    content: "ลบรายการแล้ว",
    embeds: [],
    components: [],
  });
});
