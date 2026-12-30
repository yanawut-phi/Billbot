import { describe, expect, it } from "vitest";
import {
  CATEGORIES,
  isOwnMoney,
  kindLabel,
  reconcile,
  SLIP_CATEGORIES,
} from "../lib/categories";

describe("หมวดของเงินตัวเอง", () => {
  it("AI เลือกหมวดเหล่านี้ไม่ได้ เพราะไม่รู้ว่าบัญชีไหนเป็นของเจ้าของ", () => {
    const own = CATEGORIES.filter(
      (c) => !(SLIP_CATEGORIES as string[]).includes(c),
    );
    expect(own).toEqual(["เงินออม", "ถอนเงินออม", "ยอดยกมา", "เงินออมยกมา"]);
  });
  it("ใช้ได้เฉพาะกับการโอนให้ตัวเอง", () => {
    expect(isOwnMoney({ type: "transfer", category: "ถอนเงินออม" })).toBe(true);
    expect(isOwnMoney({ type: "transfer", category: "อื่นๆ" })).toBe(false);
    expect(isOwnMoney({ type: "expense", category: "เงินออม" })).toBe(false);
    expect(isOwnMoney({ type: "transfer", category: "toString" })).toBe(false);
  });
  it("ชื่อที่แสดงบอกว่าเป็นออมหรือถอน", () => {
    expect(kindLabel({ type: "transfer", category: "ถอนเงินออม" })).toBe(
      "ถอนเงินออม",
    );
    expect(kindLabel({ type: "transfer", category: "อื่นๆ" })).toBe(
      "โอนระหว่างบัญชีตัวเอง",
    );
    expect(kindLabel({ type: "expense", category: "อาหาร" })).toBe("รายจ่าย");
  });
});

describe("แก้ประเภทและหมวดให้เข้าคู่กัน", () => {
  const food = { type: "expense", category: "อาหาร" } as const;
  const saved = { type: "transfer", category: "เงินออม" } as const;
  it("เปลี่ยนเป็นโอนให้ตัวเองโดยไม่แตะหมวด ถือว่าออม", () =>
    expect(reconcile({ ...food, type: "transfer" }, food)).toEqual(saved));
  it("เลือกหมวดเงินออมให้รายจ่าย ถือว่าโอนให้ตัวเอง ไม่ใช่รายจ่าย", () => {
    for (const category of ["เงินออม", "ถอนเงินออม"] as const)
      expect(reconcile({ type: "expense", category }, food)).toEqual({
        type: "transfer",
        category,
      });
  });
  it("เปลี่ยนเงินออมเป็นรายจ่ายโดยไม่แตะหมวด หมวดเดิมใช้ไม่ได้แล้ว", () =>
    expect(reconcile({ ...saved, type: "expense" }, saved)).toEqual({
      type: "expense",
      category: "อื่นๆ",
    }));
  it("คู่ที่เข้ากันอยู่แล้วไม่ถูกเปลี่ยน", () => {
    const other = { type: "transfer", category: "อื่นๆ" } as const;
    expect(reconcile(other, food)).toEqual(other);
    expect(reconcile(other, other)).toEqual(other);
    expect(reconcile(food, saved)).toEqual(food);
    expect(reconcile(saved, saved)).toEqual(saved);
  });
});
