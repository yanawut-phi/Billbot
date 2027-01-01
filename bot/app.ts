import { randomUUID } from "node:crypto";
import { Events, type Client, type Message } from "discord.js";
import type { Db } from "../lib/db/client";
import { describeError } from "../lib/errors";
import type { MailReader } from "../lib/mail/read";
import type { SlipReader } from "../lib/slips/read";
import { budgetCommandDefinition, sendBudgetAlerts } from "./budget";
import type { Config } from "./config";
import { createHandlers } from "./handlers";
import { Inbox, PAGE_SIZE, Retrier } from "./inbox";
import { manualCommandDefinitions } from "./manual";
import { SerialQueue } from "./queue";
import { createRooms, TO_READ_SLIPS } from "./rooms";
import { recurringCommandDefinition } from "./recurring";
import { slipCommandDefinition } from "./slip-command";
import { createSummaryClock } from "./summary-clock";

export type BotDeps = {
  client: Client;
  config: Pick<
    Config,
    | "token"
    | "ownerId"
    | "guildId"
    | "channelId"
    | "summaryChannelId"
    | "ownerNames"
    | "ownAccounts"
    | "mailWebhookId"
  >;
  db: Db;
  close: () => Promise<void>;
  readSlip: SlipReader;
  readMail: MailReader;
  /** แยกไว้ให้เทสต์ดูผลได้โดยไม่ปิดตัวเอง */
  proc?: { exitCode?: number | string | null; exit(): void };
};

const logError = (error: unknown) =>
  console.error("เกิดข้อผิดพลาด:", describeError(error));

/** รองานไม่เกินเวลาที่กำหนด แล้วไปต่อไม่ว่างานจะเสร็จหรือไม่ */
const waitAtMost = (ms: number, work: Promise<unknown>) =>
  Promise.race([
    work,
    new Promise((resolve) => setTimeout(resolve, ms).unref()),
  ]);

