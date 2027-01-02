import type { MessageCreateOptions } from "discord.js";
import { dayKey } from "../lib/dates";
import type { Db } from "../lib/db/client";
import { drawBars } from "./chart";
import { Retrier } from "./inbox";
import { sendSilenceWarning } from "./mail-alive";
import { reportDay, sendMailReport } from "./mail-report";
import type { SerialQueue } from "./queue";
import { sendRecurringReminders } from "./recurring-reminder";
import { TO_POST, type Rooms } from "./rooms";
import { sendSummaries } from "./summary";
import { sendWeeklyBackup } from "./weekly-backup";

type SummaryClockDeps = {
  db: Db;
  queue: SerialQueue;
  rooms: Rooms;
  /** ตั้งห้องสรุปไว้หรือไม่ */
  enabled: boolean;
  /** เปิดอ่านอีเมลธนาคารไว้ จึงควรได้ยินจากสคริปต์ทุกวัน */
  expectsMail: boolean;
  /** อ่านสลิปที่ค้างในห้องให้หมด */
  readPending: () => Promise<unknown>;
  isStopping: () => boolean;
  logError: (error: unknown) => void;
};

/** ส่งสรุปเมื่อครบวัน เดือน และปี ส่งไฟล์สำรองทุกสัปดาห์ เตือนรายการประจำ และเทียบอีเมลกับสลิปทุกเช้า */
export function createSummaryClock({
  db,
  queue,
  rooms,
  enabled,
  expectsMail,
  readPending,
  isStopping,
  logError,
}: SummaryClockDeps) {
  let checked = "";
  /** ชื่องานที่ใช้บอกใน log เมื่อรอบนี้พลาด */
  let failed = "สรุป";
  let timer: NodeJS.Timeout | undefined;
  const retrier = new Retrier(
    () =>
      queue.add(async () => {
        failed = "สรุป";
        // อ่านสลิปที่ค้างก่อน ยอดจะได้ครบ และถ้ามีบอทอีกตัวมาแทนแล้วจะได้หยุดโดยไม่ส่งซ้ำ
        await readPending();
        if (isStopping() || !enabled) return;
        const channel = await rooms.summaryChannel();
        rooms.checkPermissions(channel, TO_POST);
        const canAttach = rooms.canAttach(channel);
        if (!canAttach)
          console.warn(
            `ส่งสรุปแบบไม่มีกราฟ เพราะบอทขาดสิทธิ์ Attach Files ในห้อง #${channel.name}`,
          );
        const send = (body: MessageCreateOptions) => channel.send(body);
        const jobs: [name: string, run: () => Promise<void>][] = [
          [
            "สรุป",
            () =>
              sendSummaries(db, send, new Date(), canAttach ? drawBars : null),
          ],
          [
            "ไฟล์สำรอง",
            () =>
              sendWeeklyBackup(db, send, {
                blocked: async () => {
                  const others = await rooms.outsiders(channel);
                  if (others)
                    return `เพราะ${others} เห็นห้องนี้ด้วย ตั้งเป็นห้องส่วนตัวที่มีแค่คุณกับบอท แล้วบอทจะส่งให้ในวันถัดไป หรือใช้ npm run export บนคอมแทน`;
                  if (!canAttach)
                    return "เพราะบอทขาดสิทธิ์ Attach Files ในห้องนี้ เปิดสิทธิ์แล้วบอทจะส่งให้ในวันถัดไป";
                },
              }),
          ],
          [
            "คำเตือนรายการประจำ",
            () => sendRecurringReminders(db, send, rooms.slipMessageUrl),
          ],
          ["รายงานเทียบอีเมล", () => sendMailReport(db, send)],
        ];
        if (expectsMail)
          jobs.push([
            "คำเตือนว่าสคริปต์อีเมลเงียบ",
            () => sendSilenceWarning(db, send),
          ]);
        // ทำครบทุกงานแม้มีงานที่พลาด รอบที่ลองใหม่ส่งเฉพาะที่ค้าง เพราะแต่ละงานจำสิ่งที่ส่งแล้วไว้เอง
        const errors = new Map<string, unknown>();
        for (const [name, run] of jobs) {
          if (isStopping()) return;
          await run().catch((error: unknown) => errors.set(name, error));
        }
        if (errors.size === 0) return;
        failed = [...errors.keys()].join("และ");
        throw new AggregateError(errors.values());
      }),
    (error, delay) => {
      if (isStopping()) return;
      (error instanceof AggregateError ? error.errors : [error]).forEach(
        logError,
      );
      console.error(
        `ส่ง${failed}ไม่สำเร็จ จะลองใหม่ใน ${Math.round(delay / 1000)} วินาที`,
      );
    },
  );

  return {
    start(): void {
      if (!enabled) {
        console.log(
          "ยังไม่ส่งสรุป เพราะไม่ได้ใส่ DISCORD_SUMMARY_CHANNEL_ID ใน .env",
        );
        return;
      }
      const check = () => {
        const now = new Date();
        // เปลี่ยนสองครั้งต่อวัน คือเที่ยงคืนและตอนที่ถึงเวลารายงานอีเมล
        const round = `${dayKey(now)} ${reportDay(now)}`;
        if (isStopping() || round === checked) return;
        checked = round;
        void retrier.run();
      };
      // ดูนาฬิกาทุกนาทีแทนการตั้งปลุกครั้งเดียว เพราะคอมอาจหลับข้ามเที่ยงคืน
      timer = setInterval(check, 60_000);
      check();
    },
    stop(): void {
      clearInterval(timer);
      retrier.cancel();
    },
  };
}
