import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendSummaries } from "../bot/summary";
import type { Db } from "../lib/db/client";
import type { Category, TxType } from "../lib/categories";
import { saveManual } from "../lib/transactions";
import { clearDb, testDb } from "./helpers";

let db: Db;
let n = 0;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(() => clearDb(db));

const add = (day: string, type: TxType, baht: number, category: Category) =>
  saveManual(db, `s${++n}`, {
    type,
    category,
    amountSatang: baht * 100,
    occurredAt: new Date(`${day}T12:00:00+07:00`),
    note: null,
  });
/** วันที่ตามเวลาไทย หลังเที่ยงคืนเล็กน้อย */
const on = (day: string) => new Date(`${day}T00:01:00+07:00`);
const outbox = () => {
  const sent: any[] = [];
  const send = vi.fn(async (body: any) => void sent.push(body));
  return {
    send,
    embeds: () => sent.map((body) => body.embeds[0].toJSON()),
    titles: () => sent.map((body) => body.embeds[0].toJSON().title),
  };
};
const field = (embed: any, name: string): string | undefined =>
  embed.fields.find((f: any) => f.name === name)?.value;

describe("ส่งสรุปเมื่อครบรอบ", () => {
  it("เปิดใช้ครั้งแรกส่งแค่วันที่เพิ่งจบ แล้วไม่ส่งซ้ำในวันเดียวกัน", async () => {
    const box = outbox();
    await sendSummaries(db, box.send, on("2026-12-30"));
    await sendSummaries(db, box.send, on("2026-12-30"));
    expect(box.titles()).toEqual(["สรุปวันที่ 29 ธันวาคม 2569"]);
  });
  it("สิ้นเดือนส่งของเดือนด้วย และสิ้นปีส่งของปีด้วย", async () => {
    const box = outbox();
    await sendSummaries(db, box.send, on("2026-11-30"));
    await sendSummaries(db, box.send, on("2026-12-01"));
    await sendSummaries(db, box.send, on("2026-12-31"));
    box.send.mockClear();
    const end = outbox();
    await sendSummaries(db, end.send, on("2027-01-01"));
    expect(box.titles()).toContain("สรุปเดือนพฤศจิกายน 2569");
    expect(end.titles()).toEqual([
      "สรุปวันที่ 31 ธันวาคม 2569",
      "สรุปเดือนธันวาคม 2569",
      "สรุปปี 2569",
    ]);
  });
  it("ส่งพลาดกลางทาง รอบหน้าทำต่อโดยไม่ส่งอันที่ส่งแล้วซ้ำ", async () => {
    await sendSummaries(db, outbox().send, on("2026-12-31"));
    const box = outbox();
    const send = vi
      .fn(box.send)
      .mockImplementationOnce(box.send)
      .mockRejectedValueOnce(new Error("เน็ตหลุด"));
    await expect(sendSummaries(db, send, on("2027-01-01"))).rejects.toThrow(
      "เน็ตหลุด",
    );
    await sendSummaries(db, send, on("2027-01-01"));
    expect(box.titles()).toEqual([
      "สรุปวันที่ 31 ธันวาคม 2569",
      "สรุปเดือนธันวาคม 2569",
      "สรุปปี 2569",
    ]);
  });
});

describe("เนื้อหาสรุป", () => {
  it("รายวันบอกยอด หมวดหมู่ และเทียบกับวันก่อนหน้า", async () => {
    await add("2026-12-28", "income", 1000, "เงินเดือนและรายได้");
    await add("2026-12-29", "expense", 100, "อาหาร");
    await add("2026-12-30", "expense", 90, "อาหาร");
    await add("2026-12-30", "expense", 30, "เดินทาง");
    await add("2026-12-30", "transfer", 200, "เงินออม");
    const box = outbox();
    await sendSummaries(db, box.send, on("2026-12-31"));
    const [day] = box.embeds();
    expect(field(day, "รายรับ")).toBe("0.00");
    expect(field(day, "รายจ่าย")).toBe("120.00\nเพิ่มขึ้น 20% จากวันก่อนหน้า");
    expect(field(day, "เก็บออม")).toBe("200.00");
    expect(field(day, "คงเหลือสะสม")).toBe("580.00");
    expect(field(day, "เงินออมสะสม")).toBe("200.00");
    expect(field(day, "จ่ายไปกับ")).toBe(
      "อาหาร 90.00 (75%)\nเดินทาง 30.00 (25%)",
    );
    expect(field(day, "จ่ายมากที่สุด")).toBeUndefined();
  });
  it("รายเดือนบอกค่าเฉลี่ยและวันที่จ่ายมากที่สุด รายปีบอกเป็นเดือน", async () => {
    await add("2026-11-10", "income", 5000, "เงินเดือนและรายได้");
    await add("2026-12-01", "expense", 310, "อาหาร");
    await add("2026-12-20", "expense", 620, "ช้อปปิ้ง");
    await sendSummaries(db, outbox().send, on("2026-12-31"));
    const box = outbox();
    await sendSummaries(db, box.send, on("2027-01-01"));
    const [, month, year] = box.embeds();
    expect(field(month, "เฉลี่ยวันละ")).toBe("30.00");
    expect(field(month, "จ่ายมากที่สุด")).toBe("20 ธันวาคม 2569\n620.00");
    expect(field(year, "เฉลี่ยเดือนละ")).toBe("465.00");
    expect(field(year, "จ่ายมากที่สุด")).toBe("ธันวาคม 2569\n930.00");
    expect(field(year, "รายรับ")).toBe("5,000.00");
  });
  it("บอกเมื่อดึงเงินออม และเมื่อมีรายการที่ยังไม่รวมในยอด", async () => {
    await add("2026-12-29", "transfer", 500, "เงินออมยกมา");
    await add("2026-12-30", "expense", 120, "อาหาร");
    await add("2026-12-30", "pending", 70, "อื่นๆ");
    const box = outbox();
    await sendSummaries(db, box.send, on("2026-12-31"));
    const [day] = box.embeds();
    expect(field(day, "เงินออมสะสม")).toBe("380.00\nดึงมาใช้ 120.00");
    expect(day.description).toContain("1 รายการรอระบุประเภท");
  });
  it("หมวดที่จ่ายน้อยมากไม่แสดงเป็น 0%", async () => {
    await add("2026-12-30", "expense", 9999, "ที่พัก");
    await add("2026-12-30", "expense", 1, "อาหาร");
    const box = outbox();
    await sendSummaries(db, box.send, on("2026-12-31"));
    expect(field(box.embeds()[0], "จ่ายไปกับ")).toContain("อาหาร 1.00 (<1%)");
  });
  it("วันที่ไม่มีรายการก็ส่ง และยังบอกยอดสะสม", async () => {
    await add("2026-12-28", "income", 1000, "เงินเดือนและรายได้");
    const box = outbox();
    await sendSummaries(db, box.send, on("2026-12-31"));
    const [day] = box.embeds();
    expect(day.description).toContain("ไม่มีรายการ");
    expect(field(day, "คงเหลือสะสม")).toBe("1,000.00");
    expect(field(day, "จ่ายไปกับ")).toBeUndefined();
  });
});
