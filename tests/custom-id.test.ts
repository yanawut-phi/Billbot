import { expect, it } from "vitest";
import { customId, parseCustomId } from "../bot/custom-id";
import { SLIP_CATEGORIES } from "../lib/categories";
import { dayKey } from "../lib/dates";

it("แกะ id ที่สร้างเองได้ครบทุกแบบ", () => {
  expect(parseCustomId(customId.edit("t"))).toEqual({
    kind: "edit",
    txId: "t",
  });
  expect(parseCustomId(customId.delete("t"))).toEqual({
    kind: "delete",
    txId: "t",
  });
  expect(parseCustomId(customId.confirmDelete("t"))).toEqual({
    kind: "confirmDelete",
    txId: "t",
  });
  expect(parseCustomId(customId.cancelDelete("t"))).toEqual({
    kind: "cancelDelete",
    txId: "t",
  });
  expect(parseCustomId(customId.save("t"))).toEqual({
    kind: "save",
    txId: "t",
  });
  expect(parseCustomId(customId.deposit("t"))).toEqual({
    kind: "deposit",
    txId: "t",
  });
  expect(parseCustomId(customId.withdraw("t"))).toEqual({
    kind: "withdraw",
    txId: "t",
  });
  expect(parseCustomId(customId.setType("transfer", "t"))).toEqual({
    kind: "setType",
    type: "transfer",
    txId: "t",
  });
  expect(parseCustomId(customId.retry("9", "7"))).toEqual({
    kind: "retry",
    messageId: "9",
    attachmentId: "7",
  });
  expect(parseCustomId(customId.recurring("t", "2026-12"))).toEqual({
    kind: "recurring",
    id: "t",
    month: "2026-12",
  });
  expect(
    parseCustomId(customId.saveMail("18f0c2a9b7d3e415.2", "อาหาร")),
  ).toEqual({
    kind: "saveMail",
    mailId: "18f0c2a9b7d3e415.2",
    category: "อาหาร",
  });
  expect(parseCustomId(customId.saveMail("m1", null))).toEqual({
    kind: "saveMail",
    mailId: "m1",
    category: null,
  });
  expect(parseCustomId(customId.saveMail("m1", "อาหาร", true))).toEqual({
    kind: "saveMail",
    mailId: "m1",
    category: "อาหาร",
    apart: true,
  });
  expect(parseCustomId(customId.recurring("t", "2026-12", true))).toEqual({
    kind: "recurring",
    id: "t",
    month: "2026-12",
    apart: true,
  });
  expect(parseCustomId(customId.apart("9", "7"))).toEqual({
    kind: "retry",
    messageId: "9",
    attachmentId: "7",
    apart: true,
  });
});
it("หมวดในปุ่มบันทึกที่ AI เลือกเองไม่ได้ ถือว่าไม่รู้หมวด", () => {
  for (const raw of ["mail:m1:เงินออม", "mail:m1:แปลก", "mail:m1:"])
    expect(parseCustomId(raw)).toMatchObject({ mailId: "m1", category: null });
});
it("ปุ่มบันทึกยาวไม่เกินที่ Discord รับ", () => {
  for (const category of SLIP_CATEGORIES)
    expect(
      customId.saveMail("18f0c2a9b7d3e415.5", category, true).length,
    ).toBeLessThanOrEqual(100);
});
it("ปุ่มลองใหม่รุ่นแรกไม่มี id ของรูป", () =>
  expect(parseCustomId("retry:9")).toEqual({ kind: "retry", messageId: "9" }));
it.each([
  "",
  "edit",
  "edit:",
  "hack:1",
  "type-gold:1",
  "type-:1",
  "toString:1",
  "apart:1",
  "mail:",
  "mail-apart:",
  "recurring-apart:1",
  "recurring:1",
  "recurring:1:2026-13",
  "recurring:1:2026-12-05",
])("ไม่รู้จัก %j", (raw) => expect(parseCustomId(raw)).toBeNull());
it("วันของรายการนับตามเวลาไทย", () => {
  expect(dayKey(new Date("2026-12-30T16:59:59Z"))).toBe("2026-12-30");
  expect(dayKey(new Date("2026-12-30T17:00:00Z"))).toBe("2026-12-31");
});
