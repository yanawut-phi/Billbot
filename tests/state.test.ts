import { beforeAll, beforeEach, expect, it } from "vitest";
import type { Db } from "../lib/db/client";
import { LAST_SUMMARY, setState, silentSince } from "../lib/state";
import { clearDb, testDb } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(() => clearDb(db));

// บอทส่งสรุปของเมื่อวานทุกเที่ยงคืน วันที่ 5 จึงควรส่งของวันที่ 4 แล้ว
it.each([
  ["ส่งของเมื่อวานแล้ว", "2027-01-04", null],
  ["เพิ่งเที่ยงคืนหรือขาดไปคืนเดียว", "2027-01-03", null],
  ["ขาดไปสองคืน", "2027-01-02", "2027-01-02"],
  ["ส่งรายเดือนเป็นอันสุดท้าย", "2026-12", "2026-12-31"],
  ["ส่งรายปีเป็นอันสุดท้าย", "2026", "2026-12-31"],
  ["นาฬิกาเครื่องเคยเดินเร็วไป", "2027-02-01", null],
  ["ค่าที่อ่านไม่ออก", "เมื่อวาน", null],
])("%s", async (_, last, since) => {
  await setState(db, LAST_SUMMARY, last);
  expect(await silentSince(db, "2027-01-05")).toBe(since);
});
it("ไม่เคยส่งสรุป เช่น ไม่ได้ตั้งห้องสรุป ไม่ถือว่าเงียบ", async () => {
  expect(await silentSince(db, "2027-01-05")).toBeNull();
});
it("หลังส่งสรุปรายปี สองวันแรกยังไม่เตือน", async () => {
  await setState(db, LAST_SUMMARY, "2026");
  for (const today of ["2027-01-01", "2027-01-02"])
    expect(await silentSince(db, today), today).toBeNull();
  expect(await silentSince(db, "2027-01-03")).toBe("2026-12-31");
});
