import type { MessageCreateOptions } from "discord.js";
import { dayKey, formatDateTime } from "../lib/dates";
import type { Db } from "../lib/db/client";
import { getState, setState } from "../lib/state";

const SEEN = "last_mail_seen";
const WARNED = "last_mail_warning";
const HOUR = 60 * 60_000;
/** สคริปต์ส่งข้อความอย่างน้อยทุก 24 ชั่วโมง เผื่อ Discord ไม่รับแล้วต้องส่งซ้ำ */
const SILENT_HOURS = 26;

/** จำว่าได้ยินจากสคริปต์อ่านอีเมลเมื่อไร อ่านฉบับเก่าซ้ำไม่ทำให้เวลาย้อนกลับ */
export async function markAlive(db: Db, at: Date): Promise<void> {
  const last = await getState(db, SEEN);
  const now = at.toISOString();
  if (!last || last < now) await setState(db, SEEN, now);
}

/** เปิดใช้ครั้งแรกให้เริ่มนับจากตอนนี้ ถ้าติดตั้งสคริปต์ไม่สำเร็จจะได้เตือนด้วย */
export async function startListening(db: Db, now = new Date()): Promise<void> {
  if (!(await getState(db, SEEN))) await setState(db, SEEN, now.toISOString());
}

/** เตือนวันละครั้งเมื่อสคริปต์เงียบไป เพราะรายการจากอีเมลอาจตกหล่นโดยไม่มีใครรู้ */
export async function sendSilenceWarning(
  db: Db,
  send: (body: MessageCreateOptions) => Promise<unknown>,
  now = new Date(),
): Promise<void> {
  const last = await getState(db, SEEN);
  if (!last) return;
  const seen = new Date(last);
  const hours = (now.getTime() - seen.getTime()) / HOUR;
  const today = dayKey(now);
  if (hours <= SILENT_HOURS || (await getState(db, WARNED)) === today) return;
  await send({
    content: `สคริปต์อ่านอีเมลธนาคารเงียบมา ${Math.floor(hours)} ชั่วโมง (ล่าสุด ${formatDateTime(seen)}) รายการจากอีเมลอาจตกหล่น เปิดโปรเจกต์ใน script.google.com แล้วดูหน้า Executions`,
  });
  await setState(db, WARNED, today);
}
