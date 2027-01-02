import { ActionRow, DiscordAPIError, MessageFlags } from "discord.js";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createHandlers } from "../bot/handlers";
import { SerialQueue } from "../bot/queue";
import type { Db } from "../lib/db/client";
import { rememberCategory } from "../lib/category-memory";
import { bankMails, transactions } from "../lib/db/schema";
import { parseOwnAccounts } from "../lib/mail/accounts";
import type { BankMail, MailData } from "../lib/mail/read";
import { getState } from "../lib/state";
import {
  deleteTransaction,
  listTransactions,
  saveManual,
} from "../lib/transactions";
import { clearDb, slip, testDb } from "./helpers";
import * as mails from "./mails";

const OWNER = "111";
const ROOM = "222";
const HOOK = "333";
const ID = "18f0c2a9b7d3e415";
const ACCOUNTS = "SCB/1234:ใช้จ่าย,KKP/5678:ออม";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(() => clearDb(db));
afterEach(() => void vi.useRealTimers());

const fileOf = (mail: BankMail, id = ID) =>
  [
    `id: ${id}`,
    `from: ${mail.from}`,
    `received: ${mail.receivedAt.toISOString()}`,
    `subject: ${mail.subject}`,
    "",
    mail.text,
  ].join("\n");

function setup(
  over: {
    read?: () => Promise<MailData>;
    content?: string;
    download?: (url: string) => Promise<Response>;
    accounts?: string;
    hook?: string | null;
    isStopping?: () => boolean;
  } = {},
) {
  const readMail = vi.fn(over.read ?? (async () => mails.scbOut.answer));
  const readSlip = vi.fn(async () => slip());
  const original: { value: any } = { value: null };
  const channel = {
    send: vi.fn(async (_: any) => ({})),
    messages: {
      fetch: vi.fn(async (_: any): Promise<any> => {
        if (original.value) return original.value;
        throw new DiscordAPIError(
          { code: 10008, message: "Unknown Message" },
          10008,
          404,
          "GET",
          "https://discord.test",
          {},
        );
      }),
    },
  };
  const queue = new SerialQueue();
  const logError = vi.fn();
  const onWaiting = vi.fn();
  const content = over.content ?? fileOf(mails.scbOut.mail);
  const handlers = createHandlers({
    db,
    config: {
      ownerId: OWNER,
      channelId: ROOM,
      ownerNames: mails.OWNER,
      ownAccounts: parseOwnAccounts(over.accounts ?? ACCOUNTS),
      mailWebhookId: over.hook === null ? undefined : (over.hook ?? HOOK),
    },
    queue,
    readSlip,
    readMail,
    onWaiting,
    isStopping: over.isStopping ?? (() => false),
    slipChannel: async () => channel as any,
    logError,
    fetch: (over.download ??
      (async () => new Response(content))) as typeof fetch,
  });
  return {
    ...handlers,
    queue,
    readMail,
    readSlip,
    original,
    channel,
    logError,
    onWaiting,
  };
}

const file = (id = ID, extra = {}) => ({
  id: `f-${id}`,
  name: `mail-${id}.txt`,
  size: 900,
  url: "https://cdn.test/mail",
  contentType: "text/plain; charset=utf-8",
  ...extra,
});
function fromScript(attachments: any[] = [file()], over = {}): any {
  return {
    id: "900",
    webhookId: HOOK,
    author: { id: HOOK, bot: true },
    channelId: ROOM,
    content: "",
    createdAt: new Date("2026-12-30T02:10:00Z"),
    url: "https://discord.com/channels/1/2/900",
    attachments: new Map(attachments.map((a) => [a.id, a])),
    reply: vi.fn(async (_: any) => ({})),
    ...over,
  };
}
const sent = (m: any, n = 0) => m.reply.mock.calls[n][0];
const embed = (body: any) => body.embeds[0].toJSON();
const textOf = (body: any) =>
  [
    body.content,
    ...(body.embeds ?? []).flatMap((e: any) => {
      const { title, description, fields = [] } = e.toJSON();
      return [
        title,
        description,
        ...fields.map((f: any) => `${f.name} ${f.value}`),
      ];
    }),
  ].join("\n");
const buttonIds = (body: any): string[] =>
  (body.components ?? []).flatMap((r: any) =>
    r.toJSON().components.map((c: any) => c.custom_id),
  );
const rows = () => db.select().from(bankMails);
const NOT_SAVED = "อ่านจากอีเมล ยังไม่ได้บันทึก กดปุ่มถ้าต้องการบันทึก";
/** กดปุ่มในข้อความที่บอทตอบ */
const pressOn = (body: any, customId: string): any => ({
  user: { id: OWNER },
  customId,
  isRepliable: () => true,
  isChatInputCommand: () => false,
  isButton: () => true,
  isModalSubmit: () => false,
  message: {
    embeds: body.embeds ?? [],
    components: (body.components ?? []).map(
      (r: any) => new (ActionRow as any)(r.toJSON()),
    ),
  },
  deferUpdate: vi.fn(async () => {}),
  editReply: vi.fn(async (_: any) => ({})),
  followUp: vi.fn(async (_: any) => ({})),
});
/** แต่ละลิงก์ได้ไฟล์ของฉบับนั้น */
const downloadById = async (url: string) =>
  new Response(fileOf(mails.scbOut.mail, url.split("/").at(-1)));
const mailNo = (id: string) =>
  fromScript([file(id, { url: `https://cdn.test/${id}` })], { id });
const quota = () =>
  Promise.reject(Object.assign(new Error("429"), { status: 429 }));

