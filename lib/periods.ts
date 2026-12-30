import { thai } from "./dates";

/**
 * ช่วงเวลาที่เว็บใช้ เขียนเป็น ค.ศ. ตามเวลาไทย
 * "2026" ทั้งปี, "2026-12" ทั้งเดือน, "2026-12-30" วันเดียว
 */
export const PERIOD_UNITS = ["day", "month", "year"] as const;
export type PeriodUnit = (typeof PERIOD_UNITS)[number];

const KEY_LENGTH: Record<PeriodUnit, number> = { year: 4, month: 7, day: 10 };

/** วันแรกของช่วง */
export const firstDay = (key: string) => key + "-01-01".slice(key.length - 4);

export function isPeriodKey(key: string): boolean {
  if (!/^20\d{2}(-\d{2}){0,2}$/.test(key)) return false;
  const day = firstDay(key);
  const date = new Date(`${day}T00:00:00Z`);
  // 2026-02-30 ถูกปัดเป็น 2 มีนาคม จึงต้องเทียบกลับ
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
}

export const unitOf = (key: string): PeriodUnit =>
  PERIOD_UNITS.find((unit) => KEY_LENGTH[unit] === key.length) ?? "month";

export function shiftPeriod(key: string, by: number): string {
  const [y, m, d] = firstDay(key).split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const step = (unit: PeriodUnit) => (unitOf(key) === unit ? by : 0);
  return new Date(
    Date.UTC(y + step("year"), m - 1 + step("month"), d + step("day")),
  )
    .toISOString()
    .slice(0, key.length);
}

export function periodRange(key: string): { from: Date; to: Date } {
  const start = (k: string) => new Date(`${firstDay(k)}T00:00:00+07:00`);
  return { from: start(key), to: start(shiftPeriod(key, 1)) };
}

/** เปลี่ยนเป็นหน่วยอื่นโดยอยู่ช่วงเดิม ถ้าหน่วยเล็กลงจะไปที่วันนี้ หรือท้ายช่วงเมื่อช่วงนั้นผ่านไปแล้ว */
export function switchUnit(
  key: string,
  unit: PeriodUnit,
  today: string,
): string {
  const lastDay = today.startsWith(key)
    ? today
    : shiftPeriod(firstDay(shiftPeriod(key, 1)), -1);
  return (KEY_LENGTH[unit] <= key.length ? key : lastDay).slice(
    0,
    KEY_LENGTH[unit],
  );
}

const CATCH_UP_DAYS = 7;

/**
 * ช่วงที่จบไปแล้วหลังจาก last ตามลำดับที่จบ คือวัน แล้วตามด้วยเดือนและปีที่จบพร้อมวันนั้น
 * ถ้ายังไม่เคยมี last เอาเฉพาะที่เพิ่งจบเมื่อวาน ถ้าหยุดไปนานเอารายวันแค่ไม่กี่วันล่าสุด
 */
export function finishedSince(last: string | null, today: string): string[] {
  const known = last !== null && isPeriodKey(last) ? last : null;
  const finished: string[] = [];
  let day = known ? switchUnit(known, "day", today) : shiftPeriod(today, -1);
  while (day < today) {
    const next = shiftPeriod(day, 1);
    finished.push(
      day,
      ...(["month", "year"] as const)
        .map((unit) => day.slice(0, KEY_LENGTH[unit]))
        .filter((key) => !next.startsWith(key)),
    );
    day = next;
  }
  const oldest = shiftPeriod(today, -CATCH_UP_DAYS);
  return finished
    .slice(known ? finished.indexOf(known) + 1 : 0)
    .filter((key) => unitOf(key) !== "day" || key >= oldest);
}

/** ช่องของกราฟ: ปีแบ่งเป็นเดือน เดือนแบ่งเป็นวัน ส่วนวันเดียวใช้ทั้งเดือนเป็นบริบท */
export function bucketsOf(key: string): string[] {
  const parent = key.slice(0, KEY_LENGTH.month);
  const buckets: string[] = [];
  for (let k = `${parent}-01`; k.startsWith(parent); k = shiftPeriod(k, 1))
    buckets.push(k);
  return buckets;
}

export function formatPeriod(key: string): string {
  if (unitOf(key) === "year") return `ปี ${Number(key) + 543}`;
  const date = new Date(`${firstDay(key)}T12:00:00+07:00`);
  return thai({
    ...(unitOf(key) === "day" && { day: "numeric" }),
    month: "long",
    year: "numeric",
  }).format(date);
}

/** ปีและเดือนที่เลือกได้ ใหม่สุดก่อน ตั้งแต่รายการแรกถึงวันนี้ และรวมช่วงที่กำลังดูอยู่เสมอ */
export function periodOptions(
  first: string | null,
  today: string,
  selected = today,
): { year: string; months: string[] }[] {
  const months = [first ?? today, today, selected]
    .flatMap((key) => [firstDay(key), key])
    .map((key) => firstDay(key).slice(0, KEY_LENGTH.month))
    .sort();
  const oldest = months[0]!;
  const options = new Map<string, string[]>();
  for (let m = months.at(-1)!; m >= oldest; m = shiftPeriod(m, -1)) {
    const year = m.slice(0, KEY_LENGTH.year);
    options.set(year, [...(options.get(year) ?? []), m]);
  }
  return [...options].map(([year, list]) => ({ year, months: list }));
}
