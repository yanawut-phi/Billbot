import type { Attachment, Message } from "discord.js";
import type { Db } from "../lib/db/client";
import { explainAiError } from "../lib/gemini";
import { MAX_IMAGE_BYTES, sniffImage } from "../lib/slips/image";
import {
  ingestSlip,
  SlipUnreadableError,
  type IngestInput,
  type IngestResult,
} from "../lib/slips/ingest";
import type { SlipImage, SlipReader } from "../lib/slips/read";
import type { Config } from "./config";
import { downloadFile, DownloadError, replyTo, type Reply } from "./messages";
import { apartRow, retryRow, txMessage } from "./ui";

export type SlipFlowDeps = {
  db: Db;
  config: Pick<Config, "ownerId" | "channelId" | "ownerNames">;
  readSlip: SlipReader;
  logError: (error: unknown) => void;
  fetch?: typeof fetch;
};

/** ไฟล์ที่ลองใหม่กี่ครั้งก็ไม่ได้ผล จึงไม่ต้องมีปุ่มลองใหม่ */
class UnsupportedFileError extends SlipUnreadableError {}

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

  async function load(attachment: Attachment): Promise<SlipImage> {
    if (attachment.size > MAX_IMAGE_BYTES)
      throw new UnsupportedFileError("รูปใหญ่เกิน 7 MB ลองส่งเป็นภาพหน้าจอแทน");
    const data = await downloadFile(deps.fetch ?? fetch, attachment.url, "รูป");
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
    options: Pick<IngestInput, "reread" | "apart"> = {},
  ) =>
    ingestSlip(db, deps.readSlip, {
      attachmentId: attachment.id,
      image,
      sentAt,
      messageUrl,
      note,
      ownerNames: config.ownerNames,
      ...options,
    });

  /** apart คือปุ่มให้บันทึกสลิปนี้แยก ไม่มีเมื่อกลับไปอ่านรูปเดิมไม่ได้ */
  function resultMessage(
    result: IngestResult,
    apart?: ReturnType<typeof apartRow>,
  ): Reply {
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
      case "from_mail": {
        const body = txMessage(
          result.tx,
          [
            "อาจเป็นรายการเดียวกับที่บันทึกจากอีเมลไว้แล้ว จึงยังไม่ได้บันทึกสลิปนี้",
            apart
              ? 'ถ้าเป็นคนละรายการ กด "บันทึกแยก"'
              : "ถ้าเป็นคนละรายการ ส่งรูปนี้ในห้องโดยไม่ใช้ /slip แล้วกดปุ่มที่ขึ้นมา",
          ].join("\n"),
        );
        if (apart) body.components.push(apart);
        return body;
      }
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

  /**
   * manual คือเจ้าของกดลองใหม่เอง จึงอ่านรูปที่เคยมองว่าไม่ใช่สลิปอีกครั้ง
   * คืน false ถ้าไม่มีรูปให้อ่านในข้อความนี้
   */
  async function processMessage(
    message: Message,
    manual?: { attachmentId?: string; apart?: boolean },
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
          { reread: !!manual, apart: manual?.apart },
        );
        if (result.kind === "already_processed" && !result.tx && !manual)
          continue;
        body = resultMessage(result, apartRow(message.id, attachment.id));
        if (result.kind === "not_slip")
          body.components = retryRow(message.id, attachment.id);
      } catch (error) {
        const components =
          error instanceof UnsupportedFileError
            ? []
            : retryRow(message.id, attachment.id);
        body = { content: explain(error), components };
      }
      await replyTo(message, body, logError);
    }
    return found;
  }

  return { load, ingest, resultMessage, explain, processMessage };
}
export type SlipFlow = ReturnType<typeof createSlipFlow>;