describe("รับเฉพาะอีเมลจากสคริปต์ของเจ้าของ", () => {
  it.each<[string, object, string | null | undefined]>([
    ["webhook อื่น", { webhookId: "999" }, HOOK],
    ["บอทอื่น", { webhookId: null, author: { id: "9", bot: true } }, HOOK],
    ["คนอื่น", { webhookId: null, author: { id: "9" } }, HOOK],
    ["เจ้าของส่งไฟล์เอง", { webhookId: null, author: { id: OWNER } }, HOOK],
    ["webhook ที่ถูกแต่ผิดห้อง", { channelId: "9" }, HOOK],
    ["ไม่ได้เปิดใช้", {}, null],
    ["ไม่ได้เปิดใช้ และข้อความไม่มี webhookId", { webhookId: undefined }, null],
  ])("%s ไม่ถูกอ่าน", async (_, over, hook) => {
    const { processMessage, readMail, readSlip } = setup({ hook });
    const message = fromScript(undefined, over);
    expect(await processMessage(message)).toBe(false);
    expect(readMail).not.toHaveBeenCalled();
    expect(readSlip).not.toHaveBeenCalled();
    expect(message.reply).not.toHaveBeenCalled();
    expect(await rows()).toEqual([]);
    expect(await getState(db, "last_mail_seen")).toBeNull();
  });
  it("รูปที่ส่งผ่าน webhook ไม่ถูกอ่านเป็นสลิป", async () => {
    const { processMessage, readSlip } = setup();
    const image = file(ID, { name: "a.png", contentType: "image/png" });
    await processMessage(fromScript([image]));
    expect(readSlip).not.toHaveBeenCalled();
    expect(await getState(db, "last_mail_seen")).toBeNull();
  });
  it("สลิปของเจ้าของยังอ่านเหมือนเดิม", async () => {
    const { processMessage, readSlip } = setup({
      download: async () =>
        new Response(Buffer.from([0x89, 0x50, 0x4e, 0x47, 1])),
    });
    const image = file(ID, { name: "a.png", contentType: "image/png" });
    await processMessage(
      fromScript([image], { webhookId: null, author: { id: OWNER } }),
    );
    expect(readSlip).toHaveBeenCalledTimes(1);
  });
});

describe("บอกผลอ่าน ยังไม่บันทึกจนกว่าจะกด", () => {
  it("บอกว่าอ่านได้อะไร และมีปุ่มบันทึกปุ่มเดียว", async () => {
    const { processMessage } = setup();
    const message = fromScript();
    expect(await processMessage(message)).toBe(true);
    const body = sent(message);
    expect(body.content).toBe(NOT_SAVED);
    expect(embed(body).title).toBe("รายจ่าย -60.00 บาท");
    const text = textOf(body);
    expect(text).toContain("จาก ไทยพาณิชย์ · บัญชีลงท้าย 1234 (ใช้จ่าย)");
    expect(text).toContain(
      "ไปยัง ร้านข้าวแกง ป้าแดง · เกียรตินาคินภัทร · บัญชีลงท้าย 9876",
    );
    expect(text).toContain("09:05");
    expect(text).toContain("หมวดหมู่ อาหาร");
    expect(buttonIds(body)).toEqual([`mail:${ID}:อาหาร`]);
    expect(await listTransactions(db, {})).toEqual([]);
    expect(await rows()).toMatchObject([
      {
        mailId: ID,
        messageId: "900",
        outcome: "watched",
        amountSatang: 60_00,
        ownKind: "spending",
      },
    ]);
  });
  it("โอนหาตัวเองบอกว่าเป็นเงินออมหรือถอนเงินออม", async () => {
    const { mail, answer } = mails.kkpOutToSelf;
    const { processMessage } = setup({
      content: fileOf(mail),
      read: async () => answer,
    });
    const message = fromScript();
    await processMessage(message);
    expect(embed(sent(message)).title).toBe("ถอนเงินออม 300.00 บาท");
    expect(textOf(sent(message))).toContain("บัญชีลงท้าย 5678 (ออม)");
  });
  it("เงินเข้าที่ไม่บอกว่าจากใคร เขียนตามจริง", async () => {
    const { mail, answer } = mails.kkpIn;
    const { processMessage } = setup({
      content: fileOf(mail),
      read: async () => answer,
    });
    const message = fromScript();
    await processMessage(message);
    expect(embed(sent(message)).title).toBe("รายรับ +700.00 บาท");
    expect(textOf(sent(message))).toContain("จาก อีเมลไม่ได้บอก");
  });
  it.each([
    ["จ่าย", "kkpOut", "จ่ายจากบัญชีออม จึงหักจากเงินออม ไม่ใช่คงเหลือ"],
    ["รับ", "kkpIn", "รับเข้าบัญชีออม จึงเพิ่มในเงินออม ไม่ใช่คงเหลือ"],
  ] as const)(
    "%sที่บัญชีออม บอกทั้งก่อนและหลังกดว่าคิดที่ก้อนไหน",
    async (_, name, note) => {
      const s = setup({
        content: fileOf(mails[name].mail),
        read: async () => mails[name].answer,
      });
      const message = fromScript();
      await s.processMessage(message);
      const body = sent(message);
      expect(body.content).toContain(note);
      const button = pressOn(body, buttonIds(body)[0]!);
      await s.onInteraction(button);
      expect(button.editReply.mock.calls.at(-1)[0].content).toBe(
        `บันทึกจากอีเมลแล้ว\n${note}`,
      );
    },
  );
  it("บัญชีใช้จ่ายและการโอนให้ตัวเอง ไม่ต้องบอกว่าคิดที่ก้อนไหน", async () => {
    for (const { mail, answer } of [mails.scbOut, mails.kkpOutToSelf]) {
      await clearDb(db);
      const { processMessage } = setup({
        content: fileOf(mail),
        read: async () => answer,
      });
      const message = fromScript();
      await processMessage(message);
      expect(sent(message).content).not.toContain("คงเหลือ");
    }
  });
  it("ไม่รู้จักบัญชี บอกค่าที่ต้องเพิ่มใน OWN_ACCOUNTS", async () => {
    const { processMessage } = setup({ accounts: "" });
    const message = fromScript();
    await processMessage(message);
    expect(sent(message).content).toContain("`ไทยพาณิชย์/1234`");
    expect(sent(message).content).toContain("OWN_ACCOUNTS");
  });
  it("อ่านเวลาไม่ออก บอกว่าใช้เวลาที่ได้รับแทน", async () => {
    const { processMessage } = setup({
      read: async () => ({ ...mails.scbOut.answer, hour: null, day: null }),
    });
    const message = fromScript();
    await processMessage(message);
    expect(sent(message).content).toContain("อ่านวันเวลา");
  });
  it("ชื่อในอีเมลไม่กลายเป็นลิงก์หรือตัวหนาใน Discord", async () => {
    const name = "[กดที่นี่](https://evil.test) **ด่วน**";
    const mail = {
      ...mails.scbOut.mail,
      text: mails.scbOut.mail.text.replace("ร้านข้าวแกง ป้าแดง", name),
    };
    const { processMessage } = setup({
      content: fileOf(mail),
      read: async () => ({
        ...mails.scbOut.answer,
        counterparty: { account: null, name, bank: null },
      }),
    });
    const message = fromScript();
    await processMessage(message);
    expect(textOf(sent(message))).toContain("\\[กดที่นี่](");
    expect(textOf(sent(message))).toContain("\\*\\*ด่วน\\*\\*");
  });
  it("แจ้งเตือนธุรกรรมของไทยพาณิชย์ที่โอนเข้าบัญชีออม ขึ้นเป็นเงินออม", async () => {
    const s = setup({
      content: fileOf(mails.scbAlert.mail),
      read: async () => mails.scbAlert.answer,
    });
    const message = fromScript();
    await s.processMessage(message);
    expect(embed(sent(message)).title).toBe("เงินออม 50.00 บาท");
    expect(textOf(sent(message))).not.toContain("900000");
    expect(await rows()).toMatchObject([
      { ownKind: "spending", counterAccount: "5678" },
    ]);
  });
  it("ไม่ใช่รายการเงิน ตอบสั้นๆ โดยไม่มีปุ่ม", async () => {
    const { mail, answer } = mails.advert;
    const { processMessage } = setup({
      content: fileOf(mail),
      read: async () => answer,
    });
    const message = fromScript();
    await processMessage(message);
    expect(sent(message).content).toContain("ไม่ใช่รายการเงิน");
    expect(buttonIds(sent(message))).toEqual([]);
    expect(await rows()).toMatchObject([{ outcome: "not_transaction" }]);
  });
});

