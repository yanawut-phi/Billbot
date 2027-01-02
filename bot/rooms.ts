import {
  messageLink,
  OverwriteType,
  PermissionFlagsBits,
  type Client,
  type GuildTextBasedChannel,
  type Role,
} from "discord.js";
import { describeError } from "../lib/errors";
import type { Config } from "./config";
import { plain } from "./ui";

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
  config: Pick<
    Config,
    "ownerId" | "guildId" | "channelId" | "summaryChannelId"
  >,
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

  /** ลิงก์ไปที่ข้อความในห้องสลิป */
  const slipMessageUrl = (messageId: string) =>
    messageLink(config.channelId, messageId, config.guildId);

  const canView = (channel: GuildTextBasedChannel, role: Role) =>
    !!channel.permissionsFor(role)?.has(PermissionFlagsBits.ViewChannel);

  /**
   * ใครเห็นห้องนี้นอกจากเจ้าของกับบอท คืน null เมื่อไม่มี ถ้าไม่แน่ใจถือว่ามี
   * ถามจำนวนคนจาก Discord ใหม่ทุกครั้ง เพราะบอทไม่ได้รับแจ้งเมื่อมีคนเข้าเซิร์ฟเวอร์หรือได้ role
   */
  async function outsiders(
    channel: GuildTextBasedChannel,
  ): Promise<string | null> {
    const { guild } = channel;
    if (guild.ownerId !== config.ownerId) return "เจ้าของเซิร์ฟเวอร์";
    const { approximateMemberCount } = await guild.fetch();
    if (Math.max(guild.memberCount, approximateMemberCount ?? 0) <= 2)
      return null;
    if (canView(channel, guild.roles.everyone)) return "ทุกคนในเซิร์ฟเวอร์";

    const known = [config.ownerId, client.user!.id];
    const parent = channel.isThread() ? channel.parent : channel;
    const added = parent?.permissionOverwrites.cache.some(
      ({ id, type, allow }) =>
        type === OverwriteType.Member &&
        !known.includes(id) &&
        allow.has(PermissionFlagsBits.ViewChannel),
    );
    if (added) return "คนที่เพิ่มไว้ในห้อง";

    const roles = guild.roles.cache.filter((role) => canView(channel, role));
    if (!roles.size) return null;
    const [holders, ...members] = await Promise.all([
      guild.roles.fetchMemberCounts(),
      ...known.map((user) => guild.members.fetch({ user, force: true })),
    ]);
    const open = roles.find(
      ({ id }) =>
        (holders.get(id) ?? Infinity) >
        members.filter((member) => member.roles.cache.has(id)).length,
    );
    return open ? `คนใน role ${plain(open.name)}` : null;
  }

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
    if (everyoneSees(channel)) warnSeenBy("ทุกคนในเซิร์ฟเวอร์", channel);
  }

  const everyoneSees = (channel: GuildTextBasedChannel) =>
    channel.guild.memberCount > 2 &&
    canView(channel, channel.guild.roles.everyone);
  const warnSeenBy = (who: string, channel: GuildTextBasedChannel) =>
    console.warn(
      `คำเตือน: ${who} เห็นห้อง #${channel.name} รวมถึงข้อมูลการเงินในห้อง ควรตั้งเป็นห้องส่วนตัว`,
    );

  /** เตือนเรื่องเพื่อนรายคนหรือราย role ซึ่ง checkPermissions ไม่เห็น ถาม Discord ไม่ได้ก็ไม่ขวางการเปิดบอท */
  async function warnOutsiders(channel: GuildTextBasedChannel): Promise<void> {
    if (everyoneSees(channel)) return;
    try {
      const who = await outsiders(channel);
      if (who) warnSeenBy(who, channel);
    } catch (error) {
      console.warn(
        `ตรวจไม่ได้ว่าใครเห็นห้อง #${channel.name}: ${describeError(error)}`,
      );
    }
  }
  const canAttach = (channel: GuildTextBasedChannel) =>
    channel.permissionsFor(client.user!)?.has(PermissionFlagsBits.AttachFiles);

  return {
    slipChannel,
    slipMessageUrl,
    summaryChannel,
    checkPermissions,
    canAttach,
    outsiders,
    warnOutsiders,
  };
}
export type Rooms = ReturnType<typeof createRooms>;
