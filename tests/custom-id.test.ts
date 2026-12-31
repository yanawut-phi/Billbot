import { expect, it } from "vitest";
import { customId, parseCustomId } from "../bot/custom-id";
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
  "recurring:1",
  "recurring:1:2026-13",
  "recurring:1:2026-12-05",
])("ไม่รู้จัก %j", (raw) => expect(parseCustomId(raw)).toBeNull());
it("วันของรายการนับตามเวลาไทย", () => {
  expect(dayKey(new Date("2026-12-30T16:59:59Z"))).toBe("2026-12-30");
  expect(dayKey(new Date("2026-12-30T17:00:00Z"))).toBe("2026-12-31");
});