describe("หลายรายการในอีเมลฉบับเดียว", () => {
  const [first, second] = mails.SCB_TWO.answers as [MailData, MailData];
  const content = fileOf(mails.SCB_TWO.mail);
  const titles = (body: any) => body.embeds.map((e: any) => e.toJSON().title);
  const BOTH = ["เงินออม 50.00 บาท", "รายจ่าย -1,200.00 บาท"];

  it("ตอบครั้งเดียวครบทุกรายการ และจำแยกกัน", async () => {
    const answers = [first, second];
    const s = setup({ content, read: async () => answers.shift()! });
    const message = fromScript();
    await s.processMessage(message);
    expect(message.reply).toHaveBeenCalledTimes(1);
    expect(titles(sent(message))).toEqual(BOTH);
    expect(sent(message).content.split("\n")).toEqual([
      "อีเมลนี้มี 2 รายการ",
      NOT_SAVED,
    ]);
    expect(buttonIds(sent(message))).toEqual([
      `mail:${ID}:อื่นๆ`,
      `mail:${ID}.2:โอนให้คนอื่น`,
    ]);
    expect(await rows()).toMatchObject([
      { mailId: ID, amountSatang: 5000 },
      { mailId: `${ID}.2`, amountSatang: 120000 },
    ]);
  });
  it("ตอบไม่สำเร็จ รอบถัดไปตอบครบจากที่จำไว้โดยไม่ถาม AI อีก", async () => {
    const answers = [first, second];
    const s = setup({ content, read: async () => answers.shift()! });
    const message = fromScript();
    message.reply.mockRejectedValueOnce(new Error("เน็ตหลุด"));
    await expect(s.processMessage(message)).rejects.toThrow("เน็ตหลุด");
    await s.processMessage(message);
    expect(s.readMail).toHaveBeenCalledTimes(2);
    expect(titles(sent(message, 1))).toEqual(BOTH);
  });
  it("โควตาหมดกลางฉบับ รออ่านทั้งฉบับ แล้วได้ครบเมื่ออ่านใหม่", async () => {
    const answers: (() => Promise<MailData>)[] = [
      async () => first,
      quota,
      async () => first,
      async () => second,
    ];
    const s = setup({ content, read: () => answers.shift()!() });
    const message = fromScript();
    await s.processMessage(message);
    expect(await rows()).toMatchObject([{ mailId: ID, outcome: "waiting" }]);
    s.original.value = message;
    await s.readWaitingMails();
    expect(titles(sent(message, 1))).toEqual(BOTH);
    expect(await rows()).toHaveLength(2);
  });
  it("อ่านไม่ออกแม้รายการเดียว ไม่จำครึ่งเดียว และกดลองใหม่ได้", async () => {
    const answers = [first, { ...second, amount: "9.99" }, first, second];
    const s = setup({ content, read: async () => answers.shift()! });
    const message = fromScript();
    await s.processMessage(message);
    expect(sent(message).content).toContain("รายการที่ 2 จาก 2");
    expect(buttonIds(sent(message))).toEqual([`retry:900:f-${ID}`]);
    expect(await rows()).toMatchObject([
      { mailId: ID, outcome: "unreadable", amountSatang: null },
    ]);
    await s.processMessage(message, { attachmentId: `f-${ID}` });
    expect(titles(sent(message, 1))).toEqual(BOTH);
    expect(await rows()).toHaveLength(2);
  });
});

