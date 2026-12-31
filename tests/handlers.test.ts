import { sql } from "drizzle-orm";
import { DiscordAPIError, MessageFlags } from "discord.js";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHandlers } from "../bot/handlers";
import { SerialQueue } from "../bot/queue";
import type { Db } from "../lib/db/client";
import type { SlipData } from "../lib/slips/read";
import { listTransactions } from "../lib/transactions";
import { clearDb, slip, testDb } from "./helpers";

const OWNER = "111";
const ROOM = "222";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const discordError = (status: number, code = 0) =>
  new DiscordAPIError(
    { code, message: "x" },
    code,
    status,
    "POST",
    "https://discord.test",
    {},
  );

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(() => clearDb(db));

function setup(
  over: {
    read?: () => Promise<SlipData>;
    file?: () => Promise<Response>;
    db?: Db;
  } = {},
) {
  const read = vi.fn(over.read ?? (async () => slip()));
  const channel = {
    send: vi.fn(async (_: any) => ({
      url: "https://discord.com/channels/1/2/sent",
    })),
    messages: { fetch: vi.fn(async (_: any): Promise<any> => null) },
  };
  const logError = vi.fn();
  const handlers = createHandlers({
    db: over.db ?? db,
    config: { ownerId: OWNER, channelId: ROOM, ownerNames: ["สมชาย จริงใจ"] },
    queue: new SerialQueue(),
    readSlip: read,
    slipChannel: async () => channel as any,
    logError,
    fetch: (over.file ?? (async () => new Response(PNG))) as typeof fetch,
  });
  return { ...handlers, read, channel, logError };
}

const image = (id: string, extra = {}) => ({
  id,
  name: `${id}.png`,
  size: 10,
  url: `https://cdn.test/${id}`,
  contentType: "image/png",
  ...extra,
});
function message(attachments: any[], over = {}): any {
  return {
    id: "900",
    author: { id: OWNER },
    channelId: ROOM,
    content: "",
    createdAt: new Date("2026-12-30T08:00:00Z"),
    url: "https://discord.com/channels/1/2/900",
    attachments: new Map(attachments.map((a) => [a.id, a])),
    reply: vi.fn(async (_: any) => ({})),
    ...over,
  };
}
function interaction(kind: "slip" | "button" | "modal", over: any = {}): any {
  const i: any = {
    user: { id: OWNER },
    channelId: ROOM,
    commandName: "slip",
    createdAt: new Date("2026-12-30T08:00:00Z"),
    deferred: false,
    replied: false,
    isRepliable: () => true,
    isChatInputCommand: () => kind === "slip",
    isButton: () => kind === "button",
    isModalSubmit: () => kind === "modal",
    options: { getAttachment: () => image("s1"), getString: () => null },
    message: { delete: vi.fn(async () => {}), edit: vi.fn(async () => {}) },
    reply: vi.fn(async () => {}),
    followUp: vi.fn(async () => {}),
    update: vi.fn(async () => {}),
    showModal: vi.fn(async () => {}),
    editReply: vi.fn(async () => ({
      url: "https://discord.com/channels/1/2/reply",
    })),
    ...over,
  };
  i.deferReply = i.deferUpdate = vi.fn(async () => {
    i.deferred = true;
  });
  return i;
}
const sent = (m: any, n = 0) => m.reply.mock.calls[n][0];
const buttonIds = (body: any): string[] =>
  body.components.flatMap((r: any) =>
    r.toJSON().components.map((c: any) => c.custom_id),
  );

describe("สิทธิ์", () => {
  it("ไม่อ่านรูปของคนอื่นหรือห้องอื่น", async () => {
    const { processMessage, read } = setup();
    await processMessage(message([image("a")], { author: { id: "999" } }));
    await processMessage(message([image("a")], { channelId: "333" }));
    expect(read).not.toHaveBeenCalled();
  });
  it("คนอื่นกดปุ่มลบ แก้ไข หรือใช้ /slip ไม่ได้", async () => {
    const { processMessage, onInteraction, read } = setup();
    await processMessage(message([image("a")]));
    const [tx] = await listTransactions(db, {});
    for (const i of [
      interaction("button", {
        user: { id: "999" },
        customId: `delete-yes:${tx!.id}`,
      }),
      interaction("modal", { user: { id: "999" }, customId: `save:${tx!.id}` }),
      interaction("slip", { user: { id: "999" } }),
    ]) {
      await onInteraction(i);
      expect(i.reply).toHaveBeenCalledWith(
        expect.objectContaining({ flags: MessageFlags.Ephemeral }),
      );
    }
    expect(await listTransactions(db, {})).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(1);
  });
  it("/slip นอกห้องที่กำหนดไม่ทำงาน", async () => {
    const { onInteraction, read } = setup();
    await onInteraction(interaction("slip", { channelId: "333" }));
    expect(read).not.toHaveBeenCalled();
  });
});

