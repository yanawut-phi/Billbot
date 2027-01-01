import {
  DiscordAPIError,
  type Message,
  type MessageCreateOptions,
} from "discord.js";

export type Reply = Pick<
  MessageCreateOptions,
  "content" | "embeds" | "components"
>;

/** แยกจากข้อผิดพลาดของ Gemini ซึ่งใช้ชื่อ TimeoutError เหมือนกัน */
export class DownloadError extends Error {}

/** โหลดไฟล์แนบจาก Discord what คือสิ่งที่โหลด ใช้บอกเจ้าของเมื่อไม่สำเร็จ */
export async function downloadFile(
  send: typeof fetch,
  url: string,
  what: string,
): Promise<Buffer> {
  try {
    const response = await send(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`สถานะ ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  } catch (cause) {
    throw new DownloadError(`โหลด${what}จาก Discord ไม่สำเร็จ`, { cause });
  }
}

/** ตอบไม่ได้เพราะข้อความผิดรูปแบบ ลองใหม่ก็ไม่ผ่าน จึงข้าม ส่วนเน็ตหลุดหรือไม่มีสิทธิ์ให้โยนต่อเพื่อกลับมาทำใหม่ */
export async function replyTo(
  message: Message,
  body: Reply,
  logError: (error: unknown) => void,
): Promise<void> {
  try {
    await message.reply({ ...body, failIfNotExists: false });
  } catch (error) {
    if (!(error instanceof DiscordAPIError) || error.status !== 400)
      throw error;
    logError(error);
  }
}