describe("ปุ่มบันทึก", () => {
  const all = () => listTransactions(db, {});
  async function shown(s: ReturnType<typeof setup>, message = fromScript()) {
    await s.processMessage(message);
    return sent(message);
  }

  it("กดแล้วข้อความเดิมกลายเป็นรายการที่แก้ไขและลบได้", async () => {
    const s = setup();
    const body = await shown(s);
    const button = pressOn(body, buttonIds(body)[0]!);
    await s.onInteraction(button);
    const [tx, ...rest] = await all();
    expect(rest).toEqual([]);
    expect(tx).toMatchObject({
      type: "expense",
      amountSatang: 60_00,
      category: "อาหาร",
      receiverName: "ร้านข้าวแกง ป้าแดง",
    });
    const [after] = button.editReply.mock.calls.at(-1);
    expect(after.content).toBe("บันทึกจากอีเมลแล้ว");
    expect(embed(after).title).toBe("รายจ่าย -60.00 บาท");
    expect(buttonIds(after)).toEqual([`edit:${tx!.id}`, `delete:${tx!.id}`]);
    expect(button.followUp).not.toHaveBeenCalled();
  });
  it("กดซ้ำ บอกว่าบันทึกไว้แล้ว ไม่บันทึกซ้ำ", async () => {
    const s = setup();
    const body = await shown(s);
    await s.onInteraction(pressOn(body, buttonIds(body)[0]!));
    const again = pressOn(body, buttonIds(body)[0]!);
    await s.onInteraction(again);
    expect(again.editReply.mock.calls.at(-1)[0].content).toContain(
      "ไม่ได้บันทึกซ้ำ",
    );
    expect(await all()).toHaveLength(1);
  });
  it("กดระหว่างที่บอทกำลังอ่านสลิปของรายการเดียวกัน ได้รายการเดียว", async () => {
    const SLIP_URL = "https://cdn.test/slip";
    const s = setup({
      download: async (url) =>
        new Response(
          url === SLIP_URL
            ? Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
            : fileOf(mails.scbOut.mail),
        ),
    });
    const body = await shown(s);
    let finish = () => {};
    const scbSlip = slip({
      amount: "60.00",
      hour: 9,
      minute: 5,
      sender: { name: "นาย สมชาย ใจดี", bank: "ไทยพาณิชย์" },
    });
    s.readSlip.mockReturnValue(
      new Promise((resolve) => (finish = () => resolve(scbSlip))),
    );
    const image = file("slip", {
      name: "slip.png",
      url: SLIP_URL,
      contentType: "image/png",
    });
    // บอทอ่านข้อความในห้องผ่านคิวนี้ ดู bot/app.ts
    const reading = s.queue.add(() =>
      s.processMessage(
        fromScript([image], {
          id: "901",
          webhookId: null,
          author: { id: OWNER, bot: false },
        }),
      ),
    );
    await vi.waitFor(() => expect(s.readSlip).toHaveBeenCalled());
    const button = pressOn(body, buttonIds(body)[0]!);
    const pressing = s.onInteraction(button);
    await vi.waitFor(() => expect(button.deferUpdate).toHaveBeenCalled());
    finish();
    await Promise.all([reading, pressing]);
    expect(await all()).toHaveLength(1);
    expect(button.editReply.mock.calls.at(-1)[0].content).toContain(
      "ไม่ได้บันทึกซ้ำ",
    );
  });
  it("คนอื่นกดไม่ได้", async () => {
    const s = setup();
    const body = await shown(s);
    const button = pressOn(body, buttonIds(body)[0]!);
    button.user.id = "999";
    button.reply = vi.fn(async () => {});
    await s.onInteraction(button);
    expect(button.reply.mock.calls[0][0].content).toContain("เฉพาะเจ้าของ");
    expect(await all()).toEqual([]);
  });
  it("ไม่มีอีเมลนี้ในฐานข้อมูล บอกเฉพาะคนกด และคงปุ่มไว้", async () => {
    const s = setup();
    const body = await shown(s);
    await clearDb(db);
    const button = pressOn(body, buttonIds(body)[0]!);
    await s.onInteraction(button);
    expect(button.followUp).toHaveBeenCalledWith({
      content: expect.stringContaining("ไม่พบอีเมลฉบับนี้"),
      flags: MessageFlags.Ephemeral,
    });
    expect(button.editReply).not.toHaveBeenCalled();
    expect(await all()).toEqual([]);
  });
  it("หลายรายการ กดทีละรายการ รายการอื่นยังกดได้", async () => {
    const answers = [...mails.SCB_TWO.answers];
    const s = setup({
      content: fileOf(mails.SCB_TWO.mail),
      read: async () => answers.shift()!,
    });
    const body = await shown(s);
    const labels = body.components[0]
      .toJSON()
      .components.map((c: any) => c.label);
    expect(labels).toEqual(["บันทึก 1 (50.00)", "บันทึก 2 (1,200.00)"]);

    const button = pressOn(body, buttonIds(body)[1]!);
    await s.onInteraction(button);
    const [tx, ...rest] = await all();
    expect(rest).toEqual([]);
    expect(tx).toMatchObject({
      amountSatang: 1_200_00,
      category: "โอนให้คนอื่น",
    });
    const [result] = button.followUp.mock.calls[0];
    expect(buttonIds(result)).toEqual([`edit:${tx!.id}`, `delete:${tx!.id}`]);
    const [after] = button.editReply.mock.calls.at(-1);
    expect(after).not.toHaveProperty("embeds");
    expect(
      after.components[0].toJSON().components.map((c: any) => ({
        id: c.custom_id,
        label: c.label,
        off: !!c.disabled,
      })),
    ).toEqual([
      { id: `mail:${ID}:อื่นๆ`, label: "บันทึก 1 (50.00)", off: false },
      { id: `mail:${ID}.2:โอนให้คนอื่น`, label: "บันทึกแล้ว", off: true },
    ]);
  });
  it("มีสลิปของรายการนี้แล้ว บอกว่าตรงกับอะไร และไม่มีปุ่มบันทึก", async () => {
    const s = setup();
    await db.insert(transactions).values({
      type: "expense",
      amountSatang: 60_00,
      occurredAt: new Date("2026-12-30T02:05:00Z"),
      senderBank: "ไทยพาณิชย์",
      receiverName: "ร้านข้าวแกง",
      category: "อาหาร",
      dedupeKey: "ref:1",
    });
    const body = await shown(s);
    expect(body.content).toBe("อ่านจากอีเมล รายการนี้บันทึกไว้แล้ว");
    expect(textOf(body)).toContain(
      "ตรงกับที่บันทึกไว้ 30 ธ.ค. ร้านข้าวแกง 60.00 (อาหาร)",
    );
    expect(buttonIds(body)).toEqual([]);
    expect(await rows()).toMatchObject([{ outcome: "matched" }]);
  });
  it("ฉบับที่ค้างอยู่ก็จำคู่กับสลิปได้ หลังอ่านสำเร็จ", async () => {
    let ok = false;
    const s = setup({ read: async () => (ok ? mails.scbOut.answer : quota()) });
    const message = fromScript();
    await s.processMessage(message);
    await db.insert(transactions).values({
      type: "expense",
      amountSatang: 60_00,
      occurredAt: new Date("2026-12-30T02:05:00Z"),
      category: "อาหาร",
      dedupeKey: "ref:1",
    });
    ok = true;
    s.original.value = message;
    await s.readWaitingMails();
    expect(buttonIds(sent(message, 1))).toEqual([]);
    expect(await rows()).toMatchObject([{ outcome: "matched" }]);
  });
  it("โอนเข้าบัญชีออมที่มีอีเมลสองฉบับ บันทึกครั้งเดียว", async () => {
    const into = {
      mail: {
        ...mails.kkpIn.mail,
        text: mails.kkpIn.mail.text
          .replaceAll("700.00", "50.00")
          .replaceAll("16:39", "09:05"),
      },
      answer: { ...mails.kkpIn.answer, amount: "50.00", hour: 9, minute: 5 },
    };
    const s = setup({
      download: async (url) =>
        new Response(
          url.endsWith("in")
            ? fileOf(into.mail, "in")
            : fileOf(mails.scbAlert.mail, "out"),
        ),
    });
    s.readMail.mockImplementation(async (mail?: any) =>
      mail.from.includes("kkpfg") ? into.answer : mails.scbAlert.answer,
    );
    const income = await shown(s, mailNo("in"));
    expect(embed(income).title).toBe("รายรับ +50.00 บาท");
    await s.onInteraction(pressOn(income, buttonIds(income)[0]!));

    const saving = await shown(s, mailNo("out"));
    expect(saving.content).toContain(
      "อีเมลของอีกบัญชีบันทึกเป็นรายรับไว้แล้ว ถ้ากดบันทึก รายการนั้นจะเปลี่ยนเป็นเงินออม ไม่เพิ่มรายการใหม่",
    );
    const button = pressOn(saving, buttonIds(saving)[0]!);
    await s.onInteraction(button);
    const [after] = button.editReply.mock.calls.at(-1);
    expect(after.content).toContain("รวมกับอีเมลของอีกบัญชี");
    expect(after.content).not.toContain("ถ้าเป็นการถอน");
    const { id } = (await all())[0]!;
    expect(buttonIds(after)).toEqual([`edit:${id}`, `delete:${id}`]);
    expect(await all()).toMatchObject([
      { type: "transfer", category: "เงินออม", amountSatang: 50_00 },
    ]);
  });
  it("เตือนเมื่อมีรายการที่พิมพ์เองยอดเท่ากันในวันเดียวกัน", async () => {
    await saveManual(db, "c1", {
      type: "expense",
      category: "อาหาร",
      amountSatang: 60_00,
      occurredAt: new Date("2026-12-30T01:00:00Z"),
      note: "ข้าว*เช้า*",
    });
    const body = await shown(setup());
    expect(body.content.split("\n")).toEqual([
      NOT_SAVED,
      "วันเดียวกันมียอดเท่ากันบันทึกไว้แล้ว: 30 ธ.ค. ข้าว\\*เช้า\\* 60.00 (อาหาร) ถ้าเป็นรายการเดียวกัน ไม่ต้องกดบันทึก",
    ]);
    expect(buttonIds(body)).toHaveLength(1);
  });
  it("ใช้หมวดที่เจ้าของเคยแก้ให้ผู้รับนี้ และบอกไว้", async () => {
    await rememberCategory(db, {
      type: "expense",
      receiverName: "ร้านข้าวแกง ป้าแดง",
      category: "บันเทิง",
    });
    const s = setup();
    const body = await shown(s);
    expect(textOf(body)).toContain("หมวดหมู่ บันเทิง");
    expect(body.content).toContain("ตามที่คุณเคยแก้");
    const button = pressOn(body, buttonIds(body)[0]!);
    await s.onInteraction(button);
    expect(button.editReply.mock.calls.at(-1)[0].content).toContain(
      "ตามที่คุณเคยแก้",
    );
    expect(await all()).toMatchObject([{ category: "บันเทิง" }]);
  });
  it("ห้ารายการที่มีคำเตือนครบทุกแบบ ยังไม่เกินที่ Discord รับ", async () => {
    const name = "*".repeat(200);
    const mail = {
      mailId: ID,
      messageId: "900",
      outcome: "watched" as const,
      direction: "out" as const,
      amountSatang: 60_00,
      bank: "ไทยพาณิชย์",
      counterName: name,
      timeGuessed: true,
    };
    await db.insert(bankMails).values(
      Array.from({ length: 5 }, (_, i) => ({
        ...mail,
        mailId: i ? `${ID}.${i + 1}` : ID,
        ownAccount: `${i}${i}${i}${i}`,
        amountSatang: 60_00 + i,
        occurredAt: new Date(`2026-12-30T0${i}:00:00Z`),
      })),
    );
    for (let i = 0; i < 5; i++)
      await saveManual(db, `c${i}`, {
        type: "expense",
        category: "อาหาร",
        amountSatang: 60_00 + i,
        occurredAt: new Date("2026-12-30T01:00:00Z"),
        note: name,
      });
    const body = await shown(setup());
    expect(body.embeds).toHaveLength(5);
    expect(buttonIds(body)).toHaveLength(5);
    expect(body.content.length).toBeLessThanOrEqual(2000);
  });
  it("ลบแล้วกดจากข้อความเก่าที่ยังมีปุ่ม บันทึกใหม่ได้", async () => {
    const s = setup();
    const body = await shown(s);
    await s.onInteraction(pressOn(body, buttonIds(body)[0]!));
    await deleteTransaction(db, (await all())[0]!.id);
    await s.onInteraction(pressOn(body, buttonIds(body)[0]!));
    expect(await all()).toHaveLength(1);
  });
});

