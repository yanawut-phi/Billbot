import type { MessageCreateOptions } from "discord.js";
import { inArray } from "drizzle-orm";
import { readBackup } from "../lib/backup";
import { dayKey } from "../lib/dates";
import type { Db } from "../lib/db/client";
import { botState } from "../lib/db/schema";
import { setState } from "../lib/state";

/** วันจันทร์ของสัปดาห์ล่าสุดที่ส่งไฟล์แล้ว และที่เตือนว่าส่งไม่ได้ */
const SENT = "last_backup_week";
const WARNED = "last_backup_warning";

/** Discord รับไฟล์ละไม่เกิน 20 MiB */
const MAX_BYTES = 18 * 1024 * 1024;

/** วันจันทร์ของสัปดาห์นั้นตามเวลาไทย เช่น "2026-12-28" */
function weekOf(date: Date): string {
  const day = new Date(dayKey(date));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

/**
 * ส่งไฟล์สำรองสัปดาห์ละครั้ง เริ่มวันจันทร์ ถ้าบอทปิดอยู่จะส่งเมื่อเรียกครั้งถัดไป
 * blocked ตอบเหตุผลที่แนบไฟล์ในห้องนี้ไม่ได้ จะเตือนแทนสัปดาห์ละครั้ง ถามเฉพาะรอบที่ต้องส่งไฟล์
 */
export async function sendWeeklyBackup(
  db: Db,
  send: (
    body: Pick<MessageCreateOptions, "content" | "files">,
  ) => Promise<unknown>,
  {
    now = new Date(),
    blocked,
    maxBytes = MAX_BYTES,
  }: {
    now?: Date;
    blocked?: () => Promise<string | undefined>;
    maxBytes?: number;
  } = {},
): Promise<void> {
  const week = weekOf(now);
  const rows = await db
    .select()
    .from(botState)
    .where(inArray(botState.key, [SENT, WARNED]));
  const isDone = (key: string) =>
    rows.some((row) => row.key === key && row.value >= week);
  if (isDone(SENT)) return;

  const warn = async (reason: string) => {
    if (isDone(WARNED)) return;
    await send({ content: `ยังไม่ได้ส่งไฟล์สำรองของสัปดาห์นี้ ${reason}` });
    await setState(db, WARNED, week);
  };
  const reason = await blocked?.();
  if (reason) return warn(reason);

  const backup = await readBackup(db);
  const file = Buffer.from(JSON.stringify(backup));
  if (file.length > maxBytes)
    return warn("เพราะใหญ่เกินที่ Discord รับได้ ใช้ npm run export บนคอมแทน");
  await send({
    content: `ไฟล์สำรองประจำสัปดาห์ ${backup.transactions.length} รายการ ใช้กู้คืนได้ตามวิธีใน README มีข้อมูลการเงินทั้งหมด ห้ามส่งต่อ`,
    files: [{ attachment: file, name: `slips-${dayKey(now)}.json` }],
  });
  await setState(db, SENT, week);
}
