import { expect, it } from "vitest";
import { toCsv } from "../lib/csv";
import type { Transaction } from "../lib/db/schema";

const tx: Transaction = {
  id: "3f2b8c1e-1111-4222-8333-444455556666",
  type: "expense",
  amountSatang: 125050,
  occurredAt: new Date("2026-12-30T17:05:00Z"),
  senderName: "นาย สมชาย จ***",
  senderBank: "กสิกรไทย",
  receiverName: 'ร้าน "ป้าแดง", สาขา 2',
  receiverBank: null,
  reference: "001234567890123456",
  category: "อาหาร",
  note: null,
  messageUrl: "https://discord.com/channels/1/2/3",
  dedupeKey: "k",
  createdAt: new Date(),
};

it("มีหัวตาราง เวลาไทย และเปิดใน Excel แล้วภาษาไทยไม่เพี้ยน", () => {
  const csv = toCsv([tx]);
  expect(csv.startsWith("\uFEFF")).toBe(true);
  const [head, row, end] = csv.slice(1).split("\r\n");
  expect(head).toContain('"จำนวนเงิน (บาท)"');
  expect(row).toBe(
    [
      '"31/12/2569 00:05"',
      '"รายจ่าย"',
      "1250.50",
      '"นาย สมชาย จ***"',
      '"กสิกรไทย"',
      '"ร้าน ""ป้าแดง"", สาขา 2"',
      '""',
      '"อาหาร"',
      '""',
      '"\'001234567890123456"',
      '"https://discord.com/channels/1/2/3"',
      '"3f2b8c1e-1111-4222-8333-444455556666"',
    ].join(","),
  );
  expect(end).toBe("");
  expect(head!.split(",")).toHaveLength(12);
});
it.each(["=HYPERLINK(1)", "+1", "-1", "@SUM(A1)", "\t=1"])(
  "ข้อความ %j ไม่กลายเป็นสูตรใน Excel",
  (receiverName) =>
    expect(toCsv([{ ...tx, receiverName }])).toContain(`"'${receiverName}"`),
);
it("ไม่มีรายการได้เฉพาะหัวตาราง", () =>
  expect(toCsv([]).split("\r\n")).toHaveLength(2));
