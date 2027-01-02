import { moneyEffect, type TxType } from "./categories";

/** เงินที่ใช้ได้ (คงเหลือ) กับเงินออม นับต่อเนื่องตั้งแต่รายการแรก */
export type Balance = { ready: number; saved: number };
export type DayBalance = Balance & {
  day: string;
  /** เงินออมที่ดึงมาชดเชยในวันนั้น */
  pulled: number;
};

/**
 * ไล่ทีละวันแล้วดึงเงินออมมาชดเชยเมื่อจบวันแล้วคงเหลือติดลบ คำนวณอย่างเดียว ไม่แก้รายการที่บันทึก
 * ต้องไล่ตามลำดับ เพราะเงินออมที่ใช้ไปแล้วไม่กลับมาเองเมื่อมีรายรับใหม่
 * และดูเมื่อจบวัน เพราะการถอนกับการจ่ายในวันเดียวกันอาจบันทึกสลับกัน
 */
export function replay(
  rows: {
    day: string;
    type: TxType;
    category: string;
    atSavings?: boolean;
    total: number;
  }[],
): DayBalance[] {
  const changes = new Map<string, Balance>();
  for (const { day, total, ...kind } of rows) {
    const effect = moneyEffect(kind);
    const change = changes.get(day) ?? { ready: 0, saved: 0 };
    change.ready += effect.ready * total;
    change.saved += effect.saved * total;
    changes.set(day, change);
  }
  let ready = 0;
  let saved = 0;
  return [...changes]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, change]) => {
      ready += change.ready;
      saved += change.saved;
      const pulled = Math.max(0, Math.min(-ready, saved));
      ready += pulled;
      saved -= pulled;
      return { day, ready, saved, pulled };
    });
}

/** ยอดเมื่อจบวัน เดือน หรือปีนั้น ดูรูปแบบของ key ใน periods.ts */
export function balanceAt(days: DayBalance[], key: string): Balance {
  const last = days.findLast(({ day }) => day.slice(0, key.length) <= key);
  return { ready: last?.ready ?? 0, saved: last?.saved ?? 0 };
}
