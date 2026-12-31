import { randomUUID } from "node:crypto";
import {
  Events,
  SlashCommandBuilder,
  type Client,
  type Message,
} from "discord.js";
import type { Db } from "../lib/db/client";
import { describeError } from "../lib/errors";
import type { SlipReader } from "../lib/slips/read";
import { NOTE_MAX } from "../lib/transactions";
import { budgetCommandDefinition, sendBudgetAlerts } from "./budget";
import type { Config } from "./config";
import { createHandlers } from "./handlers";
import { Inbox, PAGE_SIZE, Retrier } from "./inbox";
import { manualCommandDefinitions } from "./manual";
import { SerialQueue } from "./queue";
import { createRooms, TO_READ_SLIPS } from "./rooms";
import { recurringCommandDefinition } from "./recurring";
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
  >;
  db: Db;
  close: () => Promise<void>;
  readSlip: SlipReader;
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

const slipCommandDefinition = new SlashCommandBuilder()
  .setName("slip")
  .setDescription("บันทึกสลิปโอนเงิน")
  .addAttachmentOption((o) =>
    o.setName("image").setDescription("รูปสลิป").setRequired(true),
  )
  .addStringOption((o) =>
    o.setName("note").setDescription("โน้ตเพิ่มเติม").setMaxLength(NOTE_MAX),
  );

export function createBot({
  client,
  config,
  db,
  close,
  readSlip,
  proc = process,
}: BotDeps) {
  const queue = new SerialQueue();

  const rooms = createRooms(client, config);
  const { slipChannel } = rooms;

  const { processMessage, onInteraction } = createHandlers({
    db,
    config,
    queue,
    slipChannel,
    logError,
    readSlip,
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
    handle: async (message) => void (await processMessage(message)),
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
  const retrier = new Retrier(
    () => readRoom(),
    (error, delay) => {
      if (stopping) return;
      logError(error);
      console.error(
        `อ่านข้อความในห้องไม่สำเร็จ จะลองใหม่ใน ${Math.round(delay / 1000)} วินาที`,
      );
    },
  );
  const sync = (seen?: Message) => retrier.run(() => readRoom(seen));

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
      await waitAtMost(15_000, queue.idle());
      retrier.cancel();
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
        await ready.application.commands.set(
          [
            slipCommandDefinition,
            ...manualCommandDefinitions,
            budgetCommandDefinition,
            recurringCommandDefinition,
          ],
          config.guildId,
        );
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
        if (message.channelId === config.channelId && !message.author.bot)
          void sync(message);
      });
      client.on(Events.InteractionCreate, async (interaction) => {
        await onInteraction(interaction);
        if (interaction.user.id === config.ownerId)
          await queue.add(checkBudgets);
      });
      // หลุดแล้วต่อใหม่ (เช่น คอมหลับ) อาจพลาดข้อความ จึงตามอ่านอีกรอบ
      client.on(Events.ShardReady, () => void sync());
      client.on(Events.ShardResume, () => void sync());
      await sync();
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