describe("รูปแปลกๆ", () => {
  it("อ่านรูปในข้อความที่ส่งต่อมา", async () => {
    const { processMessage } = setup();
    const m = message([], {
      messageSnapshots: new Map([
        ["1", { attachments: new Map([["a", image("a")]]) }],
      ]),
    });
    m.messageSnapshots.map = (f: any) =>
      [...m.messageSnapshots.values()].map(f);
    await processMessage(m);
    expect(await listTransactions(db, {})).toHaveLength(1);
  });
  it("ไฟล์ปลอมนามสกุลหรือใหญ่เกิน บอกเหตุผลและไม่มีปุ่มลองใหม่", async () => {
    const { processMessage, read } = setup({
      file: async () => new Response("<html>"),
    });
    const m = message([image("a"), image("b", { size: 50_000_000 })]);
    await processMessage(m);
    expect(sent(m, 0)).toMatchObject({
      content: expect.stringContaining("JPG"),
      components: [],
    });
    expect(sent(m, 1)).toMatchObject({
      content: expect.stringContaining("7 MB"),
      components: [],
    });
    expect(read).not.toHaveBeenCalled();
  });
  it("ข้ามไฟล์ที่ไม่ใช่รูปแบบเงียบๆ", async () => {
    const { processMessage, read } = setup();
    const m = message([
      image("b", { contentType: "application/pdf", name: "b.pdf" }),
    ]);
    await processMessage(m);
    expect(m.reply).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });
  it("รูปที่ AI มองว่าไม่ใช่สลิป บอกให้รู้ และกดอ่านใหม่จนบันทึกได้", async () => {
    let isSlip = false;
    const { processMessage, onInteraction, channel, read } = setup({
      read: async () => slip({ is_slip: isSlip }),
    });
    const m = message([image("a")]);
    channel.messages.fetch.mockResolvedValue(m);
    await processMessage(m);
    expect(sent(m, 0).content).toContain("ไม่ได้บันทึก");
    expect(buttonIds(sent(m, 0))).toEqual(["retry:900:a"]);

    const retry = () =>
      onInteraction(interaction("button", { customId: "retry:900:a" }));
    await retry();
    expect(sent(m, 1).content).toContain("ไม่ได้บันทึก");
    isSlip = true;
    await retry();
    expect(sent(m, 2).embeds).toHaveLength(1);
    expect(await listTransactions(db, {})).toHaveLength(1);
    await retry();
    expect(sent(m, 3).content).toContain("บันทึกรูปนี้ไว้แล้ว");
    expect(read).toHaveBeenCalledTimes(3);
    expect(await listTransactions(db, {})).toHaveLength(1);
  });
  it("ไม่ใช่สลิปแต่ตอบไม่ได้เพราะเน็ตหลุด รอบถัดไปบอกให้โดยไม่เรียก AI ซ้ำ", async () => {
    const { processMessage, read } = setup({
      read: async () => slip({ is_slip: false }),
    });
    const m = message([image("a")]);
    m.reply.mockRejectedValueOnce(new Error("ECONNRESET"));
    await expect(processMessage(m)).rejects.toThrow("ECONNRESET");
    await processMessage(m);
    expect(sent(m, 1).content).toContain("ไม่ได้บันทึก");
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe("ระบบภายนอกล่ม", () => {
  it.each([
    ["ช้าเกินไป", new DOMException("aborted", "TimeoutError")],
    ["เน็ตหลุด", new TypeError("fetch failed")],
    ["ลิงก์หมดอายุ", new Response("", { status: 404 })],
  ])("โหลดรูปจาก Discord ไม่ได้ (%s) ไม่โทษ Gemini", async (_, result) => {
    const { processMessage, read, logError } = setup({
      file: async () => {
        if (result instanceof Response) return result;
        throw result;
      },
    });
    const m = message([image("a")]);
    await processMessage(m);
    expect(sent(m).content).toContain("โหลดรูปจาก Discord ไม่สำเร็จ");
    expect(sent(m).content).not.toContain("Gemini");
    expect(buttonIds(sent(m))).toEqual(["retry:900:a"]);
    expect(logError).toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });
  it("กดลองใหม่แต่รูปไม่อยู่ในข้อความแล้ว บอกให้ส่งใหม่ ไม่หายไปเงียบๆ", async () => {
    const { onInteraction, channel, read } = setup();
    channel.messages.fetch.mockResolvedValue(message([]));
    const retry = interaction("button", { customId: "retry:900:a" });
    await onInteraction(retry);
    expect(retry.message.delete).not.toHaveBeenCalled();
    expect(retry.message.edit).toHaveBeenCalledWith({
      content: expect.stringContaining("ส่งรูปมาใหม่"),
      components: [],
    });
    expect(read).not.toHaveBeenCalled();
  });
  it("รูปหนึ่งพลาดไม่กระทบรูปอื่น และลองใหม่เฉพาะรูปที่พลาด", async () => {
    let calls = 0;
    const { processMessage, onInteraction, channel, read } = setup({
      read: async () => {
        if (++calls === 1) throw new Error("AI ล่ม");
        return slip({ reference: `REF${calls}`, amount: `${calls}` });
      },
    });
    const m = message([image("a"), image("b")]);
    await processMessage(m);
    expect(buttonIds(sent(m, 0))).toEqual(["retry:900:a"]);
    expect(await listTransactions(db, {})).toHaveLength(1);

    channel.messages.fetch.mockResolvedValue(m);
    const retry = interaction("button", { customId: "retry:900:a" });
    await onInteraction(retry);
    expect(await listTransactions(db, {})).toHaveLength(2);
    expect(read).toHaveBeenCalledTimes(3);
    expect(m.reply).toHaveBeenCalledTimes(3);
    expect(retry.message.delete).toHaveBeenCalled();
  });
  it("บันทึกแล้วแต่ตอบไม่ได้เพราะเน็ตหลุด รอบถัดไปตอบให้โดยไม่บันทึกซ้ำ", async () => {
    const { processMessage, read } = setup();
    const m = message([image("a")]);
    m.reply.mockRejectedValueOnce(new Error("ECONNRESET"));
    await expect(processMessage(m)).rejects.toThrow("ECONNRESET");
    await processMessage(m);
    expect(read).toHaveBeenCalledTimes(1);
    expect(await listTransactions(db, {})).toHaveLength(1);
    expect(sent(m, 1).embeds).toHaveLength(1);
    expect(sent(m, 1).failIfNotExists).toBe(false);
  });
  it("Discord ไม่รับรูปแบบข้อความ ไม่ทำให้คิวติดตลอดไป", async () => {
    const { processMessage, logError } = setup();
    const m = message([image("a")]);
    m.reply.mockRejectedValue(discordError(400, 50035));
    await processMessage(m);
    expect(logError).toHaveBeenCalled();
  });
  it("ไม่มีสิทธิ์ส่งข้อความ โยนต่อเพื่อกลับมาทำใหม่", async () => {
    const { processMessage } = setup();
    const m = message([image("a")]);
    m.reply.mockRejectedValue(discordError(403, 50013));
    await expect(processMessage(m)).rejects.toThrow();
  });
  it("/slip หมดอายุแล้ว ส่งเป็นข้อความธรรมดาและยังมีลิงก์สลิป", async () => {
    const { onInteraction, channel } = setup();
    await onInteraction(
      interaction("slip", {
        editReply: vi.fn().mockRejectedValue(discordError(404, 10015)),
      }),
    );
    expect(channel.send).toHaveBeenCalledTimes(1);
    expect((await listTransactions(db, {}))[0]?.messageUrl).toBe(
      "https://discord.com/channels/1/2/sent",
    );
  });
  it("/slip บันทึกแล้วแต่ใส่ลิงก์สลิปไม่ได้ ไม่บอกว่ารายการพลาด", async () => {
    const noUpdate = new Proxy(db, {
      get(target, key) {
        if (key === "update")
          return () => {
            throw new Error("DB ล่ม");
          };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const { onInteraction, logError } = setup({ db: noUpdate });
    const i = interaction("slip");
    await onInteraction(i);
    expect(i.editReply).toHaveBeenCalledTimes(1);
    expect(i.followUp).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledTimes(1);
    expect(await listTransactions(db, {})).toHaveLength(1);
  });
  it("/slip บันทึกแล้วแต่ตอบไม่ได้เลย ไม่บอกว่าไม่สำเร็จ เพราะจะทำให้ส่งซ้ำ", async () => {
    const { onInteraction, channel, logError } = setup();
    channel.send.mockRejectedValue(discordError(500));
    const i = interaction("slip", {
      editReply: vi.fn().mockRejectedValue(discordError(500)),
    });
    await onInteraction(i);
    expect(await listTransactions(db, {})).toHaveLength(1);
    expect(i.followUp).not.toHaveBeenCalled();
    // ตอบคำสั่งไม่ได้หนึ่งครั้ง และส่งลงห้องแทนก็ไม่ได้อีกหนึ่งครั้ง
    expect(logError).toHaveBeenCalledTimes(2);
  });
  it("/slip อ่านไม่ได้และตอบไม่ได้ ยังพยายามบอกว่าไม่สำเร็จ", async () => {
    const { onInteraction, channel } = setup({
      read: async () => Promise.reject(new Error("อ่านไม่ได้")),
    });
    channel.send.mockRejectedValue(discordError(500));
    const i = interaction("slip", {
      editReply: vi.fn().mockRejectedValue(discordError(500)),
    });
    await onInteraction(i);
    expect(i.followUp).toHaveBeenCalledTimes(1);
  });
  it("พลาดโดยไม่รู้สาเหตุ บอกให้ดู log ซึ่งมีทั้งบนคอมและบน Railway", async () => {
    const { processMessage } = setup({
      read: async () => Promise.reject(new Error("พังแบบไม่คาดคิด")),
    });
    const m = message([image("a")]);
    await processMessage(m);
    expect(sent(m).content).toContain("ดูสาเหตุได้ใน log ของบอท");
  });
  it("ฐานข้อมูลล่มตอนกดปุ่ม บอกเจ้าของแทนที่จะเงียบ", async () => {
    const down = new Proxy(
      {},
      {
        get: () => () => {
          throw new Error("DB ล่ม");
        },
      },
    ) as Db;
    const { onInteraction } = setup({ db: down });
    const id = "3f2b8c1e-1111-4222-8333-444455556666";
    const edit = interaction("button", { customId: `edit:${id}` });
    await onInteraction(edit);
    expect(edit.reply).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining("ไม่สำเร็จ"),
      }),
    );
    const del = interaction("button", { customId: `delete-yes:${id}` });
    await onInteraction(del);
    expect(del.followUp).toHaveBeenCalled();
  });
});

describe("กดพร้อมกัน", () => {
  it("กดลองใหม่รัวๆ อ่านแค่ครั้งเดียว", async () => {
    const { onInteraction, channel, read } = setup();
    const m = message([image("a")]);
    channel.messages.fetch.mockResolvedValue(m);
    await Promise.all(
      [1, 2, 3].map(() =>
        onInteraction(interaction("button", { customId: "retry:900:a" })),
      ),
    );
    expect(read).toHaveBeenCalledTimes(1);
    expect(m.reply).toHaveBeenCalledTimes(1);
  });
  it("ข้อความที่มีรูปถูกลบไปแล้ว บอกให้ส่งใหม่", async () => {
    const { onInteraction, channel } = setup();
    channel.messages.fetch.mockRejectedValue(discordError(404, 10008));
    const i = interaction("button", { customId: "retry:900:a" });
    await onInteraction(i);
    expect(i.message.edit).toHaveBeenCalledWith({
      content: expect.stringContaining("ถูกลบ"),
      components: [],
    });
  });
  it("บันทึกการแก้ไขหลังรายการถูกลบ ไม่สร้างรายการกลับมา", async () => {
    const { processMessage, onInteraction } = setup();
    await processMessage(message([image("a")]));
    const [tx] = await listTransactions(db, {});
    const values: Record<string, string> = {
      type: "expense",
      category: "อาหาร",
      amount: "20",
      date: "30/12/2569 14:05",
      note: "",
    };
    const save = interaction("modal", {
      customId: `save:${tx!.id}`,
      fields: {
        getStringSelectValues: (k: string) => [values[k]],
        getTextInputValue: (k: string) => values[k],
      },
    });
    await Promise.all([
      onInteraction(
        interaction("button", { customId: `delete-yes:${tx!.id}` }),
      ),
      onInteraction(save),
    ]);
    expect(await listTransactions(db, {})).toHaveLength(0);
  });
});

describe("ปุ่มและหน้าต่างแก้ไข", () => {
  const values = {
    type: "income",
    category: "เดินทาง",
    amount: "20.50",
    date: "29/12/2569 10:00",
    note: " แท็กซี่ ",
  };
  const save = (id: string, over: Partial<typeof values> = {}) => {
    const v: Record<string, string> = { ...values, ...over };
    return interaction("modal", {
      customId: `save:${id}`,
      fields: {
        getStringSelectValues: (k: string) => [v[k]],
        getTextInputValue: (k: string) => v[k],
      },
    });
  };
  const click = (customId: string) => interaction("button", { customId });
  async function pending() {
    const s = setup({
      read: async () => slip({ sender: { name: null, bank: null } }),
    });
    await s.processMessage(message([image("a")]));
    const [tx] = await listTransactions(db, {});
    expect(tx!.type).toBe("pending");
    return { ...s, id: tx!.id };
  }
  const only = async () => (await listTransactions(db, {}))[0];

  it("เลือกประเภทแล้วบันทึกและเอาปุ่มเลือกออก", async () => {
    const { onInteraction, id } = await pending();
    const i = click(`type-expense:${id}`);
    await onInteraction(i);
    expect((await only())?.type).toBe("expense");
    expect(buttonIds(i.editReply.mock.calls[0][0])).toEqual([
      `edit:${id}`,
      `delete:${id}`,
    ]);
  });
  it("ลบต้องยืนยัน และเปลี่ยนใจได้", async () => {
    const { onInteraction, id } = await pending();
    const ask = click(`delete:${id}`);
    await onInteraction(ask);
    expect(buttonIds(ask.editReply.mock.calls[0][0])).toEqual([
      `delete-yes:${id}`,
      `delete-no:${id}`,
    ]);
    const no = click(`delete-no:${id}`);
    await onInteraction(no);
    expect(no.editReply.mock.calls[0][0].embeds).toHaveLength(1);
    expect(await only()).toBeDefined();
    const yes = click(`delete-yes:${id}`);
    await onInteraction(yes);
    expect(yes.editReply.mock.calls[0][0].content).toContain("ลบรายการแล้ว");
    expect(await only()).toBeUndefined();
    const late = click(`edit:${id}`);
    await onInteraction(late);
    expect(late.update.mock.calls[0][0].content).toContain("ถูกลบไปแล้ว");
  });
  it("เปิดหน้าต่างแก้ไขและบันทึกครบทุกช่อง", async () => {
    const { onInteraction, id } = await pending();
    const edit = click(`edit:${id}`);
    await onInteraction(edit);
    expect(edit.showModal.mock.calls[0][0].toJSON().custom_id).toBe(
      `save:${id}`,
    );
    await onInteraction(save(id));
    expect(await only()).toMatchObject({
      type: "income",
      category: "เดินทาง",
      amountSatang: 2050,
      occurredAt: new Date("2026-12-29T03:00:00Z"),
      note: "แท็กซี่",
    });
  });
  it("กดว่าโอนให้ตัวเอง จัดเป็นเงินออม", async () => {
    const { onInteraction, id } = await pending();
    await onInteraction(click(`type-transfer:${id}`));
    expect(await only()).toMatchObject({
      type: "transfer",
      category: "เงินออม",
    });
  });
  it.each(["expense", "income"])(
    "เลือกโอนให้ตัวเองแล้วกด %s จากข้อความเก่าของใบเดียวกัน ไม่ค้างในหมวดเงินออม",
    async (type) => {
      const { processMessage, onInteraction, id } = await pending();
      const again = message([image("b")]);
      await processMessage(again);
      expect(buttonIds(sent(again))).toContain(`type-${type}:${id}`);
      await onInteraction(click(`type-transfer:${id}`));
      await onInteraction(click(`type-${type}:${id}`));
      expect(await only()).toMatchObject({ type, category: "อื่นๆ" });
    },
  );
  it("กดสองปุ่มพร้อมกัน ประเภทกับหมวดยังเข้าคู่กัน", async () => {
    const { onInteraction, id } = await pending();
    await Promise.all(
      ["transfer", "expense"].map((type) =>
        onInteraction(click(`type-${type}:${id}`)),
      ),
    );
    const { type, category } = (await only())!;
    expect(category === "เงินออม").toBe(type === "transfer");
  });
  it("เลือกรายจ่ายแล้วหมวดที่อ่านได้จากสลิปยังอยู่", async () => {
    const { onInteraction, id } = await pending();
    const { category } = (await only())!;
    await onInteraction(click(`type-expense:${id}`));
    expect(await only()).toMatchObject({ type: "expense", category });
  });
  it("แก้ประเภทเป็นโอนให้ตัวเองโดยไม่แตะหมวด จัดเป็นเงินออม", async () => {
    const { onInteraction, id } = await pending();
    const { category } = (await only())!;
    await onInteraction(save(id, { type: "transfer", category }));
    expect(await only()).toMatchObject({
      type: "transfer",
      category: "เงินออม",
    });
  });
  it("ปุ่มสลับระหว่างออมกับถอน แก้ได้ทั้งสองทางโดยยอดไม่เปลี่ยน", async () => {
    const { onInteraction, id } = await pending();
    await onInteraction(click(`type-transfer:${id}`));
    const { amountSatang } = (await only())!;
    const i = click(`withdraw:${id}`);
    await onInteraction(i);
    const withdrawn = { type: "transfer", category: "ถอนเงินออม" };
    expect(await only()).toMatchObject({ ...withdrawn, amountSatang });
    expect(buttonIds(i.editReply.mock.calls[0][0])).toEqual([
      `deposit:${id}`,
      `edit:${id}`,
      `delete:${id}`,
    ]);
    await onInteraction(click(`deposit:${id}`));
    expect(await only()).toMatchObject({ category: "เงินออม", amountSatang });
  });
  it("กดปุ่มถอนหลังรายการถูกลบ บอกว่าลบแล้ว", async () => {
    const { onInteraction, id } = await pending();
    await onInteraction(click(`delete-yes:${id}`));
    const i = click(`withdraw:${id}`);
    await onInteraction(i);
    expect(i.editReply.mock.calls[0][0].content).toContain("ถูกลบไปแล้ว");
  });
  it("เลือกหมวดเงินออมในหน้าต่างแก้ไข ไม่ถูกนับเป็นรายจ่าย", async () => {
    const { onInteraction, id } = await pending();
    await onInteraction(save(id, { type: "expense", category: "เงินออม" }));
    expect(await only()).toMatchObject({
      type: "transfer",
      category: "เงินออม",
    });
  });
  it("เลือกหมวดอื่นให้การโอนให้ตัวเองได้ และแก้ซ้ำแล้วไม่ถูกเปลี่ยนกลับ", async () => {
    const { onInteraction, id } = await pending();
    const other = { type: "transfer", category: "อื่นๆ" };
    await onInteraction(save(id, other));
    expect(await only()).toMatchObject(other);
    await onInteraction(save(id, { ...other, amount: "30" }));
    expect(await only()).toMatchObject({ ...other, amountSatang: 3000 });
  });
  it.each([
    [{ type: "x" }, "ประเภท"],
    [{ category: "x" }, "หมวดหมู่"],
    [{ amount: "ฟรี" }, "จำนวนเงิน"],
    [{ date: "31/02/2569 10:00" }, "วันเวลา"],
  ])("กรอก %o ผิด บอกเหตุผลและไม่แก้อะไร", async (over, reason) => {
    const { onInteraction, id } = await pending();
    const before = await only();
    const i = save(id, over);
    await onInteraction(i);
    expect(i.reply.mock.calls[0][0].content).toContain(reason);
    expect(await only()).toEqual(before);
  });
  it("ปุ่มลองใหม่จากบอทรุ่นแรกที่ไม่มี id ของรูปยังใช้ได้", async () => {
    const { onInteraction, channel } = setup();
    channel.messages.fetch.mockResolvedValue(message([image("a")]));
    await onInteraction(click("retry:900"));
    expect(await only()).toBeDefined();
  });
});

const typed =
  (commandName: string) =>
  (options: Record<string, string>, over = {}) =>
    interaction("slip", {
      commandName,
      id: "700",
      options: { getString: (name: string) => options[name] ?? null },
      ...over,
    });
const all = () => listTransactions(db, {});

describe("/income", () => {
  const income = typed("income");

  it("บันทึกรายรับโดยไม่ต้องมีสลิป ใช้เวลาที่ส่งคำสั่ง", async () => {
    const { onInteraction, read } = setup();
    const i = income({ amount: "28,000", note: " เงินเดือนธันวาคม " });
    await onInteraction(i);
    const [tx, ...rest] = await all();
    expect(rest).toEqual([]);
    expect(tx).toMatchObject({
      type: "income",
      category: "เงินเดือนและรายได้",
      amountSatang: 2800000,
      occurredAt: i.createdAt,
      note: "เงินเดือนธันวาคม",
      messageUrl: null,
    });
    expect(buttonIds(i.editReply.mock.calls[0][0])).toEqual([
      `edit:${tx!.id}`,
      `delete:${tx!.id}`,
    ]);
    expect(read).not.toHaveBeenCalled();
  });
  it("เงินที่มีก่อนเริ่มใช้ระบบ ลงต้นวันของรายการแรก ไม่ใช่วันนี้", async () => {
    const { processMessage, onInteraction } = setup({
      read: async () => slip({ day: 5 }),
    });
    await processMessage(message([image("a")]));
    await onInteraction(income({ amount: "5000", kind: "opening" }));
    await onInteraction(
      income({ amount: "9000", kind: "savings" }, { id: "701" }),
    );
    const added = (await all()).filter((tx) => tx.type === "transfer");
    expect(added.map((tx) => [tx.category, tx.amountSatang]).sort()).toEqual([
      ["ยอดยกมา", 500000],
      ["เงินออมยกมา", 900000],
    ]);
    for (const tx of added)
      expect(tx.occurredAt).toEqual(new Date("2026-12-04T17:00:00Z"));
  });
  it("ยังไม่มีรายการเลย เงินที่มีอยู่ลงต้นวันนี้", async () => {
    const { onInteraction } = setup();
    await onInteraction(income({ amount: "5000", kind: "opening" }));
    expect((await all())[0]!.occurredAt).toEqual(
      new Date("2026-12-29T17:00:00Z"),
    );
  });
  it("ชนิดของเงินที่ไม่รู้จัก บอกเหตุผลและไม่บันทึก", async () => {
    const { onInteraction } = setup();
    const i = income({ amount: "100", kind: "toString" });
    await onInteraction(i);
    expect(i.reply.mock.calls[0][0].content).toContain("ชนิด");
    expect(await all()).toEqual([]);
  });
});

describe("/expense", () => {
  const expense = typed("expense");

  it("บันทึกรายจ่ายที่ไม่มีสลิปพร้อมหมวดและโน้ต", async () => {
    const { onInteraction, read } = setup();
    const i = expense({
      amount: "60",
      category: "อาหาร",
      note: " ข้าวมันไก่ ",
    });
    await onInteraction(i);
    const [tx, ...rest] = await all();
    expect(rest).toEqual([]);
    expect(tx).toMatchObject({
      type: "expense",
      category: "อาหาร",
      amountSatang: 6000,
      occurredAt: i.createdAt,
      note: "ข้าวมันไก่",
      messageUrl: null,
    });
    const reply = i.editReply.mock.calls[0][0];
    expect(reply.embeds[0].toJSON().title).toBe("รายจ่าย -60.00 บาท");
    expect(buttonIds(reply)).toEqual([`edit:${tx!.id}`, `delete:${tx!.id}`]);
    expect(read).not.toHaveBeenCalled();
  });
  it("ไม่เลือกหมวด ใช้อื่นๆ", async () => {
    const { onInteraction } = setup();
    await onInteraction(expense({ amount: "60" }));
    expect((await all())[0]).toMatchObject({
      type: "expense",
      category: "อื่นๆ",
    });
  });
  it.each([
    "เงินออม",
    "ถอนเงินออม",
    "ยอดยกมา",
    "เงินเดือนและรายได้",
    "toString",
  ])("หมวด %s ไม่ใช่รายจ่าย บอกเหตุผลและไม่บันทึก", async (category) => {
    const { onInteraction } = setup();
    const i = expense({ amount: "60", category });
    await onInteraction(i);
    expect(i.reply.mock.calls[0][0].content).toContain("หมวดหมู่");
    expect(await all()).toEqual([]);
  });
  it("จ่ายเท่ากันสองครั้งในเวลาเดียวกัน บันทึกทั้งสองรายการ", async () => {
    const { onInteraction } = setup();
    await onInteraction(expense({ amount: "20" }));
    await onInteraction(expense({ amount: "20" }, { id: "701" }));
    expect(await all()).toHaveLength(2);
  });
});

describe("/budget", () => {
  const budget = typed("budget");
  const answer = async (options: Record<string, string>) => {
    const { onInteraction } = setup();
    const i = budget(options);
    await onInteraction(i);
    const [reply] = i.editReply.mock.calls[0] ?? i.reply.mock.calls[0]!;
    const embed = reply.embeds?.[0]?.toJSON();
    return [reply.content, embed?.title, embed?.description]
      .filter(Boolean)
      .join("\n");
  };

  it("ยังไม่ได้รัน db:migrate บอกคำสั่งที่ต้องรัน", async () => {
    const old = await testDb();
    await old.execute(sql`drop table budgets`);
    const { onInteraction } = setup({ db: old });
    const i = budget({ category: "อาหาร", amount: "4000" });
    await onInteraction(i);
    expect(i.followUp.mock.calls[0][0].content).toContain("npm run db:migrate");
  });
  it("ตั้งงบแล้วบอกว่าเดือนนี้ใช้ไปเท่าไร", async () => {
    const { onInteraction } = setup();
    await onInteraction(typed("expense")({ amount: "500", category: "อาหาร" }));
    const text = await answer({ category: "อาหาร", amount: "4,000" });
    expect(text).toContain("ตั้งงบอาหารเดือนละ 4,000.00 บาทแล้ว");
    expect(text).toContain("งบเดือนธันวาคม 2569");
    expect(text).toContain("500.00 จาก 4,000.00 (12%) เหลือ 3,500.00");
  });
  it("ไม่ใส่อะไรเลย แสดงงบทั้งหมด", async () => {
    await answer({ category: "อาหาร", amount: "4000" });
    await answer({ category: "เดินทาง", amount: "๑๐๐๐" });
    const text = await answer({});
    expect(text).toContain("อาหาร 0.00 จาก 4,000.00");
    expect(text).toContain("เดินทาง 0.00 จาก 1,000.00");
  });
  it.each(["0", "0.00", "๐"])("ใส่จำนวนเป็น %s คือยกเลิกงบ", async (amount) => {
    await answer({ category: "อาหาร", amount: "4000" });
    expect(await answer({ category: "อาหาร", amount })).toContain(
      "ยกเลิกงบอาหารแล้ว",
    );
    expect(await answer({})).toContain("ยังไม่ได้ตั้งงบ");
    expect(await answer({ category: "อาหาร", amount })).toContain(
      "ไม่ได้ตั้งงบอาหารไว้",
    );
  });
  it.each([
    [{ category: "อาหาร" }, "amount"],
    [{ amount: "4000" }, "category"],
    [{ category: "อาหาร", amount: "เยอะ" }, "จำนวนเงิน"],
    [{ category: "อาหาร", amount: "-5" }, "จำนวนเงิน"],
    [{ category: "เงินออม", amount: "4000" }, "หมวดหมู่"],
    [{ category: "toString", amount: "4000" }, "หมวดหมู่"],
  ])("กรอก %o ไม่ครบหรือผิด บอกเหตุผลและไม่ตั้งงบ", async (options, reason) => {
    expect(await answer(options as Record<string, string>)).toContain(reason);
    expect(await answer({})).toContain("ยังไม่ได้ตั้งงบ");
  });
  it("คนอื่นหรือห้องอื่นใช้ไม่ได้", async () => {
    const { onInteraction } = setup();
    const set = { category: "อาหาร", amount: "4000" };
    await onInteraction(budget(set, { user: { id: "999" } }));
    await onInteraction(budget(set, { channelId: "333" }));
    expect(await answer({})).toContain("ยังไม่ได้ตั้งงบ");
  });
});

describe.each(["income", "expense"])("พิมพ์เองด้วย /%s", (name) => {
  const command = typed(name);

  it.each([
    ["25/12/2569", "2026-12-24T17:00:00Z"],
    ["25/12/69", "2026-12-24T17:00:00Z"],
    ["๒๕/๑๒/๒๕๖๙ 09:30", "2026-12-25T02:30:00Z"],
  ])("ระบุวันที่ %s ได้", async (date, at) => {
    const { onInteraction } = setup();
    await onInteraction(command({ amount: "100", date }));
    expect((await all())[0]!.occurredAt).toEqual(new Date(at));
  });
  it("ไม่รับวันเวลาหลังตอนที่ส่งคำสั่ง แม้ห่างไม่ถึงวัน", async () => {
    const { onInteraction } = setup();
    // ส่งคำสั่งตอน 30/12/2569 15:00
    for (const date of ["31/12/2569", "30/12/2569 15:01"]) {
      const i = command({ amount: "100", date });
      await onInteraction(i);
      expect(i.reply.mock.calls[0]?.[0].content).toContain("ยังไม่ได้บันทึก");
    }
    expect(await all()).toEqual([]);
  });
  it.each([
    ["30/12/2569", "2026-12-29T17:00:00Z"],
    ["30/12/2569 15:00", "2026-12-30T08:00:00Z"],
  ])("วันนี้ใส่ได้ (%s)", async (date, at) => {
    const { onInteraction } = setup();
    await onInteraction(command({ amount: "100", date }));
    expect((await all())[0]!.occurredAt).toEqual(new Date(at));
  });
  it.each([
    [{ amount: "ฟรี" }, "จำนวนเงิน"],
    [{ amount: "-500" }, "จำนวนเงิน"],
    [{ amount: "0" }, "จำนวนเงิน"],
    [{ amount: "100", date: "31/02/2569" }, "วันที่"],
    [{ amount: "100", date: "01/01/2599" }, "วันที่"],
  ])("กรอก %o ผิด บอกเหตุผลและไม่บันทึก", async (options, reason) => {
    const { onInteraction } = setup();
    const i = command(options);
    await onInteraction(i);
    expect(i.reply.mock.calls[0][0]).toMatchObject({
      content: expect.stringContaining(reason),
      flags: MessageFlags.Ephemeral,
    });
    expect(await all()).toEqual([]);
  });
  it("คนอื่นหรือห้องอื่นใช้ไม่ได้", async () => {
    const { onInteraction } = setup();
    await onInteraction(command({ amount: "100" }, { user: { id: "999" } }));
    const elsewhere = command({ amount: "100" }, { channelId: "333" });
    await onInteraction(elsewhere);
    expect(elsewhere.reply.mock.calls[0][0].content).toContain(ROOM);
    expect(await all()).toEqual([]);
  });
  it("คำสั่งเดิมมาซ้ำ บันทึกครั้งเดียว", async () => {
    const { onInteraction } = setup();
    await Promise.all([
      onInteraction(command({ amount: "100" })),
      onInteraction(command({ amount: "100" })),
    ]);
    expect(await all()).toHaveLength(1);
  });
  it("บันทึกแล้วแต่ตอบไม่ได้ ไม่บอกว่าไม่สำเร็จ เพราะจะทำให้พิมพ์ซ้ำ", async () => {
    const { onInteraction, channel } = setup();
    const failing = () =>
      command(
        { amount: "100" },
        { editReply: vi.fn(async () => Promise.reject(discordError(404))) },
      );
    const first = failing();
    await onInteraction(first);
    expect(channel.send).toHaveBeenCalledTimes(1);
    channel.send.mockRejectedValue(discordError(500));
    const second = failing();
    await onInteraction(second);
    for (const i of [first, second]) {
      expect(i.followUp).not.toHaveBeenCalled();
      expect(i.reply).not.toHaveBeenCalled();
    }
    expect(await all()).toHaveLength(1);
  });
  it("ฐานข้อมูลเงียบ ไม่แน่ว่าบันทึกแล้วหรือยัง จึงให้เช็กก่อนพิมพ์ซ้ำ", async () => {
    const silent = new Proxy(db, {
      get: (target, key) =>
        key === "insert"
          ? () => {
              throw new Error("Failed query", {
                cause: Object.assign(new Error("หมดเวลา"), {
                  code: "QUERY_TIMEOUT",
                }),
              });
            }
          : Reflect.get(target, key),
    });
    const { onInteraction } = setup({ db: silent });
    const i = command({ amount: "100" });
    await onInteraction(i);
    expect(i.followUp.mock.calls[0][0].content).toContain("เช็กบนเว็บ");
  });
  it("บันทึกไม่ได้ บอกว่าไม่สำเร็จ", async () => {
    const broken = new Proxy(db, {
      get: (target, key) =>
        key === "insert"
          ? () => {
              throw new Error("ฐานข้อมูลล่ม");
            }
          : Reflect.get(target, key),
    });
    const { onInteraction } = setup({ db: broken });
    const i = command({ amount: "100" });
    await onInteraction(i);
    expect(i.followUp.mock.calls[0][0].content).toContain("ไม่สำเร็จ");
  });
});