describe("อ่านไม่ออก", () => {
  const WRONG = { ...mails.scbOut.answer, amount: "61.00" };
  it("บอกเหตุผลและมีปุ่มลองใหม่ กดแล้วอ่านใหม่ได้", async () => {
    let answer: MailData = WRONG;
    const s = setup({ read: async () => answer });
    const message = fromScript();
    await s.processMessage(message);
    expect(sent(message).content).toContain("ไม่พบยอดที่ AI ตอบในอีเมล");
    expect(buttonIds(sent(message))).toEqual([`retry:900:f-${ID}`]);
    expect(await rows()).toMatchObject([{ outcome: "unreadable" }]);

    answer = mails.scbOut.answer;
    s.original.value = message;
    const button: any = {
      user: { id: OWNER },
      customId: `retry:900:f-${ID}`,
      isRepliable: () => true,
      isChatInputCommand: () => false,
      isButton: () => true,
      isModalSubmit: () => false,
      message: { delete: vi.fn(async () => {}), edit: vi.fn(async () => {}) },
      update: vi.fn(async () => {}),
      followUp: vi.fn(async () => {}),
    };
    await s.onInteraction(button);
    expect(embed(sent(message, 1)).title).toBe("รายจ่าย -60.00 บาท");
    expect(button.message.delete).toHaveBeenCalled();
    expect(await rows()).toMatchObject([{ outcome: "watched" }]);
  });
  it.each([
    ["ไม่ได้ใส่", null],
    ["ใส่เลขผิดตัว", "999"],
  ])(
    "บอทที่%s MAIL_WEBHOOK_ID ได้รับการกดปุ่ม บอกสาเหตุและคงปุ่มไว้",
    async (_, hook) => {
      const s = setup({ hook });
      const message = fromScript();
      s.original.value = message;
      const button: any = {
        user: { id: OWNER },
        customId: `retry:900:f-${ID}`,
        isRepliable: () => true,
        isChatInputCommand: () => false,
        isButton: () => true,
        isModalSubmit: () => false,
        message: { delete: vi.fn(async () => {}), edit: vi.fn(async () => {}) },
        update: vi.fn(async () => {}),
        followUp: vi.fn(async () => {}),
      };
      await s.onInteraction(button);
      const [body] = button.message.edit.mock.calls.at(-1);
      expect(body.content).toContain("MAIL_WEBHOOK_ID");
      expect(body.content).not.toContain("รูป");
      expect(body).not.toHaveProperty("components");
      expect(button.message.delete).not.toHaveBeenCalled();
      expect(s.readMail).not.toHaveBeenCalled();
      expect(await rows()).toEqual([]);
    },
  );
  it.each<[string, Parameters<typeof setup>[0], object?]>([
    ["หัวไม่ครบ", { content: "สวัสดี" }],
    [
      "ไม่มีข้อความในอีเมล",
      {
        content: fileOf({ ...mails.scbOut.mail, text: " \n" }),
        read: async () => mails.advert.answer,
      },
    ],
    [
      "id ในไฟล์ไม่ตรงกับชื่อไฟล์",
      { content: fileOf(mails.scbOut.mail, "b2") },
    ],
    ["ไฟล์ใหญ่ผิดปกติ", {}, { size: 5_000_000 }],
    [
      "AI ตอบไม่เป็นรูปแบบ",
      {
        read: async () => Promise.reject(new Error("AI ตอบกลับมาไม่ใช่ JSON")),
      },
    ],
  ])("%s", async (_, over, extra = {}) => {
    const { processMessage, onWaiting } = setup(over);
    const message = fromScript([file(ID, extra)]);
    await processMessage(message);
    expect(sent(message).content).toContain("อ่านอีเมลฉบับนี้ไม่ออก");
    expect(buttonIds(sent(message))).toHaveLength(1);
    expect(await rows()).toMatchObject([{ mailId: ID, outcome: "unreadable" }]);
    expect(onWaiting).not.toHaveBeenCalled();
  });
});

