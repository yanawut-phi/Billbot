import { describe, expect, it } from "vitest";
import {
  bangkokDate,
  formatDateInput,
  monthKey,
  parseDateInput,
  toChristianYear,
} from "../lib/dates";
import { formatBaht, parseBaht } from "../lib/money";
import { periodRange, shiftPeriod } from "../lib/periods";
import { sniffImage } from "../lib/slips/image";
import { classify, isOwnerName } from "../lib/slips/names";

const now = new Date("2026-12-30T10:00:00Z");
const owner = ["สมชาย ใจดี", "Somchai Jaidee"];

describe("จำนวนเงิน", () => {
  it.each([
    ["1,250.50", 125050],
    ["฿ 20", 2000],
    ["99.9 บาท", 9990],
    ["0.07", 7],
    ["1,000,000.00 THB", 100000000],
  ])("%s", (text, satang) => expect(parseBaht(text)).toBe(satang));
  it.each(["", "0.00", "-50", "abc", "1.234"])("ปฏิเสธ %s", (text) =>
    expect(parseBaht(text)).toBeNull(),
  );
  it("แสดงผลสองตำแหน่ง", () => expect(formatBaht(125050)).toBe("1,250.50"));
});

describe("วันที่", () => {
  it.each([
    [2569, 2026],
    [69, 2026],
    [26, 2026],
    [2026, 2026],
    [68, 2025],
  ])("ปี %i -> %i", (y, expected) =>
    expect(toChristianYear(y, now)).toBe(expected),
  );
  it("แปลงเวลาไทยเป็น UTC", () =>
    expect(
      bangkokDate(
        { day: 1, month: 1, year: 2570, hour: 0, minute: 30 },
        now,
      )?.toISOString(),
    ).toBe("2026-12-31T17:30:00.000Z"));
  it("ปฏิเสธวันที่ไม่มีจริง", () => {
    expect(
      bangkokDate({ day: 31, month: 2, year: 2569, hour: 1, minute: 0 }, now),
    ).toBeNull();
    expect(parseDateInput("30/12/2569 25:00", now)).toBeNull();
  });
  it("หน้าต่างแก้ไขแปลงไปกลับได้ค่าเดิม", () => {
    const d = new Date("2026-12-30T07:05:00Z");
    expect(formatDateInput(d)).toBe("30/12/2569 14:05");
    expect(parseDateInput(formatDateInput(d), now)).toEqual(d);
  });
  it("ขอบเดือนยึดเวลาไทย", () => {
    expect(monthKey(new Date("2026-12-31T17:00:00Z"))).toBe("2027-01");
    expect(periodRange("2026-12").to.toISOString()).toBe(
      "2026-12-31T17:00:00.000Z",
    );
    expect(shiftPeriod("2026-01", -1)).toBe("2025-12");
  });
});

describe("จับคู่ชื่อเจ้าของ", () => {
  it.each([
    "นายสมชาย ใจดี",
    "สมชาย ใ.",
    "MR. SOMCHAI J***",
    "Mr Somchai Jaidee",
    "SOMCHAI JAI***",
    "สมชาย",
  ])("ใช่: %s", (n) => expect(isOwnerName(n, owner)).toBe(true));
  it.each([
    "นาย สมศักดิ์ ใจดี",
    "นาย สมชาย รักดี",
    "MISS SOMCHAIYA J***",
    "S*** J***",
    "บริษัท สมชาย จำกัด",
    "",
  ])("ไม่ใช่: %s", (n) => expect(isOwnerName(n, owner)).toBe(false));
  it("แยกประเภท", () => {
    expect(classify("นายสมชาย ใ***", "ร้านกาแฟ", owner)).toBe("expense");
    expect(classify("นาง มาลี ก***", "สมชาย ใจดี", owner)).toBe("income");
    expect(classify("นายสมชาย ใ***", "SOMCHAI J***", owner)).toBe("transfer");
    expect(classify(null, "ร้านกาแฟ", owner)).toBe("pending");
  });
  it("ชื่อที่ลงท้ายด้วย X ไม่ใช่ชื่อที่ถูกปิด แต่ xxx ยังถือว่าปิด", () => {
    const mary = ["Mary Smith"];
    expect(classify("MARY SMITH", "MAX S.", mary)).toBe("expense");
    expect(classify("MARY SXXX", "ร้านกาแฟ", mary)).toBe("expense");
    expect(classify("นาย สมชาย ใxxx", "ร้านกาแฟ", owner)).toBe("expense");
  });
});

it("ดูชนิดรูปจากเนื้อไฟล์", () => {
  expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
  expect(sniffImage(Buffer.from("<html>"))).toBeNull();
});
