import {
  DiscordAPIError,
  RESTJSONErrorCodes,
  type Attachment,
  type GuildTextBasedChannel,
  type Message,
} from "discord.js";
import type { Db } from "../lib/db/client";
import type { BankMailRow } from "../lib/db/schema";
import { explainAiError } from "../lib/gemini";
import type { MailReading, MailTransaction } from "../lib/mail/check";
import { parseMailFile } from "../lib/mail/file";
import type { MailReader } from "../lib/mail/read";
import { interpretMails } from "../lib/mail/split";
import {
  getMails,
  needsReading,
  waitingMails,
  watchMail,
} from "../lib/mail/store";
import type { Config } from "./config";
import { markAlive, startListening } from "./mail-alive";
import { mailMessage } from "./mail-message";
import { createMailSource, isStatus, mailFileOf } from "./mail-source";
import { downloadFile, DownloadError, replyTo, type Reply } from "./messages";
import { retryRow } from "./ui";

export type MailFlowDeps = {
  db: Db;
  config: Pick<Config, "channelId" | "ownerNames" | "ownAccounts"> &
    Partial<Pick<Config, "mailWebhookId">>;
  readMail: MailReader;
  /** มีฉบับที่ยังอ่านไม่ได้ ให้นัดเรียก readWaitingMails */
  onWaiting: () => void;
  /** กำลังปิดบอท ไม่ต้องเริ่มอ่านฉบับถัดไป */
  isStopping: () => boolean;
  slipChannel: () => Promise<Pick<GuildTextBasedChannel, "messages">>;
  logError: (error: unknown) => void;
  fetch?: typeof fetch;
};

/** สคริปต์ตัดเนื้ออีเมลที่ 20,000 ตัว ซึ่งเป็นภาษาไทยได้ไม่เกินราว 60 KB */
const MAX_FILE_BYTES = 200_000;
/** โควตาฟรีของ Gemini นับเป็นรายนาที */
const AI_PAUSE_MS = 60_000;

/** waiting คืออ่านไม่ได้เพราะเรื่องชั่วคราวหรือค่าตั้งผิด อ่านใหม่ได้เองเมื่อแก้แล้ว */
type Attempt = [
  MailReading | { kind: "waiting"; reason: string },
  ...MailTransaction[],
];
type Outcome = "ignored" | "done" | "waiting";

const unreadable = (reason: string): MailReading => ({
  kind: "unreadable",
  reason,
});

