import { dayKey } from "../lib/dates";
import type { Db } from "../lib/db/client";
import { drawBars } from "./chart";
import { Retrier } from "./inbox";
import type { SerialQueue } from "./queue";
import { sendRecurringReminders } from "./recurring";
import { TO_POST, type Rooms } from "./rooms";
import { sendSummaries } from "./summary";
import { sendWeeklyBackup } from "./weekly-backup";

type SummaryClockDeps = {
  db: Db;
  queue: SerialQueue;
  rooms: Rooms;
  /** ตั้งห้องสรุปไว้หรือไม่ */
  enabled: boolean;
  /** อ่านสลิปที่ค้างในห้องให้หมด */
  readPending: () => Promise<unknown>;
  isStopping: () => boolean;
  logError: (error: unknown) => void;
};

/** ส่งสรุปเมื่อครบวัน เดือน และปี ส่งไฟล์สำรองทุกสัปดาห์ และเตือนรายการประจำที่ยังไม่เห็น */
export function createSummaryClock({
  db,
  queue,
  rooms,
  enabled,
  readPending,
  isStopping,
  logError,
}: SummaryClockDeps) {
  let checkedDay = "";
  let sending = "สรุป";
  let timer: NodeJS.Timeout | undefined;
  const retrier = new Retrier(
    () =>
      queue.add(async () => {
        sending = "สรุป";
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
        await sendSummaries(
          db,
          (body) => channel.send(body),
          new Date(),
          canAttach ? drawBars : null,
        );
        sending = "ไฟล์สำรอง";
        await sendWeeklyBackup(db, (body) => channel.send(body), {
          blocked: rooms.isPublic(channel)
            ? "เพราะคนอื่นในเซิร์ฟเวอร์เห็นห้องนี้ ตั้งเป็นห้องส่วนตัวแล้วบอทจะส่งให้ในวันถัดไป"
            : !canAttach
              ? "เพราะบอทขาดสิทธิ์ Attach Files ในห้องนี้ เปิดสิทธิ์แล้วบอทจะส่งให้ในวันถัดไป"
              : undefined,
        });
        sending = "คำเตือนรายการประจำ";
        await sendRecurringReminders(db, (body) => channel.send(body));
      }),
    (error, delay) => {
      if (isStopping()) return;
      logError(error);
      console.error(
        `ส่ง${sending}ไม่สำเร็จ จะลองใหม่ใน ${Math.round(delay / 1000)} วินาที`,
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
        const today = dayKey(new Date());
        if (isStopping() || today === checkedDay) return;
        checkedDay = today;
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