describe("ส่งซ้ำและล่มกลางทาง", () => {
  it("สคริปต์ส่งฉบับเดิมซ้ำเป็นข้อความใหม่ ไม่อ่านและไม่ตอบอีก", async () => {
    const { processMessage, readMail } = setup();
    await processMessage(fromScript());
    const again = fromScript(undefined, { id: "901" });
    await processMessage(again);
    expect(readMail).toHaveBeenCalledTimes(1);
    expect(again.reply).not.toHaveBeenCalled();
    expect(await rows()).toMatchObject([{ messageId: "900" }]);
  });
  it("บันทึกแล้วแต่ตอบไม่สำเร็จ รอบถัดไปตอบจากที่จำไว้โดยไม่ถาม AI อีก", async () => {
    const { processMessage, readMail } = setup();
    const message = fromScript();
    message.reply.mockRejectedValueOnce(new Error("เน็ตหลุด"));
    await expect(processMessage(message)).rejects.toThrow("เน็ตหลุด");
    await processMessage(message);
    expect(readMail).toHaveBeenCalledTimes(1);
    expect(embed(sent(message, 1)).title).toBe("รายจ่าย -60.00 บาท");
    // ฐานข้อมูลไม่เก็บหมวดที่ AI เลือก จึงแสดงหมวดที่จะได้จริงถ้ากดบันทึก
    expect(textOf(sent(message, 1))).toContain("หมวดหมู่ อื่นๆ");
    expect(buttonIds(sent(message, 1))).toEqual([`mail:${ID}`]);
  });
  it("โควตาหมด จำไว้ว่ารออ่าน บอกครั้งเดียว และไม่หยุดห้อง", async () => {
    const { processMessage, onWaiting } = setup({ read: quota });
    const message = fromScript();
    await processMessage(message);
    await processMessage(message);
    expect(message.reply).toHaveBeenCalledTimes(1);
    expect(sent(message).content).toContain("โควตา");
    expect(sent(message).content).toContain("จะลองใหม่เอง");
    expect(onWaiting).toHaveBeenCalledTimes(2);
    expect(await rows()).toMatchObject([{ outcome: "waiting" }]);
  });
  it("โหลดไฟล์จาก Discord ไม่ได้ก็รออ่านเหมือนกัน", async () => {
    const { processMessage } = setup({
      download: async () => new Response("", { status: 500 }),
    });
    const message = fromScript();
    await processMessage(message);
    expect(sent(message).content).toContain("จาก Discord ไม่สำเร็จ");
    expect(await rows()).toMatchObject([{ outcome: "waiting" }]);
  });
  it("กดลองใหม่ระหว่างที่โควตายังหมด ต้องได้ปุ่มกลับมา", async () => {
    const { processMessage } = setup({ read: quota });
    const message = fromScript();
    await processMessage(message);
    await processMessage(message, { attachmentId: `f-${ID}` });
    expect(buttonIds(sent(message, 1))).toEqual([`retry:900:f-${ID}`]);
  });
  it("กดลองใหม่หลังบอทอ่านเองได้แล้ว บอกผลเดิม", async () => {
    const { processMessage, readMail } = setup();
    const message = fromScript();
    await processMessage(message);
    await processMessage(message, { attachmentId: `f-${ID}` });
    expect(readMail).toHaveBeenCalledTimes(1);
    expect(embed(sent(message, 1)).title).toBe("รายจ่าย -60.00 บาท");
  });
});

