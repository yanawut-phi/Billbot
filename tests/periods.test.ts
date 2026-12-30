import { describe, expect, it } from "vitest";
import {
  bucketsOf,
  finishedSince,
  formatPeriod,
  isPeriodKey,
  periodOptions,
  periodRange,
  shiftPeriod,
  switchUnit,
  unitOf,
} from "../lib/periods";

const today = "2026-12-30";

describe("ช่วงเวลา", () => {
  it.each([
    ["2026", "year"],
    ["2026-12", "month"],
    ["2026-12-30", "day"],
    ["2028-02-29", "day"],
  ])("%s เป็น %s", (key, unit) => {
    expect(isPeriodKey(key)).toBe(true);
    expect(unitOf(key)).toBe(unit);
  });
  it.each([
    "",
    "1999",
    "26",
    "2026-13",
    "2026-1",
    "2026-02-29",
    "2026-04-31",
    "2026-12-00",
    "2026-12-30T00:00",
    "2026-12-30\n",
    "๒๐๒๖",
  ])("ปฏิเสธ %j", (key) => expect(isPeriodKey(key)).toBe(false));

  it.each([
    ["2026", "2025-12-31T17:00:00.000Z", "2026-12-31T17:00:00.000Z"],
    ["2026-12", "2026-11-30T17:00:00.000Z", "2026-12-31T17:00:00.000Z"],
    ["2026-12-31", "2026-12-30T17:00:00.000Z", "2026-12-31T17:00:00.000Z"],
  ])("ขอบของ %s ยึดเวลาไทย", (key, from, to) => {
    const range = periodRange(key);
    expect(range.from.toISOString()).toBe(from);
    expect(range.to.toISOString()).toBe(to);
  });

  it.each([
    ["2026", -1, "2025"],
    ["2026-01", -1, "2025-12"],
    ["2026-12", 1, "2027-01"],
    ["2026-03-01", -1, "2026-02-28"],
    ["2026-12-31", 1, "2027-01-01"],
  ])("เลื่อน %s ไป %i", (key, by, expected) =>
    expect(shiftPeriod(key, by)).toBe(expected),
  );

  it("สลับหน่วยแล้วยังอยู่ช่วงเดิม", () => {
    expect(switchUnit("2026-11-05", "month", today)).toBe("2026-11");
    expect(switchUnit("2026-11-05", "year", today)).toBe("2026");
    expect(switchUnit("2026-11", "month", today)).toBe("2026-11");
  });
  it("สลับเป็นหน่วยเล็กลงไปที่วันนี้ หรือท้ายช่วงถ้าผ่านไปแล้ว", () => {
    expect(switchUnit("2026-12", "day", today)).toBe("2026-12-30");
    expect(switchUnit("2026", "month", today)).toBe("2026-12");
    expect(switchUnit("2026-02", "day", today)).toBe("2026-02-28");
    expect(switchUnit("2025", "month", today)).toBe("2025-12");
    expect(switchUnit("2025", "day", today)).toBe("2025-12-31");
  });

  it("แบ่งปีเป็นเดือน แบ่งเดือนเป็นวัน และวันเดียวใช้ทั้งเดือนเป็นบริบท", () => {
    expect(bucketsOf("2026")).toHaveLength(12);
    expect(bucketsOf("2026").at(-1)).toBe("2026-12");
    expect(bucketsOf("2028-02")).toHaveLength(29);
    expect(bucketsOf("2026-12-30")).toEqual(bucketsOf("2026-12"));
  });

  it("แสดงเป็น พ.ศ.", () => {
    expect(formatPeriod("2026")).toBe("ปี 2569");
    expect(formatPeriod("2026-12")).toBe("ธันวาคม 2569");
    expect(formatPeriod("2026-12-30")).toBe("30 ธันวาคม 2569");
  });

  it("ตัวเลือกเริ่มจากรายการแรกถึงวันนี้ และมีช่วงที่กำลังดูเสมอ", () => {
    expect(periodOptions("2025-11-09", "2026-02-10")).toEqual([
      { year: "2026", months: ["2026-02", "2026-01"] },
      { year: "2025", months: ["2025-12", "2025-11"] },
    ]);
    expect(periodOptions(null, "2026-02-10")).toEqual([
      { year: "2026", months: ["2026-02"] },
    ]);
    expect(periodOptions(null, "2026-02-10", "2026-04")[0]?.months).toEqual([
      "2026-04",
      "2026-03",
      "2026-02",
    ]);
    expect(periodOptions(null, "2026-02-10", "2025").at(-1)?.year).toBe("2025");
  });
});

describe("ช่วงที่จบแล้วและยังไม่ได้ส่งสรุป", () => {
  it.each([
    ["วันธรรมดา", "2026-12-29", "2026-12-31", ["2026-12-30"]],
    ["วันยังไม่จบ", "2026-12-30", "2026-12-31", []],
    ["สิ้นปี", "2026-12-30", "2027-01-01", ["2026-12-31", "2026-12", "2026"]],
    ["ทำต่อหลังวัน", "2026-12-31", "2027-01-01", ["2026-12", "2026"]],
    ["ทำต่อหลังเดือน", "2026-12", "2027-01-01", ["2026"]],
    ["ครบแล้ว", "2026", "2027-01-01", []],
    [
      "กุมภาพันธ์ปีอธิกสุรทิน",
      "2028-02-28",
      "2028-03-02",
      ["2028-02-29", "2028-02", "2028-03-01"],
    ],
    ["ครั้งแรก", null, "2026-12-31", ["2026-12-30"]],
    ["ครั้งแรกตรงต้นเดือน", null, "2026-12-01", ["2026-11-30", "2026-11"]],
    ["ค่าที่จำไว้เสีย", "abc", "2026-12-31", ["2026-12-30"]],
    ["นาฬิกาถอยหลัง", "2027-05-01", "2026-12-31", []],
  ])("%s", (_, last, today, expected) => {
    expect(finishedSince(last, today)).toEqual(expected);
  });
  it("หยุดไปนาน ส่งทุกเดือนแต่รายวันแค่ 7 วันล่าสุด", () => {
    expect(finishedSince("2026-10-15", "2026-12-31")).toEqual([
      "2026-10",
      "2026-11",
      "2026-12-24",
      "2026-12-25",
      "2026-12-26",
      "2026-12-27",
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
    ]);
  });
});