/** จากไฟล์อีเมลในห้องสลิปจนได้ข้อความตอบกลับ แจ้งอย่างเดียว ไม่แตะรายการเงิน */
export function createMailFlow(deps: MailFlowDeps) {
  const { db, config, logError } = deps;
  const accounts = config.ownAccounts;
  const source = createMailSource(config);
  /** AI เพิ่งตอบไม่ได้ ฉบับใหม่ก่อนถึงเวลานี้รอไปเลย สลิปที่ตามมาจะได้ไม่ต้องรอ AI ทีละฉบับ */
  let paused = { until: 0, reason: "" };

  async function read(file: Attachment, mailId: string): Promise<Attempt> {
    if (file.size > MAX_FILE_BYTES) return [unreadable("ไฟล์ใหญ่ผิดปกติ")];
    try {
      const content = await downloadFile(
        deps.fetch ?? fetch,
        file.url,
        "ไฟล์อีเมล",
      );
      const mail = parseMailFile(content.toString("utf8"));
      if (mail?.id !== mailId) return [unreadable("ไฟล์จากสคริปต์ไม่ครบ")];
      if (!mail.text.trim()) return [unreadable("ไม่มีข้อความในอีเมล")];
      const readings = await interpretMails(
        mail,
        deps.readMail,
        config.ownerNames,
      );
      paused.until = 0;
      return readings;
    } catch (error) {
      if (error instanceof DownloadError)
        return [{ kind: "waiting", reason: error.message }];
      const reason = explainAiError(error);
      if (reason) {
        paused = { until: Date.now() + AI_PAUSE_MS, reason };
        return [{ kind: "waiting", reason }];
      }
      logError(error);
      return [unreadable("AI ตอบกลับมาไม่สมบูรณ์")];
    }
  }

  function describe(
    [reading, ...others]: Attempt,
    retry: Reply["components"],
  ): Reply {
    switch (reading.kind) {
      case "transaction":
        return mailMessage([reading, ...others], accounts);
      case "not_transaction":
        return { content: "ทดสอบ: อีเมลฉบับนี้ไม่ใช่รายการเงิน" };
      case "unreadable":
        return {
          content: `อ่านอีเมลฉบับนี้ไม่ออก: ${reading.reason}`,
          components: retry,
        };
      case "waiting":
        return {
          content: `ยังไม่ได้อ่านอีเมลฉบับนี้ บอทจะลองใหม่เอง\n${reading.reason}`,
          components: retry,
        };
    }
  }

  /** ตอบจากที่จำไว้ในฐานข้อมูล ซึ่งไม่มีเหตุผลที่อ่านไม่ออกและหมวด */
  function recall(mails: BankMailRow[], retry: Reply["components"]): Reply {
    const items = mails.flatMap((mail) => {
      const { direction, amountSatang, occurredAt, bank } = mail;
      if (!direction || !amountSatang || !occurredAt || !bank) return [];
      return {
        direction,
        amountSatang,
        occurredAt,
        bank,
        timeGuessed: mail.timeGuessed,
        ownAccount: mail.ownAccount,
        counterparty: {
          account: mail.counterAccount,
          name: mail.counterName,
          bank: mail.counterBank,
        },
        category: null,
      };
    });
    if (items.length > 0) return mailMessage(items, accounts);
    return describe(
      [
        mails[0]?.outcome === "not_transaction"
          ? { kind: "not_transaction" }
          : unreadable("กดปุ่มเพื่อดูสาเหตุอีกครั้ง"),
      ],
      retry,
    );
  }

  async function handle(message: Message, manual: boolean): Promise<Outcome> {
    const found = mailFileOf(message);
    if (!found && !isStatus(message)) return "ignored";
    await markAlive(db, message.createdAt);
    if (!found) return "ignored";

    const { file, mailId } = found;
    const ref = { mailId, messageId: message.id };
    const retry = retryRow(message.id, file.id);
    const seen = await getMails(db, mailId);
    const [known] = seen;
    if (known && !needsReading(known, manual)) {
      // ข้อความเดิมกลับมาอีกแปลว่ารอบก่อนจำแล้วแต่ตอบไม่ทัน ส่วนข้อความใหม่คือสคริปต์ส่งซ้ำ
      if (manual || known.messageId === message.id)
        await replyTo(message, recall(seen, retry), logError);
      return "done";
    }

    const attempt: Attempt =
      !known && Date.now() < paused.until
        ? [{ kind: "waiting", reason: paused.reason }]
        : await read(file, mailId);
    const [reading, ...others] = attempt;
    if (reading.kind === "waiting") {
      // ไม่เขียนทับฉบับที่รออยู่แล้ว จะได้รู้ว่ารอมาตั้งแต่เมื่อไร
      if (known?.outcome !== "waiting")
        await watchMail(db, ref, null, accounts);
      if (!known || manual)
        await replyTo(message, describe(attempt, retry), logError);
      return "waiting";
    }
    const answer = () => replyTo(message, describe(attempt, retry), logError);
    // ฉบับที่ค้างต้องตอบก่อนจำ ถ้าตอบไม่สำเร็จจะได้ยังนับว่าค้างและกลับมาตอบใหม่
    // ฉบับใหม่จำก่อนได้ เพราะตำแหน่งในห้องยังไม่เลื่อน รอบหน้าจึงตอบจากที่จำไว้
    if (known?.outcome === "waiting") await answer();
    await watchMail(db, ref, [reading, ...others], accounts);
    if (known?.outcome !== "waiting") await answer();
    return "done";
  }

  /** คืน false ถ้าไม่มีอีเมลในข้อความนี้ */
  async function processMessage(
    message: Message,
    manual = false,
  ): Promise<boolean> {
    const outcome = await handle(message, manual);
    if (outcome === "waiting") deps.onWaiting();
    return outcome !== "ignored";
  }

  /** อ่านฉบับที่ค้าง ถ้ายังเหลือจะโยน error ให้ผู้เรียกนัดใหม่ */
  async function readWaitingMails(): Promise<void> {
    const { messages } = await deps.slipChannel();
    for (const { mailId, messageId } of await waitingMails(db)) {
      if (deps.isStopping()) return;
      const message = await messages
        // ลิงก์ไฟล์ของ Discord หมดอายุ จึงไม่ใช้ข้อความที่จำไว้
        .fetch({ message: messageId, force: true })
        .catch((error: unknown) => {
          if (
            error instanceof DiscordAPIError &&
            error.code === RESTJSONErrorCodes.UnknownMessage
          )
            return null;
          throw error;
        });
      const outcome = message ? await handle(message, false) : "ignored";
      // ฉบับต่อไปน่าจะติดปัญหาเดียวกัน เช่น โควตาหมด
      if (outcome === "waiting") break;
      if (outcome === "ignored")
        await watchMail(
          db,
          { mailId, messageId },
          unreadable("ข้อความถูกลบไปแล้ว"),
          accounts,
        );
    }
    const left = (await waitingMails(db)).length;
    if (left) throw new Error(`ยังมีอีเมลธนาคารรออ่าน ${left} ฉบับ`);
  }

  /** เรียกตอนเปิดบอท ถ้ายังไม่ได้เพิ่มตารางจะพลาดตั้งแต่ตรงนี้ ไม่ใช่ตอนอีเมลฉบับแรกมาแล้วสลิปหลังจากนั้นค้างตาม */
  async function prepare(): Promise<void> {
    if (!config.mailWebhookId) {
      console.log("ไม่อ่านอีเมลธนาคาร เพราะไม่ได้ใส่ MAIL_WEBHOOK_ID ใน .env");
      return;
    }
    await waitingMails(db);
    await startListening(db);
    console.log("เปิดอ่านอีเมลธนาคาร แจ้งอย่างเดียว ยังไม่บันทึก");
  }

  return { ...source, prepare, processMessage, readWaitingMails };
}
