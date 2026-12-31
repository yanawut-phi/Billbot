import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { budgetLines, sendBudgetAlerts } from "../bot/budget";
import { sendSummaries } from "../bot/summary";
import {
  budgetLevel,
  loadBudgets,
  removeBudget,
  setBudget,
} from "../lib/budgets";
import {
  EXPENSE_CATEGORIES,
  type Category,
  type TxType,
} from "../lib/categories";
import type { Db } from "../lib/db/client";
import {
  deleteTransaction,
  saveManual,
  updateTransaction,
} from "../lib/transactions";
import { clearDb, testDb } from "./helpers";

let db: Db;
let n = 0;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(() => clearDb(db));

const spend = (
  baht: number,
  day = "2026-12-30",
  category: Category = "อาหาร",
  type: TxType = "expense",
) =>
  saveManual(db, `b${++n}`, {
    type,
    category,
    amountSatang: Math.round(baht * 100),
    occurredAt: new Date(`${day}T12:00:00+07:00`),
    note: null,
  });
const at = (day: string) => new Date(`${day}T20:00:00+07:00`);
const NOW = at("2026-12-30");
const limit = (category: Category, baht: number, now = NOW) =>
  setBudget(db, category, baht * 100, now);
/** ตรวจงบหนึ่งรอบ แล้วคืนข้อความที่ส่งออกไป */
async function check(now = NOW): Promise<string | null> {
  const send = vi.fn(async (_: any) => {});
  await sendBudgetAlerts(db, send, now);
  expect(send.mock.calls.length).toBeLessThanOrEqual(1);
  const embed = send.mock.calls[0]?.[0].embeds[0].toJSON();
  return embed ? `${embed.title}\n${embed.description}` : null;
}

describe("ระดับการใช้งบ", () => {
  it.each([
    [0, 100_00, 0],
    [79_99, 100_00, 0],
    [80_00, 100_00, 1],
    [100_00, 100_00, 1],
    [100_01, 100_00, 2],
    [1, 1, 1],
  ])("ใช้ %i จาก %i สตางค์ ได้ระดับ %i", (spent, max, level) => {
    expect(budgetLevel(spent, max)).toBe(level);
  });
});

describe("ยอดที่ใช้ไปในงบ", () => {
  it("นับเฉพาะรายจ่ายของหมวดนั้นในเดือนนั้น ตามเวลาไทย", async () => {
    await limit("อาหาร", 1000);
    await limit("เดินทาง", 500);
    await spend(100, "2026-12-01");
    await spend(50, "2026-11-30");
    await spend(70, "2027-01-01");
    await spend(30, "2026-12-05", "อาหาร", "income");
    await spend(20, "2026-12-05", "อาหาร", "pending");
    await spend(400, "2026-12-05", "เดินทาง");
    expect(
      (await loadBudgets(db, "2026-12")).map((b) => [b.category, b.spent]),
    ).toEqual([
      ["เดินทาง", 400_00],
      ["อาหาร", 100_00],
    ]);
  });
  it("ดูถึงสิ้นวันที่เลือก โดยนับตั้งแต่ต้นเดือน", async () => {
    await limit("อาหาร", 1000);
    await spend(100, "2026-12-01");
    await spend(200, "2026-12-15");
    await spend(400, "2026-12-16");
    const [food] = await loadBudgets(db, "2026-12-15");
    expect(food!.spent).toBe(300_00);
  });
  it("เปอร์เซ็นต์ปัดลงจากจำนวนเต็ม ไม่เพี้ยนเพราะทศนิยม", async () => {
    await limit("อาหาร", 4000);
    await spend(1160);
    expect(budgetLines(await loadBudgets(db, "2026-12"))).toContain("(29%)");
    // เหลืออีก 1 สตางค์ ต้องไม่ขึ้น 100%
    await spend(2839.99);
    expect(budgetLines(await loadBudgets(db, "2026-12"))).toContain("(99%)");
  });
  it("ตั้งใหม่ทับของเดิม และยกเลิกได้", async () => {
    await limit("อาหาร", 1000);
    await limit("อาหาร", 2000);
    expect((await loadBudgets(db, "2026-12")).map((b) => b.limit)).toEqual([
      2000_00,
    ]);
    expect(await removeBudget(db, "อาหาร")).toBe(true);
    expect(await removeBudget(db, "อาหาร")).toBe(false);
    expect(await loadBudgets(db, "2026-12")).toEqual([]);
  });
  it("ยังไม่ได้สร้างตารางงบ ถือว่าไม่มีงบ เว็บและสรุปจึงไม่พัง", async () => {
    const old = await testDb();
    await old.execute(sql`drop table budgets`);
    expect(await loadBudgets(old, "2026-12")).toEqual([]);
    await expect(setBudget(old, "อาหาร", 100, NOW)).rejects.toThrow();
  });
});

