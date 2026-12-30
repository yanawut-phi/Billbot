import { randomUUID } from "node:crypto";
import {
  Client,
  Events,
  GatewayIntentBits,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type GuildTextBasedChannel,
  type Message,
} from "discord.js";
import { connect } from "../lib/db/client";
import { createSlipReader } from "../lib/slips/read";
import { loadConfig } from "./config";
import { createHandlers } from "./handlers";
import { Inbox, PAGE_SIZE, Retrier } from "./inbox";
import { SerialQueue } from "./queue";

const config = loadConfig();
const { db, close } = connect(config.databaseUrl);
const queue = new SerialQueue();
const logError = (error: unknown) => console.error("เกิดข้อผิดพลาด:", error);

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  allowedMentions: { parse: [], repliedUser: false },
});

async function slipChannel(): Promise<GuildTextBasedChannel> {
  const channel = await client.channels.fetch(config.channelId);
  if (
    !channel?.isTextBased() ||
    channel.isDMBased() ||
    channel.guildId !== config.guildId
  ) {
    throw new Error(
      "DISCORD_CHANNEL_ID ต้องเป็นห้องข้อความในเซิร์ฟเวอร์ DISCORD_GUILD_ID",
    );
  }
  return channel;
}

const { processMessage, onInteraction } = createHandlers({
  db,
  config,
  queue,
  slipChannel,
  logError,
  readSlip: createSlipReader({ apiKey: config.geminiKey, model: config.model }),
});

// ---------- อ่านข้อความในห้อง ----------

const inbox = new Inbox<Message>({
  db,
  instance: randomUUID(),
  // ห้องว่างใช้ id ของห้องเอง ซึ่งเก่ากว่าทุกข้อความในห้อง
  latestId: async () => (await slipChannel()).lastMessageId ?? config.channelId,
  fetchAfter: async (after) => [
    ...(
      await (
        await slipChannel()
      ).messages.fetch({ after, limit: PAGE_SIZE, cache: false })
    ).values(),
  ],
  handle: (message) => processMessage(message),
  onReplaced: () => {
    console.error("มีบอทอีกตัวเปิดขึ้นมาแทนแล้ว ตัวนี้จึงหยุดทำงาน");
    void stop(0);
  },
});
const retrier = new Retrier(
  () => queue.add(() => inbox.sync()),
  (error, delay) => {
    if (stopping) return;
    logError(error);
    console.error(
      `อ่านข้อความในห้องไม่สำเร็จ จะลองใหม่ใน ${Math.round(delay / 1000)} วินาที`,
    );
  },
);
const sync = (seen?: Message) =>
  retrier.run(() => queue.add(() => inbox.sync(seen)));

// ---------- เริ่มและหยุด ----------

let stopping: Promise<void> | undefined;

/** รอสลิปที่กำลังอ่านให้เสร็จก่อนปิด แต่ไม่เกิน 15 วินาที */
function stop(code: number): Promise<void> {
  stopping ??= (async () => {
    process.exitCode = code;
    inbox.stop();
    retrier.cancel();
    await Promise.race([
      queue.idle(),
      new Promise((resolve) => setTimeout(resolve, 15_000).unref()),
    ]);
    retrier.cancel();
    await client.destroy().catch(logError);
    await close().catch(logError);
    setTimeout(() => process.exit(), 2_000).unref();
  })();
  return stopping;
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (stopping) process.exit();
    console.log("กำลังปิดบอท… (กด Ctrl+C อีกครั้งเพื่อปิดทันที)");
    void stop(0);
  });
}

const slipCommandDefinition = new SlashCommandBuilder()
  .setName("slip")
  .setDescription("บันทึกสลิปโอนเงิน")
  .addAttachmentOption((o) =>
    o.setName("image").setDescription("รูปสลิป").setRequired(true),
  )
  .addStringOption((o) =>
    o.setName("note").setDescription("โน้ตเพิ่มเติม").setMaxLength(200),
  );

const NEEDED = {
  "View Channel": PermissionFlagsBits.ViewChannel,
  "Send Messages": PermissionFlagsBits.SendMessages,
  "Embed Links": PermissionFlagsBits.EmbedLinks,
  "Attach Files": PermissionFlagsBits.AttachFiles,
  "Read Message History": PermissionFlagsBits.ReadMessageHistory,
};

function checkPermissions(channel: GuildTextBasedChannel): void {
  const mine = channel.permissionsFor(client.user!);
  const missing = Object.entries(NEEDED)
    .filter(([, flag]) => !mine?.has(flag))
    .map(([name]) => name);
  if (missing.length)
    throw new Error(`บอทขาดสิทธิ์ในห้อง #${channel.name}: ${missing.join(", ")}`);
  if (
    channel.guild.memberCount > 2 &&
    channel
      .permissionsFor(channel.guild.roles.everyone)
      ?.has(PermissionFlagsBits.ViewChannel)
  ) {
    console.warn(
      `คำเตือน: ทุกคนในเซิร์ฟเวอร์เห็นห้อง #${channel.name} รวมถึงสลิปในห้อง ควรตั้งเป็นห้องส่วนตัว`,
    );
  }
}

client.once(Events.ClientReady, async (ready) => {
  try {
    const channel = await slipChannel();
    checkPermissions(channel);
    await ready.application.commands.set(
      [slipCommandDefinition],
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
  client.on(
    Events.InteractionCreate,
    (interaction) => void onInteraction(interaction),
  );
  // หลุดแล้วต่อใหม่ (เช่น คอมหลับ) อาจพลาดข้อความ จึงตามอ่านอีกรอบ
  client.on(Events.ShardReady, () => void sync());
  client.on(Events.ShardResume, () => void sync());
  await sync();
});

client.on(Events.Error, logError);
client.on(Events.ShardDisconnect, ({ code }) => {
  console.error(
    `Discord ตัดการเชื่อมต่อและไม่ให้ต่อใหม่ (รหัส ${code}) ถ้าเพิ่งเปลี่ยน token ให้แก้ DISCORD_TOKEN ใน .env`,
  );
  void stop(1);
});

client.login(config.token).catch((error: unknown) => {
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
