import {
  AttachmentBuilder,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import type { Db } from "../lib/db/client";
import { NOTE_MAX, updateTransaction } from "../lib/transactions";
import type { SerialQueue } from "./queue";
import type { Reply } from "./messages";
import type { SlipFlow } from "./slip-flow";

export const slipCommandDefinition = new SlashCommandBuilder()
  .setName("slip")
  .setDescription("บันทึกสลิปโอนเงิน")
  .addAttachmentOption((o) =>
    o.setName("image").setDescription("รูปสลิป").setRequired(true),
  )
  .addStringOption((o) =>
    o.setName("note").setDescription("โน้ตเพิ่มเติม").setMaxLength(NOTE_MAX),
  );

type Body = Reply & { files?: AttachmentBuilder[] };
type SlipCommandDeps = {
  db: Db;
  queue: SerialQueue;
  flow: SlipFlow;
  deliver: (
    interaction: ChatInputCommandInteraction,
    body: Body,
  ) => Promise<{ url: string }>;
  logError: (error: unknown) => void;
};

/** /slip */
export function createSlipCommand({
  db,
  queue,
  flow,
  deliver,
  logError,
}: SlipCommandDeps) {
  return async (interaction: ChatInputCommandInteraction): Promise<void> => {
    const attachment = interaction.options.getAttachment("image", true);
    const note = interaction.options.getString("note");
    await interaction.deferReply();
    await queue.add(async () => {
      let body: Body;
      let savedId: string | undefined;
      try {
        const image = await flow.load(attachment);
        const result = await flow.ingest(
          attachment,
          image,
          interaction.createdAt,
          null,
          note,
        );
        body = flow.resultMessage(result);
        if (result.kind === "saved") {
          savedId = result.tx.id;
          // รูปจากคำสั่ง / ไม่แสดงในห้อง จึงแนบกลับไปเพื่อให้เปิดดูจากเว็บได้
          body.files = [
            new AttachmentBuilder(image.data, {
              name: `slip.${image.mediaType.split("/")[1]}`,
            }),
          ];
        }
      } catch (error) {
        body = {
          content: `${flow.explain(error)}\nส่งคำสั่ง /slip ใหม่เพื่อลองอีกครั้ง`,
        };
      }
      try {
        const reply = await deliver(interaction, body);
        if (savedId)
          await updateTransaction(db, savedId, { messageUrl: reply.url });
      } catch (error) {
        // บันทึกแล้ว ถ้าตอบหรือใส่ลิงก์สลิปไม่ได้ ห้ามบอกว่าไม่สำเร็จ เพราะจะทำให้ส่งซ้ำ
        if (!savedId) throw error;
        logError(error);
      }
    });
  };
}
