import {
  PermissionFlagsBits,
  type Client,
  type GuildTextBasedChannel,
} from "discord.js";
import type { Config } from "./config";

export const TO_POST = {
  "View Channel": PermissionFlagsBits.ViewChannel,
  "Send Messages": PermissionFlagsBits.SendMessages,
  "Embed Links": PermissionFlagsBits.EmbedLinks,
};
export const TO_READ_SLIPS = {
  ...TO_POST,
  "Attach Files": PermissionFlagsBits.AttachFiles,
  "Read Message History": PermissionFlagsBits.ReadMessageHistory,
};

/** ห้องที่บอทใช้ และสิทธิ์ของบอทในห้องนั้น */
export function createRooms(
  client: Client,
  config: Pick<Config, "guildId" | "channelId" | "summaryChannelId">,
) {
  async function room(
    id: string,
    setting: string,
  ): Promise<GuildTextBasedChannel> {
    const channel = await client.channels.fetch(id);
    if (
      !channel?.isTextBased() ||
      channel.isDMBased() ||
      channel.guildId !== config.guildId
    ) {
      throw new Error(
        `${setting} ต้องเป็นห้องข้อความในเซิร์ฟเวอร์ DISCORD_GUILD_ID`,
      );
    }
    return channel;
  }
  const slipChannel = () => room(config.channelId, "DISCORD_CHANNEL_ID");
  /** ไม่ได้ตั้งห้องสรุปไว้ ใช้ห้องสลิปแทน */
  const summaryChannel = () =>
    config.summaryChannelId
      ? room(config.summaryChannelId, "DISCORD_SUMMARY_CHANNEL_ID")
      : slipChannel();

  /** คนอื่นในเซิร์ฟเวอร์เห็นห้องนี้ ไม่นับเซิร์ฟเวอร์ที่มีแค่เจ้าของกับบอท */
  const isPublic = (channel: GuildTextBasedChannel) =>
    channel.guild.memberCount > 2 &&
    !!channel
      .permissionsFor(channel.guild.roles.everyone)
      ?.has(PermissionFlagsBits.ViewChannel);

  function checkPermissions(
    channel: GuildTextBasedChannel,
    needed: Record<string, bigint>,
  ): void {
    const mine = channel.permissionsFor(client.user!);
    const missing = Object.entries(needed)
      .filter(([, flag]) => !mine?.has(flag))
      .map(([name]) => name);
    if (missing.length)
      throw new Error(
        `บอทขาดสิทธิ์ในห้อง #${channel.name}: ${missing.join(", ")}`,
      );
    if (isPublic(channel)) {
      console.warn(
        `คำเตือน: ทุกคนในเซิร์ฟเวอร์เห็นห้อง #${channel.name} รวมถึงข้อมูลการเงินในห้อง ควรตั้งเป็นห้องส่วนตัว`,
      );
    }
  }
  const canAttach = (channel: GuildTextBasedChannel) =>
    channel.permissionsFor(client.user!)?.has(PermissionFlagsBits.AttachFiles);

  return { slipChannel, summaryChannel, checkPermissions, canAttach, isPublic };
}
export type Rooms = ReturnType<typeof createRooms>;
