import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { Inbox, PAGE_SIZE, Retrier } from "../bot/inbox";
import type { Db } from "../lib/db/client";
import { clearDb, testDb } from "./helpers";

type Msg = { id: string };
let db: Db;
let room: Msg[];
let handled: string[];
beforeAll(async () => {
  db = await testDb();
});
beforeEach(async () => {
  await clearDb(db);
  room = [];
  handled = [];
});
afterEach(() => vi.useRealTimers());

const msg = (id: number) => ({ id: String(id) });
function open(
  instance: string,
  over: { handle?: (m: Msg) => Promise<void>; onReplaced?: () => void } = {},
) {
  return new Inbox<Msg>({
    db,
    instance,
    latestId: async () => room.at(-1)?.id ?? "1",
    // Discord คืนใหม่ไปเก่า
    fetchAfter: async (after) =>
      room
        .filter((m) => BigInt(m.id) > BigInt(after))
        .slice(0, PAGE_SIZE)
        .reverse(),
    handle: async (m) => void handled.push(m.id),
    onReplaced: () => {},
    ...over,
  });
}

it("เปิดครั้งแรกไม่ย้อนอ่านของเก่า แล้วอ่านของใหม่ต่อเนื่อง", async () => {
  room.push(msg(10), msg(11));
  const inbox = open("a");
  await inbox.claim();
  await inbox.sync();
  expect(handled).toEqual([]);
  room.push(msg(12));
  await inbox.sync(msg(12));
  expect(handled).toEqual(["12"]);
});

it("ข้อความใหม่ที่เข้ามาตอนกำลังเปิดบอท ไม่ทำให้ข้อความค้างถูกข้าม", async () => {
  room.push(msg(10));
  const first = open("a");
  await first.claim();
  await first.sync();
  room.push(msg(11), msg(12), msg(13));
  const second = open("b");
  await second.claim();
  await second.sync(msg(13));
  expect(handled).toEqual(["11", "12", "13"]);
});

it("ค้างเกินหนึ่งหน้าอ่านครบตามลำดับและไม่ซ้ำ", async () => {
  const inbox = open("a");
  await inbox.claim();
  await inbox.sync();
  for (let i = 2; i < 252; i++) room.push(msg(i));
  await inbox.sync();
  await inbox.sync();
  expect(handled).toEqual(room.map((m) => m.id));
});

it("อ่านข้อความที่ Discord แจ้งมาได้ แม้รายการที่ดึงยังไม่มี", async () => {
  const inbox = open("a");
  await inbox.claim();
  await inbox.sync();
  await inbox.sync(msg(5));
  await inbox.sync(msg(5));
  expect(handled).toEqual(["5"]);
});

it("ล้มกลางทางแล้วกลับมาทำต่อจากข้อความเดิม", async () => {
  let broken = true;
  const inbox = open("a", {
    handle: async (m) => {
      if (m.id === "12" && broken) throw new Error("เน็ตหลุด");
      handled.push(m.id);
    },
  });
  await inbox.claim();
  room.push(msg(10));
  await inbox.sync();
  room.push(msg(11), msg(12), msg(13));
  await expect(inbox.sync()).rejects.toThrow("เน็ตหลุด");
  expect(handled).toEqual(["11"]);
  broken = false;
  await inbox.sync();
  expect(handled).toEqual(["11", "12", "13"]);
});

it("เปิดบอทซ้อนสองตัว ตัวเก่าหยุดและไม่อ่านซ้ำ", async () => {
  const onReplaced = vi.fn();
  const old = open("old", { onReplaced });
  await old.claim();
  await old.sync();
  const fresh = open("new");
  await fresh.claim();
  room.push(msg(20));
  await Promise.all([old.sync(msg(20)), fresh.sync(msg(20))]);
  expect(onReplaced).toHaveBeenCalledTimes(1);
  expect(handled).toEqual(["20"]);
});

it("สั่งปิดระหว่างอ่าน หยุดหลังข้อความปัจจุบันและจำตำแหน่งไว้", async () => {
  const inbox = open("a", {
    handle: async (m) => {
      handled.push(m.id);
      inbox.stop();
    },
  });
  await inbox.claim();
  await inbox.sync();
  room.push(msg(11), msg(12));
  await inbox.sync();
  expect(handled).toEqual(["11"]);
  const next = open("b");
  await next.claim();
  await next.sync();
  expect(handled).toEqual(["11", "12"]);
});

it("พลาดแล้วลองใหม่เอง รอนานขึ้น และหยุดเมื่อสำเร็จ", async () => {
  vi.useFakeTimers();
  let failures = 2;
  const job = vi.fn(async () => {
    if (failures-- > 0) throw new Error("x");
  });
  const delays: number[] = [];
  const retrier = new Retrier(job, (_, ms) => delays.push(ms));
  await retrier.run();
  await vi.advanceTimersByTimeAsync(30_000);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(delays).toEqual([30_000, 60_000]);
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(job).toHaveBeenCalledTimes(3);
});

it("ข้อความเข้ามาหลายใบตอนเน็ตหลุด ไม่เลื่อนนัดเดิมออกไป และนัดถัดไปยังรอนานขึ้น", async () => {
  vi.useFakeTimers();
  const job = vi.fn(() => Promise.reject(new Error("เน็ตหลุด")));
  const delays: number[] = [];
  const retrier = new Retrier(job, (_, ms) => delays.push(ms));
  await retrier.run();
  await vi.advanceTimersByTimeAsync(10_000);
  for (let n = 0; n < 8; n++) await retrier.run();
  expect(delays).toEqual([30_000, ...Array(8).fill(20_000)]);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(job).toHaveBeenCalledTimes(10);
  expect(delays.at(-1)).toBe(60_000);
  // คอมหลับแล้วตื่นก่อนนัดจะทำงาน เวลาที่บอกต้องไม่ติดลบ
  vi.setSystemTime(Date.now() + 8 * 60 * 60_000);
  await retrier.run();
  expect(delays.at(-1)).toBe(0);
  retrier.cancel();
});

it("งานค้างหลายชิ้นใช้นัดเดียวกัน ไม่เลื่อนนัดออกไป และสำเร็จแล้วนัดใหม่ได้", async () => {
  vi.useFakeTimers();
  const job = vi.fn(async () => {});
  const delays: number[] = [];
  const retrier = new Retrier(job, (_, ms) => delays.push(ms));
  for (let n = 0; n < 5; n++) retrier.defer(new Error("ค้าง"));
  expect(delays).toEqual([30_000]);
  expect(job).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(job).toHaveBeenCalledTimes(1);
  retrier.defer(new Error("ค้างอีก"));
  expect(delays).toEqual([30_000, 30_000]);
  retrier.cancel();
});