export function createBot({
  client,
  config,
  db,
  close,
  readSlip,
  readMail,
  proc = process,
}: BotDeps) {
  const queue = new SerialQueue();

  const rooms = createRooms(client, config);
  const { slipChannel } = rooms;

  const handlers = createHandlers({
    db,
    config,
    queue,
    slipChannel,
    logError,
    readSlip,
    readMail,
    onWaiting: () =>
      mailRetrier.defer(new Error("โควตา AI หรือเครือข่ายมีปัญหา")),
    isStopping: () => !!stopping,
  });

  /** ทำงานซ้ำเองเมื่อพลาด และบอกใน log ว่าจะลองใหม่เมื่อไร */
  const retrying = (name: string, job: () => Promise<unknown>) =>
    new Retrier(job, (error, delay) => {
      if (stopping) return;
      logError(error);
      console.error(
        `${name}ไม่สำเร็จ จะลองใหม่ใน ${Math.round(delay / 1000)} วินาที`,
      );
    });

  // ---------- อ่านข้อความในห้อง ----------

  const inbox = new Inbox<Message>({
    db,
    instance: randomUUID(),
    // ห้องว่างใช้ id ของห้องเอง ซึ่งเก่ากว่าทุกข้อความในห้อง
    latestId: async () =>
      (await slipChannel()).lastMessageId ?? config.channelId,
    fetchAfter: async (after) => [
      ...(
        await (
          await slipChannel()
        ).messages.fetch({ after, limit: PAGE_SIZE, cache: false })
      ).values(),
    ],
    handle: async (message) => void (await handlers.processMessage(message)),
    onReplaced: () => {
      console.error("มีบอทอีกตัวเปิดขึ้นมาแทนแล้ว ตัวนี้จึงหยุดทำงาน");
      void stop(0);
    },
  });
  const readRoom = (seen?: Message) =>
    queue.add(async () => {
      await inbox.sync(seen);
      await checkBudgets();
    });
  const retrier = retrying("อ่านข้อความในห้อง", () => readRoom());
  const sync = (seen?: Message) => retrier.run(() => readRoom(seen));

  /** ฉบับที่ค้างเพราะโควตาหมดหรือเน็ตหลุด แยกจากการอ่านห้อง สลิปจะได้ไม่ต้องรอ */
  const mailRetrier = retrying("อ่านอีเมลธนาคารที่ค้าง", () =>
    queue.add(async () => {
      if (!stopping) await handlers.readWaitingMails();
    }),
  );

  // ---------- เตือนงบ ----------

  /** เรียกจากในคิวเท่านั้น จะได้ไม่เตือนซ้อนกัน ถ้าพลาดจะเตือนใหม่เมื่อมีรายการถัดไป */
  async function checkBudgets(): Promise<void> {
    if (stopping) return;
    await sendBudgetAlerts(db, async (body) =>
      (await rooms.summaryChannel()).send(body),
    ).catch(logError);
  }

  // ---------- ส่งสรุป ----------

  const summaryClock = createSummaryClock({
    db,
    queue,
    rooms,
    enabled: !!config.summaryChannelId,
    expectsMail: !!config.mailWebhookId,
    readPending: () => inbox.sync(),
    isStopping: () => !!stopping,
    logError,
  });

  // ---------- เริ่มและหยุด ----------

  let stopping: Promise<void> | undefined;

  /** รอสลิปที่กำลังอ่านให้เสร็จก่อนปิด แต่ไม่เกิน 15 วินาที */
  function stop(code: number): Promise<void> {
    stopping ??= (async () => {
      proc.exitCode = code;
      inbox.stop();
      summaryClock.stop();
      retrier.cancel();
      mailRetrier.cancel();
      await waitAtMost(15_000, queue.idle());
      retrier.cancel();
      mailRetrier.cancel();
      summaryClock.stop();
      const disconnect = async () => {
        await client.destroy().catch(logError);
        await close().catch(logError);
      };
      // ฐานข้อมูลที่ไม่ตอบทำให้ปิดไม่เสร็จ ต้องไม่ขวางการปิดโปรแกรม
      await waitAtMost(5_000, disconnect());
      setTimeout(() => proc.exit(), 2_000).unref();
    })();
    return stopping;
  }

  /** Ctrl+C ครั้งแรกปิดแบบรอให้งานเสร็จ ครั้งที่สองปิดทันที */
  function interrupt(): void {
    if (stopping) return proc.exit();
    console.log("กำลังปิดบอท… (กด Ctrl+C อีกครั้งเพื่อปิดทันที)");
    void stop(0);
  }

  /** ต่อ Discord และเริ่มรับงาน */
  async function start(): Promise<void> {
    client.once(Events.ClientReady, async (ready) => {
      try {
        const channel = await slipChannel();
        rooms.checkPermissions(channel, TO_READ_SLIPS);
        void rooms.warnOutsiders(channel);
        await ready.application.commands.set(
          [
            slipCommandDefinition,
            ...manualCommandDefinitions,
            budgetCommandDefinition,
            recurringCommandDefinition,
          ],
          config.guildId,
        );
        await handlers.prepareMails();
        await inbox.claim();
        console.log(
          `บอท ${ready.user.tag} พร้อมใช้งานในห้อง #${channel.name} (กด Ctrl+C เพื่อหยุด)`,
        );
      } catch (error) {
        logError(error);
        console.error(
          "เริ่มบอทไม่สำเร็จ ตรวจค่าใน .env สิทธิ์ของบอทในห้อง และรัน npm run db:migrate แล้วหรือยัง",
        );
        await stop(1);
        return;
      }
      // เริ่มฟังหลังพร้อมแล้วเท่านั้น ข้อความที่มาก่อนหน้านี้จะถูกดึงมาอ่านใน sync รอบแรก
      client.on(Events.MessageCreate, (message) => {
        const fromUser =
          message.channelId === config.channelId && !message.author.bot;
        if (fromUser || handlers.isBankMail(message)) void sync(message);
        else handlers.checkWebhook(message);
      });
      client.on(Events.InteractionCreate, async (interaction) => {
        await handlers.onInteraction(interaction);
        if (interaction.user.id === config.ownerId)
          await queue.add(checkBudgets);
      });
      // หลุดแล้วต่อใหม่ (เช่น คอมหลับ) อาจพลาดข้อความ จึงตามอ่านอีกรอบ
      client.on(Events.ShardReady, () => void sync());
      client.on(Events.ShardResume, () => void sync());
      await sync();
      if (config.mailWebhookId) void mailRetrier.run();
      summaryClock.start();
    });

    client.on(Events.Error, logError);
    client.on(Events.ShardDisconnect, ({ code }) => {
      console.error(
        `Discord ตัดการเชื่อมต่อและไม่ให้ต่อใหม่ (รหัส ${code}) ถ้าเพิ่งเปลี่ยน token ให้แก้ DISCORD_TOKEN ใน .env`,
      );
      void stop(1);
    });

    await client.login(config.token).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      if (/disallowed intents/i.test(message))
        console.error(
          "ต้องเปิด Message Content Intent ใน Discord Developer Portal > Bot ก่อน",
        );
      else if (/token/i.test(message))
        console.error("DISCORD_TOKEN ไม่ถูกต้อง ลองกด Reset Token แล้วใส่ใหม่");
      else logError(error);
      void stop(1);
    });
  }

  return { start, stop, interrupt };
}