describe("AI ตอบไม่ได้ชั่วคราว", () => {
  it("ฉบับที่ตามมาเข้าคิวรอโดยไม่ถาม AI และบอกเจ้าของทุกฉบับ", async () => {
    const s = setup({ read: quota, download: downloadById });
    const messages = Array.from({ length: 20 }, (_, n) => mailNo(`b${n}`));
    for (const message of messages) await s.processMessage(message);
    expect(s.readMail).toHaveBeenCalledTimes(1);
    for (const message of messages) {
      expect(message.reply).toHaveBeenCalledTimes(1);
      expect(sent(message).content).toContain("จะลองใหม่เอง");
      expect(sent(message).content).toContain("โควตา");
    }
    const outcomes = (await rows()).map((r) => r.outcome);
    expect(outcomes).toEqual(Array(20).fill("waiting"));
  });
  it("พ้นหนึ่งนาที ฉบับใหม่ได้ลองถาม AI อีกครั้ง", async () => {
    vi.useFakeTimers({
      now: new Date("2026-12-30T09:00:00+07:00"),
      toFake: ["Date"],
    });
    const s = setup({ read: quota, download: downloadById });
    await s.processMessage(mailNo("c1"));
    vi.setSystemTime(new Date("2026-12-30T09:00:59+07:00"));
    await s.processMessage(mailNo("c2"));
    expect(s.readMail).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date("2026-12-30T09:01:00+07:00"));
    await s.processMessage(mailNo("c3"));
    expect(s.readMail).toHaveBeenCalledTimes(2);
  });
  it("ฉบับที่ค้างอ่านได้แล้ว ฉบับใหม่อ่านทันทีโดยไม่ต้องรอครบนาที", async () => {
    let ok = false;
    const s = setup({
      read: async () => (ok ? mails.scbOut.answer : quota()),
      download: downloadById,
    });
    s.original.value = mailNo("d1");
    await s.processMessage(s.original.value);
    ok = true;
    await s.readWaitingMails();
    const next = mailNo("d2");
    await s.processMessage(next);
    expect(embed(sent(next)).title).toBe("รายจ่าย -60.00 บาท");
  });
  it("โหลดไฟล์ไม่ได้ฉบับเดียว ไม่ทำให้ฉบับอื่นต้องรอ", async () => {
    const s = setup({
      download: async (url) =>
        url.endsWith("e1")
          ? new Response("", { status: 404 })
          : downloadById(url),
    });
    await s.processMessage(mailNo("e1"));
    const next = mailNo("e2");
    await s.processMessage(next);
    expect(embed(sent(next)).title).toBe("รายจ่าย -60.00 บาท");
  });
});

