import {
  DiscordAPIError,
  type Attachment,
  type Message,
  type MessageCreateOptions,
} from "discord.js";
import type { Db } from "../lib/db/client";
import { explainAiError } from "../lib/gemini";
import { MAX_IMAGE_BYTES, sniffImage } from "../lib/slips/image";
import {
  ingestSlip,
  SlipUnreadableError,
  type IngestResult,
} from "../lib/slips/ingest";
import type { SlipImage, SlipReader } from "../lib/slips/read";
import type { Config } from "./config";
import { retryRow, txMessage } from "./ui";

export type SlipFlowDeps = {
  db: Db;
  config: Pick<Config, "ownerId" | "channelId" | "ownerNames">;
  readSlip: SlipReader;
  logError: (error: unknown) => void;
  fetch?: typeof fetch;
};

export type Reply = Pick<
  MessageCreateOptions,
  "content" | "embeds" | "components"
>;

/** ไฟล์ที่ลองใหม่กี่ครั้งก็ไม่ได้ผล จึงไม่ต้องมีปุ่มลองใหม่ */
class UnsupportedFileError extends SlipUnreadableError {}
/** แยกจากข้อผิดพลาดของ Gemini ซึ่งใช้ชื่อ TimeoutError เหมือนกัน */
class DownloadError extends Error {}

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

/** จากรูปใน Discord จนได้ข้อความตอบกลับ: ดาวน์โหลด อ่าน บันทึก และตอบ */
export function createSlipFlow(deps: SlipFlowDeps) {
  const { db, config, logError } = deps;
  const download = deps.fetch ?? fetch;

  async function downloadImage(url: string): Promise<Buffer> {
    try {
      const response = await download(url, {
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error(`สถานะ ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (cause) {
      throw new DownloadError("โหลดรูปจาก Discord ไม่สำเร็จ", { cause });
    }
  }

  async function load(attachment: Attachment): Promise<SlipImage> {
    if (attachment.size > MAX_IMAGE_BYTES)
      throw new UnsupportedFileError("รูปใหญ่เกิน 7 MB ลองส่งเป็นภาพหน้าจอแทน");
    const data = await downloadImage(attachment.url);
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
    reread = false,
  ) =>
    ingestSlip(db, deps.readSlip, {
      attachmentId: attachment.id,
      image,
      sentAt,
      messageUrl,
      note,
      ownerNames: config.ownerNames,
      reread,
    });

  function resultMessage(result: IngestResult): Reply {
    switch (result.kind) {
      case "saved":
        return txMessage(
          result.tx,
          [
            result.dateGuessed &&
              "อ่านวันที่บนสลิปไม่ออก เลยใช้เวลาที่ส่งรูปแทน กดแก้ไขถ้าไม่ตรง",
            result.remembered &&
              `ใช้หมวด${result.tx.category} ตามที่คุณเคยแก้ให้ผู้รับนี้`,
          ]
            .filter(Boolean)
            .join("\n"),
        );
      case "duplicate":
        return txMessage(result.tx, "สลิปนี้บันทึกไว้แล้ว ไม่ได้บันทึกซ้ำ");
      case "not_slip":
        return {
          content:
            "รูปนี้ดูไม่ใช่สลิปโอนเงิน เลยไม่ได้บันทึก ถ้าเป็นสลิปจริง ลองอ่านใหม่หรือส่งรูปที่ชัดกว่านี้",
        };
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
    if (error instanceof DownloadError)
      return `${error.message} เช็กอินเทอร์เน็ตแล้วลองใหม่`;
    return "อ่านสลิปไม่สำเร็จ ดูสาเหตุได้ใน log ของบอท";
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

  /**
   * manual คือเจ้าของกดลองใหม่เอง จึงอ่านรูปที่เคยมองว่าไม่ใช่สลิปอีกครั้ง
   * คืน false ถ้าไม่มีรูปให้อ่านในข้อความนี้
   */
  async function processMessage(
    message: Message,
    manual?: { attachmentId?: string },
  ): Promise<boolean> {
    if (
      message.author.id !== config.ownerId ||
      message.channelId !== config.channelId
    )
      return false;
    let found = false;
    for (const attachment of imagesIn(message)) {
      if (manual?.attachmentId && attachment.id !== manual.attachmentId)
        continue;
      found = true;
      let body: Reply;
      try {
        const result = await ingest(
          attachment,
          await load(attachment),
          message.createdAt,
          message.url,
          message.content,
          !!manual,
        );
        if (result.kind === "already_processed" && !result.tx && !manual)
          continue;
        body = resultMessage(result);
        if (result.kind === "not_slip")
          body.components = retryRow(message.id, attachment.id);
      } catch (error) {
        const components =
          error instanceof UnsupportedFileError
            ? []
            : retryRow(message.id, attachment.id);
        body = { content: explain(error), components };
      }
      await replyTo(message, body);
    }
    return found;
  }

  return { load, ingest, resultMessage, explain, processMessage };
}
export type SlipFlow = ReturnType<typeof createSlipFlow>;
