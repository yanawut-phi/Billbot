import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { editModal, txMessage } from "../bot/ui";
import { createSession, isValidSession } from "../lib/auth";
import { SLIP_CATEGORIES } from "../lib/categories";
import { toCsv } from "../lib/csv";
import { formatDateInput, parseDateInput } from "../lib/dates";
import type { Db } from "../lib/db/client";
import { formatBaht, parseBaht } from "../lib/money";
import { ingestSlip, SlipUnreadableError } from "../lib/slips/ingest";
import { cleanText } from "../lib/text";
import { listTransactions } from "../lib/transactions";
import { slip, testDb } from "./helpers";

/** สุ่มด้วยเมล็ดคงที่ ผลจึงเหมือนเดิมทุกครั้งและทำซ้ำได้เมื่อไม่ผ่าน */
function randomizer(seed: number) {
  const next = () =>
    (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const int = (from: number, to: number) =>
    from + Math.floor(next() * (to - from + 1));
  const pick = <T>(items: readonly T[]) => items[int(0, items.length - 1)]!;
  return { int, pick };
}
// prettier-ignore
const CHARS = [
  ..."0123456789,.-+฿ บาท๐๑๒๓/:%_\\'\"<>[]()=@\t\r\n\0",
  "\u202e", "\u200b", "\u0e4d", "\u0e32", "\ud83d", "\udc00", "😀", "e\u0301",
];

afterEach(() => vi.unstubAllEnvs());

it("เงินและวันที่ แสดงแล้วอ่านกลับได้ค่าเดิม", () => {
  const { int } = randomizer(42);
  const now = new Date("2026-12-30T00:00:00Z");
  for (let i = 0; i < 5_000; i++) {
    const satang = int(1, i % 2 ? 1_000_000 : 99_999_999_999_999);
    expect(parseBaht(formatBaht(satang))).toBe(satang);
    const date = new Date(
      Date.UTC(2000, 0, 2) + int(0, 26 * 365 * 1440) * 60_000,
    );
    expect(parseDateInput(formatDateInput(date), now)).toEqual(date);
  }
});

it("ข้อความมั่วไม่ทำให้พัง และไม่ได้ค่าที่ฐานข้อมูลไม่รับ", () => {
  vi.stubEnv("WEB_PASSWORD", "x".repeat(12));
  vi.stubEnv("SESSION_SECRET", "y".repeat(32));
  const { int, pick } = randomizer(7);
  for (let i = 0; i < 5_000; i++) {
    const junk = Array.from({ length: int(0, 24) }, () => pick(CHARS)).join("");
    const satang = parseBaht(junk);
    if (satang !== null)
      expect(Number.isSafeInteger(satang) && satang > 0).toBe(true);
    const text = cleanText(junk, 10);
    if (text !== null) {
      expect(text.isWellFormed()).toBe(true);
      expect(text).not.toMatch(/[\u0000-\u001f\u007f]/);
      expect([...text].length).toBeLessThanOrEqual(10);
      expect(cleanText(text, 10)).toBe(text);
    }
    parseDateInput(junk);
    expect(isValidSession(junk)).toBe(false);
  }
});

it("แก้คุกกี้ตัวใดตัวหนึ่งแล้วใช้ไม่ได้", () => {
  vi.stubEnv("WEB_PASSWORD", "x".repeat(12));
  vi.stubEnv("SESSION_SECRET", "y".repeat(32));
  const token = createSession();
  expect(isValidSession(token)).toBe(true);
  for (let i = 0; i < token.length; i++) {
    const other = token[i] === "1" ? "2" : "1";
    expect(isValidSession(token.slice(0, i) + other + token.slice(i + 1))).toBe(
      false,
    );
  }
});

describe("สลิปมั่ว", () => {
  let db: Db;
  beforeAll(async () => {
    db = await testDb();
  });
  it("บันทึกถูกกติกา หรือบอกว่าอ่านไม่ออก ไม่มีทางอื่น", async () => {
    const { int, pick } = randomizer(11);
    // prettier-ignore
    const names = [null, "", " ", "\0", "นาย สมชาย จ***", "***", "x", "😀".repeat(300), "\ud83d", "'; drop table transactions;--", "ก".repeat(5000), "=1+1"];
    // prettier-ignore
    const amounts = [null, "", "0", "-5", "1.005", "1,250.50", "99999999999999", "NaN", "1e5", "๕๐", "1.", "999,999,999,999.99"];
    // prettier-ignore
    const numbers = [null, 0, -1, 1, 12, 13, 31, 32, 60, 24, 69, 2569, 2026, 1e15];
    const references = [null, "", "0", "-", "A".repeat(3000), "๑๒๓", "\0"];
    const kinds = new Set<string>();
    for (let i = 0; i < 400; i++) {
      const data = slip({
        amount: pick(amounts),
        day: pick(numbers),
        month: pick(numbers),
        year: pick(numbers),
        hour: pick(numbers),
        minute: pick(numbers),
        sender: { name: pick(names), bank: pick(names) },
        receiver: { name: pick(names), bank: pick(names) },
        reference: pick(references),
        memo: pick(names),
        category: pick(SLIP_CATEGORIES),
      });
      try {
        const result = await ingestSlip(db, async () => data, {
          attachmentId: `f${i}`,
          image: { data: Buffer.from("x"), mediaType: "image/png" },
          sentAt: new Date("2026-12-30T08:00:00Z"),
          messageUrl: null,
          note: pick(names),
          ownerNames: ["สมชาย จริงใจ"],
        });
        kinds.add(result.kind);
        if (result.kind !== "saved") continue;
        expect(JSON.stringify(txMessage(result.tx))).not.toMatch(
          /\\ud[89a-f]/i,
        );
        editModal(result.tx).toJSON();
      } catch (error) {
        expect(error).toBeInstanceOf(SlipUnreadableError);
        kinds.add("unreadable");
      }
    }
    expect([...kinds].sort()).toEqual(["duplicate", "saved", "unreadable"]);
    const rows = await listTransactions(db, {}, 1_000);
    expect(rows.length).toBeGreaterThan(20);
    for (const row of rows) expect(row.amountSatang).toBeGreaterThan(0);
    expect(toCsv(rows).split("\r\n")).toHaveLength(rows.length + 2);
  }, 30_000);
});