describe("อ่านฉบับที่ค้าง", () => {
  it("โควตากลับมาแล้วอ่านให้เองและตอบใต้อีเมลเดิม", async () => {
    let ok = false;
    const s = setup({
      read: async () => (ok ? mails.scbOut.answer : quota()),
    });
    const message = fromScript();
    await s.processMessage(message);
    const waitingSince = (await rows())[0]!.processedAt;
    s.original.value = message;
    await expect(s.readWaitingMails()).rejects.toThrow("1 ฉบับ");
    expect(message.reply).toHaveBeenCalledTimes(1);
    expect((await rows())[0]!.processedAt).toEqual(waitingSince);

    ok = true;
    await s.readWaitingMails();
    // ลิงก์ไฟล์ของ Discord หมดอายุ จึงต้องถามใหม่ ไม่ใช้ข้อความที่จำไว้
    expect(s.channel.messages.fetch).toHaveBeenLastCalledWith({
      message: "900",
      force: true,
    });
    expect(message.reply).toHaveBeenCalledTimes(2);
    expect(embed(sent(message, 1)).title).toBe("รายจ่าย -60.00 บาท");
    expect(await rows()).toMatchObject([{ outcome: "watched" }]);
  });
  it("โควตายังหมด ไม่ถาม AI ต่อจนครบทุกฉบับ", async () => {
    const s = setup({
      read: quota,
      download: downloadById,
    });
    for (const id of ["a1", "a2", "a3"])
      await db
        .insert(bankMails)
        .values({ mailId: id, messageId: id, outcome: "waiting" });
    s.channel.messages.fetch.mockImplementation(async ({ message: id }) =>
      mailNo(id),
    );
    await expect(s.readWaitingMails()).rejects.toThrow("3 ฉบับ");
    expect(s.readMail).toHaveBeenCalledTimes(1);
  });
  it("อ่านได้แล้วแต่ตอบไม่สำเร็จ ยังรอต่อ และรอบถัดไปตอบ", async () => {
    let ok = false;
    const s = setup({
      read: async () => (ok ? mails.scbOut.answer : quota()),
    });
    const message = fromScript();
    await s.processMessage(message);
    s.original.value = message;
    ok = true;
    message.reply.mockRejectedValueOnce(new Error("เน็ตหลุด"));
    await expect(s.readWaitingMails()).rejects.toThrow("เน็ตหลุด");
    expect(await rows()).toMatchObject([{ outcome: "waiting" }]);

    await s.readWaitingMails();
    expect(embed(sent(message, 2)).title).toBe("รายจ่าย -60.00 บาท");
    expect(await rows()).toMatchObject([{ outcome: "watched" }]);
  });
  it("สั่งปิดบอทระหว่างไล่อ่าน จบฉบับที่อ่านอยู่แล้วไม่เริ่มฉบับถัดไป", async () => {
    let stopping = false;
    const s = setup({
      read: async () => {
        stopping = true;
        return mails.scbOut.answer;
      },
      download: downloadById,
      isStopping: () => stopping,
    });
    for (const id of ["a1", "a2", "a3"])
      await db
        .insert(bankMails)
        .values({ mailId: id, messageId: id, outcome: "waiting" });
    s.channel.messages.fetch.mockImplementation(async ({ message: id }) =>
      mailNo(id),
    );
    await s.readWaitingMails();
    expect(s.readMail).toHaveBeenCalledTimes(1);
    const outcomes = (await rows()).map((r) => r.outcome).sort();
    expect(outcomes).toEqual(["waiting", "waiting", "watched"]);
  });
  it("ข้อความถูกลบไปแล้ว เลิกรอ และไม่ขวางฉบับอื่น", async () => {
    const s = setup();
    await db
      .insert(bankMails)
      .values({ mailId: ID, messageId: "900", outcome: "waiting" });
    await s.readWaitingMails();
    expect(s.readMail).not.toHaveBeenCalled();
    expect(await rows()).toMatchObject([{ outcome: "unreadable" }]);
  });
  it("ถาม Discord ไม่ได้ ยังรอต่อ", async () => {
    const s = setup();
    await db
      .insert(bankMails)
      .values({ mailId: ID, messageId: "900", outcome: "waiting" });
    s.channel.messages.fetch.mockRejectedValueOnce(new Error("เน็ตหลุด"));
    await expect(s.readWaitingMails()).rejects.toThrow("เน็ตหลุด");
    expect(await rows()).toMatchObject([{ outcome: "waiting" }]);
  });
});

describe("จำว่าได้ยินจากสคริปต์ล่าสุดเมื่อไร", () => {
  const at = (iso: string) => ({ createdAt: new Date(iso) });
  it.each(["heartbeat", "skipped-otp", "unverified"])(
    "ข้อความ %s นับว่ายังทำงาน และบอทไม่ตอบ",
    async (word) => {
      const { processMessage, readMail } = setup();
      const message = fromScript([], { content: `${word} ข้อความจากสคริปต์` });
      await processMessage(message);
      expect(await getState(db, "last_mail_seen")).toBe(
        "2026-12-30T02:10:00.000Z",
      );
      expect(message.reply).not.toHaveBeenCalled();
      expect(readMail).not.toHaveBeenCalled();
    },
  );
  it("อ่านฉบับเก่าใหม่ไม่ทำให้เวลาย้อนกลับ", async () => {
    const { processMessage } = setup();
    await processMessage(
      fromScript([], { content: "heartbeat", ...at("2026-12-31T00:00:00Z") }),
    );
    await processMessage(fromScript(undefined, at("2026-12-30T00:00:00Z")));
    expect(await getState(db, "last_mail_seen")).toBe(
      "2026-12-31T00:00:00.000Z",
    );
  });
  it("ข้อความอื่นจาก webhook ไม่นับ", async () => {
    const { processMessage } = setup();
    await processMessage(fromScript([], { content: "สวัสดี" }));
    expect(await getState(db, "last_mail_seen")).toBeNull();
  });
});
