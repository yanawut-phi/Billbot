import {
  AttachmentBuilder,
  DiscordAPIError,
  MessageFlags,
  RESTJSONErrorCodes,
  type Attachment,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildTextBasedChannel,
  type Interaction,
  type Message,
  type MessageCreateOptions,
  type ModalSubmitInteraction,
} from "discord.js";
import { isCategory, isTxType } from "../lib/categories";
import { parseDateInput } from "../lib/dates";
import type { Db } from "../lib/db/client";
import { parseBaht } from "../lib/money";
import { MAX_IMAGE_BYTES, sniffImage } from "../lib/slips/image";
import {
  ingestSlip,
  SlipUnreadableError,
  type IngestResult,
} from "../lib/slips/ingest";
import {
  explainAiError,
  type SlipImage,
  type SlipReader,
} from "../lib/slips/read";
import { cleanText } from "../lib/text";
import {
  deleteTransaction,
  getTransaction,
  updateTransaction,
} from "../lib/transactions";
import type { Config } from "./config";
import type { SerialQueue } from "./queue";
import { confirmDelete, editModal, retryRow, txMessage } from "./ui";

export type HandlerDeps = {
  db: Db;
  config: Pick<Config, "ownerId" | "channelId" | "ownerNames">;
  queue: SerialQueue;
  readSlip: SlipReader;
  slipChannel: () => Promise<Pick<GuildTextBasedChannel, "send" | "messages">>;
  logError: (error: unknown) => void;
  fetch?: typeof fetch;
};

type Reply = Pick<MessageCreateOptions, "content" | "embeds" | "components">;

/** ไฟล์ที่ลองใหม่กี่ครั้งก็ไม่ได้ผล จึงไม่ต้องมีปุ่มลองใหม่ */
class UnsupportedFileError extends SlipUnreadableError {}

const GONE = { content: "รายการนี้ถูกลบไปแล้ว", embeds: [], components: [] };
const isImage = (a: Attachment) =>
  a.contentType?.startsWith("image/") ??
  /\.(jpe?g|png|webp|gif|heic)$/i.test(a.name);

/** รวมรูปในข้อความที่ส่งต่อมาจากห้องอื่น ซึ่ง Discord แยกเก็บไว้ต่างหาก */
const imagesIn = (message: Message) =>
  [
    message.attachments,
    ...(message.messageSnapshots?.map((s) => s.attachments) ?? []),
  ]
    .flatMap((c) => [...c.values()])
    .filter(isImage);

