import { expect, it } from "vitest";
import { SerialQueue } from "../bot/queue";
import { confirmDelete, editModal, retryRow, txMessage } from "../bot/ui";
import type { Transaction } from "../lib/db/schema";
import { cleanText } from "../lib/text";
import { NOTE_MAX } from "../lib/transactions";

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
it("โอนให้ตัวเองมีปุ่มสลับระหว่างออมกับถอน และหัวข้อบอกว่าเป็นแบบไหน", () => {
  const own = (category: string): Transaction => ({
    ...tx,
    type: "transfer",
    category,
  });
  expect(labels(own("เงินออม"))).toEqual([["ถอนเงินออม", "แก้ไข", "ลบ"]]);
  expect(labels(own("ถอนเงินออม"))).toEqual([["เงินออม", "แก้ไข", "ลบ"]]);
  expect(labels(own("อื่นๆ"))).toEqual([
    ["เงินออม", "ถอนเงินออม", "แก้ไข", "ลบ"],
  ]);
  expect(labels(own("ยอดยกมา"))).toEqual([["แก้ไข", "ลบ"]]);
  expect(txMessage(own("ถอนเงินออม")).embeds[0]!.toJSON().title).toBe(
    "ถอนเงินออม 1,250.50 บาท",
  );
  expect(txMessage(own("เงินออม")).content).toContain("ถอน");
  expect(txMessage(own("ถอนเงินออม")).content).toBe("");
});
it("รายการที่พิมพ์เองไม่แสดงช่องผู้โอนกับผู้รับที่ไม่มีข้อมูล", () => {
  const names = (t: Transaction) =>
    txMessage(t)
      .embeds[0]!.toJSON()
      .fields!.map((f) => f.name);
  expect(names({ ...tx, senderName: null, dedupeKey: "manual:1" })).toEqual([
    "วันเวลา",
    "หมวดหมู่",
  ]);
  expect(names({ ...tx, senderName: null })).toContain("จาก");
});
it("id ของปุ่มเหมือนเดิมทุกตัวอักษร เพราะปุ่มในข้อความเก่าใน Discord ยังใช้อยู่", () => {
  const ids = (rows: { toJSON(): any }[]) =>
    rows.flatMap((r) => r.toJSON().components.map((c: any) => c.custom_id));
  expect(ids(txMessage({ ...tx, type: "pending" }).components)).toEqual([
    `type-income:${tx.id}`,
    `type-expense:${tx.id}`,
    `type-transfer:${tx.id}`,
    `edit:${tx.id}`,
    `delete:${tx.id}`,
  ]);
  expect(ids(confirmDelete(tx.id))).toEqual([
    `delete-yes:${tx.id}`,
    `delete-no:${tx.id}`,
  ]);
  expect(ids(retryRow("900", "77"))).toEqual(["retry:900:77"]);
  expect(editModal(tx).toJSON().custom_id).toBe(`save:${tx.id}`);
});
it("หน้าต่างแก้ไขผ่านการตรวจของ Discord แม้โน้ตว่างหรือยาวมาก", () => {
  for (const note of [null, "ย".repeat(500)]) {
    const modal = editModal({ ...tx, note }).toJSON();
    expect(modal.components).toHaveLength(5);
    expect(modal.custom_id.length).toBeLessThanOrEqual(100);
  }
});
it.each([
  ["อีโมจิเต็มความยาว", "😀".repeat(200)],
  ["อีโมจิคร่อมจุดตัด", "ก" + "😀".repeat(150)],
  ["ภาษาไทย", "ย".repeat(200)],
])("เปิดหน้าต่างแก้ไขแล้วบันทึกเลย โน้ตไม่หาย (%s)", (_, note) => {
  const field = (editModal({ ...tx, note }).toJSON() as any).components.at(
    -1,
  ).component;
  expect(field.value).toBe(note);
  expect(field.max_length).toBeGreaterThanOrEqual(note.length);
  expect(cleanText(field.value, NOTE_MAX)).toBe(note);
});
it("ลิงก์ที่ซ่อนปลายทางในชื่อหรือโน้ต แสดงเป็นข้อความธรรมดา", () => {
  const text = "[กดรับเงิน](https://evil.example)";
  const fields = txMessage({
    ...tx,
    receiverName: text,
    note: text,
  }).embeds[0]!.toJSON().fields!;
  for (const name of ["ไปยัง", "โน้ต"])
    expect(fields.find((f) => f.name === name)?.value).toMatch(/^\\\[/);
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
