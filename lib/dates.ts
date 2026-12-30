import { arabicDigits } from "./text";

const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const TZ = "Asia/Bangkok";

/** แปลงปีที่พิมพ์บนสลิปเป็น ค.ศ. ปีสองหลักอาจเป็น พ.ศ. หรือ ค.ศ. จึงเลือกค่าที่ใกล้วันที่ส่งที่สุด */
export function toChristianYear(year: number, near: Date): number {
  if (year >= 2400) return year - 543;
  if (year >= 100) return year;
  const current = new Date(near.getTime() + BANGKOK_OFFSET_MS).getUTCFullYear();
  const buddhist = 2500 + year - 543;
  const christian = 2000 + year;
  return Math.abs(buddhist - current) <= Math.abs(christian - current)
    ? buddhist
    : christian;
}

export type DateParts = {
  day: number;
  month: number;
  year: number;
  hour: number;
  minute: number;
};

/** เวลาไทย -> Date, วันที่ที่ไม่มีจริงคืน null */
export function bangkokDate(p: DateParts, near: Date): Date | null {
  const year = toChristianYear(p.year, near);
  const utc = new Date(Date.UTC(year, p.month - 1, p.day, p.hour, p.minute));
  const valid =
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === p.month - 1 &&
    utc.getUTCDate() === p.day &&
    utc.getUTCHours() === p.hour &&
    utc.getUTCMinutes() === p.minute;
  return valid ? new Date(utc.getTime() - BANGKOK_OFFSET_MS) : null;
}

const EARLIEST = Date.UTC(2000, 0, 1);
const DAY_MS = 24 * 60 * 60 * 1000;

/** รายการที่เกิดแล้วต้องไม่อยู่ในอนาคต (เผื่อนาฬิกาคลาดเคลื่อน 1 วัน) ถ้าอยู่แปลว่าอ่านหรือพิมพ์ปีผิด */
export const isPlausibleDate = (date: Date, near: Date) =>
  date.getTime() >= EARLIEST && date.getTime() <= near.getTime() + DAY_MS;

/** รูปแบบที่ใช้ในหน้าต่างแก้ไข: 30/12/2569 14:05 */
export function parseDateInput(text: string, near = new Date()): Date | null {
  const m =
    /^\s*(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\s+(\d{1,2})[:.](\d{2})\s*$/.exec(
      arabicDigits(text),
    );
  if (!m) return null;
  const [day, month, year, hour, minute] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const date = bangkokDate({ day, month, year, hour, minute }, near);
  return date && isPlausibleDate(date, near) ? date : null;
}

export function formatDateInput(date: Date): string {
  const d = new Date(date.getTime() + BANGKOK_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear() + 543} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

const thai = (o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("th-TH", { timeZone: TZ, ...o });
export const formatDateTime = (d: Date) =>
  thai({
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
export const formatDay = (d: Date) =>
  thai({ weekday: "long", day: "numeric", month: "long" }).format(d);
export const formatTime = (d: Date) =>
  thai({ hour: "2-digit", minute: "2-digit" }).format(d);

/** "2026-12-30" ตามเวลาไทย */
export const dayKey = (date: Date) =>
  new Date(date.getTime() + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);

/** "2026-12" ตามเวลาไทย */
export const monthKey = (date: Date) => dayKey(date).slice(0, 7);

export function isMonthKey(v: string | undefined): v is string {
  return !!v && /^20\d{2}-(0[1-9]|1[0-2])$/.test(v);
}

export function shiftMonth(key: string, by: number): string {
  const [y, m] = key.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

export function monthRange(key: string): { from: Date; to: Date } {
  const start = (k: string) => new Date(`${k}-01T00:00:00+07:00`);
  return { from: start(key), to: start(shiftMonth(key, 1)) };
}

export function formatMonth(key: string): string {
  return thai({ month: "long", year: "numeric" }).format(
    new Date(`${key}-15T12:00:00+07:00`),
  );
}
