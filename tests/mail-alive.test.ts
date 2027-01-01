import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  markAlive,
  sendSilenceWarning,
  startListening,
} from "../bot/mail-alive";
import type { Db } from "../lib/db/client";
import { getState } from "../lib/state";
import { clearDb, testDb } from "./helpers";

const SEEN = new Date("2026-12-30T10:00:00+07:00");
const after = (hours: number) => new Date(SEEN.getTime() + hours * 60 * 60_000);
let db: Db;
let send: ReturnType<typeof vi.fn<(body: any) => Promise<unknown>>>;
beforeAll(async () => {
  db = await testDb();
});
beforeEach(async () => {
  await clearDb(db);
  send = vi.fn(async () => ({}));
});

it("เงียบไม่เกิน 26 ชั่วโมง ยังไม่เตือน", async () => {
  await markAlive(db, SEEN);
  await sendSilenceWarning(db, send, after(26));
  expect(send).not.toHaveBeenCalled();
});
it("เงียบเกิน 26 ชั่วโมง เตือนพร้อมบอกว่าได้ยินล่าสุดเมื่อไรและไปดูที่ไหน", async () => {
  await markAlive(db, SEEN);
  await sendSilenceWarning(db, send, after(26.1));
  const [{ content }] = send.mock.calls[0]!;
  expect(content).toContain("เงียบมา 26 ชั่วโมง");
  expect(content).toContain("10:00");
  expect(content).toContain("script.google.com");
});
it("เตือนวันละครั้ง จนกว่าสคริปต์จะกลับมา", async () => {
  await markAlive(db, SEEN);
  await sendSilenceWarning(db, send, after(27));
  await sendSilenceWarning(db, send, after(30));
  expect(send).toHaveBeenCalledTimes(1);
  await sendSilenceWarning(db, send, after(51));
  expect(send).toHaveBeenCalledTimes(2);
  await markAlive(db, after(52));
  await sendSilenceWarning(db, send, after(75));
  expect(send).toHaveBeenCalledTimes(2);
});
it("ส่งคำเตือนไม่ได้ รอบถัดไปของวันเดียวกันส่งใหม่", async () => {
  await markAlive(db, SEEN);
  send.mockRejectedValueOnce(new Error("เน็ตหลุด"));
  await expect(sendSilenceWarning(db, send, after(27))).rejects.toThrow();
  await sendSilenceWarning(db, send, after(27));
  expect(send).toHaveBeenCalledTimes(2);
});
it("เพิ่งเปิดใช้ นับจากตอนเปิด และเปิดบอทใหม่ไม่ทำให้เริ่มนับใหม่", async () => {
  await sendSilenceWarning(db, send, SEEN);
  expect(send).not.toHaveBeenCalled();
  await startListening(db, SEEN);
  await startListening(db, after(20));
  expect(await getState(db, "last_mail_seen")).toBe(SEEN.toISOString());
  await sendSilenceWarning(db, send, after(27));
  expect(send).toHaveBeenCalledTimes(1);
});
