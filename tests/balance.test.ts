import { describe, expect, it } from "vitest";
import { balanceAt, replay } from "../lib/balance";
import type { TxType } from "../lib/categories";

const row = (day: string, type: TxType, total: number, category = "อาหาร") => ({
  day,
  type,
  category,
  total,
});
const save = (day: string, total: number) =>
  row(day, "transfer", total, "เงินออม");
const withdraw = (day: string, total: number) =>
  row(day, "transfer", total, "ถอนเงินออม");
const atSavings = <T>(r: T) => ({ ...r, atSavings: true });
const last = (rows: Parameters<typeof replay>[0]) => replay(rows).at(-1);

describe("คงเหลือและเงินออม", () => {
  it("เงินที่ออมไม่นับในยอดคงเหลืออีก", () => {
    expect(
      last([row("2026-12-01", "income", 20000), save("2026-12-02", 8000)]),
    ).toEqual({ day: "2026-12-02", ready: 12000, saved: 8000, pulled: 0 });
  });
  it("คงเหลือติดลบ ดึงเงินออมมาชดเชยเท่าที่ขาด", () => {
    const days = replay([
      row("2026-12-01", "income", 20000),
      save("2026-12-02", 8000),
      row("2026-12-20", "expense", 15000),
    ]);
    expect(days.at(-1)).toEqual({
      day: "2026-12-20",
      ready: 0,
      saved: 5000,
      pulled: 3000,
    });
  });
  it("เงินออมไม่พอ ส่วนที่ขาดยังติดลบ", () => {
    expect(
      last([
        save("2026-12-01", 1000),
        row("2026-12-01", "income", 1000),
        row("2026-12-02", "expense", 4000),
      ]),
    ).toMatchObject({ ready: -3000, saved: 0, pulled: 1000 });
  });
  it("เงินออมที่ใช้ไปแล้วไม่กลับมาเองเมื่อมีรายรับใหม่", () => {
    expect(
      last([
        row("2026-11-01", "income", 10000),
        save("2026-11-01", 5000),
        row("2026-11-20", "expense", 7000),
        row("2026-12-01", "income", 10000),
      ]),
    ).toMatchObject({ ready: 10000, saved: 3000 });
  });
  it("ถอนเงินออมมาใช้ในวันเดียวกัน ไม่หักซ้ำ ไม่ว่าลำดับจะเป็นอย่างไร", () => {
    const rows = [
      row("2026-12-01", "income", 5000),
      save("2026-12-01", 5000),
      row("2026-12-05", "expense", 3000),
      withdraw("2026-12-05", 3000),
    ];
    for (const order of [rows, rows.toReversed()])
      expect(last(order)).toMatchObject({ ready: 0, saved: 2000, pulled: 0 });
  });
  it("เงินที่มีก่อนเริ่มใช้ระบบเข้าถูกก้อน", () => {
    expect(
      last([
        row("2026-12-01", "transfer", 700, "ยอดยกมา"),
        row("2026-12-01", "transfer", 900, "เงินออมยกมา"),
      ]),
    ).toMatchObject({ ready: 700, saved: 900 });
  });
  it("รายการรอระบุและการโอนให้ตัวเองหมวดอื่นไม่เปลี่ยนยอด", () => {
    expect(
      last([
        row("2026-12-01", "pending", 500),
        row("2026-12-01", "transfer", 500, "อื่นๆ"),
      ]),
    ).toMatchObject({ ready: 0, saved: 0 });
  });
  it("ถอนมากกว่าที่บันทึกไว้ แสดงติดลบ ไม่ซ่อน", () => {
    expect(last([withdraw("2026-12-01", 500)])).toMatchObject({
      ready: 500,
      saved: -500,
      pulled: 0,
    });
  });
  it("ยอดรวมสองก้อนเท่ากับเงินเข้าลบเงินออกเสมอ และเงินออมไม่ติดลบเพราะถูกดึง", () => {
    let seed = 11;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let round = 0; round < 300; round++) {
      let total = 0;
      const rows = Array.from({ length: 40 }, () => {
        const day = `2026-12-${String(1 + Math.floor(random() * 28)).padStart(2, "0")}`;
        const satang = 1 + Math.floor(random() * 100000);
        const pick = Math.floor(random() * 3);
        if (pick === 2) return save(day, satang);
        total += pick === 0 ? satang : -satang;
        return row(day, pick === 0 ? "income" : "expense", satang);
      });
      for (const day of replay(rows)) {
        expect(day.saved).toBeGreaterThanOrEqual(0);
        // ยังมีเงินออมอยู่ คงเหลือต้องไม่ติดลบ
        if (day.saved > 0) expect(day.ready).toBeGreaterThanOrEqual(0);
      }
      const end = last(rows)!;
      expect(end.ready + end.saved).toBe(total);
    }
  });
  it("จ่ายจากบัญชีออมหักจากเงินออม คงเหลือไม่เปลี่ยน", () => {
    const before = [
      row("2026-12-01", "transfer", 3000, "ยอดยกมา"),
      row("2026-12-01", "transfer", 10000, "เงินออมยกมา"),
    ];
    const paid = row("2026-12-02", "expense", 500);
    expect(last([...before, atSavings(paid)])).toEqual({
      day: "2026-12-02",
      ready: 3000,
      saved: 9500,
      pulled: 0,
    });
    expect(last([...before, paid])).toMatchObject({
      ready: 2500,
      saved: 10000,
    });
  });
  it("รับเข้าบัญชีออมเพิ่มในเงินออม คงเหลือไม่เปลี่ยน", () => {
    expect(last([atSavings(row("2026-12-01", "income", 12))])).toMatchObject({
      ready: 0,
      saved: 12,
    });
  });
  it("จ่ายจากบัญชีออมเกินที่บันทึกไว้ แสดงติดลบ ไม่ดึงจากคงเหลือ", () => {
    expect(
      last([
        row("2026-12-01", "income", 3000),
        atSavings(row("2026-12-01", "expense", 500)),
      ]),
    ).toMatchObject({ ready: 3000, saved: -500, pulled: 0 });
  });
  it("โอนให้ตัวเองและรายการรอระบุดูที่หมวดเหมือนเดิม", () => {
    expect(
      last([
        atSavings(save("2026-12-01", 800)),
        atSavings(withdraw("2026-12-01", 300)),
        atSavings(row("2026-12-01", "pending", 50)),
      ]),
    ).toMatchObject(
      last([save("2026-12-01", 800), withdraw("2026-12-01", 300)])!,
    );
  });
  it("จ่ายและรับจากบัญชีไหนก็ตาม ยอดรวมสองก้อนยังเท่ากับเงินเข้าลบเงินออก", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let round = 0; round < 300; round++) {
      let total = 0;
      const rows = Array.from({ length: 40 }, () => {
        const day = `2026-12-${String(1 + Math.floor(random() * 28)).padStart(2, "0")}`;
        const satang = 1 + Math.floor(random() * 100000);
        const pick = Math.floor(random() * 4);
        if (pick === 2) return save(day, satang);
        if (pick === 3) return withdraw(day, satang);
        total += pick === 0 ? satang : -satang;
        const tx = row(day, pick === 0 ? "income" : "expense", satang);
        return random() < 0.5 ? atSavings(tx) : tx;
      });
      const end = last(rows)!;
      expect(end.ready + end.saved).toBe(total);
    }
  });
  it("ยอดเมื่อจบวัน เดือน หรือปี ใช้ค่าล่าสุดก่อนหน้านั้น", () => {
    const days = replay([
      row("2026-11-05", "income", 100),
      row("2026-12-05", "income", 10),
    ]);
    const ready = (key: string) => balanceAt(days, key).ready;
    expect(ready("2026-11-04")).toBe(0);
    expect(ready("2026-11")).toBe(100);
    expect(ready("2026-12-04")).toBe(100);
    expect(ready("2026-12-05")).toBe(110);
    expect(ready("2026")).toBe(110);
    expect(ready("2027-03")).toBe(110);
  });
});
