import { expect, it } from "vitest";
import { SerialQueue } from "../bot/queue";
import { editModal, txMessage } from "../bot/ui";
import type { Transaction } from "../lib/db/schema";

const tx: Transaction = {
  id: "3f2b8c1e-1111-4222-8333-444455556666",
  type: "expense",
  amountSatang: 125050,
  occurredAt: new Date("2026-12-30T07:05:00Z"),
  senderName: "นาย สมชาย จ***",
  senderBank: "กสิกรไทย",
  receiverName: null,
  receiverBank: null,
  reference: null,
  category: "อาหาร",
  note: null,
  messageUrl: null,
  dedupeKey: "k",
  createdAt: new Date(),
};
const labels = (t: Transaction) =>
  txMessage(t).components.map((r) =>
    r.toJSON().components.map((c) => ("label" in c ? c.label : "")),
  );

it("ข้อความสรุปมีปุ่มแก้ไขกับลบ และเพิ่มปุ่มประเภทเมื่อยังไม่แน่ใจ", () => {
  expect(labels(tx)).toEqual([["แก้ไข", "ลบ"]]);
  expect(labels({ ...tx, type: "pending" })[0]).toEqual([
    "รายรับ",
    "รายจ่าย",
    "โอนให้ตัวเอง",
  ]);
  const embed = txMessage(tx).embeds[0]!.toJSON();
  expect(embed.title).toBe("รายจ่าย -1,250.50 บาท");
  expect(embed.fields?.[0]?.value).toContain("\\*\\*\\*");
});
it("หน้าต่างแก้ไขผ่านการตรวจของ Discord แม้โน้ตว่างหรือยาวมาก", () => {
  for (const note of [null, "ย".repeat(500)]) {
    const modal = editModal({ ...tx, note }).toJSON();
    expect(modal.components).toHaveLength(5);
    expect(modal.custom_id.length).toBeLessThanOrEqual(100);
  }
});
it("คิวทำงานตามลำดับ และงานที่พังไม่ขวางงานถัดไป", async () => {
  const q = new SerialQueue();
  const log: number[] = [];
  const a = q.add(async () => {
    await new Promise((r) => setTimeout(r, 20));
    log.push(1);
    throw new Error("x");
  });
  const b = q.add(async () => log.push(2));
  await expect(a).rejects.toThrow("x");
  await b;
  expect(log).toEqual([1, 2]);
});