export function createHandlers(deps: HandlerDeps) {
  const { db, config, queue, logError } = deps;
  const download = deps.fetch ?? fetch;
  const retrying = new Set<string>();

  async function load(attachment: Attachment): Promise<SlipImage> {
    if (attachment.size > MAX_IMAGE_BYTES)
      throw new UnsupportedFileError("รูปใหญ่เกิน 7 MB ลองส่งเป็นภาพหน้าจอแทน");
    const response = await download(attachment.url, {
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`ดาวน์โหลดรูปไม่สำเร็จ (${response.status})`);
    const data = Buffer.from(await response.arrayBuffer());
    const mediaType = sniffImage(data);
    if (!mediaType)
      throw new UnsupportedFileError("รองรับเฉพาะรูป JPG, PNG และ WebP");
    return { data, mediaType };
  }

  const ingest = (
    attachment: Attachment,
    image: SlipImage,
    sentAt: Date,
    messageUrl: string | null,
    note: string | null,
  ) =>
    ingestSlip(db, deps.readSlip, {
      attachmentId: attachment.id,
      image,
      sentAt,
      messageUrl,
      note,
      ownerNames: config.ownerNames,
    });

  function resultMessage(result: IngestResult): Reply {
    switch (result.kind) {
      case "saved":
        return txMessage(
          result.tx,
          result.dateGuessed
            ? "อ่านวันที่บนสลิปไม่ออก เลยใช้เวลาที่ส่งรูปแทน กดแก้ไขถ้าไม่ตรง"
            : undefined,
        );
      case "duplicate":
        return txMessage(result.tx, "สลิปนี้บันทึกไว้แล้ว ไม่ได้บันทึกซ้ำ");
      case "not_slip":
        return { content: "รูปนี้ไม่ใช่สลิปโอนเงิน เลยไม่ได้บันทึก" };
      case "already_processed":
        return result.tx
          ? txMessage(result.tx, "บันทึกรูปนี้ไว้แล้ว")
          : { content: "รูปนี้อ่านไปแล้ว" };
    }
  }

  function explain(error: unknown): string {
    if (error instanceof SlipUnreadableError) return error.message;
    const aiProblem = explainAiError(error);
    if (aiProblem) return aiProblem;
    logError(error);
    return "อ่านสลิปไม่สำเร็จ ดูรายละเอียดได้ในหน้าต่างที่รันบอท";
  }

  /** ตอบไม่ได้เพราะข้อความผิดรูปแบบ ลองใหม่ก็ไม่ผ่าน จึงข้าม ส่วนเน็ตหลุดหรือไม่มีสิทธิ์ให้โยนต่อเพื่อกลับมาทำใหม่ */
  async function replyTo(message: Message, body: Reply): Promise<void> {
    try {
      await message.reply({ ...body, failIfNotExists: false });
    } catch (error) {
      if (!(error instanceof DiscordAPIError) || error.status !== 400)
        throw error;
      logError(error);
    }
  }

  /** manual คือกดลองใหม่เอง จึงตอบทุกกรณี ปกติรูปที่ไม่ใช่สลิปจะข้ามไปเงียบๆ */
  async function processMessage(
    message: Message,
    manual?: { attachmentId?: string },
  ): Promise<void> {
    if (
      message.author.id !== config.ownerId ||
      message.channelId !== config.channelId
    )
      return;
    for (const attachment of imagesIn(message)) {
      if (manual?.attachmentId && attachment.id !== manual.attachmentId)
        continue;
      let body: Reply;
      try {
        const result = await ingest(
          attachment,
          await load(attachment),
          message.createdAt,
          message.url,
          message.content,
        );
        const silent =
          result.kind === "not_slip" ||
          (result.kind === "already_processed" && !result.tx);
        if (silent && !manual) continue;
        body = resultMessage(result);
      } catch (error) {
        const components =
          error instanceof UnsupportedFileError
            ? []
            : retryRow(message.id, attachment.id);
        body = { content: explain(error), components };
      }
      await replyTo(message, body);
    }
  }

  async function slipCommand(
    interaction: ChatInputCommandInteraction,
  ): Promise<void> {
    if (interaction.channelId !== config.channelId) {
      await interaction.reply({
        content: `ใช้คำสั่งนี้ในห้อง <#${config.channelId}>`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const attachment = interaction.options.getAttachment("image", true);
    const note = interaction.options.getString("note");
    await interaction.deferReply();
    await queue.add(async () => {
      let body: Reply & { files?: AttachmentBuilder[] };
      let savedId: string | undefined;
      try {
        const image = await load(attachment);
        const result = await ingest(
          attachment,
          image,
          interaction.createdAt,
          null,
          note,
        );
        body = resultMessage(result);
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
        body = { content: `${explain(error)}\nส่งคำสั่ง /slip ใหม่เพื่อลองอีกครั้ง` };
      }
      const reply = await interaction
        .editReply(body)
        .catch(async (error: unknown) => {
          // คำสั่งหมดอายุใน 15 นาที ถ้าคิวยาวเกินนั้นให้ส่งเป็นข้อความธรรมดาแทน
          logError(error);
          return (await deps.slipChannel()).send(body);
        });
      if (savedId)
        await updateTransaction(db, savedId, { messageUrl: reply.url });
    });
  }

  async function onRetry(
    interaction: ButtonInteraction,
    messageId: string,
    attachmentId?: string,
  ): Promise<void> {
    if (retrying.has(interaction.customId)) {
      await interaction.deferUpdate();
      return;
    }
    retrying.add(interaction.customId);
    try {
      // คงปุ่มไว้ ถ้าบอทดับกลางทางจะได้กดใหม่ได้
      await interaction.update({ content: "กำลังลองอ่านใหม่…" });
      await queue.add(async () => {
        const original = await (
          await deps.slipChannel()
        ).messages.fetch(messageId);
        await processMessage(original, { attachmentId });
      });
      await interaction.message.delete().catch(logError);
    } catch (error) {
      const deleted =
        error instanceof DiscordAPIError &&
        error.code === RESTJSONErrorCodes.UnknownMessage;
      if (!deleted) logError(error);
      await interaction.message.edit(
        deleted
          ? { content: "ข้อความที่มีรูปถูกลบไปแล้ว ส่งรูปมาใหม่ได้เลย", components: [] }
          : { content: "ลองใหม่ไม่สำเร็จ รอสักครู่แล้วกดอีกครั้ง" },
      );
    } finally {
      retrying.delete(interaction.customId);
    }
  }

  async function onButton(interaction: ButtonInteraction): Promise<void> {
    const [action, id = "", extra] = interaction.customId.split(":");
    if (action === "retry") return onRetry(interaction, id, extra);

    // หน้าต่างแก้ไขต้องเปิดภายใน 3 วินาที จึง defer ก่อนไม่ได้
    if (action === "edit") {
      const tx = await getTransaction(db, id);
      if (tx) await interaction.showModal(editModal(tx));
      else await interaction.update(GONE);
      return;
    }

    await interaction.deferUpdate();
    if (action === "delete-yes") {
      await deleteTransaction(db, id);
      await interaction.editReply({ ...GONE, content: "ลบรายการแล้ว" });
      return;
    }
    const type = action?.startsWith("type-") ? action.slice(5) : null;
    const tx =
      type && isTxType(type)
        ? await updateTransaction(db, id, { type })
        : await getTransaction(db, id);
    if (!tx) await interaction.editReply(GONE);
    else if (action === "delete")
      await interaction.editReply({ components: confirmDelete(id) });
    else await interaction.editReply(txMessage(tx));
  }

  async function onModal(interaction: ModalSubmitInteraction): Promise<void> {
    const [action, id = ""] = interaction.customId.split(":");
    if (action !== "save") return;
    const fields = interaction.fields;
    const reject = (problem: string) =>
      interaction.reply({
        content: `${problem} (ยังไม่ได้แก้ไข)`,
        flags: MessageFlags.Ephemeral,
      });

    const type = fields.getStringSelectValues("type")[0] ?? "";
    const category = fields.getStringSelectValues("category")[0] ?? "";
    if (!isTxType(type) || !isCategory(category))
      return void (await reject("ประเภทหรือหมวดหมู่ไม่ถูกต้อง"));
    const amountSatang = parseBaht(fields.getTextInputValue("amount"));
    if (amountSatang === null)
      return void (await reject("จำนวนเงินไม่ถูกต้อง ใส่เป็นตัวเลข เช่น 1,250.50"));
    const occurredAt = parseDateInput(fields.getTextInputValue("date"));
    if (!occurredAt)
      return void (await reject(
        "วันเวลาไม่ถูกต้องหรือเป็นวันในอนาคต ใส่แบบ 30/12/2569 14:05",
      ));

    await interaction.deferUpdate();
    const note = cleanText(fields.getTextInputValue("note"), 200);
    const tx = await updateTransaction(db, id, {
      type,
      category,
      amountSatang,
      occurredAt,
      note,
    });
    await interaction.editReply(tx ? txMessage(tx) : GONE);
  }

  async function route(interaction: Interaction): Promise<void> {
    if (!interaction.isRepliable()) return;
    if (interaction.user.id !== config.ownerId) {
      await interaction.reply({
        content: "บอทนี้ใช้ได้เฉพาะเจ้าของ",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (interaction.isChatInputCommand() && interaction.commandName === "slip")
      await slipCommand(interaction);
    else if (interaction.isButton()) await onButton(interaction);
    else if (interaction.isModalSubmit()) await onModal(interaction);
  }

  /** ไม่โยน error ออกไป และบอกเจ้าของเสมอเมื่อทำไม่สำเร็จ ไม่ให้กดแล้วเงียบ */
  async function onInteraction(interaction: Interaction): Promise<void> {
    try {
      await route(interaction);
    } catch (error) {
      logError(error);
      if (!interaction.isRepliable()) return;
      const notice = {
        content: "ทำรายการไม่สำเร็จ ลองใหม่อีกครั้ง",
        flags: MessageFlags.Ephemeral,
      } as const;
      await (
        interaction.deferred || interaction.replied
          ? interaction.followUp(notice)
          : interaction.reply(notice)
      ).catch(logError);
    }
  }

  return { processMessage, onInteraction };
}