describe("เตือนเมื่อใกล้เต็มงบและเมื่อเกินงบ", () => {
  it("เตือนครั้งเดียวต่อระดับ", async () => {
    await limit("อาหาร", 1000);
    await spend(790);
    expect(await check()).toBeNull();
    await spend(20);
    const near = await check();
    expect(near).toContain("ใกล้เต็มงบ");
    expect(near).toContain("810.00 จาก 1,000.00 (81%) เหลือ 190.00");
    expect(await check()).toBeNull();
    await spend(200);
    const over = await check();
    expect(over).toContain("เกินงบ");
    expect(over).toContain("1,010.00 จาก 1,000.00 (101%) เกิน 10.00");
    await spend(500);
    expect(await check()).toBeNull();
  });
  it("จ่ายก้อนเดียวเกินเลย เตือนว่าเกินอย่างเดียว", async () => {
    await limit("อาหาร", 1000);
    await spend(5000);
    const text = await check();
    expect(text).toContain("เกินงบ");
    expect(text).not.toContain("ใกล้เต็มงบ");
    expect(await check()).toBeNull();
  });
  it("หลายหมวดพร้อมกันรวมเป็นข้อความเดียว", async () => {
    await limit("อาหาร", 100);
    await limit("เดินทาง", 100);
    await limit("บันเทิง", 100);
    await spend(85);
    await spend(150, "2026-12-30", "เดินทาง");
    const text = await check();
    expect(text).toContain("อาหาร");
    expect(text).toContain("เดินทาง");
    expect(text).not.toContain("บันเทิง");
  });
  it("ลบรายการที่ผิดแล้วใช้ถึงอีกครั้ง ต้องเตือนใหม่", async () => {
    await limit("อาหาร", 1000);
    const wrong = await spend(9000);
    expect(await check()).toContain("เกินงบ");
    await deleteTransaction(db, wrong.id);
    expect(await check()).toBeNull();
    await spend(850);
    expect(await check()).toContain("ใกล้เต็มงบ");
  });
  it("ย้ายหมวดแล้วเตือนหมวดที่ย้ายไป", async () => {
    await limit("เดินทาง", 100);
    const tx = await spend(90);
    expect(await check()).toBeNull();
    await updateTransaction(db, tx.id, { category: "เดินทาง" });
    expect(await check()).toContain("เดินทาง");
  });
  it("ขึ้นเดือนใหม่เริ่มนับใหม่ และสลิปเก่าของเดือนก่อนไม่ทำให้เตือน", async () => {
    await limit("อาหาร", 1000);
    await spend(1200);
    expect(await check()).toContain("เกินงบ");
    const january = at("2027-01-02");
    await spend(500, "2026-12-31");
    expect(await check(january)).toBeNull();
    await spend(900, "2027-01-02");
    expect(await check(january)).toContain("ใกล้เต็มงบ");
  });
  it("ตั้งงบที่ใช้เกินอยู่แล้ว ไม่เตือนซ้ำ เพราะคำตอบของคำสั่งบอกไปแล้ว", async () => {
    await spend(1200);
    await limit("อาหาร", 1000);
    expect(await check()).toBeNull();
    await limit("อาหาร", 1500);
    expect(await check()).toBeNull();
    await spend(400);
    expect(await check()).toContain("เกินงบ");
  });
  it("ส่งไม่สำเร็จ รอบหน้าเตือนใหม่", async () => {
    await limit("อาหาร", 100);
    await spend(90);
    await expect(
      sendBudgetAlerts(
        db,
        async () => {
          throw new Error("เน็ตหลุด");
        },
        NOW,
      ),
    ).rejects.toThrow("เน็ตหลุด");
    expect(await check()).toContain("ใกล้เต็มงบ");
  });
});

describe("งบในห้องสรุป", () => {
  const summaries = async (now: Date) => {
    const send = vi.fn(async (_: any) => {});
    await sendSummaries(db, send, now);
    return send.mock.calls.map(
      ([body]) =>
        [
          body.embeds[0].toJSON().title,
          body.embeds[0].toJSON().fields.find((f: any) => /^งบ/.test(f.name)),
        ] as const,
    );
  };
  it("รายวันและรายเดือนบอกว่าเหลือเท่าไร รายปีไม่มี", async () => {
    await limit("อาหาร", 1000);
    await limit("เดินทาง", 100);
    await spend(300, "2026-12-29");
    await spend(150, "2026-12-29", "เดินทาง");
    await summaries(new Date("2026-12-30T00:01:00+07:00"));
    await spend(200, "2026-12-31");
    const sent = await summaries(new Date("2027-01-01T00:01:00+07:00"));
    const [, day30] = sent[0]!;
    expect(day30.name).toBe("งบเดือนธันวาคม 2569");
    expect(day30.value).toBe(
      "เดินทาง 150.00 จาก 100.00 (150%) เกิน 50.00\nอาหาร 300.00 จาก 1,000.00 (30%) เหลือ 700.00",
    );
    expect(sent[1]![1].value).toContain("อาหาร 500.00");
    expect(sent[2]![0]).toBe("สรุปเดือนธันวาคม 2569");
    expect(sent[2]![1].value).toContain("อาหาร 500.00");
    expect(sent[3]![0]).toBe("สรุปปี 2569");
    expect(sent[3]![1]).toBeUndefined();
  });
  it("ตั้งงบครบทุกหมวดด้วยยอดใหญ่สุด ยังไม่เกินความยาวที่ Discord รับ", () => {
    const text = budgetLines(
      EXPENSE_CATEGORIES.map((category) => ({
        category,
        limit: 1,
        spent: 999_999_999_99,
        level: 2,
        alerted: 0,
      })),
    );
    expect(text.split("\n")).toHaveLength(EXPENSE_CATEGORIES.length);
    expect(text.length).toBeLessThanOrEqual(1024);
  });
  it("ไม่ได้ตั้งงบ ไม่มีหัวข้อนี้", async () => {
    const [[, field]] = (await summaries(NOW)) as any;
    expect(field).toBeUndefined();
  });
});
