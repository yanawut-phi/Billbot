import {
  DiscordAPIError,
  RESTJSONErrorCodes,
  type ButtonInteraction,
  type GuildTextBasedChannel,
} from "discord.js";
import { mailFileOf } from "./mail-source";
import type { SerialQueue } from "./queue";
import type { SlipFlow } from "./slip-flow";

const IMAGE_GONE = {
  content: "ไม่มีรูปนี้ในข้อความแล้ว ส่งรูปมาใหม่ได้เลย",
  components: [],
};
/** คงปุ่มไว้ให้กดใหม่หลังแก้ค่าแล้ว เจอเมื่อเปิดบอทไว้สองที่แล้วตั้งค่าไม่เหมือนกัน */
const NOT_READING_MAIL = {
  content:
    "บอทที่เปิดอยู่ไม่ได้อ่านอีเมลจาก webhook นี้ ตรวจค่า `MAIL_WEBHOOK_ID` ของบอท เปิดบอทใหม่ แล้วกดอีกครั้ง",
};

type RetryDeps = {
  queue: SerialQueue;
  slipChannel: () => Promise<Pick<GuildTextBasedChannel, "messages">>;
  logError: (error: unknown) => void;
};
type Target = { messageId: string; attachmentId?: string; apart?: boolean };

/** ปุ่มที่กลับไปอ่านไฟล์ในข้อความเดิมอีกครั้ง */
export function createRetry(
  { queue, slipChannel, logError }: RetryDeps,
  { processMessage }: Pick<SlipFlow, "processMessage">,
) {
  const retrying = new Set<string>();

  return async (
    interaction: ButtonInteraction,
    { messageId, attachmentId, apart }: Target,
  ): Promise<void> => {
    if (retrying.has(interaction.customId)) {
      await interaction.deferUpdate();
      return;
    }
    retrying.add(interaction.customId);
    try {
      // คงปุ่มไว้ ถ้าบอทดับกลางทางจะได้กดใหม่ได้
      await interaction.update({ content: "กำลังลองอ่านใหม่…" });
      const problem = await queue.add(async () => {
        const channel = await slipChannel();
        // ลิงก์ไฟล์ของ Discord หมดอายุ จึงไม่ใช้ข้อความที่จำไว้
        const original = await channel.messages.fetch({
          message: messageId,
          force: true,
        });
        if (await processMessage(original, { attachmentId, apart }))
          return null;
        return mailFileOf(original) ? NOT_READING_MAIL : IMAGE_GONE;
      });
      if (problem) await interaction.message.edit(problem);
      else await interaction.message.delete().catch(logError);
    } catch (error) {
      const deleted =
        error instanceof DiscordAPIError &&
        error.code === RESTJSONErrorCodes.UnknownMessage;
      if (!deleted) logError(error);
      await interaction.message.edit(
        deleted
          ? {
              content: "ข้อความที่มีรูปถูกลบไปแล้ว ส่งรูปมาใหม่ได้เลย",
              components: [],
            }
          : { content: "ลองใหม่ไม่สำเร็จ รอสักครู่แล้วกดอีกครั้ง" },
      );
    } finally {
      retrying.delete(interaction.customId);
    }
  };
}
