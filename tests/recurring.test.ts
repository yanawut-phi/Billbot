import { sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendRecurringReminders } from "../bot/recurring-reminder";
import type { Category, TxType } from "../lib/categories";
import type { Db } from "../lib/db/client";
import { listRecurring, saveRecurring } from "../lib/recurring";
import { saveManual, updateTransaction } from "../lib/transactions";
import { clearDb, testDb } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(() => clearDb(db));

const at = (time: string) =>
  new Date(`${time.length > 10 ? time : `${time}T12:00`}:00+07:00`);
const mailUrl = (id: string) => `https://discord.test/${id}`;
const BILL = "บิลและค่าบริการ";
const SALARY = "เงินเดือนและรายได้";

const every = (
  name: string,
  day: number,
  baht: number,
  category: Category = BILL,
  added = "2026-11-20",
) =>
  saveRecurring(
    db,
    { name, day, amountSatang: baht * 100, category },
    at(added),
  );
let n = 0;
const pay = (
  day: string,
  baht: number,
  category: Category = BILL,
  type: TxType = category === SALARY ? "income" : "expense",
) =>
  saveManual(db, `t${++n}`, {
    type,
    category,
    amountSatang: baht * 100,
    occurredAt: at(day),
    note: `จ่าย ${baht}`,
  });

/** เปิดบอทวันนั้น คืนข้อความเตือนที่ส่ง */
async function remind(day: string, db_ = db) {
  const send = vi.fn(async (_: any) => {});
  await sendRecurringReminders(db_, send, mailUrl, at(day));
  return send.mock.calls.map(([body]) => {
    const { title, description } = body.embeds[0].toJSON();
    return {
      text: `${title}\n${description}`,
      buttons: body.components.flatMap((r: any) => r.toJSON().components),
    };
  });
}

