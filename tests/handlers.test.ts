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
  it("ข้ามไฟล์ที่ไม่ใช่รูปและรูปที่ไม่ใช่สลิปแบบเงียบๆ", async () => {
    const { processMessage } = setup({
      read: async () => slip({ is_slip: false }),
    });
    const m = message([
      image("a"),
      image("b", { contentType: "application/pdf", name: "b.pdf" }),
    ]);
    await processMessage(m);
    expect(m.reply).not.toHaveBeenCalled();
  });
});

describe("ระบบภายนอกล่ม", () => {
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
      expect.objectContaining({ content: expect.stringContaining("ไม่สำเร็จ") }),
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
