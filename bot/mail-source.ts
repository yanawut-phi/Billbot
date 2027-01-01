import type { Attachment, Message } from "discord.js";
import type { Config } from "./config";

/** ชื่อไฟล์และคำขึ้นต้นต้องตรงกับ scripts/gmail/Code.gs */
const MAIL_FILE = /^mail-(\w{1,64})\.txt$/;
const STATUS = /^(?:heartbeat|skipped-otp|unverified)\b/;

/** ไฟล์อีเมลในข้อความและ id ของอีเมลฉบับนั้น */
export function mailFileOf(
  message: Message,
): { file: Attachment; mailId: string } | null {
  for (const file of message.attachments.values()) {
    const mailId = MAIL_FILE.exec(file.name)?.[1];
    if (mailId) return { file, mailId };
  }
  return null;
}

/** ข้อความบอกว่าสคริปต์ยังทำงาน ไม่มีอีเมล */
export const isStatus = (message: Message): boolean =>
  STATUS.test(message.content);

/** ตัดสินว่าข้อความไหนมาจากสคริปต์ Gmail ของเจ้าของ */
export function createMailSource({
  channelId,
  mailWebhookId,
}: Pick<Config, "channelId"> & Partial<Pick<Config, "mailWebhookId">>) {
  let warned = false;

  /** ลิงก์ webhook เป็นความลับระหว่างเจ้าของกับสคริปต์ id ที่ตรงกันจึงแปลว่ามาจากสคริปต์ */
  const accepts = (message: Message): boolean =>
    !!mailWebhookId &&
    message.webhookId === mailWebhookId &&
    message.channelId === channelId;

  /** เรียกกับข้อความที่ accepts ไม่รับ ถ้าหน้าตาเหมือนมาจากสคริปต์ แปลว่าน่าจะใส่ id ผิดตัว บอกครั้งเดียวและไม่อ่านไฟล์ */
  function checkWebhook(message: Message): void {
    if (warned || !mailWebhookId) return;
    if (!message.webhookId || message.channelId !== channelId) return;
    if (!mailFileOf(message) && !isStatus(message)) return;
    warned = true;
    console.warn(
      "คำเตือน: มีข้อความจากสคริปต์อ่านอีเมลในห้องสลิป แต่ MAIL_WEBHOOK_ID ไม่ตรงกับ webhook ที่ส่งมา บอทจึงไม่อ่าน ตรวจค่าใน .env แล้วเปิดบอทใหม่",
    );
  }

  return { accepts, checkWebhook };
}