describe("เตือนรายการประจำที่ยังไม่มีในระบบ", () => {
  it("เตือนวันถัดจากวันครบกำหนด ครั้งเดียวต่อเดือน", async () => {
    const item = await every("ค่าเน็ต", 5, 599);
    expect(await remind("2026-12-05")).toEqual([]);
    const [reminder, ...rest] = await remind("2026-12-06T00:00");
    expect(rest).toEqual([]);
    for (const part of ["ค่าเน็ต", "599.00", BILL, "5 ธันวาคม 2569", "รายจ่าย"])
      expect(reminder!.text).toContain(part);
    expect(reminder!.buttons).toMatchObject([
      { custom_id: `recurring:${item.id}:2026-12`, label: "บันทึก 599.00 บาท" },
    ]);
    expect(await remind("2026-12-06T00:01")).toEqual([]);
    expect(await remind("2027-01-05")).toEqual([]);
    expect(await remind("2027-01-06")).toHaveLength(1);
  });
  it.each(["2026-11-28", "2026-12-03", "2026-12-05", "2026-12-06"])(
    "จ่ายแล้ววันที่ %s ไม่เตือน",
    async (day) => {
      await every("ค่าเน็ต", 5, 599);
      const tx = await pay(day, 599);
      expect(await remind("2026-12-06")).toEqual([]);
      // จำไว้แล้ว แม้รายการนั้นถูกแก้ทีหลังก็ไม่เตือนย้อน
      await updateTransaction(db, tx.id, { category: "อื่นๆ" });
      expect(await remind("2026-12-20")).toEqual([]);
    },
  );
  it("ยอดต่างกันไม่เกิน 10% นับว่าจ่ายแล้ว เกินกว่านั้นยังเตือน", async () => {
    await every("ค่าไฟ", 5, 1000);
    await pay("2026-12-04", 1101);
    expect(await remind("2026-12-06")).toHaveLength(1);
    await every("ค่าไฟ", 5, 1000);
    await pay("2027-01-04", 900);
    expect(await remind("2027-01-06")).toEqual([]);
  });
  it("รายการของเดือนก่อนหรือไกลจากวันครบกำหนด ไม่นับ", async () => {
    await every("ค่าเน็ต", 5, 599);
    await pay("2026-11-05", 599);
    await pay("2026-11-27", 599);
    expect(await remind("2026-12-06")).toHaveLength(1);
  });
  it("ยอดใกล้กันแต่คนละหมวดหรือยังไม่ระบุประเภท ยังเตือน แต่ชี้ให้ดู", async () => {
    await every("ค่าเน็ต", 5, 599);
    const tx = await pay("2026-12-04", 599, "อื่นๆ");
    await updateTransaction(db, tx.id, { note: "เอไอเอส *ไฟเบอร์*" });
    await pay("2026-12-05", 600, BILL, "pending");
    await pay("2026-12-05", 60, "อาหาร");
    const { text } = (await remind("2026-12-06"))[0]!;
    expect(text).toContain("เอไอเอส \\*ไฟเบอร์\\*");
    expect(text).toContain("อื่นๆ");
    expect(text).toContain("600.00");
    expect(text).not.toContain("จ่าย 60\n");
    expect(text).not.toMatch(/(?<!\d)60\.00/);
  });
  it("ตัดชื่อยาวโดยไม่ทำให้อีโมจิขาดครึ่ง", async () => {
    await every("ค่าเน็ต", 5, 599);
    const tx = await pay("2026-12-04", 599, "อื่นๆ");
    const note = `${"ก".repeat(79)}😀`;
    await updateTransaction(db, tx.id, { note: `${note}ท้าย` });
    const { text } = (await remind("2026-12-06"))[0]!;
    expect(text.isWellFormed()).toBe(true);
    expect(text).toContain(`${note} 599.00`);
  });
  it("เงินเดือนดูจากรายรับ ไม่ใช่รายจ่าย", async () => {
    await every("เงินเดือน", 25, 28000, SALARY);
    await pay("2026-12-25", 28000, "อื่นๆ", "expense");
    const [reminder] = await remind("2026-12-26");
    expect(reminder!.text).toContain("รายรับ");
    expect(reminder!.text).not.toContain("จ่าย 28000");
    await pay("2027-01-25", 28000, SALARY);
    expect(await remind("2027-01-26")).toEqual([]);
  });
  it("จ่ายแค่หนึ่งในสองรายการที่ราคาใกล้กัน เตือนเฉพาะอันที่ยังไม่จ่าย", async () => {
    await every("ดูหนัง", 5, 159, "บันเทิง");
    await every("ฟังเพลง", 10, 149, "บันเทิง");
    await pay("2026-12-05", 159, "บันเทิง");
    expect(await remind("2026-12-06")).toEqual([]);
    const reminders = await remind("2026-12-11");
    expect(reminders).toHaveLength(1);
    expect(reminders[0]!.text).toContain("ฟังเพลง");
    expect(reminders[0]!.text).not.toContain("159.00");
  });
  it("จ่ายช้าจนตรงกับวันครบกำหนดของอีกรายการ ดูยอดก่อนวัน", async () => {
    await every("ดูหนัง", 5, 159, "บันเทิง");
    await every("ฟังเพลง", 10, 149, "บันเทิง");
    expect(await remind("2026-12-06")).toHaveLength(1);
    await pay("2026-12-10", 159, "บันเทิง");
    expect((await remind("2026-12-11"))[0]!.text).toContain("ฟังเพลง");
  });
  it("ราคาเท่ากันแต่คนละวัน นับเป็นของวันที่ใกล้กว่า", async () => {
    await every("เครื่องแรก", 5, 199);
    await every("เครื่องที่สอง", 10, 199);
    expect(await remind("2026-12-06")).toHaveLength(1);
    await pay("2026-12-10", 199);
    expect(await remind("2026-12-11")).toEqual([]);
  });
  it("สองรายการราคาเท่ากัน ต้องจ่ายสองครั้งจึงครบ", async () => {
    await every("เครื่องแรก", 5, 199);
    await every("เครื่องที่สอง", 5, 199);
    await pay("2026-12-05", 199);
    expect(await remind("2026-12-06")).toHaveLength(1);
    await pay("2027-01-05", 199);
    await pay("2027-01-05", 199);
    expect(await remind("2027-01-06")).toEqual([]);
  });
  it("วันที่ 31 ในเดือนที่สั้นกว่า คือวันสุดท้ายของเดือน", async () => {
    await every("ค่าห้อง", 31, 4500, "ที่พัก", "2027-02-01");
    expect(await remind("2027-02-28")).toEqual([]);
    expect((await remind("2027-03-01"))[0]!.text).toContain(
      "28 กุมภาพันธ์ 2570",
    );
    expect(await remind("2027-03-31")).toEqual([]);
    expect(await remind("2027-04-01")).toHaveLength(1);
  });
  it("ปิดบอทข้ามหลายเดือน เตือนย้อนหลังไม่เกินสามเดือน และนับที่จ่ายช้า", async () => {
    await every("ค่าเน็ต", 5, 599);
    await pay("2027-04-11", 599);
    const texts = (await remind("2027-05-20")).map((r) => r.text);
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain("5 มีนาคม 2570");
    expect(texts[1]).toContain("5 พฤษภาคม 2570");
    expect(await remind("2027-05-21")).toEqual([]);
  });
  it("ตั้งหลังวันครบกำหนดของเดือนนี้ เริ่มเตือนเดือนหน้า", async () => {
    await every("ค่าเน็ต", 5, 599, BILL, "2026-12-06");
    expect(await remind("2026-12-07")).toEqual([]);
    expect(await remind("2027-01-06")).toHaveLength(1);
  });
  it("ตั้งในวันครบกำหนดพอดี ยังเตือนของเดือนนี้", async () => {
    await every("ค่าเน็ต", 5, 599, BILL, "2026-12-05");
    expect(await remind("2026-12-06")).toHaveLength(1);
  });
  it("ส่งไม่สำเร็จ รอบหน้าส่งใหม่เฉพาะที่ยังไม่ได้ส่ง", async () => {
    await every("ก", 5, 100);
    await every("ข", 6, 200);
    const send = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockRejectedValue(new Error("ECONNRESET"));
    await expect(
      sendRecurringReminders(db, send, mailUrl, at("2026-12-07")),
    ).rejects.toThrow("ECONNRESET");
    const reminders = await remind("2026-12-07");
    expect(reminders).toHaveLength(1);
    expect(reminders[0]!.text).toContain("200.00");
  });
  it("ยังไม่ได้รัน db:migrate ไม่ทำให้งานถัดไปหยุด", async () => {
    const old = await testDb();
    await old.execute(sql`drop table recurring`);
    expect(await remind("2026-12-06", old)).toEqual([]);
  });
});

it("ตั้งชื่อเดิมซ้ำคือแก้ และคงหมวดเดิมถ้าไม่ได้เลือกใหม่", async () => {
  await every("ค่าห้อง", 1, 4500, "ที่พัก");
  await saveRecurring(
    db,
    { name: "ค่าห้อง", day: 3, amountSatang: 4800_00 },
    at("2026-12-10"),
  );
  expect(await listRecurring(db)).toMatchObject([
    { name: "ค่าห้อง", day: 3, amountSatang: 4800_00, category: "ที่พัก" },
  ]);
});
