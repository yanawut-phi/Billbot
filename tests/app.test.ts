import { EventEmitter } from "node:events";
import { Events, PermissionFlagsBits } from "discord.js";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createBot } from "../bot/app";
import type { Db } from "../lib/db/client";
import { bankMails } from "../lib/db/schema";
import { watchMail } from "../lib/mail/store";
import type { SlipData } from "../lib/slips/read";
import { setBudget } from "../lib/budgets";
import { saveRecurring } from "../lib/recurring";
import { listTransactions, saveManual } from "../lib/transactions";
import { clearDb, slip, testDb } from "./helpers";

const OWNER = "100000000000000001";
const GUILD = "100000000000000002";
const ROOM = "100000000000000003";
const SUMMARY = "100000000000000004";
const EVERYONE = "everyone";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

let db: Db;
let room: any[];
let lines: string[];
beforeAll(async () => {
  db = await testDb();
});
beforeEach(async () => {
  await clearDb(db);
  room = [];
  lines = [];
  for (const level of ["log", "warn", "error"] as const)
    vi.spyOn(console, level).mockImplementation(
      (...args) => void lines.push(args.join(" ")),
    );
  // ทุกลิงก์ได้รูปสลิป ยกเว้น data: ซึ่งเป็นไฟล์ในโค้ดของตัววาดกราฟ
  const real = fetch;
  vi.stubGlobal("fetch", async (url: any, init: any) =>
    String(url).startsWith("data:") ? real(url, init) : new Response(PNG),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** ข้อความที่มีสลิปหนึ่งใบ id ต้องมากกว่า id ของห้อง เหมือนข้อความจริงที่เกิดหลังห้อง */
const message = (n: string, over = {}, id = `2000000000000000${n}`): any => ({
  id,
  author: { id: OWNER, bot: false },
  channelId: ROOM,
  content: "",
  createdAt: new Date("2026-12-30T08:00:00Z"),
  url: `https://discord.com/channels/${GUILD}/${ROOM}/${id}`,
  attachments: new Map([
    [
      `a${id}`,
      {
        id: `a${id}`,
        name: "slip.png",
        size: 10,
        url: "https://cdn.test/x",
        contentType: "image/png",
      },
    ],
  ]),
  reply: vi.fn(async () => ({})),
  ...over,
});

function open(
  over: {
    denied?: bigint;
    memberCount?: number;
    publicRoom?: boolean;
    guildId?: string;
    login?: () => Promise<string>;
    read?: () => Promise<SlipData>;
    /** ตั้งห้องสรุปไว้ และสิทธิ์ที่ขาดในห้องนั้น */
    summary?: boolean;
    summaryDenied?: bigint;
    /** ทุกคนในเซิร์ฟเวอร์เห็นห้องสรุป */
    publicSummary?: boolean;
    /** เจ้าของเซิร์ฟเวอร์ ถ้าไม่ใช่เจ้าของบอท */
    serverOwner?: string;
    /** ถามข้อมูลเซิร์ฟเวอร์จาก Discord ไม่ได้ */
    guildDown?: boolean;
  } = {},
) {
  let n = 0;
  const read = vi.fn(
    over.read ?? (async () => slip({ reference: `REF${++n}`, amount: `${n}` })),
  );
  const fetchMessages = vi.fn(
    async ({ after, limit }: { after: string; limit: number }) =>
      new Map(
        room
          .filter((m) => BigInt(m.id) > BigInt(after))
          .slice(0, limit)
          .reverse()
          .map((m) => [m.id, m]),
      ),
  );
  const channel = {
    id: ROOM,
    name: "สลิป",
    guildId: over.guildId ?? GUILD,
    get lastMessageId() {
      return room.at(-1)?.id ?? null;
    },
    isTextBased: () => true,
    isDMBased: () => false,
    permissionsFor: (who: unknown) => ({
      has: (flag: bigint) =>
        who === EVERYONE ? !!over.publicRoom : flag !== over.denied,
    }),
    guild: {
      memberCount: over.memberCount ?? 2,
      ownerId: over.serverOwner ?? OWNER,
      roles: { everyone: EVERYONE },
      fetch: async () => {
        if (over.guildDown) throw new Error("ถาม Discord ไม่ได้");
        return { approximateMemberCount: over.memberCount ?? 2 };
      },
    },
    messages: { fetch: fetchMessages },
    send: vi.fn(async (_: any) => ({})),
  };
  const summary = {
    id: SUMMARY,
    name: "summary",
    guildId: GUILD,
    isTextBased: () => true,
    isDMBased: () => false,
    permissionsFor: (who: unknown) => ({
      has: (flag: bigint) =>
        who === EVERYONE ? !!over.publicSummary : flag !== over.summaryDenied,
    }),
    guild: channel.guild,
    send: vi.fn(async (_: any) => ({})),
  };
  const client: any = Object.assign(new EventEmitter(), {
    user: { id: "bot" },
    channels: {
      fetch: vi.fn(async (id: string) => (id === SUMMARY ? summary : channel)),
    },
    login: vi.fn(over.login ?? (async () => "token")),
    destroy: vi.fn(async () => {}),
  });
  const setCommands = vi.fn(async (..._: unknown[]) => {});
  const close = vi.fn(async () => {});
  const proc = { exitCode: undefined as any, exit: vi.fn() };
  const bot = createBot({
    client,
    config: {
      token: "token",
      ownerId: OWNER,
      guildId: GUILD,
      channelId: ROOM,
      summaryChannelId: over.summary ? SUMMARY : undefined,
      ownerNames: ["สมชาย จริงใจ"],
    },
    db,
    close,
    readSlip: read,
    proc,
  });
  return {
    ...bot,
    client,
    read,
    close,
    proc,
    setCommands,
    fetchMessages,
    summary: summary.send,
    slipRoom: channel.send,
    /** ต่อ Discord สำเร็จ */
    async ready() {
      await bot.start();
      client.emit(Events.ClientReady, {
        user: { tag: "สมุดสลิป#1" },
        application: { commands: { set: setCommands } },
      });
      await vi.waitFor(() => expect(fetchMessages).toHaveBeenCalled());
    },
    /** มีคนส่งข้อความ และ Discord แจ้งมาที่บอท */
    receive(m: any) {
      room.push(m);
      client.emit(Events.MessageCreate, m);
    },
  };
}
const saved = async () => (await listTransactions(db, {})).length;

describe("เริ่มบอท", () => {
  it("พร้อมแล้วลงทะเบียน คำสั่งครบ เฉพาะเซิร์ฟเวอร์ที่ตั้งไว้", async () => {
    const bot = open();
    await bot.ready();
    const [commands, guild] = bot.setCommands.mock.calls[0]! as any;
    expect(commands.map((c: any) => c.name)).toEqual([
      "slip",
      "income",
      "expense",
      "budget",
      "recurring",
    ]);
    const category = commands[2]
      .toJSON()
      .options.find((o: any) => o.name === "category");
    const names = category.choices.map((c: any) => c.value);
    expect(names).toContain("อาหาร");
    for (const other of ["เงินออม", "ยอดยกมา", "เงินเดือนและรายได้"])
      expect(names).not.toContain(other);
    for (const command of commands)
      expect(() => command.toJSON()).not.toThrow();
    expect(guild).toBe(GUILD);
    expect(lines.join("\n")).toContain("พร้อมใช้งาน");
    expect(lines.join("\n")).not.toContain("คำเตือน");
    await bot.stop(0);
  });
  it("ขาดสิทธิ์ บอกชื่อสิทธิ์แล้วหยุด", async () => {
    const bot = open({ denied: PermissionFlagsBits.AttachFiles });
    await bot.start();
    bot.client.emit(Events.ClientReady, {});
    await vi.waitFor(() => expect(bot.close).toHaveBeenCalled());
    expect(lines.join("\n")).toContain("ขาดสิทธิ์ในห้อง #สลิป: Attach Files");
    expect(bot.proc.exitCode).toBe(1);
    expect(bot.setCommands).not.toHaveBeenCalled();
    expect(bot.client.listenerCount(Events.MessageCreate)).toBe(0);
  });
  it("ห้องอยู่คนละเซิร์ฟเวอร์กับที่ตั้งไว้ ไม่ทำงาน", async () => {
    const bot = open({ guildId: "999" });
    await bot.start();
    bot.client.emit(Events.ClientReady, {});
    await vi.waitFor(() => expect(bot.close).toHaveBeenCalled());
    expect(bot.proc.exitCode).toBe(1);
  });
  it("เตือนเมื่อคนอื่นในเซิร์ฟเวอร์เห็นห้องสลิป", async () => {
    const bot = open({ memberCount: 5, publicRoom: true });
    await bot.ready();
    expect(lines.join("\n")).toContain("ควรตั้งเป็นห้องส่วนตัว");
    await bot.stop(0);
  });
  it.each([
    ["Used disallowed intents", "Message Content Intent"],
    ["An invalid token was provided.", "DISCORD_TOKEN ไม่ถูกต้อง"],
    ["getaddrinfo ENOTFOUND discord.com", "ENOTFOUND"],
  ])("ล็อกอินไม่ผ่านเพราะ %s", async (problem, shown) => {
    const bot = open({
      login: async () => {
        throw new Error(problem);
      },
    });
    await bot.start();
    await vi.waitFor(() => expect(bot.close).toHaveBeenCalled());
    expect(lines.join("\n")).toContain(shown);
    expect(bot.proc.exitCode).toBe(1);
  });
});

describe("รับข้อความ", () => {
  it("สลิปค้างและสลิปที่มาระหว่างกำลังเปิด ถูกอ่านครบตามลำดับ", async () => {
    room.push(message("10"));
    const first = open();
    await first.ready();
    await first.stop(0);
    expect(await saved()).toBe(0);

    const [held, during] = [message("11"), message("12")];
    room.push(held);
    const second = open();
    second.setCommands.mockImplementation(async () => second.receive(during));
    await second.ready();
    await vi.waitFor(() => expect(during.reply).toHaveBeenCalled());
    expect(held.reply.mock.invocationCallOrder[0]).toBeLessThan(
      during.reply.mock.invocationCallOrder[0]!,
    );
    expect(await saved()).toBe(2);
    await second.stop(0);
  });
  it.each([Events.ShardReady, Events.ShardResume])(
    "ต่อใหม่แล้วตามอ่านข้อความที่พลาด (%s)",
    async (event) => {
      const bot = open();
      await bot.ready();
      const missed = message("20");
      room.push(missed);
      bot.client.emit(event);
      await vi.waitFor(() => expect(missed.reply).toHaveBeenCalled());
      await bot.stop(0);
    },
  );
  it("ไม่สนใจข้อความในห้องอื่นและข้อความของบอท", async () => {
    const bot = open();
    await bot.ready();
    bot.fetchMessages.mockClear();
    bot.client.emit(Events.MessageCreate, message("30", { channelId: "999" }));
    bot.client.emit(
      Events.MessageCreate,
      message("31", { author: { id: "bot", bot: true } }),
    );
    await bot.stop(0);
    expect(bot.fetchMessages).not.toHaveBeenCalled();
    expect(bot.read).not.toHaveBeenCalled();
  });
  it("ดึงข้อความไม่สำเร็จ ลองใหม่เองใน 30 วินาทีโดยสลิปไม่หาย", async () => {
    const bot = open();
    await bot.ready();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    bot.fetchMessages.mockRejectedValueOnce(new Error("เน็ตหลุด"));
    const m = message("40");
    bot.receive(m);
    await vi.waitFor(() =>
      expect(lines.join("\n")).toContain("จะลองใหม่ใน 30 วินาที"),
    );
    expect(m.reply).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.waitFor(() => expect(m.reply).toHaveBeenCalled());
    vi.useRealTimers();
    await bot.stop(0);
  });
});

describe("หยุดบอท", () => {
  it("รอสลิปที่กำลังอ่านให้บันทึกและตอบก่อน แล้วค่อยตัดการเชื่อมต่อ", async () => {
    let finish!: () => void;
    const bot = open({
      read: () => new Promise((done) => (finish = () => done(slip()))),
    });
    await bot.ready();
    const m = message("50");
    bot.receive(m);
    await vi.waitFor(() => expect(bot.read).toHaveBeenCalled());
    const stopped = bot.stop(0);
    await new Promise((done) => setTimeout(done, 50));
    expect(bot.client.destroy).not.toHaveBeenCalled();
    finish();
    await stopped;
    expect(m.reply).toHaveBeenCalledTimes(1);
    expect(await saved()).toBe(1);
    expect(bot.client.destroy).toHaveBeenCalledTimes(1);
    expect(bot.close).toHaveBeenCalledTimes(1);
    expect(bot.proc.exitCode).toBe(0);
  });
  it("อ่านค้างนานเกิน 15 วินาทีก็ปิดได้", async () => {
    const bot = open({ read: () => new Promise(() => {}) });
    await bot.ready();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    bot.receive(message("60"));
    await vi.waitFor(() => expect(bot.read).toHaveBeenCalled());
    const stopped = bot.stop(0);
    await vi.advanceTimersByTimeAsync(14_900);
    expect(bot.client.destroy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    await stopped;
    expect(bot.close).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(bot.proc.exit).toHaveBeenCalled();
  });
  it("ฐานข้อมูลไม่ตอบตอนปิด ก็ยังปิดโปรแกรมได้", async () => {
    const bot = open();
    await bot.ready();
    bot.close.mockImplementation(() => new Promise(() => {}));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    void bot.stop(0);
    await vi.waitFor(() => expect(bot.close).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(bot.proc.exit).toHaveBeenCalled();
  });
  it("กด Ctrl+C ครั้งแรกรอให้เสร็จ ครั้งที่สองปิดทันที", async () => {
    const bot = open();
    await bot.ready();
    bot.interrupt();
    expect(lines.at(-1)).toContain("กำลังปิดบอท");
    expect(bot.proc.exit).not.toHaveBeenCalled();
    bot.interrupt();
    expect(bot.proc.exit).toHaveBeenCalledTimes(1);
    await bot.stop(0);
    expect(bot.close).toHaveBeenCalledTimes(1);
  });
  it("เปิดบอทซ้อน ตัวเก่าหยุดเองด้วยรหัส 0 และสลิปถูกอ่านครั้งเดียว", async () => {
    const old = open();
    await old.ready();
    const fresh = open();
    await fresh.ready();
    const m = message("70");
    old.receive(m);
    fresh.client.emit(Events.MessageCreate, m);
    await vi.waitFor(() => expect(old.close).toHaveBeenCalled());
    await vi.waitFor(() => expect(m.reply).toHaveBeenCalled());
    expect(lines.join("\n")).toContain("มีบอทอีกตัว");
    expect(old.proc.exitCode).toBe(0);
    expect(old.read).not.toHaveBeenCalled();
    expect(fresh.read).toHaveBeenCalledTimes(1);
    await fresh.stop(0);
  });
  it("Discord ตัดการเชื่อมต่อถาวร หยุดพร้อมบอกสาเหตุ", async () => {
    const bot = open();
    await bot.ready();
    bot.client.emit(Events.ShardDisconnect, { code: 4004 });
    await vi.waitFor(() => expect(bot.close).toHaveBeenCalled());
    expect(lines.join("\n")).toContain("4004");
    expect(bot.proc.exitCode).toBe(1);
  });
});

describe("ห้องสรุป", () => {
  /** เวลาไทย เลื่อนเฉพาะนาฬิกากับตัวจับเวลารายนาที */
  const clock = (at: string) =>
    vi.useFakeTimers({
      now: new Date(`${at}:00+07:00`),
      toFake: ["Date", "setInterval", "clearInterval"],
    });
  const sent = (bot: ReturnType<typeof open>) =>
    bot.summary.mock.calls
      .filter(([body]) => body.embeds)
      .map(([body]) => body.embeds[0].toJSON());
  const backups = (bot: ReturnType<typeof open>) =>
    bot.summary.mock.calls
      .map(([body]) => body)
      .filter((body) => /สำรอง/.test(body.content));

  it("ข้ามเที่ยงคืนแล้วส่งสรุปของวันที่เพิ่งจบเอง ครั้งเดียว", async () => {
    clock("2026-12-30T23:57");
    const bot = open({ summary: true });
    await bot.ready();
    await vi.waitFor(() => expect(sent(bot)).toHaveLength(1));
    const m = message("80");
    bot.receive(m);
    await vi.waitFor(() => expect(m.reply).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    await vi.waitFor(() => expect(sent(bot)).toHaveLength(2));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await bot.stop(0);
    expect(sent(bot).map((e) => e.title)).toEqual([
      "สรุปวันที่ 29 ธันวาคม 2569",
      "สรุปวันที่ 30 ธันวาคม 2569",
    ]);
  });
  it("คอมปิดตอนเที่ยงคืน เปิดมาอ่านสลิปค้างก่อน แล้วค่อยส่งสรุปย้อนหลัง", async () => {
    clock("2026-12-30T20:00");
    const first = open({ summary: true });
    await first.ready();
    await vi.waitFor(() => expect(sent(first)).toHaveLength(1));
    await first.stop(0);
    room.push(message("81"));
    vi.setSystemTime(new Date("2026-12-31T09:00:00+07:00"));
    const second = open({
      summary: true,
      read: async () => slip({ amount: "77" }),
    });
    await second.ready();
    await vi.waitFor(() => expect(sent(second)).toHaveLength(1));
    await second.stop(0);
    const [day] = sent(second);
    expect(day.title).toBe("สรุปวันที่ 30 ธันวาคม 2569");
    expect(day.fields.find((f: any) => f.name === "รายจ่าย").value).toContain(
      "77.00",
    );
  });
  it.each([
    ["มีสิทธิ์แนบไฟล์ ส่งกราฟมาด้วย", undefined, 1],
    ["ไม่มีสิทธิ์แนบไฟล์ ส่งแต่ข้อความ", PermissionFlagsBits.AttachFiles, 0],
  ])("%s", async (_, summaryDenied, files) => {
    clock("2026-12-31T08:00");
    await saveManual(db, "chart", {
      type: "expense",
      category: "อาหาร",
      amountSatang: 100_00,
      occurredAt: new Date("2026-12-30T12:00:00+07:00"),
      note: null,
    });
    const bot = open({ summary: true, summaryDenied });
    await bot.ready();
    await vi.waitFor(() => expect(sent(bot)).toHaveLength(1), 5_000);
    await bot.stop(0);
    expect(bot.summary.mock.calls[0]![0].files).toHaveLength(files);
    expect(lines.join("\n").includes("Attach Files")).toBe(files === 0);
  });
  it("ขาดสิทธิ์ในห้องสรุป บอกชื่อสิทธิ์ แต่ยังอ่านสลิปได้", async () => {
    const bot = open({
      summary: true,
      summaryDenied: PermissionFlagsBits.SendMessages,
    });
    await bot.ready();
    await vi.waitFor(() =>
      expect(lines.join("\n")).toContain("ส่งสรุปไม่สำเร็จ จะลองใหม่ใน 30"),
    );
    expect(lines.join("\n")).toContain(
      "ขาดสิทธิ์ในห้อง #summary: Send Messages",
    );
    const m = message("82");
    bot.receive(m);
    await vi.waitFor(() => expect(m.reply).toHaveBeenCalled());
    await bot.stop(0);
    expect(bot.summary).not.toHaveBeenCalled();
    expect(bot.proc.exitCode).toBe(0);
  });
  it("เปิดบอทซ้อน ตัวเก่าไม่ส่งสรุปซ้ำ", async () => {
    clock("2026-12-30T23:58");
    const old = open({ summary: true });
    await old.ready();
    await vi.waitFor(() => expect(sent(old)).toHaveLength(1));
    const fresh = open({ summary: true });
    await fresh.ready();
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    await vi.waitFor(() => expect(sent(fresh)).toHaveLength(1));
    await vi.waitFor(() => expect(old.close).toHaveBeenCalled());
    await fresh.stop(0);
    expect(sent(old)).toHaveLength(1);
  });
  it("หยุดแล้วไม่ส่งสรุปอีก", async () => {
    clock("2026-12-30T23:58");
    const bot = open({ summary: true });
    await bot.ready();
    await vi.waitFor(() => expect(sent(bot)).toHaveLength(1));
    await bot.stop(0);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(sent(bot)).toHaveLength(1);
  });
  it("เตือนรายการประจำต่อจากสรุปเมื่อข้ามวันครบกำหนด", async () => {
    clock("2026-12-30T23:57");
    await saveRecurring(
      db,
      { name: "ค่าเน็ต", day: 30, amountSatang: 599_00 },
      new Date(),
    );
    const bot = open({ summary: true });
    await bot.ready();
    await vi.waitFor(() => expect(backups(bot)).toHaveLength(1));
    expect(sent(bot)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    await vi.waitFor(() => expect(sent(bot)).toHaveLength(3));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await bot.stop(0);
    expect(sent(bot).map((e) => e.title)).toEqual([
      "สรุปวันที่ 29 ธันวาคม 2569",
      "สรุปวันที่ 30 ธันวาคม 2569",
      "ยังไม่เห็นรายการประจำ: ค่าเน็ต",
    ]);
  });
  it("เทียบอีเมลของเมื่อวานกับสลิปตอนแปดโมงเช้า โดยไม่ส่งสรุปซ้ำ", async () => {
    clock("2026-12-31T06:58");
    await watchMail(
      db,
      { mailId: "m1", messageId: null },
      {
        kind: "transaction",
        direction: "out",
        bank: "ไทยพาณิชย์",
        amountSatang: 60_00,
        occurredAt: new Date("2026-12-30T12:30:00+07:00"),
        timeGuessed: false,
        ownAccount: "1234",
        counterparty: { account: null, name: null, bank: null },
        reference: null,
        category: "อาหาร",
      },
      [],
    );
    await db
      .update(bankMails)
      .set({ processedAt: new Date("2026-12-30T12:55:00+07:00") });
    const bot = open({ summary: true });
    await bot.ready();
    await vi.waitFor(() => expect(sent(bot)).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(sent(bot)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    await vi.waitFor(() => expect(sent(bot)).toHaveLength(2));
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    await bot.stop(0);
    expect(sent(bot).map((e) => e.title)).toEqual([
      "สรุปวันที่ 30 ธันวาคม 2569",
      "เทียบอีเมลธนาคารกับสลิป 30 ธันวาคม 2569",
    ]);
  });
  it("ส่งไฟล์สำรองต่อจากสรุป และส่งอีกเมื่อข้ามไปวันจันทร์", async () => {
    clock("2027-01-03T23:57");
    const bot = open({ summary: true });
    await bot.ready();
    await vi.waitFor(() => expect(backups(bot)).toHaveLength(1));
    expect(bot.summary.mock.calls[0]![0].embeds).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    await vi.waitFor(() => expect(backups(bot)).toHaveLength(2));
    await bot.stop(0);
    expect(backups(bot).map((b) => b.files[0].name)).toEqual([
      "slips-2027-01-03.json",
      "slips-2027-01-04.json",
    ]);
    expect(bot.slipRoom).not.toHaveBeenCalled();
  });
  it.each([
    [
      "ทุกคนในเซิร์ฟเวอร์เห็นห้องสรุป",
      { publicSummary: true, memberCount: 3 },
      "ส่วนตัว",
    ],
    [
      "เซิร์ฟเวอร์เป็นของคนอื่น",
      { serverOwner: "999" },
      "เจ้าของเซิร์ฟเวอร์ เห็นห้องนี้ด้วย",
    ],
    [
      "บอทแนบไฟล์ในห้องสรุปไม่ได้",
      { summaryDenied: PermissionFlagsBits.AttachFiles },
      "Attach Files",
    ],
  ])("%s ไม่ส่งไฟล์สำรอง แต่บอกวิธีแก้", async (_, over, hint) => {
    clock("2026-12-31T08:00");
    const bot = open({ summary: true, ...over });
    await bot.ready();
    await vi.waitFor(() => expect(backups(bot)).toHaveLength(1));
    await bot.stop(0);
    expect(backups(bot)[0].files).toBeUndefined();
    expect(backups(bot)[0].content).toContain(hint);
    expect(sent(bot)).toHaveLength(1);
  });
  it("ตรวจไม่ได้ว่าใครเห็นห้องสรุป ไม่ส่งไฟล์สำรอง และลองใหม่", async () => {
    clock("2026-12-31T08:00");
    const bot = open({ summary: true, guildDown: true });
    await bot.ready();
    await vi.waitFor(() =>
      expect(lines.join("\n")).toContain(
        "ส่งไฟล์สำรองไม่สำเร็จ จะลองใหม่ใน 30",
      ),
    );
    await bot.stop(0);
    expect(backups(bot)).toEqual([]);
    expect(sent(bot)).toHaveLength(1);
  });
  it("ส่งไฟล์สำรองไม่สำเร็จ บอกใน log โดยไม่ส่งสรุปซ้ำ", async () => {
    clock("2026-12-31T08:00");
    const bot = open({ summary: true });
    bot.summary.mockImplementation(async (body: any) => {
      if (!body.embeds) throw new Error("แนบไม่ได้");
      return {};
    });
    await bot.ready();
    await vi.waitFor(() =>
      expect(lines.join("\n")).toContain(
        "ส่งไฟล์สำรองไม่สำเร็จ จะลองใหม่ใน 30",
      ),
    );
    await bot.stop(0);
    expect(sent(bot)).toHaveLength(1);
    expect(bot.proc.exitCode).toBe(0);
  });
  describe("งานประจำวันแต่ละอย่างไม่บังกัน", () => {
    const JOBS = [
      "สรุป",
      "ไฟล์สำรอง",
      "คำเตือนรายการประจำ",
      "รายงานเทียบอีเมล",
    ];
    const jobOf = (body: any) =>
      !body.embeds
        ? "ไฟล์สำรอง"
        : /^ยังไม่เห็นรายการประจำ/.test(body.embeds[0].data.title)
          ? "คำเตือนรายการประจำ"
          : /^เทียบอีเมล/.test(body.embeds[0].data.title)
            ? "รายงานเทียบอีเมล"
            : "สรุป";

    /** วันที่มีครบทั้งสี่งาน */
    async function openBusyDay() {
      vi.useFakeTimers({
        now: new Date("2026-12-31T09:00:00+07:00"),
        toFake: [
          "Date",
          "setInterval",
          "clearInterval",
          "setTimeout",
          "clearTimeout",
        ],
      });
      await saveRecurring(
        db,
        { name: "ค่าเน็ต", day: 30, amountSatang: 599_00 },
        new Date("2026-12-29T09:00:00+07:00"),
      );
      await watchMail(
        db,
        { mailId: "m1", messageId: null },
        { kind: "unreadable", reason: "" },
        [],
      );
      await db
        .update(bankMails)
        .set({ processedAt: new Date("2026-12-30T12:55:00+07:00") });
      const bot = open({ summary: true });
      const done: string[] = [];
      let broken: string[] = [];
      let onSend = () => {};
      bot.summary.mockImplementation(async (body: any) => {
        onSend();
        if (broken.includes(jobOf(body))) throw new Error("ส่งไม่ได้");
        done.push(jobOf(body));
        return {};
      });
      return {
        bot,
        done,
        breakJobs: (...jobs: string[]) => void (broken = jobs),
        whenSending: (job: () => void) => void (onSend = job),
      };
    }

    it.each(JOBS)("ส่ง%sไม่ได้ งานที่เหลือยังส่งครบ", async (job) => {
      const { bot, done, breakJobs } = await openBusyDay();
      breakJobs(job);
      await bot.ready();
      await vi.waitFor(() =>
        expect(lines.join("\n")).toContain(
          `ส่ง${job}ไม่สำเร็จ จะลองใหม่ใน 30 วินาที`,
        ),
      );
      expect(done).toEqual(JOBS.filter((name) => name !== job));

      breakJobs();
      await vi.advanceTimersByTimeAsync(31_000);
      await vi.waitFor(() => expect(done).toHaveLength(4));
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      await bot.stop(0);
      expect(done.at(-1)).toBe(job);
      expect(done).toHaveLength(4);
    });
    it("พลาดหลายงาน บอกใน log ครบทุกงานพร้อมสาเหตุ", async () => {
      const { bot, done, breakJobs } = await openBusyDay();
      breakJobs("ไฟล์สำรอง", "รายงานเทียบอีเมล");
      await bot.ready();
      await vi.waitFor(() =>
        expect(lines.join("\n")).toContain(
          "ส่งไฟล์สำรองและรายงานเทียบอีเมลไม่สำเร็จ",
        ),
      );
      await bot.stop(0);
      expect(done).toEqual(["สรุป", "คำเตือนรายการประจำ"]);
      expect(lines.filter((l) => l.includes("ส่งไม่ได้"))).toHaveLength(2);
    });
    it("ปิดบอทกลางรอบ ไม่เริ่มงานถัดไป", async () => {
      const { bot, done, whenSending } = await openBusyDay();
      whenSending(() => void bot.stop(0));
      await bot.ready();
      await vi.waitFor(() => expect(bot.close).toHaveBeenCalled());
      await bot.stop(0);
      expect(done).toEqual(["สรุป"]);
    });
  });
  it("ไม่ได้ตั้งห้องสรุป บอทยังทำงาน และบอกวิธีเปิดใช้", async () => {
    const bot = open();
    await bot.ready();
    await bot.stop(0);
    expect(lines.join("\n")).toContain("DISCORD_SUMMARY_CHANNEL_ID");
    expect(bot.summary).not.toHaveBeenCalled();
    expect(bot.proc.exitCode).toBe(0);
  });
});

describe("เตือนงบ", () => {
  const titles = (send: any): string[] =>
    send.mock.calls
      .filter(([body]: any) => body.embeds)
      .map(([body]: any) => body.embeds[0].toJSON().title);
  const alerts = (send: any) => titles(send).filter((t) => /งบ/.test(t));
  beforeEach(() => {
    vi.useFakeTimers({
      now: new Date("2026-12-30T15:00:00+07:00"),
      toFake: ["Date", "setInterval", "clearInterval"],
    });
  });

  it("สลิปทำให้ใกล้เต็มงบแล้วเกินงบ เตือนในห้องสรุประดับละครั้ง", async () => {
    await setBudget(db, "อาหาร", 100_00, new Date());
    const amounts = ["85", "5", "20"];
    let n = 0;
    const bot = open({
      summary: true,
      read: async () =>
        slip({ reference: `BUDGET${n}`, amount: amounts[n++]! }),
    });
    await bot.ready();
    for (const id of ["90", "91", "92"]) {
      const m = message(id);
      bot.receive(m);
      await vi.waitFor(() => expect(m.reply).toHaveBeenCalled());
    }
    await vi.waitFor(() => expect(alerts(bot.summary)).toHaveLength(2));
    await bot.stop(0);
    expect(alerts(bot.summary)).toEqual([
      expect.stringContaining("ใกล้เต็มงบ"),
      expect.stringContaining("เกินงบ"),
    ]);
    expect(bot.slipRoom).not.toHaveBeenCalled();
  });
  it("ไม่ได้ตั้งห้องสรุป เตือนในห้องสลิปแทน", async () => {
    await setBudget(db, "อาหาร", 50, new Date());
    const bot = open();
    await bot.ready();
    bot.receive(message("93"));
    bot.receive(message("94"));
    await vi.waitFor(() => expect(alerts(bot.slipRoom)).toHaveLength(1));
    await bot.stop(0);
  });
  it("พิมพ์ /expense แล้วเกินงบก็เตือน", async () => {
    await setBudget(db, "อาหาร", 50_00, new Date());
    const bot = open();
    await bot.ready();
    bot.client.emit(Events.InteractionCreate, {
      id: "1",
      user: { id: OWNER },
      channelId: ROOM,
      commandName: "expense",
      createdAt: new Date(),
      isRepliable: () => true,
      isChatInputCommand: () => true,
      options: {
        getString: (name: string) =>
          ({ amount: "60", category: "อาหาร" })[name] ?? null,
      },
      deferReply: vi.fn(async () => {}),
      editReply: vi.fn(async () => ({})),
    });
    await vi.waitFor(() => expect(alerts(bot.slipRoom)).toHaveLength(1));
    await bot.stop(0);
  });
  it("ส่งคำเตือนไม่ได้ ไม่กระทบการอ่านสลิป และเตือนใหม่ในครั้งถัดไป", async () => {
    await setBudget(db, "อาหาร", 50, new Date());
    const bot = open();
    bot.slipRoom.mockRejectedValueOnce(new Error("ส่งไม่ได้"));
    await bot.ready();
    const [first, second] = [message("95"), message("96")];
    bot.receive(first);
    await vi.waitFor(() => expect(bot.slipRoom).toHaveBeenCalledTimes(1));
    bot.receive(second);
    await vi.waitFor(() => expect(bot.slipRoom).toHaveBeenCalledTimes(2));
    await bot.stop(0);
    expect(first.reply).toHaveBeenCalledTimes(1);
    expect(second.reply).toHaveBeenCalledTimes(1);
    expect(lines.join("\n")).toContain("ส่งไม่ได้");
    expect(bot.proc.exitCode).toBe(0);
  });
});
