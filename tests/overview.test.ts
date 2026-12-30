import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { TxType } from "../lib/categories";
import { axisTicks } from "../lib/chart";
import type { Db } from "../lib/db/client";
import { transactions } from "../lib/db/schema";
import { loadOverview, percentChange } from "../lib/overview";
import { clearDb, testDb } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(() => clearDb(db));

const today = "2026-12-30";
let n = 0;
/** at เป็นเวลาไทย */
const add = (
  at: string,
  baht: number,
  type: TxType = "expense",
  category = "อาหาร",
) =>
  db.insert(transactions).values({
    type,
    category,
    amountSatang: baht * 100,
    occurredAt: new Date(`${at}:00+07:00`),
    dedupeKey: `t${n++}`,
  });

describe("สรุปตามช่วงเวลา", () => {
  it("แยกวันตามเวลาไทย แม้ UTC จะเป็นคนละวันหรือคนละปี", async () => {
    await add("2026-12-30T00:30", 10);
    await add("2026-12-30T23:59", 20);
    await add("2027-01-01T00:00", 999);
    const month = await loadOverview(db, "2026-12", today);
    expect(month.points).toHaveLength(31);
    expect(month.points[29]).toMatchObject({
      key: "2026-12-30",
      expense: 3000,
      count: 2,
    });
    expect(month.expense).toBe(3000);
    expect((await loadOverview(db, "2027", today)).expense).toBe(99900);
  });

  it("ยอดของวัน เดือน และปีมาจากรายการชุดเดียวกัน", async () => {
    await add("2026-11-02T10:00", 100);
    await add("2026-12-01T09:00", 1000, "income", "เงินเดือนและรายได้");
    await add("2026-12-05T12:00", 300);
    await add("2026-12-05T13:00", 50, "expense", "เดินทาง");
    const [day, month, year] = await Promise.all(
      ["2026-12-05", "2026-12", "2026"].map((key) =>
        loadOverview(db, key, today),
      ),
    );
    expect(day).toMatchObject({ income: 0, expense: 35000, count: 2 });
    expect(month).toMatchObject({ income: 100000, expense: 35000, count: 3 });
    expect(year).toMatchObject({ income: 100000, expense: 45000, count: 4 });
    expect(year!.points[10]).toMatchObject({ key: "2026-11", expense: 10000 });
    expect(day!.byCategory).toEqual([
      { category: "อาหาร", total: 30000, count: 1 },
      { category: "เดินทาง", total: 5000, count: 1 },
    ]);
    // กราฟของวันเดียวแสดงทั้งเดือนเพื่อให้เทียบได้
    expect(day!.points).toEqual(month!.points);
  });

  it("ไม่รวมรายการรอระบุและโอนให้ตัวเองในยอด แต่ยังนับจำนวน", async () => {
    await add("2026-12-05T12:00", 40);
    await add("2026-12-05T12:00", 500, "transfer");
    await add("2026-12-05T12:00", 700, "pending");
    expect(await loadOverview(db, "2026-12", today)).toMatchObject({
      income: 0,
      expense: 4000,
      count: 3,
      pendingCount: 1,
      byCategory: [{ category: "อาหาร", total: 4000, count: 1 }],
    });
  });

  it("เงินออมแยกจากรายจ่าย และไม่นับการโอนให้ตัวเองที่เลือกหมวดอื่น", async () => {
    await add("2026-11-05T12:00", 200, "transfer", "เงินออม");
    await add("2026-12-05T12:00", 500, "transfer", "เงินออม");
    await add("2026-12-06T12:00", 300, "transfer", "เงินออม");
    await add("2026-12-06T12:00", 900, "transfer", "อื่นๆ");
    await add("2026-12-06T12:00", 40);
    const month = await loadOverview(db, "2026-12", today);
    expect(month).toMatchObject({ income: 0, expense: 4000, savings: 80000 });
    expect(month.byCategory.map((c) => c.category)).toEqual(["อาหาร"]);
    expect(month.points[5]).toMatchObject({ expense: 4000, savings: 30000 });
    expect((await loadOverview(db, "2026", today)).savings).toBe(100000);
    expect((await loadOverview(db, "2027-01", today)).previous).toEqual({
      income: 0,
      expense: 4000,
      savings: 80000,
      ready: -4000,
      saved: 0,
    });
  });

  it("ช่วงที่ยังไม่จบเทียบกับช่วงก่อนหน้าแค่ถึงวันเดียวกัน", async () => {
    await add("2026-11-01T00:00", 1);
    await add("2026-11-10T12:00", 99);
    await add("2026-11-11T12:00", 900);
    await add("2026-12-10T12:00", 200);
    const partial = await loadOverview(db, "2026-12", "2026-12-10");
    expect(partial.previous).toEqual({
      income: 0,
      expense: 10000,
      savings: 0,
      ready: -10000,
      saved: 0,
    });
    const full = await loadOverview(db, "2026-12", "2027-01-05");
    expect(full.previous).toEqual({
      income: 0,
      expense: 100000,
      savings: 0,
      ready: -100000,
      saved: 0,
    });
  });
  it("ปีที่ยังไม่จบเทียบกับปีก่อนถึงวันเดียวกัน", async () => {
    await add("2024-12-31T12:00", 5);
    await add("2025-03-01T12:00", 100);
    await add("2025-12-31T12:00", 900);
    await add("2026-03-01T12:00", 50);
    expect((await loadOverview(db, "2026", today)).previous).toEqual({
      income: 0,
      expense: 10000,
      savings: 0,
      ready: -10500,
      saved: 0,
    });
  });
  it("ไม่เทียบกับช่วงที่เพิ่งเริ่มบันทึกกลางทาง เพราะยอดไม่ครบ", async () => {
    await add("2026-11-20T12:00", 100);
    await add("2026-12-10T12:00", 200);
    expect((await loadOverview(db, "2026-12", today)).previous).toBeNull();
    expect((await loadOverview(db, "2026", today)).previous).toBeNull();
    expect((await loadOverview(db, "2027-01", "2027-01-31")).previous).toEqual({
      income: 0,
      expense: 20000,
      savings: 0,
      ready: -30000,
      saved: 0,
    });
  });
  it("ช่วงก่อนหน้าที่ใช้ระบบอยู่แต่ไม่มีรายการ เทียบเป็นศูนย์", async () => {
    await add("2026-10-20T12:00", 100);
    expect((await loadOverview(db, "2026-12", today)).previous).toEqual({
      income: 0,
      expense: 0,
      savings: 0,
      ready: -10000,
      saved: 0,
    });
  });
  it("วันแรกของเดือนเทียบกับวันสุดท้ายของเดือนก่อน", async () => {
    await add("2026-11-30T12:00", 70);
    await add("2026-12-01T12:00", 20);
    expect(await loadOverview(db, "2026-12-01", today)).toMatchObject({
      expense: 2000,
      previous: { income: 0, expense: 7000, savings: 0 },
    });
  });

  it("คงเหลือและเงินออมนับต่อเนื่องข้ามเดือน ส่วนรายรับและรายจ่ายนับเฉพาะช่วง", async () => {
    await add("2026-11-01T09:00", 1000, "transfer", "ยอดยกมา");
    await add("2026-11-01T10:00", 20000, "income", "เงินเดือนและรายได้");
    await add("2026-11-02T10:00", 8000, "transfer", "เงินออม");
    await add("2026-11-20T10:00", 9000);
    await add("2026-12-10T10:00", 7000);
    const december = await loadOverview(db, "2026-12", today);
    expect(december).toMatchObject({
      income: 0,
      expense: 700000,
      savings: 0,
      ready: 0,
      saved: 500000,
      pulled: 300000,
      previous: { ready: 400000, saved: 800000 },
    });
    // กราฟจบที่ตัวเลขเดียวกับการ์ด
    expect(december.points[8]).toMatchObject({ ready: 400000, saved: 800000 });
    expect(december.points[29]).toMatchObject({ ready: 0, saved: 500000 });
    expect(await loadOverview(db, "2026-11", today)).toMatchObject({
      income: 2000000,
      ready: 400000,
      saved: 800000,
      pulled: 0,
    });
    expect(await loadOverview(db, "2026-12-10", today)).toMatchObject({
      ready: 0,
      pulled: 300000,
    });
    expect(await loadOverview(db, "2026-12-11", today)).toMatchObject({
      ready: 0,
      saved: 500000,
      pulled: 0,
    });
    expect(await loadOverview(db, "2027", today)).toMatchObject({
      saved: 500000,
      pulled: 0,
    });
  });
  it("ยอดยกมาและการถอนเงินออมไม่ปนกับรายรับรายจ่าย", async () => {
    await add("2026-12-01T09:00", 500, "transfer", "เงินออมยกมา");
    await add("2026-12-01T09:00", 100, "transfer", "ยอดยกมา");
    await add("2026-12-02T09:00", 200, "transfer", "ถอนเงินออม");
    expect(await loadOverview(db, "2026-12", today)).toMatchObject({
      income: 0,
      expense: 0,
      savings: 0,
      ready: 30000,
      saved: 30000,
      pulled: 0,
      byCategory: [],
    });
  });

  it("เฉลี่ยเฉพาะวันที่ผ่านมาแล้ว และไม่นับก่อนเริ่มใช้ระบบ", async () => {
    await add("2026-12-21T12:00", 100);
    // เริ่มใช้วันที่ 21 วันนี้วันที่ 30 รวม 10 วัน
    expect((await loadOverview(db, "2026-12", today)).average).toBe(1000);
    // ทั้งปีมีเดือนเดียวที่ใช้
    expect((await loadOverview(db, "2026", today)).average).toBe(10000);
    await add("2025-01-01T12:00", 1);
    expect((await loadOverview(db, "2026-12", "2027-02-01")).average).toBe(323);
  });
  it("บอกวันที่จ่ายมากที่สุด", async () => {
    await add("2026-12-03T12:00", 10);
    await add("2026-12-04T12:00", 90);
    await add("2026-12-05T12:00", 5000, "income");
    expect((await loadOverview(db, "2026-12", today)).peak?.key).toBe(
      "2026-12-04",
    );
  });

  it("วันในอนาคตไม่มีค่า ยกเว้นมีสลิปลงวันนั้นจริง", async () => {
    await add("2026-12-05T12:00", 10);
    const before = await loadOverview(db, "2026-12", "2026-12-10");
    expect(before.points.filter((p) => p.future)).toHaveLength(21);
    await add("2026-12-11T00:10", 10);
    const after = await loadOverview(db, "2026-12", "2026-12-10");
    expect(after.points[10]).toMatchObject({ future: false, expense: 1000 });
  });
  it("ยังไม่มีรายการเลยก็ไม่พัง", async () => {
    for (const key of ["2026-12-30", "2026-12", "2026"])
      expect(await loadOverview(db, key, today)).toMatchObject({
        income: 0,
        expense: 0,
        count: 0,
        average: 0,
        peak: null,
        previous: null,
        byCategory: [],
        first: null,
        ready: 0,
        saved: 0,
        pulled: 0,
      });
  });
});

describe("ตัวเลขประกอบกราฟ", () => {
  it("เทียบเป็นเปอร์เซ็นต์ได้เมื่อมีฐาน", () => {
    expect(percentChange(150, 100)).toBe(50);
    expect(percentChange(0, 100)).toBe(-100);
    expect(percentChange(10, 0)).toBeNull();
  });
  it.each([
    [
      [0, 125050],
      [0, 50000, 100000, 150000],
    ],
    [
      [-3000, 9000],
      [-5000, 0, 5000, 10000],
    ],
    [
      [-900, -100],
      [-1000, -500, 0],
    ],
    [[7], [0, 2, 4, 6, 8]],
    [[0, 0], [0]],
    [[], [0]],
  ])("แกนของ %j ครอบทุกค่าและรวมศูนย์", (values, ticks) =>
    expect(axisTicks(values)).toEqual(ticks),
  );
});
