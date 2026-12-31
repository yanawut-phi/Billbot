import { sql } from "drizzle-orm";
import { beforeAll, expect, it } from "vitest";
import type { Db } from "../lib/db/client";
import { describeError } from "../lib/errors";
import { transactions } from "../lib/db/schema";
import { ingestSlip } from "../lib/slips/ingest";
import { slip, testDb } from "./helpers";

let db: Db;
beforeAll(async () => {
  db = await testDb();
});

it("log ของการบันทึกที่พลาดไม่มีข้อมูลบนสลิป แต่ยังบอกสาเหตุ", async () => {
  await db.execute(
    sql`alter table transactions add constraint too_big check (amount_satang < 5)`,
  );
  const error = await ingestSlip(
    db,
    async () => slip({ reference: "REFSECRET1234" }),
    {
      attachmentId: "a1",
      image: { data: Buffer.alloc(0), mediaType: "image/png" },
      sentAt: new Date("2026-12-30T08:00:00Z"),
      messageUrl: null,
      note: "โน้ตลับ",
      ownerNames: [],
    },
  ).then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(Error);
  const text = describeError(error);
  for (const secret of ["สมชาย", "ป้าแดง", "REFSECRET", "โน้ตลับ", "125050"])
    expect(text).not.toContain(secret);
  expect(text).toContain("too_big");
  expect(text).toContain("23514");
  expect(text).toMatch(/\n\s+at /);
});

it("คำสั่งที่เขียนครั้งละพันแถวไม่กลบสาเหตุ", async () => {
  const same = {
    type: "expense" as const,
    category: "อาหาร",
    amountSatang: 1,
    occurredAt: new Date(),
    dedupeKey: "ซ้ำ",
  };
  const text = await db
    .insert(transactions)
    .values(Array.from({ length: 1000 }, () => same))
    .then(() => "", describeError);
  expect(text).toContain("transactions");
  expect(text).toContain("23505");
  expect(text.length).toBeLessThan(3000);
});

it("แสดงรหัสและสาเหตุที่ซ้อนอยู่ และไม่พังกับค่าที่ไม่ใช่ Error", () => {
  const cause = Object.assign(new Error("ต่อไม่ได้"), { code: "ECONNREFUSED" });
  const text = describeError(new TypeError("fetch failed", { cause }));
  expect(text).toContain("TypeError: fetch failed");
  expect(text).toContain("ต่อไม่ได้");
  expect(text).toContain("ECONNREFUSED");
  expect(describeError("ข้อความ")).toBe("ข้อความ");
  expect(describeError(undefined)).toBe("undefined");
  const loop = new Error("วน");
  loop.cause = loop;
  expect(describeError(loop)).toContain("วน");
});

it("ไม่แสดงข้อมูลที่แนบมากับ error นอกเหนือจากรายการที่อนุญาต", () => {
  const error = Object.assign(new Error("Invalid Form Body"), {
    status: 400,
    url: "https://discord.com/api/webhooks/1/TOKEN",
    requestBody: { json: { content: "สมชาย" } },
  });
  const text = describeError(error);
  expect(text).toContain("400");
  expect(text).not.toMatch(/TOKEN|สมชาย/);
});
