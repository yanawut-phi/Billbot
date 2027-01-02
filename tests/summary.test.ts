import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendSummaries } from "../bot/summary";
import type { Db } from "../lib/db/client";
import type { Category, TxType } from "../lib/categories";
import { bankMails } from "../lib/db/schema";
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
  it("บอกยอดที่จ่ายและรับตรงที่บัญชีออม ซึ่งไม่อยู่ในคงเหลือ", async () => {
    await add("2026-12-29", "transfer", 500, "เงินออมยกมา");
    for (const [type, direction, baht] of [
      ["expense", "out", 120],
      ["income", "in", 3],
    ] as const) {
      const { id } = await add("2026-12-30", type, baht, "อื่นๆ");
      await db.insert(bankMails).values({
        mailId: type,
        outcome: "saved",
        transactionId: id,
        direction,
        amountSatang: baht * 100,
        occurredAt: new Date("2026-12-30T12:00:00+07:00"),
        ownKind: "saving",
      });
    }
    const box = outbox();
    await sendSummaries(db, box.send, on("2026-12-31"));
    const [day] = box.embeds();
    expect(field(day, "คงเหลือสะสม")).toBe("0.00");
    expect(field(day, "เงินออมสะสม")).toBe(
      "383.00\nจ่ายตรง 120.00\nรับตรง 3.00",
    );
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

describe("กราฟในสรุป", () => {
  const summaries = async (now: string, draw?: any) => {
    const sent: any[] = [];
    await sendSummaries(
      db,
      async (body) => void sent.push(body),
      on(now),
      draw,
    );
    return sent.map((body) => ({ ...body, embed: body.embeds[0].toJSON() }));
  };

  it("แนบรูปในข้อความเดียวกับสรุป พร้อมบอกว่ากราฟคืออะไร", async () => {
    await add("2026-12-30", "expense", 90, "อาหาร");
    const [day] = await summaries("2026-12-31");
    expect(day.files).toHaveLength(1);
    expect(day.embed.image.url).toBe(`attachment://${day.files[0].name}`);
    expect(day.files[0].attachment.subarray(1, 4).toString()).toBe("PNG");
    expect(day.files[0].description).toContain("รายจ่าย");
    expect(field(day.embed, "กราฟรายจ่ายแต่ละวัน")).toContain(
      "30 ธันวาคม 2569",
    );
  });
  it("รายวันเน้นวันนั้นและไม่รวมวันหลังจากนั้น รายเดือนเป็นวัน รายปีเป็นเดือน", async () => {
    await add("2026-12-01", "expense", 50, "อาหาร");
    await add("2026-12-30", "expense", 90, "อาหาร");
    await add("2026-12-31", "expense", 70, "อาหาร");
    await add("2026-12-31", "income", 9000, "เงินเดือนและรายได้");
    const draw = vi.fn(async () => Buffer.from("png"));
    await summaries("2026-12-31", draw);
    await summaries("2027-01-01", draw);
    const [day30, day31, month, year] = draw.mock.calls as any[];
    const values = (call: any) => call[0].map((b: any) => b.value);
    expect(values(day30)).toHaveLength(31);
    expect(values(day30)[29]).toBe(90_00);
    expect(values(day30)[30]).toBe(0);
    expect(day30[1]).toBe(29);
    expect(day31[1]).toBe(30);
    // เดือนและปีเน้นแท่งที่จ่ายมากที่สุด
    expect(values(month)[30]).toBe(70_00);
    expect(month[1]).toBe(29);
    expect(values(year)).toHaveLength(12);
    expect(values(year)[11]).toBe(210_00);
    expect(year[1]).toBe(11);
  });
  it("ไม่มีรายจ่ายเลย ไม่ส่งกราฟเปล่า", async () => {
    await add("2026-12-30", "income", 90, "เงินเดือนและรายได้");
    const [day] = await summaries("2026-12-31");
    expect(day.files).toEqual([]);
    expect(day.embed.image).toBeUndefined();
    expect(field(day.embed, "กราฟรายจ่ายแต่ละวัน")).toBeUndefined();
  });
  it("วาดกราฟไม่ได้หรือแนบรูปไม่ได้ ยังส่งสรุปตามปกติ", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await add("2026-12-30", "expense", 90, "อาหาร");
    const [failed] = await summaries("2026-12-31", async () => {
      throw new Error("แรมไม่พอ");
    });
    expect(failed.files).toEqual([]);
    expect(field(failed.embed, "รายจ่าย")).toBe("90.00");
    expect(field(failed.embed, "กราฟรายจ่ายแต่ละวัน")).toBeUndefined();
    expect(log.mock.calls.join()).toContain("แรมไม่พอ");
    log.mockRestore();
    const [denied] = await summaries("2027-01-01", null);
    expect(denied.files).toEqual([]);
  });
});
